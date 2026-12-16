import { canEncryptWithKey, deriveVaultKey, decryptBop1, decryptJson } from "./crypto.js";
import {
  assetUrl,
  clearAllBlobs,
  clearAuthKey,
  clearSyncToken,
  downloadTrackOffline,
  fetchEncryptedAsset,
  getAllBlobMeta,
  getBlob,
  isTrackOfflineReady,
  loadAuthKey,
  loadSyncToken,
  putBlob,
  saveAuthKey,
  saveSyncToken,
} from "./offline-store.js?v=13";
import { DualStemEngine } from "./audio-engine.js";
import { PdfStageViewer } from "./pdf-viewer.js";
import {
  NOTE_MAX_LENGTH,
  TRANSPOSE_MAX,
  TRANSPOSE_MIN,
  addTrackToPlaylist,
  clampSemitones,
  createPlaylist,
  deletePlaylist,
  formatAddedDate,
  getNote,
  getSortForView,
  getTranspose,
  hasUserContent,
  isPendingSync,
  isTrackChecked,
  loadLocalUserState,
  loadSortPrefs,
  mergeUserState,
  moveTrackInPlaylist,
  normalizeNoteText,
  removeTrackFromPlaylist,
  saveLocalUserState,
  saveSortPref,
  setNote,
  setPendingSync,
  setTrackChecked,
  setTranspose,
  sortTrackIds,
  updatePlaylist,
} from "./user-state.js?v=13";
import { pullRemoteState, pushRemoteState, validateSyncToken } from "./sync-store.js?v=13";

const PLAYLIST_PATH = document.documentElement.dataset.playlist || "data/playlist.enc";
const VAULT_PATH = "data/vault.json";
const VIEW_ALL = "all";
const VIEW_STORAGE_KEY = "bop_view";
const MIXER_STORAGE_KEY = "bop_mixer_open";

const $ = (id) => document.getElementById(id);

const els = {
  vaultScreen: $("vault-screen"),
  vaultForm: $("vault-form"),
  vaultPassphrase: $("vault-passphrase"),
  togglePassVis: $("toggle-pass-vis"),
  passVisLabel: $("pass-vis-label"),
  rememberDevice: $("remember-device"),
  vaultError: $("vault-error"),
  unlockBtn: $("unlock-btn"),
  vaultNetworkHint: $("vault-network-hint"),

  appShell: $("app-shell"),
  connectionBadge: $("connection-badge"),
  homeBtn: $("home-btn"),
  syncBtn: $("sync-btn"),
  syncBtnIcon: $("sync-btn-icon"),
  syncDot: $("sync-dot"),
  stageModeBtn: $("stage-mode-btn"),
  lockAppBtn: $("lock-app-btn"),
  mobileTabs: Array.from(document.querySelectorAll(".mobile-tab")),
  mobileTrackCount: $("mobile-track-count"),

  trackSearch: $("track-search"),
  newPlaylistBtn: $("new-playlist-btn"),
  libraryFilterChips: Array.from(document.querySelectorAll("[data-lib-filter]")),
  libraryList: $("library-list"),
  offlineChip: $("offline-chip"),
  offlineSummary: $("offline-summary"),
  clearCacheBtn: $("clear-cache-btn"),

  listView: $("list-view"),
  heroCover: $("hero-cover"),
  heroKind: $("hero-kind"),
  heroTitle: $("hero-title"),
  heroDesc: $("hero-desc"),
  heroMeta: $("hero-meta"),
  heroPlayBtn: $("hero-play-btn"),
  heroPlayIcon: $("hero-play-icon"),
  downloadAllOfflineBtn: $("download-all-offline-btn"),
  downloadAllIcon: $("download-all-icon"),
  downloadAllHint: $("download-all-hint"),
  batchProgressWrap: $("batch-progress-wrap"),
  batchProgressFill: $("batch-progress-fill"),
  batchProgressText: $("batch-progress-text"),
  customPlActions: $("custom-pl-actions"),
  plAddTracksBtn: $("pl-add-tracks-btn"),
  plEditBtn: $("pl-edit-btn"),
  plDeleteBtn: $("pl-delete-btn"),
  unlearnedFilterBtn: $("unlearned-filter-btn"),
  sortSelect: $("sort-select"),
  sortDirBtn: $("sort-dir-btn"),
  sortDirIcon: $("sort-dir-icon"),
  trackTable: document.querySelector(".track-table"),
  thSortBtns: Array.from(document.querySelectorAll(".th-sort-btn")),
  trackList: $("track-list"),

  lyricsBackBtn: $("lyrics-back-btn"),
  activeTrackTitle: $("active-track-title"),
  activeTrackMeta: $("active-track-meta"),
  docTypeSwitch: $("doc-type-switch"),
  docLyricsBtn: $("doc-lyrics-btn"),
  docChordsBtn: $("doc-chords-btn"),
  docLeadsheetBtn: $("doc-leadsheet-btn"),
  zoomOutBtn: $("zoom-out-btn"),
  zoomFitBtn: $("zoom-fit-btn"),
  zoomInBtn: $("zoom-in-btn"),
  nightModeBtn: $("night-mode-btn"),
  pdfScrollContainer: $("pdf-scroll-container"),
  pdfEmptyState: $("pdf-empty-state"),
  pdfPages: $("pdf-pages"),

  mixerCloseBtn: $("mixer-close-btn"),
  npCover: $("np-cover"),
  npTitle: $("np-title"),
  npArtist: $("np-artist"),
  queueList: $("queue-list"),
  queueContext: $("queue-context"),
  mJumpBackBtn: $("m-jump-back-btn"),
  mPrevBtn: $("m-prev-btn"),
  mPlayBtn: $("m-play-btn"),
  mNextBtn: $("m-next-btn"),
  mJumpFwdBtn: $("m-jump-fwd-btn"),
  mRepeatBtn: $("m-repeat-btn"),
  mRepeatIcon: $("m-repeat-icon"),

  audioStatusBanner: $("audio-status-banner"),
  playerLeft: document.querySelector(".player-left"),
  pbCover: $("pb-cover"),
  pbTitle: $("pb-title"),
  pbArtist: $("pb-artist"),
  pbOffline: $("pb-offline"),
  timeCurrent: $("time-current"),
  timeTotal: $("time-total"),
  seekSlider: $("seek-slider"),
  jumpBackBtn: $("jump-back-btn"),
  prevTrackBtn: $("prev-track-btn"),
  playPauseBtn: $("play-pause-btn"),
  playPauseLabel: $("play-pause-label"),
  nextTrackBtn: $("next-track-btn"),
  jumpFwdBtn: $("jump-fwd-btn"),
  lyricsToggleBtn: $("lyrics-toggle-btn"),
  pbLoopBtn: $("pb-loop-btn"),
  pbRepeatIcon: $("pb-repeat-icon"),
  mixerToggleBtn: $("mixer-toggle-btn"),
  pbVocalToggleBtn: $("pb-vocal-toggle-btn"),
  pbVocalToggleLabel: $("pb-vocal-toggle-label"),
  pbVocalIconBtn: $("pb-vocal-icon-btn"),
  pbVocalSlider: $("pb-vocal-slider"),

  loopABtn: $("loop-a-btn"),
  loopBBtn: $("loop-b-btn"),
  loopToggleBtn: $("loop-toggle-btn"),
  loopClearBtn: $("loop-clear-btn"),
  tempoBtns: Array.from(document.querySelectorAll(".tempo-btn")),

  transposeReadout: $("transpose-readout"),
  transposeDownBtn: $("transpose-down-btn"),
  transposeResetBtn: $("transpose-reset-btn"),
  transposeUpBtn: $("transpose-up-btn"),
  transposeContextHint: $("transpose-context-hint"),

  vocalGuideSlider: $("vocal-guide-slider"),
  vocalPctReadout: $("vocal-pct-readout"),
  presetBtns: Array.from(document.querySelectorAll(".preset-btn")),
  backingSlider: $("backing-slider"),
  backingPctReadout: $("backing-pct-readout"),

  playlistModal: $("playlist-modal"),
  plModalTitle: $("pl-modal-title"),
  plForm: $("pl-form"),
  plNameInput: $("pl-name-input"),
  plDescInput: $("pl-desc-input"),

  addToPlaylistModal: $("add-to-playlist-modal"),
  atpTrackLabel: $("atp-track-label"),
  atpList: $("atp-list"),
  atpQuickForm: $("atp-quick-form"),
  atpNewName: $("atp-new-name"),

  pickTracksModal: $("pick-tracks-modal"),
  pickModalTitle: $("pick-modal-title"),
  pickSearchInput: $("pick-search-input"),
  pickTracksList: $("pick-tracks-list"),

  syncModal: $("sync-modal"),
  syncStatusDotLg: $("sync-status-dot-lg"),
  syncStatusText: $("sync-status-text"),
  syncLastTime: $("sync-last-time"),
  syncNowBtn: $("sync-now-btn"),
  syncReunlockHint: $("sync-reunlock-hint"),
  syncReunlockBtn: $("sync-reunlock-btn"),
  syncTokenForm: $("sync-token-form"),
  syncTokenInput: $("sync-token-input"),
  syncTokenVisBtn: $("sync-token-vis-btn"),
  syncError: $("sync-error"),
  syncSaveTokenBtn: $("sync-save-token-btn"),
  syncCopyLinkBtn: $("sync-copy-link-btn"),
  syncClearTokenBtn: $("sync-clear-token-btn"),

  confirmModal: $("confirm-modal"),
  confirmTitle: $("confirm-title"),
  confirmBody: $("confirm-body"),
  confirmOkBtn: $("confirm-ok-btn"),

  noteModal: $("note-modal"),
  noteModalSub: $("note-modal-sub"),
  noteForm: $("note-form"),
  noteModalInput: $("note-modal-input"),
  noteCharCount: $("note-char-count"),
  noteClearBtn: $("note-clear-btn"),
};

const state = {
  vaultMeta: null,
  cryptoKey: null,
  playlist: null,
  tracks: [],
  trackById: new Map(),
  setlists: [],
  userState: loadLocalUserState(),
  sortPrefs: loadSortPrefs(),
  libFilter: "all",
  blobMetaMap: new Map(),
  coverUrls: new Map(),
  coverHues: new Map(),
  coverLoading: new Set(),
  coverFailed: new Set(),
  activeTrackId: null,
  activeDocKind: "lyrics",
  viewId: VIEW_ALL,
  searchQuery: "",
  filterUnlearned: false,
  context: { key: null, scopeId: VIEW_ALL, label: "", ids: [] },
  contexts: new Map(),
  isSeeking: false,
  isPlaying: false,
  repeatMode: "off",
  transportReady: false,
  lastNonZeroVocal: 25,
  loadingTrackToken: 0,
  lastEngineState: null,
  batchBusy: false,
  playlistRefreshInFlight: false,
  lastPlaylistCheckAt: 0,

  syncToken: "",
  syncSha: null,
  syncStatus: "idle",
  syncLastAt: null,
  syncError: "",
  syncTimer: null,
  syncInFlight: false,
  pendingHashToken: null,

  modalPlMode: "create",
  modalPlId: null,
  modalAtpTrackId: null,
  modalPickPlId: null,
  modalNoteTarget: null,
  noteSaveTimers: new Map(),
  confirmAction: null,
  dragTrackId: null,
};

const engine = new DualStemEngine();
const pdfViewer = new PdfStageViewer(els.pdfScrollContainer, els.pdfPages, els.pdfEmptyState);

/* ==================== Helpers ==================== */
function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function formatTotalDuration(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h} u ${m} min`;
  return `${m} min ${r} sec`;
}

function formatSemitones(semi) {
  const n = clampSemitones(semi);
  if (n === 0) return "0";
  return n > 0 ? `+${n} st` : `${n} st`;
}

function hueFor(str) {
  let h = 0;
  for (const ch of String(str || "")) h = (h * 31 + ch.codePointAt(0)) % 3600;
  return Math.round(h / 10);
}

function initials(str) {
  const clean = String(str || "?").replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  if (!clean) return "♪";
  const words = clean.split(/\s+/).filter((w) => !/^(the|de|het)$/i.test(w));
  const list = words.length ? words : clean.split(/\s+/);
  if (list.length === 1) return list[0].slice(0, 2).toUpperCase();
  return (list[0][0] + list[1][0]).toUpperCase();
}

function extractDominantHue(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        let sinSum = 0;
        let cosSum = 0;
        let weightSum = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const d = max - min;
          if (d < 0.08) continue;
          const l = (max + min) / 2;
          const s = d / (1 - Math.abs(2 * l - 1) || 1);
          let h = 0;
          if (max === r) h = ((g - b) / d) % 6;
          else if (max === g) h = (b - r) / d + 2;
          else h = (r - g) / d + 4;
          const deg = (h * 60 + 360) % 360;
          const w = s * (1 - Math.abs(l - 0.5));
          const rad = (deg * Math.PI) / 180;
          sinSum += Math.sin(rad) * w;
          cosSum += Math.cos(rad) * w;
          weightSum += w;
        }
        if (weightSum <= 0.01) {
          resolve(null);
          return;
        }
        const angle = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
        resolve(Math.round(angle));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function refreshCoverSlotsForTrack(trackId) {
  const url = state.coverUrls.get(trackId);
  if (!url) return;
  for (const el of document.querySelectorAll(`[data-cover-id="${CSS.escape(trackId)}"]`)) {
    el.classList.add("has-img");
    el.innerHTML = `<img src="${url}" alt="" />`;
  }
  for (const el of document.querySelectorAll(`[data-cover-tile="${CSS.escape(trackId)}"]`)) {
    el.innerHTML = `<img src="${url}" alt="" />`;
  }
  const hue = state.coverHues.get(trackId);
  if (typeof hue === "number") {
    if (trackId === state.activeTrackId) {
      els.appShell.style.setProperty("--np-hue", String(hue));
    }
    if (!state.searchQuery.trim() && state.viewId !== VIEW_ALL) {
      const col = getCollectionById(state.viewId);
      if (col && col.trackIds[0] === trackId) {
        els.listView.style.setProperty("--hue", String(hue));
      }
    }
  }
}

async function ensureTrackCover(track) {
  if (!track || !track.coverPath || !state.cryptoKey) return;
  if (state.coverUrls.has(track.id) || state.coverLoading.has(track.id) || state.coverFailed.has(track.id)) return;
  state.coverLoading.add(track.id);
  try {
    const enc = await fetchEncryptedAsset(track.coverPath, track.coverHash || track.contentHash || "", {
      saveToOffline: true,
    });
    const plain = await decryptBop1(enc, state.cryptoKey);
    const blob = new Blob([plain], { type: "image/jpeg" });
    const url = URL.createObjectURL(blob);
    state.coverUrls.set(track.id, url);
    const hue = await extractDominantHue(url);
    if (typeof hue === "number") state.coverHues.set(track.id, hue);
    refreshCoverSlotsForTrack(track.id);
  } catch (err) {
    state.coverFailed.add(track.id);
    console.warn("Cover laden mislukt:", track.id, err);
  } finally {
    state.coverLoading.delete(track.id);
  }
}

function trackCoverHtml(track) {
  if (!track) return `<div class="cover empty"><svg class="ic"><use href="#i-note" /></svg></div>`;
  const url = state.coverUrls.get(track.id);
  if (url) {
    return `<div class="cover has-img" data-cover-id="${escapeHtml(track.id)}"><img src="${url}" alt="" /></div>`;
  }
  if (track.coverPath) ensureTrackCover(track);
  const label = track.artist || track.title;
  return `<div class="cover" data-cover-id="${escapeHtml(track.id)}" style="--h:${hueFor(label)}">${escapeHtml(initials(label))}</div>`;
}

function setlistCoverHtml(collection) {
  const tracks = (collection.trackIds || []).map((id) => state.trackById.get(id)).filter(Boolean);
  if (tracks.length === 0) {
    return `<div class="cover empty"><svg class="ic"><use href="#i-list" /></svg></div>`;
  }
  if (tracks.length < 4) return trackCoverHtml(tracks[0]);
  const tiles = tracks
    .slice(0, 4)
    .map((t) => {
      const url = state.coverUrls.get(t.id);
      if (url) {
        return `<span data-cover-tile="${escapeHtml(t.id)}"><img src="${url}" alt="" /></span>`;
      }
      if (t.coverPath) ensureTrackCover(t);
      const label = t.artist || t.title;
      return `<span data-cover-tile="${escapeHtml(t.id)}" style="--h:${hueFor(label)}">${escapeHtml(initials(label))}</span>`;
    })
    .join("");
  return `<div class="cover mosaic">${tiles}</div>`;
}

function allSongsCoverHtml() {
  return `<div class="cover all-songs"><svg class="ic"><use href="#i-note" /></svg></div>`;
}

function searchCoverHtml() {
  return `<div class="cover" style="--h:200"><svg class="ic" style="width:45%;height:45%"><use href="#i-search" /></svg></div>`;
}

function paintSlider(el) {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const val = Number(el.value || 0);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  el.style.setProperty("--fill", `${pct}%`);
}

function isMobileLayout() {
  return window.matchMedia("(max-width: 899px)").matches;
}

function slugify(str) {
  return String(str || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

let rerenderTimer = null;
function rerenderPdfSoon(delay = 80) {
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => pdfViewer.rerender(), delay);
}

/* ==================== Data & Collections ==================== */
function normalizePlaylist(playlist) {
  const tracks = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
  state.tracks = tracks;
  state.trackById = new Map(tracks.map((t) => [t.id, t]));

  const raw = Array.isArray(playlist?.setlists) ? playlist.setlists : [];
  const seen = new Set();
  state.setlists = raw.map((s, i) => {
    let id = s.id || slugify(s.name) || `setlijst-${i + 1}`;
    while (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    return {
      id,
      kind: "setlist",
      name: s.name || `Setlijst ${i + 1}`,
      description: s.description || "",
      date: s.date || "",
      trackIds: (Array.isArray(s.trackIds) ? s.trackIds : []).filter((tid) => state.trackById.has(tid)),
    };
  });
}

function getCollectionById(id) {
  if (!id || id === VIEW_ALL) return null;
  const sl = state.setlists.find((s) => s.id === id);
  if (sl) return sl;
  const pl = (state.userState.playlists || []).find((p) => p.id === id);
  if (pl) {
    return {
      ...pl,
      kind: "custom",
      trackIds: (pl.trackIds || []).filter((tid) => state.trackById.has(tid)),
    };
  }
  return null;
}

function sumDuration(ids) {
  return ids.reduce((acc, id) => acc + (state.trackById.get(id)?.durationSec || 0), 0);
}

function offlineCount(ids) {
  return ids.filter((id) => {
    const t = state.trackById.get(id);
    return t && isTrackOfflineReady(t, state.blobMetaMap);
  }).length;
}

function getViewSections() {
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    const sortPref = getSortForView(state.sortPrefs, VIEW_ALL, true);
    const matching = state.tracks
      .filter((t) => (t.title || "").toLowerCase().includes(q) || (t.artist || "").toLowerCase().includes(q))
      .map((t) => t.id);
    return [
      {
        key: "search",
        scopeId: VIEW_ALL,
        title: null,
        label: "Zoekresultaten",
        ids: sortTrackIds(matching, state.trackById, sortPref),
        totalCount: matching.length,
        checkedCount: 0,
        allowChecklist: false,
        isCustomPlaylist: false,
        canReorder: false,
      },
    ];
  }

  if (state.viewId !== VIEW_ALL) {
    const col = getCollectionById(state.viewId);
    if (col) {
      const sortPref = getSortForView(state.sortPrefs, col.id, false);
      const sortedIds = sortTrackIds(col.trackIds, state.trackById, sortPref);
      const checkedCount = sortedIds.filter((id) => isTrackChecked(state.userState, col.id, id)).length;
      const visibleIds = state.filterUnlearned
        ? sortedIds.filter((id) => !isTrackChecked(state.userState, col.id, id))
        : sortedIds;
      return [
        {
          key: `col:${col.id}`,
          scopeId: col.id,
          title: null,
          label: col.name,
          ids: visibleIds,
          totalCount: sortedIds.length,
          checkedCount,
          allowChecklist: true,
          isCustomPlaylist: col.kind === "custom",
          canReorder: col.kind === "custom" && sortPref.field === "custom" && !state.filterUnlearned,
        },
      ];
    }
  }

  const sortPref = getSortForView(state.sortPrefs, VIEW_ALL, false);
  const allIds = sortTrackIds(
    state.tracks.map((t) => t.id),
    state.trackById,
    sortPref
  );
  return [
    {
      key: "all",
      scopeId: VIEW_ALL,
      title: null,
      label: "Alle nummers",
      ids: allIds,
      totalCount: allIds.length,
      checkedCount: 0,
      allowChecklist: false,
      isCustomPlaylist: false,
      canReorder: false,
    },
  ];
}

/* ==================== Network & Cloud Sync ==================== */
function updateConnectionBadge() {
  const online = navigator.onLine;
  els.connectionBadge.textContent = online ? "Online" : "Offline modus";
  els.connectionBadge.classList.toggle("is-offline", !online);
  els.vaultNetworkHint.textContent = online
    ? "Verbonden — klaar om oefenlijst op te halen"
    : "Offline modus — gebruikt lokaal opgeslagen kluis";
  updateSyncUi();
}

function updateSyncUi() {
  const st = state.syncStatus;
  let dotClass = "";
  let text = "Cloud-sync gereed";
  let icon = "#i-cloud";

  if (!navigator.onLine) {
    icon = "#i-cloud-off";
    dotClass = isPendingSync() ? "is-pending" : "";
    text = isPendingSync()
      ? "Offline — wijzigingen wachten op internet"
      : "Offline modus (lokale kopie actief)";
  } else if (st === "syncing") {
    dotClass = "is-syncing";
    text = "Synchroniseren met cloud…";
  } else if (st === "error") {
    dotClass = "is-error";
    text = state.syncError || "Synchronisatie mislukt";
  } else if (st === "pending") {
    dotClass = "is-pending";
    text = "Lokale wijzigingen wachten op sync";
  } else if (st === "readonly") {
    dotClass = "";
    text = state.syncToken
      ? "Sync gereed"
      : "Alleen lezen (voeg token toe om zelf te schrijven)";
  } else if (st === "synced") {
    dotClass = "is-synced";
    text = state.syncToken
      ? "Gesynchroniseerd (lezen & schrijven)"
      : "Gesynchroniseerd (alleen lezen)";
  }

  if (els.syncBtnIcon) els.syncBtnIcon.setAttribute("href", icon);
  if (els.syncDot) els.syncDot.className = `sync-dot${dotClass ? ` ${dotClass}` : ""}`;
  if (els.syncBtn) els.syncBtn.title = `Cloud-synchronisatie: ${text}`;
  if (els.syncStatusDotLg) els.syncStatusDotLg.className = `sync-dot-lg${dotClass ? ` ${dotClass}` : ""}`;
  if (els.syncStatusText) els.syncStatusText.textContent = text;
  if (els.syncLastTime) {
    if (state.syncLastAt) {
      const d = new Date(state.syncLastAt);
      els.syncLastTime.textContent = `Laatst bijgewerkt: ${d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}`;
    } else {
      els.syncLastTime.textContent = state.syncToken
        ? "Token ingesteld voor sytsedewitte-hub/band-oefenplayer-sync"
        : "Leest automatisch gedeelde playlists & transposities";
    }
  }

  const hasToken = Boolean(state.syncToken);
  if (els.syncCopyLinkBtn) els.syncCopyLinkBtn.hidden = !hasToken;
  if (els.syncClearTokenBtn) els.syncClearTokenBtn.hidden = !hasToken;
  if (els.syncReunlockHint) {
    els.syncReunlockHint.hidden = !(hasToken && state.cryptoKey && !canEncryptWithKey(state.cryptoKey));
  }
}

async function syncWithCloud({ silent = true } = {}) {
  if (!state.cryptoKey || state.syncInFlight) return;
  state.syncInFlight = true;
  state.syncStatus = "syncing";
  state.syncError = "";
  updateSyncUi();

  try {
    const remote = await pullRemoteState(state.cryptoKey, state.syncToken);
    if (remote.sha) state.syncSha = remote.sha;

    const { merged, localChanged, remoteNeedsPush } = mergeUserState(state.userState, remote.state);
    if (localChanged) {
      state.userState = saveLocalUserState(merged);
      if (state.viewId !== VIEW_ALL && !getCollectionById(state.viewId)) {
        state.viewId = VIEW_ALL;
      }
      renderTrackList();
      if (state.activeTrackId) {
        const activeSemi = getTranspose(state.userState, state.context.scopeId || VIEW_ALL, state.activeTrackId);
        updateTransposeUi(activeSemi);
        engine.setSemitones(activeSemi);
      }
    }

    const shouldPush =
      Boolean(state.syncToken) &&
      navigator.onLine &&
      (remoteNeedsPush || isPendingSync() || (remote.source === "remote-empty" && hasUserContent(state.userState)));

    if (shouldPush) {
      if (!canEncryptWithKey(state.cryptoKey)) {
        state.syncStatus = "error";
        state.syncError = "Ontgrendel één keer opnieuw om cloud-wijzigingen te versleutelen.";
        updateSyncUi();
        return;
      }
      const snapshotUpdatedAt = state.userState.updatedAt;
      const pushed = await pushRemoteState(state.userState, state.cryptoKey, state.syncToken, state.syncSha);
      state.syncSha = pushed.sha;
      const post = mergeUserState(state.userState, pushed.state);
      state.userState = saveLocalUserState(post.merged);
      if (state.userState.updatedAt === snapshotUpdatedAt && !post.remoteNeedsPush) {
        setPendingSync(false);
        state.syncLastAt = new Date().toISOString();
        state.syncStatus = "synced";
      } else {
        setPendingSync(true);
        state.syncStatus = "pending";
        clearTimeout(state.syncTimer);
        state.syncTimer = setTimeout(() => {
          syncWithCloud({ silent: true });
        }, 1200);
      }
    } else if (remote.source === "offline-empty" || remote.source === "offline-cache") {
      state.syncStatus = isPendingSync() ? "pending" : "synced";
    } else if (state.syncToken) {
      setPendingSync(false);
      state.syncLastAt = new Date().toISOString();
      state.syncStatus = "synced";
    } else if (isPendingSync()) {
      state.syncStatus = "readonly";
      state.syncLastAt = new Date().toISOString();
    } else {
      state.syncLastAt = new Date().toISOString();
      state.syncStatus = "synced";
    }
  } catch (err) {
    console.warn("Cloud sync fout:", err);
    state.syncStatus = "error";
    state.syncError = err?.message || "Synchronisatie mislukt.";
    if (!silent) setBanner(state.syncError, 4000);
  } finally {
    state.syncInFlight = false;
    updateSyncUi();
  }
}

function scheduleCloudPush() {
  setPendingSync(true);
  if (!state.syncToken) {
    state.syncStatus = "readonly";
    updateSyncUi();
    return;
  }
  if (!navigator.onLine) {
    state.syncStatus = "pending";
    updateSyncUi();
    return;
  }
  state.syncStatus = "pending";
  updateSyncUi();
  clearTimeout(state.syncTimer);
  state.syncTimer = setTimeout(() => {
    syncWithCloud({ silent: true });
  }, 1200);
}

async function fetchVaultMeta() {
  try {
    const resp = await fetch(assetUrl(VAULT_PATH), { cache: "no-store" });
    if (resp.ok) {
      const meta = await resp.json();
      localStorage.setItem("bop_vault_meta", JSON.stringify(meta));
      return meta;
    }
  } catch {
    // Fall back to cached metadata when offline
  }
  const cached = localStorage.getItem("bop_vault_meta");
  if (cached) return JSON.parse(cached);
  throw new Error("Kluis-metadata kon niet worden geladen (geen internet en nog geen offline kopie).");
}

async function fetchEncryptedPlaylist() {
  try {
    const resp = await fetch(assetUrl(PLAYLIST_PATH), { cache: "no-store" });
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      await putBlob(PLAYLIST_PATH, buf, String(buf.byteLength));
      return buf;
    }
  } catch {
    // Offline fallback
  }
  const cached = await getBlob(PLAYLIST_PATH);
  if (cached) return cached;
  throw new Error("Oefenlijst is niet bereikbaar. Open één keer met internet of sla tracks offline op.");
}

/* ==================== UI state & Modals ==================== */
let bannerTimer = null;
function setBanner(msg, autoHideMs = 0) {
  clearTimeout(bannerTimer);
  if (!msg) {
    els.audioStatusBanner.hidden = true;
    els.audioStatusBanner.textContent = "";
    return;
  }
  els.audioStatusBanner.hidden = false;
  els.audioStatusBanner.textContent = msg;
  if (autoHideMs) bannerTimer = setTimeout(() => setBanner(""), autoHideMs);
}

function hasOpenModal() {
  return Boolean(document.querySelector(".modal-backdrop:not([hidden])"));
}

function openModal(el) {
  if (!el) return;
  el.hidden = false;
}

function closeModal(el) {
  if (!el) return;
  el.hidden = true;
}

function closeAllModals() {
  for (const m of document.querySelectorAll(".modal-backdrop")) m.hidden = true;
}

function openConfirmDialog({ title, body, okText = "Bevestigen", danger = false, onConfirm }) {
  els.confirmTitle.textContent = title;
  els.confirmBody.textContent = body;
  els.confirmOkBtn.textContent = okText;
  els.confirmOkBtn.classList.toggle("danger-btn", danger);
  state.confirmAction = onConfirm;
  openModal(els.confirmModal);
}

function setTransportEnabled(enabled) {
  state.transportReady = enabled;
  for (const b of [
    els.seekSlider,
    els.jumpBackBtn,
    els.playPauseBtn,
    els.jumpFwdBtn,
    els.loopABtn,
    els.loopBBtn,
    els.loopToggleBtn,
    els.loopClearBtn,
    els.mJumpBackBtn,
    els.mPlayBtn,
    els.mJumpFwdBtn,
  ]) {
    b.disabled = !enabled;
  }
  updateTransposeUi(engine.semitones);
  updateLoopButtons(state.lastEngineState);
  updatePrevNextButtons();
}

function setMainView(view) {
  els.appShell.dataset.view = view;
  els.lyricsToggleBtn.setAttribute("aria-pressed", String(view === "lyrics"));
  if (view === "lyrics") rerenderPdfSoon();
}

function setMobileTab(tab) {
  els.appShell.dataset.mobileTab = tab;
  for (const btn of els.mobileTabs) btn.classList.toggle("is-active", btn.dataset.tab === tab);
  if (tab === "setlist") setMainView("list");
  if (tab === "stage") setMainView("lyrics");
}

function openLyrics() {
  setMainView("lyrics");
  if (isMobileLayout()) setMobileTab("stage");
}

function setMixerOpen(open, persist = true) {
  els.appShell.classList.toggle("mixer-open", open);
  els.mixerToggleBtn.setAttribute("aria-pressed", String(open));
  if (persist) localStorage.setItem(MIXER_STORAGE_KEY, open ? "1" : "0");
  rerenderPdfSoon(120);
}

async function refreshBlobMeta() {
  state.blobMetaMap = await getAllBlobMeta();
}

/* ==================== Rendering ==================== */
function renderLibrary() {
  const total = state.tracks.length;
  els.mobileTrackCount.textContent = String(total);
  const off = offlineCount(state.tracks.map((t) => t.id));
  els.offlineSummary.textContent = `${off} / ${total} offline klaar`;
  els.offlineChip.textContent = `${off} offline`;

  for (const chip of els.libraryFilterChips) {
    chip.classList.toggle("is-active", chip.dataset.libFilter === state.libFilter);
  }

  const ctxKey = state.context.key || "";
  const items = [];
  if (state.libFilter === "all") {
    items.push({
      id: VIEW_ALL,
      title: "Alle nummers",
      sub: `Bibliotheek • ${total} ${total === 1 ? "nummer" : "nummers"}`,
      cover: allSongsCoverHtml(),
      isContext: ctxKey === "all",
    });
  }
  if (state.libFilter === "all" || state.libFilter === "setlists") {
    for (const sl of state.setlists) {
      items.push({
        id: sl.id,
        title: sl.name,
        sub: `Setlijst • ${sl.trackIds.length} ${sl.trackIds.length === 1 ? "nummer" : "nummers"}`,
        cover: setlistCoverHtml(sl),
        isContext: ctxKey === `col:${sl.id}`,
      });
    }
  }
  if (state.libFilter === "all" || state.libFilter === "custom") {
    for (const rawPl of state.userState.playlists || []) {
      const pl = getCollectionById(rawPl.id);
      if (!pl) continue;
      items.push({
        id: pl.id,
        title: pl.name,
        sub: `Eigen playlist • ${pl.trackIds.length} ${pl.trackIds.length === 1 ? "nummer" : "nummers"}`,
        cover: setlistCoverHtml(pl),
        isContext: ctxKey === `col:${pl.id}`,
      });
    }
  }

  if (items.length === 0) {
    els.libraryList.innerHTML = `<li class="empty-row" style="padding:16px 10px;font-size:0.875rem;">Nog geen eigen playlists. Tik op + om er één te maken.</li>`;
    return;
  }

  els.libraryList.innerHTML = items
    .map((it) => {
      const active = !state.searchQuery.trim() && state.viewId === it.id;
      const playing = it.isContext && state.isPlaying;
      return `<li>
        <button type="button" class="lib-item${active ? " is-active" : ""}${it.isContext ? " is-context" : ""}" data-view-id="${escapeHtml(it.id)}">
          ${it.cover}
          <span class="lib-item-text">
            <span class="lib-item-title">${escapeHtml(it.title)}</span>
            <span class="lib-item-sub">${escapeHtml(it.sub)}</span>
          </span>
          ${playing ? `<span class="lib-item-playing" title="Speelt nu"><svg class="ic ic-sm"><use href="#i-vocal" /></svg></span>` : ""}
        </button>
      </li>`;
    })
    .join("");
}

function renderSortControls() {
  const isSearching = Boolean(state.searchQuery.trim());
  const viewId = isSearching ? VIEW_ALL : state.viewId;
  const allowCustom = !isSearching && viewId !== VIEW_ALL;
  const sortPref = getSortForView(state.sortPrefs, viewId, isSearching);

  const opts = [];
  if (allowCustom) opts.push({ value: "custom", label: "Eigen volgorde" });
  opts.push({ value: "addedAt", label: "Datum toegevoegd" });
  opts.push({ value: "title", label: "Titel" });
  opts.push({ value: "artist", label: "Artiest" });

  els.sortSelect.innerHTML = opts
    .map((o) => `<option value="${o.value}">${o.label}</option>`)
    .join("");
  els.sortSelect.value = sortPref.field;

  const isCustom = sortPref.field === "custom";
  els.sortDirBtn.disabled = isCustom;
  els.sortDirIcon.setAttribute("href", sortPref.dir === "desc" ? "#i-arrow-down" : "#i-arrow-up");
  els.sortDirBtn.title = isCustom
    ? "Sorteer op titel, artiest of datum om richting te wisselen"
    : sortPref.dir === "desc"
      ? "Aflopend (klik voor oplopend)"
      : "Oplopend (klik voor aflopend)";

  for (const btn of els.thSortBtns) {
    const active = btn.dataset.sortField === sortPref.field;
    btn.classList.toggle("is-sorted", active);
    const arrow = btn.querySelector(".sort-arrow");
    if (arrow) {
      arrow.textContent = active ? (sortPref.dir === "desc" ? " ↓" : " ↑") : "";
    }
  }
}

function renderHero(sections) {
  const searching = Boolean(state.searchQuery.trim());
  const allIds = [...new Set(sections.flatMap((s) => s.ids))];
  const primary = sections[0];
  const allowChecklist = Boolean(primary?.allowChecklist);
  let hue = 262;
  let kind = "Setlijst";
  let title = "Alle nummers";
  let desc = "";
  let cover = allSongsCoverHtml();
  let isCustom = false;

  if (searching) {
    hue = 200;
    kind = "Zoeken";
    title = `“${state.searchQuery.trim()}”`;
    cover = searchCoverHtml();
  } else if (state.viewId !== VIEW_ALL) {
    const col = getCollectionById(state.viewId);
    if (col) {
      hue = state.coverHues.get(col.trackIds[0]) ?? hueFor(col.name);
      kind = col.kind === "custom" ? "Eigen playlist" : "Setlijst";
      title = col.name;
      desc = [col.description, col.date].filter(Boolean).join(" • ");
      cover = setlistCoverHtml(col);
      isCustom = col.kind === "custom";
    }
  } else {
    kind = "Bibliotheek";
    desc = "Alle nummers in de oefenplayer";
  }

  els.listView.style.setProperty("--hue", String(hue));
  els.heroCover.innerHTML = cover;
  els.heroKind.textContent = kind;
  els.heroTitle.textContent = title;
  els.heroDesc.textContent = desc;
  els.heroDesc.hidden = !desc;
  els.customPlActions.hidden = !isCustom;

  if (els.unlearnedFilterBtn) {
    els.unlearnedFilterBtn.hidden = !allowChecklist;
    els.unlearnedFilterBtn.setAttribute("aria-pressed", String(allowChecklist && state.filterUnlearned));
  }

  const n = allIds.length;
  const off = offlineCount(allIds);
  const progressHtml =
    allowChecklist && primary.totalCount > 0
      ? `<span class="hero-progress-item"> • <span class="hero-progress" title="${primary.checkedCount} van ${primary.totalCount} afgevinkt">${primary.checkedCount}/${primary.totalCount}</span></span>`
      : "";
  els.heroMeta.innerHTML = `<strong>Band Oefenplayer</strong> • ${n} ${n === 1 ? "nummer" : "nummers"}, ${escapeHtml(
    formatTotalDuration(sumDuration(allIds))
  )}${n ? ` • ${off} offline` : ""}${progressHtml}`;

  const allReady = n > 0 && off === n;
  els.downloadAllIcon.setAttribute("href", allReady ? "#i-downloaded" : "#i-download");
  els.downloadAllOfflineBtn.classList.toggle("is-done", allReady);
  els.downloadAllOfflineBtn.disabled = n === 0 || state.batchBusy;
  els.downloadAllHint.textContent = allReady ? "Offline beschikbaar" : "Offline opslaan";
  els.downloadAllHint.hidden = state.batchBusy;
  els.heroPlayBtn.disabled = n === 0;
  updateHeroPlayIcon();
}

function autoSizeNoteInput(el) {
  if (!el) return;
  const row = el.closest(".track-row");
  const isExpanded = Boolean(row?.classList.contains("is-active") || document.activeElement === el);
  if (!el.value || !isExpanded) {
    el.style.height = "";
    return;
  }
  el.style.height = "auto";
  if (el.scrollHeight > 0) {
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 32), 78)}px`;
  } else {
    el.style.height = "";
  }
}

function autoSizeVisibleNoteInputs() {
  for (const el of els.trackList.querySelectorAll("[data-note-input]")) {
    autoSizeNoteInput(el);
  }
}

function trackRowHtml(track, index, section, totalInList) {
  const active = track.id === state.activeTrackId;
  const ready = isTrackOfflineReady(track, state.blobMetaMap);
  const semi = getTranspose(state.userState, section.scopeId, track.id);
  const noteText = getNote(state.userState, section.scopeId, track.id);
  const hasNote = Boolean(noteText);
  const checked = Boolean(section.allowChecklist && isTrackChecked(state.userState, section.scopeId, track.id));
  const pills = [];
  if (track.isDemo) pills.push(`<span class="mini-pill is-demo">Kalibratie</span>`);
  if (track.lyricsPath) pills.push(`<span class="mini-pill">Tekst</span>`);
  if (track.chordsPath) pills.push(`<span class="mini-pill">Akkoorden</span>`);
  if (track.leadsheetPath) pills.push(`<span class="mini-pill">Leadsheet</span>`);

  const checkCell = section.allowChecklist
    ? `<div class="tr-check"><button type="button" class="track-check-btn${
        checked ? " is-checked" : ""
      }" role="checkbox" aria-checked="${checked}" data-action="toggle-check" data-scope-id="${escapeHtml(
        section.scopeId
      )}" data-track-id="${escapeHtml(track.id)}" title="${
        checked ? "Markeer als nog te oefenen" : "Markeer als gekend"
      }" aria-label="Gekend: ${escapeHtml(track.title)}"><svg class="ic ic-sm"><use href="#i-check" /></svg></button></div>`
    : "";

  const reorderBtns = section.canReorder
    ? `<span class="drag-handle" title="Sleep om volgorde te wijzigen" aria-hidden="true"><svg class="ic ic-sm"><use href="#i-drag" /></svg></span>
       <button type="button" class="row-action-btn" data-action="move-up" data-track-id="${escapeHtml(track.id)}" title="Omhoog" aria-label="Verplaats omhoog" ${index === 0 ? "disabled" : ""}><svg class="ic ic-sm"><use href="#i-chevron-up" /></svg></button>
       <button type="button" class="row-action-btn" data-action="move-down" data-track-id="${escapeHtml(track.id)}" title="Omlaag" aria-label="Verplaats omlaag" ${index === totalInList - 1 ? "disabled" : ""}><svg class="ic ic-sm"><use href="#i-chevron-down" /></svg></button>`
    : "";

  const removeBtn = section.isCustomPlaylist
    ? `<button type="button" class="row-action-btn remove-btn" data-action="remove-from-playlist" data-track-id="${escapeHtml(track.id)}" title="Verwijder uit playlist" aria-label="Verwijder uit playlist"><svg class="ic ic-sm"><use href="#i-close" /></svg></button>`
    : "";

  return `<li class="track-row${active ? " is-active" : ""}${active && state.isPlaying ? " is-playing" : ""}${
    checked ? " is-checked" : ""
  }" data-track-id="${escapeHtml(track.id)}" data-scope-id="${escapeHtml(section.scopeId)}" draggable="${
    section.canReorder ? "true" : "false"
  }" role="option" aria-selected="${active}">
    ${checkCell}
    <button type="button" class="track-main" data-action="select" data-track-id="${escapeHtml(track.id)}" data-ctx="${escapeHtml(section.key)}">
      <span class="tr-num"><span class="num">${index + 1}</span><svg class="ic"><use href="#i-play" /></svg><span class="eq"><i></i><i></i><i></i></span></span>
      ${trackCoverHtml(track)}
      <span class="tr-text">
        <span class="tr-title">${escapeHtml(track.title)}</span>
        <span class="tr-artist">${
          ready ? `<span class="offline-dot" title="Offline beschikbaar"><svg class="ic"><use href="#i-downloaded" /></svg></span>` : ""
        }<span class="tr-artist-name">${escapeHtml(track.artist || "Onbekende artiest")}</span>${
          semi !== 0 ? `<span class="transpose-pill" title="Getransponeerd">${escapeHtml(formatSemitones(semi))}</span>` : ""
        }</span>
      </span>
      <span class="tr-docs">${pills.join("")}</span>
      <span class="tr-added">${escapeHtml(formatAddedDate(track.addedAt))}</span>
      <span class="tr-dur">${formatTime(track.durationSec)}</span>
    </button>
    <div class="tr-notes">
      <textarea
        rows="1"
        class="note-inline-input"
        data-note-input="1"
        data-scope-id="${escapeHtml(section.scopeId)}"
        data-track-id="${escapeHtml(track.id)}"
        data-saved-value="${escapeHtml(noteText)}"
        title="${escapeHtml(noteText || "Voeg aantekening toe…")}"
        placeholder="Notitie…"
        maxlength="${NOTE_MAX_LENGTH}"
        aria-label="Aantekening voor ${escapeHtml(track.title)}"
      >${escapeHtml(noteText)}</textarea>
      <button type="button" class="note-expand-btn" data-action="edit-note" data-scope-id="${escapeHtml(
        section.scopeId
      )}" data-track-id="${escapeHtml(track.id)}" title="Open volledig notitievenster" aria-label="Open volledig notitievenster"><svg class="ic"><use href="#i-stage" /></svg></button>
    </div>
    <div class="row-actions">
      ${reorderBtns}
      <button type="button" class="row-action-btn note-mobile-btn${hasNote ? " has-note" : ""}" data-action="edit-note" data-scope-id="${escapeHtml(
        section.scopeId
      )}" data-track-id="${escapeHtml(track.id)}" title="${
        hasNote ? `Aantekening: ${escapeHtml(noteText)}` : "Aantekening toevoegen"
      }" aria-label="Aantekening bewerken"><svg class="ic ic-sm"><use href="#i-sticky-note" /></svg></button>
      <button type="button" class="row-action-btn" data-action="add-to-playlist" data-track-id="${escapeHtml(track.id)}" title="Toevoegen aan playlist" aria-label="Toevoegen aan playlist"><svg class="ic ic-sm"><use href="#i-playlist-add" /></svg></button>
      ${removeBtn}
      <button type="button" class="track-offline-btn${ready ? " is-done" : ""}" data-action="offline" data-track-id="${escapeHtml(
        track.id
      )}" title="${ready ? "Offline opgeslagen" : "Sla nummer offline op"}" aria-label="${ready ? "Offline opgeslagen" : "Sla nummer offline op"}">
        <svg class="ic"><use href="${ready ? "#i-downloaded" : "#i-download"}" /></svg>
      </button>
    </div>
  </li>`;
}

function renderTrackList() {
  const activeEl = document.activeElement;
  let focusedNote = null;
  if (activeEl?.matches?.("[data-note-input]")) {
    focusedNote = {
      scopeId: activeEl.dataset.scopeId,
      trackId: activeEl.dataset.trackId,
      value: activeEl.value,
      savedValue: activeEl.dataset.savedValue ?? "",
      selStart: activeEl.selectionStart,
      selEnd: activeEl.selectionEnd,
    };
  }

  const sections = getViewSections();
  state.contexts = new Map(
    sections.map((s) => [s.key, { key: s.key, scopeId: s.scopeId, label: s.label, ids: s.ids }])
  );
  renderHero(sections);
  renderSortControls();
  renderLibrary();

  const primary = sections[0];
  if (els.trackTable) {
    els.trackTable.classList.toggle("has-checklist", Boolean(primary?.allowChecklist));
    els.trackTable.classList.toggle("is-custom-pl", Boolean(primary?.isCustomPlaylist && !primary?.canReorder));
    els.trackTable.classList.toggle("is-custom-editable", Boolean(primary?.canReorder));
  }

  const total = sections.reduce((acc, s) => acc + s.ids.length, 0);
  if (total === 0) {
    const msg = state.searchQuery.trim()
      ? "Geen nummers gevonden."
      : state.tracks.length === 0
        ? "Nog geen nummers in deze oefenlijst."
        : primary?.allowChecklist && state.filterUnlearned && primary.totalCount > 0
          ? "Alle nummers in deze lijst zijn al afgevinkt!"
          : primary?.isCustomPlaylist
            ? "Deze playlist is nog leeg. Gebruik '+ Nummers' of het playlist-icoon bij een nummer om toe te voegen."
            : "Deze lijst is nog leeg.";
    els.trackList.innerHTML = `<li class="empty-row">${escapeHtml(msg)}</li>`;
    renderQueue();
    return;
  }

  const html = [];
  for (const section of sections) {
    section.ids.forEach((id, i) => {
      const t = state.trackById.get(id);
      if (t) html.push(trackRowHtml(t, i, section, section.ids.length));
    });
  }
  els.trackList.innerHTML = html.join("");
  autoSizeVisibleNoteInputs();

  if (focusedNote) {
    const nextInput = Array.from(els.trackList.querySelectorAll("[data-note-input]")).find(
      (el) => el.dataset.scopeId === focusedNote.scopeId && el.dataset.trackId === focusedNote.trackId
    );
    if (nextInput) {
      if (focusedNote.value !== focusedNote.savedValue) {
        nextInput.value = focusedNote.value;
        autoSizeNoteInput(nextInput);
      }
      nextInput.focus({ preventScroll: true });
      if (typeof focusedNote.selStart === "number" && typeof focusedNote.selEnd === "number") {
        try {
          nextInput.setSelectionRange(focusedNote.selStart, focusedNote.selEnd);
        } catch {
          // Ignore selection error
        }
      }
    }
  }

  renderQueue();
}

function renderNowPlaying() {
  const track = state.trackById.get(state.activeTrackId);
  const cover = trackCoverHtml(track);
  els.pbCover.innerHTML = cover;
  els.npCover.innerHTML = cover;
  els.pbTitle.textContent = track ? track.title : "Geen nummer";
  els.pbArtist.textContent = track ? track.artist || "Onbekende artiest" : "—";
  els.npTitle.textContent = track ? track.title : "Geen nummer";
  els.npArtist.textContent = track ? track.artist || "Onbekende artiest" : "Kies een nummer uit een lijst";
  els.pbOffline.hidden = !(track && isTrackOfflineReady(track, state.blobMetaMap));
  els.appShell.style.setProperty(
    "--np-hue",
    String(track ? state.coverHues.get(track.id) ?? hueFor(track.artist || track.title) : 260)
  );
}

function renderQueue() {
  const ids = state.context.ids || [];
  const idx = ids.indexOf(state.activeTrackId);
  const upcoming = idx >= 0 ? ids.slice(idx + 1) : ids;
  els.queueContext.textContent = state.context.label || "";
  if (upcoming.length === 0) {
    els.queueList.innerHTML = `<li class="queue-empty">${
      ids.length ? "Dit is het laatste nummer van de lijst." : "Kies een nummer om de wachtrij te zien."
    }</li>`;
    return;
  }
  els.queueList.innerHTML = upcoming
    .map((id) => {
      const t = state.trackById.get(id);
      if (!t) return "";
      return `<li><button type="button" class="queue-item" data-track-id="${escapeHtml(t.id)}">
        ${trackCoverHtml(t)}
        <span class="tr-text"><span class="tr-title">${escapeHtml(t.title)}</span><span class="tr-artist">${escapeHtml(
          t.artist || "Onbekende artiest"
        )}</span></span>
      </button></li>`;
    })
    .join("");
}

function updatePlayingIndicators() {
  for (const row of els.trackList.querySelectorAll(".track-row")) {
    row.classList.toggle("is-playing", state.isPlaying && row.dataset.trackId === state.activeTrackId);
  }
  renderLibrary();
  updateHeroPlayIcon();
}

function currentViewContainsContext() {
  if (!state.context.key) return false;
  return state.contexts.has(state.context.key);
}

function updateHeroPlayIcon() {
  const playingHere = state.isPlaying && currentViewContainsContext();
  els.heroPlayIcon.setAttribute("href", playingHere ? "#i-pause" : "#i-play");
  els.heroPlayBtn.title = playingHere ? "Pauzeren" : "Speel deze lijst";
}

function updatePrevNextButtons() {
  const ids = state.context.ids || [];
  const idx = ids.indexOf(state.activeTrackId);
  const canWrap = state.repeatMode === "all" && ids.length > 0;
  const hasPrev = idx > 0 || (state.transportReady && idx >= 0) || canWrap;
  const hasNext = (idx >= 0 && idx < ids.length - 1) || canWrap;
  els.prevTrackBtn.disabled = !hasPrev;
  els.mPrevBtn.disabled = !hasPrev;
  els.nextTrackBtn.disabled = !hasNext;
  els.mNextBtn.disabled = !hasNext;
}

function updateLoopButtons(detail) {
  const d = detail || { loopA: null, loopB: null, loopEnabled: false };
  const hasLoop = d.loopA !== null && d.loopB !== null;
  if (els.loopToggleBtn) {
    els.loopToggleBtn.disabled = !state.transportReady || !hasLoop;
    els.loopToggleBtn.setAttribute("aria-pressed", String(Boolean(d.loopEnabled && hasLoop)));
  }
}

function updateRepeatUi() {
  const mode = state.repeatMode;
  const active = mode !== "off";
  const icon = mode === "one" ? "#i-repeat-one" : "#i-repeat";
  const title =
    mode === "one"
      ? "Herhaal huidig nummer (klik voor hele lijst)"
      : mode === "all"
        ? "Herhaal hele lijst (klik om uit te zetten)"
        : "Herhalen: uit (klik voor huidig nummer)";
  for (const btn of [els.pbLoopBtn, els.mRepeatBtn]) {
    if (!btn) continue;
    btn.disabled = false;
    btn.setAttribute("aria-pressed", String(active));
    btn.dataset.repeatMode = mode;
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  for (const useEl of [els.pbRepeatIcon, els.mRepeatIcon]) {
    if (useEl) useEl.setAttribute("href", icon);
  }
}

function cycleRepeatMode() {
  const order = ["off", "one", "all"];
  state.repeatMode = order[(order.indexOf(state.repeatMode) + 1) % order.length];
  updateRepeatUi();
  updatePrevNextButtons();
}

function updateTransposeUi(semi) {
  const val = clampSemitones(semi);
  if (els.transposeReadout) {
    els.transposeReadout.textContent = formatSemitones(val);
    els.transposeReadout.classList.toggle("is-shifted", val !== 0);
  }
  const ready = state.transportReady && Boolean(state.activeTrackId);
  if (els.transposeDownBtn) els.transposeDownBtn.disabled = !ready || val <= TRANSPOSE_MIN;
  if (els.transposeUpBtn) els.transposeUpBtn.disabled = !ready || val >= TRANSPOSE_MAX;
  if (els.transposeResetBtn) els.transposeResetBtn.disabled = !ready || val === 0;
  if (els.transposeContextHint) {
    const desc =
      val === 0
        ? "Originele toonsoort"
        : `${val > 0 ? "+" : ""}${val} halve ${Math.abs(val) === 1 ? "toon" : "tonen"}`;
    const scope = state.context.label || "Alle nummers";
    els.transposeContextHint.textContent = `${desc} • opgeslagen voor ${scope}`;
  }
}

/* ==================== Track loading ==================== */
async function loadActivePdfForTrack(track, preferredKind) {
  const hasLyrics = Boolean(track.lyricsPath);
  const hasChords = Boolean(track.chordsPath);
  const hasLeadsheet = Boolean(track.leadsheetPath);
  const availableCount = Number(hasLyrics) + Number(hasChords) + Number(hasLeadsheet);

  els.docTypeSwitch.hidden = availableCount < 2;
  els.docLyricsBtn.hidden = !hasLyrics;
  els.docChordsBtn.hidden = !hasChords;
  if (els.docLeadsheetBtn) els.docLeadsheetBtn.hidden = !hasLeadsheet;

  const availableOrder = ["lyrics", "leadsheet", "chords"].filter((k) =>
    k === "lyrics" ? hasLyrics : k === "chords" ? hasChords : hasLeadsheet
  );
  const kind = availableOrder.includes(preferredKind) ? preferredKind : availableOrder[0] || "lyrics";
  state.activeDocKind = kind;

  els.docLyricsBtn.classList.toggle("is-active", kind === "lyrics");
  els.docChordsBtn.classList.toggle("is-active", kind === "chords");
  if (els.docLeadsheetBtn) els.docLeadsheetBtn.classList.toggle("is-active", kind === "leadsheet");

  const encPath =
    kind === "leadsheet" ? track.leadsheetPath : kind === "chords" ? track.chordsPath : track.lyricsPath;
  if (!encPath) {
    pdfViewer.clear("Geen lyrics-, akkoorden- of leadsheet-PDF gekoppeld aan dit nummer.");
    return;
  }

  const encPdf = await fetchEncryptedAsset(encPath, track.contentHash || "", { saveToOffline: false });
  const plainPdf = await decryptBop1(encPdf, state.cryptoKey);
  await pdfViewer.loadPdf(plainPdf);
}

function resolveContext(trackId, ctxKey) {
  if (ctxKey && state.contexts.has(ctxKey)) return state.contexts.get(ctxKey);
  if (state.context.ids?.includes(trackId)) return state.context;
  for (const ctx of state.contexts.values()) if (ctx.ids.includes(trackId)) return ctx;
  return { key: "all", scopeId: VIEW_ALL, label: "Alle nummers", ids: state.tracks.map((t) => t.id) };
}

async function selectTrack(trackId, ctxKey = null, opts = {}) {
  const { openLyrics: showLyrics = true, autoplay = false } = opts;
  const track = state.trackById.get(trackId);
  if (!track) return;

  state.context = resolveContext(trackId, ctxKey);
  const semi = getTranspose(state.userState, state.context.scopeId || VIEW_ALL, track.id);
  await engine.setSemitones(semi);
  updateTransposeUi(semi);

  const token = ++state.loadingTrackToken;
  state.activeTrackId = track.id;
  renderTrackList();
  renderNowPlaying();
  if (showLyrics) openLyrics();

  els.activeTrackTitle.textContent = track.title;
  els.activeTrackMeta.textContent = `${track.artist || "Onbekend"} • ${formatTime(track.durationSec)}${
    track.isDemo ? " • Systeemtest" : ""
  }${state.context.label ? ` • ${state.context.label}` : ""}`;
  setTransportEnabled(false);

  try {
    const [encInst, encVoc] = await Promise.all([
      fetchEncryptedAsset(track.instPath, track.contentHash || ""),
      fetchEncryptedAsset(track.vocPath, track.contentHash || ""),
    ]);
    if (token !== state.loadingTrackToken) return;

    const [plainInst, plainVoc] = await Promise.all([
      decryptBop1(encInst, state.cryptoKey),
      decryptBop1(encVoc, state.cryptoKey),
    ]);
    if (token !== state.loadingTrackToken) return;

    await Promise.all([engine.loadStems(plainInst, plainVoc), loadActivePdfForTrack(track, state.activeDocKind)]);
    if (token !== state.loadingTrackToken) return;

    setTransportEnabled(true);
    setBanner("");
    if (autoplay) {
      try {
        await engine.play();
      } catch (err) {
        console.warn("Autoplay geblokkeerd:", err);
      }
    }
  } catch (err) {
    if (token !== state.loadingTrackToken) return;
    console.error(err);
    setBanner(`Fout bij laden: ${err.message}`);
  }
}

async function stepTrack(delta) {
  const ids = state.context.ids || [];
  const idx = ids.indexOf(state.activeTrackId);
  if (idx < 0 || ids.length === 0) return;
  if (delta < 0 && engine.getCurrentTime() > 3 && state.transportReady) {
    await engine.seek(0);
    return;
  }
  let nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= ids.length) {
    if (state.repeatMode === "all") {
      nextIdx = (nextIdx + ids.length) % ids.length;
    } else {
      return;
    }
  }
  const wasPlaying = state.isPlaying;
  if (nextIdx === idx) {
    await engine.seek(0);
    if (wasPlaying) await engine.play();
    return;
  }
  await selectTrack(ids[nextIdx], state.context.key, { openLyrics: false, autoplay: wasPlaying });
}

/* ==================== Mixer UI ==================== */
function updateVocalUi(pct) {
  const val = Math.round(pct);
  if (els.vocalGuideSlider) {
    els.vocalGuideSlider.value = String(val);
    paintSlider(els.vocalGuideSlider);
  }
  if (els.pbVocalSlider) {
    els.pbVocalSlider.value = String(val);
    paintSlider(els.pbVocalSlider);
  }
  if (els.vocalPctReadout) els.vocalPctReadout.textContent = `${val}%`;
  if (els.pbVocalToggleBtn) els.pbVocalToggleBtn.setAttribute("aria-pressed", String(val > 0));
  if (els.pbVocalToggleLabel) els.pbVocalToggleLabel.textContent = `${val}%`;
  if (els.pbVocalIconBtn) els.pbVocalIconBtn.setAttribute("aria-pressed", String(val > 0));
  for (const btn of els.presetBtns) {
    btn.classList.toggle("is-active", Number(btn.dataset.vocal) === val);
  }
  if (val > 0) state.lastNonZeroVocal = val;
}

function toggleVocalZeroHundred() {
  const next = engine.vocGainPct > 0 ? 0 : 100;
  engine.setVocalGain(next);
  updateVocalUi(next);
}

function updateBackingUi(pct) {
  const val = Math.round(pct);
  els.backingSlider.value = String(val);
  paintSlider(els.backingSlider);
  els.backingPctReadout.textContent = `${val}%`;
}

function updateSeekUi(currentTime, duration) {
  els.timeCurrent.textContent = formatTime(currentTime);
  const ratio = duration > 0 ? Math.round((currentTime / duration) * 1000) : 0;
  els.seekSlider.value = String(ratio);
  paintSlider(els.seekSlider);
}

function syncTransportUi(detail) {
  state.lastEngineState = detail;
  const playingChanged = state.isPlaying !== detail.isPlaying;
  state.isPlaying = detail.isPlaying;

  const icon = detail.isPlaying ? "#i-pause" : "#i-play";
  for (const use of document.querySelectorAll(".play-icon-use")) use.setAttribute("href", icon);
  els.playPauseLabel.textContent = detail.isPlaying ? "Pauzeren" : "Afspelen";
  els.timeTotal.textContent = formatTime(detail.duration);
  if (!state.isSeeking) updateSeekUi(detail.currentTime, detail.duration);

  els.loopABtn.textContent = detail.loopA !== null ? `A ${formatTime(detail.loopA)}` : "A";
  els.loopABtn.classList.toggle("is-active", detail.loopA !== null);
  els.loopBBtn.textContent = detail.loopB !== null ? `B ${formatTime(detail.loopB)}` : "B";
  els.loopBBtn.classList.toggle("is-active", detail.loopB !== null);
  els.loopToggleBtn.setAttribute("aria-pressed", String(detail.loopEnabled));
  updateLoopButtons(detail);

  for (const btn of els.tempoBtns) {
    btn.classList.toggle("is-active", Number(btn.dataset.rate) === Number(detail.playbackRate));
  }

  updateTransposeUi(detail.semitones);
  if (playingChanged) updatePlayingIndicators();
  updatePrevNextButtons();
}

/* ==================== Views & Modals ==================== */
function setView(viewId) {
  const exists = viewId === VIEW_ALL || Boolean(getCollectionById(viewId));
  state.viewId = exists ? viewId : VIEW_ALL;
  state.filterUnlearned = false;
  localStorage.setItem(VIEW_STORAGE_KEY, state.viewId);
  if (state.searchQuery) {
    state.searchQuery = "";
    els.trackSearch.value = "";
  }
  renderTrackList();
  setMainView("list");
  if (isMobileLayout()) setMobileTab("setlist");
  els.listView.scrollTop = 0;
}

function defaultViewId() {
  const saved = localStorage.getItem(VIEW_STORAGE_KEY);
  if (saved && (saved === VIEW_ALL || Boolean(getCollectionById(saved)))) return saved;
  return VIEW_ALL;
}

function syncPlayingContextAfterListChange(scopeId) {
  const sections = getViewSections();
  state.contexts = new Map(
    sections.map((s) => [s.key, { key: s.key, scopeId: s.scopeId, label: s.label, ids: s.ids }])
  );
  for (const ctx of state.contexts.values()) {
    if (ctx.scopeId === scopeId && state.context.key === ctx.key) {
      state.context = ctx;
      renderQueue();
      updatePrevNextButtons();
    }
  }
}

function syncNoteRowDom(scopeId, trackId, noteText) {
  const rows = Array.from(els.trackList.querySelectorAll(".track-row")).filter(
    (r) => r.dataset.scopeId === scopeId && r.dataset.trackId === trackId
  );
  const hasNote = Boolean(noteText);
  for (const row of rows) {
    const input = row.querySelector("[data-note-input]");
    if (input) {
      input.dataset.savedValue = noteText;
      input.title = noteText || "Voeg aantekening toe…";
      if (document.activeElement !== input && input.value !== noteText) {
        input.value = noteText;
      }
      autoSizeNoteInput(input);
    }
    const mobileBtn = row.querySelector(".note-mobile-btn");
    if (mobileBtn) {
      mobileBtn.classList.toggle("has-note", hasNote);
      mobileBtn.title = hasNote ? `Aantekening: ${noteText}` : "Aantekening toevoegen";
    }
  }
}

function commitNote(scopeId, trackId, rawValue, { syncDom = true } = {}) {
  const key = `${scopeId || VIEW_ALL}::${trackId}`;
  const pending = state.noteSaveTimers.get(key);
  if (pending) {
    clearTimeout(pending);
    state.noteSaveTimers.delete(key);
  }
  const next = normalizeNoteText(rawValue);
  const prev = getNote(state.userState, scopeId, trackId);
  if (next !== prev) {
    setNote(state.userState, scopeId, trackId, next);
    state.userState = saveLocalUserState(state.userState);
    scheduleCloudPush();
  }
  if (syncDom) {
    syncNoteRowDom(scopeId, trackId, next);
  }
  return next;
}

function updateNoteCharCount() {
  if (!els.noteCharCount || !els.noteModalInput) return;
  els.noteCharCount.textContent = `${els.noteModalInput.value.length} / ${NOTE_MAX_LENGTH}`;
}

function openNoteModal(scopeId, trackId) {
  const track = state.trackById.get(trackId);
  if (!track || !els.noteModal) return;
  const col = scopeId && scopeId !== VIEW_ALL ? getCollectionById(scopeId) : null;
  const scopeLabel = col ? col.name : "Alle nummers";
  const current = getNote(state.userState, scopeId, trackId);
  state.modalNoteTarget = { scopeId: scopeId || VIEW_ALL, trackId, scopeLabel };
  els.noteModalSub.textContent = `${track.title} — ${scopeLabel}`;
  els.noteModalInput.value = current;
  updateNoteCharCount();
  if (els.noteClearBtn) els.noteClearBtn.disabled = !current;
  openModal(els.noteModal);
  if (!isMobileLayout()) {
    setTimeout(() => {
      els.noteModalInput.focus();
      const len = els.noteModalInput.value.length;
      els.noteModalInput.setSelectionRange(len, len);
    }, 40);
  }
}

function openCreatePlaylistModal() {
  state.modalPlMode = "create";
  state.modalPlId = null;
  els.plModalTitle.textContent = "Nieuwe playlist";
  els.plNameInput.value = "";
  els.plDescInput.value = "";
  openModal(els.playlistModal);
  setTimeout(() => els.plNameInput.focus(), 40);
}

function openEditPlaylistModal(playlistId) {
  const pl = (state.userState.playlists || []).find((p) => p.id === playlistId);
  if (!pl) return;
  state.modalPlMode = "edit";
  state.modalPlId = pl.id;
  els.plModalTitle.textContent = "Playlist bewerken";
  els.plNameInput.value = pl.name;
  els.plDescInput.value = pl.description || "";
  openModal(els.playlistModal);
  setTimeout(() => els.plNameInput.focus(), 40);
}

function renderAddToPlaylistList() {
  const trackId = state.modalAtpTrackId;
  const playlists = state.userState.playlists || [];
  if (playlists.length === 0) {
    els.atpList.innerHTML = `<li class="empty-row" style="padding:12px 4px;font-size:0.875rem;">Nog geen eigen playlists. Maak hieronder direct een nieuwe playlist.</li>`;
    return;
  }
  els.atpList.innerHTML = playlists
    .map((pl) => {
      const checked = pl.trackIds.includes(trackId);
      const col = getCollectionById(pl.id) || pl;
      return `<li>
        <label class="check-row">
          <input type="checkbox" data-atp-pl-id="${escapeHtml(pl.id)}" ${checked ? "checked" : ""} />
          ${setlistCoverHtml(col)}
          <span class="check-row-text">
            <span class="check-row-title">${escapeHtml(pl.name)}</span>
            <span class="check-row-sub">${col.trackIds.length} ${col.trackIds.length === 1 ? "nummer" : "nummers"}</span>
          </span>
        </label>
      </li>`;
    })
    .join("");
}

function openAddToPlaylistModal(trackId) {
  const track = state.trackById.get(trackId);
  if (!track) return;
  state.modalAtpTrackId = trackId;
  els.atpTrackLabel.textContent = `${track.title} — ${track.artist || "Onbekende artiest"}`;
  els.atpNewName.value = "";
  renderAddToPlaylistList();
  openModal(els.addToPlaylistModal);
}

function renderPickTracksList() {
  const pl = (state.userState.playlists || []).find((p) => p.id === state.modalPickPlId);
  if (!pl) return;
  const q = els.pickSearchInput.value.trim().toLowerCase();
  const sortedIds = sortTrackIds(
    state.tracks.map((t) => t.id),
    state.trackById,
    { field: "title", dir: "asc" }
  );
  const filtered = sortedIds.filter((id) => {
    const t = state.trackById.get(id);
    if (!t) return false;
    if (!q) return true;
    return (t.title || "").toLowerCase().includes(q) || (t.artist || "").toLowerCase().includes(q);
  });
  if (filtered.length === 0) {
    els.pickTracksList.innerHTML = `<li class="empty-row" style="padding:12px 4px;font-size:0.875rem;">Geen nummers gevonden.</li>`;
    return;
  }
  els.pickTracksList.innerHTML = filtered
    .map((id) => {
      const t = state.trackById.get(id);
      const checked = pl.trackIds.includes(id);
      return `<li>
        <label class="check-row">
          <input type="checkbox" data-pick-track-id="${escapeHtml(id)}" ${checked ? "checked" : ""} />
          ${trackCoverHtml(t)}
          <span class="check-row-text">
            <span class="check-row-title">${escapeHtml(t.title)}</span>
            <span class="check-row-sub">${escapeHtml(t.artist || "Onbekende artiest")}</span>
          </span>
        </label>
      </li>`;
    })
    .join("");
}

function openPickTracksModal(playlistId) {
  const pl = (state.userState.playlists || []).find((p) => p.id === playlistId);
  if (!pl) return;
  state.modalPickPlId = pl.id;
  els.pickModalTitle.textContent = `Nummers voor “${pl.name}”`;
  els.pickSearchInput.value = "";
  renderPickTracksList();
  openModal(els.pickTracksModal);
  setTimeout(() => els.pickSearchInput.focus(), 40);
}

function openSyncModal() {
  els.syncError.hidden = true;
  els.syncTokenInput.value = state.syncToken || "";
  els.syncTokenInput.type = "password";
  els.syncTokenVisBtn.textContent = "Toon";
  updateSyncUi();
  openModal(els.syncModal);
}

async function downloadIdsOffline(ids) {
  const tracks = ids.map((id) => state.trackById.get(id)).filter(Boolean);
  if (tracks.length === 0) return;

  state.batchBusy = true;
  els.downloadAllOfflineBtn.disabled = true;
  els.downloadAllHint.hidden = true;
  els.batchProgressWrap.hidden = false;
  let done = 0;

  try {
    const encPl = await fetchEncryptedPlaylist();
    await putBlob(PLAYLIST_PATH, encPl, String(encPl.byteLength));
    for (const track of tracks) {
      els.batchProgressText.textContent = `${done} / ${tracks.length}`;
      els.batchProgressFill.style.width = `${Math.round((done / tracks.length) * 100)}%`;
      await downloadTrackOffline(track);
      done += 1;
    }
    els.batchProgressText.textContent = `${done} / ${tracks.length}`;
    els.batchProgressFill.style.width = "100%";
    await refreshBlobMeta();
  } catch (err) {
    setBanner(`Offline opslaan onderbroken: ${err.message}`);
  } finally {
    state.batchBusy = false;
    setTimeout(() => {
      els.batchProgressWrap.hidden = true;
      renderTrackList();
      renderNowPlaying();
    }, 1200);
  }
}

/* ==================== Unlock / bootstrap ==================== */
async function openUnlockedApp(cryptoKey, playlist) {
  state.cryptoKey = cryptoKey;
  state.playlist = playlist;
  state.lastPlaylistCheckAt = Date.now();
  normalizePlaylist(playlist);
  state.userState = loadLocalUserState();
  state.syncToken = await loadSyncToken().catch(() => "");
  await refreshBlobMeta();

  els.vaultScreen.hidden = true;
  els.appShell.hidden = false;

  state.viewId = defaultViewId();
  const storedMixer = localStorage.getItem(MIXER_STORAGE_KEY);
  setMixerOpen(storedMixer === null ? window.innerWidth >= 1280 : storedMixer === "1", false);
  setMainView("list");
  setMobileTab(isMobileLayout() ? "setlist" : "library");
  renderTrackList();
  renderNowPlaying();
  updateSyncUi();
  state.repeatMode = "off";
  updateRepeatUi();
  for (const s of document.querySelectorAll(".sp-slider")) paintSlider(s);

  const firstSection = getViewSections().find((s) => s.ids.length);
  if (firstSection) {
    await selectTrack(firstSection.ids[0], firstSection.key, { openLyrics: false });
  } else {
    pdfViewer.clear("De oefenlijst is nog leeg. Stuur een nummer via de chat om te starten!");
  }

  // Trigger background cloud sync (merges remote playlists & transpositions)
  syncWithCloud({ silent: true });

  // Handle pairing link if opened with #sync-token=...
  if (state.pendingHashToken) {
    const token = state.pendingHashToken;
    state.pendingHashToken = null;
    openConfirmDialog({
      title: "Apparaat koppelen voor cloud-sync",
      body: "Wil je de GitHub sync-token uit de koppel-link opslaan op dit apparaat? Daarmee synchroniseer je eigen playlists en transposities naar al je apparaten.",
      okText: "Token opslaan",
      onConfirm: async () => {
        try {
          await validateSyncToken(token);
          await saveSyncToken(token);
          state.syncToken = token;
          updateSyncUi();
          await syncWithCloud({ silent: false });
          setBanner("Apparaat gekoppeld en gesynchroniseerd!", 3000);
        } catch (err) {
          setBanner(`Koppelen mislukt: ${err.message}`, 4500);
        }
      },
    });
  }
}

async function unlockWithPassphrase(passphrase, remember) {
  els.vaultError.hidden = true;
  els.unlockBtn.disabled = true;
  els.unlockBtn.textContent = "Ontsleutelen…";

  try {
    const meta = state.vaultMeta || (await fetchVaultMeta());
    state.vaultMeta = meta;
    const key = await deriveVaultKey(passphrase, meta);
    const encPlaylist = await fetchEncryptedPlaylist();
    const playlist = await decryptJson(encPlaylist, key);

    if (remember) {
      await saveAuthKey(key, meta);
    } else {
      await clearAuthKey();
    }
    await openUnlockedApp(key, playlist);
  } catch (err) {
    console.error(err);
    els.vaultError.textContent =
      err.name === "OperationError"
        ? "Onjuiste toegangscode. Controleer je code en probeer opnieuw."
        : err.message || "Ontgrendelen mislukt.";
    els.vaultError.hidden = false;
  } finally {
    els.unlockBtn.disabled = false;
    els.unlockBtn.textContent = "Ontgrendel oefenlijst";
  }
}

async function lockVault() {
  engine.stop();
  pdfViewer.clear();
  for (const url of state.coverUrls.values()) URL.revokeObjectURL(url);
  state.coverUrls.clear();
  state.coverHues.clear();
  state.coverLoading.clear();
  state.coverFailed.clear();
  closeAllModals();
  await clearAuthKey();
  state.cryptoKey = null;
  state.activeTrackId = null;
  els.vaultPassphrase.value = "";
  els.appShell.hidden = true;
  els.vaultScreen.hidden = false;
}

const PLAYLIST_REFRESH_MIN_MS = 30_000;

async function refreshPlaylistIfUpdated({ force = false } = {}) {
  if (!state.cryptoKey || !navigator.onLine || state.playlistRefreshInFlight) return;
  const now = Date.now();
  if (!force && now - state.lastPlaylistCheckAt < PLAYLIST_REFRESH_MIN_MS) return;
  state.playlistRefreshInFlight = true;
  state.lastPlaylistCheckAt = now;

  try {
    const resp = await fetch(assetUrl(PLAYLIST_PATH), { cache: "no-store" });
    if (!resp.ok) return;
    const encPlaylist = await resp.arrayBuffer();
    await putBlob(PLAYLIST_PATH, encPlaylist, String(encPlaylist.byteLength));
    const nextPlaylist = await decryptJson(encPlaylist, state.cryptoKey);

    const prevUpdatedAt = state.playlist?.updatedAt || "";
    const nextUpdatedAt = nextPlaylist?.updatedAt || "";
    if (prevUpdatedAt && nextUpdatedAt === prevUpdatedAt) return;

    const prevActive = state.trackById.get(state.activeTrackId);
    state.playlist = nextPlaylist;
    normalizePlaylist(nextPlaylist);
    await refreshBlobMeta();
    renderLibrary();
    renderTrackList();
    renderNowPlaying();

    const updatedActive = state.activeTrackId ? state.trackById.get(state.activeTrackId) : null;
    if (
      updatedActive &&
      (!prevActive ||
        updatedActive.contentHash !== prevActive.contentHash ||
        updatedActive.lyricsPath !== prevActive.lyricsPath ||
        updatedActive.chordsPath !== prevActive.chordsPath ||
        updatedActive.leadsheetPath !== prevActive.leadsheetPath)
    ) {
      await loadActivePdfForTrack(updatedActive, state.activeDocKind);
      setBanner("Oefenlijst en bladmuziek bijgewerkt.", 3000);
    }
  } catch (err) {
    console.warn("Achtergrondcheck oefenlijst overgeslagen:", err);
  } finally {
    state.playlistRefreshInFlight = false;
  }
}

async function bootstrap() {
  if (window.location.hash && window.location.hash.startsWith("#sync-token=")) {
    const raw = decodeURIComponent(window.location.hash.slice("#sync-token=".length)).trim();
    if (raw) state.pendingHashToken = raw;
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  updateConnectionBadge();
  window.addEventListener("online", () => {
    updateConnectionBadge();
    if (state.cryptoKey) {
      refreshPlaylistIfUpdated({ force: true });
      if (isPendingSync() || state.syncToken) {
        syncWithCloud({ silent: true });
      }
    }
  });
  window.addEventListener("offline", updateConnectionBadge);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.cryptoKey) {
      refreshPlaylistIfUpdated();
    }
  });

  if ("serviceWorker" in navigator && document.documentElement.dataset.noSw === undefined) {
    try {
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController) return;
        const lastReload = Number(sessionStorage.getItem("bop_sw_reloaded_at") || 0);
        if (Date.now() - lastReload < 15000) return;
        sessionStorage.setItem("bop_sw_reloaded_at", String(Date.now()));
        window.location.reload();
      });
      const reg = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
      if (navigator.onLine) {
        reg.update().catch(() => {});
      }
    } catch (err) {
      console.warn("Service worker registratie overgeslagen:", err);
    }
  }

  try {
    state.vaultMeta = await fetchVaultMeta();
    const savedKey = await loadAuthKey(state.vaultMeta);
    if (savedKey) {
      const encPlaylist = await fetchEncryptedPlaylist();
      const playlist = await decryptJson(encPlaylist, savedKey);
      await openUnlockedApp(savedKey, playlist);
      return;
    }
  } catch (err) {
    console.info("Handmatige ontgrendeling vereist:", err.message);
  }

  els.vaultScreen.hidden = false;
  els.appShell.hidden = true;
}

/* ==================== Event Wiring ==================== */
els.togglePassVis.addEventListener("click", () => {
  const isPass = els.vaultPassphrase.type === "password";
  els.vaultPassphrase.type = isPass ? "text" : "password";
  els.passVisLabel.textContent = isPass ? "Verberg" : "Toon";
});

els.vaultForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  await unlockWithPassphrase(els.vaultPassphrase.value.trim(), els.rememberDevice.checked);
});

els.lockAppBtn.addEventListener("click", lockVault);

els.stageModeBtn.addEventListener("click", () => {
  const next = els.stageModeBtn.getAttribute("aria-pressed") !== "true";
  els.stageModeBtn.setAttribute("aria-pressed", String(next));
  els.appShell.classList.toggle("is-stage-mode", next);
  if (next) {
    setMixerOpen(false, false);
  } else {
    const storedMixer = localStorage.getItem(MIXER_STORAGE_KEY);
    setMixerOpen(storedMixer === null ? window.innerWidth >= 1280 : storedMixer === "1", false);
  }
  setTimeout(() => pdfViewer.rerender(), 80);
});

els.homeBtn.addEventListener("click", () => setView(VIEW_ALL));
els.syncBtn.addEventListener("click", openSyncModal);
els.newPlaylistBtn.addEventListener("click", openCreatePlaylistModal);

for (const chip of els.libraryFilterChips) {
  chip.addEventListener("click", () => {
    state.libFilter = chip.dataset.libFilter || "all";
    renderLibrary();
  });
}

for (const btn of els.mobileTabs) {
  btn.addEventListener("click", () => {
    setMobileTab(btn.dataset.tab);
    if (btn.dataset.tab === "stage") setTimeout(() => pdfViewer.rerender(), 60);
  });
}

els.libraryList.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-view-id]");
  if (btn) setView(btn.dataset.viewId);
});

/* Custom playlist header actions */
els.plAddTracksBtn.addEventListener("click", () => {
  if (state.viewId !== VIEW_ALL) openPickTracksModal(state.viewId);
});

els.plEditBtn.addEventListener("click", () => {
  if (state.viewId !== VIEW_ALL) openEditPlaylistModal(state.viewId);
});

els.plDeleteBtn.addEventListener("click", () => {
  const col = getCollectionById(state.viewId);
  if (!col || col.kind !== "custom") return;
  openConfirmDialog({
    title: `Playlist “${col.name}” verwijderen?`,
    body: "De playlist wordt verwijderd, maar alle nummers blijven gewoon bewaard in Alle nummers.",
    okText: "Verwijderen",
    danger: true,
    onConfirm: () => {
      if (deletePlaylist(state.userState, col.id)) {
        state.userState = saveLocalUserState(state.userState);
        scheduleCloudPush();
        setView(VIEW_ALL);
        setBanner(`Playlist “${col.name}” verwijderd.`, 2500);
      }
    },
  });
});

/* Sorting */
function applySortPref(field, dir) {
  const isSearching = Boolean(state.searchQuery.trim());
  const viewId = isSearching ? VIEW_ALL : state.viewId;
  saveSortPref(state.sortPrefs, viewId, isSearching, { field, dir });
  renderTrackList();
  const activeSec = getViewSections()[0];
  if (activeSec && state.context.key === activeSec.key) {
    state.context = state.contexts.get(activeSec.key) || state.context;
    renderQueue();
    updatePrevNextButtons();
  }
}

els.sortSelect.addEventListener("change", () => {
  const field = els.sortSelect.value;
  const dir = field === "addedAt" ? "desc" : "asc";
  applySortPref(field, dir);
});

els.sortDirBtn.addEventListener("click", () => {
  const isSearching = Boolean(state.searchQuery.trim());
  const viewId = isSearching ? VIEW_ALL : state.viewId;
  const cur = getSortForView(state.sortPrefs, viewId, isSearching);
  if (cur.field === "custom") return;
  applySortPref(cur.field, cur.dir === "desc" ? "asc" : "desc");
});

for (const btn of els.thSortBtns) {
  btn.addEventListener("click", () => {
    const field = btn.dataset.sortField;
    const isSearching = Boolean(state.searchQuery.trim());
    const viewId = isSearching ? VIEW_ALL : state.viewId;
    const cur = getSortForView(state.sortPrefs, viewId, isSearching);
    let nextDir = field === "addedAt" ? "desc" : "asc";
    if (cur.field === field) {
      nextDir = cur.dir === "desc" ? "asc" : "desc";
    }
    applySortPref(field, nextDir);
  });
}

els.unlearnedFilterBtn?.addEventListener("click", () => {
  if (state.viewId === VIEW_ALL || state.searchQuery.trim()) return;
  state.filterUnlearned = !state.filterUnlearned;
  renderTrackList();
  syncPlayingContextAfterListChange(state.viewId);
});

/* Track list actions */
els.trackList.addEventListener("click", async (e) => {
  if (e.target.closest(".tr-notes") && !e.target.closest("[data-action='edit-note']")) {
    e.stopPropagation();
    return;
  }
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === "toggle-check") {
    const scopeId = btn.dataset.scopeId;
    const tid = btn.dataset.trackId;
    if (!scopeId || scopeId === VIEW_ALL || !tid) return;
    const cur = isTrackChecked(state.userState, scopeId, tid);
    setTrackChecked(state.userState, scopeId, tid, !cur);
    state.userState = saveLocalUserState(state.userState);
    renderTrackList();
    syncPlayingContextAfterListChange(scopeId);
    scheduleCloudPush();
    return;
  }

  if (action === "edit-note") {
    const scopeId = btn.dataset.scopeId || VIEW_ALL;
    const tid = btn.dataset.trackId;
    if (tid) openNoteModal(scopeId, tid);
    return;
  }

  if (action === "select") {
    const id = btn.dataset.trackId;
    const clickedPlayIcon = Boolean(e.target.closest(".tr-num"));
    if (id === state.activeTrackId && state.transportReady) {
      if (btn.dataset.ctx && btn.dataset.ctx !== state.context.key) {
        state.context = resolveContext(id, btn.dataset.ctx);
        const track = state.trackById.get(id);
        if (track) {
          els.activeTrackMeta.textContent = `${track.artist || "Onbekend"} • ${formatTime(track.durationSec)}${
            track.isDemo ? " • Systeemtest" : ""
          }${state.context.label ? ` • ${state.context.label}` : ""}`;
        }
        const semi = getTranspose(state.userState, state.context.scopeId || VIEW_ALL, id);
        await engine.setSemitones(semi);
        updateTransposeUi(semi);
        renderLibrary();
        renderQueue();
        updatePrevNextButtons();
      }
      if (clickedPlayIcon) await engine.togglePlay();
      return;
    }
    await selectTrack(id, btn.dataset.ctx, { openLyrics: false, autoplay: clickedPlayIcon });
    return;
  }

  if (action === "add-to-playlist") {
    openAddToPlaylistModal(btn.dataset.trackId);
    return;
  }

  if (action === "remove-from-playlist") {
    const plId = state.viewId;
    const tid = btn.dataset.trackId;
    if (removeTrackFromPlaylist(state.userState, plId, tid)) {
      state.userState = saveLocalUserState(state.userState);
      renderTrackList();
      syncPlayingContextAfterListChange(plId);
      scheduleCloudPush();
    }
    return;
  }

  if (action === "move-up" || action === "move-down") {
    const plId = state.viewId;
    const pl = (state.userState.playlists || []).find((p) => p.id === plId);
    if (!pl) return;
    const visibleIds = pl.trackIds.filter((id) => state.trackById.has(id));
    const visIdx = visibleIds.indexOf(btn.dataset.trackId);
    if (visIdx < 0) return;
    const targetVisIdx = action === "move-up" ? visIdx - 1 : visIdx + 1;
    if (targetVisIdx < 0 || targetVisIdx >= visibleIds.length) return;
    const fromIdx = pl.trackIds.indexOf(visibleIds[visIdx]);
    const toIdx = pl.trackIds.indexOf(visibleIds[targetVisIdx]);
    if (moveTrackInPlaylist(state.userState, plId, fromIdx, toIdx)) {
      state.userState = saveLocalUserState(state.userState);
      renderTrackList();
      syncPlayingContextAfterListChange(plId);
      scheduleCloudPush();
    }
    return;
  }

  if (action === "offline") {
    const track = state.trackById.get(btn.dataset.trackId);
    if (!track || btn.classList.contains("is-done") || btn.classList.contains("is-busy")) return;
    btn.classList.add("is-busy");
    btn.disabled = true;
    try {
      await downloadTrackOffline(track);
      await refreshBlobMeta();
      renderTrackList();
      renderNowPlaying();
    } catch (err) {
      setBanner(err.message);
      btn.classList.remove("is-busy");
      btn.disabled = false;
    }
  }
});

/* Inline note editing */
els.trackList.addEventListener("input", (e) => {
  const input = e.target.closest("[data-note-input]");
  if (!input) return;
  autoSizeNoteInput(input);
  const scopeId = input.dataset.scopeId || VIEW_ALL;
  const trackId = input.dataset.trackId;
  if (!trackId) return;
  const key = `${scopeId}::${trackId}`;
  const prevTimer = state.noteSaveTimers.get(key);
  if (prevTimer) clearTimeout(prevTimer);
  state.noteSaveTimers.set(
    key,
    setTimeout(() => {
      state.noteSaveTimers.delete(key);
      commitNote(scopeId, trackId, input.value, { syncDom: false });
    }, 450)
  );
});

els.trackList.addEventListener("focusin", (e) => {
  const input = e.target.closest("[data-note-input]");
  if (!input) return;
  autoSizeNoteInput(input);
  const row = input.closest(".track-row");
  if (row && row.draggable) {
    row.dataset.wasDraggable = "1";
    row.draggable = false;
  }
});

els.trackList.addEventListener("focusout", (e) => {
  const input = e.target.closest("[data-note-input]");
  if (!input) return;
  const row = input.closest(".track-row");
  if (row && row.dataset.wasDraggable === "1") {
    delete row.dataset.wasDraggable;
    row.draggable = true;
  }
  const scopeId = input.dataset.scopeId || VIEW_ALL;
  const trackId = input.dataset.trackId;
  if (!trackId) return;
  const saved = commitNote(scopeId, trackId, input.value, { syncDom: true });
  input.value = saved;
  autoSizeNoteInput(input);
});

els.trackList.addEventListener("keydown", (e) => {
  const input = e.target.closest("[data-note-input]");
  if (!input) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    input.blur();
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    const scopeId = input.dataset.scopeId || VIEW_ALL;
    const trackId = input.dataset.trackId;
    const key = `${scopeId}::${trackId}`;
    const pending = state.noteSaveTimers.get(key);
    if (pending) {
      clearTimeout(pending);
      state.noteSaveTimers.delete(key);
    }
    input.value = input.dataset.savedValue ?? "";
    autoSizeNoteInput(input);
    input.blur();
  }
});

let noteResizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(noteResizeTimer);
  noteResizeTimer = setTimeout(autoSizeVisibleNoteInputs, 80);
});

/* Desktop drag-and-drop reorder inside custom playlists */
els.trackList.addEventListener("dragstart", (e) => {
  if (e.target.closest(".tr-notes, input, textarea")) {
    e.preventDefault();
    return;
  }
  const row = e.target.closest(".track-row[draggable='true']");
  if (!row) return;
  state.dragTrackId = row.dataset.trackId;
  row.classList.add("is-dragging");
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", state.dragTrackId || "");
  }
});

els.trackList.addEventListener("dragover", (e) => {
  if (!state.dragTrackId) return;
  const row = e.target.closest(".track-row[draggable='true']");
  if (!row || row.dataset.trackId === state.dragTrackId) return;
  e.preventDefault();
  for (const r of els.trackList.querySelectorAll(".is-drag-over-top, .is-drag-over-bottom")) {
    if (r !== row) r.classList.remove("is-drag-over-top", "is-drag-over-bottom");
  }
  const rect = row.getBoundingClientRect();
  const topHalf = e.clientY < rect.top + rect.height / 2;
  row.classList.toggle("is-drag-over-top", topHalf);
  row.classList.toggle("is-drag-over-bottom", !topHalf);
});

els.trackList.addEventListener("dragleave", (e) => {
  const row = e.target.closest(".track-row");
  if (row && !row.contains(e.relatedTarget)) {
    row.classList.remove("is-drag-over-top", "is-drag-over-bottom");
  }
});

els.trackList.addEventListener("drop", (e) => {
  if (!state.dragTrackId) return;
  e.preventDefault();
  const targetRow = e.target.closest(".track-row[draggable='true']");
  const dragId = state.dragTrackId;
  state.dragTrackId = null;
  for (const r of els.trackList.querySelectorAll(".track-row")) {
    r.classList.remove("is-dragging", "is-drag-over-top", "is-drag-over-bottom");
  }
  if (!targetRow || targetRow.dataset.trackId === dragId) return;

  const plId = state.viewId;
  const pl = (state.userState.playlists || []).find((p) => p.id === plId);
  if (!pl) return;
  const fromIdx = pl.trackIds.indexOf(dragId);
  let toIdx = pl.trackIds.indexOf(targetRow.dataset.trackId);
  if (fromIdx < 0 || toIdx < 0) return;

  const rect = targetRow.getBoundingClientRect();
  const insertBefore = e.clientY < rect.top + rect.height / 2;
  if (fromIdx < toIdx && insertBefore) toIdx -= 1;
  if (fromIdx > toIdx && !insertBefore) toIdx += 1;

  if (moveTrackInPlaylist(state.userState, plId, fromIdx, toIdx)) {
    state.userState = saveLocalUserState(state.userState);
    renderTrackList();
    syncPlayingContextAfterListChange(plId);
    scheduleCloudPush();
  }
});

els.trackList.addEventListener("dragend", () => {
  state.dragTrackId = null;
  for (const r of els.trackList.querySelectorAll(".track-row")) {
    r.classList.remove("is-dragging", "is-drag-over-top", "is-drag-over-bottom");
  }
});

els.queueList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-track-id]");
  if (!btn) return;
  await selectTrack(btn.dataset.trackId, state.context.key, { openLyrics: false, autoplay: state.isPlaying });
});

els.heroPlayBtn.addEventListener("click", async () => {
  if (currentViewContainsContext() && state.transportReady && state.context.ids.includes(state.activeTrackId)) {
    await engine.togglePlay();
    return;
  }
  const first = getViewSections().find((s) => s.ids.length);
  if (first) await selectTrack(first.ids[0], first.key, { openLyrics: false, autoplay: true });
});

els.trackSearch.addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  renderTrackList();
  if (state.searchQuery.trim()) {
    setMainView("list");
    if (isMobileLayout()) setMobileTab("setlist");
  }
});

els.downloadAllOfflineBtn.addEventListener("click", async () => {
  const ids = [...new Set(getViewSections().flatMap((s) => s.ids))];
  await downloadIdsOffline(ids);
});

els.clearCacheBtn.addEventListener("click", async () => {
  await clearAllBlobs();
  await refreshBlobMeta();
  renderTrackList();
  renderNowPlaying();
  setBanner("Offline cache gewist.", 2000);
});

els.audioStatusBanner.addEventListener("click", () => setBanner(""));

els.lyricsBackBtn.addEventListener("click", () => setMainView("list"));
els.playerLeft.addEventListener("click", () => {
  if (!state.activeTrackId) return;
  openLyrics();
});
els.lyricsToggleBtn.addEventListener("click", () => {
  const next = els.appShell.dataset.view === "lyrics" ? "list" : "lyrics";
  if (isMobileLayout()) setMobileTab(next === "lyrics" ? "stage" : "setlist");
  else setMainView(next);
});

els.mixerToggleBtn.addEventListener("click", () => {
  if (isMobileLayout()) {
    setMobileTab(els.appShell.dataset.mobileTab === "mixer" ? "setlist" : "mixer");
    return;
  }
  setMixerOpen(!els.appShell.classList.contains("mixer-open"));
});
els.mixerCloseBtn.addEventListener("click", () => setMixerOpen(false));

els.docLyricsBtn.addEventListener("click", async () => {
  const track = state.trackById.get(state.activeTrackId);
  if (track) await loadActivePdfForTrack(track, "lyrics");
});

els.docChordsBtn.addEventListener("click", async () => {
  const track = state.trackById.get(state.activeTrackId);
  if (track) await loadActivePdfForTrack(track, "chords");
});

els.docLeadsheetBtn?.addEventListener("click", async () => {
  const track = state.trackById.get(state.activeTrackId);
  if (track) await loadActivePdfForTrack(track, "leadsheet");
});

els.zoomInBtn.addEventListener("click", () => pdfViewer.zoomIn());
els.zoomOutBtn.addEventListener("click", () => pdfViewer.zoomOut());
els.zoomFitBtn.addEventListener("click", () => pdfViewer.zoomFit());

els.nightModeBtn.addEventListener("click", () => {
  const next = els.nightModeBtn.getAttribute("aria-pressed") !== "true";
  els.nightModeBtn.setAttribute("aria-pressed", String(next));
  pdfViewer.setNightMode(next);
});

/* Audio Engine & Mixer Events */
engine.addEventListener("statechange", (e) => syncTransportUi(e.detail));
engine.addEventListener("timeupdate", (e) => {
  if (!state.isSeeking) updateSeekUi(e.detail.currentTime, e.detail.duration);
});
engine.addEventListener("ended", async () => {
  if (state.repeatMode === "one") {
    await engine.seek(0);
    try {
      await engine.play();
    } catch (err) {
      console.warn("Herhalen mislukt:", err);
    }
    return;
  }

  const ids = state.context.ids || [];
  if (ids.length === 0) return;
  const idx = ids.indexOf(state.activeTrackId);
  let nextIdx = idx >= 0 ? idx + 1 : 0;
  if (nextIdx >= ids.length) {
    if (state.repeatMode === "all") {
      nextIdx = 0;
    } else {
      return;
    }
  }

  const nextId = ids[nextIdx];
  if (!nextId) return;
  if (nextId === state.activeTrackId) {
    await engine.seek(0);
    try {
      await engine.play();
    } catch (err) {
      console.warn("Herhalen mislukt:", err);
    }
    return;
  }
  await selectTrack(nextId, state.context.key, { openLyrics: false, autoplay: true });
});
engine.addEventListener("warning", (e) => {
  if (e.detail) setBanner(e.detail, 4500);
});

els.playPauseBtn.addEventListener("click", () => engine.togglePlay());
els.mPlayBtn.addEventListener("click", () => engine.togglePlay());
els.jumpBackBtn.addEventListener("click", () => engine.jump(-10));
els.mJumpBackBtn.addEventListener("click", () => engine.jump(-10));
els.jumpFwdBtn.addEventListener("click", () => engine.jump(10));
els.mJumpFwdBtn.addEventListener("click", () => engine.jump(10));
els.prevTrackBtn.addEventListener("click", () => stepTrack(-1));
els.mPrevBtn.addEventListener("click", () => stepTrack(-1));
els.nextTrackBtn.addEventListener("click", () => stepTrack(1));
els.mNextBtn.addEventListener("click", () => stepTrack(1));

els.seekSlider.addEventListener("pointerdown", () => {
  state.isSeeking = true;
});
els.seekSlider.addEventListener("input", (e) => {
  state.isSeeking = true;
  paintSlider(e.target);
  const ratio = Number(e.target.value) / 1000;
  els.timeCurrent.textContent = formatTime(ratio * engine.duration);
});
els.seekSlider.addEventListener("change", async (e) => {
  const ratio = Number(e.target.value) / 1000;
  state.isSeeking = false;
  await engine.seek(ratio * engine.duration);
});

els.loopABtn.addEventListener("click", () => engine.setLoopPointA());
els.loopBBtn.addEventListener("click", () => engine.setLoopPointB());
els.loopToggleBtn.addEventListener("click", () => engine.toggleLoop());
els.pbLoopBtn.addEventListener("click", cycleRepeatMode);
els.mRepeatBtn?.addEventListener("click", cycleRepeatMode);
els.loopClearBtn.addEventListener("click", () => engine.clearLoop());

for (const btn of els.tempoBtns) {
  btn.addEventListener("click", () => {
    engine.setPlaybackRate(Number(btn.dataset.rate));
  });
}

async function adjustTranspose(deltaOrReset) {
  if (!state.activeTrackId || !state.transportReady) return;
  const scopeId = state.context.scopeId || VIEW_ALL;
  const cur = getTranspose(state.userState, scopeId, state.activeTrackId);
  const next = deltaOrReset === 0 ? 0 : clampSemitones(cur + deltaOrReset);
  setTranspose(state.userState, scopeId, state.activeTrackId, next);
  state.userState = saveLocalUserState(state.userState);
  updateTransposeUi(next);
  renderTrackList();
  await engine.setSemitones(next);
  scheduleCloudPush();
}

els.transposeDownBtn?.addEventListener("click", () => adjustTranspose(-1));
els.transposeUpBtn?.addEventListener("click", () => adjustTranspose(1));
els.transposeResetBtn?.addEventListener("click", () => adjustTranspose(0));

els.pbVocalToggleBtn?.addEventListener("click", toggleVocalZeroHundred);
els.pbVocalIconBtn?.addEventListener("click", toggleVocalZeroHundred);

for (const slider of [els.vocalGuideSlider, els.pbVocalSlider]) {
  if (!slider) continue;
  for (const evt of ["input", "change"]) {
    slider.addEventListener(evt, (e) => {
      const pct = Number(e.target.value);
      engine.setVocalGain(pct);
      updateVocalUi(pct);
    });
  }
}

for (const btn of els.presetBtns) {
  btn.addEventListener("click", () => {
    const pct = Number(btn.dataset.vocal);
    engine.setVocalGain(pct);
    updateVocalUi(pct);
  });
}

if (els.backingSlider) {
  for (const evt of ["input", "change"]) {
    els.backingSlider.addEventListener(evt, (e) => {
      const pct = Number(e.target.value);
      engine.setInstGain(pct);
      updateBackingUi(pct);
    });
  }
}

/* Modal events */
document.addEventListener("click", (e) => {
  const closeBtn = e.target.closest("[data-close-modal]");
  if (closeBtn) {
    closeModal($(closeBtn.dataset.closeModal));
    return;
  }
  if (e.target.classList?.contains("modal-backdrop")) {
    closeModal(e.target);
  }
});

els.plForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = els.plNameInput.value.trim();
  if (!name) return;
  const description = els.plDescInput.value.trim();

  if (state.modalPlMode === "create") {
    const created = createPlaylist(state.userState, { name, description });
    state.userState = saveLocalUserState(state.userState);
    state.libFilter = "all";
    closeModal(els.playlistModal);
    setView(created.id);
    scheduleCloudPush();
    setBanner(`Playlist “${created.name}” aangemaakt.`, 2200);
  } else if (state.modalPlId) {
    const updated = updatePlaylist(state.userState, state.modalPlId, { name, description });
    state.userState = saveLocalUserState(state.userState);
    closeModal(els.playlistModal);
    renderTrackList();
    if (updated) setBanner(`Playlist “${updated.name}” opgeslagen.`, 2200);
    scheduleCloudPush();
  }
});

els.atpList.addEventListener("change", (e) => {
  const cb = e.target.closest("[data-atp-pl-id]");
  if (!cb || !state.modalAtpTrackId) return;
  const plId = cb.dataset.atpPlId;
  const tid = state.modalAtpTrackId;
  if (cb.checked) addTrackToPlaylist(state.userState, plId, tid);
  else removeTrackFromPlaylist(state.userState, plId, tid);
  state.userState = saveLocalUserState(state.userState);
  renderAddToPlaylistList();
  renderTrackList();
  syncPlayingContextAfterListChange(plId);
  scheduleCloudPush();
});

els.atpQuickForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = els.atpNewName.value.trim();
  if (!name || !state.modalAtpTrackId) return;
  createPlaylist(state.userState, { name, trackIds: [state.modalAtpTrackId] });
  state.userState = saveLocalUserState(state.userState);
  els.atpNewName.value = "";
  renderAddToPlaylistList();
  renderLibrary();
  scheduleCloudPush();
});

els.pickSearchInput.addEventListener("input", renderPickTracksList);

els.pickTracksList.addEventListener("change", (e) => {
  const cb = e.target.closest("[data-pick-track-id]");
  if (!cb || !state.modalPickPlId) return;
  const plId = state.modalPickPlId;
  const tid = cb.dataset.pickTrackId;
  if (cb.checked) addTrackToPlaylist(state.userState, plId, tid);
  else removeTrackFromPlaylist(state.userState, plId, tid);
  state.userState = saveLocalUserState(state.userState);
  renderTrackList();
  syncPlayingContextAfterListChange(plId);
  scheduleCloudPush();
});

els.syncNowBtn.addEventListener("click", () => {
  syncWithCloud({ silent: false });
});

els.syncReunlockBtn.addEventListener("click", () => {
  lockVault();
});

els.syncTokenVisBtn.addEventListener("click", () => {
  const isPass = els.syncTokenInput.type === "password";
  els.syncTokenInput.type = isPass ? "text" : "password";
  els.syncTokenVisBtn.textContent = isPass ? "Verberg" : "Toon";
});

els.syncTokenForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.syncError.hidden = true;
  const token = els.syncTokenInput.value.trim();
  if (!token) {
    els.syncError.textContent = "Vul een GitHub-token in.";
    els.syncError.hidden = false;
    return;
  }
  els.syncSaveTokenBtn.disabled = true;
  els.syncSaveTokenBtn.textContent = "Controleren…";
  try {
    await validateSyncToken(token);
    await saveSyncToken(token);
    state.syncToken = token;
    updateSyncUi();
    await syncWithCloud({ silent: false });
    if (state.syncStatus !== "error") {
      closeModal(els.syncModal);
      setBanner("Cloud-sync ingesteld en bijgewerkt!", 2500);
    }
  } catch (err) {
    els.syncError.textContent = err.message || "Token kon niet worden opgeslagen.";
    els.syncError.hidden = false;
  } finally {
    els.syncSaveTokenBtn.disabled = false;
    els.syncSaveTokenBtn.textContent = "Opslaan & testen";
  }
});

els.syncCopyLinkBtn.addEventListener("click", async () => {
  if (!state.syncToken) return;
  const base = window.location.origin + window.location.pathname;
  const link = `${base}#sync-token=${encodeURIComponent(state.syncToken)}`;
  try {
    await navigator.clipboard.writeText(link);
    setBanner("Koppel-link gekopieerd! Open die eenmalig op je iPad of telefoon.", 3500);
  } catch {
    prompt("Kopieer deze koppel-link naar je andere apparaat:", link);
  }
});

els.syncClearTokenBtn.addEventListener("click", async () => {
  await clearSyncToken();
  state.syncToken = "";
  els.syncTokenInput.value = "";
  state.syncStatus = isPendingSync() ? "readonly" : "synced";
  updateSyncUi();
  setBanner("Sync-token verwijderd van dit apparaat.", 2500);
});

els.confirmOkBtn.addEventListener("click", async () => {
  const fn = state.confirmAction;
  state.confirmAction = null;
  closeModal(els.confirmModal);
  if (fn) await fn();
});

els.noteModalInput?.addEventListener("input", () => {
  updateNoteCharCount();
  if (els.noteClearBtn) els.noteClearBtn.disabled = !els.noteModalInput.value.trim();
});

els.noteForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  const target = state.modalNoteTarget;
  state.modalNoteTarget = null;
  if (target) {
    commitNote(target.scopeId, target.trackId, els.noteModalInput.value, { syncDom: true });
  }
  closeModal(els.noteModal);
});

els.noteClearBtn?.addEventListener("click", () => {
  const target = state.modalNoteTarget;
  state.modalNoteTarget = null;
  if (target) {
    commitNote(target.scopeId, target.trackId, "", { syncDom: true });
  }
  closeModal(els.noteModal);
});

window.addEventListener("keydown", (e) => {
  if (els.appShell.hidden) return;
  if (e.key === "Escape" && hasOpenModal()) {
    closeAllModals();
    return;
  }
  if (hasOpenModal()) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    if (e.key === "Escape" && document.activeElement === els.trackSearch) {
      els.trackSearch.value = "";
      state.searchQuery = "";
      renderTrackList();
      els.trackSearch.blur();
    }
    return;
  }

  if (e.code === "Space") {
    e.preventDefault();
    engine.togglePlay();
  } else if (e.code === "ArrowLeft") {
    e.preventDefault();
    engine.jump(-5);
  } else if (e.code === "ArrowRight") {
    e.preventDefault();
    engine.jump(5);
  } else if (e.key === "m" || e.key === "M") {
    const next = engine.vocGainPct > 0 ? 0 : state.lastNonZeroVocal || 25;
    engine.setVocalGain(next);
    updateVocalUi(next);
  }
});

bootstrap();
