# GymBuddy ML: predict your reps on the next set

A learning project on your own training log. The notebook predicts how many reps you'll get on a set
before you do it, and checks whether that beats the simple rule "same as last time".

| File | What it is |
|---|---|
| `export_sets.sql` | Pulls every weight x reps set from Supabase, one row per set. Read-only. |
| `01_predict_reps.ipynb` | The notebook: features, a time-based split, baselines, two models, what mattered. |
| `make_fake_data.py` | Makes a fake `sets.csv` with the same columns, to try the notebook without real data. |

Your data never goes in git: `.gitignore` keeps every `.csv` out.

## 1. Export your sets

1. Supabase dashboard → the **ironlog** project → **SQL Editor** → **New query**.
2. Paste `export_sets.sql`, put your sign-in email on the line marked `EMAIL`, and **Run**.
3. **Download CSV** under the results and name it `sets.csv`.

As of December 2026 that's about 680 sets from 37 workouts. Set times (`logged_at_ms`) exist for about half
of them, since the app started recording them partway through. The notebook handles the gaps.

## 2. Open the notebook

**Google Colab** (nothing to install): go to colab.research.google.com → **File → Upload notebook** →
`01_predict_reps.ipynb`. The first code cell asks you to upload `sets.csv`.

**On your Mac** instead:

```bash
cd ml && pip install -r requirements.txt && jupyter notebook 01_predict_reps.ipynb
```

with `sets.csv` in the same folder. No data yet? `python make_fake_data.py` writes a fake one.

## 3. Run it, then take over

Run the cells top to bottom. They build features (exercise order from the set times is the worked example),
split by time, score the baselines and train linear regression and gradient boosting. The **Your turn**
section at the end lists what to try next, in order.

To learn the ideas alongside: Kaggle Learn's free *Intro to Machine Learning* and *Intermediate Machine
Learning* courses cover the same steps (splits, MAE, missing values, gradient boosting) in a few hours.
