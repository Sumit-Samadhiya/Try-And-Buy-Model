# DoorDrape Reel Studio (`reel_studio/`)

DoorDrape website (`sevenshades` / `sevenshadesfrontend`) se **100% alag standalone Reel workspace**.

## 2-Stage Workflow (Script Approval ke Bina 1 Credit Bhi Kharch Nahi Hoga)

### Step 1: WhatsApp Config (Sirf 1 Baar)
`reel_studio/.env.example` ko `reel_studio/.env` me copy karke `WHATSAPP_SERVICE_API_KEY` aur apna `REEL_RECIPIENT_PHONE` daalein.

### Step 2: Naya Script Draft Banayein (`WAITING_SCRIPT_APPROVAL`)
- **AI Hook ke saath:**
  ```bash
  python reel_studio/scripts/create_job.py --hook "Online kapde size me fail? Ab 15 min ghar pe try karo!"
  ```
- **Ya apni Manual Script ke saath (`|` se 3 clips alag karein):**
  ```bash
  python reel_studio/scripts/create_job.py --manual-script "Size ka confusion? | 3 outfits ghar pe try karo | Sirf pasand aaya hua pay karo · DoorDrape.com"
  ```
Isse `reel_studio/jobs/<job_id>/reel_plan.json` banega (character lock + 3 Google Flow prompts + caption + estimated credits).

### Step 3: Script Approve Karein (Yahin Chat ya Command se)
```bash
python reel_studio/scripts/approve_job.py --job <job_id> --action approve
```

### Step 4: Google Flow Clips Save Karein → Merge → WhatsApp Par Bhejein
Google Flow se same `anchor.png` use karke 2–3 clips (`clip1.mp4`, `clip2.mp4`, `clip3.mp4`) `reel_studio/jobs/<job_id>/clips/` me save karein (ya Antigravity Automation se run karein), phir:
```bash
node reel_studio/merge_reel.js --job <job_id>
node reel_studio/send_whatsapp_reel.js --job <job_id>
```
Final `1080x1920` `.mp4` + ready Instagram caption seedha aapke WhatsApp par aa jayega!
