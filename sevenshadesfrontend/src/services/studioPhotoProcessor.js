/**
 * 100% Free Client-Side E-Commerce Studio Photo Processor.
 * Uses @imgly/background-removal (ONNX WASM/WebGPU in browser) + HTML5 Canvas
 * to strip messy backgrounds, sample background lighting for color-accurate white balance,
 * straighten tilt, and compose garments onto 4:5 studio scenes with multiply contact shadows.
 */

const CANVAS_W = 960;
const CANVAS_H = 1200;

export const STUDIO_BACKDROPS = [
  { id: 'warm_studio', label: 'Warm Studio', swatch: '#f5f6f2' },
  { id: 'pure_white', label: 'Pure White', swatch: '#ffffff' },
  { id: 'cool_concrete', label: 'Concrete', swatch: '#dde2e8' },
  { id: 'boutique_linen', label: 'Warm Linen', swatch: '#e8dccb' },
  { id: 'soft_editorial', label: 'Editorial', swatch: '#f3e7e7' },
];

export const STUDIO_LIGHTING = [
  { id: 'crisp', label: 'Studio Crisp', filter: 'contrast(1.06) brightness(1.04) saturate(1.06)' },
  { id: 'natural', label: 'Natural', filter: 'contrast(1.02) brightness(1.01) saturate(1.01)' },
  { id: 'vibrant', label: 'Fabric Pop', filter: 'contrast(1.10) brightness(1.04) saturate(1.14)' },
];

export const DEFAULT_STUDIO_OPTIONS = {
  backdrop: 'warm_studio',
  lighting: 'crisp',
  rotateDeg: 0,
  fitRatio: 0.80,
  autoWhiteBalance: true,
  badgeText: '',
  wbGains: null,
};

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

/**
 * Sample ambient lighting ONLY from background pixels (alpha < 20) of the original photo,
 * so bright red/yellow/emerald garments keep their true fabric dye without grey-world color shift.
 */
async function computeBackgroundWhiteBalance(sourceBlob, cutoutBlob) {
  const srcUrl = URL.createObjectURL(sourceBlob);
  const cutUrl = URL.createObjectURL(cutoutBlob);
  try {
    const [srcImg, cutImg] = await Promise.all([loadImage(srcUrl), loadImage(cutUrl)]);
    const sw = 180;
    const sh = Math.max(60, Math.round((srcImg.height / Math.max(1, srcImg.width)) * sw));

    const sCanvas = document.createElement('canvas');
    sCanvas.width = sw;
    sCanvas.height = sh;
    const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
    sCtx.drawImage(srcImg, 0, 0, sw, sh);

    const cCanvas = document.createElement('canvas');
    cCanvas.width = sw;
    cCanvas.height = sh;
    const cCtx = cCanvas.getContext('2d', { willReadFrequently: true });
    cCtx.drawImage(cutImg, 0, 0, sw, sh);

    const sData = sCtx.getImageData(0, 0, sw, sh).data;
    const cData = cCtx.getImageData(0, 0, sw, sh).data;

    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let i = 0; i < sData.length; i += 4) {
      if (cData[i + 3] < 20) {
        const r = sData[i], g = sData[i + 1], b = sData[i + 2];
        const luma = (r + g + b) / 3;
        if (luma > 35 && luma < 245) {
          sumR += r;
          sumG += g;
          sumB += b;
          count += 1;
        }
      }
    }
    if (count < 40) return null;

    const avgR = sumR / count;
    const avgG = sumG / count;
    const avgB = sumB / count;
    const avgLuma = (avgR + avgG + avgB) / 3;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    return {
      r: 1 + (clamp(avgLuma / Math.max(25, avgR), 0.88, 1.14) - 1) * 0.55,
      g: 1 + (clamp(avgLuma / Math.max(25, avgG), 0.88, 1.14) - 1) * 0.55,
      b: 1 + (clamp(avgLuma / Math.max(25, avgB), 0.88, 1.14) - 1) * 0.55,
      lift: avgLuma < 115 ? clamp((125 - avgLuma) * 0.2, 0, 14) : 0,
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(srcUrl);
    URL.revokeObjectURL(cutUrl);
  }
}

function applyWhiteBalanceGains(ctx, bounds, gains) {
  if (!gains) return;
  try {
    const imgData = ctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
    const data = imgData.data;
    const clampByte = v => (v < 0 ? 0 : v > 255 ? 255 : v);
    const { r: gr, g: gg, b: gb, lift = 0 } = gains;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 10) {
        data[i] = clampByte(Math.round(data[i] * gr + lift));
        data[i + 1] = clampByte(Math.round(data[i + 1] * gg + lift));
        data[i + 2] = clampByte(Math.round(data[i + 2] * gb + lift));
      }
    }
    ctx.putImageData(imgData, bounds.x, bounds.y);
  } catch {
    // Ignore pixel-read failures on synthetic or restricted canvases.
  }
}

function drawBackdrop(ctx, backdropId) {
  if (backdropId === 'pure_white') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    return;
  }

  const palettes = {
    warm_studio: ['#fcfcf9', '#f5f6f2', '#ebede8'],
    cool_concrete: ['#f1f3f6', '#e2e6ec', '#ccd3dd'],
    boutique_linen: ['#f7f1e7', '#ecdfcd', '#d8c3a9'],
    soft_editorial: ['#fcf7f7', '#f5ebeb', '#e8d7d7'],
  };
  const [inner, mid, outer] = palettes[backdropId] || palettes.warm_studio;
  const bgGrad = ctx.createRadialGradient(
    CANVAS_W * 0.5, CANVAS_H * 0.36, CANVAS_W * 0.1,
    CANVAS_W * 0.5, CANVAS_H * 0.45, CANVAS_H * 0.72
  );
  bgGrad.addColorStop(0, inner);
  bgGrad.addColorStop(0.65, mid);
  bgGrad.addColorStop(1, outer);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  if (backdropId === 'cool_concrete' || backdropId === 'boutique_linen') {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.035)';
    ctx.fillRect(0, CANVAS_H * 0.80, CANVAS_W, CANVAS_H * 0.20);
    ctx.restore();
  }
}

export async function composeStudioEcomPhoto(cutoutBlob, originalName = 'garment.jpg', options = {}) {
  const opts = { ...DEFAULT_STUDIO_OPTIONS, ...options };
  const url = URL.createObjectURL(cutoutBlob);
  try {
    const img = await loadImage(url);

    const tmp = document.createElement('canvas');
    tmp.width = img.width;
    tmp.height = img.height;
    const tCtx = tmp.getContext('2d', { willReadFrequently: true });
    tCtx.drawImage(img, 0, 0);
    const bounds = findAlphaBounds(tCtx, tmp.width, tmp.height);
    if (opts.autoWhiteBalance && opts.wbGains) {
      applyWhiteBalanceGains(tCtx, bounds, opts.wbGains);
    }

    const out = document.createElement('canvas');
    out.width = CANVAS_W;
    out.height = CANVAS_H;
    const ctx = out.getContext('2d');
    drawBackdrop(ctx, opts.backdrop);

    const rad = ((Number(opts.rotateDeg) || 0) * Math.PI) / 180;
    const absCos = Math.abs(Math.cos(rad));
    const absSin = Math.abs(Math.sin(rad));
    const rotW = bounds.w * absCos + bounds.h * absSin;
    const rotH = bounds.w * absSin + bounds.h * absCos;

    const fitRatio = Math.max(0.65, Math.min(0.92, Number(opts.fitRatio) || 0.80));
    const maxW = CANVAS_W * fitRatio;
    const maxH = CANVAS_H * (fitRatio + 0.02);
    const fitScale = Math.min(maxW / Math.max(1, rotW), maxH / Math.max(1, rotH));

    const drawW = Math.round(bounds.w * fitScale);
    const drawH = Math.round(bounds.h * fitScale);
    const centerX = CANVAS_W / 2;
    const centerY = CANVAS_H / 2 - 12;
    const visualBottomY = centerY + (rotH * fitScale) / 2;

    // Grounded soft floor contact shadow blended with multiply so studio surfaces look realistic.
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const floorRadiusX = Math.max(60, (rotW * fitScale) * 0.44);
    const floorGrad = ctx.createRadialGradient(
      centerX, visualBottomY + 18, 12,
      centerX, visualBottomY + 18, floorRadiusX
    );
    floorGrad.addColorStop(0, 'rgba(30, 41, 59, 0.18)');
    floorGrad.addColorStop(1, 'rgba(30, 41, 59, 0)');
    ctx.fillStyle = floorGrad;
    ctx.beginPath();
    ctx.ellipse(centerX, visualBottomY + 18, floorRadiusX, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Draw garment centered & rotated with soft studio wrap drop shadow & lighting preset.
    const lightingPreset = STUDIO_LIGHTING.find(l => l.id === opts.lighting) || STUDIO_LIGHTING[0];
    ctx.save();
    ctx.translate(centerX, centerY);
    if (rad !== 0) ctx.rotate(rad);
    ctx.shadowColor = 'rgba(15, 23, 42, 0.18)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 16;
    ctx.filter = lightingPreset.filter;
    ctx.drawImage(tmp, bounds.x, bounds.y, bounds.w, bounds.h, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (opts.badgeText) {
      ctx.save();
      ctx.font = '700 20px system-ui, -apple-system, sans-serif';
      const label = String(opts.badgeText).trim().toUpperCase().slice(0, 24);
      const metrics = ctx.measureText(label);
      const pillW = metrics.width + 36;
      const pillH = 40;
      const px = CANVAS_W - pillW - 36;
      const py = CANVAS_H - pillH - 34;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 20);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + 18, py + pillH / 2 + 1);
      ctx.restore();
    }

    const jpegBlob = await new Promise((resolve, reject) =>
      out.toBlob(b => (b ? resolve(b) : reject(new Error('Studio export failed'))), 'image/jpeg', 0.90)
    );
    const baseName = String(originalName || 'garment').replace(/\.[^.]+$/, '');
    return new File([jpegBlob], `${baseName}_studio.jpg`, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function createFreeStudioPhoto(file, onStatus, options = {}) {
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

  if (onStatus) onStatus('Balancing shop light & 4:5 studio frame…');
  const wbGains = options.autoWhiteBalance !== false
    ? await computeBackgroundWhiteBalance(prepared, cutoutBlob)
    : null;
  const studioFile = await composeStudioEcomPhoto(cutoutBlob, file.name, { ...options, wbGains });
  return { file: studioFile, cutoutBlob, wbGains, mode: 'browser_ai' };
}
