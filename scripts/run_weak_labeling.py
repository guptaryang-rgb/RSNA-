#!/usr/bin/env python
"""Weak-label the report-only studies in train.csv using an LLM.

Runs OFFLINE / during development only -- never invoked from the submission notebook.
Writes a CSV with StudyInstanceUID + 12 soft label scores + a `label_source` column, and
a JSONL audit log with the raw calls/quotes per study for manual spot-checking.

Usage:
    python scripts/run_weak_labeling.py --train-csv data/train.csv \
        --out data/weak_labels.csv --audit-out data/weak_labels_audit.jsonl \
        --provider anthropic --n-samples 3
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd
from tqdm import tqdm

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from rsna_knee.constants import ID_COLUMN, LABELS, REPORT_COLUMN
from rsna_knee.labeling.extract import dump_audit_row, extract_labels_for_report, result_to_row
from rsna_knee.labeling.schema import label_extraction_json_schema


def build_client(provider: str, model: str):
    if provider == "anthropic":
        import anthropic

        client = anthropic.Anthropic()

        class _AnthropicClient:
            def extract(self, prompt: str, json_schema: dict) -> dict:
                tool = {
                    "name": "record_labels",
                    "description": "Record the 12-label extraction result.",
                    "input_schema": json_schema,
                }
                resp = client.messages.create(
                    model=model,
                    max_tokens=2048,
                    tools=[tool],
                    tool_choice={"type": "tool", "name": "record_labels"},
                    messages=[{"role": "user", "content": prompt}],
                )
                for block in resp.content:
                    if block.type == "tool_use":
                        return block.input
                raise RuntimeError("No tool_use block in response")

        return _AnthropicClient()

    raise ValueError(f"Unknown provider: {provider}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--train-csv", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--audit-out", type=Path, default=None)
    parser.add_argument("--provider", default="anthropic")
    parser.add_argument("--model", default="claude-sonnet-5")
    parser.add_argument("--n-samples", type=int, default=3, help="self-consistency samples per report")
    parser.add_argument("--limit", type=int, default=None, help="cap number of reports processed (debugging)")
    args = parser.parse_args()

    train_df = pd.read_csv(args.train_csv)
    unlabeled = train_df[train_df[LABELS].isna().all(axis=1)]
    if args.limit:
        unlabeled = unlabeled.head(args.limit)

    print(f"Weak-labeling {len(unlabeled)} report-only studies (of {len(train_df)} total)")

    client = build_client(args.provider, args.model)
    _ = label_extraction_json_schema()  # sanity: importable/constructible

    rows, audit_lines = [], []
    for _, row in tqdm(unlabeled.iterrows(), total=len(unlabeled)):
        report_text = row.get(REPORT_COLUMN, "")
        if not isinstance(report_text, str) or not report_text.strip():
            continue
        result = extract_labels_for_report(row[ID_COLUMN], report_text, client, n_samples=args.n_samples)
        out_row = result_to_row(result)
        out_row["label_source"] = "weak"
        rows.append(out_row)
        audit_lines.append(dump_audit_row(result))

    out_df = pd.DataFrame(rows)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    out_df.to_csv(args.out, index=False)
    print(f"Wrote {len(out_df)} weak-labeled rows to {args.out}")

    if args.audit_out:
        args.audit_out.parent.mkdir(parents=True, exist_ok=True)
        args.audit_out.write_text("\n".join(audit_lines), encoding="utf-8")
        print(f"Wrote audit log to {args.audit_out}")


if __name__ == "__main__":
    main()
