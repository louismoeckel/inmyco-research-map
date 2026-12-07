# InMyco Research Map

Static version of the InMyco research map: research questions → parameters →
five layers (control, observe, outcome, setup, data), with papers pinned to
nodes. Runs entirely in the browser; hosted on GitHub Pages.

## How editing works

- `data/inmyco.json` is the shared state. The page loads it on open.
- Edits autosave to your browser (IndexedDB), not to the repo.
- **Save** downloads `inmyco.json`. Replace `data/inmyco.json` with it and
  commit. That is the only way an edit is published.
- **Reset** discards local edits and reloads the repo version.
- **Open** loads a snapshot file from disk (e.g. a colleague's download).

One editor at a time: pull, edit, save, commit, push. Two people committing
different downloads will overwrite each other; there is no merge.

## OpenAlex

Live search and reference snowballing call api.openalex.org from the browser.
Set your key with the **Key** button; it stays in your browser's
localStorage and is never written into the snapshot.

## Citavi

`citavi/` holds a frozen export (RIS) for Citavi:

- `inmyco-pinned.ris` – papers pinned to the map. Map position is carried as
  keywords (`InMyco T:` topic, `InMyco Q:` question, `InMyco P:` parameter,
  `InMyco N:` parameter / layer / node path) and as a note.
- `inmyco-library.ris` – the whole triage library.
- `inmyco-pins.csv` – one row per pin, for checking.

The **Citavi** button on the site downloads the same pinned-papers RIS from
the current state (unsaved edits included). The files in `citavi/` are rebuilt
automatically by a GitHub Action whenever `data/inmyco.json` changes.

Import in Citavi: *File → Import → Text file (RIS)*. To rebuild by hand after
editing:

    python3 tools/make_citavi.py

## Tools

- `tools/export_snapshot.py <inmyco.db>` – freeze the old server's SQLite
  database into `data/inmyco.json`.
- `tools/make_citavi.py` – build the Citavi files from `data/inmyco.json`.

Run locally: `python3 -m http.server 8000` in this folder, open
http://localhost:8000.
