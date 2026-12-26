#!/usr/bin/env python3
"""Prüft data/questions.json auf Fehler, Duplikate, Quellen & Verteilung."""
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
Q_FILE = ROOT / "data" / "questions.json"

def norm(s: str) -> str:
    return " ".join(str(s or "").strip().lower().split())

def main():
    if not Q_FILE.exists():
        print(f"FEHLER: {Q_FILE} existiert nicht.")
        sys.exit(1)

    data = json.loads(Q_FILE.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        print("FEHLER: questions.json muss eine Liste sein.")
        sys.exit(1)

    errors = []
    seen_ids = set()
    seen_q = set()
    by_cat = Counter()
    by_diff = Counter()
    by_type = Counter()
    cat_diff = defaultdict(Counter)

    for idx, q in enumerate(data):
        qid = q.get("id")
        if not qid:
            errors.append(f"[{idx}] Fehlende ID")
        elif qid in seen_ids:
            errors.append(f"[{idx}] Doppelte ID: {qid}")
        seen_ids.add(qid)

        qtext = norm(q.get("question", ""))
        if len(qtext) < 8:
            errors.append(f"[{qid}] Fragetext zu kurz/leer")
        elif qtext in seen_q:
            errors.append(f"[{qid}] Doppelter Fragetext: {q.get('question')}")
        seen_q.add(qtext)

        ans = str(q.get("answer", "")).strip()
        if not ans:
            errors.append(f"[{qid}] Fehlende Antwort")

        qtype = q.get("type")
        if qtype not in ("mc", "text", "audio"):
            errors.append(f"[{qid}] Ungültiger Typ: {qtype}")

        if qtype == "mc":
            opts = q.get("options")
            if not isinstance(opts, list) or len(opts) != 4:
                errors.append(f"[{qid}] MC benötigt genau 4 Optionen")
            elif len(set(norm(o) for o in opts)) != 4:
                errors.append(f"[{qid}] Doppelte MC-Optionen")
            elif norm(ans) not in [norm(o) for o in opts]:
                errors.append(f"[{qid}] Richtige Antwort nicht in MC-Optionen: {ans}")

        if not q.get("source"):
            errors.append(f"[{qid}] Keine Quelle angegeben")

        cat = q.get("category", "?")
        diff = q.get("difficulty", "?")
        by_cat[cat] += 1
        by_diff[diff] += 1
        by_type[qtype] += 1
        cat_diff[cat][diff] += 1

    print(f"=== VALIDIERUNG: {len(data)} Fragen ===")
    print("Nach Typ:", dict(by_type))
    print("Nach Schwierigkeit:", dict(by_diff))
    print("\nNach Kategorie:")
    for cat, cnt in sorted(by_cat.items()):
        d = dict(cat_diff[cat])
        print(f"  - {cat}: {cnt}  {d}")

    if errors:
        print(f"\nGEFUNDENE PROBLEME ({len(errors)}):")
        for e in errors[:50]:
            print("  !", e)
        if len(errors) > 50:
            print(f"  ... und {len(errors) - 50} weitere.")
        sys.exit(2)
    else:
        print("\nAlles sauber! Keine Fehler gefunden.")

if __name__ == "__main__":
    main()
