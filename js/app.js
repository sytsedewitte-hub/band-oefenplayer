import { deriveVaultKey, decryptBop1, decryptJson } from "./crypto.js";
import {
  assetUrl,
  clearAllBlobs,
  clearAuthKey,
  downloadTrackOffline,
  fetchEncryptedAsset,
  getAllBlobMeta,
  getBlob,
  isTrackOfflineReady,
  loadAuthKey,
  putBlob,
  saveAuthKey,
} from "./offline-store.js";
import { DualStemEngine } from "./audio-engine.js";
import { PdfStageViewer } from "./pdf-viewer.js";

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
  stageModeBtn: $("stage-mode-btn"),
  lockAppBtn: $("lock-app-btn"),
  mobileTabs: Array.from(document.querySelectorAll(".mobile-tab")),
  mobileTrackCount: $("mobile-track-count"),

  trackSearch: $("track-search"),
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
  trackList: $("track-list"),

  lyricsBackBtn: $("lyrics-back-btn"),
  activeTrackTitle: $("active-track-title"),
  activeTrackMeta: $("active-track-meta"),
  docTypeSwitch: $("doc-type-switch"),
  docLyricsBtn: $("doc-lyrics-btn"),
  docChordsBtn: $("doc-chords-btn"),
  zoomOutBtn: $("zoom-out-btn"),
  zoomFitBtn: $("zoom-fit-btn"),
  zoomInBtn: $("zoom-in-btn"),
  nightModeBtn: $("night-mode-btn"),
  autoscrollBtn: $("autoscroll-btn"),
  autoscrollSpeed: $("autoscroll-speed"),
  autoscrollFactor: $("autoscroll-factor"),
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
  mixerToggleBtn: $("mixer-toggle-btn"),
  pbVocalSlider: $("pb-vocal-slider"),

  loopABtn: $("loop-a-btn"),
  loopBBtn: $("loop-b-btn"),
  loopToggleBtn: $("loop-toggle-btn"),
  loopClearBtn: $("loop-clear-btn"),
  tempoBtns: Array.from(document.querySelectorAll(".tempo-btn")),

  vocalGuideSlider: $("vocal-guide-slider"),
  vocalPctReadout: $("vocal-pct-readout"),
  presetBtns: Array.from(document.querySelectorAll(".preset-btn")),
  backingSlider: $("backing-slider"),
  backingPctReadout: $("backing-pct-readout"),
};

const state = {
  vaultMeta: null,
  cryptoKey: null,
  playlist: null,
  tracks: [],
  trackById: new Map(),
  setlists: [],
  blobMetaMap: new Map(),
  activeTrackId: null,
  activeDocKind: "lyrics",
  viewId: VIEW_ALL,
  searchQuery: "",
  context: { key: null, label: "", ids: [] },
  contexts: new Map(),
  isSeeking: false,
  isPlaying: false,
  transportReady: false,
  lastNonZeroVocal: 25,
  loadingTrackToken: 0,
  lastEngineState: null,
  batchBusy: false,
  lastMediaPosSyncMs: 0,
};

const engine = new DualStemEngine();
const pdfViewer = new PdfStageViewer(els.pdfScrollContainer, els.pdfPages, els.pdfEmptyState);
pdfViewer.onAutoScrollChange = (active) => {
  els.autoscrollBtn.setAttribute("aria-pressed", String(Boolean(active)));
};

const artworkCache = new Map();
function buildTrackArtworkList(track) {
  const icon192 = new URL(assetUrl("icons/icon-192.png"), window.location.href).href;
  const icon512 = new URL(assetUrl("icons/icon-512.png"), window.location.href).href;
  if (!track) {
    return [
      { src: icon192, sizes: "192x192", type: "image/png" },
      { src: icon512, sizes: "512x512", type: "image/png" },
    ];
  }
  const label = track.artist || track.title || "?";
  const cacheKey = `${hueFor(label)}:${initials(label)}`;
  let dataUrl = artworkCache.get(cacheKey);
  if (!dataUrl && typeof document !== "undefined") {
    try {
      const size = 256;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const hue = hueFor(label);
      const grad = ctx.createLinearGradient(0, 0, size, size);
      grad.addColorStop(0, `hsl(${hue} 55% 46%)`);
      grad.addColorStop(1, `hsl(${(hue + 40) % 360} 50% 22%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.font = "800 96px Figtree, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials(label), size / 2, size / 2 + 4);
      dataUrl = canvas.toDataURL("image/png");
      artworkCache.set(cacheKey, dataUrl);
    } catch {
      dataUrl = null;
    }
  }
  const list = [];
  if (dataUrl) list.push({ src: dataUrl, sizes: "256x256", type: "image/png" });
  list.push({ src: icon192, sizes: "192x192", type: "image/png" });
  list.push({ src: icon512, sizes: "512x512", type: "image/png" });
  return list;
}

function setMediaHandler(action, fn) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler(action, fn);
  } catch {
    // Unsupported action in this browser
  }
}

function updateMediaSessionActions() {
  if (!("mediaSession" in navigator)) return;
  const ids = state.context.ids || [];
  const idx = ids.indexOf(state.activeTrackId);
  const canPrev = idx > 0 || (state.transportReady && idx >= 0);
  const canNext = idx >= 0 && idx < ids.length - 1;

  setMediaHandler("play", () => engine.play());
  setMediaHandler("pause", () => engine.pause());
  setMediaHandler("stop", () => engine.stop());
  setMediaHandler("seekbackward", (d) => engine.jump(-(d?.seekOffset || 10)));
  setMediaHandler("seekforward", (d) => engine.jump(d?.seekOffset || 10));
  setMediaHandler("seekto", (d) => {
    if (typeof d?.seekTime === "number") engine.seek(d.seekTime);
  });
  setMediaHandler("previoustrack", canPrev ? () => stepTrack(-1) : null);
  setMediaHandler("nexttrack", canNext ? () => stepTrack(1) : null);
}

function updateMediaSessionMetadata(track) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
  if (!track) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = "none";
    return;
  }
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title || "Onbekend nummer",
    artist: track.artist || "Onbekende artiest",
    album: state.context.label || "Band Oefenplayer",
    artwork: buildTrackArtworkList(track),
  });
  updateMediaSessionActions();
}

function syncMediaSessionPosition(currentTime, duration, playbackRate) {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  if (!duration || !Number.isFinite(duration) || duration <= 0) return;
  const rate = Math.max(0.5, Math.min(2.0, Number(playbackRate) || 1.0));
  const pos = Math.max(0, Math.min(duration, Number(currentTime) || 0));
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: rate,
      position: pos,
    });
  } catch {
    // Ignore invalid position state errors on older browsers
  }
}

function syncMediaSessionState(detail) {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.playbackState = detail.isPlaying ? "playing" : state.transportReady ? "paused" : "none";
  updateMediaSessionActions();
  syncMediaSessionPosition(detail.currentTime, detail.duration, detail.playbackRate);
}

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

function trackCoverHtml(track) {
  if (!track) return `<div class="cover empty"><svg class="ic"><use href="#i-note" /></svg></div>`;
  const label = track.artist || track.title;
  return `<div class="cover" style="--h:${hueFor(label)}">${escapeHtml(initials(label))}</div>`;
}

function setlistCoverHtml(setlist) {
  const tracks = setlist.trackIds.map((id) => state.trackById.get(id)).filter(Boolean);
  if (tracks.length === 0) {
    return `<div class="cover empty"><svg class="ic"><use href="#i-list" /></svg></div>`;
  }
  if (tracks.length < 4) return trackCoverHtml(tracks[0]);
  const tiles = tracks
    .slice(0, 4)
    .map((t) => {
      const label = t.artist || t.title;
      return `<span style="--h:${hueFor(label)}">${escapeHtml(initials(label))}</span>`;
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

/* ==================== Data ==================== */
function normalizePlaylist(playlist) {
  const tracks = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
  state.tracks = tracks;
  state.trackById = new Map(tracks.map((t) => [t.id, t]));

  const raw = Array.isArray(playlist?.setlists) ? playlist.setlists : [];
  const seen = new Set();
  state.setlists = raw
    .map((s, i) => {
      let id = s.id || slugify(s.name) || `setlijst-${i + 1}`;
      while (seen.has(id)) id = `${id}-${i}`;
      seen.add(id);
      return {
        id,
        name: s.name || `Setlijst ${i + 1}`,
        description: s.description || "",
        date: s.date || "",
        trackIds: (Array.isArray(s.trackIds) ? s.trackIds : []).filter((tid) => state.trackById.has(tid)),
      };
    });
}

function unassignedTrackIds() {
  const inSet = new Set(state.setlists.flatMap((s) => s.trackIds));
  return state.tracks.filter((t) => !inSet.has(t.id)).map((t) => t.id);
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

/** Sections shown in the main list for the current view (and their prev/next contexts). */
function getViewSections() {
  const q = state.searchQuery.trim().toLowerCase();
  if (q) {
    const ids = state.tracks
      .filter((t) => (t.title || "").toLowerCase().includes(q) || (t.artist || "").toLowerCase().includes(q))
      .map((t) => t.id);
    return [{ key: "search", title: null, label: "Zoekresultaten", ids }];
  }

  if (state.viewId !== VIEW_ALL) {
    const sl = state.setlists.find((s) => s.id === state.viewId);
    if (sl) return [{ key: `sl:${sl.id}`, title: null, label: sl.name, ids: sl.trackIds }];
  }

  // "Alle nummers": grouped per setlijst
  if (state.setlists.length === 0) {
    return [{ key: "all", title: null, label: "Alle nummers", ids: state.tracks.map((t) => t.id) }];
  }
  const sections = state.setlists.map((sl) => ({
    key: `all:${sl.id}`,
    title: sl.name,
    setlistId: sl.id,
    label: sl.name,
    ids: sl.trackIds,
  }));
  const rest = unassignedTrackIds();
  if (rest.length) sections.push({ key: "all:none", title: "Zonder setlijst", label: "Zonder setlijst", ids: rest });
  return sections;
}

/* ==================== Network ==================== */
function updateConnectionBadge() {
  const online = navigator.onLine;
  els.connectionBadge.textContent = online ? "Online" : "Offline modus";
  els.connectionBadge.classList.toggle("is-offline", !online);
  els.vaultNetworkHint.textContent = online
    ? "Verbonden — klaar om oefenlijst op te halen"
    : "Offline modus — gebruikt lokaal opgeslagen kluis";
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

/* ==================== UI state ==================== */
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

  const ctxKey = state.context.key || "";
  const items = [
    {
      id: VIEW_ALL,
      title: "Alle nummers",
      sub: `Bibliotheek • ${total} ${total === 1 ? "nummer" : "nummers"}`,
      cover: allSongsCoverHtml(),
      isContext: ctxKey === "all" || ctxKey.startsWith("all:"),
    },
    ...state.setlists.map((sl) => ({
      id: sl.id,
      title: sl.name,
      sub: `Setlijst • ${sl.trackIds.length} ${sl.trackIds.length === 1 ? "nummer" : "nummers"}`,
      cover: setlistCoverHtml(sl),
      isContext: ctxKey === `sl:${sl.id}`,
    })),
  ];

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

function renderHero(sections) {
  const searching = Boolean(state.searchQuery.trim());
  const allIds = [...new Set(sections.flatMap((s) => s.ids))];
  let hue = 262;
  let kind = "Setlijst";
  let title = "Alle nummers";
  let desc = "";
  let cover = allSongsCoverHtml();

  if (searching) {
    hue = 200;
    kind = "Zoeken";
    title = `“${state.searchQuery.trim()}”`;
    cover = searchCoverHtml();
  } else if (state.viewId !== VIEW_ALL) {
    const sl = state.setlists.find((s) => s.id === state.viewId);
    if (sl) {
      hue = hueFor(sl.name);
      title = sl.name;
      desc = [sl.description, sl.date].filter(Boolean).join(" • ");
      cover = setlistCoverHtml(sl);
    }
  } else {
    kind = "Bibliotheek";
    desc = state.setlists.length ? "Alle nummers, geordend per setlijst" : "";
  }

  els.listView.style.setProperty("--hue", String(hue));
  els.heroCover.innerHTML = cover;
  els.heroKind.textContent = kind;
  els.heroTitle.textContent = title;
  els.heroDesc.textContent = desc;
  els.heroDesc.hidden = !desc;

  const n = allIds.length;
  const off = offlineCount(allIds);
  els.heroMeta.innerHTML = `<strong>Band Oefenplayer</strong> • ${n} ${n === 1 ? "nummer" : "nummers"}, ${escapeHtml(
    formatTotalDuration(sumDuration(allIds))
  )}${n ? ` • ${off} offline` : ""}`;

  const allReady = n > 0 && off === n;
  els.downloadAllIcon.setAttribute("href", allReady ? "#i-downloaded" : "#i-download");
  els.downloadAllOfflineBtn.classList.toggle("is-done", allReady);
  els.downloadAllOfflineBtn.disabled = n === 0 || state.batchBusy;
  els.downloadAllHint.textContent = allReady ? "Offline beschikbaar" : "Offline opslaan";
  els.downloadAllHint.hidden = state.batchBusy;
  els.heroPlayBtn.disabled = n === 0;
  updateHeroPlayIcon();
}

function trackRowHtml(track, index, sectionKey) {
  const active = track.id === state.activeTrackId;
  const ready = isTrackOfflineReady(track, state.blobMetaMap);
  const pills = [];
  if (track.isDemo) pills.push(`<span class="mini-pill is-demo">Kalibratie</span>`);
  if (track.lyricsPath) pills.push(`<span class="mini-pill">Tekst</span>`);
  if (track.chordsPath) pills.push(`<span class="mini-pill">Akkoorden</span>`);

  return `<li class="track-row${active ? " is-active" : ""}${active && state.isPlaying ? " is-playing" : ""}" data-track-id="${escapeHtml(
    track.id
  )}" role="option" aria-selected="${active}">
    <button type="button" class="track-main" data-action="select" data-track-id="${escapeHtml(track.id)}" data-ctx="${escapeHtml(sectionKey)}">
      <span class="tr-num"><span class="num">${index + 1}</span><svg class="ic"><use href="#i-play" /></svg><span class="eq"><i></i><i></i><i></i></span></span>
      ${trackCoverHtml(track)}
      <span class="tr-text">
        <span class="tr-title">${escapeHtml(track.title)}</span>
        <span class="tr-artist">${
          ready ? `<span class="offline-dot" title="Offline beschikbaar"><svg class="ic"><use href="#i-downloaded" /></svg></span>` : ""
        }${escapeHtml(track.artist || "Onbekende artiest")}</span>
      </span>
      <span class="tr-docs">${pills.join("")}</span>
      <span class="tr-dur">${formatTime(track.durationSec)}</span>
    </button>
    <button type="button" class="track-offline-btn${ready ? " is-done" : ""}" data-action="offline" data-track-id="${escapeHtml(
      track.id
    )}" title="${ready ? "Offline opgeslagen" : "Sla nummer offline op"}" aria-label="${ready ? "Offline opgeslagen" : "Sla nummer offline op"}">
      <svg class="ic"><use href="${ready ? "#i-downloaded" : "#i-download"}" /></svg>
    </button>
  </li>`;
}

function renderTrackList() {
  const sections = getViewSections();
  state.contexts = new Map(sections.map((s) => [s.key, { key: s.key, label: s.label, ids: s.ids }]));
  renderHero(sections);
  renderLibrary();

  const total = sections.reduce((acc, s) => acc + s.ids.length, 0);
  if (total === 0) {
    const msg = state.searchQuery.trim()
      ? "Geen nummers gevonden."
      : state.tracks.length === 0
        ? "Nog geen nummers in deze oefenlijst."
        : "Deze setlijst is nog leeg.";
    els.trackList.innerHTML = `<li class="empty-row">${escapeHtml(msg)}</li>`;
    renderQueue();
    return;
  }

  const html = [];
  for (const section of sections) {
    if (section.title) {
      const titleHtml = section.setlistId
        ? `<button type="button" data-action="open-setlist" data-view-id="${escapeHtml(section.setlistId)}">${escapeHtml(section.title)}</button>`
        : escapeHtml(section.title);
      html.push(`<li class="section-row" role="presentation">
        <span class="section-row-title">${titleHtml}</span>
        <span class="meta-small">${section.ids.length} ${section.ids.length === 1 ? "nummer" : "nummers"} • ${escapeHtml(
          formatTotalDuration(sumDuration(section.ids))
        )}</span>
      </li>`);
    }
    section.ids.forEach((id, i) => {
      const t = state.trackById.get(id);
      if (t) html.push(trackRowHtml(t, i, section.key));
    });
  }
  els.trackList.innerHTML = html.join("");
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
  els.npArtist.textContent = track ? track.artist || "Onbekende artiest" : "Kies een nummer uit een setlijst";
  els.pbOffline.hidden = !(track && isTrackOfflineReady(track, state.blobMetaMap));
  els.appShell.style.setProperty("--np-hue", String(track ? hueFor(track.artist || track.title) : 260));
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
  const hasPrev = idx > 0 || (state.transportReady && idx >= 0);
  const hasNext = idx >= 0 && idx < ids.length - 1;
  els.prevTrackBtn.disabled = !hasPrev;
  els.mPrevBtn.disabled = !hasPrev;
  els.nextTrackBtn.disabled = !hasNext;
  els.mNextBtn.disabled = !hasNext;
}

function updateLoopButtons(detail) {
  const d = detail || { loopA: null, loopB: null, loopEnabled: false };
  const hasLoop = d.loopA !== null && d.loopB !== null;
  els.pbLoopBtn.disabled = !state.transportReady || !hasLoop;
  els.pbLoopBtn.setAttribute("aria-pressed", String(Boolean(d.loopEnabled && hasLoop)));
}

/* ==================== Track loading ==================== */
async function loadActivePdfForTrack(track, preferredKind) {
  const hasLyrics = Boolean(track.lyricsPath);
  const hasChords = Boolean(track.chordsPath);
  els.docTypeSwitch.hidden = !(hasLyrics && hasChords);

  let kind = preferredKind;
  if (kind === "chords" && !hasChords) kind = "lyrics";
  if (kind === "lyrics" && !hasLyrics && hasChords) kind = "chords";
  state.activeDocKind = kind;

  els.docLyricsBtn.classList.toggle("is-active", kind === "lyrics");
  els.docChordsBtn.classList.toggle("is-active", kind === "chords");

  const encPath = kind === "chords" ? track.chordsPath : track.lyricsPath;
  if (!encPath) {
    pdfViewer.clear("Geen lyrics- of akkoorden-PDF gekoppeld aan dit nummer.");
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
  return { key: "all", label: "Alle nummers", ids: state.tracks.map((t) => t.id) };
}

/**
 * Load a track (decrypt both stems + PDF).
 * opts.openLyrics: switch to lyrics view (default true)
 * opts.autoplay: try to start playback after loading
 */
async function selectTrack(trackId, ctxKey = null, opts = {}) {
  const { openLyrics: showLyrics = true, autoplay = false } = opts;
  const track = state.trackById.get(trackId);
  if (!track) return;

  state.context = resolveContext(trackId, ctxKey);
  const token = ++state.loadingTrackToken;
  state.activeTrackId = track.id;
  renderTrackList();
  renderNowPlaying();
  if (showLyrics) openLyrics();

  els.activeTrackTitle.textContent = track.title;
  els.activeTrackMeta.textContent = `${track.artist || "Onbekend"} • ${formatTime(track.durationSec)}${
    track.isDemo ? " • Systeemtest" : ""
  }${state.context.label ? ` • ${state.context.label}` : ""}`;
  updateMediaSessionMetadata(track);
  setTransportEnabled(false);
  setBanner(`Ontsleutelen en laden van "${track.title}"…`);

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

    await Promise.all([
      engine.loadStems(plainInst, plainVoc, { keepMediaSession: autoplay }),
      loadActivePdfForTrack(track, state.activeDocKind),
    ]);
    if (token !== state.loadingTrackToken) return;

    pdfViewer.setSongTiming({
      durationSec: engine.duration || track.durationSec || 0,
      playbackRate: engine.playbackRate,
      isPlaying: false,
    });
    setTransportEnabled(true);
    updateMediaSessionMetadata(track);
    syncMediaSessionState({
      isPlaying: engine.isPlaying,
      currentTime: engine.offset,
      duration: engine.duration,
      playbackRate: engine.playbackRate,
    });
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
  if (idx < 0) return;
  if (delta < 0 && engine.getCurrentTime() > 3 && state.transportReady) {
    await engine.seek(0);
    return;
  }
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= ids.length) return;
  const wasPlaying = state.isPlaying;
  await selectTrack(ids[nextIdx], state.context.key, { openLyrics: false, autoplay: wasPlaying });
}

/* ==================== Mixer UI ==================== */
function updateVocalUi(pct) {
  const val = Math.round(pct);
  els.vocalGuideSlider.value = String(val);
  els.pbVocalSlider.value = String(val);
  paintSlider(els.vocalGuideSlider);
  paintSlider(els.pbVocalSlider);
  els.vocalPctReadout.textContent = `${val}%`;
  for (const btn of els.presetBtns) {
    btn.classList.toggle("is-active", Number(btn.dataset.vocal) === val);
  }
  if (val > 0) state.lastNonZeroVocal = val;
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

  pdfViewer.setSongTiming({
    durationSec: detail.duration || state.trackById.get(state.activeTrackId)?.durationSec || 0,
    playbackRate: detail.playbackRate,
    isPlaying: detail.isPlaying,
  });
  syncMediaSessionState(detail);

  if (playingChanged) updatePlayingIndicators();
  updatePrevNextButtons();
}

/* ==================== Views ==================== */
function setView(viewId) {
  const exists = viewId === VIEW_ALL || state.setlists.some((s) => s.id === viewId);
  state.viewId = exists ? viewId : VIEW_ALL;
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
  if (saved && (saved === VIEW_ALL || state.setlists.some((s) => s.id === saved))) return saved;
  return state.setlists[0]?.id || VIEW_ALL;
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
  normalizePlaylist(playlist);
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
  for (const s of document.querySelectorAll(".sp-slider")) paintSlider(s);

  const firstSection = getViewSections().find((s) => s.ids.length);
  if (firstSection) {
    await selectTrack(firstSection.ids[0], firstSection.key, { openLyrics: false });
  } else {
    pdfViewer.clear("De oefenlijst is nog leeg. Stuur een nummer via de chat om te starten!");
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

async function bootstrap() {
  updateConnectionBadge();
  window.addEventListener("online", updateConnectionBadge);
  window.addEventListener("offline", updateConnectionBadge);

  if ("serviceWorker" in navigator && document.documentElement.dataset.noSw === undefined) {
    try {
      await navigator.serviceWorker.register("./sw.js");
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

els.lockAppBtn.addEventListener("click", async () => {
  engine.stop();
  pdfViewer.clear();
  updateMediaSessionMetadata(null);
  await clearAuthKey();
  state.cryptoKey = null;
  state.activeTrackId = null;
  els.vaultPassphrase.value = "";
  els.appShell.hidden = true;
  els.vaultScreen.hidden = false;
});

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

els.trackList.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === "open-setlist") {
    setView(btn.dataset.viewId);
    return;
  }

  if (action === "select") {
    const id = btn.dataset.trackId;
    const clickedPlayIcon = Boolean(e.target.closest(".tr-num"));
    if (id === state.activeTrackId && state.transportReady) {
      if (clickedPlayIcon) await engine.togglePlay();
      else openLyrics();
      return;
    }
    await selectTrack(id, btn.dataset.ctx, { openLyrics: !clickedPlayIcon, autoplay: clickedPlayIcon });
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

els.zoomInBtn.addEventListener("click", () => pdfViewer.zoomIn());
els.zoomOutBtn.addEventListener("click", () => pdfViewer.zoomOut());
els.zoomFitBtn.addEventListener("click", () => pdfViewer.zoomFit());

els.nightModeBtn.addEventListener("click", () => {
  const next = els.nightModeBtn.getAttribute("aria-pressed") !== "true";
  els.nightModeBtn.setAttribute("aria-pressed", String(next));
  pdfViewer.setNightMode(next);
});

els.autoscrollBtn.addEventListener("click", () => {
  const next = els.autoscrollBtn.getAttribute("aria-pressed") !== "true";
  els.autoscrollBtn.setAttribute("aria-pressed", String(next));
  pdfViewer.setAutoScrollSpeed(els.autoscrollSpeed.value);
  pdfViewer.setAutoScroll(next);
});

els.autoscrollSpeed.addEventListener("input", (e) => {
  paintSlider(e.target);
  const val = Number(e.target.value) || 1.0;
  els.autoscrollFactor.textContent = `${val.toFixed(1)}×`;
  pdfViewer.setAutoScrollSpeed(val);
});

/* Audio Engine & Mixer Events */
engine.addEventListener("statechange", (e) => syncTransportUi(e.detail));
engine.addEventListener("timeupdate", (e) => {
  if (!state.isSeeking) updateSeekUi(e.detail.currentTime, e.detail.duration);
  const now = performance.now();
  if (now - state.lastMediaPosSyncMs >= 1000) {
    state.lastMediaPosSyncMs = now;
    syncMediaSessionPosition(e.detail.currentTime, e.detail.duration, engine.playbackRate);
  }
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
els.pbLoopBtn.addEventListener("click", () => engine.toggleLoop());
els.loopClearBtn.addEventListener("click", () => engine.clearLoop());

for (const btn of els.tempoBtns) {
  btn.addEventListener("click", () => {
    engine.setPlaybackRate(Number(btn.dataset.rate));
  });
}

for (const slider of [els.vocalGuideSlider, els.pbVocalSlider]) {
  slider.addEventListener("input", (e) => {
    const pct = Number(e.target.value);
    engine.setVocalGain(pct);
    updateVocalUi(pct);
  });
}

for (const btn of els.presetBtns) {
  btn.addEventListener("click", () => {
    const pct = Number(btn.dataset.vocal);
    engine.setVocalGain(pct);
    updateVocalUi(pct);
  });
}

els.backingSlider.addEventListener("input", (e) => {
  const pct = Number(e.target.value);
  engine.setInstGain(pct);
  updateBackingUi(pct);
});

window.addEventListener("keydown", (e) => {
  if (els.appShell.hidden) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") {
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
