#!/usr/bin/env python3
"""Create a character-locked DoorDrape Reel job awaiting user script approval."""
import argparse
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
LOCKS_DIR = BASE_DIR / "character_locks"
JOBS_DIR = BASE_DIR / "jobs"
IG_REEL_DIR = Path(os.path.expanduser("~")) / ".gemini" / "config" / "plugins" / "instagram-agent" / "skills" / "ig-reel"

DEFAULT_CLIPS = [
    {
        "clip_index": 1,
        "filename": "clip1.mp4",
        "duration_sec": 5,
        "beat_label": "HOOK (0-5s)",
        "caption_text": "Online kapde size me fail? Pehle 15 min ghar pe try karo!",
        "camera_action": "Medium close-up near apartment main door opening to receive an emerald-green DoorDrape garment delivery bag, excited natural reaction, smooth handheld motion, no text in video",
    },
    {
        "clip_index": 2,
        "filename": "clip2.mp4",
        "duration_sec": 6,
        "beat_label": "TRY-ON (5-11s)",
        "caption_text": "2-3 sizes mangwao, mirror me fit & fabric khud check karo",
        "camera_action": "Full-to-three-quarter mirror shot in the exact same sunlit living room, same woman wearing the locked emerald-sage kurta co-ord set turning slightly to check fit and drape in full-length mirror, crisp realistic fabric movement, no text in video",
    },
    {
        "clip_index": 3,
        "filename": "clip3.mp4",
        "duration_sec": 5,
        "beat_label": "PAYOFF & CTA (11-16s)",
        "caption_text": "Sirf pasand aaya hua rakho · Baaki turant wapas · DoorDrape.com",
        "camera_action": "Warm confident smile towards camera in the exact same living room holding one crisp folded DoorDrape bag neatly, soft morning window light, smooth slight push-in, no text in video",
    },
]


def load_character_lock(lock_name: str) -> dict:
    lock_path = LOCKS_DIR / f"{lock_name}.json"
    if not lock_path.exists():
        raise FileNotFoundError(f"Character lock '{lock_name}' not found at {lock_path}")
    return json.loads(lock_path.read_text(encoding="utf-8"))


def score_hook_if_available(hook_text: str) -> dict:
    hookscore = IG_REEL_DIR / "hookscore.py"
    if not hookscore.exists() or not hook_text.strip():
        return {"tool": "unavailable", "raw": ""}
    try:
        res = subprocess.run(
            [sys.executable, str(hookscore), "--hook", hook_text],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        return {"tool": "hookscore.py", "raw": (res.stdout or res.stderr).strip()}
    except Exception as exc:
        return {"tool": "hookscore.py", "error": str(exc)}


def build_locked_prompt(lock: dict, camera_action: str, anchor_ref: str) -> str:
    return (
        f"[USE ANCHOR REFERENCE IMAGE: {anchor_ref} FOR EXACT FACE, HAIR & OUTFIT CONTINUITY]\n"
        f"CHARACTER LOCK: {lock['character_lock']}.\n"
        f"OUTFIT LOCK: {lock['outfit_lock']}.\n"
        f"SETTING LOCK: {lock['setting_lock']}.\n"
        f"CAMERA & STYLE: {lock['camera_style']}.\n"
        f"SCENE ACTION: {camera_action}."
    )


def main():
    parser = argparse.ArgumentParser(description="Create a Reel job (Stage 1: Script Approval Required).")
    parser.add_argument("--title", default="Doorstep 15-Min Try & Buy Fashion Reel")
    parser.add_argument("--lock", default="default-doorstep-model")
    parser.add_argument("--hook", default="Online order me galat size ka dar? Ab 15 min ghar pe try karke hi pay karo!")
    parser.add_argument("--manual-script", default="", help="Optional full manual Hinglish script lines separated by '|'")
    parser.add_argument("--clips-json", default="", help="Optional path to JSON file defining 2-3 custom clips")
    parser.add_argument("--credits-per-clip", type=int, default=20, help="Estimated Google Flow credits per generated clip")
    parser.add_argument("--min-credit-reserve", type=int, default=200, help="Hard safety reserve of Flow credits")
    parser.add_argument("--job-id", default="", help="Optional custom job folder id")
    args = parser.parse_args()

    lock = load_character_lock(args.lock)
    job_id = args.job_id.strip() or f"reel_{datetime.now().strftime('%Y%m%d_%H%M%S')}"
    job_dir = JOBS_DIR / job_id
    clips_dir = job_dir / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)

    if args.clips_json:
        clips = json.loads(Path(args.clips_json).read_text(encoding="utf-8"))
    else:
        clips = [dict(c) for c in DEFAULT_CLIPS]
        if args.manual_script.strip():
            lines = [ln.strip() for ln in args.manual_script.split("|") if ln.strip()]
            for idx, clip in enumerate(clips):
                if idx < len(lines):
                    clip["caption_text"] = lines[idx]

    anchor_name = "anchor.png"
    master_anchor_prompt = (
        f"Photorealistic 9:16 vertical full-body portrait photo. "
        f"CHARACTER: {lock['character_lock']}. "
        f"OUTFIT: {lock['outfit_lock']}. "
        f"SETTING: {lock['setting_lock']}. "
        f"Natural daylight, sharp focus, zero text, zero watermarks."
    )

    locked_clips = []
    for c in clips:
        locked_clips.append({
            **c,
            "flow_prompt": build_locked_prompt(lock, c["camera_action"], anchor_name),
        })

    estimated_credits = len(locked_clips) * max(1, args.credits_per_clip)
    hook_eval = score_hook_if_available(args.hook)

    caption_lines = [
        f"{args.hook}",
        "",
        "DoorDrape par trending outfits multiple sizes me order karo — 15 minute ghar pe try karo, pasand aaye tabhi Cash ya UPI se pay karo.",
        "",
        "Order now: https://doordrape.com",
        "#DoorDrape #TryBeforeYouBuy #DoorstepTrial #IndianFashion #SmartShopping",
    ]

    plan = {
        "job_id": job_id,
        "status": "WAITING_SCRIPT_APPROVAL",
        "created_at": datetime.now().isoformat(),
        "approved_at": None,
        "edit_notes": [],
        "title": args.title,
        "hook": args.hook,
        "hook_score": hook_eval,
        "manual_script_used": bool(args.manual_script.strip()),
        "character_lock_id": args.lock,
        "character_lock": lock,
        "anchor_image": anchor_name,
        "master_anchor_prompt": master_anchor_prompt,
        "clips": locked_clips,
        "cta_text": "15 Min Ghar Pe Try Karo · DoorDrape.com",
        "instagram_caption": "\n".join(caption_lines),
        "credit_budget": {
            "estimated_credits": estimated_credits,
            "credits_per_clip": args.credits_per_clip,
            "min_credit_reserve": args.min_credit_reserve,
            "max_retries_per_clip": 1,
        },
        "output_video": str(BASE_DIR / "output" / f"{job_id}.mp4"),
    }

    plan_path = job_dir / "reel_plan.json"
    plan_path.write_text(json.dumps(plan, indent=2, ensure_ascii=False), encoding="utf-8")

    print(json.dumps({
        "ok": True,
        "job_id": job_id,
        "status": plan["status"],
        "plan_path": str(plan_path),
        "clips_dir": str(clips_dir),
        "estimated_credits": estimated_credits,
        "min_credit_reserve": args.min_credit_reserve,
    }, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
