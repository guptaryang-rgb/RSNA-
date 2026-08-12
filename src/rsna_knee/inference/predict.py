"""Kaggle-notebook-compatible inference entrypoint.

Hard requirements this module is written to satisfy:
  - no internet access at run time (no downloads here -- weights must be pre-attached as
    a Kaggle Dataset input)
  - no dependency on report text (test set has no Report column)
  - <= 9 hours runtime on the ~1,300 hidden test studies
  - writes exactly `submission.csv` with the exact header from the sample submission
"""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import torch

from rsna_knee.constants import ID_COLUMN, LABELS
from rsna_knee.data.dataset import KneeStudyDataset
from rsna_knee.models.study_model import KneeStudyModel

assert "labeling" not in __file__, "inference must never import from rsna_knee.labeling"


@torch.no_grad()
def predict(
    test_csv: Path,
    test_series_csv: Path,
    test_series_root: Path,
    checkpoint_path: Path,
    out_path: Path,
    n_slices: int = 24,
    max_series: int = 6,
    device: str | None = None,
) -> pd.DataFrame:
    device = torch.device(device or ("cuda" if torch.cuda.is_available() else "cpu"))

    test_df = pd.read_csv(test_csv)
    series_df = pd.read_csv(test_series_csv)

    # Dummy label columns -- unused at inference, just satisfies the Dataset interface.
    dummy_labels = test_df[[ID_COLUMN]].copy()
    for label in LABELS:
        dummy_labels[label] = 0.0

    dataset = KneeStudyDataset(
        labels_df=dummy_labels,
        series_df=series_df,
        series_root=test_series_root,
        max_series=max_series,
        train=False,
    )

    model = KneeStudyModel(n_slices=n_slices)
    state = torch.load(checkpoint_path, map_location=device)
    model.load_state_dict(state["model_state_dict"] if "model_state_dict" in state else state)
    model.to(device)
    model.eval()

    rows = []
    for i in range(len(dataset)):
        item = dataset[i]
        series = [s.to(device) for s in item["series"]]
        plane_ids = item["plane_ids"].to(device)
        fluid_flags = item["fluid_flags"].to(device)
        logits = model(series, plane_ids, fluid_flags)
        probs = torch.sigmoid(logits).cpu().numpy()
        rows.append({ID_COLUMN: item["study_id"], **{label: float(p) for label, p in zip(LABELS, probs)}})

    submission = pd.DataFrame(rows, columns=[ID_COLUMN] + LABELS)

    # Any studies missing from predictions (e.g. no readable series) fall back to 0.5
    # per label so the row is never dropped from submission.csv.
    missing = set(test_df[ID_COLUMN]) - set(submission[ID_COLUMN])
    if missing:
        fallback = pd.DataFrame(
            [{ID_COLUMN: sid, **{label: 0.5 for label in LABELS}} for sid in missing]
        )
        submission = pd.concat([submission, fallback], ignore_index=True)

    submission = submission.set_index(ID_COLUMN).loc[test_df[ID_COLUMN]].reset_index()
    submission.to_csv(out_path, index=False)
    return submission
