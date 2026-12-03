#!/usr/bin/env python3
"""Turn data/inmyco.json into RIS files Citavi can import.

  python3 tools/make_citavi.py [data/inmyco.json]

Writes citavi/:
  inmyco-pinned.ris    papers pinned to the map, each tagged with where it sits
  inmyco-library.ris   the whole triage library (pinned and unpinned)
  inmyco-pins.csv      one row per pin: paper x map location, for checking

Map location travels as Citavi keywords (RIS KW), one per level, so in Citavi
you can filter by question, parameter or node:
  InMyco Q: <question, shortened>
  InMyco P: <parameter>
  InMyco N: <parameter> / <layer> / <node path>
The full path is also written into the note field (N1).
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LAYER = {"control": "Control", "observe": "Observe", "outcome": "Outcome",
         "setup": "Setup", "data": "Data"}
TY = {"article": "JOUR", "review": "JOUR", "book": "BOOK", "book-chapter": "CHAP",
      "proceedings-article": "CPAPER", "dissertation": "THES", "preprint": "JOUR",
      "dataset": "DATA", "report": "RPRT"}


def clean(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def short(s, n=60):
    s = clean(s)
    return s if len(s) <= n else s[:n - 1].rstrip() + "…"


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data" / "inmyco.json"
    d = json.loads(src.read_text(encoding="utf-8"))
    topics = {t["id"]: t["label"] for t in d["topics"]}
    qs = {q["id"]: q for q in d["questions"]}
    ps = {p["id"]: p for p in d["parameters"]}
    ns = {n["id"]: n for n in d["nodes"]}

    def locate(target):
        kind, tid = target[0], target[2:]
        path = []
        if kind == "n":
            n = ns.get(tid)
            if not n:
                return None
            pid, layer = n["parameter_id"], n["layer"]
            cur = n
            while cur:
                path.insert(0, clean(cur["label"]))
                cur = ns.get(cur["parent_id"]) if cur.get("parent_id") else None
        else:
            pid, layer = tid, None
        p = ps.get(pid)
        if not p:
            return None
        q = qs.get(p["question_id"], {})
        return {"topic": topics.get(q.get("topic_id"), ""), "question": clean(q.get("question")),
                "parameter": clean(p["label"]), "layer": LAYER.get(layer, "") if layer else "",
                "path": path}

    pins = {}
    for pin in d["pins"]:
        loc = locate(pin["target"])
        if loc:
            pins.setdefault(pin["record_id"], []).append(loc)

    def ris(r, locs):
        out = [f"TY  - {TY.get(r.get('type') or '', 'JOUR')}"]
        out.append(f"TI  - {clean(r['title'])}")
        for a in r.get("authors") or []:
            if clean(a):
                out.append(f"AU  - {clean(a)}")
        if r.get("year"):
            out.append(f"PY  - {r['year']}")
        if r.get("source"):
            out.append(f"T2  - {clean(r['source'])}")
        if r.get("doi"):
            out.append(f"DO  - {clean(r['doi'])}")
            out.append(f"UR  - https://doi.org/{clean(r['doi'])}")
        elif r.get("openalex"):
            out.append(f"UR  - {r['openalex']}")
        if r.get("abstract"):
            out.append(f"AB  - {clean(r['abstract'])}")
        kws = []
        for k in (r.get("keywords") or []):
            if clean(k) and clean(k) not in kws:
                kws.append(clean(k))
        notes = []
        for loc in locs:
            tags = [f"InMyco T: {loc['topic']}" if loc["topic"] else None,
                    f"InMyco Q: {short(loc['question'])}",
                    f"InMyco P: {loc['parameter']}"]
            if loc["path"]:
                tags.append(f"InMyco N: {loc['parameter']} / {loc['layer']} / {' / '.join(loc['path'])}")
            for t in tags:
                if t and t not in kws:
                    kws.insert(0, t)
            notes.append(" > ".join(x for x in [loc["topic"], loc["question"], loc["parameter"],
                                                loc["layer"], *loc["path"]] if x))
        for k in kws:
            out.append(f"KW  - {k}")
        if notes:
            out.append("N1  - InMyco map location(s): " + " || ".join(notes))
        cites = f"cited by {r.get('cited') or 0}" + (f"; found via {r['found_by']}" if r.get("found_by") else "")
        out.append(f"N1  - {cites}; source in tool: {clean(r.get('origin'))}")
        out.append("ER  - ")
        return "\n".join(out)

    outdir = ROOT / "citavi"
    outdir.mkdir(exist_ok=True)
    recs = d["records"]
    pinned = [r for r in recs if r["id"] in pins]
    pinned.sort(key=lambda r: (pins[r["id"]][0]["parameter"], -(r.get("cited") or 0)))
    (outdir / "inmyco-pinned.ris").write_text(
        "\n\n".join(ris(r, pins[r["id"]]) for r in pinned) + "\n", encoding="utf-8")
    (outdir / "inmyco-library.ris").write_text(
        "\n\n".join(ris(r, pins.get(r["id"], [])) for r in recs) + "\n", encoding="utf-8")

    with open(outdir / "inmyco-pins.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["topic", "question", "parameter", "layer", "node path",
                    "year", "first author", "title", "doi", "cited"])
        rows = []
        for r in pinned:
            for loc in pins[r["id"]]:
                rows.append([loc["topic"], loc["question"], loc["parameter"], loc["layer"],
                             " / ".join(loc["path"]), r.get("year") or "",
                             (r.get("authors") or [""])[0], clean(r["title"]),
                             r.get("doi") or "", r.get("cited") or 0])
        rows.sort(key=lambda x: x[:5])
        w.writerows(rows)
    orphan = len(d["pins"]) - sum(len(v) for v in pins.values())
    print(f"pinned papers: {len(pinned)} ({sum(len(v) for v in pins.values())} pins"
          f"{f', {orphan} pins point at deleted nodes and were skipped' if orphan else ''})")
    print(f"library: {len(recs)} records")


if __name__ == "__main__":
    main()
