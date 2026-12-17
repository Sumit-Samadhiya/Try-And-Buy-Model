#!/usr/bin/env node
/**
 * DoorDrape Reel Studio — Send Final Edited Reel MP4 + Caption to WhatsApp
 * Supports either:
 *   1) Direct WhatsApp microservice via WHATSAPP_SERVICE_API_KEY + WHATSAPP_SERVICE_URL
 *   2) DoorDrape Admin API via REEL_BACKEND_URL + ADMIN_EMAIL + ADMIN_PASSWORD (Bearer JWT)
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

async function sendDirect({ serviceUrl, apiKey, phone, caption, buf, fileName }) {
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
      fileName,
      mimetype: 'video/mp4',
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.success) {
    throw new Error(`Direct WhatsApp send failed (${resp.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function sendViaAdminBackend({ backendUrl, adminEmail, adminPassword, phone, caption, buf, fileName }) {
  // 1. Acquire CSRF cookie & token
  const csrfResp = await fetch(`${backendUrl}/api/auth_csrf`, { method: 'GET' });
  const csrfJson = await csrfResp.json().catch(() => ({}));
  const setCookies = typeof csrfResp.headers.getSetCookie === 'function'
    ? csrfResp.headers.getSetCookie()
    : [csrfResp.headers.get('set-cookie')].filter(Boolean);
  let csrfCookie = csrfJson.csrfToken || '';
  const cookiePairs = [];
  for (const raw of setCookies) {
    const first = raw.split(';')[0].trim();
    if (first) cookiePairs.push(first);
    if (first.startsWith('csrftoken=')) {
      csrfCookie = first.slice('csrftoken='.length);
    }
  }
  if (!csrfCookie) {
    throw new Error('Failed to retrieve CSRF token from DoorDrape backend.');
  }

  // 2. Authenticate as Admin to get Bearer JWT
  const loginResp = await fetch(`${backendUrl}/api/check_admin_login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRFToken': csrfCookie,
      'Cookie': cookiePairs.join('; '),
      'Referer': `${backendUrl}/`,
    },
    body: JSON.stringify({ emailid: adminEmail, password: adminPassword }),
  });
  const loginJson = await loginResp.json().catch(() => ({}));
  if (!loginResp.ok || !loginJson.token) {
    throw new Error(`Admin login failed (${loginResp.status}): ${loginJson.message || 'Unknown error'}`);
  }

  // 3. Upload MP4 via multipart/form-data using Bearer token
  const form = new FormData();
  form.append('phone', phone);
  form.append('caption', caption);
  form.append('file_name', fileName);
  form.append('video', new Blob([buf], { type: 'video/mp4' }), fileName);

  const sendResp = await fetch(`${backendUrl}/api/auth/whatsapp-send-media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${loginJson.token}`,
    },
    body: form,
  });
  const sendJson = await sendResp.json().catch(() => ({}));
  if (!sendResp.ok || !sendJson.success) {
    throw new Error(`Admin WhatsApp media dispatch failed (${sendResp.status}): ${JSON.stringify(sendJson)}`);
  }
  return sendJson;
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
  const backendUrl = (process.env.REEL_BACKEND_URL || 'https://doordrape.com').replace(/\/+$/, '');
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim();
  const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
  const fileName = `${jobId}.mp4`;
  const caption = `*DoorDrape Reel Ready: ${plan.title}*\n\n${plan.instagram_caption}`;

  if (args['dry-run']) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          phone,
          transport: apiKey ? 'direct_whatsapp_service' : (adminEmail && adminPassword ? 'admin_backend_proxy' : 'unconfigured'),
          serviceUrl,
          backendUrl,
          videoPath,
          bytes: buf.length,
          captionPreview: caption.slice(0, 180),
        },
        null,
        2
      )
    );
    return;
  }

  let result;
  if (apiKey) {
    result = await sendDirect({ serviceUrl, apiKey, phone, caption, buf, fileName });
  } else if (adminEmail && adminPassword) {
    result = await sendViaAdminBackend({ backendUrl, adminEmail, adminPassword, phone, caption, buf, fileName });
  } else {
    console.error('Configure either WHATSAPP_SERVICE_API_KEY or ADMIN_EMAIL + ADMIN_PASSWORD in reel_studio/.env');
    process.exit(1);
  }

  plan.status = 'SENT_TO_WHATSAPP';
  plan.sent_at = new Date().toISOString();
  plan.sent_to = phone;
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');

  console.log(JSON.stringify({ ok: true, status: plan.status, phone, response: result }, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
