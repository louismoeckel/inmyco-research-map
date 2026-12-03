#!/usr/bin/env python3
"""Freeze the live SQLite store into data/inmyco.json, the file the static
site loads. Reads the database read-only, so it is safe while server.py runs.

  python3 tools/export_snapshot.py path/to/inmyco.db [data/inmyco.json]

Dropped on purpose: soft-deleted rows, the users table (names + login tokens),
and per-row rev/updated_by bookkeeping that only the sync server needed.
"""
import json
import sqlite3
import sys
import time
from pathlib import Path


def jl(s, d):
    try:
        return json.loads(s) if s else d
    except Exception:
        return d


def main():
    src = sys.argv[1]
    out = Path(sys.argv[2] if len(sys.argv) > 2 else
               Path(__file__).resolve().parent.parent / "data" / "inmyco.json")
    con = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    q = lambda sql: con.execute(sql).fetchall()
    org = (con.execute("SELECT value FROM settings WHERE key='org'").fetchone() or ["InMyco"])[0]
    qcols = [r[1] for r in con.execute("PRAGMA table_info(questions)")]

    snap = {
        "format": "inmyco-map/1",
        "exported": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "org": org,
        "topics": [{"id": r["id"], "label": r["label"], "pos": r["pos"]}
                   for r in q("SELECT * FROM topics WHERE deleted=0 ORDER BY pos")],
        "questions": [{"id": r["id"], "question": r["question"], "created": r["created"] or "",
                       "topic_id": (r["topic_id"] if "topic_id" in qcols else "") or "",
                       "pos": r["pos"]}
                      for r in q("SELECT * FROM questions WHERE deleted=0 ORDER BY pos")],
        "parameters": [{"id": r["id"], "question_id": r["question_id"], "label": r["label"],
                        "rank": r["rank"], "gap": bool(r["gap"]), "note": r["note"],
                        "warn": r["warn"], "kw": jl(r["kw"], []), "rel": jl(r["rel"], []),
                        "scope": r["scope"], "provenance": r["provenance"], "pos": r["pos"]}
                       for r in q("SELECT * FROM parameters WHERE deleted=0 ORDER BY question_id,pos")],
        "nodes": [{"id": r["id"], "parameter_id": r["parameter_id"], "layer": r["layer"],
                   "parent_id": r["parent_id"], "label": r["label"], "desc": r["descr"],
                   "kw": jl(r["kw"], []), "gap": bool(r["gap"]), "provenance": r["provenance"],
                   "origin": r["origin"], "pos": r["pos"]}
                  for r in q("SELECT * FROM nodes WHERE deleted=0 ORDER BY parameter_id,layer,pos")],
        "pins": [{"record_id": r["record_id"], "target": r["target"],
                  "pinned_at": r["pinned_at"]}
                 for r in q("SELECT * FROM pins WHERE deleted=0 ORDER BY record_id,target")],
        "records": [{"id": r["id"], "doi": r["doi"], "title": r["title"], "year": r["year"],
                     "cited": r["cited"], "source": r["source"],
                     "authors": jl(r["authors"], []), "abstract": r["abstract"],
                     "keywords": jl(r["keywords"], []), "topics": jl(r["topics"], []),
                     "openalex": r["openalex"], "oa": r["oa"], "type": r["rtype"],
                     "origin": r["origin"], "found_by": r["found_by"]}
                    for r in q("SELECT * FROM records ORDER BY id")],
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    # one row per line: readable git diffs without bloating the file
    lines = ["{"]
    keys = list(snap)
    for i, k in enumerate(keys):
        v = snap[k]
        end = "," if i < len(keys) - 1 else ""
        if isinstance(v, list):
            body = ",\n".join("  " + json.dumps(x, ensure_ascii=False) for x in v)
            lines.append(f' {json.dumps(k)}: [\n{body}\n ]{end}' if v else f' {json.dumps(k)}: []{end}')
        else:
            lines.append(f' {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}{end}')
    lines.append("}")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"{out}: {len(snap['topics'])} topics, {len(snap['questions'])} questions, "
          f"{len(snap['parameters'])} parameters, {len(snap['nodes'])} nodes, "
          f"{len(snap['pins'])} pins, {len(snap['records'])} records")


if __name__ == "__main__":
    main()
