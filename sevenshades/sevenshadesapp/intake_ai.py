"""Gemini Vision & Studio photo helper with deterministic fallback for Shopkeeper Quick Intake."""
import base64
import io
import json
import logging
import os
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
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


def _call_ootd_gradio(person_bytes, garment_bytes, hf_token='', timeout_sec=80):
    base_url = 'https://levihsu-ootdiffusion.hf.space'
    headers = {'Authorization': f'Bearer {hf_token}'} if hf_token else {}
    p_path, g_path = _upload_gradio_pair(base_url, '/gradio_api', person_bytes, garment_bytes, headers)
    call_res = requests.post(
        f'{base_url}/gradio_api/call/process_hd',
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
    sse = requests.get(f'{base_url}/gradio_api/call/process_hd/{eid}', headers=headers, stream=True, timeout=timeout_sec)
    return _consume_gradio_sse(sse, f'{base_url}/gradio_api', headers)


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
    """Transfer an uploaded garment onto bundled studio model photos via open-source VTON mirrors (no Gemini)."""
    if not image_bytes:
        return {'shots': [], 'quota_exhausted': False, 'notice': 'No garment photo provided.'}

    garment_des = ' '.join(
        part for part in [(color_hint or '').strip(), (product_name or '').strip(), (subcategory_name or category_name or 'garment').strip()] if part
    )
    garment_type = _pick_garment_type(category_name, subcategory_name)
    templates = _pick_studio_templates(category_name=category_name, model_gender=model_gender, shot_count=shot_count)
    hf_token = (getattr(settings, 'HF_TOKEN', '') or os.environ.get('HF_TOKEN', '')).strip()

    engines = [
        ('kolors', lambda p: _call_kolors_gradio(p, image_bytes)),
        ('idm_vton', lambda p: _call_idm_vton_space('https://yisol-idm-vton.hf.space', p, image_bytes, garment_des, hf_token=hf_token)),
        ('nymbo_vton', lambda p: _call_idm_vton_space('https://nymbo-virtual-try-on.hf.space', p, image_bytes, garment_des, hf_token=hf_token)),
        ('leffa', lambda p: _call_leffa_gradio(p, image_bytes, garment_type=garment_type, hf_token=hf_token)),
        ('ootdiffusion', lambda p: _call_ootd_gradio(p, image_bytes, hf_token=hf_token)),
    ]

    def _run_template(tpl):
        person_bytes = tpl['path'].read_bytes()
        local_quota = False
        for engine_id, runner in engines:
            try:
                out_bytes = runner(person_bytes)
                if out_bytes:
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
    max_workers = max(1, min(2, len(templates)))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        for shot_obj, hit_quota in pool.map(_run_template, templates):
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
        'Open-source GPU quota reached on shared servers. Add a free HF_TOKEN in .env for dedicated free quota, or try again shortly.'
        if quota_hit
        else 'Virtual Try-On servers are busy right now. Your browser Studio cutout still works unlimited offline!'
    )
    return {'shots': [], 'quota_exhausted': quota_hit, 'notice': msg}
