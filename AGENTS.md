# Band Oefenplayer — Architecture & Development Guide

This file gives AI coding agents an instant map of the codebase, architectural invariants, and learned pitfalls so changes can be targeted without re-reading every file.

---

## 1. Overview & Repositories

- **App repo**: `sytsedewitte-hub/band-oefenplayer` (`main` branch), deployed automatically to GitHub Pages (`https://sytsedewitte-hub.github.io/band-oefenplayer/`).
- **Stack**: Static, zero-build, vanilla ES-module PWA (HTML + CSS + JS + Web Crypto + Web Audio + IndexedDB + Service Worker). No bundler or Node runtime is needed in production.
- **Companion sync repo**: `sytsedewitte-hub/band-oefenplayer-sync` (`main` branch). Stores a single AES-256-GCM encrypted file `state.enc` (`BOP1B64:` ASCII envelope). Public for zero-config bandmate read-only access; Sytse's devices write using a scoped Fine-Grained PAT (`Contents: Read and write` on `band-oefenplayer-sync` only).
- **Language**: Communicate with Sytse in **Dutch**. All UI labels, messages, and aria text are in **Dutch**.
- **Public repo security**: Both `band-oefenplayer` and `band-oefenplayer-sync` are **public** GitHub repositories. Never store or reference passphrases, GitHub tokens, private Drive/Dropbox IDs, or plaintext `.mp3`/`.wav`/`.pdf` files in repo files or commits.

---

## 2. Product & UI Invariants (Do Not Break)

1. **Transpose UI placement**: Transpose controls (`-12..+12` semitones) belong **only** inside `#mixer-panel`. Keep `#stage-panel` (Tekst & Akkoorden toolbar) clean. Track rows show a subtle non-zero transpose badge (e.g. `-2 st`).
2. **Transpose scope**: Remembered **per playlist-item** under `<scopeId>::<trackId>` (e.g., `all::<id>`, `<setlistId>::<id>`, `<customPlaylistId>::<id>`), and synced to cloud including explicit `0`-resets (`{ semitones, updatedAt }`).
3. **Library views**:
   - `"all"` (**Alle nummers**) is one flat, deduplicated list of all tracks, is the default view after unlock, and defaults to `addedAt` descending (newest first).
   - Band setlists from `data/playlist.enc` are fixed read-only band setlists.
   - Custom playlists in `userState.playlists` are full CRUD (`+` on every track row, `+ Nummers` search/checklist modal, remove, manual reorder via `▲`/`▼` and desktop drag-and-drop).
4. **Adding new songs via pipeline**: Default to adding songs **without** `--setlist` so new songs land at the top of *Alle nummers*. Only pass `--setlist` when explicitly requested. Re-processing an existing track preserves its original `addedAt`.
5. **Sorting everywhere**: `addedAt`, `title`, and `artist` sorting (using `Intl.Collator("nl", { sensitivity: "base", numeric: true })`) works across *Alle nummers*, band setlists, custom playlists, and search results, plus `custom` order in setlists and custom playlists. Desktop uses clickable sortable headers; mobile & desktop share action-bar sort controls.
6. **Stage & mobile ergonomics**: Keep iOS `navigator.audioSession.type = "playback"`, Screen Wake Lock, offline PDF rendering via vendored `pdf.js`, and global keyboard shortcuts (`Space` play/pause, `ArrowLeft`/`ArrowRight` ±5s, `M` vocal toggle, `Escape` close modal / clear search).

---

## 3. File & Module Map

| File | Size | Purpose & Key Entry Points |
| :--- | :--- | :--- |
| `index.html` | ~643 L | App markup: `#vault-screen`, `#app-shell` (`data-view`, `data-mobile-tab`), `.top-bar`, `#sidebar-panel`, `#main-panel` (`#list-view` + `#stage-panel`), `#mixer-panel`, `#mixer-console` (bottom player bar), `.mobile-tabs`, 5 modals (`#playlist-modal`, `#add-to-playlist-modal`, `#pick-tracks-modal`, `#sync-modal`, `#confirm-modal`). Module entry `./js/app.js?v=8`. |
| `styles.css` | ~2933 L | Dark Spotify-inspired UI + responsive tablet/mobile layouts. Landmarks: `Vault Unlock Screen` (~110), `App Shell Grid` (~263), `Top Bar` (~294), `Library (left)` (~488), `Covers / tiles` (~660), `Main panel` (~732), `Lyrics / PDF stage` (~1439), `Mixer panel (right)` (~1620), `Spotify-style range sliders` (~1796), `Player bar (bottom)` (~1906), `Podium-modus` (~2126), tablet drawer `@media (max-width: 1279px)` (~2167), mobile `@media (max-width: 899px)` (~2253), `Modals & Cloud Sync` (~2660). |
| `js/app.js` | ~2361 L | Main orchestrator, DOM cache (`els`), `const state` (~214). Landmarks: `Helpers` (~263), `Data & Collections` (~470), `Network & Cloud Sync` (~577; `syncWithCloud` ~645, `scheduleCloudPush` ~723), `UI state & Modals` (~775), `Rendering` (~867), `Track loading` (~1216; `selectTrack` ~1248), `Mixer UI` (~1317), `Views & Modals` (~1385), `Unlock / bootstrap` (~1568; `openUnlockedApp` ~1569, `bootstrap` ~1672), `Event Wiring` (~1724; `applySortPref` ~1803, `adjustTranspose` ~2129, `keydown` ~2327). |
| `js/audio-engine.js` | ~543 L | `DualStemEngine` (`EventTarget`: `statechange`, `timeupdate`, `ended`, `warning`). Stereo 2-ch `mixBus` → optional `SignalsmithStretch` AudioWorklet → `outputGainNode`. Zero-overhead bypass when `semitones === 0 && playbackRate === 1.0`. Pitch-preserving tempo: `_effectiveSemitones() = semitones - 12 * Math.log2(playbackRate)`. Sample-locked start (`ctx.currentTime + 0.02`), A-B loop, clickless fade-in/out, Wake Lock, `audioSession`. |
| `js/crypto.js` | ~94 L | `deriveVaultKey` (`PBKDF2-SHA256`, 250k iterations, `AES-GCM` 256-bit, usages `["encrypt", "decrypt"]`), `canEncryptWithKey`, `encryptBop1`, `decryptBop1`, `encryptJson`, `decryptJson`. Binary `BOP1` format: `4B "BOP1"` + `12B IV` + `ciphertext + 16B GCM tag` (`AAD = "BOP1"`). |
| `js/offline-store.js` | ~188 L | IndexedDB `BandOefenplayerDB` (v1) with stores `auth` (`vaultKey`, `syncToken`) and `blobs` (encrypted tracks/PDFs/covers by path + `sync:state.enc`). Exports `assetUrl`, auth/token CRUD, `getBlob`/`putBlob`, `fetchEncryptedAsset`, `downloadTrackOffline`. |
| `js/user-state.js` | ~472 L | User state (`version: 1`, `updatedAt`, `playlists[]`, `deletedPlaylists{}`, `transposes{}`), playlist CRUD, per-item transpose helpers, deterministic timestamped `mergeUserState` (LWW + tombstones + `0`-reset preservation), Dutch collation sorting (`sortTrackIds`, `getSortForView`, `formatAddedDate`). |
| `js/sync-store.js` | ~276 L | GitHub Contents API encrypted sync (`band-oefenplayer-sync/state.enc` on `main`). Writes `BOP1B64:<base64>\n`. Read chain: `/contents/state.enc` → `pullBlobBySha` (`/git/blobs/{sha}`) → `pullViaRaw` (`raw.githubusercontent.com`, preserving `knownSha`, works with/without token and on rate limits) → IndexedDB cache (`sync:state.enc`). Retries `409`/`422` conflicts with pull-merge-put. |
| `js/pdf-viewer.js` | ~104 L | `PdfStageViewer` backed by vendored `pdf.min.mjs` + `pdf.worker.min.mjs` (fit-to-width, manual zoom, night mode). |
| `sw.js` | ~101 L | Service Worker (`CACHE_NAME = "band-oefenplayer-shell-v8"`). Precaches `SHELL_ASSETS` with `cache: "reload"`, `skipWaiting()` + `clients.claim()`. Uses `fetchFresh(req)` (`cache: "no-cache"`) for network-first shell/vault/playlist requests and `caches.match(req, { ignoreSearch: true })` offline fallback. Ignores `/preview/`. |
| `vendor/` | — | `pdf.min.mjs`, `pdf.worker.min.mjs`, `SignalsmithStretch.mjs` (v1.3.2 MIT + 4 upstream Issue #36 web-wrapper fixes — **do not overwrite** with unpatched upstream). |
| `tools/` | — | `band_pipeline.py` (`add`, `batch`, `list`, `remove`, `reorder`, `setlist-upsert`, `setlist-remove`, `setlist-reorder`, `backfill-covers`, `init-demo`, `safety-check`), `crypto_bop1.py` (Python `BOP1` matching `js/crypto.js`), `match_dropbox_pdf.py`. |
| `data/` | — | Public encrypted vault & media: `vault.json` (KDF salt/iterations), `playlist.enc`, `tracks/*.enc`, `pdfs/*.enc`, `covers/*.enc`. |
| `preview/index.html` | ~20 L | Redirect shim from legacy `/preview/` URL to root. |

---

## 4. Client Storage & Automatic Sync Triggers

- **`localStorage`**: `bop_user_state_v1`, `bop_sort_prefs_v1`, `bop_sync_pending_v1`, `bop_view`, `bop_mixer_open`.
- **`sessionStorage`**: `bop_sw_reloaded_at` (15s loop guard around Service Worker `controllerchange` reload).
- **`IndexedDB` (`BandOefenplayerDB`)**:
  - `auth`: `vaultKey`, `syncToken`.
  - `blobs`: encrypted assets keyed by path (`data/...`) + cached remote sync payload (`sync:state.enc`).
- **When `syncWithCloud()` runs**:
  1. Immediately on app unlock (`openUnlockedApp`).
  2. 1.2s debounced after any playlist or transpose edit (`scheduleCloudPush`).
  3. On browser `online` event if pending changes exist or `syncToken` is present.
  4. Immediately after saving/pairing a token (`#sync-token=...`), or manually via *Nu synchroniseren*.
  5. *(There is no background polling while idle.)*

---

## 5. Caching, Service Worker & Deploy Checklist

Whenever you modify `index.html`, `styles.css`, `sw.js`, or any file in `js/` or `vendor/`:

1. Bump `CACHE_NAME` in `sw.js` (e.g. `band-oefenplayer-shell-v8` → `band-oefenplayer-shell-v9`).
2. Bump cache-buster query strings in `index.html` (`./js/app.js?v=9`) and `js/app.js` (e.g. `./sync-store.js?v=9`, or any updated module import). *(Note: `sw.js` offline fallback uses `{ ignoreSearch: true }` so versioned module URLs still hit precached `SHELL_ASSETS` offline.)*
3. Run syntax checks (`node --check`) on all edited JS/SW files.
4. Run `python3 tools/band_pipeline.py safety-check --repo .` (must pass before every commit/push).
5. Push to `origin main` and verify GitHub Pages finished building:
   ```bash
   gh api repos/sytsedewitte-hub/band-oefenplayer/pages/builds/latest --jq '{status, commit, updated_at}'
   ```

---

## 6. Known Pitfalls (Learned the Hard Way)

- **GitHub Contents API corrupts raw binary files**: GitHub runs `charlock_holmes` on `/contents/` and can misinterpret raw binary `BOP1` bytes as UTF-16BE, returning corrupted UTF-8. Always write sync files wrapped in 7-bit ASCII `BOP1B64:<base64>\n`.
- **GitHub Pages `Cache-Control: max-age=600`**: Plain `fetch(req)` in `sw.js` can serve stale JS/CSS for up to 10 minutes after a deploy. Always go through `fetchFresh(req)` (`cache: "no-cache"`).
- **`mode: "navigate"` + `cache: "no-cache"` `TypeError`**: Calling `fetch(req, { cache: "no-cache" })` on a navigation `Request` throws `TypeError` in browsers. Always branch on `req.mode === "navigate"` and pass `req.url` instead.
- **Cross-origin GitHub `fetch()` headers**: Never pass `cache: "no-store"` in cross-origin `fetch()` calls to `api.github.com` or `raw.githubusercontent.com` — browsers may attach `Cache-Control`/`Pragma` headers rejected by CORS preflight. Append `?t=${Date.now()}` instead.
- **WebCrypto `OperationError` has an empty `.message`**: Map `err?.name === "OperationError"` explicitly to a user-friendly Dutch error message.
- **Legacy `decrypt`-only IndexedDB `vaultKey`**: Devices unlocked before cloud-sync cached keys without `"encrypt"` usage. Always check `canEncryptWithKey(cryptoKey)` before encrypting sync writes.

---

## 7. Verification Commands

```bash
# 1. JS & Service Worker syntax check
node --check js/app.js js/audio-engine.js js/crypto.js js/offline-store.js js/pdf-viewer.js js/sync-store.js js/user-state.js sw.js

# 2. Python pipeline syntax & repository safety check
python3 -m py_compile tools/band_pipeline.py tools/crypto_bop1.py tools/match_dropbox_pdf.py
python3 tools/band_pipeline.py safety-check --repo .
```

- **Browser smoke testing**: Serve locally with `python3 -m http.server` and run headless Chromium via Python `playwright.sync_api`. Intercept Google Fonts and mock `api.github.com` / `raw.githubusercontent.com` in VM tests (direct calls from VM Chromium to external hosts may be blocked by Chromium Private Network Access against the VM egress proxy).
