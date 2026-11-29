"""Gemini Vision & Studio photo helper with deterministic fallback for Shopkeeper Quick Intake."""
import base64
import io
import json
import logging
import os
import re
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Dict, List

import numpy as np
import requests
from django.conf import settings
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

logger = logging.getLogger(__name__)


def _fallback_metadata(category_name='', subcategory_name='', color='', unique_code=''):
    clean_color = (color or '').strip()
    clean_sub = (subcategory_name or '').strip()
    clean_cat = (category_name or '').strip()
    base = clean_sub or clean_cat or 'Fashion Garment'
    prefix = f"{clean_color} {base}".strip() if clean_color else base
    title = f"{prefix} ({unique_code})" if unique_code else prefix
    title = title[:70].strip()

    cat_phrase = clean_sub.lower() if clean_sub else (clean_cat.lower() if clean_cat else 'garment')
    color_phrase = f"{clean_color.lower()} " if clean_color else ''
    desc = f"Partner store {color_phrase}{cat_phrase}. Try at home for 15 minutes before you buy."
    return {
        'product_name': title or 'Partner Garment',
        'description': desc[:150],
        'color': clean_color[:70] or 'Assorted',
        'ai_source': 'fallback',
    }


def _extract_json_block(raw_text):
    text = (raw_text or '').strip()
    if text.startswith('```'):
        text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text, flags=re.IGNORECASE | re.DOTALL).strip()
    start = text.find('{')
    end = text.rfind('}')
    if start != -1 and end > start:
        text = text[start:end + 1]
    return json.loads(text)


def analyze_garment_image(
    image_bytes,
    mime_type='image/jpeg',
    category_name='',
    subcategory_name='',
    brand_name='',
    unique_code='',
    color_hint='',
) -> Dict[str, str]:
    """Generate concise product_name, description, and color from an image.

    Falls back deterministically when GEMINI_API_KEY is absent or the API fails.
    """
    fallback = _fallback_metadata(
        category_name=category_name,
        subcategory_name=subcategory_name,
        color=color_hint,
        unique_code=unique_code,
    )
    api_key = (getattr(settings, 'GEMINI_API_KEY', '') or os.environ.get('GEMINI_API_KEY', '')).strip()
    if not api_key or not image_bytes:
        return fallback

    configured_model = (getattr(settings, 'GEMINI_MODEL', '') or os.environ.get('GEMINI_MODEL', 'gemini-flash-latest')).strip()
    candidates = []
    for name in [configured_model, 'gemini-flash-latest', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview']:
        if name and name not in candidates:
            candidates.append(name)

    prompt = (
        "You are merchandising clothing for an Indian doorstep try-and-buy fashion store.\n"
        "Inspect this garment photo and return ONLY valid JSON with keys: "
        "\"product_name\", \"description\", \"color\".\n"
        "Rules:\n"
        "- product_name: catchy e-commerce title, max 65 characters, no SKU/price.\n"
        "- description: concise fabric/fit/occasion summary, max 140 characters.\n"
        "- color: primary visible color in 1-2 words (e.g. Olive Green, Navy Blue).\n"
        f"Context hints: Category={category_name or 'Unknown'}, "
        f"Subcategory={subcategory_name or 'Unknown'}, Brand={brand_name or 'Store'}."
    )

    payload = {
        'contents': [{
            'parts': [
                {'text': prompt},
                {
                    'inlineData': {
                        'mimeType': mime_type or 'image/jpeg',
                        'data': base64.b64encode(image_bytes).decode('ascii'),
                    }
                },
            ]
        }],
        'generationConfig': {
            'temperature': 0.2,
            'maxOutputTokens': 220,
            'responseMimeType': 'application/json',
        },
    }

    for model_name in candidates:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        try:
            resp = requests.post(url, json=payload, timeout=12)
            if resp.status_code != 200:
                logger.warning('Gemini model %s returned HTTP %s', model_name, resp.status_code)
                continue
            body = resp.json()
            text = body['candidates'][0]['content']['parts'][0]['text']
            parsed = _extract_json_block(text)
            name = str(parsed.get('product_name') or '').strip()[:70]
            desc = str(parsed.get('description') or '').strip()[:150]
            color = str(parsed.get('color') or color_hint or '').strip()[:70]
            if name and desc:
                return {
                    'product_name': name,
                    'description': desc,
                    'color': color or fallback['color'],
                    'ai_source': 'gemini',
                }
        except Exception as exc:
            logger.warning('Gemini intake analyze failed for %s: %s', model_name, exc)

    return fallback


def _pillow_studio_polish(image_bytes):
    """Zero-cost local enhancement: auto-contrast, brightness/color balance, crisp sharpen, 4:5 studio card."""
    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img).convert('RGB')
    img = ImageOps.autocontrast(img, cutoff=1)
    img = ImageEnhance.Brightness(img).enhance(1.06)
    img = ImageEnhance.Color(img).enhance(1.08)
    img = ImageEnhance.Sharpness(img).enhance(1.22)

    canvas_w, canvas_h = 960, 1200
    pad = 44
    resample = getattr(Image, 'Resampling', Image).LANCZOS
    img.thumbnail((canvas_w - pad * 2, canvas_h - pad * 2), resample)
    canvas = Image.new('RGB', (canvas_w, canvas_h), (247, 248, 245))
    x = (canvas_w - img.width) // 2
    y = (canvas_h - img.height) // 2
    canvas.paste(img, (x, y))

    out = io.BytesIO()
    canvas.save(out, format='JPEG', quality=88, optimize=True)
    return out.getvalue()


def create_studio_product_photo(image_bytes, mime_type='image/jpeg', category_name='', subcategory_name=''):
    """Zero-cost local studio polish & 4:5 e-commerce framing fallback (no Gemini Image API)."""
    return {
        'image_bytes': _pillow_studio_polish(image_bytes),
        'mime_type': 'image/jpeg',
        'studio_mode': 'studio_polish',
        'notice': 'Applied free Studio Light & 4:5 e-commerce framing.',
    }


STUDIO_TEMPLATE_DIR = Path(__file__).resolve().parent / 'studio_templates'


def _normalize_jpeg_bytes(raw_bytes, max_side=1200, quality=90):
    img = Image.open(io.BytesIO(raw_bytes))
    img = ImageOps.exif_transpose(img).convert('RGB')
    resample = getattr(Image, 'Resampling', Image).LANCZOS
    img.thumbnail((max_side, max_side), resample)
    out = io.BytesIO()
    img.save(out, format='JPEG', quality=quality, optimize=True)
    return out.getvalue()


def _resize_and_pad_garment(raw_bytes, target_size=(768, 1024), pad_color=(255, 255, 255)):
    """Aspect-preserving garment normalize & symmetric pad onto 3:4 canvas (inspired by FASHN AspectPreserveResize + PadToShape)."""
    img = Image.open(io.BytesIO(raw_bytes))
    img = ImageOps.exif_transpose(img).convert('RGB')
    tw, th = target_size
    margin = 24
    inner_w, inner_h = max(64, tw - margin * 2), max(64, th - margin * 2)
    scale = min(inner_w / max(1, img.width), inner_h / max(1, img.height))
    nw = max(1, int(round(img.width * scale)))
    nh = max(1, int(round(img.height * scale)))
    resample = getattr(Image, 'Resampling', Image).LANCZOS
    resized = img.resize((nw, nh), resample)

    canvas = Image.new('RGB', (tw, th), pad_color)
    canvas.paste(resized, ((tw - nw) // 2, (th - nh) // 2))
    out = io.BytesIO()
    canvas.save(out, format='JPEG', quality=92, optimize=True)
    return out.getvalue()


def _frame_studio_4x5(raw_bytes, target_size=(960, 1200)):
    """Match VTON 3:4 output onto uniform 4:5 catalog frame using studio backdrop border fill without cropping faces/shoes."""
    img = Image.open(io.BytesIO(raw_bytes))
    img = ImageOps.exif_transpose(img).convert('RGB')
    tw, th = target_size
    scale = min(tw / max(1, img.width), th / max(1, img.height))
    nw = max(1, int(round(img.width * scale)))
    nh = max(1, int(round(img.height * scale)))
    resample = getattr(Image, 'Resampling', Image).LANCZOS
    resized = img.resize((nw, nh), resample)

    arr = np.asarray(resized, dtype=np.uint8)
    border_px = np.concatenate([arr[0, :], arr[:, 0], arr[:, -1]], axis=0)
    fill_rgb = tuple(int(v) for v in np.median(border_px, axis=0))
    canvas = Image.new('RGB', (tw, th), fill_rgb)
    canvas.paste(resized, ((tw - nw) // 2, (th - nh) // 2))
    out = io.BytesIO()
    canvas.save(out, format='JPEG', quality=90, optimize=True)
    return out.getvalue()


def _pick_studio_templates(
    category_name='',
    subcategory_name='',
    product_name='',
    model_gender='auto',
    shot_count=3,
    shot_mode='all',
) -> List[Dict[str, object]]:
    gender = (model_gender or 'auto').strip().lower()
    mode = (shot_mode or 'all').strip().lower()
    text = f"{category_name} {subcategory_name} {product_name}".strip().lower()
    is_women = gender == 'women' or (
        gender == 'auto' and any(k in text for k in ('women', 'woman', 'girl', 'ladies', 'saree', 'kurti', 'kurta', 'anarkali', 'salwar', 'dress'))
    )
    is_ethnic = any(k in text for k in ('kurti', 'kurta', 'saree', 'ethnic', 'anarkali', 'salwar', 'lehenga', 'dupatta'))
    is_casual = any(k in text for k in ('tee', 't-shirt', 'tshirt', 'casual', 'hoodie', 'jacket', 'denim', 'oversized', 'polo', 'top', 'jean'))
    is_short_sleeve = any(k in text for k in ('half sleeve', 'short sleeve', 'sleeveless', 'tee', 't-shirt', 'tshirt', 'polo'))

    ghost_path = (
        STUDIO_TEMPLATE_DIR / 'mannequin_front_v2.jpg'
        if is_short_sleeve and (STUDIO_TEMPLATE_DIR / 'mannequin_front_v2.jpg').exists()
        else STUDIO_TEMPLATE_DIR / 'mannequin_front.jpg'
    )
    ghost_tpl = {'id': 'mannequin_ghost', 'label': '3D Ghost Mannequin', 'path': ghost_path, 'ghost': True}
    if is_women:
        first_women = (
            {'id': 'woman_ethnic', 'label': 'Model Ethnic', 'path': STUDIO_TEMPLATE_DIR / 'woman_studio_ethnic.jpg', 'ghost': False}
            if is_ethnic and (STUDIO_TEMPLATE_DIR / 'woman_studio_ethnic.jpg').exists()
            else {'id': 'woman_front', 'label': 'Model Front', 'path': STUDIO_TEMPLATE_DIR / 'woman_studio_front.jpg', 'ghost': False}
        )
        second_women = (
            {'id': 'woman_walk', 'label': 'Model Walk', 'path': STUDIO_TEMPLATE_DIR / 'woman_studio_walk.jpg', 'ghost': False}
            if is_casual and not is_ethnic and (STUDIO_TEMPLATE_DIR / 'woman_studio_walk.jpg').exists()
            else {'id': 'woman_editorial', 'label': 'Model Editorial', 'path': STUDIO_TEMPLATE_DIR / 'woman_studio_editorial.jpg', 'ghost': False}
        )
        model_tpls = [first_women, second_women]
    else:
        first_men = (
            {'id': 'man_casual', 'label': 'Model Casual', 'path': STUDIO_TEMPLATE_DIR / 'man_studio_casual.jpg', 'ghost': False}
            if is_casual and (STUDIO_TEMPLATE_DIR / 'man_studio_casual.jpg').exists()
            else {'id': 'man_front', 'label': 'Model Front', 'path': STUDIO_TEMPLATE_DIR / 'man_studio_front.jpg', 'ghost': False}
        )
        second_men = (
            {'id': 'man_front', 'label': 'Model Front', 'path': STUDIO_TEMPLATE_DIR / 'man_studio_front.jpg', 'ghost': False}
            if first_men['id'] == 'man_casual'
            else {'id': 'man_editorial', 'label': 'Model Editorial', 'path': STUDIO_TEMPLATE_DIR / 'man_studio_editorial.jpg', 'ghost': False}
        )
        model_tpls = [first_men, second_men]

    if mode == 'ghost':
        candidates = [ghost_tpl]
    elif mode == 'models':
        candidates = model_tpls
    else:
        candidates = [ghost_tpl] + model_tpls

    existing = [c for c in candidates if c['path'].exists()]
    count = max(1, min(3, int(shot_count or 3)))
    return existing[:count]


def _pick_hf_tokens() -> List[str]:
    raw_multi = getattr(settings, 'HF_TOKENS', '') or os.environ.get('HF_TOKENS', '')
    raw_single = getattr(settings, 'HF_TOKEN', '') or os.environ.get('HF_TOKEN', '')
    tokens = []
    for chunk in f"{raw_multi},{raw_single}".split(','):
        tok = chunk.strip()
        if tok and tok not in tokens:
            tokens.append(tok)
    return tokens


def _extract_ghost_garment(res_bytes, tpl_bytes, is_upper=True):
    """Isolate dressed upper garment from mannequin output onto pure #ffffff 4:5 catalog frame."""
    if not is_upper:
        return _normalize_jpeg_bytes(res_bytes)
    try:
        res = Image.open(io.BytesIO(res_bytes)).convert('RGB')
        tpl = Image.open(io.BytesIO(tpl_bytes)).convert('RGB').resize(res.size, Image.Resampling.LANCZOS)
        H, W = res.height, res.width
        a = np.asarray(tpl, dtype=np.int16)
        b = np.asarray(res, dtype=np.int16)
        diff = np.abs(a - b).mean(axis=2)
        sat = np.ptp(b, axis=2)

        m = (diff > 30)
        low_y = int(H * 0.625)
        m[low_y:, :] &= (diff[low_y:, :] > 45) | (sat[low_y:, :] > 24)
        m[low_y:, int(W * 0.28):int(W * 0.72)] &= (sat[low_y:, int(W * 0.28):int(W * 0.72)] > 24) | (diff[low_y:, int(W * 0.28):int(W * 0.72)] > 58)
        m[int(H * 0.745):, :] = False

        # Downscale 2x during morphological cleanup & BFS for sub-100ms speed
        m_img = Image.fromarray(m.astype(np.uint8) * 255)
        m_img = m_img.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MaxFilter(9))
        m_img = m_img.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))
        sw, sh = max(32, W // 2), max(32, H // 2)
        sm = np.asarray(m_img.resize((sw, sh), Image.Resampling.NEAREST)) > 128

        visited = np.zeros_like(sm, dtype=bool)
        best_comp, best_size = None, 0
        for sy in range(sh):
            for sx in range(sw):
                if sm[sy, sx] and not visited[sy, sx]:
                    q = deque([(sy, sx)])
                    visited[sy, sx] = True
                    comp = []
                    while q:
                        cy, cx = q.popleft()
                        comp.append((cy, cx))
                        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                            if 0 <= ny < sh and 0 <= nx < sw and sm[ny, nx] and not visited[ny, nx]:
                                visited[ny, nx] = True
                                q.append((ny, nx))
                    if len(comp) > best_size:
                        best_size = len(comp)
                        best_comp = comp

        if not best_comp or best_size < (sh * sw * 0.015):
            return _normalize_jpeg_bytes(res_bytes)

        clean_sm = np.zeros_like(sm, dtype=bool)
        ys_c, xs_c = zip(*best_comp)
        clean_sm[ys_c, xs_c] = True

        # Fill enclosed pinholes via border flood-fill
        bg = np.zeros_like(clean_sm, dtype=bool)
        q = deque([(0, 0), (0, sw - 1), (sh - 1, 0), (sh - 1, sw - 1)])
        for y0, x0 in list(q):
            if not clean_sm[y0, x0]:
                bg[y0, x0] = True
        while q:
            cy, cx = q.popleft()
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < sh and 0 <= nx < sw and not clean_sm[ny, nx] and not bg[ny, nx]:
                    bg[ny, nx] = True
                    q.append((ny, nx))
        clean_sm = ~bg

        clean_m = np.asarray(Image.fromarray(clean_sm.astype(np.uint8) * 255).resize((W, H), Image.Resampling.BILINEAR)) > 128
        res_arr = np.asarray(res, dtype=np.uint8).copy()
        ys_g, xs_g = np.where(clean_m)
        if not len(ys_g) or not len(xs_g):
            return _normalize_jpeg_bytes(res_bytes)

        # Flipped & depth-shaded inner collar reflection so open collar shows realistic 3D inside lining
        top_y = int(ys_g.min())
        neck_band_h = int(H * 0.165)
        x_lo, x_hi = int(W * 0.35), int(W * 0.65)
        for dy in range(6, min(neck_band_h, H - top_y)):
            yy = top_y + dy
            row_x = np.where(clean_m[yy, x_lo:x_hi])[0]
            if len(row_x) >= 2:
                gaps = np.where(np.diff(row_x) > 8)[0]
                if len(gaps) > 0:
                    g0 = x_lo + int(row_x[gaps[0]])
                    g1 = x_lo + int(row_x[gaps[0] + 1])
                    span = g1 - g0
                    if span > 8:
                        mid_x = (g0 + g1) / 2.0
                        xs_line = np.arange(g0, g1)
                        norm_x = (xs_line - mid_x) / max(1.0, span / 2.0)
                        arch_y = top_y + 12 + 10 * (norm_x ** 2)
                        keep_cols = yy >= arch_y
                        if keep_cols.any():
                            cols = xs_line[keep_cols]
                            nx = norm_x[keep_cols]
                            # Sample mirrored actual collar fabric pixels vertically below gap bottom when possible
                            src_y = min(H - 1, yy + max(18, int(neck_band_h * 0.72) - dy))
                            src_x = np.where(clean_m[src_y, x_lo:x_hi], np.arange(x_lo, x_hi), -1)
                            valid_sx = src_x[src_x >= 0]
                            if len(valid_sx) > 0:
                                mapped = valid_sx[np.clip(((cols - g0) / max(1, span) * len(valid_sx)).astype(int), 0, len(valid_sx) - 1)]
                                fabric = b[src_y, mapped].astype(np.float32)
                            else:
                                fabric = b[min(H - 1, yy), np.clip(cols, 0, W - 1)].astype(np.float32)
                            shade = (0.58 - 0.16 * (dy / max(1, neck_band_h)) + 0.14 * (nx ** 2))[:, None]
                            res_arr[yy, cols] = np.clip(fabric * shade, 14, 185).astype(np.uint8)
                            clean_m[yy, cols] = True

        # Smooth anti-halo border band: suppress bright edge fringe against mannequin light grey
        eroded = np.asarray(Image.fromarray(clean_m.astype(np.uint8) * 255).filter(ImageFilter.MinFilter(3))) > 128
        edge_band = clean_m & (~eroded)
        luma_b = res_arr.astype(np.float32).mean(axis=2)
        halo = edge_band & (luma_b > 205) & (diff < 52)
        clean_m[halo] = False

        soft = Image.fromarray(clean_m.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(1.1))
        s_arr = np.asarray(soft, dtype=np.float32) / 255.0
        white = np.full_like(res_arr, 255, dtype=np.float32)
        comp = res_arr.astype(np.float32) * s_arr[..., None] + white * (1.0 - s_arr[..., None])
        out = Image.fromarray(np.clip(comp, 0, 255).astype(np.uint8))

        ys, xs = np.where(s_arr > 0.35)
        pad = 24
        crop = out.crop((max(0, int(xs.min()) - pad), max(0, int(ys.min()) - pad), min(W, int(xs.max()) + pad), min(H, int(ys.max()) + pad)))
        crop.thumbnail((820, 1020), Image.Resampling.LANCZOS)
        card = Image.new('RGB', (960, 1200), (255, 255, 255))
        card.paste(crop, ((960 - crop.width) // 2, (1200 - crop.height) // 2))
        buf = io.BytesIO()
        card.save(buf, format='JPEG', quality=90, optimize=True)
        return buf.getvalue()
    except Exception as exc:
        logger.warning('Ghost garment extraction fallback: %s', exc)
        return _normalize_jpeg_bytes(res_bytes)


def _pick_garment_type(category_name='', subcategory_name=''):
    text = f"{category_name} {subcategory_name}".lower()
    if any(k in text for k in ('jean', 'pant', 'trouser', 'chino', 'short', 'skirt', 'jogger', 'bottom')):
        return 'lower_body'
    if any(k in text for k in ('dress', 'gown', 'kurti', 'saree', 'onepiece', 'suit')):
        return 'dresses'
    return 'upper_body'


def _consume_gradio_sse(sse_resp, base_url, headers):
    event_name = None
    for line in sse_resp.iter_lines(decode_unicode=True):
        if not line:
            continue
        if line.startswith('event:'):
            event_name = line[6:].strip()
        elif line.startswith('data:'):
            if event_name == 'heartbeat':
                continue
            raw_data = line[5:].strip()
            if event_name == 'error':
                if 'quota' in raw_data.lower() or 'zerogpu' in raw_data.lower():
                    raise RuntimeError('zerogpu_quota')
                raise RuntimeError(f'gradio_error:{raw_data[:160]}')
            if event_name == 'complete':
                parsed = json.loads(raw_data)
                first = parsed[0] if isinstance(parsed, list) and parsed else None
                if isinstance(first, list) and first:
                    first = first[0]
                img_obj = first.get('image') if isinstance(first, dict) and 'image' in first else first
                img_url = img_obj.get('url') if isinstance(img_obj, dict) else None
                if not img_url and isinstance(img_obj, dict) and img_obj.get('path'):
                    img_url = f"{base_url}/file={img_obj['path']}"
                if not img_url:
                    raise RuntimeError('gradio_missing_url')
                dl = requests.get(img_url, headers=headers, timeout=30)
                dl.raise_for_status()
                return _normalize_jpeg_bytes(dl.content)
    raise RuntimeError('gradio_no_complete')


def _upload_gradio_pair(base_url, api_prefix, person_bytes, garment_bytes, headers):
    def _up(name, data):
        r = requests.post(
            f'{base_url}{api_prefix}/upload',
            files={'files': (name, data, 'image/jpeg')},
            headers=headers,
            timeout=20,
        )
        r.raise_for_status()
        return r.json()[0]

    return _up('person.jpg', person_bytes), _up('garment.jpg', garment_bytes)


def _call_idm_vton_space(base_url, person_bytes, garment_bytes, garment_des, hf_token='', timeout_sec=80):
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}
    p_path, g_path = _upload_gradio_pair(base_url, '', person_bytes, garment_bytes, headers)
    call_res = requests.post(
        f'{base_url}/call/tryon',
        headers=headers,
        json={
            'data': [
                {'background': {'path': p_path, 'meta': {'_type': 'gradio.FileData'}}, 'layers': [], 'composite': None},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                garment_des or 'Fashion clothing garment',
                True,
                False,
                28,
                42,
            ]
        },
        timeout=20,
    )
    call_res.raise_for_status()
    eid = call_res.json()['event_id']
    sse = requests.get(f'{base_url}/call/tryon/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, base_url, headers)


def _call_leffa_gradio(person_bytes, garment_bytes, garment_type='upper_body', hf_token='', timeout_sec=80):
    base_url = 'https://franciszzj-leffa.hf.space'
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}
    p_path, g_path = _upload_gradio_pair(base_url, '/gradio_api', person_bytes, garment_bytes, headers)
    call_res = requests.post(
        f'{base_url}/gradio_api/call/leffa_predict_vt',
        headers=headers,
        json={
            'data': [
                {'path': p_path, 'meta': {'_type': 'gradio.FileData'}},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                False,
                28,
                2.5,
                42,
                'viton_hd',
                garment_type or 'upper_body',
                False,
            ]
        },
        timeout=20,
    )
    call_res.raise_for_status()
    eid = call_res.json()['event_id']
    sse = requests.get(f'{base_url}/gradio_api/call/leffa_predict_vt/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, f'{base_url}/gradio_api', headers)


def _resolve_kolors_fn_index(base_url):
    try:
        cfg = requests.get(f'{base_url}/config', timeout=10).json()
        comps = {c.get('id'): c for c in cfg.get('components', [])}
        for idx, dep in enumerate(cfg.get('dependencies', [])):
            inputs = dep.get('inputs') or []
            outputs = dep.get('outputs') or []
            targets = dep.get('targets') or []
            btn_hit = any(
                str((comps.get(t[0]) or {}).get('props', {}).get('value') or '').strip().lower() == 'run'
                for t in targets if isinstance(t, list) and t
            )
            if (btn_hit or len(inputs) == 4) and len(outputs) >= 1 and len(inputs) >= 2:
                return idx
    except Exception:
        pass
    return 2


def _call_kolors_gradio(person_bytes, garment_bytes, timeout_sec=110):
    """Kuaishou official Kolors Virtual Try-On Space (dedicated backend, avoids HF ZeroGPU IP quota)."""
    base_url = 'https://kwai-kolors-kolors-virtual-try-on.hf.space'
    p_path, g_path = _upload_gradio_pair(base_url, '', person_bytes, garment_bytes, {})
    fn_index = _resolve_kolors_fn_index(base_url)
    session_hash = uuid.uuid4().hex[:12]

    join_res = requests.post(
        f'{base_url}/queue/join',
        json={
            'data': [
                {'path': p_path, 'meta': {'_type': 'gradio.FileData'}},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                42,
                False,
            ],
            'fn_index': fn_index,
            'session_hash': session_hash,
        },
        timeout=20,
    )
    join_res.raise_for_status()
    sse = requests.get(f'{base_url}/queue/data?session_hash={session_hash}', stream=True, timeout=timeout_sec)
    for line in sse.iter_lines(decode_unicode=True):
        if not line or not line.startswith('data:'):
            continue
        msg = json.loads(line[5:].strip())
        mtype = msg.get('msg')
        if mtype == 'process_completed':
            if not msg.get('success', True):
                raise RuntimeError(f"kolors_error:{str(msg)[:160]}")
            out = (msg.get('output') or {}).get('data') or []
            first = out[0] if out else None
            img_url = first.get('url') if isinstance(first, dict) else None
            if not img_url and isinstance(first, dict) and first.get('path'):
                img_url = f"{base_url}/file={first['path']}"
            if not img_url:
                raise RuntimeError('kolors_missing_url')
            dl = requests.get(img_url, timeout=30)
            dl.raise_for_status()
            return _normalize_jpeg_bytes(dl.content)
        if mtype == 'queue_full':
            raise RuntimeError('kolors_queue_full')
    raise RuntimeError('kolors_no_complete')


def _call_fashn_vton_space(base_url, person_bytes, garment_bytes, garment_type='upper_body', hf_token='', timeout_sec=80):
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}
    p_path, g_path = _upload_gradio_pair(base_url, '/gradio_api', person_bytes, garment_bytes, headers)
    cat_map = {'lower_body': 'bottoms', 'dresses': 'one-pieces'}
    fashn_cat = cat_map.get(garment_type, 'tops')
    call_res = requests.post(
        f'{base_url}/gradio_api/call/try_on',
        headers=headers,
        json={
            'data': [
                {'path': p_path, 'meta': {'_type': 'gradio.FileData'}},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                fashn_cat,
                'flat-lay',
                32,
                1.5,
                42,
                True,
            ]
        },
        timeout=20,
    )
    call_res.raise_for_status()
    eid = call_res.json()['event_id']
    sse = requests.get(f'{base_url}/gradio_api/call/try_on/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, f'{base_url}/gradio_api', headers)


def _call_catvton_gradio(person_bytes, garment_bytes, garment_type='upper_body', hf_token='', timeout_sec=80):
    base_url = 'https://multimodalart-catvton-zerogpu.hf.space'
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}
    p_path, g_path = _upload_gradio_pair(base_url, '/gradio_api', person_bytes, garment_bytes, headers)
    cloth_map = {'lower_body': 'lower', 'dresses': 'overall'}
    cloth_type = cloth_map.get(garment_type, 'upper')
    call_res = requests.post(
        f'{base_url}/gradio_api/call/submit_function',
        headers=headers,
        json={
            'data': [
                {'background': {'path': p_path, 'meta': {'_type': 'gradio.FileData'}}, 'layers': [], 'composite': None},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                cloth_type,
                35,
                2.5,
                42,
                'result only',
            ]
        },
        timeout=20,
    )
    call_res.raise_for_status()
    eid = call_res.json()['event_id']
    sse = requests.get(f'{base_url}/gradio_api/call/submit_function/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, f'{base_url}/gradio_api', headers)


def generate_ecommerce_photoshoot(
    image_bytes,
    mime_type='image/jpeg',
    category_name='',
    subcategory_name='',
    color_hint='',
    product_name='',
    model_gender='auto',
    shot_count=3,
    shot_mode='all',
):
    """Generate 3D Ghost Mannequin & AI Model studio photos from a single garment upload (no Gemini)."""
    if not image_bytes:
        return {'shots': [], 'quota_exhausted': False, 'notice': 'No garment photo provided.'}

    garment_des = ' '.join(
        part for part in [(color_hint or '').strip(), (product_name or '').strip(), (subcategory_name or category_name or 'garment').strip()] if part
    )
    garment_type = _pick_garment_type(category_name, subcategory_name)
    prepared_garment = _resize_and_pad_garment(image_bytes, target_size=(768, 1024))
    templates = _pick_studio_templates(
        category_name=category_name,
        subcategory_name=subcategory_name,
        product_name=product_name,
        model_gender=model_gender,
        shot_count=shot_count,
        shot_mode=shot_mode,
    )
    hf_tokens = _pick_hf_tokens()

    def _run_template(item):
        tpl_idx, tpl = item
        person_bytes = tpl['path'].read_bytes()
        tok = hf_tokens[tpl_idx % len(hf_tokens)] if hf_tokens else ''
        engines = [
            ('kolors', lambda p: _call_kolors_gradio(p, prepared_garment)),
            ('fashn_vton', lambda p: _call_fashn_vton_space('https://fashn-ai-fashn-vton-1-5.hf.space', p, prepared_garment, garment_type=garment_type, hf_token=tok)),
            ('fashn_vton_mirror', lambda p: _call_fashn_vton_space('https://nymbo-fashn-vton-1-5.hf.space', p, prepared_garment, garment_type=garment_type, hf_token=tok)),
            ('catvton', lambda p: _call_catvton_gradio(p, prepared_garment, garment_type=garment_type, hf_token=tok)),
            ('idm_vton', lambda p: _call_idm_vton_space('https://yisol-idm-vton.hf.space', p, prepared_garment, garment_des, hf_token=tok)),
            ('nymbo_vton', lambda p: _call_idm_vton_space('https://nymbo-virtual-try-on.hf.space', p, prepared_garment, garment_des, hf_token=tok)),
            ('leffa', lambda p: _call_leffa_gradio(p, prepared_garment, garment_type=garment_type, hf_token=tok)),
        ]
        local_quota = False
        for engine_id, runner in engines:
            try:
                out_bytes = runner(person_bytes)
                if out_bytes:
                    if tpl.get('ghost'):
                        out_bytes = _extract_ghost_garment(out_bytes, person_bytes, is_upper=(garment_type != 'lower_body'))
                    else:
                        out_bytes = _frame_studio_4x5(out_bytes, target_size=(960, 1200))
                    return (
                        {
                            'id': tpl['id'],
                            'label': tpl['label'],
                            'mime_type': 'image/jpeg',
                            'data_url': f"data:image/jpeg;base64,{base64.b64encode(out_bytes).decode('ascii')}",
                            'engine': engine_id,
                        },
                        local_quota,
                    )
            except RuntimeError as exc:
                if 'zerogpu_quota' in str(exc):
                    local_quota = True
                logger.warning('%s failed for %s: %s', engine_id, tpl['id'], exc)
            except Exception as exc:
                logger.warning('%s error for %s: %s', engine_id, tpl['id'], exc)
        return None, local_quota

    shots = []
    quota_hit = False
    max_workers = max(1, min(3, len(templates)))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for shot_obj, hit_quota in pool.map(_run_template, enumerate(templates)):
            if hit_quota:
                quota_hit = True
            if shot_obj:
                shots.append(shot_obj)

    if shots:
        return {
            'shots': shots,
            'quota_exhausted': False,
            'notice': f'Transferred outfit onto {len(shots)} studio model photo(s)!',
        }

    msg = (
        'Open-source GPU quota reached on shared servers. Add free HF_TOKENS in .env for dedicated free quota, or try again shortly.'
        if quota_hit
        else 'Virtual Try-On servers are busy right now. Your browser Studio cutout still works unlimited offline!'
    )
    return {'shots': [], 'quota_exhausted': quota_hit, 'notice': msg}
