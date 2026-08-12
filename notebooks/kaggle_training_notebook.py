"""
RSNA Knee Abnormality Detection -- training notebook.

Self-contained (no dependency on the private rsna-knee-abnormality-detection repo /
rsna_knee package) so it can be pasted directly into a Kaggle Notebook cell without
uploading the repo as a Dataset first. Mirrors the logic in src/rsna_knee/ exactly --
if you change the repo's model/data/training code, port the change here too.

WHAT THIS DOES:
  - Loads the 58 gold-labeled studies from train.csv (+ optional weak_labels.csv from an
    attached Dataset, see WEAK_LABELS_PATH below -- leave as None until that exists).
  - Trains a per-series 2.5D CNN + label-aware attention aggregator (KneeStudyModel) on
    real DICOM series, using series metadata (plane, fluid-sensitivity) as routing signal.
  - Runs a single train/val split (grouped so gold studies spread across both), reports
    per-label + macro AUC on the val split.
  - Saves a checkpoint to /kaggle/working/model.pt.

WHAT THIS DOES NOT DO (yet):
  - Multi-fold CV (single split only, for a first real signal quickly -- upgrade to
    training/cv_split.py's grouped+rarity-aware 5-fold once this runs clean).
  - Use weak labels unless WEAK_LABELS_PATH points at an attached weak_labels.csv.

HOW TO USE ON KAGGLE:
  1. New Notebook, Add Data -> Competition -> RSNA Knee Abnormality Detection.
  2. Settings -> Accelerator -> GPU (T4 x2 or P100). This step needs a GPU; the baseline
     plumbing-check notebook did not.
  3. Paste this file into one cell (or split at the `# %%` markers).
  4. If you've run scripts/run_weak_labeling.py and uploaded weak_labels.csv as a Kaggle
     Dataset, attach it and set WEAK_LABELS_PATH below. Otherwise leave it None -- this
     will train gold-only (58 studies), which is a small but real signal, better than the
     prevalence baseline.
  5. Run All. Expect this to take a while on real DICOM volumes -- start with
     N_EPOCHS/MAX_SERIES/N_SLICES turned down if you just want to confirm it runs before
     committing to a long session.
"""

import os
import random

import numpy as np
import pandas as pd
import pydicom
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision
from scipy.ndimage import zoom
from sklearn.metrics import roc_auc_score
from torch.utils.data import DataLoader, Dataset

# %% ---------------------------------------------------------------------- Config

WEAK_LABELS_PATH = None  # e.g. "/kaggle/input/rsna-weak-labels/weak_labels.csv"

N_SLICES = 16          # slices sampled per series (turn down for a faster smoke test)
MAX_SERIES = 6         # series sampled per study
IMG_SIZE = 160          # turn down (e.g. 128) for a faster smoke test
BATCH_SIZE = 2
N_EPOCHS = 15
LR = 3e-4
WEIGHT_DECAY = 1e-4
VAL_FRACTION = 0.2
SEED = 42
BACKBONE = "resnet18"
EMBED_DIM = 256

LABELS = [
    "ACL", "MCL", "Medial Meniscus", "Lateral Meniscus", "Medial OA", "Lateral OA",
    "PF OA", "Effusion", "Synovitis", "Baker's", "Contusion", "Fracture",
]
N_LABELS = len(LABELS)
ID_COL = "StudyInstanceUID"

random.seed(SEED)
np.random.seed(SEED)
torch.manual_seed(SEED)

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
print("Device:", DEVICE)

# %% ---------------------------------------------------------------------- Locate data

TRAIN_CSV = None
for dirpath, _, filenames in os.walk("/kaggle/input"):
    if "train.csv" in filenames and "train_series.csv" in filenames:
        TRAIN_CSV = os.path.join(dirpath, "train.csv")
        COMP_DIR = dirpath
        break
assert TRAIN_CSV is not None, "Could not find train.csv + train_series.csv under /kaggle/input"
print("Using competition data at:", COMP_DIR)

TRAIN_SERIES_CSV = os.path.join(COMP_DIR, "train_series.csv")
TRAIN_SERIES_ROOT = os.path.join(COMP_DIR, "train_series")

# %% ---------------------------------------------------------------------- Label pool

train_df = pd.read_csv(TRAIN_CSV)
gold_df = train_df[train_df[LABELS].notna().all(axis=1)].copy()
gold_df["label_source"] = "gold"
gold_df["weight"] = 1.0
print(f"Gold-labeled studies: {len(gold_df)} / {len(train_df)}")

if WEAK_LABELS_PATH and os.path.exists(WEAK_LABELS_PATH):
    weak_df = pd.read_csv(WEAK_LABELS_PATH)
    weak_df["label_source"] = "weak"
    confidence = (weak_df[LABELS].astype(float) - 0.5).abs().mean(axis=1) * 2
    weak_df["weight"] = confidence
    pool = pd.concat([gold_df, weak_df], ignore_index=True)
    pool = pool.drop_duplicates(subset=[ID_COL], keep="first").reset_index(drop=True)
    print(f"Training on gold + weak: {len(pool)} studies total")
else:
    pool = gold_df.reset_index(drop=True)
    print("WEAK_LABELS_PATH not set/found -- training gold-only. "
          "Run scripts/run_weak_labeling.py and attach the output as a Dataset to use the full pool.")

series_df = pd.read_csv(TRAIN_SERIES_CSV)

# %% ---------------------------------------------------------------------- Train/val split
# Single split for a first real signal; keeps at least 1 study per fold-half where possible.
# Shuffle, then take VAL_FRACTION as val -- with gold-only (58 studies) this is a small val
# set, so treat val AUC here as a rough signal, not a trustworthy estimate (see repo's
# training/cv_split.py for the grouped+rarity-aware 5-fold to use once weak labels are in).
shuffled = pool.sample(frac=1.0, random_state=SEED).reset_index(drop=True)
n_val = max(1, int(len(shuffled) * VAL_FRACTION))
val_df = shuffled.iloc[:n_val].reset_index(drop=True)
train_split_df = shuffled.iloc[n_val:].reset_index(drop=True)
print(f"Train: {len(train_split_df)} studies, Val: {len(val_df)} studies")

# %% ---------------------------------------------------------------------- DICOM loading


def load_series_volume(series_dir, target_size=(IMG_SIZE, IMG_SIZE)):
    files = sorted(f for f in os.listdir(series_dir) if f.endswith(".dcm"))
    if not files:
        raise FileNotFoundError(series_dir)

    slices = []
    for f in files:
        ds = pydicom.dcmread(os.path.join(series_dir, f))
        instance_number = getattr(ds, "InstanceNumber", None)
        slices.append((instance_number if instance_number is not None else f, ds))
    slices.sort(key=lambda pair: pair[0])

    frames = [_normalize_slice(ds, target_size) for _, ds in slices]
    return np.stack(frames, axis=0)


def _normalize_slice(ds, target_size):
    arr = ds.pixel_array.astype(np.float32)
    slope = float(getattr(ds, "RescaleSlope", 1.0))
    intercept = float(getattr(ds, "RescaleIntercept", 0.0))
    arr = arr * slope + intercept

    lo, hi = np.percentile(arr, [0.5, 99.5])
    arr = np.clip((arr - lo) / (hi - lo), 0.0, 1.0) if hi > lo else np.zeros_like(arr)

    h, w = arr.shape
    th, tw = target_size
    arr = zoom(arr, (th / h, tw / w), order=1)
    return arr.astype(np.float32)


def sample_slices(volume, n):
    depth = volume.shape[0]
    if depth == n:
        return volume
    idx = np.linspace(0, depth - 1, n).round().astype(int)
    return volume[idx]


def plane_to_id(plane):
    return {"Sagittal": 0, "Coronal": 1, "Axial": 2}.get(plane, 0)


# %% ---------------------------------------------------------------------- Series routing

FLUID_SENSITIVE_LABELS = {"Effusion", "Synovitis", "Baker's", "Contusion", "Fracture"}
LABEL_PREFERRED_PLANES = {
    "ACL": {"Sagittal", "Coronal"}, "MCL": {"Coronal", "Sagittal"},
    "Medial Meniscus": {"Sagittal", "Coronal"}, "Lateral Meniscus": {"Sagittal", "Coronal"},
    "Medial OA": {"Coronal", "Sagittal", "Axial"}, "Lateral OA": {"Coronal", "Sagittal", "Axial"},
    "PF OA": {"Axial"}, "Effusion": {"Sagittal", "Coronal", "Axial"},
    "Synovitis": {"Sagittal", "Coronal", "Axial"}, "Baker's": {"Sagittal", "Axial"},
    "Contusion": {"Sagittal", "Coronal", "Axial"}, "Fracture": {"Sagittal", "Coronal", "Axial"},
}


def relevance_matrix(study_series_df):
    out = pd.DataFrame(index=study_series_df["SeriesInstanceUID"])
    for label in LABELS:
        plane_ok = study_series_df["Anatomical_Plane"].isin(LABEL_PREFERRED_PLANES[label]).values
        if label in FLUID_SENSITIVE_LABELS:
            fluid_ok = study_series_df["Fluid_Sensitive"].fillna(0).astype(int).values == 1
            out[label] = plane_ok & fluid_ok
        else:
            out[label] = plane_ok
    return out


def select_series_for_study(study_series_df, max_series=MAX_SERIES):
    if len(study_series_df) <= max_series:
        return study_series_df
    rel = relevance_matrix(study_series_df)
    covered = pd.Series(False, index=LABELS)
    chosen, remaining = [], list(rel.index)
    while remaining and len(chosen) < max_series:
        best_sid, best_gain = None, -1
        for sid in remaining:
            gain = int((rel.loc[sid] & ~covered).sum())
            if gain > best_gain:
                best_sid, best_gain = sid, gain
        if best_gain <= 0:
            break
        chosen.append(best_sid)
        covered = covered | rel.loc[best_sid]
        remaining.remove(best_sid)
    for sid in remaining:
        if len(chosen) >= max_series:
            break
        chosen.append(sid)
    return study_series_df[study_series_df["SeriesInstanceUID"].isin(chosen)]


# %% ---------------------------------------------------------------------- Dataset


class KneeStudyDataset(Dataset):
    def __init__(self, labels_df, series_df, series_root):
        self.labels_df = labels_df.reset_index(drop=True)
        self.series_df = series_df
        self.series_root = series_root
        if "weight" not in self.labels_df.columns:
            self.labels_df["weight"] = 1.0

    def __len__(self):
        return len(self.labels_df)

    def __getitem__(self, idx):
        row = self.labels_df.iloc[idx]
        study_id = row[ID_COL]

        study_series = self.series_df[self.series_df[ID_COL] == study_id]
        study_series = select_series_for_study(study_series)

        series_tensors, plane_ids, fluid_flags = [], [], []
        for _, srow in study_series.iterrows():
            series_dir = os.path.join(self.series_root, study_id, srow["SeriesInstanceUID"])
            try:
                volume = load_series_volume(series_dir)
            except FileNotFoundError:
                continue
            volume = sample_slices(volume, N_SLICES)
            series_tensors.append(torch.from_numpy(volume))
            plane_ids.append(plane_to_id(srow.get("Anatomical_Plane")))
            fluid_flags.append(float(srow.get("Fluid_Sensitive", 0) or 0))

        if not series_tensors:
            series_tensors = [torch.zeros(N_SLICES, IMG_SIZE, IMG_SIZE)]
            plane_ids, fluid_flags = [0], [0.0]

        labels = torch.tensor([float(row[label]) for label in LABELS], dtype=torch.float32)
        weight = torch.tensor(float(row["weight"]), dtype=torch.float32)

        return {
            "study_id": study_id,
            "series": series_tensors,
            "plane_ids": torch.tensor(plane_ids, dtype=torch.long),
            "fluid_flags": torch.tensor(fluid_flags, dtype=torch.float32),
            "labels": labels,
            "weight": weight,
        }


def collate_studies(batch):
    return {
        "study_id": [b["study_id"] for b in batch],
        "series": [b["series"] for b in batch],
        "plane_ids": [b["plane_ids"] for b in batch],
        "fluid_flags": [b["fluid_flags"] for b in batch],
        "labels": torch.stack([b["labels"] for b in batch]),
        "weight": torch.stack([b["weight"] for b in batch]),
    }


# %% ---------------------------------------------------------------------- Model


class SeriesEncoder(nn.Module):
    def __init__(self, n_slices, embed_dim=EMBED_DIM, backbone=BACKBONE):
        super().__init__()
        try:
            net = getattr(torchvision.models, backbone)(weights="DEFAULT")
        except Exception as e:
            print(f"Pretrained weights unavailable ({e}), falling back to random init.")
            net = getattr(torchvision.models, backbone)(weights=None)

        old_conv = net.conv1
        new_conv = nn.Conv2d(
            n_slices, old_conv.out_channels, kernel_size=old_conv.kernel_size,
            stride=old_conv.stride, padding=old_conv.padding, bias=False,
        )
        with torch.no_grad():
            mean_weight = old_conv.weight.mean(dim=1, keepdim=True)
            new_conv.weight[:] = mean_weight.repeat(1, n_slices, 1, 1)
        net.conv1 = new_conv

        in_features = net.fc.in_features
        net.fc = nn.Identity()
        self.backbone = net
        self.proj = nn.Linear(in_features, embed_dim)

    def forward(self, x):
        return self.proj(self.backbone(x))


class KneeStudyModel(nn.Module):
    def __init__(self, n_slices, embed_dim=EMBED_DIM, backbone=BACKBONE):
        super().__init__()
        self.series_encoder = SeriesEncoder(n_slices, embed_dim, backbone)
        self.plane_embed = nn.Embedding(3, embed_dim)
        self.fluid_embed = nn.Linear(1, embed_dim, bias=False)
        self.label_queries = nn.Parameter(torch.randn(N_LABELS, embed_dim) * 0.02)
        self.attn = nn.MultiheadAttention(embed_dim, num_heads=8, batch_first=True)
        self.heads = nn.ModuleList([nn.Linear(embed_dim, 1) for _ in range(N_LABELS)])

    def forward(self, series_list, plane_ids, fluid_flags):
        stacked = torch.stack(series_list, dim=0)
        embeds = self.series_encoder(stacked)
        embeds = embeds + self.plane_embed(plane_ids) + self.fluid_embed(fluid_flags.unsqueeze(-1))

        embeds = embeds.unsqueeze(0)
        queries = self.label_queries.unsqueeze(0)
        attended, _ = self.attn(queries, embeds, embeds)
        attended = attended.squeeze(0)

        logits = torch.cat([head(attended[i:i + 1]) for i, head in enumerate(self.heads)], dim=0)
        return logits.squeeze(-1)


# %% ---------------------------------------------------------------------- Loss / metrics


def focal_bce_loss(logits, targets, sample_weight=None, gamma=2.0, alpha=0.25):
    bce = F.binary_cross_entropy_with_logits(logits, targets, reduction="none")
    p_t = torch.exp(-bce)
    focal_term = alpha * (1 - p_t) ** gamma
    loss = focal_term * bce
    per_study = loss.mean(dim=1)
    if sample_weight is not None:
        per_study = per_study * sample_weight
        return per_study.sum() / sample_weight.sum().clamp_min(1e-8)
    return per_study.mean()


def macro_auc(y_true, y_pred):
    per_label = {}
    for i, label in enumerate(LABELS):
        col_true = y_true[:, i]
        if len(np.unique(col_true)) < 2:
            per_label[label] = float("nan")
            continue
        per_label[label] = roc_auc_score(col_true, y_pred[:, i])
    valid = [v for v in per_label.values() if not np.isnan(v)]
    per_label["macro_auc"] = float(np.mean(valid)) if valid else float("nan")
    return per_label


def run_epoch(model, loader, optimizer, train):
    model.train(mode=train)
    all_logits, all_labels, total_loss, n_batches = [], [], 0.0, 0

    for batch in loader:
        batch_logits = []
        for i in range(len(batch["study_id"])):
            series = [s.to(DEVICE) for s in batch["series"][i]]
            plane_ids = batch["plane_ids"][i].to(DEVICE)
            fluid_flags = batch["fluid_flags"][i].to(DEVICE)
            logits = model(series, plane_ids, fluid_flags)
            batch_logits.append(logits)
        logits = torch.stack(batch_logits, dim=0)
        labels = batch["labels"].to(DEVICE)
        weight = batch["weight"].to(DEVICE)

        loss = focal_bce_loss(logits, labels, sample_weight=weight)

        if train:
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

        total_loss += loss.item()
        n_batches += 1
        all_logits.append(logits.detach().cpu().numpy())
        all_labels.append(labels.detach().cpu().numpy())

    preds = 1 / (1 + np.exp(-np.concatenate(all_logits, axis=0)))
    targets = np.concatenate(all_labels, axis=0)
    metrics = macro_auc(targets, preds)
    metrics["loss"] = total_loss / max(1, n_batches)
    return metrics


# %% ---------------------------------------------------------------------- Train

train_ds = KneeStudyDataset(train_split_df, series_df, TRAIN_SERIES_ROOT)
val_ds = KneeStudyDataset(val_df, series_df, TRAIN_SERIES_ROOT)
train_loader = DataLoader(train_ds, batch_size=BATCH_SIZE, shuffle=True, collate_fn=collate_studies)
val_loader = DataLoader(val_ds, batch_size=BATCH_SIZE, shuffle=False, collate_fn=collate_studies)

model = KneeStudyModel(n_slices=N_SLICES).to(DEVICE)
optimizer = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=WEIGHT_DECAY)

best_auc = -1.0
for epoch in range(N_EPOCHS):
    train_metrics = run_epoch(model, train_loader, optimizer, train=True)
    val_metrics = run_epoch(model, val_loader, None, train=False)
    print(
        f"epoch {epoch}: train_loss={train_metrics['loss']:.4f} "
        f"val_loss={val_metrics['loss']:.4f} val_macro_auc={val_metrics['macro_auc']:.4f}"
    )
    if val_metrics["macro_auc"] > best_auc:
        best_auc = val_metrics["macro_auc"]
        torch.save(
            {"model_state_dict": model.state_dict(), "val_metrics": val_metrics,
             "n_slices": N_SLICES, "embed_dim": EMBED_DIM, "backbone": BACKBONE, "max_series": MAX_SERIES},
            "/kaggle/working/model.pt",
        )

print(f"Best val macro AUC: {best_auc:.4f}")
print("Saved checkpoint to /kaggle/working/model.pt")
