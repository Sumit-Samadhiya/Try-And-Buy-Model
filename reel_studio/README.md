# DoorDrape Reel Studio (`reel_studio/`)

DoorDrape storefront se **100% alag standalone Reel workspace**, already connected to WhatsApp **`8840476647`**.

## Roz Kaise Use Karna Hai (Super Simple 4-Step Flow)

### Step 1: Script Draft Banwayein (Yahin Chat Me Ya CLI Se)
- Mujhse yahan chat me bolo: *"Naya Reel script banao"* (ya apni khud ki script de do), ya **Automations Dashboard** me **`DoorDrape Reel Studio`** par **Run Now** click karo.
- Ya direct command chalao:
  ```bash
  python reel_studio/scripts/create_job.py --hook "Online kapde size me fail? Ab 15 min ghar pe try karo!"
  ```
  *(Manual 3-beat script dene ke liye:)*
  ```bash
  python reel_studio/scripts/create_job.py --manual-script "Beat 1 | Beat 2 | Beat 3"
  ```
Isse `reel_studio/jobs/<job_id>/reel_plan.json` banega (**0 Flow credits kharch**).

### Step 2: Script Approve Karein
Script aur 3 clip prompts padhkar approve karein:
```bash
python reel_studio/scripts/approve_job.py --job <job_id> --action approve
```

### Step 3: Google Flow Me Same Character + Outfit Se 2-3 Clips Banayein
1. `reel_plan.json` ke `master_anchor_prompt` se **1 Master Anchor Image** (`anchor.png`) banayein (ya real DoorDrape product photo use karein).
2. Har clip (`clip1.mp4`, `clip2.mp4`, `clip3.mp4`) ke liye Google Flow me **same `anchor.png` Ingredients me daalkar** `flow_prompt` paste karein (taaki face, hair, aur outfit bilkul na badle!).
3. Downloaded clips ko `reel_studio/jobs/<job_id>/clips/` me `clip1.mp4`, `clip2.mp4`, `clip3.mp4` naam se save karein.

### Step 4: Auto Merge + Captions + WhatsApp `8840476647` Par Bhejein
```bash
node reel_studio/merge_reel.js --job <job_id>
node reel_studio/send_whatsapp_reel.js --job <job_id>
```
Final `1080x1920` `.mp4` Reel (Hinglish captions + `DoorDrape.com` CTA banner ke saath) aur ready Instagram caption seedha **8840476647** par aa jayega!
