#!/usr/bin/env node
/**
 * End-to-End Smoke Test for DoorDrape Reel Studio:
 * 1. Creates a job (status = WAITING_SCRIPT_APPROVAL) via create_job.py
 * 2. Confirms merge_reel.js blocks rendering before script approval
 * 3. Approves job via approve_job.py
 * 4. Generates 3 realistic 9:16 dummy clips via bundled FFmpeg
 * 5. Runs merge_reel.js to burn Hinglish captions + DoorDrape CTA banner into MP4
 * 6. Runs send_whatsapp_reel.js --dry-run and verifies valid payload & cleanup
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');

const FFMPEG_BIN = ffmpegInstaller.path;
const BASE_DIR = __dirname;
const JOB_ID = 'smoke_test_reel';
const JOB_DIR = path.join(BASE_DIR, 'jobs', JOB_ID);
const OUTPUT_FILE = path.join(BASE_DIR, 'output', `${JOB_ID}.mp4`);

function run(cmd, args) {
  return execFileSync(cmd, args, { cwd: BASE_DIR, encoding: 'utf8' });
}

function cleanup() {
  fs.rmSync(JOB_DIR, { recursive: true, force: true });
  fs.rmSync(OUTPUT_FILE, { force: true });
}

try {
  cleanup();

  // 1. Stage 1: Create job (WAITING_SCRIPT_APPROVAL)
  const createOut = JSON.parse(
    run('python', [
      'scripts/create_job.py',
      '--job-id',
      JOB_ID,
      '--manual-script',
      'Online clothes size fail?|Try 15 min at home first|Keep favorites · DoorDrape.com',
    ])
  );
  assert.strictEqual(createOut.ok, true);
  assert.strictEqual(createOut.status, 'WAITING_SCRIPT_APPROVAL');
  console.log('Test 1 passed: Job initialized in WAITING_SCRIPT_APPROVAL state.');

  const plan = JSON.parse(fs.readFileSync(path.join(JOB_DIR, 'reel_plan.json'), 'utf8'));
  assert.strictEqual(plan.clips.length, 3);
  for (const clip of plan.clips) {
    assert(clip.flow_prompt.includes('CHARACTER LOCK:'), 'Missing CHARACTER LOCK in flow_prompt');
    assert(clip.flow_prompt.includes('anchor.png'), 'Missing anchor reference in flow_prompt');
  }
  console.log('Test 2 passed: Character & Outfit anchor locks present across all 3 clip prompts.');

  // 2. Approval Gate: merge_reel.js must fail with exit code 2 before approval
  const blocked = spawnSync('node', ['merge_reel.js', '--job', JOB_ID], {
    cwd: BASE_DIR,
    encoding: 'utf8',
  });
  assert.strictEqual(blocked.status, 2, `Expected exit code 2 when unapproved, got ${blocked.status}`);
  console.log('Test 3 passed: Merge blocked cleanly until user approves script.');

  // 3. Approve job
  const approveOut = JSON.parse(run('python', ['scripts/approve_job.py', '--job', JOB_ID, '--action', 'approve']));
  assert.strictEqual(approveOut.status, 'APPROVED');
  console.log('Test 4 passed: Job approved cleanly.');

  // 4. Generate 3 synthetic vertical MP4 clips (no audio stream in clip 2 to verify silent normalization)
  const clipsDir = path.join(JOB_DIR, 'clips');
  const specs = [
    ['clip1.mp4', 'color=c=0x064e3b:s=720x1280:d=1.5'],
    ['clip2.mp4', 'color=c=0x047857:s=1080x1920:d=1.5'],
    ['clip3.mp4', 'color=c=0x0f172a:s=720x1280:d=1.5'],
  ];
  for (const [fname, src] of specs) {
    execFileSync(
      FFMPEG_BIN,
      ['-y', '-f', 'lavfi', '-i', src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(clipsDir, fname)],
      { stdio: 'pipe' }
    );
  }

  // 5. Render final merged 9:16 MP4 with burned Hinglish captions + CTA
  const mergeOut = JSON.parse(run('node', ['merge_reel.js', '--job', JOB_ID]));
  assert.strictEqual(mergeOut.ok, true);
  assert.strictEqual(mergeOut.clips_merged, 3);
  assert(fs.existsSync(OUTPUT_FILE) && fs.statSync(OUTPUT_FILE).size > 20000, 'Rendered MP4 missing or too small');

  // Probe stream resolution with ffmpeg
  const probe = spawnSync(FFMPEG_BIN, ['-i', OUTPUT_FILE], { encoding: 'utf8' });
  const stderr = String(probe.stderr || '');
  assert(stderr.includes('1080x1920'), `Expected 1080x1920 output stream, got:\n${stderr}`);
  console.log(`Test 5 passed: Rendered 1080x1920 MP4 (${mergeOut.mb} MB).`);

  // 6. Dry-run WhatsApp media delivery check
  const dryOut = JSON.parse(run('node', ['send_whatsapp_reel.js', '--job', JOB_ID, '--dry-run', '--to', '8840476647']));
  assert.strictEqual(dryOut.ok, true);
  assert.strictEqual(dryOut.dryRun, true);
  assert.strictEqual(dryOut.phone, '8840476647');
  console.log('Test 6 passed: WhatsApp media delivery dry-run verified.');

  console.log('\nAll 6 DoorDrape Reel Studio tests passed!');
} finally {
  cleanup();
}
