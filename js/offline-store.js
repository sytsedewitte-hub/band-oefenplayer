const DB_NAME = "BandOefenplayerDB";
const DB_VERSION = 1;
const STORE_AUTH = "auth";
const STORE_BLOBS = "blobs";

// Base URL for data assets. The live app uses "./"; a preview build in a
// subfolder sets <html data-base="../"> so it can reuse the same encrypted data.
const DATA_BASE = (typeof document !== "undefined" && document.documentElement.dataset.base) || "./";

export function assetUrl(path) {
  return `${DATA_BASE}${path}`;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUTH)) {
        db.createObjectStore(STORE_AUTH, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: "path" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise(storeName, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => db.close();
      })
  );
}

export async function saveAuthKey(cryptoKey, vaultMeta) {
  return txPromise(STORE_AUTH, "readwrite", (s) =>
    s.put({
      id: "vaultKey",
      key: cryptoKey,
      saltHex: vaultMeta.salt_hex,
      iterations: vaultMeta.iterations,
      savedAt: Date.now(),
    })
  );
}

export async function loadAuthKey(vaultMeta) {
  const rec = await txPromise(STORE_AUTH, "readonly", (s) => s.get("vaultKey"));
  if (!rec || !rec.key) return null;
  if (
    vaultMeta &&
    (rec.saltHex !== vaultMeta.salt_hex || Number(rec.iterations) !== Number(vaultMeta.iterations))
  ) {
    return null;
  }
  return rec.key;
}

export async function clearAuthKey() {
  return txPromise(STORE_AUTH, "readwrite", (s) => s.delete("vaultKey"));
}

export async function saveSyncToken(token) {
  const clean = String(token || "").trim();
  return txPromise(STORE_AUTH, "readwrite", (s) =>
    s.put({
      id: "syncToken",
      token: clean,
      savedAt: Date.now(),
    })
  );
}

export async function loadSyncToken() {
  const rec = await txPromise(STORE_AUTH, "readonly", (s) => s.get("syncToken"));
  return rec && typeof rec.token === "string" ? rec.token : "";
}

export async function clearSyncToken() {
  return txPromise(STORE_AUTH, "readwrite", (s) => s.delete("syncToken"));
}

export async function putBlob(path, arrayBuffer, contentHash = "") {
  return txPromise(STORE_BLOBS, "readwrite", (s) =>
    s.put({
      path,
      contentHash,
      data: arrayBuffer,
      savedAt: Date.now(),
    })
  );
}

export async function getBlob(path, expectedHash = null) {
  const rec = await txPromise(STORE_BLOBS, "readonly", (s) => s.get(path));
  if (!rec || !rec.data) return null;
  if (expectedHash && rec.contentHash && rec.contentHash !== expectedHash) {
    return null;
  }
  return rec.data;
}

export async function getAllBlobMeta() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, "readonly");
    const store = tx.objectStore(STORE_BLOBS);
    const req = store.getAll();
    req.onsuccess = () => {
      const map = new Map();
      for (const item of req.result || []) {
        map.set(item.path, {
          contentHash: item.contentHash || "",
          size: item.data ? item.data.byteLength : 0,
        });
      }
      resolve(map);
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function clearAllBlobs() {
  return txPromise(STORE_BLOBS, "readwrite", (s) => s.clear());
}

export function getRequiredTrackPaths(track) {
  const paths = [];
  if (track.instPath) paths.push(track.instPath);
  if (track.vocPath) paths.push(track.vocPath);
  if (track.lyricsPath) paths.push(track.lyricsPath);
  if (track.chordsPath) paths.push(track.chordsPath);
  if (track.leadsheetPath) paths.push(track.leadsheetPath);
  return paths;
}

export function isTrackOfflineReady(track, blobMetaMap) {
  const needed = getRequiredTrackPaths(track);
  if (needed.length === 0) return false;
  return needed.every((p) => {
    const meta = blobMetaMap.get(p);
    if (!meta) return false;
    if (track.contentHash && meta.contentHash && meta.contentHash !== track.contentHash) {
      return false;
    }
    return true;
  });
}

export async function fetchEncryptedAsset(path, contentHash = "", { saveToOffline = false } = {}) {
  const cached = await getBlob(path, contentHash || null);
  if (cached) {
    return cached;
  }
  const resp = await fetch(assetUrl(path), { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Kon bestand niet laden (${resp.status}): ${path}`);
  }
  const buf = await resp.arrayBuffer();
  if (saveToOffline) {
    await putBlob(path, buf, contentHash);
  }
  return buf;
}

export async function downloadTrackOffline(track) {
  const paths = getRequiredTrackPaths(track);
  for (const p of paths) {
    await fetchEncryptedAsset(p, track.contentHash || "", { saveToOffline: true });
  }
  if (track.coverPath) {
    try {
      await fetchEncryptedAsset(track.coverPath, track.coverHash || track.contentHash || "", { saveToOffline: true });
    } catch {
      // Ignore optional cover download failure during offline batch
    }
  }
}
