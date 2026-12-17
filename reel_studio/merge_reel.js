#!/usr/bin/env node
/**
 * DoorDrape Reel Studio — Local FFmpeg Merger, Captioner & Brand Assembler
 * Merges 2-3 vertical/mixed clips into a compressed 1080x1920 9:16 WhatsApp-ready MP4.
 * Strictly requires reel_plan.json status === "APPROVED" unless --force is supplied.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ffmpegInstaller = require('@ffmpeg-installer/ffmpeg');

const FFMPEG_BIN = ffmpegInstaller.path;
const BASE_DIR = __dirname;
const OUTPUT_DIR = path.join(BASE_DIR, 'output');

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

function findFontFile() {
  const candidates = [
    'C:\\Windows\\Fonts\\segoeuib.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function escapeDrawtextText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ');
}

function escapeFontPath(fontPath) {
  // Windows path inside FFmpeg filter expression needs escaped drive colon & forward slashes
  return String(fontPath || '').replace(/\\/g, '/').replace(/:/g, '\\:');
}

function probeHasAudio(filePath) {
  try {
    execFileSync(FFMPEG_BIN, ['-v', 'error', '-i', filePath, '-map', '0:a:0', '-f', 'null', '-'], {
      stdio: 'pipe',
    });
    return true;
  } catch {
    return false;
  }
}

function wrapCaptionLines(text, maxChars = 28) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + ' ' + w).length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

function main() {
  const args = parseArgs(process.argv);
  const jobId = args.job;
  if (!jobId) {
    console.error('Usage: node merge_reel.js --job <job_id> [--audio <music.mp3>] [--force]');
    process.exit(1);
  }

  const jobDir = path.join(BASE_DIR, 'jobs', jobId);
  const planPath = path.join(jobDir, 'reel_plan.json');
  if (!fs.existsSync(planPath)) {
    console.error(`Reel plan not found: ${planPath}`);
    process.exit(1);
  }

  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  if (plan.status !== 'APPROVED' && !args.force) {
    console.error(
      `BLOCKED: Job "${jobId}" has status "${plan.status}". Script approval is required before rendering (run approve_job.py --job ${jobId} --action approve).`
    );
    process.exit(2);
  }

  const clipsDir = path.join(jobDir, 'clips');
  const plannedClips = Array.isArray(plan.clips) ? plan.clips : [];
  if (plannedClips.length === 0) {
    console.error('No clips defined in reel_plan.json.');
    process.exit(1);
  }

  const fontFile = findFontFile();
  const escapedFont = escapeFontPath(fontFile);
  const ctaText = plan.cta_text || '15 Min Ghar Pe Try Karo · DoorDrape.com';

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const tempDir = path.join(jobDir, '.tmp_render');
  fs.mkdirSync(tempDir, { recursive: true });

  const normalizedPaths = [];

  try {
    // 1. Normalize each clip cleanly into 1080x1920 30fps with its own burned Hinglish caption + DoorDrape CTA bar
    for (let i = 0; i < plannedClips.length; i++) {
      const clip = plannedClips[i];
      const srcPath = path.join(clipsDir, clip.filename || `clip${i + 1}.mp4`);
      if (!fs.existsSync(srcPath)) {
        throw new Error(`Missing clip file: ${srcPath}`);
      }

      const normPath = path.join(tempDir, `norm_${i + 1}.mp4`);
      const hasAudio = probeHasAudio(srcPath);
      const captionLines = wrapCaptionLines(clip.caption_text || '', 26);

      const filters = [
        'scale=1080:1920:force_original_aspect_ratio=increase',
        'crop=1080:1920',
        'fps=30',
        'setsar=1',
      ];

      // Keep CTA pill and Hinglish captions strictly inside Instagram Reels safe zone (y=230..1440, right 230px clear)
      const fontSpec = escapedFont ? `fontfile='${escapedFont}':` : '';
      filters.push(
        `drawbox=x=60:y=245:w=790:h=64:color=0x064e3b@0.90:t=fill`
      );
      filters.push(
        `drawtext=${fontSpec}text='${escapeDrawtextText(ctaText)}':fontcolor=white:fontsize=27:x=60+(790-text_w)/2:y=263`
      );

      if (captionLines.length > 0) {
        const lineHeight = 52;
        const boxHeight = captionLines.length * lineHeight + 40;
        const boxY = Math.min(1380 - boxHeight, 1260 - boxHeight / 2);
        filters.push(`drawbox=x=60:y=${Math.round(boxY)}:w=790:h=${Math.round(boxHeight)}:color=black@0.68:t=fill`);
        captionLines.forEach((ln, idx) => {
          const textY = Math.round(boxY + 22 + idx * lineHeight);
          filters.push(
            `drawtext=${fontSpec}text='${escapeDrawtextText(ln)}':fontcolor=white:fontsize=40:borderw=2:bordercolor=black:x=60+(790-text_w)/2:y=${textY}`
          );
        });
      }

      const ffArgs = ['-y', '-i', srcPath];
      if (!hasAudio) {
        ffArgs.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
      }
      if (clip.duration_sec && Number(clip.duration_sec) > 0) {
        ffArgs.push('-t', String(Number(clip.duration_sec)));
      }
      ffArgs.push(
        '-vf',
        filters.join(','),
        '-map',
        '0:v:0',
        '-map',
        hasAudio ? '0:a:0' : '1:a:0',
        '-shortest',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-b:a',
        '128k',
        normPath
      );

      execFileSync(FFMPEG_BIN, ffArgs, { stdio: 'pipe' });
      normalizedPaths.push(normPath);
    }

    // 2. Concatenate normalized clips into a single seamless Reel
    const concatListPath = path.join(tempDir, 'concat.txt');
    const concatBody = normalizedPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
    fs.writeFileSync(concatListPath, concatBody, 'utf8');

    const finalPath = path.join(OUTPUT_DIR, `${jobId}.mp4`);
    const audioMusic = args.audio && fs.existsSync(args.audio) ? args.audio : null;

    if (audioMusic) {
      execFileSync(
        FFMPEG_BIN,
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatListPath,
          '-stream_loop',
          '-1',
          '-i',
          audioMusic,
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
          '-shortest',
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          finalPath,
        ],
        { stdio: 'pipe' }
      );
    } else {
      execFileSync(
        FFMPEG_BIN,
        [
          '-y',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatListPath,
          '-c:v',
          'copy',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          finalPath,
        ],
        { stdio: 'pipe' }
      );
    }

    const stat = fs.statSync(finalPath);
    plan.status = 'RENDERED';
    plan.rendered_at = new Date().toISOString();
    plan.output_video = finalPath;
    fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');

    console.log(
      JSON.stringify(
        {
          ok: true,
          job_id: jobId,
          output_video: finalPath,
          bytes: stat.size,
          mb: Number((stat.size / (1024 * 1024)).toFixed(2)),
          clips_merged: normalizedPaths.length,
        },
        null,
        2
      )
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main();
