import { canEncryptWithKey, decryptJson, encryptJson } from "./crypto.js";
import { getBlob, putBlob } from "./offline-store.js";
import { mergeUserState } from "./user-state.js";

export const SYNC_OWNER = "sytsedewitte-hub";
export const SYNC_REPO = "band-oefenplayer-sync";
export const SYNC_FILE_PATH = "state.enc";
export const SYNC_BRANCH = "main";
const SYNC_BLOB_KEY = "sync:state.enc";

function apiContentsUrl() {
  return `https://api.github.com/repos/${SYNC_OWNER}/${SYNC_REPO}/contents/${SYNC_FILE_PATH}`;
}

export function bytesToBase64(bufferOrBytes) {
  const bytes = bufferOrBytes instanceof Uint8Array ? bufferOrBytes : new Uint8Array(bufferOrBytes);
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(""));
}

export function base64ToBytes(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function pullViaRaw(cryptoKey) {
  const url = `https://raw.githubusercontent.com/${SYNC_OWNER}/${SYNC_REPO}/${SYNC_BRANCH}/${SYNC_FILE_PATH}?t=${Date.now()}`;
  const resp = await fetch(url, { cache: "no-store" });
  if (resp.status === 404) {
    return { state: null, sha: null, source: "remote-empty" };
  }
  if (!resp.ok) {
    throw new Error(`Sync ophalen mislukt (${resp.status})`);
  }
  const encBuf = await resp.arrayBuffer();
  await putBlob(SYNC_BLOB_KEY, encBuf, "raw");
  const state = await decryptJson(encBuf, cryptoKey);
  return { state, sha: null, source: "remote" };
}

export async function pullRemoteState(cryptoKey, token = "") {
  if (!cryptoKey) {
    return { state: null, sha: null, source: "locked" };
  }

  if (navigator.onLine) {
    try {
      const headers = { Accept: "application/vnd.github+json" };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const resp = await fetch(`${apiContentsUrl()}?ref=${SYNC_BRANCH}&t=${Date.now()}`, {
        headers,
        cache: "no-store",
      });

      if (resp.status === 404) {
        return { state: null, sha: null, source: "remote-empty" };
      }

      if (resp.ok) {
        const data = await resp.json();
        const encBytes = base64ToBytes(data.content || "");
        const encBuf = encBytes.buffer;
        await putBlob(SYNC_BLOB_KEY, encBuf, data.sha || "");
        const state = await decryptJson(encBuf, cryptoKey);
        return { state, sha: data.sha || null, source: "remote" };
      }

      if (!token && (resp.status === 403 || resp.status === 429)) {
        return await pullViaRaw(cryptoKey);
      }

      if (token && (resp.status === 401 || resp.status === 403)) {
        throw new Error("Sync-token ongeldig of onvoldoende rechten.");
      }

      throw new Error(`GitHub sync fout (${resp.status}).`);
    } catch (err) {
      if (err?.message?.includes("Sync-token")) throw err;
      // Network or transient error: fall through to offline cache
      const cached = await getBlob(SYNC_BLOB_KEY);
      if (cached) {
        try {
          const state = await decryptJson(cached, cryptoKey);
          return { state, sha: null, source: "offline-cache" };
        } catch {
          // Ignore stale/corrupt cache
        }
      }
      throw err;
    }
  }

  const cached = await getBlob(SYNC_BLOB_KEY);
  if (cached) {
    const state = await decryptJson(cached, cryptoKey);
    return { state, sha: null, source: "offline-cache" };
  }
  return { state: null, sha: null, source: "offline-empty" };
}

async function putEncryptedFile(stateObj, cryptoKey, token, sha = null) {
  const encBuf = await encryptJson(stateObj, cryptoKey);
  const body = {
    message: "Sync Band Oefenplayer state",
    content: bytesToBase64(encBuf),
    branch: SYNC_BRANCH,
  };
  if (sha) {
    body.sha = sha;
  }

  const resp = await fetch(apiContentsUrl(), {
    method: "PUT",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  return { resp, encBuf };
}

export async function pushRemoteState(localState, cryptoKey, token, knownSha = null) {
  if (!token) {
    throw new Error("Geen sync-token ingesteld op dit apparaat.");
  }
  if (!canEncryptWithKey(cryptoKey)) {
    throw new Error("Ontgrendel één keer met de band-toegangscode om cloud-wijzigingen te kunnen opslaan.");
  }

  let { resp, encBuf } = await putEncryptedFile(localState, cryptoKey, token, knownSha);

  if (resp.status === 409 || resp.status === 422) {
    const latest = await pullRemoteState(cryptoKey, token);
    const { merged } = mergeUserState(localState, latest.state);
    const retry = await putEncryptedFile(merged, cryptoKey, token, latest.sha);
    resp = retry.resp;
    encBuf = retry.encBuf;
    localState = merged;
  }

  if (resp.status === 401) {
    throw new Error("Sync-token is ongeldig of verlopen.");
  }
  if (resp.status === 403) {
    throw new Error("Sync-token heeft geen schrijfrechten ('Contents: Read and write') op band-oefenplayer-sync.");
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => "");
    throw new Error(`Cloud opslaan mislukt (${resp.status})${txt ? `: ${txt.slice(0, 120)}` : ""}`);
  }

  const data = await resp.json();
  const newSha = data?.content?.sha || null;
  await putBlob(SYNC_BLOB_KEY, encBuf, newSha || "");
  return { state: localState, sha: newSha };
}

export async function validateSyncToken(token) {
  const clean = String(token || "").trim();
  if (!clean) {
    throw new Error("Voer een geldige GitHub-token in.");
  }
  const resp = await fetch(`https://api.github.com/repos/${SYNC_OWNER}/${SYNC_REPO}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${clean}`,
    },
    cache: "no-store",
  });
  if (resp.status === 401) {
    throw new Error("Ongeldige token (401). Controleer of je de volledige token hebt geplakt.");
  }
  if (resp.status === 403 || resp.status === 404) {
    throw new Error(`Token heeft geen toegang tot ${SYNC_OWNER}/${SYNC_REPO}.`);
  }
  if (!resp.ok) {
    throw new Error(`GitHub controle mislukt (${resp.status}).`);
  }
  const repo = await resp.json();
  if (repo.permissions && repo.permissions.push === false) {
    throw new Error("Deze token heeft alleen leesrechten; schakel 'Contents: Read and write' in.");
  }
  return { ok: true, repo: repo.full_name };
}
