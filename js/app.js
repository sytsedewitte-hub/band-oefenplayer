import { deriveVaultKey, decryptBop1, decryptJson } from "./crypto.js";
import {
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

const PLAYLIST_PATH = "data/playlist.enc";
const VAULT_PATH = "data/vault.json";

const els = {
  vaultScreen: document.getElementById("vault-screen"),
  vaultForm: document.getElementById("vault-form"),
  vaultPassphrase: document.getElementById("vault-passphrase"),
  togglePassVis: document.getElementById("toggle-pass-vis"),
  passVisLabel: document.getElementById("pass-vis-label"),
  rememberDevice: document.getElementById("remember-device"),
  vaultError: document.getElementById("vault-error"),
  unlockBtn: document.getElementById("unlock-btn"),
  vaultNetworkHint: document.getElementById("vault-network-hint"),

  appShell: document.getElementById("app-shell"),
  connectionBadge: document.getElementById("connection-badge"),
  stageModeBtn: document.getElementById("stage-mode-btn"),
  lockAppBtn: document.getElementById("lock-app-btn"),
  tabListBtn: document.getElementById("tab-list-btn"),
  tabStageBtn: document.getElementById("tab-stage-btn"),
  mobileTrackCount: document.getElementById("mobile-track-count"),

  trackSearch: document.getElementById("track-search"),
  downloadAllOfflineBtn: document.getElementById("download-all-offline-btn"),
  batchProgressWrap: document.getElementById("batch-progress-wrap"),
  batchProgressFill: document.getElementById("batch-progress-fill"),
  batchProgressText: document.getElementById("batch-progress-text"),
  trackList: document.getElementById("track-list"),
  offlineSummary: document.getElementById("offline-summary"),
  clearCacheBtn: document.getElementById("clear-cache-btn"),

  activeTrackTitle: document.getElementById("active-track-title"),
  activeTrackMeta: document.getElementById("active-track-meta"),
  docTypeSwitch: document.getElementById("doc-type-switch"),
  docLyricsBtn: document.getElementById("doc-lyrics-btn"),
  docChordsBtn: document.getElementById("doc-chords-btn"),
  zoomOutBtn: document.getElementById("zoom-out-btn"),
  zoomFitBtn: document.getElementById("zoom-fit-btn"),
  zoomInBtn: document.getElementById("zoom-in-btn"),
  nightModeBtn: document.getElementById("night-mode-btn"),
  autoscrollBtn: document.getElementById("autoscroll-btn"),
  autoscrollSpeed: document.getElementById("autoscroll-speed"),
  pdfScrollContainer: document.getElementById("pdf-scroll-container"),
  pdfEmptyState: document.getElementById("pdf-empty-state"),
  pdfPages: document.getElementById("pdf-pages"),

  audioStatusBanner: document.getElementById("audio-status-banner"),
  timeCurrent: document.getElementById("time-current"),
  timeTotal: document.getElementById("time-total"),
  seekSlider: document.getElementById("seek-slider"),
  jumpBackBtn: document.getElementById("jump-back-btn"),
  playPauseBtn: document.getElementById("play-pause-btn"),
  playPauseLabel: document.getElementById("play-pause-label"),
  jumpFwdBtn: document.getElementById("jump-fwd-btn"),
  loopABtn: document.getElementById("loop-a-btn"),
  loopBBtn: document.getElementById("loop-b-btn"),
  loopToggleBtn: document.getElementById("loop-toggle-btn"),
  loopClearBtn: document.getElementById("loop-clear-btn"),
  tempoBtns: Array.from(document.querySelectorAll(".tempo-btn")),

  vocalGuideSlider: document.getElementById("vocal-guide-slider"),
  vocalPctReadout: document.getElementById("vocal-pct-readout"),
  presetBtns: Array.from(document.querySelectorAll(".preset-btn")),
  backingSlider: document.getElementById("backing-slider"),
  backingPctReadout: document.getElementById("backing-pct-readout"),
};

const state = {
  vaultMeta: null,
  cryptoKey: null,
  playlist: null,
  blobMetaMap: new Map(),
  activeTrackId: null,
  activeDocKind: "lyrics",
  searchQuery: "",
  isSeeking: false,
  lastNonZeroVocal: 25,
  loadingTrackToken: 0,
};

const engine = new DualStemEngine();
const pdfViewer = new PdfStageViewer(els.pdfScrollContainer, els.pdfPages, els.pdfEmptyState);

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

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
    const resp = await fetch(`./${VAULT_PATH}`, { cache: "no-store" });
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
    const resp = await fetch(`./${PLAYLIST_PATH}`, { cache: "no-store" });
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

function setBanner(msg) {
  if (!msg) {
    els.audioStatusBanner.hidden = true;
    els.audioStatusBanner.textContent = "";
  } else {
    els.audioStatusBanner.hidden = false;
    els.audioStatusBanner.textContent = msg;
  }
}

function setTransportEnabled(enabled) {
  els.seekSlider.disabled = !enabled;
  els.jumpBackBtn.disabled = !enabled;
  els.playPauseBtn.disabled = !enabled;
  els.jumpFwdBtn.disabled = !enabled;
  els.loopABtn.disabled = !enabled;
  els.loopBBtn.disabled = !enabled;
  els.loopToggleBtn.disabled = !enabled;
  els.loopClearBtn.disabled = !enabled;
}

function setMobileTab(tab) {
  els.appShell.dataset.mobileTab = tab;
  els.tabListBtn.classList.toggle("is-active", tab === "list");
  els.tabStageBtn.classList.toggle("is-active", tab === "stage");
}

async function refreshBlobMeta() {
  state.blobMetaMap = await getAllBlobMeta();
}

function renderTrackList() {
  const tracks = state.playlist?.tracks || [];
  els.mobileTrackCount.textContent = String(tracks.length);

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = q
    ? tracks.filter(
        (t) =>
          (t.title || "").toLowerCase().includes(q) ||
          (t.artist || "").toLowerCase().includes(q)
      )
    : tracks;

  let offlineCount = 0;
  for (const t of tracks) {
    if (isTrackOfflineReady(t, state.blobMetaMap)) offlineCount += 1;
  }
  els.offlineSummary.textContent = `${offlineCount} / ${tracks.length} offline klaar`;

  els.trackList.innerHTML = "";
  if (filtered.length === 0) {
    const li = document.createElement("li");
    li.className = "mono-meta";
    li.style.padding = "16px";
    li.textContent = tracks.length === 0 ? "Nog geen nummers in deze oefenlijst." : "Geen nummers gevonden.";
    els.trackList.appendChild(li);
    return;
  }

  for (const track of filtered) {
    const li = document.createElement("li");
    li.className = "track-item";
    if (track.id === state.activeTrackId) li.classList.add("is-active");

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "track-select-btn";
    selectBtn.addEventListener("click", () => selectTrack(track.id));

    const titleEl = document.createElement("span");
    titleEl.className = "track-item-title";
    titleEl.textContent = track.title;

    const artistEl = document.createElement("span");
    artistEl.className = "track-item-artist";
    artistEl.textContent = `${track.artist || "Onbekende artiest"} • ${formatTime(track.durationSec)}`;

    const badges = document.createElement("div");
    badges.className = "track-item-badges";

    if (track.isDemo) {
      const demoPill = document.createElement("span");
      demoPill.className = "mini-pill is-demo";
      demoPill.textContent = "Kalibratie";
      badges.appendChild(demoPill);
    }

    if (track.lyricsPath) {
      const p = document.createElement("span");
      p.className = "mini-pill";
      p.textContent = "Tekst";
      badges.appendChild(p);
    }
    if (track.chordsPath) {
      const p = document.createElement("span");
      p.className = "mini-pill";
      p.textContent = "Akkoorden";
      badges.appendChild(p);
    }

    const ready = isTrackOfflineReady(track, state.blobMetaMap);
    if (ready) {
      const offPill = document.createElement("span");
      offPill.className = "mini-pill is-cached";
      offPill.textContent = "Offline ✓";
      badges.appendChild(offPill);
    }

    selectBtn.appendChild(titleEl);
    selectBtn.appendChild(artistEl);
    selectBtn.appendChild(badges);

    const offBtn = document.createElement("button");
    offBtn.type = "button";
    offBtn.className = `track-offline-btn ${ready ? "is-done" : ""}`;
    offBtn.textContent = ready ? "✓" : "↓";
    offBtn.title = ready ? "Offline opgeslagen" : "Sla nummer offline op";
    offBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (ready) return;
      offBtn.disabled = true;
      offBtn.textContent = "…";
      try {
        await downloadTrackOffline(track);
        await refreshBlobMeta();
        renderTrackList();
      } catch (err) {
        setBanner(err.message);
        offBtn.disabled = false;
        offBtn.textContent = "↓";
      }
    });

    li.appendChild(selectBtn);
    li.appendChild(offBtn);
    els.trackList.appendChild(li);
  }
}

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

async function selectTrack(trackId) {
  const tracks = state.playlist?.tracks || [];
  const track = tracks.find((t) => t.id === trackId);
  if (!track) return;

  const token = ++state.loadingTrackToken;
  state.activeTrackId = track.id;
  renderTrackList();

  if (window.innerWidth < 960) {
    setMobileTab("stage");
  }

  els.activeTrackTitle.textContent = track.title;
  els.activeTrackMeta.textContent = `${track.artist || "Onbekend"} • ${formatTime(track.durationSec)}${
    track.isDemo ? " • Systeemtest" : ""
  }`;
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
      engine.loadStems(plainInst, plainVoc),
      loadActivePdfForTrack(track, state.activeDocKind),
    ]);
    if (token !== state.loadingTrackToken) return;

    setTransportEnabled(true);
    setBanner("");
  } catch (err) {
    if (token !== state.loadingTrackToken) return;
    console.error(err);
    setBanner(`Fout bij laden: ${err.message}`);
  }
}

function updateVocalUi(pct) {
  const val = Math.round(pct);
  els.vocalGuideSlider.value = String(val);
  els.vocalPctReadout.textContent = `${val}%`;
  for (const btn of els.presetBtns) {
    btn.classList.toggle("is-active", Number(btn.dataset.vocal) === val);
  }
  if (val > 0) state.lastNonZeroVocal = val;
}

function updateBackingUi(pct) {
  const val = Math.round(pct);
  els.backingSlider.value = String(val);
  els.backingPctReadout.textContent = `${val}%`;
}

function syncTransportUi(detail) {
  els.playPauseLabel.textContent = detail.isPlaying ? "⏸ Pauzeren" : "▶ Afspelen";
  els.timeTotal.textContent = formatTime(detail.duration);
  if (!state.isSeeking) {
    els.timeCurrent.textContent = formatTime(detail.currentTime);
    const ratio = detail.duration > 0 ? Math.round((detail.currentTime / detail.duration) * 1000) : 0;
    els.seekSlider.value = String(ratio);
  }

  els.loopABtn.textContent = detail.loopA !== null ? `A ${formatTime(detail.loopA)}` : "A";
  els.loopABtn.classList.toggle("is-active", detail.loopA !== null);
  els.loopBBtn.textContent = detail.loopB !== null ? `B ${formatTime(detail.loopB)}` : "B";
  els.loopBBtn.classList.toggle("is-active", detail.loopB !== null);
  els.loopToggleBtn.setAttribute("aria-pressed", String(detail.loopEnabled));

  for (const btn of els.tempoBtns) {
    btn.classList.toggle("is-active", Number(btn.dataset.rate) === Number(detail.playbackRate));
  }
}

async function openUnlockedApp(cryptoKey, playlist) {
  state.cryptoKey = cryptoKey;
  state.playlist = playlist;
  await refreshBlobMeta();
  els.vaultScreen.hidden = true;
  els.appShell.hidden = false;
  setMobileTab("list");
  renderTrackList();

  if (playlist.tracks && playlist.tracks.length > 0) {
    await selectTrack(playlist.tracks[0].id);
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

  if ("serviceWorker" in navigator) {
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
  await clearAuthKey();
  state.cryptoKey = null;
  state.activeTrackId = null;
  els.vaultPassphrase.value = "";
  els.appShell.hidden = true;
  els.vaultScreen.hidden = false;
});

els.stageModeBtn.addEventListener("click", () => {
  const pressed = els.stageModeBtn.getAttribute("aria-pressed") === "true";
  const next = !pressed;
  els.stageModeBtn.setAttribute("aria-pressed", String(next));
  els.appShell.classList.toggle("is-stage-mode", next);
  setTimeout(() => pdfViewer.rerender(), 80);
});

els.tabListBtn.addEventListener("click", () => setMobileTab("list"));
els.tabStageBtn.addEventListener("click", () => {
  setMobileTab("stage");
  setTimeout(() => pdfViewer.rerender(), 60);
});

els.trackSearch.addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  renderTrackList();
});

els.downloadAllOfflineBtn.addEventListener("click", async () => {
  const tracks = state.playlist?.tracks || [];
  if (tracks.length === 0) return;

  els.downloadAllOfflineBtn.disabled = true;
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
    renderTrackList();
  } catch (err) {
    setBanner(`Offline opslaan onderbroken: ${err.message}`);
  } finally {
    els.downloadAllOfflineBtn.disabled = false;
    setTimeout(() => {
      els.batchProgressWrap.hidden = true;
    }, 1500);
  }
});

els.clearCacheBtn.addEventListener("click", async () => {
  await clearAllBlobs();
  await refreshBlobMeta();
  renderTrackList();
  setBanner("Offline cache gewist.");
  setTimeout(() => setBanner(""), 2000);
});

els.docLyricsBtn.addEventListener("click", async () => {
  const track = state.playlist?.tracks?.find((t) => t.id === state.activeTrackId);
  if (track) await loadActivePdfForTrack(track, "lyrics");
});

els.docChordsBtn.addEventListener("click", async () => {
  const track = state.playlist?.tracks?.find((t) => t.id === state.activeTrackId);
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
  pdfViewer.setAutoScroll(next);
});

els.autoscrollSpeed.addEventListener("input", (e) => {
  pdfViewer.setAutoScrollSpeed(e.target.value);
});

/* Audio Engine & Mixer Events */
engine.addEventListener("statechange", (e) => syncTransportUi(e.detail));
engine.addEventListener("timeupdate", (e) => {
  if (!state.isSeeking) {
    els.timeCurrent.textContent = formatTime(e.detail.currentTime);
    const ratio = e.detail.duration > 0 ? Math.round((e.detail.currentTime / e.detail.duration) * 1000) : 0;
    els.seekSlider.value = String(ratio);
  }
});

els.playPauseBtn.addEventListener("click", () => engine.togglePlay());
els.jumpBackBtn.addEventListener("click", () => engine.jump(-10));
els.jumpFwdBtn.addEventListener("click", () => engine.jump(10));

els.seekSlider.addEventListener("pointerdown", () => {
  state.isSeeking = true;
});
els.seekSlider.addEventListener("input", (e) => {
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
els.loopClearBtn.addEventListener("click", () => engine.clearLoop());

for (const btn of els.tempoBtns) {
  btn.addEventListener("click", () => {
    engine.setPlaybackRate(Number(btn.dataset.rate));
  });
}

els.vocalGuideSlider.addEventListener("input", (e) => {
  const pct = Number(e.target.value);
  engine.setVocalGain(pct);
  updateVocalUi(pct);
});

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
  if (tag === "INPUT" || tag === "TEXTAREA") return;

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
