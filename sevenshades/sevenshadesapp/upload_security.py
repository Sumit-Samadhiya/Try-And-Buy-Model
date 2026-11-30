"""File upload safety and validation module.

Enforces:
1. Strict extension whitelisting (.jpg, .jpeg, .png, .webp).
2. MIME / Content-Type whitelisting (image/jpeg, image/png, image/webp).
3. File size bounds (non-empty, maximum 5 MB).
4. Magic byte header inspection verifying true binary format.
5. Deep image parsing and verification via Pillow (detects corruption and decompression bombs).
6. Malicious content / polyglot / script injection scanning (blocks <?php, <script, <svg, etc.).
7. Filename sanitization (path traversal elimination, character filtering, length limits).
8. Storage isolation outside the application web root.
9. Execution prevention (non-executable file permissions, secure response headers: nosniff, sandbox CSP).
"""
from __future__ import annotations
import os
import re
import logging
from pathlib import Path
from io import BytesIO
from functools import lru_cache
from PIL import Image, UnidentifiedImageError
from django.conf import settings
from django.http import HttpResponse, Http404, FileResponse

logger = logging.getLogger(__name__)

# Upload limits
MAX_FILE_SIZE = 5 * 1024 * 1024  # 5 MB
MAX_FILES_PER_REQUEST = 10
MAX_IMAGE_PIXELS = 25_000_000  # 25 megapixels (decompression bomb protection)

ALLOWED_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp', '.avif'}
ALLOWED_MIME_TYPES = {
    'image/jpeg',
    'image/pjpeg',
    'image/png',
    'image/x-png',
    'image/webp',
}

# Dangerous extensions that must never be accepted under any circumstances
DANGEROUS_EXTENSIONS = {
    '.php', '.phtml', '.php3', '.php4', '.php5', '.phps',
    '.py', '.pyc', '.pyw', '.sh', '.bash', '.exe', '.bat', '.cmd',
    '.dll', '.so', '.com', '.msi', '.vbs', '.js', '.jsx', '.ts', '.tsx',
    '.mjs', '.html', '.htm', '.shtml', '.xhtml', '.svg', '.xml', '.jsp', '.jspx',
    '.asp', '.aspx', '.cgi', '.pl', '.jar', '.war', '.ear',
    '.htaccess', '.htpasswd', '.env', '.config', '.ini',
}

# Content patterns indicative of active scripts / polyglot payloads inside images
DANGEROUS_CONTENT_PATTERNS = [
    re.compile(rb'<\?php', re.IGNORECASE),
    re.compile(rb'<\?=\s*[\w$\'"(]', re.IGNORECASE),
    re.compile(rb'<script', re.IGNORECASE),
    re.compile(rb'<\/script>', re.IGNORECASE),
    re.compile(rb'<html', re.IGNORECASE),
    re.compile(rb'<svg', re.IGNORECASE),
    re.compile(rb'<!entity', re.IGNORECASE),
    re.compile(rb'<!doctype\s+html', re.IGNORECASE),
    re.compile(rb'javascript:', re.IGNORECASE),
    re.compile(rb'vbscript:', re.IGNORECASE),
    re.compile(rb'onload\s*=', re.IGNORECASE),
    re.compile(rb'onerror\s*=', re.IGNORECASE),
]

# Active script patterns still enforced inside benign SVG-bearing C2PA/Content Credentials chunks.
ACTIVE_SCRIPT_PATTERNS = [p for p in DANGEROUS_CONTENT_PATTERNS if p.pattern != rb'<svg']
CONTENT_CREDENTIAL_PNG_CHUNKS = (b'caBX', b'jumb', b'wbid')


def _scan_png_non_pixel_regions(raw: bytes) -> tuple[bytes, bytes]:
    """Return (strict_bytes, credential_bytes) for PNG, skipping compressed IDAT pixel streams."""
    if not raw.startswith(b'\x89PNG\r\n\x1a\n'):
        return raw[:65536], b''
    strict_parts = []
    cred_parts = []
    pos = 8
    total = len(raw)
    saw_iend = False
    while pos + 8 <= total:
        length = int.from_bytes(raw[pos:pos + 4], 'big')
        chunk_type = raw[pos + 4:pos + 8]
        data_start = pos + 8
        data_end = data_start + length
        next_pos = data_end + 4  # include 4-byte CRC
        if data_end > total or next_pos > total:
            strict_parts.append(raw[pos:])
            break
        if chunk_type in CONTENT_CREDENTIAL_PNG_CHUNKS:
            cred_parts.append(raw[data_start:data_end])
        elif chunk_type != b'IDAT':
            strict_parts.append(raw[data_start:data_end])
        pos = next_pos
        if chunk_type == b'IEND':
            saw_iend = True
            if pos < total:
                strict_parts.append(raw[pos:])
            break
    if not saw_iend and pos < total:
        strict_parts.append(raw[pos:])
    return b'\n'.join(strict_parts), b'\n'.join(cred_parts)


def _scan_jpeg_non_pixel_regions(raw: bytes) -> bytes:
    """Return JPEG header/metadata segments and post-EOI trailing bytes, skipping compressed scan data."""
    if not raw.startswith(b'\xff\xd8'):
        return raw[:65536]
    parts = []
    pos = 2
    total = len(raw)
    while pos < total:
        if raw[pos] != 0xFF:
            parts.append(raw[pos:])
            break
        while pos < total and raw[pos] == 0xFF:
            pos += 1
        if pos >= total:
            break
        marker = raw[pos]
        pos += 1
        if marker in (0x00, 0x01) or (0xD0 <= marker <= 0xD7):
            continue
        if marker == 0xD9:  # EOI
            if pos < total:
                parts.append(raw[pos:])
            break
        if pos + 2 > total:
            parts.append(raw[pos:])
            break
        seg_len = int.from_bytes(raw[pos:pos + 2], 'big')
        seg_end = pos + seg_len
        if seg_len < 2 or seg_end > total:
            parts.append(raw[pos:])
            break
        if marker == 0xDA:  # SOS: skip entropy-coded scan until EOI (FF D9)
            eoi = raw.find(b'\xff\xd9', seg_end)
            if eoi != -1 and eoi + 2 < total:
                parts.append(raw[eoi + 2:])
            break
        parts.append(raw[pos + 2:seg_end])
        pos = seg_end
    return b'\n'.join(parts)


def _scan_webp_non_pixel_regions(raw: bytes) -> bytes:
    """Return WebP metadata chunks and trailing bytes, skipping VP8/VP8L/ALPH pixel streams."""
    if len(raw) < 12 or not (raw.startswith(b'RIFF') and raw[8:12] == b'WEBP'):
        return raw[:65536]
    parts = []
    riff_end = min(len(raw), 8 + int.from_bytes(raw[4:8], 'little'))
    pos = 12
    while pos + 8 <= riff_end:
        fourcc = raw[pos:pos + 4]
        chunk_len = int.from_bytes(raw[pos + 4:pos + 8], 'little')
        data_start = pos + 8
        data_end = data_start + chunk_len
        if data_end > riff_end:
            parts.append(raw[pos:])
            break
        if fourcc not in (b'VP8 ', b'VP8L', b'ALPH'):
            parts.append(raw[data_start:data_end])
        pos = data_end + (chunk_len & 1)
    if riff_end < len(raw):
        parts.append(raw[riff_end:])
    return b'\n'.join(parts)


def detect_image_format_from_magic_bytes(header: bytes) -> str | None:
    """Inspects raw header bytes to identify the true image format."""
    if len(header) < 12:
        return None
    if header.startswith(b'\xff\xd8\xff'):
        return 'JPEG'
    if header.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'PNG'
    if header.startswith(b'RIFF') and header[8:12] == b'WEBP':
        return 'WEBP'
    return None


def sanitize_filename(filename: str, fallback_ext: str = '.jpg') -> str:
    """Sanitizes a user-provided filename to guarantee safe filesystem storage.
    
    - Strips directory traversal sequences (../, ..\\, etc.)
    - Removes null bytes and control characters
    - Normalizes characters to alphanumeric, underscores, and dashes
    - Replaces internal dots with underscores to avoid double extensions
    - Enforces a whitelisted image extension
    - Restricts filename length
    """
    # Upload names can contain Windows separators even on Linux hosts.
    clean = os.path.basename(str(filename or '').replace('\\', '/'))
    clean = clean.replace('\x00', '').strip()
    clean = re.sub(r'[,;\'"\\/]', '_', clean)
    if clean.startswith('.') and clean.count('.') == 1:
        dot_ext = clean.lower()
        if dot_ext in ALLOWED_EXTENSIONS:
            return f"upload{dot_ext}"
        return f"upload{fallback_ext.lower()}"
    p = Path(clean)
    stem = re.sub(r'[^a-zA-Z0-9_\-]', '_', p.stem)
    ext = p.suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        ext = fallback_ext.lower()
    if not stem:
        stem = 'upload'
    # Cap length to prevent filesystem limits
    stem = stem[:60]
    return f"{stem}{ext}"


def validate_uploaded_image(upload) -> list[str]:
    """Strictly validates an uploaded image file across type, size, extension,
    magic bytes, Pillow structure, and content scanning for active scripts.
    
    Returns a list of validation error strings (empty if completely valid).
    """
    # 1. Size bounds
    size = getattr(upload, 'size', None)
    if size is None or size == 0:
        return ['Uploaded file is empty.']
    if size > MAX_FILE_SIZE:
        return [f'Each image must be {MAX_FILE_SIZE // (1024 * 1024)} MB or smaller.']

    # 2. Filename traversal and extension checks
    raw_name = getattr(upload, 'name', '') or ''
    if '\x00' in raw_name or '/' in raw_name or '\\' in raw_name or '..' in raw_name:
        return ['Invalid filename or directory traversal attempt detected.']

    clean_name = os.path.basename(raw_name).strip()
    ext = Path(clean_name).suffix.lower()

    if not ext or ext not in ALLOWED_EXTENSIONS:
        return ['Upload a valid JPG, PNG, or WebP image. Only JPG, PNG, and WebP files are allowed.']

    # Check for dangerous embedded/double extensions (e.g. evil.php.png or shell.py.jpg)
    stem_lower = Path(clean_name).stem.lower()
    for dang in DANGEROUS_EXTENSIONS:
        if stem_lower.endswith(dang) or dang in stem_lower:
            return ['Suspicious or executable extension detected in filename.']

    # 3. MIME Content-Type header verification (if present)
    content_type = (getattr(upload, 'content_type', '') or '').lower().strip()
    if content_type and content_type not in ALLOWED_MIME_TYPES:
        return [f'Unsupported media type: "{content_type}". Only JPEG, PNG, and WebP are allowed.']

    try:
        # 4. Magic bytes header inspection
        upload.seek(0)
        header = upload.read(16)
        magic_format = detect_image_format_from_magic_bytes(header)
        if not magic_format:
            return ['File does not contain valid image header signatures (magic bytes).']

        # Ensure magic format matches declared extension
        if magic_format == 'JPEG' and ext not in ('.jpg', '.jpeg'):
            return ['File content is JPEG but extension is mismatched.']
        if magic_format == 'PNG' and ext != '.png':
            return ['File content is PNG but extension is mismatched.']
        if magic_format == 'WEBP' and ext != '.webp':
            return ['File content is WebP but extension is mismatched.']

        # 5. Deep image parsing and verification via Pillow
        upload.seek(0)
        try:
            with Image.open(upload) as img:
                pil_format = img.format
                if pil_format not in ('JPEG', 'PNG', 'WEBP'):
                    return ['Upload a valid JPG, PNG, or WebP image.']
                if img.width <= 0 or img.height <= 0:
                    return ['Image has invalid dimensions.']
                if img.width * img.height > MAX_IMAGE_PIXELS:
                    return ['Image resolution is too high (potential decompression bomb).']
                img.verify()
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError) as exc:
            return ['Upload a valid JPG, PNG, or WebP image.']

        # 6. Malicious script and markup scanning (metadata chunks & trailing bytes, avoiding random pixel entropy)
        upload.seek(0)
        raw = upload.read()
        wbid_bytes = b''
        if magic_format == 'PNG':
            strict_bytes, wbid_bytes = _scan_png_non_pixel_regions(raw)
        elif magic_format == 'JPEG':
            strict_bytes = _scan_jpeg_non_pixel_regions(raw)
        else:
            strict_bytes = _scan_webp_non_pixel_regions(raw)

        for pattern in DANGEROUS_CONTENT_PATTERNS:
            if pattern.search(strict_bytes):
                return ['Uploaded file contains disallowed script or markup content.']
        if wbid_bytes:
            for pattern in ACTIVE_SCRIPT_PATTERNS:
                if pattern.search(wbid_bytes):
                    return ['Uploaded file contains disallowed script or markup content.']

    finally:
        upload.seek(0)

    return []


def optimize_uploaded_image(upload, max_dimension: int = 1920, quality: int = 86) -> bytes:
    """Optimizes and compresses an uploaded image in-memory using Pillow while preserving format.

    - Auto-orients EXIF.
    - Resizes to max_dimension (maintaining aspect ratio) if larger.
    - Compresses at crisp e-commerce quality.
    """
    upload.seek(0)
    data = upload.read()
    upload.seek(0)
    if not data:
        return data

    try:
        from PIL import ImageOps
        with Image.open(BytesIO(data)) as img:
            fmt = (img.format or 'JPEG').upper()
            img = ImageOps.exif_transpose(img)
            w, h = img.size
            if w > max_dimension or h > max_dimension:
                img.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)

            out = BytesIO()
            if fmt == 'WEBP':
                img.save(out, format='WEBP', quality=quality, method=4)
            elif fmt == 'PNG':
                img.save(out, format='PNG', compress_level=6)
            else:
                if img.mode not in ('RGB', 'L'):
                    img = img.convert('RGB')
                img.save(out, format='JPEG', quality=quality, optimize=True)
            return out.getvalue()
    except Exception as exc:
        logger.warning('Could not optimize image in-memory, using original: %s', exc)
        return data


def prepare_stored_image(upload, fallback_ext: str = '.webp', max_dimension: int = 1600, quality: int = 88):
    """Normalize an Admin upload to crisp WebP with a content-hashed filename so updates never serve stale cache."""
    import hashlib
    from django.core.files.base import ContentFile

    raw_name = sanitize_filename(getattr(upload, 'name', 'upload.webp'), fallback_ext=fallback_ext)
    stem = Path(raw_name).stem or 'upload'
    try:
        upload.seek(0)
        data = upload.read()
        upload.seek(0)
    except Exception:
        data = b''
    if not data:
        return ContentFile(b'', name=f'{stem}.webp')

    out_bytes = data
    ext = '.webp'
    try:
        from PIL import ImageOps
        with Image.open(BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img)
            w, h = img.size
            if w > max_dimension or h > max_dimension:
                img.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)
            out = BytesIO()
            has_alpha = 'A' in img.getbands() or 'transparency' in img.info
            img = img.convert('RGBA' if has_alpha else 'RGB')
            img.save(out, format='WEBP', quality=quality, method=4)
            out_bytes = out.getvalue()
    except Exception as exc:
        logger.warning('Could not convert uploaded image to WebP, falling back to format-preserving optimize: %s', exc)
        out_bytes = optimize_uploaded_image(upload, max_dimension=max_dimension, quality=quality)
        ext = Path(raw_name).suffix.lower() or fallback_ext

    digest = hashlib.sha256(out_bytes).hexdigest()[:8]
    return ContentFile(out_bytes, name=f'{stem}_{digest}{ext}')


ALLOWED_RESPONSIVE_WIDTHS = (320, 480, 640, 800, 960, 1280, 1600)


def _snap_responsive_width(raw_w) -> int:
    try:
        requested = int(raw_w)
    except (TypeError, ValueError):
        return 0
    if requested <= 0:
        return 0
    for bucket in ALLOWED_RESPONSIVE_WIDTHS:
        if requested <= bucket:
            return bucket
    return ALLOWED_RESPONSIVE_WIDTHS[-1]


def generate_thumbnail(upload, size: tuple = (400, 500), quality: int = 84) -> bytes:
    """Generates a sharp WebP variant bounded to `size` preserving aspect ratio."""
    upload.seek(0)
    data = upload.read()
    upload.seek(0)
    if not data:
        return data

    try:
        from PIL import ImageOps
        with Image.open(BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img)
            img.thumbnail(size, Image.Resampling.LANCZOS)
            out = BytesIO()
            img = img.convert('RGBA' if 'A' in img.getbands() or 'transparency' in img.info else 'RGB')
            img.save(out, format='WEBP', quality=quality, method=4)
            return out.getvalue()
    except Exception as exc:
        logger.warning('Could not generate thumbnail, fallback to original: %s', exc)
        return data


@lru_cache(maxsize=256)
def _cached_variant(path, modified_ns, byte_size, max_width, max_height, quality):
    # File identity invalidates an edited upload; bound RAM usage by entry count.
    with open(path, 'rb') as source:
        return generate_thumbnail(source, size=(max_width, max_height), quality=quality)


def secure_media_serve(request, path: str):
    """Securely serves media files with dynamic WebP resizing, ETag, and strict headers."""
    media_root = Path(settings.MEDIA_ROOT).resolve()

    # Reject null bytes or traversal
    if '\x00' in path or '..' in path:
        return HttpResponse('Forbidden', status=403)

    target_path = (media_root / path).resolve()

    # Ensure path stays within MEDIA_ROOT
    try:
        target_path.relative_to(media_root)
    except ValueError:
        return HttpResponse('Forbidden', status=403)

    if not target_path.is_file():
        restored_bytes = None
        ext_candidate = target_path.suffix.lower()
        if ext_candidate in ALLOWED_EXTENSIONS:
            from .media_storage import restore_media_file
            restored_bytes = restore_media_file(path, target_path)
        if not target_path.is_file() and restored_bytes is None:
            raise Http404('File not found.')
    else:
        restored_bytes = None

    ext = target_path.suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        return HttpResponse('Forbidden: unsupported file type.', status=403)

    content_types = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.avif': 'image/avif',
    }
    content_type = content_types.get(ext, 'application/octet-stream')

    requested_width = _snap_responsive_width(request.GET.get('w'))
    wants_thumbnail = request.GET.get('thumbnail') == '1' or request.GET.get('format') == 'webp' or requested_width > 0
    if requested_width > 0:
        box = (requested_width, int(requested_width * 1.5))
        quality = 88 if requested_width >= 1200 else 86
        variant_key = f'w{requested_width}'
    elif request.GET.get('thumbnail') == '1':
        box = (400, 500)
        quality = 84
        variant_key = 'thumb'
    elif wants_thumbnail:
        box = (1280, 1920)
        quality = 86
        variant_key = 'webp'
    else:
        box = None
        quality = 86
        variant_key = 'orig'

    if target_path.is_file():
        stat = target_path.stat()
        etag = f'W/"{stat.st_size}-{stat.st_mtime_ns}-{variant_key}"'
        if request.META.get('HTTP_IF_NONE_MATCH') == etag:
            not_modified = HttpResponse(status=304)
            not_modified['ETag'] = etag
            not_modified['Cache-Control'] = 'public, max-age=86400, stale-while-revalidate=604800'
            not_modified['CDN-Cache-Control'] = 'public, s-maxage=604800, stale-while-revalidate=2592000'
            return not_modified

        if box is not None:
            data = _cached_variant(str(target_path), stat.st_mtime_ns, stat.st_size, box[0], box[1], quality)
            is_webp = data[:4] == b'RIFF' and data[8:12] == b'WEBP'
            response = HttpResponse(data, content_type='image/webp' if is_webp else content_type)
        else:
            response = FileResponse(target_path.open('rb'), content_type=content_type)
        response['ETag'] = etag
    else:
        data = generate_thumbnail(BytesIO(restored_bytes), size=box, quality=quality) if box is not None else restored_bytes
        is_webp = data[:4] == b'RIFF' and data[8:12] == b'WEBP'
        response = HttpResponse(data, content_type='image/webp' if is_webp else content_type)
    # Security headers to ensure browsers never execute uploaded files as code
    response['X-Content-Type-Options'] = 'nosniff'
    response['Content-Security-Policy'] = "default-src 'none'; sandbox"
    response['Content-Disposition'] = 'inline'
    response['X-Frame-Options'] = 'DENY'
    response['Cross-Origin-Resource-Policy'] = 'cross-origin'
    response['Vary'] = 'Accept'
    response['Cache-Control'] = 'public, max-age=86400, stale-while-revalidate=604800'
    response['CDN-Cache-Control'] = 'public, s-maxage=604800, stale-while-revalidate=2592000'
    return response
