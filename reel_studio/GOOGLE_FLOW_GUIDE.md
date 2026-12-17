# Google Flow (`/create-tool`) & Character Lock Setup Guide

Is guide se aapke **1,000+ monthly Google Flow credits** waste nahi honge aur Clip 1, Clip 2, Clip 3 me **same face, same kapde, aur same room** lock rahega.

---

## Rule 1: Character & Outfit Consistency (Face/Kapde Nahi Badlenge)
1. **Master Anchor Image Banayein (1 baar per Reel):**
   - Ya to DoorDrape catalog ka asli outfit photo use karein, YA Google Flow me `reel_plan.json` ke `master_anchor_prompt` se **pehle sirf 1 image** generate karein aur `reel_studio/jobs/<job_id>/anchor.png` save karein.
2. **Ingredients / Frames-to-Video Use Karein (Text-Only Video Mat Chalao):**
   - Clip 1, Clip 2, aur Clip 3 teeno banate waqt **exact same `anchor.png`** ko Google Flow ke *Ingredients / Start Frame* slot me lagayein.
   - `reel_plan.json` har clip ke liye `flow_prompt` automatic generate karta hai jisme `[CHARACTER LOCK]`, `[OUTFIT LOCK]`, aur `[SETTING LOCK]` same rehta hai — sirf action change hota hai.
3. **Text / Logo Flow me Mat Lagwana:**
   - Prompts ke end me hamesha `"no text in video"` rakhein. Hinglish captions aur `DoorDrape.com` banner `merge_reel.js` locally **0 credits** me lagata hai.

---

## Rule 2: Google Flow `/create-tool` Preset Setup (Optional Time Saver)
Jo tab aapne khola hai (`flow.google.com/.../create-tool`), usme ek reusable tool save kar sakte hain:
- **Tool Name:** `DoorDrape Try-On Reel Clip (9:16)`
- **Aspect Ratio:** `9:16 Vertical`
- **Model Preset:** Prototyping ke liye **Veo Fast** (kam credits), final hero shot ke liye standard preset.
- **Prompt Template:**
  ```text
  [USE LOCKED ANCHOR REFERENCE IMAGE FOR EXACT FACE, HAIR & OUTFIT]
  Same 24-year-old Indian woman, sunlit modern Indian apartment living room with wooden full-length mirror, handheld realistic 9:16 smartphone aesthetic, crisp fabric texture, NO text overlays, NO watermarks.
  Action: {{scene_action}}
  ```

---

## Rule 3: 1,000+ Credits Safety Rules
- **Weekly Budget:** Max `200 credits/week` (~3 Reels/week, 12 Reels/month).
- **Hard Stop:** Agar Google Flow me credits `< 200` bachein to naya batch mat chalao — WhatsApp par alert bhejo.
- **Max 3 Clips + Max 1 Retry:** Ek Reel me max 3 chhoti clips (5–6s each) aur max 1 retry per clip.
