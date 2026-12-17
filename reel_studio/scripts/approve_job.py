#!/usr/bin/env python3
"""Approve or request edits on a Reel job before spending Google Flow credits."""
import argparse
import json
from datetime import datetime
from pathlib import Path

JOBS_DIR = Path(__file__).resolve().parent.parent / "jobs"


def find_target_plan(job_id: str) -> Path:
    if job_id:
        p = JOBS_DIR / job_id / "reel_plan.json"
        if not p.exists():
            raise FileNotFoundError(f"Job '{job_id}' not found at {p}")
        return p
    plans = sorted(JOBS_DIR.glob("*/reel_plan.json"), key=lambda x: x.stat().st_mtime, reverse=True)
    if not plans:
        raise FileNotFoundError("No Reel jobs found in reel_studio/jobs/")
    return plans[0]


def main():
    parser = argparse.ArgumentParser(description="Approve or edit-request a Reel job.")
    parser.add_argument("--job", default="", help="Job ID (defaults to latest job)")
    parser.add_argument("--action", choices=["approve", "edit"], default="approve")
    parser.add_argument("--note", default="", help="Optional approval or edit note")
    args = parser.parse_args()

    plan_path = find_target_plan(args.job.strip())
    plan = json.loads(plan_path.read_text(encoding="utf-8"))

    if args.action == "approve":
        plan["status"] = "APPROVED"
        plan["approved_at"] = datetime.now().isoformat()
        if args.note.strip():
            plan["edit_notes"].append({"type": "approval_note", "note": args.note.strip(), "at": datetime.now().isoformat()})
    else:
        plan["status"] = "EDIT_REQUESTED"
        plan["approved_at"] = None
        plan["edit_notes"].append({"type": "edit_requested", "note": args.note.strip() or "Revision requested", "at": datetime.now().isoformat()})

    plan_path.write_text(json.dumps(plan, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"ok": True, "job_id": plan["job_id"], "status": plan["status"], "plan_path": str(plan_path)}, indent=2))


if __name__ == "__main__":
    main()
