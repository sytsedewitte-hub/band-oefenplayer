#!/usr/bin/env python3
"""
Smart Dropbox PDF matcher for Band Oefenplayer.

Takes a song artist & title plus candidate entries from Dropbox MCP (`search` or
`list_folder`) and selects the best matching Lyrics PDF and Chords/Sheets PDF.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any

BAND_ALIASES = {
    "rhcp": "red hot chili peppers",
    "red hot chili peppers": "rhcp",
    "direct": "di rect",
    "di-rect": "direct",
    "blof": "blof",
    "bløf": "blof",
    "rem": "r e m",
    "r.e.m.": "rem",
    "gavin degraw": "gavin de graw",
    "gavin de graw": "gavin degraw",
    "chefs special": "chef special",
    "chef'special": "chefs special",
    "acdc": "ac dc",
    "ac/dc": "ac dc",
    "gnr": "guns n roses",
    "guns n roses": "guns n' roses",
    "noth": "noth",
}

NOISE_WORDS = {
    "lyrics",
    "lyric",
    "chords",
    "chord",
    "akkoorden",
    "tekst",
    "sheet",
    "sheets",
    "leadsheet",
    "leadsheets",
    "leadvocals",
    "lead",
    "vocals",
    "mannen",
    "vrouwen",
    "medley",
    "live",
    "official",
    "audio",
    "pdf",
    "the",
    "a",
    "an",
}


def normalize_text(text: str) -> str:
    """Normalize Nordic/European characters, accents, and punctuation."""
    replacements = {
        "ø": "o",
        "Ø": "o",
        "æ": "ae",
        "Æ": "ae",
        "œ": "oe",
        "Œ": "oe",
        "ß": "ss",
        "đ": "d",
        "Đ": "d",
        "&": " and ",
        "+": " and ",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.lower()
    text = re.sub(r"['’`]", "", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def expand_variants(text: str) -> list[str]:
    norm = normalize_text(text)
    variants = [norm]
    for k, v in BAND_ALIASES.items():
        kn = normalize_text(k)
        vn = normalize_text(v)
        if kn and kn in norm:
            variants.append(norm.replace(kn, vn))
        if vn and vn in norm:
            variants.append(norm.replace(vn, kn))
    # Deduplicate preserving order
    seen = set()
    out = []
    for item in variants:
        if item and item not in seen:
            seen.add(item)
            out.append(item)
    return out


def tokenize(text: str, drop_noise: bool = True) -> set[str]:
    toks = set(normalize_text(text).split())
    if drop_noise:
        filtered = {t for t in toks if t not in NOISE_WORDS and len(t) > 0}
        return filtered if filtered else toks
    return toks


def extract_entries(raw: Any) -> list[dict]:
    """Flatten Dropbox MCP responses (`results`, `entries`, or list of objects)."""
    entries: list[dict] = []
    if isinstance(raw, list):
        for item in raw:
            entries.extend(extract_entries(item))
    elif isinstance(raw, dict):
        if "results" in raw and isinstance(raw["results"], list):
            entries.extend(raw["results"])
        elif "entries" in raw and isinstance(raw["entries"], list):
            entries.extend(raw["entries"])
        elif any(k in raw for k in ("title", "name", "path", "path_display", "id", "file_id")):
            entries.append(raw)
    return entries


def classify_kind(name: str, path_display: str) -> str:
    low_name = name.lower()
    low_path = path_display.lower()
    if (
        "(chords" in low_name
        or "chords)" in low_name
        or "(akkoord" in low_name
        or "akkoorden)" in low_name
        or " chords." in low_name
    ):
        return "chords"
    if "leadsheet" in low_name or "/sheets/" in low_path:
        return "leadsheet"
    return "lyrics"


def score_candidate(artist: str, title: str, entry: dict) -> tuple[float, dict] | None:
    obj_type = (entry.get("object_type") or "file").lower()
    if obj_type in ("folder", "mount", "deleted"):
        return None

    name = entry.get("title") or entry.get("name") or ""
    path_display = entry.get("path_display") or ""
    ns_path = entry.get("path") or ""
    file_id = entry.get("id") or entry.get("file_id") or ""
    if not file_id.startswith("id:") and file_id:
        file_id = f"id:{file_id}"

    check_name = name or Path(path_display or ns_path).name
    if not check_name.lower().endswith(".pdf"):
        return None

    stem = Path(check_name).stem
    stem_norm = normalize_text(stem)
    stem_tokens = tokenize(stem, drop_noise=True)

    title_variants = expand_variants(title)
    artist_variants = expand_variants(artist) if artist else [""]

    best_title_score = 0.0
    for tv in title_variants:
        t_toks = tokenize(tv, drop_noise=True)
        if not t_toks:
            t_toks = tokenize(tv, drop_noise=False)
        if not t_toks:
            continue
        overlap = len(t_toks & stem_tokens) / len(t_toks)
        if tv and tv in stem_norm:
            overlap = max(overlap, 1.0)
        best_title_score = max(best_title_score, overlap)

    # Title must match substantially
    if best_title_score < 0.6:
        return None

    best_artist_score = 0.0
    if artist.strip():
        for av in artist_variants:
            a_toks = tokenize(av, drop_noise=True)
            if not a_toks:
                a_toks = tokenize(av, drop_noise=False)
            if not a_toks:
                continue
            overlap = len(a_toks & stem_tokens) / len(a_toks)
            if av and av in stem_norm:
                overlap = max(overlap, 1.0)
            best_artist_score = max(best_artist_score, overlap)

    score = best_title_score * 65.0 + best_artist_score * 30.0

    # Exact artist - title match bonus
    if artist.strip():
        for av in artist_variants:
            for tv in title_variants:
                if f"{av} {tv}" in stem_norm:
                    score += 12.0

    # Folder preference bonus: /02 - Lyrics Database for lyrics, /sheets for leadsheets
    low_pd = (path_display or ns_path).lower()
    kind = classify_kind(check_name, path_display or ns_path)
    if "02 - lyrics database" in low_pd:
        score += 8.0
    elif "/sheets" in low_pd and kind == "leadsheet":
        score += 8.0
    elif "/lyrics" in low_pd or "/sheets" in low_pd:
        score += 4.0

    low_name = check_name.lower()
    if kind == "lyrics" and "(lyrics" in low_name:
        score += 2.0
    elif kind == "chords" and ("(chords" in low_name or "(akkoord" in low_name):
        score += 2.0
    elif kind == "leadsheet" and "leadsheet" in low_name:
        score += 2.0

    modified = entry.get("last_modified") or entry.get("modified_time") or ""
    client_modified = entry.get("client_modified") or ""
    record = {
        "kind": kind,
        "score": round(score, 2),
        "title_score": round(best_title_score, 2),
        "artist_score": round(best_artist_score, 2),
        "name": check_name,
        "id": file_id,
        "path": ns_path,
        "path_display": path_display,
        "last_modified": modified,
        "client_modified": client_modified,
        "size": entry.get("size") or (entry.get("file") or {}).get("size"),
        "download_target": file_id or ns_path or path_display,
    }
    return score, record


def match_pdfs(artist: str, title: str, raw_candidates: Any) -> dict:
    entries = extract_entries(raw_candidates)
    scored: list[dict] = []
    seen_targets = set()
    for entry in entries:
        res = score_candidate(artist, title, entry)
        if not res:
            continue
        _, rec = res
        key = rec["download_target"] or rec["name"]
        if key in seen_targets:
            continue
        seen_targets.add(key)
        scored.append(rec)

    scored.sort(key=lambda r: (r["score"], r["client_modified"] or r["last_modified"] or "", r["last_modified"] or ""), reverse=True)

    lyrics_match = next((r for r in scored if r["kind"] == "lyrics"), None)
    chords_match = next((r for r in scored if r["kind"] == "chords"), None)
    leadsheet_match = next((r for r in scored if r["kind"] == "leadsheet"), None)

    return {
        "query": {"artist": artist, "title": title},
        "lyrics": lyrics_match,
        "chords": chords_match,
        "leadsheet": leadsheet_match,
        "all_matches": scored[:10],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Match Dropbox PDF candidates to Artist + Title")
    parser.add_argument("--artist", default="", help="Song artist name")
    parser.add_argument("--title", required=True, help="Song title")
    parser.add_argument("--candidates-json", help="Path to JSON file containing Dropbox search/list_folder results (or '-' for stdin)")
    args = parser.parse_args()

    if not args.candidates_json or args.candidates_json == "-":
        raw = json.load(sys.stdin)
    else:
        raw = json.loads(Path(args.candidates_json).read_text(encoding="utf-8"))

    result = match_pdfs(args.artist, args.title, raw)
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
