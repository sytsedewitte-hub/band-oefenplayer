#!/usr/bin/env python3
"""
End-to-end Band Oefenplayer pipeline:
  1. Resolve audio source (local MP3/WAV/FLAC/M4A, Spotify link, YouTube link, or Artist - Title)
  2. Separate Vocals & Instrumental via audio-separator (ONNX MDX-Net)
  3. Encode 320 kbps archive MP3s -> upload/update in Google Drive (3 - Muziek / Backing Tracks)
  4. Encode sample-locked 160 kbps 44.1 kHz stereo stems + optional Dropbox PDFs -> BOP1 AES-256-GCM
  5. Update encrypted data/playlist.enc & data/vault.json (auto-clearing demo track on first real track)
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import html
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import wave
from pathlib import Path
from typing import Any

# Allow importing sibling crypto_bop1 when invoked from anywhere
SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from crypto_bop1 import (  # noqa: E402
    DEFAULT_ITERATIONS,
    decrypt_bytes,
    derive_key,
    encrypt_bytes,
    load_encryption_key_from_config,
    write_vault_json,
)

DEFAULT_MODEL = "UVR-MDX-NET-Inst_HQ_3.onnx"
KARAOKE_MODEL = "UVR_MDXNET_KARA_2.onnx"
AUDIO_EXTS = {".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".wma"}
FORBIDDEN_GIT_EXTS = {".mp3", ".wav", ".flac", ".m4a", ".aac", ".ogg", ".opus", ".pdf", ".key", ".pem"}


def slugify(text: str) -> str:
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-") or "track"


def sanitize_filename(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "-", name).strip()


def run_cmd(cmd: list[str], cwd: Path | None = None, capture: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        check=True,
        text=True,
        capture_output=capture,
    )


def probe_duration_sec(audio_path: Path) -> float:
    try:
        res = run_cmd([
            "ffprobe",
            "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(audio_path),
        ])
        return round(float(res.stdout.strip()), 2)
    except Exception:
        return 0.0


def fetch_spotify_metadata(url: str) -> tuple[str, str, str | None]:
    """Extract (artist, title, thumbnail_url) from a Spotify track page without API keys."""
    artist = ""
    title = ""
    thumb = None

    m_id = re.search(r"open\.spotify\.com/(?:intl-[a-z-]+/)?track/([A-Za-z0-9]+)", url)
    if m_id:
        track_id = m_id.group(1)
        try:
            embed_url = f"https://open.spotify.com/embed/track/{track_id}"
            req_e = urllib.request.Request(
                embed_url,
                headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"},
            )
            with urllib.request.urlopen(req_e, timeout=15) as r_e:
                e_html = r_e.read().decode("utf-8", errors="replace")
            m_nd = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', e_html, re.S)
            if m_nd:
                nd = json.loads(m_nd.group(1))
                entity = nd.get("props", {}).get("pageProps", {}).get("state", {}).get("data", {}).get("entity", {})
                title = (entity.get("name") or entity.get("title") or "").strip()
                artists_list = entity.get("artists") or []
                if artists_list:
                    artist = ", ".join(a.get("name", "").strip() for a in artists_list if a.get("name"))
                elif entity.get("subtitle"):
                    artist = entity["subtitle"].strip()
        except Exception:
            pass

    if not artist or not title:
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36",
                    "Accept-Language": "en-US,en;q=0.9",
                },
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                page_html = resp.read().decode("utf-8", errors="replace")

            og_title = re.search(r'<meta[^>]+property="og:title"[^>]+content="([^"]+)"', page_html)
            og_desc = re.search(r'<meta[^>]+property="og:description"[^>]+content="([^"]+)"', page_html)
            html_title = re.search(r"<title>([^<]+)</title>", page_html)

            if og_title and not title:
                title = html.unescape(og_title.group(1)).strip()
            if og_desc and not artist:
                desc_text = html.unescape(og_desc.group(1))
                parts = [p.strip() for p in desc_text.split("·") if p.strip()]
                if parts:
                    artist = parts[0]
            if (not artist or not title) and html_title:
                t_txt = html.unescape(html_title.group(1))
                m = re.match(r"^(.*?)\s*-\s*song(?:\s+and\s+lyrics)?\s+by\s+(.*?)\s*\|\s*Spotify", t_txt, re.I)
                if m:
                    title = title or m.group(1).strip()
                    artist = artist or m.group(2).strip()
        except Exception:
            pass

    try:
        oembed_url = "https://open.spotify.com/oembed?url=" + urllib.parse.quote(url, safe="")
        with urllib.request.urlopen(oembed_url, timeout=15) as r2:
            oe = json.loads(r2.read().decode("utf-8"))
            title = title or oe.get("title", "").strip()
            thumb = oe.get("thumbnail_url")
    except Exception:
        pass

    if not title:
        raise RuntimeError(f"Kon geen track-titel uit Spotify-link halen: {url}")
    return artist, title, thumb


def parse_artist_title_from_text(text: str) -> tuple[str, str]:
    clean = Path(text).stem if Path(text).suffix.lower() in AUDIO_EXTS else text
    clean = re.sub(r"\s*\((official|lyrics?|chords?|audio|video|hd|hq|4k).*?\)", "", clean, flags=re.I).strip()
    if " - " in clean:
        a, t = clean.split(" - ", 1)
        return a.strip(), t.strip()
    return "", clean.strip()


def _normalize_search_text(text: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii")
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    return s


def _download_image_bytes(url: str) -> bytes | None:
    if not url:
        return None
    try:
        req = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"},
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = resp.read()
        if len(data) >= 800 and (
            data.startswith(b"\xff\xd8")
            or data.startswith(b"\x89PNG")
            or (data[:4] == b"RIFF" and data[8:12] == b"WEBP")
        ):
            return data
    except Exception:
        pass
    return None


def fetch_album_cover(artist: str, title: str, spotify_thumb_url: str | None = None) -> bytes | None:
    """Automatically find and download square album artwork for a song (Spotify -> iTunes -> Deezer)."""
    if spotify_thumb_url:
        raw = _download_image_bytes(spotify_thumb_url)
        if raw:
            return raw

    clean_artist = _normalize_search_text(artist)
    clean_title = _normalize_search_text(re.sub(r"\s*\([^)]*\)", "", title or ""))
    raw_title_norm = _normalize_search_text(title)
    if not clean_title:
        return None

    bad_markers = ("karaoke", "tribute", "made famous", "ringtone", "cover version", "backing track")
    live_markers = ("live", "paradiso", "unplugged", "acoustic")
    query = f"{artist} {title}".strip() if artist and artist != "Onbekende artiest" else title

    # 1. iTunes Search API (300x300 JPEG)
    try:
        it_url = "https://itunes.apple.com/search?term=" + urllib.parse.quote(query) + "&entity=song&limit=10"
        req = urllib.request.Request(it_url, headers={"User-Agent": "BandOefenplayer/1.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            results = json.loads(resp.read().decode("utf-8", errors="replace")).get("results", [])

        best_score = -999
        best_art = None
        artist_words = [w for w in clean_artist.split() if len(w) >= 2]
        title_words = [w for w in clean_title.split() if len(w) >= 2]

        for item in results:
            art_url = (item.get("artworkUrl100") or "").replace("100x100bb", "300x300bb")
            if not art_url:
                continue
            r_artist = _normalize_search_text(item.get("artistName") or "")
            r_title = _normalize_search_text(item.get("trackName") or "")
            r_album = _normalize_search_text(item.get("collectionName") or "")

            score = 0
            if clean_artist and clean_artist == r_artist:
                score += 20
            elif artist_words and all(w in r_artist for w in artist_words):
                score += 14
            elif artist_words and any(w in r_artist for w in artist_words):
                score += 6
            elif clean_artist:
                score -= 12

            if clean_title == r_title:
                score += 20
            elif title_words and all(w in r_title for w in title_words):
                score += 14
            elif title_words and any(w in r_title for w in title_words):
                score += 5
            else:
                score -= 10

            combined = f"{r_artist} {r_title} {r_album}"
            for bm in bad_markers:
                if bm in combined:
                    score -= 25
            for lm in live_markers:
                if lm in combined and lm not in raw_title_norm:
                    score -= 8

            if score > best_score:
                best_score = score
                best_art = art_url

        if best_art and best_score >= 8:
            raw = _download_image_bytes(best_art)
            if raw:
                return raw
    except Exception:
        pass

    # 2. Deezer public search fallback
    try:
        dz_url = "https://api.deezer.com/search?q=" + urllib.parse.quote(query) + "&limit=6"
        req = urllib.request.Request(dz_url, headers={"User-Agent": "BandOefenplayer/1.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace")).get("data", [])
        for item in data:
            r_artist = _normalize_search_text((item.get("artist") or {}).get("name") or "")
            r_title = _normalize_search_text(item.get("title") or "")
            if (not clean_artist or clean_artist.split()[0] in r_artist) and clean_title.split()[0] in r_title:
                alb = item.get("album") or {}
                raw = _download_image_bytes(alb.get("cover_medium") or alb.get("cover_big") or alb.get("cover"))
                if raw:
                    return raw
    except Exception:
        pass

    return None


def resolve_audio_input(
    source: str,
    work_dir: Path,
    artist_override: str | None = None,
    title_override: str | None = None,
) -> dict[str, Any]:
    """Resolve local file, Spotify URL, YouTube URL, or title query into a 44.1 kHz stereo WAV."""
    work_dir.mkdir(parents=True, exist_ok=True)
    src_path = Path(source)
    artist = (artist_override or "").strip()
    title = (title_override or "").strip()
    source_type = "query"
    spotify_thumb: str | None = None

    raw_audio: Path | None = None

    if src_path.exists() and src_path.is_file():
        source_type = "local_file"
        raw_audio = src_path
        pa, pt = parse_artist_title_from_text(src_path.name)
        artist = artist or pa
        title = title or pt
    elif "open.spotify.com/" in source or source.startswith("spotify:"):
        source_type = "spotify"
        sp_artist, sp_title, sp_thumb = fetch_spotify_metadata(source)
        artist = artist or sp_artist
        title = title or sp_title
        spotify_thumb = sp_thumb
        query = f"{artist} - {title}".strip(" -")
        out_tmpl = str(work_dir / "downloaded.%(ext)s")
        run_cmd([
            "yt-dlp",
            "--no-playlist",
            "-f", "bestaudio/best",
            "-x", "--audio-format", "wav",
            "-o", out_tmpl,
            f"ytsearch1:{query} official audio",
        ], capture=False)
        raw_audio = work_dir / "downloaded.wav"
    elif re.match(r"^https?://", source, re.I):
        source_type = "youtube" if ("youtube.com" in source or "youtu.be" in source) else "url"
        if not artist or not title:
            try:
                info = json.loads(
                    run_cmd(["yt-dlp", "--dump-single-json", "--no-playlist", source]).stdout
                )
                yt_title = info.get("title") or ""
                pa, pt = parse_artist_title_from_text(yt_title)
                if not pa and info.get("artist"):
                    pa = info["artist"]
                if info.get("track"):
                    pt = info["track"]
                artist = artist or pa
                title = title or pt
            except Exception:
                pass
        out_tmpl = str(work_dir / "downloaded.%(ext)s")
        run_cmd([
            "yt-dlp",
            "--no-playlist",
            "-f", "bestaudio/best",
            "-x", "--audio-format", "wav",
            "-o", out_tmpl,
            source,
        ], capture=False)
        raw_audio = work_dir / "downloaded.wav"
    else:
        source_type = "query"
        pa, pt = parse_artist_title_from_text(source)
        artist = artist or pa
        title = title or pt
        query = f"{artist} - {title}".strip(" -") if artist else title
        out_tmpl = str(work_dir / "downloaded.%(ext)s")
        run_cmd([
            "yt-dlp",
            "--no-playlist",
            "-f", "bestaudio/best",
            "-x", "--audio-format", "wav",
            "-o", out_tmpl,
            f"ytsearch1:{query} official audio",
        ], capture=False)
        raw_audio = work_dir / "downloaded.wav"

    if not raw_audio or not raw_audio.exists():
        # Fallback glob in work_dir
        wavs = list(work_dir.glob("downloaded.*"))
        if wavs:
            raw_audio = wavs[0]
        else:
            raise FileNotFoundError(f"Bronaudio niet gevonden na download: {source}")

    # Normalize input into canonical 44.1 kHz 16-bit stereo PCM WAV for deterministic separation
    canonical_wav = work_dir / "input_44k.wav"
    run_cmd([
        "ffmpeg", "-y",
        "-i", str(raw_audio),
        "-ar", "44100",
        "-ac", "2",
        "-sample_fmt", "s16",
        str(canonical_wav),
    ])

    # Peak-normalize to 0.99 so quiet tracks do not trigger audio-separator's `* peak` under-subtraction bug
    import numpy as np
    import soundfile as sf

    pcm, sr = sf.read(str(canonical_wav))
    peak = float(np.max(np.abs(pcm))) if pcm.size else 0.0
    if peak > 1e-6:
        sf.write(str(canonical_wav), pcm * (0.99 / peak), sr, subtype="PCM_16")

    return {
        "wav_path": canonical_wav,
        "artist": artist or "Onbekende artiest",
        "title": title or "Onbekend nummer",
        "source_type": source_type,
        "spotify_thumb": spotify_thumb,
    }


def create_mdx_separator(
    output_dir: Path,
    model_filename: str = DEFAULT_MODEL,
    model_dir: str = "/tmp/audio-separator-models",
    mdx_overlap: float = 0.15,
):
    from audio_separator.separator import Separator

    output_dir.mkdir(parents=True, exist_ok=True)
    Path(model_dir).mkdir(parents=True, exist_ok=True)
    separator = Separator(
        output_dir=str(output_dir),
        output_format="WAV",
        model_file_dir=model_dir,
        normalization_threshold=0.99,
        mdx_params={
            "hop_length": 1024,
            "segment_size": 256,
            "overlap": float(mdx_overlap),
            "batch_size": 1,
            "enable_denoise": False,
        },
    )
    separator.load_model(model_filename=model_filename)
    return separator


def separate_stems(
    input_wav: Path,
    work_dir: Path,
    model_filename: str = DEFAULT_MODEL,
    model_dir: str = "/tmp/audio-separator-models",
    mdx_overlap: float = 0.15,
    separator: Any | None = None,
) -> tuple[Path, Path]:
    """Run audio-separator MDX-Net on input_wav and return (instrumental_wav, vocals_wav)."""
    sep_dir = work_dir / "stems"
    sep_dir.mkdir(parents=True, exist_ok=True)

    if separator is None:
        separator = create_mdx_separator(
            output_dir=sep_dir,
            model_filename=model_filename,
            model_dir=model_dir,
            mdx_overlap=mdx_overlap,
        )
    else:
        separator.output_dir = str(sep_dir)
        if getattr(separator, "model_instance", None) is not None:
            separator.model_instance.output_dir = str(sep_dir)

    output_files = separator.separate(str(input_wav))

    resolved = [Path(p) if Path(p).is_absolute() else sep_dir / p for p in output_files]
    inst_wav = None
    voc_wav = None
    for p in resolved:
        low = p.name.lower()
        if "(instrumental)" in low or "instrumental" in low or "no_vocals" in low:
            inst_wav = p
        elif "(vocals)" in low or "vocals" in low:
            voc_wav = p

    if not inst_wav or not voc_wav:
        raise RuntimeError(f"Onverwachte stem-bestanden van audio-separator: {[str(x) for x in resolved]}")

    return inst_wav, voc_wav


def encode_mp3(
    wav_path: Path,
    mp3_path: Path,
    bitrate: str,
    title_tag: str | None = None,
    artist_tag: str | None = None,
    strip_metadata: bool = False,
) -> Path:
    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y",
        "-i", str(wav_path),
        "-ar", "44100",
        "-ac", "2",
        "-c:a", "libmp3lame",
        "-b:a", bitrate,
    ]
    if strip_metadata:
        cmd.extend(["-map_metadata", "-1"])
    else:
        if title_tag:
            cmd.extend(["-metadata", f"title={title_tag}"])
        if artist_tag:
            cmd.extend(["-metadata", f"artist={artist_tag}"])
    cmd.append(str(mp3_path))
    run_cmd(cmd)
    return mp3_path


def gdrive_upsert_file(local_path: Path, parent_folder_id: str, mime_type: str = "audio/mpeg") -> str:
    """Upload file to Google Drive folder, or update existing file with same exact name in that folder."""
    search_cmd = [
        "gdrive", "readonly", "search",
        "--parent-id", parent_folder_id,
        "--name-exact", local_path.name,
        "--json",
    ]
    res = run_cmd(search_cmd)
    existing_id = None
    raw_out = res.stdout.strip()
    if raw_out:
        try:
            data = json.loads(raw_out)
            if isinstance(data, list) and data:
                existing_id = data[0].get("id")
            elif isinstance(data, dict) and data.get("files"):
                existing_id = data["files"][0].get("id")
        except json.JSONDecodeError:
            pass

    if existing_id:
        up = run_cmd([
            "gdrive", "mutate", "update",
            existing_id, str(local_path),
            "--mime-type", mime_type,
            "--json",
        ])
    else:
        up = run_cmd([
            "gdrive", "mutate", "upload",
            str(local_path),
            "--parent", parent_folder_id,
            "--mime-type", mime_type,
            "--json",
        ])

    info = json.loads(up.stdout)
    return info["id"]


def load_playlist(repo_dir: Path, key: bytes) -> dict[str, Any]:
    pl_enc = repo_dir / "data" / "playlist.enc"
    if not pl_enc.exists():
        return {"version": 1, "updatedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "tracks": [], "setlists": []}
    raw = decrypt_bytes(pl_enc.read_bytes(), key)
    data = json.loads(raw.decode("utf-8"))
    data.setdefault("tracks", [])
    data.setdefault("setlists", [])
    return data


def save_playlist(repo_dir: Path, key: bytes, playlist: dict[str, Any]) -> Path:
    playlist["version"] = 1
    playlist["updatedAt"] = dt.datetime.now(dt.timezone.utc).isoformat()
    playlist.setdefault("tracks", [])
    playlist.setdefault("setlists", [])
    pl_enc = repo_dir / "data" / "playlist.enc"
    pl_enc.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(playlist, indent=2, ensure_ascii=False).encode("utf-8")
    pl_enc.write_bytes(encrypt_bytes(payload, key))
    return pl_enc


def assign_track_to_setlist(
    playlist: dict[str, Any],
    track_id: str,
    setlist_name: str,
    setlist_desc: str | None = None,
    setlist_date: str | None = None,
) -> dict[str, Any]:
    setlists = playlist.setdefault("setlists", [])
    target_slug = slugify(setlist_name)
    sl = next(
        (
            s
            for s in setlists
            if s.get("id") == target_slug or (s.get("name") or "").strip().lower() == setlist_name.strip().lower()
        ),
        None,
    )
    if sl is None:
        sl = {
            "id": target_slug,
            "name": setlist_name.strip(),
            "description": (setlist_desc or "").strip(),
            "date": (setlist_date or "").strip(),
            "trackIds": [],
        }
        setlists.append(sl)
    else:
        if setlist_desc is not None:
            sl["description"] = setlist_desc.strip()
        if setlist_date is not None:
            sl["date"] = setlist_date.strip()
    track_ids = sl.setdefault("trackIds", [])
    if track_id not in track_ids:
        track_ids.append(track_id)
    return sl


def create_minimal_pdf(out_path: Path, title_line: str, body_lines: list[str]) -> Path:
    """Generate a clean, valid single-page PDF using only Python stdlib."""
    def esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    ops = [
        "BT",
        "/F2 22 Tf",
        "56 760 Td",
        f"({esc(title_line)}) Tj",
        "/F1 12 Tf",
        "0 -32 Td",
    ]
    for line in body_lines:
        ops.append(f"({esc(line)}) Tj")
        ops.append("0 -20 Td")
    ops.append("ET")
    stream_bytes = "\n".join(ops).encode("latin-1", errors="replace")

    objs: list[bytes] = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            b"/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
        (
            f"6 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        ),
    ]

    buf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objs:
        offsets.append(len(buf))
        buf.extend(obj)
    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    out_path.write_bytes(bytes(buf))
    return out_path


def synth_demo_wavs(inst_wav: Path, voc_wav: Path, duration_sec: float = 10.0) -> None:
    """Synthesize a clean 10s chord progression (inst) + distinct lead melody (voc) for calibration."""
    sr = 44100
    n_samples = int(sr * duration_sec)
    # 4 bars @ 2.5s each: Cmaj7 -> Am7 -> Fmaj7 -> G7
    chords = [
        [261.63, 329.63, 392.00, 493.88],
        [220.00, 261.63, 329.63, 392.00],
        [174.61, 220.00, 261.63, 329.63],
        [196.00, 246.94, 293.66, 349.23],
    ]
    # Melody notes (0.625s per note = 16 notes over 10s)
    melody = [
        523.25, 659.25, 587.33, 523.25,
        440.00, 523.25, 659.25, 587.33,
        523.25, 440.00, 392.00, 440.00,
        493.88, 587.33, 659.25, 523.25,
    ]

    with wave.open(str(inst_wav), "wb") as wi, wave.open(str(voc_wav), "wb") as wv:
        for w in (wi, wv):
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(sr)

        chunk_size = 4096
        for start in range(0, n_samples, chunk_size):
            end = min(start + chunk_size, n_samples)
            inst_frames = bytearray()
            voc_frames = bytearray()
            for i in range(start, end):
                t = i / sr
                chord_idx = min(int(t / 2.5), 3)
                local_t = t - chord_idx * 2.5
                env = min(1.0, local_t / 0.04) * math.exp(-0.55 * local_t)
                # Warm electric-piano chord + soft pulse
                s_inst = 0.0
                for freq in chords[chord_idx]:
                    s_inst += 0.22 * math.sin(2.0 * math.pi * freq * t)
                    s_inst += 0.06 * math.sin(2.0 * math.pi * (freq * 2.0) * t)
                s_inst *= env
                # Subtle click/pulse on beats (0.625s)
                beat_t = t % 0.625
                if beat_t < 0.025:
                    s_inst += 0.14 * math.sin(2.0 * math.pi * 110.0 * beat_t) * math.exp(-120.0 * beat_t)

                # Lead melody (acts as Zang-hulplijn test signal)
                note_idx = min(int(t / 0.625), len(melody) - 1)
                nt = t - note_idx * 0.625
                n_env = min(1.0, nt / 0.025) * min(1.0, max(0.0, (0.625 - nt) / 0.06))
                vib = 1.0 + 0.004 * math.sin(2.0 * math.pi * 5.5 * t)
                mf = melody[note_idx] * vib
                s_voc = (0.34 * math.sin(2.0 * math.pi * mf * t) + 0.12 * math.sin(2.0 * math.pi * mf * 2.0 * t)) * n_env

                l_i = max(-32767, min(32767, int(s_inst * 24000)))
                r_i = max(-32767, min(32767, int(s_inst * 23500)))
                l_v = max(-32767, min(32767, int(s_voc * 24000)))
                r_v = max(-32767, min(32767, int(s_voc * 24000)))
                inst_frames.extend(struct.pack("<hh", l_i, r_i))
                voc_frames.extend(struct.pack("<hh", l_v, r_v))

            wi.writeframes(bytes(inst_frames))
            wv.writeframes(bytes(voc_frames))


def safety_check_git(repo_dir: Path) -> None:
    """Abort if any unencrypted audio, PDF, or secret config is untracked/staged in git."""
    res = run_cmd(["git", "status", "--porcelain"], cwd=repo_dir)
    for line in res.stdout.splitlines():
        if not line.strip():
            continue
        path_str = line[3:].strip().split(" -> ")[-1]
        p = Path(path_str)
        low = p.name.lower()
        if p.suffix.lower() in FORBIDDEN_GIT_EXTS or "config" in low and p.suffix.lower() == ".json":
            raise RuntimeError(
                f"VEILIGHEIDSBLOKKADE: Onversleuteld of geheim bestand gedetecteerd in git status: {path_str}"
            )


def cmd_init_demo(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, cfg = load_encryption_key_from_config(args.config)
    enc_cfg = cfg["encryption"]
    write_vault_json(
        repo_dir / "data" / "vault.json",
        enc_cfg["salt_hex"],
        int(enc_cfg.get("iterations", DEFAULT_ITERATIONS)),
    )

    with tempfile.TemporaryDirectory(prefix="bop_demo_") as tmp:
        td = Path(tmp)
        inst_wav = td / "demo_inst.wav"
        voc_wav = td / "demo_voc.wav"
        inst_mp3 = td / "demo_inst.mp3"
        voc_mp3 = td / "demo_voc.mp3"
        pdf_path = td / "demo_lyrics.pdf"

        synth_demo_wavs(inst_wav, voc_wav, duration_sec=10.0)
        encode_mp3(inst_wav, inst_mp3, "160k", strip_metadata=True)
        encode_mp3(voc_wav, voc_mp3, "160k", strip_metadata=True)
        create_minimal_pdf(
            pdf_path,
            "Band Oefenplayer - Systeem & Audio-Sync Test",
            [
                "Welkom in jouw versleutelde Band Oefenplayer PWA!",
                "",
                "Deze kalibratietrack bewijst dat alles direct werkt:",
                "  1. AES-256-GCM decryptie in jouw browser (telefoon, iPad & PC).",
                "  2. Sample-locked dual-stem mixer: schuif de 'Zang-hulplijn' tussen",
                "     0% (alleen akkoorden) en 100% (melodielijn duidelijk hoorbaar).",
                "  3. PDF.js multi-pagina weergave + Podium-modus + Offline opslag.",
                "",
                "Akkoordschema (10 sec loop):",
                "  | Cmaj7        | Am7          | Fmaj7        | G7           |",
                "  0:00           0:02.5         0:05.0         0:07.5",
                "",
                "Zodra je jouw eerste echte nummer via de chat toevoegt,",
                "wordt deze kalibratietrack automatisch vervangen.",
            ],
        )

        track_id = "demo-systeem-test"
        inst_bytes = inst_mp3.read_bytes()
        voc_bytes = voc_mp3.read_bytes()
        pdf_bytes = pdf_path.read_bytes()

        inst_out = repo_dir / "data" / "tracks" / f"{track_id}_inst.enc"
        voc_out = repo_dir / "data" / "tracks" / f"{track_id}_voc.enc"
        pdf_out = repo_dir / "data" / "pdfs" / f"{track_id}_lyrics.enc"
        inst_out.parent.mkdir(parents=True, exist_ok=True)
        pdf_out.parent.mkdir(parents=True, exist_ok=True)

        inst_out.write_bytes(encrypt_bytes(inst_bytes, key))
        voc_out.write_bytes(encrypt_bytes(voc_bytes, key))
        pdf_out.write_bytes(encrypt_bytes(pdf_bytes, key))

        content_hash = hashlib.sha256(inst_bytes + voc_bytes + pdf_bytes).hexdigest()[:16]
        playlist = load_playlist(repo_dir, key)
        if not playlist.get("tracks"):
            playlist["tracks"] = [
                {
                    "id": track_id,
                    "artist": "Systeemtest",
                    "title": "Kalibratie & Zang-hulplijn Demo",
                    "isDemo": True,
                    "durationSec": 10.0,
                    "addedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
                    "instPath": f"data/tracks/{track_id}_inst.enc",
                    "vocPath": f"data/tracks/{track_id}_voc.enc",
                    "instSize": inst_out.stat().st_size,
                    "vocSize": voc_out.stat().st_size,
                    "lyricsPath": f"data/pdfs/{track_id}_lyrics.enc",
                    "lyricsName": "Systeemtest - Kalibratie (lyrics).pdf",
                    "chordsPath": None,
                    "chordsName": None,
                    "leadsheetPath": None,
                    "leadsheetName": None,
                    "driveBackingId": None,
                    "driveVocalsId": None,
                    "modelUsed": "synth-calibration",
                    "sourceType": "calibration",
                    "contentHash": content_hash,
                }
            ]
            save_playlist(repo_dir, key, playlist)

    print(f"Initialized demo track & vault metadata in {repo_dir / 'data'}")


def process_single_track(
    repo_dir: Path,
    key: bytes,
    cfg: dict[str, Any],
    source: str,
    artist_override: str | None = None,
    title_override: str | None = None,
    lyrics_pdf: str | None = None,
    chords_pdf: str | None = None,
    leadsheet_pdf: str | None = None,
    model_filename: str = DEFAULT_MODEL,
    mdx_overlap: float = 0.15,
    skip_drive: bool = False,
    separator: Any | None = None,
    setlist_name: str | None = None,
    setlist_desc: str | None = None,
    setlist_date: str | None = None,
) -> dict[str, Any]:
    drive_folder_id = cfg["gdrive_backing_tracks_folder_id"]

    with tempfile.TemporaryDirectory(prefix="bop_add_") as tmp:
        work_dir = Path(tmp)
        resolved = resolve_audio_input(
            source,
            work_dir,
            artist_override=artist_override,
            title_override=title_override,
        )
        artist = resolved["artist"]
        title = resolved["title"]
        wav_path = resolved["wav_path"]
        duration_sec = probe_duration_sec(wav_path)

        inst_wav, voc_wav = separate_stems(
            wav_path,
            work_dir,
            model_filename=model_filename,
            mdx_overlap=mdx_overlap,
            separator=separator,
        )

        base_display = sanitize_filename(f"{artist} - {title}" if artist != "Onbekende artiest" else title)
        track_id = slugify(base_display)

        # 1. Encode 320 kbps Drive Archive MP3s
        drive_dir = work_dir / "drive"
        backing_mp3 = encode_mp3(
            inst_wav,
            drive_dir / f"{base_display} (Backing Track).mp3",
            "320k",
            title_tag=f"{title} (Backing Track)",
            artist_tag=artist,
        )
        vocals_mp3 = encode_mp3(
            voc_wav,
            drive_dir / f"{base_display} (Vocals).mp3",
            "320k",
            title_tag=f"{title} (Vocals)",
            artist_tag=artist,
        )

        drive_backing_id = None
        drive_vocals_id = None
        if not skip_drive:
            drive_backing_id = gdrive_upsert_file(backing_mp3, drive_folder_id)
            drive_vocals_id = gdrive_upsert_file(vocals_mp3, drive_folder_id)

        # 2. Encode sample-locked 160 kbps 44.1 kHz stereo MP3 stems & encrypt
        web_dir = work_dir / "web"
        inst_web_mp3 = encode_mp3(inst_wav, web_dir / f"{track_id}_inst.mp3", "160k", strip_metadata=True)
        voc_web_mp3 = encode_mp3(voc_wav, web_dir / f"{track_id}_voc.mp3", "160k", strip_metadata=True)

        inst_enc = repo_dir / "data" / "tracks" / f"{track_id}_inst.enc"
        voc_enc = repo_dir / "data" / "tracks" / f"{track_id}_voc.enc"
        inst_enc.parent.mkdir(parents=True, exist_ok=True)
        inst_raw = inst_web_mp3.read_bytes()
        voc_raw = voc_web_mp3.read_bytes()
        inst_enc.write_bytes(encrypt_bytes(inst_raw, key))
        voc_enc.write_bytes(encrypt_bytes(voc_raw, key))

        # 3. Encrypt Dropbox PDFs if provided
        hash_parts = [inst_raw, voc_raw]
        lyrics_rel = None
        lyrics_name = None
        if lyrics_pdf:
            lp = Path(lyrics_pdf)
            l_bytes = lp.read_bytes()
            hash_parts.append(l_bytes)
            l_enc = repo_dir / "data" / "pdfs" / f"{track_id}_lyrics.enc"
            l_enc.parent.mkdir(parents=True, exist_ok=True)
            l_enc.write_bytes(encrypt_bytes(l_bytes, key))
            lyrics_rel = f"data/pdfs/{track_id}_lyrics.enc"
            lyrics_name = lp.name

        chords_rel = None
        chords_name = None
        if chords_pdf:
            cp = Path(chords_pdf)
            c_bytes = cp.read_bytes()
            hash_parts.append(c_bytes)
            c_enc = repo_dir / "data" / "pdfs" / f"{track_id}_chords.enc"
            c_enc.parent.mkdir(parents=True, exist_ok=True)
            c_enc.write_bytes(encrypt_bytes(c_bytes, key))
            chords_rel = f"data/pdfs/{track_id}_chords.enc"
            chords_name = cp.name

        leadsheet_rel = None
        leadsheet_name = None
        if leadsheet_pdf:
            lsp = Path(leadsheet_pdf)
            ls_bytes = lsp.read_bytes()
            hash_parts.append(ls_bytes)
            ls_enc = repo_dir / "data" / "pdfs" / f"{track_id}_leadsheet.enc"
            ls_enc.parent.mkdir(parents=True, exist_ok=True)
            ls_enc.write_bytes(encrypt_bytes(ls_bytes, key))
            leadsheet_rel = f"data/pdfs/{track_id}_leadsheet.enc"
            leadsheet_name = lsp.name

        content_hash = hashlib.sha256(b"".join(hash_parts)).hexdigest()[:16]

        # 4. Fetch & encrypt album cover art automatically
        cover_rel = None
        cover_hash = None
        cover_bytes = fetch_album_cover(artist, title, resolved.get("spotify_thumb"))
        if cover_bytes:
            cov_enc = repo_dir / "data" / "covers" / f"{track_id}.enc"
            cov_enc.parent.mkdir(parents=True, exist_ok=True)
            cov_enc.write_bytes(encrypt_bytes(cover_bytes, key))
            cover_rel = f"data/covers/{track_id}.enc"
            cover_hash = hashlib.sha256(cover_bytes).hexdigest()[:16]

        playlist = load_playlist(repo_dir, key)
        # Auto-remove calibration demo track once a real track is added, and replace existing track in-place
        existing_tracks = [t for t in playlist.get("tracks", []) if not t.get("isDemo")]
        existing_by_id = {t.get("id"): t for t in existing_tracks if t.get("id")}
        added_at = (
            existing_by_id.get(track_id, {}).get("addedAt")
            or dt.datetime.now(dt.timezone.utc).isoformat()
        )

        record = {
            "id": track_id,
            "artist": artist,
            "title": title,
            "isDemo": False,
            "durationSec": duration_sec,
            "addedAt": added_at,
            "instPath": f"data/tracks/{track_id}_inst.enc",
            "vocPath": f"data/tracks/{track_id}_voc.enc",
            "instSize": inst_enc.stat().st_size,
            "vocSize": voc_enc.stat().st_size,
            "lyricsPath": lyrics_rel,
            "lyricsName": lyrics_name,
            "chordsPath": chords_rel,
            "chordsName": chords_name,
            "leadsheetPath": leadsheet_rel,
            "leadsheetName": leadsheet_name,
            "coverPath": cover_rel,
            "coverHash": cover_hash,
            "driveBackingId": drive_backing_id,
            "driveVocalsId": drive_vocals_id,
            "modelUsed": model_filename,
            "sourceType": resolved["source_type"],
            "contentHash": content_hash,
        }
        replaced = False
        tracks = []
        for t in existing_tracks:
            if t.get("id") == track_id:
                tracks.append(record)
                replaced = True
            else:
                tracks.append(t)
        if not replaced:
            tracks.append(record)
        playlist["tracks"] = tracks
        if setlist_name:
            assign_track_to_setlist(playlist, track_id, setlist_name, setlist_desc, setlist_date)
        save_playlist(repo_dir, key, playlist)
        return record


def cmd_add(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, cfg = load_encryption_key_from_config(args.config)
    enc_cfg = cfg["encryption"]
    write_vault_json(
        repo_dir / "data" / "vault.json",
        enc_cfg["salt_hex"],
        int(enc_cfg.get("iterations", DEFAULT_ITERATIONS)),
    )

    model_filename = args.model or (KARAOKE_MODEL if args.karaoke else cfg.get("mdx_model", DEFAULT_MODEL))
    record = process_single_track(
        repo_dir=repo_dir,
        key=key,
        cfg=cfg,
        source=args.source,
        artist_override=args.artist,
        title_override=args.title,
        lyrics_pdf=args.lyrics_pdf,
        chords_pdf=args.chords_pdf,
        leadsheet_pdf=args.leadsheet_pdf,
        model_filename=model_filename,
        mdx_overlap=args.mdx_overlap,
        skip_drive=args.skip_drive,
        setlist_name=args.setlist,
        setlist_desc=args.setlist_desc,
        setlist_date=args.setlist_date,
    )

    if args.push:
        safety_check_git(repo_dir)
        run_cmd(["git", "add", "data/"], cwd=repo_dir)
        run_cmd(["git", "commit", "-m", f"Add track: {record['artist']} - {record['title']}"], cwd=repo_dir)
        run_cmd(["git", "push", "origin", "main"], cwd=repo_dir)

    print(json.dumps(record, indent=2, ensure_ascii=False))


def cmd_batch(args: argparse.Namespace) -> None:
    import time as _time

    repo_dir = Path(args.repo).resolve()
    key, cfg = load_encryption_key_from_config(args.config)
    enc_cfg = cfg["encryption"]
    write_vault_json(
        repo_dir / "data" / "vault.json",
        enc_cfg["salt_hex"],
        int(enc_cfg.get("iterations", DEFAULT_ITERATIONS)),
    )

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    model_filename = args.model or (KARAOKE_MODEL if args.karaoke else cfg.get("mdx_model", DEFAULT_MODEL))

    with tempfile.TemporaryDirectory(prefix="bop_batch_model_") as dummy_dir:
        separator = create_mdx_separator(
            output_dir=Path(dummy_dir),
            model_filename=model_filename,
            mdx_overlap=args.mdx_overlap,
        )

        total = len(manifest)
        for idx, item in enumerate(manifest, 1):
            artist = (item.get("artist") or "").strip()
            title = (item.get("title") or "").strip()
            base_display = sanitize_filename(f"{artist} - {title}" if artist else title)
            track_id = slugify(base_display)
            item_setlist = item.get("setlist") or args.setlist

            if args.skip_existing:
                pl = load_playlist(repo_dir, key)
                existing = next((t for t in pl.get("tracks", []) if t.get("id") == track_id and not t.get("isDemo")), None)
                if existing:
                    if item_setlist:
                        assign_track_to_setlist(pl, track_id, item_setlist, args.setlist_desc, args.setlist_date)
                        save_playlist(repo_dir, key, pl)
                    print(f"[{idx}/{total}] Skip existing: {artist} - {title}", flush=True)
                    continue

            t0 = _time.time()
            print(f"[{idx}/{total}] Start: {artist} - {title}", flush=True)
            rec = process_single_track(
                repo_dir=repo_dir,
                key=key,
                cfg=cfg,
                source=item["source"],
                artist_override=artist or None,
                title_override=title or None,
                lyrics_pdf=item.get("lyrics_pdf"),
                chords_pdf=item.get("chords_pdf"),
                leadsheet_pdf=item.get("leadsheet_pdf"),
                model_filename=model_filename,
                mdx_overlap=args.mdx_overlap,
                skip_drive=args.skip_drive,
                separator=separator,
                setlist_name=item_setlist,
                setlist_desc=args.setlist_desc,
                setlist_date=args.setlist_date,
            )
            dt_sec = _time.time() - t0
            print(
                f"[{idx}/{total}] Done: {rec['artist']} - {rec['title']} ({dt_sec:.1f}s) "
                f"drive=({rec['driveBackingId']}, {rec['driveVocalsId']})",
                flush=True,
            )

    if args.push:
        safety_check_git(repo_dir)
        run_cmd(["git", "add", "data/"], cwd=repo_dir)
        run_cmd(["git", "commit", "-m", f"Batch add {total} track(s)"], cwd=repo_dir)
        run_cmd(["git", "push", "origin", "main"], cwd=repo_dir)


def cmd_list(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    print(json.dumps(playlist, indent=2, ensure_ascii=False))


def cmd_remove(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    before = len(playlist.get("tracks", []))
    kept = []
    for t in playlist.get("tracks", []):
        if t.get("id") == args.id:
            for p_field in ("instPath", "vocPath", "lyricsPath", "chordsPath", "leadsheetPath", "coverPath"):
                rel = t.get(p_field)
                if rel:
                    target = repo_dir / rel
                    if target.exists():
                        target.unlink()
        else:
            kept.append(t)
    playlist["tracks"] = kept
    for sl in playlist.get("setlists", []):
        sl["trackIds"] = [tid for tid in sl.get("trackIds", []) if tid != args.id]
    save_playlist(repo_dir, key, playlist)
    print(f"Removed {before - len(kept)} track(s); {len(kept)} remaining.")


def cmd_refresh_pdfs(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    if isinstance(manifest, dict):
        manifest = [{"id": k, **v} for k, v in manifest.items()]

    by_id = {t.get("id"): t for t in playlist.get("tracks", []) if t.get("id")}
    updated_summary: list[dict[str, Any]] = []

    for item in manifest:
        tid = item.get("id")
        t = by_id.get(tid)
        if not t or t.get("isDemo"):
            print(f"Skip unknown/demo track: {tid}", flush=True)
            continue

        inst_raw = decrypt_bytes((repo_dir / t["instPath"]).read_bytes(), key)
        voc_raw = decrypt_bytes((repo_dir / t["vocPath"]).read_bytes(), key)
        hash_parts = [inst_raw, voc_raw]

        changed_fields: list[str] = []
        pdf_sources = dict(t.get("pdfSources") or {})
        incoming_sources = item.get("pdf_sources") or {}

        for kind in ("lyrics", "chords", "leadsheet"):
            path_field = f"{kind}Path"
            name_field = f"{kind}Name"
            src_pdf = item.get(f"{kind}_pdf")
            clear_flag = bool(item.get(f"clear_{kind}"))
            enc_rel = f"data/pdfs/{tid}_{kind}.enc"
            enc_abs = repo_dir / enc_rel

            if src_pdf:
                new_bytes = Path(src_pdf).read_bytes()
                new_name = item.get(f"{kind}_name") or Path(src_pdf).name
                old_bytes = None
                if t.get(path_field) and (repo_dir / t[path_field]).exists():
                    try:
                        old_bytes = decrypt_bytes((repo_dir / t[path_field]).read_bytes(), key)
                    except Exception:
                        old_bytes = None

                if old_bytes != new_bytes or t.get(path_field) != enc_rel:
                    enc_abs.parent.mkdir(parents=True, exist_ok=True)
                    enc_abs.write_bytes(encrypt_bytes(new_bytes, key))
                    changed_fields.append(kind)
                elif t.get(name_field) != new_name:
                    changed_fields.append(f"{kind}_name")

                t[path_field] = enc_rel
                t[name_field] = new_name
                hash_parts.append(new_bytes)

                src_meta = dict(incoming_sources.get(kind) or pdf_sources.get(kind) or {})
                src_meta["sha256"] = hashlib.sha256(new_bytes).hexdigest()[:16]
                src_meta.setdefault("name", new_name)
                if src_meta != pdf_sources.get(kind):
                    pdf_sources[kind] = src_meta
                    if kind not in changed_fields:
                        changed_fields.append(f"{kind}_meta")
            elif clear_flag:
                old_rel = t.get(path_field)
                if old_rel:
                    old_abs = repo_dir / old_rel
                    if old_abs.exists():
                        old_abs.unlink()
                    changed_fields.append(f"clear_{kind}")
                t[path_field] = None
                t[name_field] = None
                if kind in pdf_sources:
                    del pdf_sources[kind]
            else:
                existing_rel = t.get(path_field)
                if existing_rel and (repo_dir / existing_rel).exists():
                    existing_bytes = decrypt_bytes((repo_dir / existing_rel).read_bytes(), key)
                    hash_parts.append(existing_bytes)
                    if kind in incoming_sources and incoming_sources[kind]:
                        merged_meta = dict(incoming_sources[kind])
                        merged_meta.setdefault("sha256", hashlib.sha256(existing_bytes).hexdigest()[:16])
                        if merged_meta != pdf_sources.get(kind):
                            pdf_sources[kind] = merged_meta
                            changed_fields.append(f"{kind}_meta")

        if pdf_sources:
            t["pdfSources"] = pdf_sources
        elif "pdfSources" in t:
            del t["pdfSources"]

        new_content_hash = hashlib.sha256(b"".join(hash_parts)).hexdigest()[:16]
        if t.get("contentHash") != new_content_hash:
            t["contentHash"] = new_content_hash
            changed_fields.append("contentHash")

        if changed_fields:
            updated_summary.append({
                "id": tid,
                "artist": t.get("artist"),
                "title": t.get("title"),
                "changed": changed_fields,
                "lyricsName": t.get("lyricsName"),
                "chordsName": t.get("chordsName"),
                "leadsheetName": t.get("leadsheetName"),
                "contentHash": t.get("contentHash"),
            })

    if updated_summary:
        save_playlist(repo_dir, key, playlist)
        if args.push:
            safety_check_git(repo_dir)
            run_cmd(["git", "add", "data/"], cwd=repo_dir)
            run_cmd(
                ["git", "commit", "-m", f"Sync PDFs for {len(updated_summary)} track(s)"],
                cwd=repo_dir,
            )
            run_cmd(["git", "push", "origin", "main"], cwd=repo_dir)

    print(json.dumps({"updatedCount": len(updated_summary), "updated": updated_summary}, indent=2, ensure_ascii=False))


def cmd_reorder(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    by_id = {t["id"]: t for t in playlist.get("tracks", [])}
    new_order = [by_id[tid] for tid in args.ids if tid in by_id]
    remaining = [t for t in playlist.get("tracks", []) if t["id"] not in set(args.ids)]
    playlist["tracks"] = new_order + remaining
    save_playlist(repo_dir, key, playlist)
    print("Reordered playlist:", [t["id"] for t in playlist["tracks"]])


def cmd_setlist_upsert(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    valid_ids = {t["id"] for t in playlist.get("tracks", [])}
    setlists = playlist.setdefault("setlists", [])
    sl_id = args.id or slugify(args.name)
    sl = next(
        (
            s
            for s in setlists
            if s.get("id") == sl_id or (s.get("name") or "").strip().lower() == args.name.strip().lower()
        ),
        None,
    )
    if sl is None:
        sl = {
            "id": sl_id,
            "name": args.name.strip(),
            "description": (args.desc or "").strip(),
            "date": (args.date or "").strip(),
            "trackIds": [],
        }
        setlists.append(sl)
    else:
        sl["name"] = args.name.strip()
        if args.desc is not None:
            sl["description"] = args.desc.strip()
        if args.date is not None:
            sl["date"] = args.date.strip()

    if args.ids is not None:
        clean_ids = [tid for tid in args.ids if tid in valid_ids]
        if args.replace:
            sl["trackIds"] = clean_ids
        else:
            existing = sl.setdefault("trackIds", [])
            for tid in clean_ids:
                if tid not in existing:
                    existing.append(tid)

    save_playlist(repo_dir, key, playlist)
    print(json.dumps(sl, indent=2, ensure_ascii=False))


def cmd_setlist_remove(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    before = len(playlist.get("setlists", []))
    playlist["setlists"] = [s for s in playlist.get("setlists", []) if s.get("id") != args.id]
    save_playlist(repo_dir, key, playlist)
    print(f"Removed {before - len(playlist['setlists'])} setlist(s); {len(playlist['setlists'])} remaining.")


def cmd_setlist_reorder(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    setlists = playlist.setdefault("setlists", [])
    if args.id:
        sl = next((s for s in setlists if s.get("id") == args.id), None)
        if sl is None:
            raise RuntimeError(f"Setlist niet gevonden: {args.id}")
        valid_ids = {t["id"] for t in playlist.get("tracks", [])}
        new_order = [tid for tid in args.ids if tid in valid_ids]
        remaining = [tid for tid in sl.get("trackIds", []) if tid not in set(new_order) and tid in valid_ids]
        sl["trackIds"] = new_order + remaining
        print(f"Reordered setlist {args.id}:", sl["trackIds"])
    else:
        by_id = {s["id"]: s for s in setlists}
        new_order = [by_id[sid] for sid in args.ids if sid in by_id]
        remaining = [s for s in setlists if s["id"] not in set(args.ids)]
        playlist["setlists"] = new_order + remaining
        print("Reordered setlists:", [s["id"] for s in playlist["setlists"]])
    save_playlist(repo_dir, key, playlist)


def cmd_backfill_covers(args: argparse.Namespace) -> None:
    repo_dir = Path(args.repo).resolve()
    key, _ = load_encryption_key_from_config(args.config)
    playlist = load_playlist(repo_dir, key)
    updated = 0
    for t in playlist.get("tracks", []):
        if t.get("isDemo"):
            continue
        if not args.force and t.get("coverPath") and (repo_dir / t["coverPath"]).exists():
            continue
        tid = t["id"]
        artist = t.get("artist") or ""
        title = t.get("title") or ""
        cover_bytes = fetch_album_cover(artist, title)
        if cover_bytes:
            cov_enc = repo_dir / "data" / "covers" / f"{tid}.enc"
            cov_enc.parent.mkdir(parents=True, exist_ok=True)
            cov_enc.write_bytes(encrypt_bytes(cover_bytes, key))
            t["coverPath"] = f"data/covers/{tid}.enc"
            t["coverHash"] = hashlib.sha256(cover_bytes).hexdigest()[:16]
            updated += 1
            print(f"OK cover: {artist} - {title} ({len(cover_bytes)} bytes)")
        else:
            print(f"MISS cover: {artist} - {title}")
    if updated > 0:
        save_playlist(repo_dir, key, playlist)
    print(f"Backfilled {updated} cover(s).")


def cmd_safety_check(args: argparse.Namespace) -> None:
    safety_check_git(Path(args.repo).resolve())
    print("Safety check PASSED: no unencrypted media or secret configs staged/untracked.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Band Oefenplayer Pipeline CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_demo = sub.add_parser("init-demo", help="Initialize calibration demo track & vault.json")
    p_demo.add_argument("--repo", required=True)
    p_demo.add_argument("--config", required=True)

    p_add = sub.add_parser("add", help="Process a track with MDX-Net, upload to Drive, encrypt & update playlist")
    p_add.add_argument("--repo", required=True)
    p_add.add_argument("--config", required=True)
    p_add.add_argument("--source", required=True, help="Local audio path, Spotify URL, YouTube URL, or 'Artist - Title'")
    p_add.add_argument("--artist", default=None)
    p_add.add_argument("--title", default=None)
    p_add.add_argument("--lyrics-pdf", default=None)
    p_add.add_argument("--chords-pdf", default=None)
    p_add.add_argument("--leadsheet-pdf", default=None)
    p_add.add_argument("--setlist", default=None, help="Optional setlist name to assign this track to")
    p_add.add_argument("--setlist-desc", default=None)
    p_add.add_argument("--setlist-date", default=None)
    p_add.add_argument("--model", default=None)
    p_add.add_argument("--mdx-overlap", type=float, default=0.15)
    p_add.add_argument("--karaoke", action="store_true", help="Use UVR_MDXNET_KARA_2.onnx (keeps backing vocals)")
    p_add.add_argument("--skip-drive", action="store_true")
    p_add.add_argument("--push", action="store_true")

    p_batch = sub.add_parser("batch", help="Batch-process a JSON manifest reusing one loaded ONNX Separator")
    p_batch.add_argument("--repo", required=True)
    p_batch.add_argument("--config", required=True)
    p_batch.add_argument("--manifest", required=True, help="JSON array of {source, artist, title, lyrics_pdf, chords_pdf, leadsheet_pdf}")
    p_batch.add_argument("--setlist", default=None)
    p_batch.add_argument("--setlist-desc", default=None)
    p_batch.add_argument("--setlist-date", default=None)
    p_batch.add_argument("--model", default=None)
    p_batch.add_argument("--mdx-overlap", type=float, default=0.1)
    p_batch.add_argument("--karaoke", action="store_true")
    p_batch.add_argument("--skip-existing", action="store_true")
    p_batch.add_argument("--skip-drive", action="store_true")
    p_batch.add_argument("--push", action="store_true")

    p_rp = sub.add_parser("refresh-pdfs", help="Update encrypted lyrics/chords/leadsheet PDFs without re-separating audio")
    p_rp.add_argument("--repo", required=True)
    p_rp.add_argument("--config", required=True)
    p_rp.add_argument("--manifest", required=True, help="JSON manifest of track PDF updates")
    p_rp.add_argument("--push", action="store_true")

    p_list = sub.add_parser("list", help="Decrypt and print current playlist")
    p_list.add_argument("--repo", required=True)
    p_list.add_argument("--config", required=True)

    p_rm = sub.add_parser("remove", help="Remove track ID from encrypted playlist and delete .enc blobs")
    p_rm.add_argument("--repo", required=True)
    p_rm.add_argument("--config", required=True)
    p_rm.add_argument("--id", required=True)

    p_ro = sub.add_parser("reorder", help="Reorder tracks by ID list")
    p_ro.add_argument("--repo", required=True)
    p_ro.add_argument("--config", required=True)
    p_ro.add_argument("--ids", nargs="+", required=True)

    p_su = sub.add_parser("setlist-upsert", help="Create or update a setlist and assign tracks")
    p_su.add_argument("--repo", required=True)
    p_su.add_argument("--config", required=True)
    p_su.add_argument("--name", required=True)
    p_su.add_argument("--id", default=None)
    p_su.add_argument("--desc", default=None)
    p_su.add_argument("--date", default=None)
    p_su.add_argument("--ids", nargs="*", default=None)
    p_su.add_argument("--replace", action="store_true")

    p_sr = sub.add_parser("setlist-remove", help="Remove a setlist (keeps tracks)")
    p_sr.add_argument("--repo", required=True)
    p_sr.add_argument("--config", required=True)
    p_sr.add_argument("--id", required=True)

    p_sro = sub.add_parser("setlist-reorder", help="Reorder tracks in a setlist (or reorder setlists if --id omitted)")
    p_sro.add_argument("--repo", required=True)
    p_sro.add_argument("--config", required=True)
    p_sro.add_argument("--id", default=None)
    p_sro.add_argument("--ids", nargs="+", required=True)

    p_bc = sub.add_parser("backfill-covers", help="Automatically fetch and encrypt album covers for existing tracks")
    p_bc.add_argument("--repo", required=True)
    p_bc.add_argument("--config", required=True)
    p_bc.add_argument("--force", action="store_true")

    p_sc = sub.add_parser("safety-check", help="Check git status for forbidden unencrypted files")
    p_sc.add_argument("--repo", required=True)

    args = parser.parse_args()
    if args.cmd == "init-demo":
        cmd_init_demo(args)
    elif args.cmd == "add":
        cmd_add(args)
    elif args.cmd == "batch":
        cmd_batch(args)
    elif args.cmd == "refresh-pdfs":
        cmd_refresh_pdfs(args)
    elif args.cmd == "list":
        cmd_list(args)
    elif args.cmd == "remove":
        cmd_remove(args)
    elif args.cmd == "reorder":
        cmd_reorder(args)
    elif args.cmd == "setlist-upsert":
        cmd_setlist_upsert(args)
    elif args.cmd == "setlist-remove":
        cmd_setlist_remove(args)
    elif args.cmd == "setlist-reorder":
        cmd_setlist_reorder(args)
    elif args.cmd == "backfill-covers":
        cmd_backfill_covers(args)
    elif args.cmd == "safety-check":
        cmd_safety_check(args)


if __name__ == "__main__":
    main()
