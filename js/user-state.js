export const USER_STATE_KEY = "bop_user_state_v1";
export const SORT_PREFS_KEY = "bop_sort_prefs_v1";
export const PENDING_SYNC_KEY = "bop_sync_pending_v1";

export const TRANSPOSE_MIN = -12;
export const TRANSPOSE_MAX = 12;
export const NOTE_MAX_LENGTH = 500;

const nlCollator = new Intl.Collator("nl", { sensitivity: "base", numeric: true });
const nlDateFormatter = new Intl.DateTimeFormat("nl-NL", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function nowIso() {
  return new Date().toISOString();
}

function parseIsoMs(iso) {
  if (!iso || typeof iso !== "string") return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function maxIso(a, b) {
  const ma = parseIsoMs(a);
  const mb = parseIsoMs(b);
  if (ma >= mb && a) return a;
  if (b) return b;
  return nowIso();
}

export function clampSemitones(val) {
  const n = Math.round(Number(val) || 0);
  return Math.max(TRANSPOSE_MIN, Math.min(TRANSPOSE_MAX, n));
}

export function normalizeNoteText(val) {
  return String(val ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, NOTE_MAX_LENGTH);
}

export function createEmptyUserState() {
  return {
    version: 1,
    updatedAt: "1970-01-01T00:00:00.000Z",
    playlists: [],
    deletedPlaylists: {},
    transposes: {},
    notes: {},
    checked: {},
  };
}

function dedupeIds(list) {
  const out = [];
  const seen = new Set();
  for (const id of Array.isArray(list) ? list : []) {
    if (typeof id === "string" && id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function normalizeUserState(raw) {
  const empty = createEmptyUserState();
  if (!raw || typeof raw !== "object") return empty;

  const playlists = [];
  const seenPl = new Set();
  for (const p of Array.isArray(raw.playlists) ? raw.playlists : []) {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id.trim()) continue;
    const id = p.id.trim();
    if (seenPl.has(id)) continue;
    seenPl.add(id);
    const createdAt = typeof p.createdAt === "string" && p.createdAt ? p.createdAt : nowIso();
    const updatedAt = typeof p.updatedAt === "string" && p.updatedAt ? p.updatedAt : createdAt;
    playlists.push({
      id,
      name: String(p.name || "Nieuwe playlist").trim() || "Nieuwe playlist",
      description: String(p.description || "").trim(),
      createdAt,
      updatedAt,
      trackIds: dedupeIds(p.trackIds),
    });
  }

  const deletedPlaylists = {};
  if (raw.deletedPlaylists && typeof raw.deletedPlaylists === "object") {
    for (const [id, ts] of Object.entries(raw.deletedPlaylists)) {
      if (typeof id === "string" && id && typeof ts === "string" && parseIsoMs(ts) > 0) {
        deletedPlaylists[id] = ts;
      }
    }
  }

  const transposes = {};
  if (raw.transposes && typeof raw.transposes === "object") {
    for (const [key, entry] of Object.entries(raw.transposes)) {
      if (typeof key !== "string" || !key.includes("::") || !entry || typeof entry !== "object") continue;
      transposes[key] = {
        semitones: clampSemitones(entry.semitones),
        updatedAt: typeof entry.updatedAt === "string" && entry.updatedAt ? entry.updatedAt : nowIso(),
      };
    }
  }

  const notes = {};
  if (raw.notes && typeof raw.notes === "object") {
    for (const [key, entry] of Object.entries(raw.notes)) {
      if (typeof key !== "string" || !key.includes("::") || !entry || typeof entry !== "object") continue;
      notes[key] = {
        text: normalizeNoteText(entry.text),
        updatedAt: typeof entry.updatedAt === "string" && entry.updatedAt ? entry.updatedAt : nowIso(),
      };
    }
  }

  const checked = {};
  if (raw.checked && typeof raw.checked === "object") {
    for (const [key, entry] of Object.entries(raw.checked)) {
      if (typeof key !== "string" || !key.includes("::") || !entry || typeof entry !== "object") continue;
      checked[key] = {
        done: Boolean(entry.done),
        updatedAt: typeof entry.updatedAt === "string" && entry.updatedAt ? entry.updatedAt : nowIso(),
      };
    }
  }

  return {
    version: 1,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : empty.updatedAt,
    playlists,
    deletedPlaylists,
    transposes,
    notes,
    checked,
  };
}

export function loadLocalUserState() {
  try {
    const raw = localStorage.getItem(USER_STATE_KEY);
    if (!raw) return createEmptyUserState();
    return normalizeUserState(JSON.parse(raw));
  } catch {
    return createEmptyUserState();
  }
}

export function saveLocalUserState(userState) {
  const norm = normalizeUserState(userState);
  localStorage.setItem(USER_STATE_KEY, JSON.stringify(norm));
  return norm;
}

export function isPendingSync() {
  try {
    return localStorage.getItem(PENDING_SYNC_KEY) === "1";
  } catch {
    return false;
  }
}

export function setPendingSync(pending) {
  try {
    if (pending) localStorage.setItem(PENDING_SYNC_KEY, "1");
    else localStorage.removeItem(PENDING_SYNC_KEY);
  } catch {
    // Ignore storage quota errors
  }
}

/* ==================== Transposes ==================== */
export function transposeKey(scopeId, trackId) {
  return `${scopeId || "all"}::${trackId}`;
}

export function getTranspose(userState, scopeId, trackId) {
  if (!userState || !trackId) return 0;
  const entry = userState.transposes?.[transposeKey(scopeId, trackId)];
  return entry ? clampSemitones(entry.semitones) : 0;
}

export function setTranspose(userState, scopeId, trackId, semitones) {
  const ts = nowIso();
  const clamped = clampSemitones(semitones);
  if (!userState.transposes) userState.transposes = {};
  userState.transposes[transposeKey(scopeId, trackId)] = {
    semitones: clamped,
    updatedAt: ts,
  };
  userState.updatedAt = ts;
  return clamped;
}

/* ==================== Notes ==================== */
export function noteKey(scopeId, trackId) {
  return `${scopeId || "all"}::${trackId}`;
}

export function getNote(userState, scopeId, trackId) {
  if (!userState || !trackId) return "";
  return userState.notes?.[noteKey(scopeId, trackId)]?.text || "";
}

export function setNote(userState, scopeId, trackId, text) {
  if (!trackId) return "";
  const ts = nowIso();
  const clean = normalizeNoteText(text);
  if (!userState.notes) userState.notes = {};
  userState.notes[noteKey(scopeId, trackId)] = {
    text: clean,
    updatedAt: ts,
  };
  userState.updatedAt = ts;
  return clean;
}

/* ==================== Checklist ==================== */
export function checkKey(scopeId, trackId) {
  return `${scopeId || "all"}::${trackId}`;
}

export function isTrackChecked(userState, scopeId, trackId) {
  if (!userState || !scopeId || scopeId === "all" || !trackId) return false;
  return Boolean(userState.checked?.[checkKey(scopeId, trackId)]?.done);
}

export function setTrackChecked(userState, scopeId, trackId, done) {
  if (!scopeId || scopeId === "all" || !trackId) return false;
  const ts = nowIso();
  const next = Boolean(done);
  if (!userState.checked) userState.checked = {};
  userState.checked[checkKey(scopeId, trackId)] = {
    done: next,
    updatedAt: ts,
  };
  userState.updatedAt = ts;
  return next;
}

/* ==================== Custom Playlists ==================== */
export function createPlaylist(userState, { name, description = "", trackIds = [] }) {
  const ts = nowIso();
  const id = `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const pl = {
    id,
    name: String(name || "Nieuwe playlist").trim() || "Nieuwe playlist",
    description: String(description || "").trim(),
    createdAt: ts,
    updatedAt: ts,
    trackIds: dedupeIds(trackIds),
  };
  if (!Array.isArray(userState.playlists)) userState.playlists = [];
  userState.playlists.push(pl);
  if (userState.deletedPlaylists) delete userState.deletedPlaylists[id];
  userState.updatedAt = ts;
  return pl;
}

export function updatePlaylist(userState, id, { name, description }) {
  const pl = (userState.playlists || []).find((p) => p.id === id);
  if (!pl) return null;
  const ts = nowIso();
  if (name !== undefined) pl.name = String(name || "").trim() || pl.name;
  if (description !== undefined) pl.description = String(description || "").trim();
  pl.updatedAt = ts;
  userState.updatedAt = ts;
  return pl;
}

export function deletePlaylist(userState, id) {
  const before = (userState.playlists || []).length;
  userState.playlists = (userState.playlists || []).filter((p) => p.id !== id);
  if (userState.playlists.length === before) return false;
  const ts = nowIso();
  if (!userState.deletedPlaylists) userState.deletedPlaylists = {};
  userState.deletedPlaylists[id] = ts;
  userState.updatedAt = ts;
  return true;
}

export function addTrackToPlaylist(userState, playlistId, trackId) {
  const pl = (userState.playlists || []).find((p) => p.id === playlistId);
  if (!pl || !trackId) return false;
  if (pl.trackIds.includes(trackId)) return false;
  const ts = nowIso();
  pl.trackIds.push(trackId);
  pl.updatedAt = ts;
  userState.updatedAt = ts;
  return true;
}

export function removeTrackFromPlaylist(userState, playlistId, trackId) {
  const pl = (userState.playlists || []).find((p) => p.id === playlistId);
  if (!pl || !trackId) return false;
  const next = pl.trackIds.filter((id) => id !== trackId);
  if (next.length === pl.trackIds.length) return false;
  const ts = nowIso();
  pl.trackIds = next;
  pl.updatedAt = ts;
  userState.updatedAt = ts;
  return true;
}

export function setPlaylistTracks(userState, playlistId, trackIds) {
  const pl = (userState.playlists || []).find((p) => p.id === playlistId);
  if (!pl) return false;
  const ts = nowIso();
  pl.trackIds = dedupeIds(trackIds);
  pl.updatedAt = ts;
  userState.updatedAt = ts;
  return true;
}

export function moveTrackInPlaylist(userState, playlistId, fromIdx, toIdx) {
  const pl = (userState.playlists || []).find((p) => p.id === playlistId);
  if (!pl) return false;
  const ids = [...pl.trackIds];
  if (fromIdx < 0 || fromIdx >= ids.length || toIdx < 0 || toIdx >= ids.length || fromIdx === toIdx) {
    return false;
  }
  const [moved] = ids.splice(fromIdx, 1);
  ids.splice(toIdx, 0, moved);
  const ts = nowIso();
  pl.trackIds = ids;
  pl.updatedAt = ts;
  userState.updatedAt = ts;
  return true;
}

/* ==================== Deterministic Merge ==================== */
function canonicalSignature(state) {
  const sortedDeleted = {};
  for (const k of Object.keys(state.deletedPlaylists || {}).sort()) {
    sortedDeleted[k] = state.deletedPlaylists[k];
  }
  const sortedTransposes = {};
  for (const k of Object.keys(state.transposes || {}).sort()) {
    const t = state.transposes[k];
    sortedTransposes[k] = { semitones: t.semitones, updatedAt: t.updatedAt };
  }
  const sortedNotes = {};
  for (const k of Object.keys(state.notes || {}).sort()) {
    const n = state.notes[k];
    sortedNotes[k] = { text: n.text, updatedAt: n.updatedAt };
  }
  const sortedChecked = {};
  for (const k of Object.keys(state.checked || {}).sort()) {
    const c = state.checked[k];
    sortedChecked[k] = { done: Boolean(c.done), updatedAt: c.updatedAt };
  }
  const playlists = [...(state.playlists || [])]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      trackIds: p.trackIds,
    }));
  return JSON.stringify({
    playlists,
    deletedPlaylists: sortedDeleted,
    transposes: sortedTransposes,
    notes: sortedNotes,
    checked: sortedChecked,
  });
}

export function hasUserContent(state) {
  const norm = normalizeUserState(state);
  return (
    norm.playlists.length > 0 ||
    Object.keys(norm.deletedPlaylists).length > 0 ||
    Object.keys(norm.transposes).length > 0 ||
    Object.keys(norm.notes).length > 0 ||
    Object.keys(norm.checked).length > 0
  );
}

export function mergeUserState(localRaw, remoteRaw) {
  const local = normalizeUserState(localRaw);
  const remote = normalizeUserState(remoteRaw);

  const deletedPlaylists = {};
  const allDeletedIds = new Set([
    ...Object.keys(local.deletedPlaylists),
    ...Object.keys(remote.deletedPlaylists),
  ]);
  for (const id of allDeletedIds) {
    const lt = local.deletedPlaylists[id];
    const rt = remote.deletedPlaylists[id];
    deletedPlaylists[id] = parseIsoMs(lt) >= parseIsoMs(rt) ? lt || rt : rt;
  }

  const localPlMap = new Map(local.playlists.map((p) => [p.id, p]));
  const remotePlMap = new Map(remote.playlists.map((p) => [p.id, p]));
  const orderedIds = [...local.playlists.map((p) => p.id)];
  for (const p of remote.playlists) {
    if (!localPlMap.has(p.id)) orderedIds.push(p.id);
  }

  const playlists = [];
  for (const id of orderedIds) {
    const lp = localPlMap.get(id);
    const rp = remotePlMap.get(id);
    let chosen = null;
    if (lp && rp) {
      chosen = parseIsoMs(lp.updatedAt) >= parseIsoMs(rp.updatedAt) ? lp : rp;
    } else {
      chosen = lp || rp;
    }
    if (!chosen) continue;
    const delTs = deletedPlaylists[id];
    if (delTs && parseIsoMs(delTs) >= parseIsoMs(chosen.updatedAt)) {
      continue;
    }
    playlists.push({
      id: chosen.id,
      name: chosen.name,
      description: chosen.description,
      createdAt: chosen.createdAt,
      updatedAt: chosen.updatedAt,
      trackIds: [...chosen.trackIds],
    });
  }

  const transposes = {};
  const allTransposeKeys = new Set([
    ...Object.keys(local.transposes),
    ...Object.keys(remote.transposes),
  ]);
  for (const key of allTransposeKeys) {
    const le = local.transposes[key];
    const re = remote.transposes[key];
    const chosen =
      le && re ? (parseIsoMs(le.updatedAt) >= parseIsoMs(re.updatedAt) ? le : re) : le || re;
    if (chosen) {
      transposes[key] = {
        semitones: clampSemitones(chosen.semitones),
        updatedAt: chosen.updatedAt,
      };
    }
  }

  const notes = {};
  const allNoteKeys = new Set([
    ...Object.keys(local.notes),
    ...Object.keys(remote.notes),
  ]);
  for (const key of allNoteKeys) {
    const le = local.notes[key];
    const re = remote.notes[key];
    const chosen =
      le && re ? (parseIsoMs(le.updatedAt) >= parseIsoMs(re.updatedAt) ? le : re) : le || re;
    if (chosen) {
      notes[key] = {
        text: normalizeNoteText(chosen.text),
        updatedAt: chosen.updatedAt,
      };
    }
  }

  const checked = {};
  const allCheckedKeys = new Set([
    ...Object.keys(local.checked),
    ...Object.keys(remote.checked),
  ]);
  for (const key of allCheckedKeys) {
    const le = local.checked[key];
    const re = remote.checked[key];
    const chosen =
      le && re ? (parseIsoMs(le.updatedAt) >= parseIsoMs(re.updatedAt) ? le : re) : le || re;
    if (chosen) {
      checked[key] = {
        done: Boolean(chosen.done),
        updatedAt: chosen.updatedAt,
      };
    }
  }

  const merged = {
    version: 1,
    updatedAt: maxIso(local.updatedAt, remote.updatedAt),
    playlists,
    deletedPlaylists,
    transposes,
    notes,
    checked,
  };

  const mergedSig = canonicalSignature(merged);
  const localSig = canonicalSignature(local);
  const remoteSig = canonicalSignature(remote);

  return {
    merged,
    localChanged: mergedSig !== localSig,
    remoteNeedsPush: mergedSig !== remoteSig,
  };
}

/* ==================== Sorting & Formatting ==================== */
export function sortPrefKey(viewId, isSearching) {
  return isSearching ? "__search__" : viewId || "all";
}

export function defaultSortForView(viewId, isSearching) {
  if (isSearching || viewId === "all") {
    return { field: "addedAt", dir: "desc" };
  }
  return { field: "custom", dir: "asc" };
}

export function loadSortPrefs() {
  try {
    const raw = localStorage.getItem(SORT_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSortPref(sortPrefs, viewId, isSearching, pref) {
  const key = sortPrefKey(viewId, isSearching);
  const next = {
    field: pref.field,
    dir: pref.dir === "desc" ? "desc" : "asc",
  };
  sortPrefs[key] = next;
  try {
    localStorage.setItem(SORT_PREFS_KEY, JSON.stringify(sortPrefs));
  } catch {
    // Ignore storage error
  }
  return next;
}

export function getSortForView(sortPrefs, viewId, isSearching) {
  const key = sortPrefKey(viewId, isSearching);
  const saved = sortPrefs?.[key];
  const allowCustom = !isSearching && viewId !== "all";
  const validFields = allowCustom ? ["custom", "addedAt", "title", "artist"] : ["addedAt", "title", "artist"];
  if (saved && validFields.includes(saved.field)) {
    return {
      field: saved.field,
      dir: saved.dir === "desc" ? "desc" : "asc",
    };
  }
  return defaultSortForView(viewId, isSearching);
}

export function sortTrackIds(ids, trackById, sortPref) {
  const list = [...ids];
  const { field, dir } = sortPref || { field: "custom", dir: "asc" };
  if (field === "custom") return list;

  const mult = dir === "desc" ? -1 : 1;
  list.sort((idA, idB) => {
    const a = trackById.get(idA);
    const b = trackById.get(idB);
    if (!a || !b) return 0;

    let cmp = 0;
    if (field === "title") {
      cmp = nlCollator.compare(a.title || "", b.title || "");
      if (cmp === 0) cmp = nlCollator.compare(a.artist || "", b.artist || "");
      return cmp * mult;
    }
    if (field === "artist") {
      cmp = nlCollator.compare(a.artist || "", b.artist || "");
      if (cmp === 0) cmp = nlCollator.compare(a.title || "", b.title || "");
      return cmp * mult;
    }
    if (field === "addedAt") {
      const ta = parseIsoMs(a.addedAt);
      const tb = parseIsoMs(b.addedAt);
      if (ta !== tb) return (ta - tb) * mult;
      return nlCollator.compare(a.title || "", b.title || "");
    }
    return 0;
  });
  return list;
}

export function formatAddedDate(isoStr) {
  const ms = parseIsoMs(isoStr);
  if (!ms) return "—";
  try {
    return nlDateFormatter.format(new Date(ms));
  } catch {
    return "—";
  }
}
