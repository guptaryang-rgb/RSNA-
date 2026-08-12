"""Clinical extraction rubric for weak-labeling report text.

Transcribed directly from the host's pinned "AI Challenge Overview" post so the LLM
extraction prompt matches the same criteria the two MSK radiologists used to produce the
58 gold labels. Ambiguous/borderline findings should be graded negative (favors
specificity) -- that bias is intentional and should be preserved in extraction, not
"corrected" toward higher recall.
"""

from rsna_knee.constants import LABELS

RUBRIC = {
    "ACL": (
        "Positive only for a high-grade partial or full-thickness tear: complete "
        "discontinuity of fibers, or more than 50% of fibers disrupted. Mild signal "
        "change or degeneration without discontinuity is NEGATIVE."
    ),
    "MCL": (
        "Positive only for a high-grade partial or complete ACUTE tear with disrupted "
        "fibers plus edema. Low-grade sprains and chronic/remote changes are NEGATIVE."
    ),
    "Medial Meniscus": (
        "Positive for abnormal signal definitely contacting the meniscal surface on 2 or "
        "more images, or a morphologic abnormality (truncated, diminutive, or displaced "
        "fragment). Intrasubstance degeneration that does not reach the articular surface "
        "is NEGATIVE."
    ),
    "Lateral Meniscus": (
        "Same criteria as Medial Meniscus, applied to the lateral meniscus."
    ),
    "Medial OA": (
        "Positive for a moderate-to-large area (roughly >=1cm) of high-grade cartilage "
        "loss (more than 50% thickness loss) in the medial tibiofemoral compartment, with "
        "or without subchondral marrow changes."
    ),
    "Lateral OA": (
        "Same criteria as Medial OA, applied to the lateral tibiofemoral compartment."
    ),
    "PF OA": (
        "Same criteria as Medial OA, applied to the patellofemoral compartment."
    ),
    "Effusion": "Positive for a moderate or large amount of joint fluid. Trace/small fluid is NEGATIVE.",
    "Synovitis": "Positive for inflammation or thickening of the synovial lining.",
    "Baker's": (
        "Positive for a moderate or large fluid collection in the characteristic "
        "popliteal (posterior knee) location."
    ),
    "Contusion": (
        "Positive for bone marrow edema-like signal consistent with an impact injury, "
        "with NO discrete fracture line. If a fracture line is present, classify as "
        "Fracture instead (the two are not mutually exclusive if both are described)."
    ),
    "Fracture": "Positive for an acute cortical break or visible fracture line.",
}

assert set(RUBRIC.keys()) == set(LABELS), "Rubric must cover exactly the 12 competition labels"

GLOBAL_INSTRUCTIONS = """\
You are assisting with structured data extraction from knee MRI radiology reports for a \
research competition. Reports may be written in any language (English, Spanish, Greek, \
Cyrillic-script languages, or a mix) -- read and reason in the report's original language, \
do not rely on English keyword matching, and do not skip or default-negative a report just \
because it is not in English.

For each of the 12 findings below, decide POSITIVE, NEGATIVE, or UNCERTAIN strictly based \
on the report text and the clinical criteria given. If the report does not mention a \
finding at all, or the language is ambiguous/borderline, prefer NEGATIVE over POSITIVE \
(the reference radiologists graded ambiguous findings as negative -- favor specificity). \
Use UNCERTAIN only when the report is genuinely contradictory or you cannot tell if the \
described severity meets the positive threshold.

For every POSITIVE call, include a short verbatim quote (in the report's original \
language) that justifies it, so the call can be audited.
"""


def build_prompt(report_text: str) -> str:
    criteria_block = "\n".join(f"- {label}: {desc}" for label, desc in RUBRIC.items())
    return (
        f"{GLOBAL_INSTRUCTIONS}\n\nCriteria:\n{criteria_block}\n\n"
        f"Report:\n\"\"\"\n{report_text}\n\"\"\"\n"
    )
