/**
 * 100% Free Client-Side E-Commerce Studio Photo Processor.
 * Uses @imgly/background-removal (ONNX WASM/WebGPU in browser) + HTML5 Canvas
 * to strip messy shop backgrounds and place garments onto a 4:5 studio frame
 * with soft natural drop shadow — zero server cost, zero API keys, zero watermarks.
 */

const CANVAS_W = 960;
const CANVAS_H = 1200;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function downscaleForInference(file, maxDim = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Canvas resize failed'))), 'image/jpeg', 0.92)
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function findAlphaBounds(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (data[(y * w + x) * 4 + 3] > 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { x: 0, y: 0, w, h };
  const pad = 8;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return {
    x,
    y,
    w: Math.min(w - x, maxX - minX + 1 + pad * 2),
    h: Math.min(h - y, maxY - minY + 1 + pad * 2),
  };
}

export async function composeStudioEcomPhoto(cutoutBlob, originalName = 'garment.jpg') {
  const url = URL.createObjectURL(cutoutBlob);
  try {
    const img = await loadImage(url);

    // Draw cutout onto temp canvas to tightly trim transparent borders
    const tmp = document.createElement('canvas');
    tmp.width = img.width;
    tmp.height = img.height;
    const tCtx = tmp.getContext('2d', { willReadFrequently: true });
    tCtx.drawImage(img, 0, 0);
    const bounds = findAlphaBounds(tCtx, tmp.width, tmp.height);

    // Build 4:5 e-commerce studio canvas
    const out = document.createElement('canvas');
    out.width = CANVAS_W;
    out.height = CANVAS_H;
    const ctx = out.getContext('2d');

    // Clean warm-ivory studio backdrop with softbox radial falloff
    const bgGrad = ctx.createRadialGradient(
      CANVAS_W * 0.5, CANVAS_H * 0.36, CANVAS_W * 0.1,
      CANVAS_W * 0.5, CANVAS_H * 0.45, CANVAS_H * 0.72
    );
    bgGrad.addColorStop(0, '#fcfcf9');
    bgGrad.addColorStop(0.65, '#f5f6f2');
    bgGrad.addColorStop(1, '#ebede8');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Scale garment neatly to ~80% of studio canvas
    const maxW = CANVAS_W * 0.80;
    const maxH = CANVAS_H * 0.82;
    const fitScale = Math.min(maxW / bounds.w, maxH / bounds.h);
    const drawW = Math.round(bounds.w * fitScale);
    const drawH = Math.round(bounds.h * fitScale);
    const dx = Math.round((CANVAS_W - drawW) / 2);
    const dy = Math.round((CANVAS_H - drawH) / 2) - 12;

    // Grounded soft floor shadow ellipse below garment
    ctx.save();
    const floorGrad = ctx.createRadialGradient(
      CANVAS_W / 2, dy + drawH + 18, 12,
      CANVAS_W / 2, dy + drawH + 18, drawW * 0.46
    );
    floorGrad.addColorStop(0, 'rgba(15, 23, 42, 0.14)');
    floorGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = floorGrad;
    ctx.beginPath();
    ctx.ellipse(CANVAS_W / 2, dy + drawH + 18, drawW * 0.46, 26, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Draw garment with soft directional studio drop shadow & subtle lighting lift
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 16;
    ctx.filter = 'contrast(1.04) brightness(1.03) saturate(1.05)';
    ctx.drawImage(tmp, bounds.x, bounds.y, bounds.w, bounds.h, dx, dy, drawW, drawH);
    ctx.restore();

    const jpegBlob = await new Promise((resolve, reject) =>
      out.toBlob(b => (b ? resolve(b) : reject(new Error('Studio export failed'))), 'image/jpeg', 0.90)
    );
    const baseName = String(originalName || 'garment').replace(/\.[^.]+$/, '');
    return new File([jpegBlob], `${baseName}_studio.jpg`, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function createFreeStudioPhoto(file, onStatus) {
  if (onStatus) onStatus('Preparing photo…');
  const prepared = await downscaleForInference(file, 1400);

  const { removeBackground } = await import('@imgly/background-removal');
  const cutoutBlob = await removeBackground(prepared, {
    model: 'isnet_fp16',
    output: { format: 'image/png', quality: 0.92 },
    progress: (key, current, total) => {
      if (!onStatus) return;
      if (total > 0) {
        const pct = Math.min(100, Math.round((current / total) * 100));
        const label = String(key || '').includes('fetch') ? 'Downloading AI model (cached after 1st use)' : 'Removing background';
        onStatus(`${label}… ${pct}%`);
      } else {
        onStatus('Removing background…');
      }
    },
  });

  if (onStatus) onStatus('Creating 4:5 studio frame…');
  const studioFile = await composeStudioEcomPhoto(cutoutBlob, file.name);
  return { file: studioFile, mode: 'browser_ai' };
}
