#!/usr/bin/env python3
"""
Baut eine quellenbelegte, halluzinationsfreie Allgemeinwissen-Datenbank (Ziel: 5.000 Fragen = 500 x 10 Kategorien)
über den offiziellen Wikidata SPARQL Endpoint (https://query.wikidata.org/sparql).

Jede Frage enthält:
  - Wikidata-Quell-URL (source_url)
  - Schwierigkeitsgrad anhand der Bekanntheit (Wikipedia-Sprachversionen / sitelinks)
  - Mischung aus Multiple Choice (4 plausible Optionen aus derselben Abfrage) und Freitext
  - Erlaubte Alternativ-Schreibweisen (accepted_answers)

Voraussetzung: Python 3 (Standardbibliothek reicht, keine Zusatzpakete nötig!) + Internetzugang beim EINMALIGEN Aufbau.
Danach läuft das Quiz zu 100 % offline.

Aufruf:
  python3 scripts/build_questions_wikidata.py
  python3 scripts/build_questions_wikidata.py --per-category 500
"""
import argparse
import hashlib
import json
import random
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = ROOT / "data" / "questions.json"
SPARQL_URL = "https://query.wikidata.org/sparql"
USER_AGENT = "LANQuizBuilder/1.0 (https://localhost; local-home-quiz)"

DIFF_POINTS = {"leicht": 100, "mittel": 200, "schwer": 300, "experte": 400}

def sparql_query(query: str, retries: int = 3) -> list[dict]:
    params = urllib.parse.urlencode({"query": query, "format": "json"})
    url = f"{SPARQL_URL}?{params}"
    req = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "application/sparql-results+json"
    })
    for attempt in range(1, retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                return payload.get("results", {}).get("bindings", [])
        except Exception as exc:
            print(f"    [Versuch {attempt}/{retries}] Fehler: {exc}", file=sys.stderr)
            if attempt < retries:
                time.sleep(3 * attempt)
    return []

def clean_label(s: str) -> str:
    return " ".join(str(s or "").strip().split())

def is_clean_label(s: str) -> bool:
    if not s or len(s) < 2 or len(s) > 75:
        return False
    # Filter Wikidata Q-IDs falling through as labels
    if s.startswith("Q") and s[1:].isdigit():
        return False
    return True

def assign_difficulty_by_rank(rank: int, total: int) -> str:
    if total <= 0:
        return "mittel"
    ratio = rank / total
    if ratio < 0.28:
        return "leicht"
    if ratio < 0.60:
        return "mittel"
    if ratio < 0.85:
        return "schwer"
    return "experte"

def stable_id(cat_prefix: str, q_text: str, ans: str) -> str:
    h = hashlib.sha1(f"{q_text}|{ans}".encode("utf-8")).hexdigest()[:8]
    return f"{cat_prefix}_{h}"

def build_from_rows(
    rows: list[dict],
    cat: str,
    prefix: str,
    question_fn,
    answer_key: str,
    subject_key: str,
    entity_key: str,
    source_label: str,
    mc_ratio: float,
    rng: random.Random,
    exp_fn=None,
    limit: int = 250,
) -> list[dict]:
    # Deduplicate by subject & sort by sitelinks desc (Bekanntheitsgrad)
    parsed = []
    seen_subjects = set()
    for r in rows:
        subj = clean_label(r.get(subject_key, {}).get("value", ""))
        ans = clean_label(r.get(answer_key, {}).get("value", ""))
        uri = r.get(entity_key, {}).get("value", "")
        sitelinks = int(r.get("sitelinks", {}).get("value", 0) or 0)
        if not is_clean_label(subj) or not is_clean_label(ans):
            continue
        if subj.lower() == ans.lower():
            continue
        if subj.lower() in seen_subjects:
            continue
        seen_subjects.add(subj.lower())
        parsed.append({"subj": subj, "ans": ans, "uri": uri, "sitelinks": sitelinks, "raw": r})

    parsed.sort(key=lambda x: x["sitelinks"], reverse=True)
    parsed = parsed[:limit]

    answer_pool = list({p["ans"] for p in parsed})
    questions = []
    for idx, item in enumerate(parsed):
        qtext = question_fn(item)
        ans = item["ans"]
        diff = assign_difficulty_by_rank(idx, len(parsed))
        qid = stable_id(prefix, qtext, ans)
        accepted = [ans]
        # Accept surname for person-like names if multi-word & unambiguous (e.g. "Wolfgang Amadeus Mozart" -> "Mozart")
        parts = ans.split()
        if 2 <= len(parts) <= 4 and all(p[0].isupper() for p in parts if p):
            last = parts[-1]
            if len(last) >= 5 and answer_pool.count(ans) == 1:
                same_last = sum(1 for a in answer_pool if a.split()[-1].lower() == last.lower())
                if same_last == 1:
                    accepted.append(last)

        use_mc = (rng.random() < mc_ratio) and len(answer_pool) >= 6
        qobj = {
            "id": qid,
            "category": cat,
            "difficulty": diff,
            "points": DIFF_POINTS[diff],
            "type": "mc" if use_mc else "text",
            "question": qtext,
            "answer": ans,
            "accepted_answers": accepted,
            "source": source_label,
            "source_url": item["uri"],
            "explanation": exp_fn(item) if exp_fn else ""
        }
        if use_mc:
            distractors = [a for a in answer_pool if a.lower() != ans.lower()]
            if len(distractors) < 3:
                qobj["type"] = "text"
            else:
                picks = rng.sample(distractors, 3)
                opts = picks + [ans]
                rng.shuffle(opts)
                qobj["options"] = opts
        questions.append(qobj)
    return questions

# --- 10 Kategorien mit jeweils 2–3 soliden, populären Wikidata-Abfragen ---
TEMPLATES = [
    # 1. Geographie
    {
        "category": "Geographie", "prefix": "wd_geo1", "mc_ratio": 0.45, "limit": 200,
        "source": "Wikidata – Hauptstädte",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q6256; wdt:P36 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 40)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"Wie heißt die Hauptstadt von {x['subj']}?"
    },
    {
        "category": "Geographie", "prefix": "wd_geo2", "mc_ratio": 0.60, "limit": 180,
        "source": "Wikidata – Flüsse",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q4022; wdt:P403 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 25)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"In welches Gewässer mündet der Fluss {x['subj']}?"
    },
    {
        "category": "Geographie", "prefix": "wd_geo3", "mc_ratio": 0.65, "limit": 180,
        "source": "Wikidata – Berge",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q8502; wdt:P17 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 28)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"In welchem Land liegt der Berg {x['subj']} (bzw. ein Teil davon)?"
    },

    # 2. Politik & Gesellschaft
    {
        "category": "Politik & Gesellschaft", "prefix": "wd_pol1", "mc_ratio": 0.65, "limit": 200,
        "source": "Wikidata – Währungen",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q6256; wdt:P38 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"Wie heißt die offizielle Währung von {x['subj']}?"
    },
    {
        "category": "Politik & Gesellschaft", "prefix": "wd_pol2", "mc_ratio": 0.65, "limit": 200,
        "source": "Wikidata – Amtssprachen",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q6256; wdt:P37 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"Welche Sprache ist Amtssprache (u. a.) in {x['subj']}?"
    },
    {
        "category": "Politik & Gesellschaft", "prefix": "wd_pol3", "mc_ratio": 0.70, "limit": 160,
        "source": "Wikidata – Kontinente",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q6256; wdt:P30 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 240
        """,
        "q_fn": lambda x: f"Auf welchem Kontinent liegt {x['subj']}?"
    },

    # 3. Musik
    {
        "category": "Musik", "prefix": "wd_mus1", "mc_ratio": 0.55, "limit": 220,
        "source": "Wikidata – Songs & Interpreten",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q7366; wdt:P175 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 25)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 300
        """,
        "q_fn": lambda x: f"Von wem stammt bzw. wird der bekannte Song „{x['subj']}“ interpretiert?"
    },
    {
        "category": "Musik", "prefix": "wd_mus2", "mc_ratio": 0.60, "limit": 180,
        "source": "Wikidata – Opern",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q1344; wdt:P86 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 18)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 240
        """,
        "q_fn": lambda x: f"Wer komponierte die Oper „{x['subj']}“?"
    },
    {
        "category": "Musik", "prefix": "wd_mus3", "mc_ratio": 0.65, "limit": 160,
        "source": "Wikidata – Alben",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q482994; wdt:P175 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 30)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 240
        """,
        "q_fn": lambda x: f"Welcher Künstler bzw. welche Band veröffentlichte das Album „{x['subj']}“?"
    },

    # 4. Geschichte
    {
        "category": "Geschichte", "prefix": "wd_his1", "mc_ratio": 0.65, "limit": 220,
        "source": "Wikidata – Historische Schlachten (Jahr)",
        "sparql": """
          SELECT ?item ?itemLabel (STR(YEAR(?date)) AS ?ansLabel) ?sitelinks WHERE {
            ?item wdt:P31 wd:Q178561; wdt:P585 ?date; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 300
        """,
        "q_fn": lambda x: f"In welchem Jahr fand die {x['subj']} statt?"
    },
    {
        "category": "Geschichte", "prefix": "wd_his2", "mc_ratio": 0.70, "limit": 200,
        "source": "Wikidata – Kriege (Beginn)",
        "sparql": """
          SELECT ?item ?itemLabel (STR(YEAR(?date)) AS ?ansLabel) ?sitelinks WHERE {
            ?item wdt:P31 wd:Q198; wdt:P580 ?date; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 280
        """,
        "q_fn": lambda x: f"In welchem Jahr begann der Konflikt „{x['subj']}“?"
    },
    {
        "category": "Geschichte", "prefix": "wd_his3", "mc_ratio": 0.60, "limit": 140,
        "source": "Wikidata – Historische Schlachten (Land)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q178561; wdt:P17 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 220
        """,
        "q_fn": lambda x: f"Auf dem Gebiet welches heutigen Staates fand die {x['subj']} statt?"
    },

    # 5. Wissenschaft & Natur
    {
        "category": "Wissenschaft & Natur", "prefix": "wd_sci1", "mc_ratio": 0.35, "limit": 118,
        "source": "Wikidata – Chemische Elemente (Symbol)",
        "sparql": """
          SELECT ?item ?itemLabel ?ans ?sitelinks WHERE {
            ?item wdt:P31 wd:Q11344; wdt:P246 ?ans; wikibase:sitelinks ?sitelinks.
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 120
        """,
        "ans_key": "ans",
        "q_fn": lambda x: f"Wie lautet das chemische Symbol für das Element {x['subj']}?"
    },
    {
        "category": "Wissenschaft & Natur", "prefix": "wd_sci2", "mc_ratio": 0.65, "limit": 118,
        "source": "Wikidata – Chemische Elemente (Ordnungszahl)",
        "sparql": """
          SELECT ?item ?itemLabel (STR(?num) AS ?ansLabel) ?sitelinks WHERE {
            ?item wdt:P31 wd:Q11344; wdt:P1086 ?num; wikibase:sitelinks ?sitelinks.
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 120
        """,
        "q_fn": lambda x: f"Welche Ordnungszahl hat das chemische Element {x['subj']} im Periodensystem?"
    },
    {
        "category": "Wissenschaft & Natur", "prefix": "wd_sci3", "mc_ratio": 0.60, "limit": 280,
        "source": "Wikidata – Entdeckungen & Erfindungen",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P61 ?ans; wikibase:sitelinks ?sitelinks.
            ?ans wdt:P31 wd:Q5.
            FILTER(?sitelinks >= 25)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 340
        """,
        "q_fn": lambda x: f"Wer gilt als Entdecker bzw. Erfinder von „{x['subj']}“?"
    },

    # 6. Film, TV & Serien
    {
        "category": "Film, TV & Serien", "prefix": "wd_fil1", "mc_ratio": 0.60, "limit": 220,
        "source": "Wikidata – Filme (Regie)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q11424; wdt:P57 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 45)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 300
        """,
        "q_fn": lambda x: f"Wer führte Regie bei dem Film „{x['subj']}“?"
    },
    {
        "category": "Film, TV & Serien", "prefix": "wd_fil2", "mc_ratio": 0.65, "limit": 160,
        "source": "Wikidata – Filme (Jahr)",
        "sparql": """
          SELECT ?item ?itemLabel (STR(YEAR(?date)) AS ?ansLabel) ?sitelinks WHERE {
            ?item wdt:P31 wd:Q11424; wdt:P577 ?date; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 50)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"In welchem Jahr erschien der Film „{x['subj']}“?"
    },
    {
        "category": "Film, TV & Serien", "prefix": "wd_fil3", "mc_ratio": 0.70, "limit": 180,
        "source": "Wikidata – TV-Serien (Herkunftsland)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q5398426; wdt:P495 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"Aus welchem Land stammt die TV-Serie „{x['subj']}“?"
    },

    # 7. Sport
    {
        "category": "Sport", "prefix": "wd_spo1", "mc_ratio": 0.65, "limit": 200,
        "source": "Wikidata – Olympische Spiele (Austragungsort)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q159821; wdt:P276 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 20)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 240
        """,
        "q_fn": lambda x: f"In welcher Stadt fanden die „{x['subj']}“ statt?"
    },
    {
        "category": "Sport", "prefix": "wd_spo2", "mc_ratio": 0.65, "limit": 240,
        "source": "Wikidata – Fußballvereine (Stadt)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q476028; wdt:P159 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 45)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 320
        """,
        "q_fn": lambda x: f"In welcher Stadt hat der Fußballverein {x['subj']} seinen Sitz?"
    },
    {
        "category": "Sport", "prefix": "wd_spo3", "mc_ratio": 0.65, "limit": 160,
        "source": "Wikidata – Fußball-Weltmeisterschaften (Gastgeber)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q19317; wdt:P17 ?ans; wikibase:sitelinks ?sitelinks.
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 120
        """,
        "q_fn": lambda x: f"In welchem Land fand die {x['subj']} statt?"
    },
    {
        "category": "Sport", "prefix": "wd_spo4", "mc_ratio": 0.65, "limit": 180,
        "source": "Wikidata – Große Stadien (Stadt)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q483110; wdt:P131 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 30)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 260
        """,
        "q_fn": lambda x: f"In welcher Stadt steht das Stadion „{x['subj']}“?"
    },

    # 8. Literatur & Sprache
    {
        "category": "Literatur & Sprache", "prefix": "wd_lit1", "mc_ratio": 0.50, "limit": 300,
        "source": "Wikidata – Literarische Werke (Autoren)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q7725634; wdt:P50 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 35)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 400
        """,
        "q_fn": lambda x: f"Wer schrieb das Werk „{x['subj']}“?"
    },
    {
        "category": "Literatur & Sprache", "prefix": "wd_lit2", "mc_ratio": 0.65, "limit": 240,
        "source": "Wikidata – Bücher (Erscheinungsjahr)",
        "sparql": """
          SELECT ?item ?itemLabel (STR(YEAR(?date)) AS ?ansLabel) ?sitelinks WHERE {
            ?item wdt:P31 wd:Q7725634; wdt:P577 ?date; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 45)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 320
        """,
        "q_fn": lambda x: f"In welchem Jahr erschien das literarische Werk „{x['subj']}“?"
    },

    # 9. Alltag, Essen & Kultur
    {
        "category": "Alltag, Essen & Kultur", "prefix": "wd_all1", "mc_ratio": 0.60, "limit": 280,
        "source": "Wikidata – Gerichte & Spezialitäten",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q746549; wdt:P495 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 20)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 360
        """,
        "q_fn": lambda x: f"Aus welchem Land bzw. welcher Region stammt das Gericht „{x['subj']}“ ursprünglich?"
    },
    {
        "category": "Alltag, Essen & Kultur", "prefix": "wd_all2", "mc_ratio": 0.65, "limit": 240,
        "source": "Wikidata – Bekannte Unternehmen (Hauptsitz)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q4830453; wdt:P159 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 55)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 340
        """,
        "q_fn": lambda x: f"In welcher Stadt liegt der Hauptsitz von {x['subj']}?"
    },

    # 10. Kunst, Architektur & Religion
    {
        "category": "Kunst, Architektur & Religion", "prefix": "wd_art1", "mc_ratio": 0.55, "limit": 260,
        "source": "Wikidata – Gemälde (Künstler)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q3305213; wdt:P170 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 22)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 340
        """,
        "q_fn": lambda x: f"Von welchem Künstler stammt das Gemälde „{x['subj']}“?"
    },
    {
        "category": "Kunst, Architektur & Religion", "prefix": "wd_art2", "mc_ratio": 0.60, "limit": 260,
        "source": "Wikidata – Berühmte Bauwerke (Ort)",
        "sparql": """
          SELECT ?item ?itemLabel ?ansLabel ?sitelinks WHERE {
            ?item wdt:P31 wd:Q41176; wdt:P131 ?ans; wikibase:sitelinks ?sitelinks.
            FILTER(?sitelinks >= 32)
            SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
          } ORDER BY DESC(?sitelinks) LIMIT 340
        """,
        "q_fn": lambda x: f"In welcher Stadt bzw. Gemeinde steht das Bauwerk „{x['subj']}“?"
    },
]

def main():
    parser = argparse.ArgumentParser(description="Baut quellenbelegte Quizfragen aus Wikidata auf.")
    parser.add_argument("--per-category", type=int, default=500, help="Zielanzahl pro Kategorie (Standard: 500 -> 5000 gesamt)")
    parser.add_argument("--seed", type=int, default=2026, help="Zufalls-Seed für reproduzierbare MC-Verteilung")
    args = parser.parse_args()

    rng = random.Random(args.seed)

    # Preserve existing manual/starter questions & learned accepted_answers
    existing = []
    if OUT_FILE.exists():
        existing = json.loads(OUT_FILE.read_text(encoding="utf-8"))
        print(f"[INFO] {len(existing)} vorhandene Fragen bleiben erhalten.")

    merged = list(existing)
    seen_q_texts = {" ".join(q["question"].lower().split()) for q in existing}
    seen_ids = {q["id"] for q in existing}
    cat_counts = {}
    for q in existing:
        cat_counts[q["category"]] = cat_counts.get(q["category"], 0) + 1

    for tpl in TEMPLATES:
        cat = tpl["category"]
        if cat_counts.get(cat, 0) >= args.per_category:
            print(f"[SKIP] {cat}: Ziel ({args.per_category}) bereits erreicht.")
            continue

        print(f"[SPARQL] Lade {tpl['source']} ({cat})...")
        rows = sparql_query(tpl["sparql"])
        print(f"  -> {len(rows)} Rohdatensätze erhalten.")
        if not rows:
            continue

        built = build_from_rows(
            rows=rows,
            cat=cat,
            prefix=tpl["prefix"],
            question_fn=tpl["q_fn"],
            answer_key=tpl.get("ans_key", "ansLabel"),
            subject_key="itemLabel",
            entity_key="item",
            source_label=tpl["source"],
            mc_ratio=tpl["mc_ratio"],
            rng=rng,
            limit=tpl.get("limit", 250)
        )

        added = 0
        for q in built:
            if cat_counts.get(cat, 0) >= args.per_category:
                break
            norm_qt = " ".join(q["question"].lower().split())
            if norm_qt in seen_q_texts or q["id"] in seen_ids:
                continue
            seen_q_texts.add(norm_qt)
            seen_ids.add(q["id"])
            merged.append(q)
            cat_counts[cat] = cat_counts.get(cat, 0) + 1
            added += 1

        print(f"  -> {added} neue Fragen übernommen (Gesamt in '{cat}': {cat_counts.get(cat, 0)}/{args.per_category}).")
        time.sleep(1.5)

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n================ ZUSAMMENFASSUNG ================")
    total = 0
    for cat, cnt in sorted(cat_counts.items()):
        total += cnt
        print(f"  {cat:<32} {cnt:>4} / {args.per_category}")
    print(f"-------------------------------------------------")
    print(f"  GESAMT                           {total:>4} Fragen")
    print(f"  Gespeichert in: {OUT_FILE}")
    print("  Nächster Schritt: python3 scripts/validate_questions.py")
    print("  Hinweis: Falls eine Kategorie noch unter dem Ziel liegt,")
    print("           FILTER(?sitelinks >= ...) in build_questions_wikidata.py")
    print("           leicht absenken oder weitere Abfragen ergänzen.")

if __name__ == "__main__":
    main()
