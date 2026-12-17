#!/usr/bin/env node
/**
 * DoorDrape Reel Studio — Send Final Edited Reel MP4 + Caption to WhatsApp
 */
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

function loadLocalEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

async function main() {
  loadLocalEnv(path.join(__dirname, '.env'));
  const args = parseArgs(process.argv);
  const jobId = args.job;
  if (!jobId) {
    console.error('Usage: node send_whatsapp_reel.js --job <job_id> [--to <phone>] [--dry-run]');
    process.exit(1);
  }

  const planPath = path.join(__dirname, 'jobs', jobId, 'reel_plan.json');
  if (!fs.existsSync(planPath)) {
    console.error(`Reel plan not found: ${planPath}`);
    process.exit(1);
  }
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const videoPath = args.video || plan.output_video || path.join(__dirname, 'output', `${jobId}.mp4`);
  if (!fs.existsSync(videoPath)) {
    console.error(`Rendered video not found: ${videoPath}`);
    process.exit(1);
  }

  const buf = fs.readFileSync(videoPath);
  if (buf.length > 16 * 1024 * 1024) {
    console.error(`Video exceeds 16MB WhatsApp limit (${(buf.length / 1048576).toFixed(2)} MB).`);
    process.exit(1);
  }

  const phone = args.to || process.env.REEL_RECIPIENT_PHONE || '8840476647';
  const serviceUrl = (process.env.WHATSAPP_SERVICE_URL || 'https://doordrape-whatsapp.onrender.com').replace(/\/+$/, '');
  const apiKey = (process.env.WHATSAPP_SERVICE_API_KEY || '').trim();
  const caption = `*DoorDrape Reel Ready: ${plan.title}*\n\n${plan.instagram_caption}`;

  if (args['dry-run']) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          phone,
          serviceUrl,
          videoPath,
          bytes: buf.length,
          hasApiKey: Boolean(apiKey),
          captionPreview: caption.slice(0, 180),
        },
        null,
        2
      )
    );
    return;
  }

  if (!apiKey) {
    console.error('Missing WHATSAPP_SERVICE_API_KEY in reel_studio/.env or environment.');
    process.exit(1);
  }

  const resp = await fetch(`${serviceUrl}/send-media`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      phone,
      caption,
      mediaBase64: buf.toString('base64'),
      fileName: `${jobId}.mp4`,
      mimetype: 'video/mp4',
    }),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.success) {
    console.error('Failed to send WhatsApp Reel:', resp.status, data);
    process.exit(1);
  }

  plan.status = 'SENT_TO_WHATSAPP';
  plan.sent_at = new Date().toISOString();
  plan.sent_to = phone;
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');

  console.log(JSON.stringify({ ok: true, status: plan.status, phone, response: data }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
