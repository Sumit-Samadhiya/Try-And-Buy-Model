const DEFAULT_MAX_DIMENSION = 1600;
const DEFAULT_QUALITY = 0.86;
const DEFAULT_MIN_BYTES = 350 * 1024;

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    if (typeof URL === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('Image loader unavailable'));
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err || new Error('Failed to decode image'));
    };
    img.src = objectUrl;
  });
}

async function decodeImageSource(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch (_) {
      // Fall back to HTMLImageElement below
    }
  }
  const img = await loadImageElement(file);
  return {
    source: img,
    width: img.naturalWidth || img.width || 0,
    height: img.naturalHeight || img.height || 0,
    close: () => {},
  };
}

export async function compressImageFile(
  file,
  {
    maxDimension = DEFAULT_MAX_DIMENSION,
    quality = DEFAULT_QUALITY,
    minBytes = DEFAULT_MIN_BYTES,
  } = {}
) {
  if (
    typeof File === 'undefined' ||
    typeof document === 'undefined' ||
    !(file instanceof File) ||
    !file.type ||
    !file.type.startsWith('image/') ||
    file.type === 'image/svg+xml' ||
    file.size < minBytes
  ) {
    return file;
  }

  let decoded = null;
  try {
    decoded = await decodeImageSource(file);
    const { source, width, height } = decoded;
    if (!width || !height) return file;

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    if (typeof canvas.getContext !== 'function' || typeof canvas.toBlob !== 'function') {
      return file;
    }
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(source, 0, 0, targetW, targetH);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob || blob.size >= file.size) {
      return file;
    }
    const baseName = (file.name || 'upload').replace(/\.[^/.]+$/, '');
    return new File([blob], `${baseName}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });
  } catch (_) {
    return file;
  } finally {
    try {
      decoded?.close?.();
    } catch (_) {}
  }
}

export async function compressFormDataImages(formData, options = {}) {
  if (typeof FormData === 'undefined' || !(formData instanceof FormData) || typeof File === 'undefined') {
    return formData;
  }
  const entries = Array.from(formData.entries());
  const hasCompressibleImage = entries.some(
    ([, val]) => val instanceof File && val.type?.startsWith('image/') && val.size >= (options.minBytes ?? DEFAULT_MIN_BYTES)
  );
  if (!hasCompressibleImage) {
    return formData;
  }

  const next = new FormData();
  for (const [key, value] of entries) {
    if (value instanceof File && value.type?.startsWith('image/')) {
      const processed = await compressImageFile(value, options);
      next.append(key, processed, processed.name);
    } else {
      next.append(key, value);
    }
  }
  return next;
}
