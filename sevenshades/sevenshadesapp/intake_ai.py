"""Gemini Vision & Studio photo helper with deterministic fallback for Shopkeeper Quick Intake."""
import base64
import io
import json
import logging
import os
import re
from pathlib import Path
from typing import Dict, List

import requests
from django.conf import settings
from PIL import Image, ImageEnhance, ImageOps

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
    """Turn a raw shop photo into an e-commerce studio photo via Gemini Image AI, with Pillow fallback."""
    api_key = (getattr(settings, 'GEMINI_API_KEY', '') or os.environ.get('GEMINI_API_KEY', '')).strip()
    if api_key and image_bytes:
        garment = subcategory_name or category_name or 'clothing garment'
        prompt = (
            f"Create a clean e-commerce catalog product photo of this exact {garment}. "
            "CRITICAL: Keep the garment's exact fabric, color, pattern, print, buttons, collar, and fit 100% identical. "
            "Remove any messy shop background, hands, plastic bags, or price tags, and present the garment neatly centered "
            "on a clean soft warm-ivory studio background with natural softbox lighting and subtle drop shadow."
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
                'responseModalities': ['IMAGE', 'TEXT'],
            },
        }
        saw_quota_limit = False
        for model_name in ['gemini-2.5-flash-image', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image']:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
            try:
                resp = requests.post(url, json=payload, timeout=25)
                if resp.status_code == 429:
                    saw_quota_limit = True
                    logger.warning('Gemini image model %s returned HTTP 429 quota limit', model_name)
                    continue
                if resp.status_code != 200:
                    logger.warning('Gemini image model %s returned HTTP %s', model_name, resp.status_code)
                    continue
                parts = resp.json()['candidates'][0]['content']['parts']
                for part in parts:
                    inline = part.get('inlineData') or part.get('inline_data')
                    if inline and inline.get('data'):
                        raw = base64.b64decode(inline['data'])
                        return {
                            'image_bytes': raw,
                            'mime_type': inline.get('mimeType') or 'image/png',
                            'studio_mode': 'gemini_image',
                            'notice': 'Studio e-commerce photo generated with Gemini Image AI.',
                        }
            except Exception as exc:
                logger.warning('Gemini image studio failed for %s: %s', model_name, exc)

        polished = _pillow_studio_polish(image_bytes)
        notice = (
            'Gemini image-gen requires a billed AI Studio plan (429 quota); applied free Studio Light & 4:5 e-commerce framing instead.'
            if saw_quota_limit
            else 'Gemini image endpoint unavailable; applied free Studio Light & 4:5 e-commerce framing.'
        )
        return {
            'image_bytes': polished,
            'mime_type': 'image/jpeg',
            'studio_mode': 'studio_polish',
            'notice': notice,
        }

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


def _pick_studio_templates(category_name='', model_gender='auto', shot_count=2) -> List[Dict[str, object]]:
    gender = (model_gender or 'auto').strip().lower()
    cat = (category_name or '').strip().lower()
    is_women = gender == 'women' or (
        gender == 'auto' and any(k in cat for k in ('women', 'woman', 'girl', 'ladies', 'saree', 'kurti', 'dress'))
    )
    if is_women:
        candidates = [
            {'id': 'woman_front', 'label': 'Model Front', 'path': STUDIO_TEMPLATE_DIR / 'woman_studio_front.jpg'},
            {'id': 'woman_editorial', 'label': 'Model Editorial', 'path': STUDIO_TEMPLATE_DIR / 'woman_studio_editorial.jpg'},
        ]
    else:
        candidates = [
            {'id': 'man_front', 'label': 'Model Front', 'path': STUDIO_TEMPLATE_DIR / 'man_studio_front.jpg'},
            {'id': 'man_editorial', 'label': 'Model Editorial', 'path': STUDIO_TEMPLATE_DIR / 'man_studio_editorial.jpg'},
        ]
    existing = [c for c in candidates if c['path'].exists()]
    count = max(1, min(2, int(shot_count or 2)))
    return existing[:count]


def _call_gemini_image_prompt(image_bytes, mime_type, prompt_text, timeout_sec=28):
    api_key = (getattr(settings, 'GEMINI_API_KEY', '') or os.environ.get('GEMINI_API_KEY', '')).strip()
    if not api_key or not image_bytes:
        return None, 'no_key'

    payload = {
        'contents': [{
            'parts': [
                {'text': prompt_text},
                {
                    'inlineData': {
                        'mimeType': mime_type or 'image/jpeg',
                        'data': base64.b64encode(image_bytes).decode('ascii'),
                    }
                },
            ]
        }],
        'generationConfig': {'responseModalities': ['IMAGE', 'TEXT']},
    }
    saw_quota = False
    for model_name in ['gemini-2.5-flash-image', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image']:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        try:
            resp = requests.post(url, json=payload, timeout=timeout_sec)
            if resp.status_code == 429:
                saw_quota = True
                continue
            if resp.status_code != 200:
                continue
            parts = resp.json()['candidates'][0]['content']['parts']
            for part in parts:
                inline = part.get('inlineData') or part.get('inline_data')
                if inline and inline.get('data'):
                    raw = base64.b64decode(inline['data'])
                    return _normalize_jpeg_bytes(raw), 'ok'
        except Exception as exc:
            logger.warning('Gemini image prompt failed for %s: %s', model_name, exc)
    return None, ('quota_429' if saw_quota else 'unavailable')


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


def _call_idm_vton_gradio(person_bytes, garment_bytes, garment_des, hf_token='', timeout_sec=80):
    base = 'https://yisol-idm-vton.hf.space'
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}

    def _up(name, data):
        r = requests.post(f'{base}/upload', files={'files': (name, data, 'image/jpeg')}, headers=headers, timeout=20)
        r.raise_for_status()
        return r.json()[0]

    p_path = _up('person.jpg', person_bytes)
    g_path = _up('garment.jpg', garment_bytes)
    call_res = requests.post(
        f'{base}/call/tryon',
        headers=headers,
        json={
            'data': [
                {'background': {'path': p_path, 'meta': {'_type': 'gradio.FileData'}}, 'layers': [], 'composite': None},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                garment_des or 'Fashion clothing top garment',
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
    sse = requests.get(f'{base}/call/tryon/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, base, headers)


def _call_ootd_gradio(person_bytes, garment_bytes, hf_token='', timeout_sec=80):
    base = 'https://levihsu-ootdiffusion.hf.space'
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}

    def _up(name, data):
        r = requests.post(f'{base}/gradio_api/upload', files={'files': (name, data, 'image/jpeg')}, headers=headers, timeout=20)
        r.raise_for_status()
        return r.json()[0]

    p_path = _up('person.jpg', person_bytes)
    g_path = _up('garment.jpg', garment_bytes)
    call_res = requests.post(
        f'{base}/gradio_api/call/process_hd',
        headers=headers,
        json={
            'data': [
                {'path': p_path, 'meta': {'_type': 'gradio.FileData'}},
                {'path': g_path, 'meta': {'_type': 'gradio.FileData'}},
                1,
                22,
                2.2,
                42,
            ]
        },
        timeout=20,
    )
    call_res.raise_for_status()
    eid = call_res.json()['event_id']
    sse = requests.get(f'{base}/gradio_api/call/process_hd/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, f'{base}/gradio_api', headers)


def generate_ecommerce_photoshoot(
    image_bytes,
    mime_type='image/jpeg',
    category_name='',
    subcategory_name='',
    color_hint='',
    product_name='',
    model_gender='auto',
    shot_count=2,
):
    """Generate Ghost Mannequin & AI Model studio photos from a single garment upload."""
    if not image_bytes:
        return {'shots': [], 'quota_exhausted': False, 'notice': 'No garment photo provided.'}

    garment_des = ' '.join(
        part for part in [(color_hint or '').strip(), (product_name or '').strip(), (subcategory_name or category_name or 'garment').strip()] if part
    )
    templates = _pick_studio_templates(category_name=category_name, model_gender=model_gender, shot_count=shot_count)
    shots = []
    quota_hit = False

    # 1. Try Gemini Image AI if billing/quota is available (produces both 3D Ghost Mannequin + AI Model)
    gemini_prompts = [
        (
            'ghost_mannequin',
            '3D Ghost Mannequin',
            f"Convert only this exact {garment_des} into a crisp 3D invisible ghost mannequin front product photo on a pure #ffffff white background. "
            "Remove hangers, tags, overlapping clothes, and wrinkles while keeping the exact fabric texture, logo/patch, collar, zipper, and color 100% identical.",
        ),
        (
            'gemini_model',
            'AI Model Studio',
            f"Show a stylish young Indian {'woman' if 'woman' in templates[0]['id'] else 'man'} fashion model wearing this exact {garment_des} "
            "with matching studio trousers in a warm minimalist studio (Myntra/Zara editorial lighting), preserving every garment detail accurately.",
        ),
    ]
    for shot_id, label, prompt_text in gemini_prompts:
        out_bytes, status = _call_gemini_image_prompt(image_bytes, mime_type, prompt_text)
        if out_bytes:
            shots.append({
                'id': shot_id,
                'label': label,
                'mime_type': 'image/jpeg',
                'data_url': f"data:image/jpeg;base64,{base64.b64encode(out_bytes).decode('ascii')}",
                'engine': 'gemini_image',
            })
        elif status == 'quota_429':
            quota_hit = True
            break

    if shots:
        return {'shots': shots, 'quota_exhausted': False, 'notice': f'Generated {len(shots)} Gemini e-commerce shots.'}

    # 2. Free Hugging Face Virtual Try-On pipeline (yisol/IDM-VTON with OOTDiffusion fallback)
    hf_token = (getattr(settings, 'HF_TOKEN', '') or os.environ.get('HF_TOKEN', '')).strip()
    for tpl in templates:
        person_bytes = tpl['path'].read_bytes()
        out_bytes = None
        engine = ''
        try:
            out_bytes = _call_idm_vton_gradio(person_bytes, image_bytes, garment_des, hf_token=hf_token)
            engine = 'idm_vton'
        except RuntimeError as exc:
            if 'zerogpu_quota' in str(exc):
                quota_hit = True
            logger.warning('IDM-VTON failed for %s: %s', tpl['id'], exc)
        except Exception as exc:
            logger.warning('IDM-VTON error for %s: %s', tpl['id'], exc)

        if out_bytes is None:
            try:
                out_bytes = _call_ootd_gradio(person_bytes, image_bytes, hf_token=hf_token)
                engine = 'ootdiffusion'
            except RuntimeError as exc:
                if 'zerogpu_quota' in str(exc):
                    quota_hit = True
                logger.warning('OOTDiffusion failed for %s: %s', tpl['id'], exc)
            except Exception as exc:
                logger.warning('OOTDiffusion error for %s: %s', tpl['id'], exc)

        if out_bytes:
            shots.append({
                'id': tpl['id'],
                'label': tpl['label'],
                'mime_type': 'image/jpeg',
                'data_url': f"data:image/jpeg;base64,{base64.b64encode(out_bytes).decode('ascii')}",
                'engine': engine,
            })

    if shots:
        return {
            'shots': shots,
            'quota_exhausted': False,
            'notice': f'Generated {len(shots)} AI Model studio shot(s) using free Virtual Try-On!',
        }

    msg = (
        'Free AI GPU quota reached for now. Add a free HF_TOKEN in .env (for Hugging Face Virtual Try-On quota) or enable Gemini API billing, then try again.'
        if quota_hit
        else 'AI Model Virtual Try-On servers are busy right now. Your browser Studio cutout still works unlimited for free!'
    )
    return {'shots': [], 'quota_exhausted': quota_hit, 'notice': msg}
