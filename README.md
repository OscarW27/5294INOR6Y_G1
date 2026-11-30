# 5294INOR6Y_G1

## Setup

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

## Website

URL: https://oscarw27.github.io/5294INOR6Y_G1/
Ontology:https://oscarw27.github.io/5294INOR6Y_G1/ontology
Ontology viewer: https://oscarw27.github.io/5294INOR6Y_G1/ontology?viewer

The site is built only from `data/labelled_dataset.json` (see `Analysis/` for how it is made):

1. `Analysis/Cleaned/cleaning.ipynb`: source data → `Analysis/Cleaned/runs_min10.json`
2. `Analysis/analysis/RunFocus.ipynb` and `Runningpattern.ipynb`: k-means clustering
3. `Analysis/labelled/labelling.ipynb`: labels + time-series sample → `data/labelled_dataset.json`

```bash
python scripts/build_site_data.py   # data/labelled_dataset.json -> site/data/*.csv
python -m http.server 8000 -d site
node tests/kpi_checks.js            # dashboard KPI checks
```