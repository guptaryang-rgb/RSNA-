# Strategy

## Why this is a weak-supervision problem, not a modeling problem

98.7% of `train.csv` (4,349 / 4,407) has no label — only a report. Any team that trains
solely on the 58 gold-labeled studies is training on noise; 12 correlated classes with
single-digit positive counts per class in places cannot support a reliable classifier or
even a clean validation split. The single highest-leverage piece of work is turning report
text into trustworthy labels for the other 4,349 studies. Everything else (model
architecture, series routing, augmentation) matters, but matters less than label quality
and quantity.

## Pipeline A: weak labeling (offline, training-time only)

1. Build a strict extraction rubric per label straight from the host's pinned clinical
   criteria (see `src/rsna_knee/labeling/rubric.py`) — e.g. ACL positive requires
   high-grade partial/full tear language, not "signal change" or "degeneration" alone.
2. Send each report to an LLM (commercially hosted APIs are explicitly permitted by the
   host for this use) with the rubric and a forced structured-output schema: 12 labels,
   each `positive | negative | uncertain`, plus a short quote/justification per positive
   call so extraction is auditable.
3. Handle multilingual reports directly — do not pre-filter or transliterate; give the
   model the raw text and let it read Spanish/Greek/Cyrillic natively. Never fall back to
   English regex keyword matching as a silent default (it will confidently mislabel non-
   English reports as negative).
4. Validate extraction against the 58 gold studies: per-label precision/recall/F1. Any
   label where the extractor disagrees badly with gold gets its rubric tightened before
   being trusted on the unlabeled set.
5. Only "uncertain" and disagreement-flagged studies get dropped or down-weighted; the
   rest become weak training labels, ideally with a soft confidence score per label
   (agreement across repeated LLM calls / self-consistency) rather than a hard 0/1, so the
   training loss can down-weight less certain weak labels.

## Pipeline B: image-only inference model

- **Series routing** using `train_series.csv` metadata (`Fluid_Sensitive`,
  `Fat_Suppression`, `Anatomical_Plane`) to route series to the findings they're
  diagnostic for, mirroring host guidance:
  - ACL / menisci → sagittal + coronal
  - PF cartilage/OA → axial
  - Effusion / synovitis / contusion / Baker's → fluid-sensitive sequences
  - OA (all compartments) → any plane, prefer non-fluid-sensitive for cartilage detail
- **Per-series encoder**: 2.5D CNN (stack of N adjacent slices as channels) or a small 3D
  encoder over the series volume, producing a per-series embedding.
- **Study-level aggregation**: attention-pooling across all series embeddings in a study
  (variable series count per study), with a learned gate that lets findings pull more
  weight from the series types most relevant to them (soft version of the routing above,
  learned end-to-end rather than hardcoded).
- **12 independent sigmoid heads**, trained with a per-class-balanced loss (e.g. focal
  loss or class-weighted BCE) since prevalence is imbalanced and the metric is per-class
  macro AUC — a class dominated by negatives should not get washed out.
- **Loss weighting by label source**: gold-label examples get full weight; weak-label
  examples get weight scaled by their extraction confidence.

## Validation strategy

- Group K-fold by `StudyInstanceUID`'s scanner/site signal if identifiable in DICOM
  metadata (see forum note on scanner-grouped CV) to avoid site leakage.
- Stratify folds to keep every gold-labeled study spread across folds if possible; track
  gold-only AUC and weak+gold AUC separately per fold so you can see whether weak labels
  are helping or hurting each specific class.
- Given only 58 gold studies, treat the LB itself as a second, noisy validation signal —
  but don't overfit submission cadence to it (max 5/day, 2 selected as finals).

## Efficiency track

Decide explicitly whether to also produce a fast/light variant (smaller backbone, fewer
series sampled per study, lower resolution) once the main model's AUC ceiling is known.
Efficiency score rewards low runtime relative to `AUC_benchmark - AUC_max`, so it's only
worth chasing after the main-track model's AUC is competitive.

## Compliance notes baked into the pipeline

- Weak-labeling script is never imported by the inference/predict path — enforced by
  keeping it in a separate package (`labeling/`) with no import from `inference/`.
- No external gated-license datasets (MRNet, OAI, etc.) are wired in until the "is
  click-through research-use external data allowed" forum question is resolved by the
  host — see `configs/external_data.yaml` for the placeholder/off-by-default flag.
