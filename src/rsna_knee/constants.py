"""Shared constants for the RSNA Knee Abnormality Detection pipeline."""

# Order matters: this is the exact column order required in submission.csv.
LABELS = [
    "ACL",
    "MCL",
    "Medial Meniscus",
    "Lateral Meniscus",
    "Medial OA",
    "Lateral OA",
    "PF OA",
    "Effusion",
    "Synovitis",
    "Baker's",
    "Contusion",
    "Fracture",
]

N_LABELS = len(LABELS)

ANATOMICAL_PLANES = ["Sagittal", "Coronal", "Axial"]

ID_COLUMN = "StudyInstanceUID"
SERIES_ID_COLUMN = "SeriesInstanceUID"
REPORT_COLUMN = "Report"

# Which anatomical planes are diagnostically useful per label (host clinical guidance:
# cruciate ligaments/menisci best on sagittal+coronal, patellofemoral cartilage on axial;
# everything else is plane-agnostic so all planes are allowed).
LABEL_PREFERRED_PLANES = {
    "ACL": {"Sagittal", "Coronal"},
    "MCL": {"Coronal", "Sagittal"},
    "Medial Meniscus": {"Sagittal", "Coronal"},
    "Lateral Meniscus": {"Sagittal", "Coronal"},
    "Medial OA": {"Coronal", "Sagittal", "Axial"},
    "Lateral OA": {"Coronal", "Sagittal", "Axial"},
    "PF OA": {"Axial"},
    "Effusion": {"Sagittal", "Coronal", "Axial"},
    "Synovitis": {"Sagittal", "Coronal", "Axial"},
    "Baker's": {"Sagittal", "Axial"},
    "Contusion": {"Sagittal", "Coronal", "Axial"},
    "Fracture": {"Sagittal", "Coronal", "Axial"},
}

# Labels best detected on fluid-sensitive sequences (T2/PD/STIR-type), per host guidance.
FLUID_SENSITIVE_LABELS = {
    "Effusion",
    "Synovitis",
    "Baker's",
    "Contusion",
    "Fracture",
}
