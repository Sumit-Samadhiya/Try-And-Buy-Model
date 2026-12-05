import datetime
import hashlib
import hmac
import io
import logging
import os
import time
import urllib.parse
import xml.etree.ElementTree as ET

import requests
from django.conf import settings
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import DatabaseError
from PIL import Image, ImageOps

from sevenshadesapp.media_storage import (
    PersistentDatabaseMediaStorage,
    guess_content_type,
    normalize_media_path,
)

logger = logging.getLogger(__name__)

RESPONSIVE_VARIANT_WIDTHS = (320, 480, 640, 960, 1280, 1600)
CACHE_CONTROL_IMMUTABLE = 'public, max-age=31536000, immutable'
RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}


def _clean_env(name, default=''):
    val = getattr(settings, name, None)
    if val is None:
        val = os.environ.get(name, default)
    return str(val or '').strip()


def r2_is_configured():
    return all(
        bool(_clean_env(key))
        for key in ('R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME')
    )


def get_r2_public_base_url():
    custom = _clean_env('R2_PUBLIC_BASE_URL') or _clean_env('MEDIA_CDN_URL')
    return custom.rstrip('/')


def variant_key_for(canonical_key, width):
    normalized = normalize_media_path(canonical_key)
    if not normalized:
        return ''
    return f'{normalized}.w{int(width)}.webp'


def _hmac_sha256(key, msg):
    return hmac.new(key, msg.encode('utf-8'), hashlib.sha256).digest()


def _sigv4_signing_key(secret_key, date_stamp, region='auto', service='s3'):
    k_date = _hmac_sha256(('AWS4' + secret_key).encode('utf-8'), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    return _hmac_sha256(k_service, 'aws4_request')


def _canonical_uri(bucket, key=''):
    encoded_bucket = urllib.parse.quote(bucket.strip('/'), safe='-_.~')
    cleaned_key = key.lstrip('/')
    if not cleaned_key:
        return f'/{encoded_bucket}'
    encoded_key = urllib.parse.quote(cleaned_key, safe='/-_.~')
    return f'/{encoded_bucket}/{encoded_key}'


def _canonical_query(params):
    if not params:
        return ''
    pairs = []
    for k in sorted(params.keys()):
        v = params[k]
        pairs.append((
            urllib.parse.quote(str(k), safe='-_.~'),
            urllib.parse.quote(str(v), safe='-_.~'),
        ))
    return '&'.join(f'{k}={v}' for k, v in pairs)


class R2Client:
    """Minimal dependency-free AWS SigV4 client for Cloudflare R2 S3 API."""

    def __init__(
        self,
        account_id=None,
        access_key_id=None,
        secret_access_key=None,
        bucket_name=None,
        endpoint_url=None,
        timeout=20,
        max_retries=3,
        session=None,
    ):
        self.account_id = (account_id if account_id is not None else _clean_env('R2_ACCOUNT_ID')).strip()
        self.access_key_id = (access_key_id if access_key_id is not None else _clean_env('R2_ACCESS_KEY_ID')).strip()
        self.secret_access_key = (
            secret_access_key if secret_access_key is not None else _clean_env('R2_SECRET_ACCESS_KEY')
        ).strip()
        self.bucket_name = (bucket_name if bucket_name is not None else _clean_env('R2_BUCKET_NAME')).strip()
        default_endpoint = f'https://{self.account_id}.r2.cloudflarestorage.com' if self.account_id else ''
        self.endpoint_url = (endpoint_url if endpoint_url is not None else (_clean_env('R2_ENDPOINT_URL') or default_endpoint)).rstrip('/')
        self.timeout = timeout
        self.max_retries = max_retries
        self.session = session or requests.Session()

    @property
    def configured(self):
        return bool(self.account_id and self.access_key_id and self.secret_access_key and self.bucket_name and self.endpoint_url)

    def _signed_headers(self, method, canonical_uri, query_string='', payload=b'', extra_headers=None):
        now = datetime.datetime.now(datetime.timezone.utc)
        amz_date = now.strftime('%Y%m%dT%H%M%SZ')
        date_stamp = now.strftime('%Y%m%d')
        payload_hash = hashlib.sha256(payload or b'').hexdigest()
        host = urllib.parse.urlparse(self.endpoint_url).netloc

        headers = {
            'host': host,
            'x-amz-content-sha256': payload_hash,
            'x-amz-date': amz_date,
        }
        if extra_headers:
            for k, v in extra_headers.items():
                if v is not None:
                    headers[k.lower()] = str(v).strip()

        signed_header_names = sorted(headers.keys())
        canonical_headers = ''.join(f'{k}:{headers[k]}\n' for k in signed_header_names)
        signed_headers_str = ';'.join(signed_header_names)

        canonical_request = '\n'.join([
            method.upper(),
            canonical_uri,
            query_string,
            canonical_headers,
            signed_headers_str,
            payload_hash,
        ])
        credential_scope = f'{date_stamp}/auto/s3/aws4_request'
        string_to_sign = '\n'.join([
            'AWS4-HMAC-SHA256',
            amz_date,
            credential_scope,
            hashlib.sha256(canonical_request.encode('utf-8')).hexdigest(),
        ])
        signing_key = _sigv4_signing_key(self.secret_access_key, date_stamp, region='auto', service='s3')
        signature = hmac.new(signing_key, string_to_sign.encode('utf-8'), hashlib.sha256).hexdigest()

        authorization = (
            f'AWS4-HMAC-SHA256 Credential={self.access_key_id}/{credential_scope}, '
            f'SignedHeaders={signed_headers_str}, Signature={signature}'
        )
        req_headers = dict(headers)
        req_headers.pop('host', None)
        req_headers['Authorization'] = authorization
        return req_headers

    def _request(self, method, key='', params=None, data=b'', extra_headers=None, allow_not_found=False):
        if not self.configured:
            raise RuntimeError('Cloudflare R2 credentials are not configured.')

        canonical_uri = _canonical_uri(self.bucket_name, key)
        query_string = _canonical_query(params)
        url = f'{self.endpoint_url}{canonical_uri}'
        if query_string:
            url = f'{url}?{query_string}'

        payload = data if isinstance(data, (bytes, bytearray)) else bytes(data or b'')
        last_exc = None
        for attempt in range(self.max_retries + 1):
            headers = self._signed_headers(method, canonical_uri, query_string, payload, extra_headers=extra_headers)
            try:
                resp = self.session.request(
                    method=method.upper(),
                    url=url,
                    headers=headers,
                    data=payload if payload else None,
                    timeout=self.timeout,
                )
            except requests.RequestException as exc:
                last_exc = exc
                if attempt < self.max_retries:
                    time.sleep(min(0.4 * (2 ** attempt), 2.0))
                    continue
                raise RuntimeError(f'R2 {method} request error for {key}: {exc}') from exc

            if allow_not_found and resp.status_code == 404:
                return resp
            if resp.status_code in RETRYABLE_STATUS_CODES and attempt < self.max_retries:
                time.sleep(min(0.4 * (2 ** attempt), 2.0))
                continue
            if resp.status_code >= 400:
                snippet = (resp.text or '')[:240]
                raise RuntimeError(f'R2 {method} failed ({resp.status_code}) for {key}: {snippet}')
            return resp

        raise RuntimeError(f'R2 {method} exhausted retries for {key}: {last_exc}')

    def put_object(self, key, raw_bytes, content_type=None, cache_control=CACHE_CONTROL_IMMUTABLE):
        resolved_type = content_type or guess_content_type(key)
        extra = {
            'Content-Type': resolved_type,
            'Cache-Control': cache_control,
        }
        return self._request('PUT', key=key, data=raw_bytes, extra_headers=extra)

    def get_object(self, key):
        resp = self._request('GET', key=key, allow_not_found=True)
        if resp.status_code == 404:
            return None
        return resp.content

    def head_object(self, key):
        resp = self._request('HEAD', key=key, allow_not_found=True)
        return resp.status_code == 200

    def delete_object(self, key):
        self._request('DELETE', key=key, allow_not_found=True)

    def list_objects_v2(self, prefix='', max_keys=1000):
        keys = set()
        token = None
        while True:
            params = {'list-type': '2', 'max-keys': str(max_keys)}
            if prefix:
                params['prefix'] = prefix
            if token:
                params['continuation-token'] = token
            resp = self._request('GET', key='', params=params)
            root = ET.fromstring(resp.content)
            for node in root.iter():
                if node.tag.endswith('Key') and node.text:
                    keys.add(node.text)
            truncated = False
            next_token = None
            for node in root.iter():
                if node.tag.endswith('IsTruncated') and (node.text or '').lower() == 'true':
                    truncated = True
                elif node.tag.endswith('NextContinuationToken') and node.text:
                    next_token = node.text
            if not truncated or not next_token:
                break
            token = next_token
        return keys


def list_expected_variant_widths(raw_bytes, widths=RESPONSIVE_VARIANT_WIDTHS):
    """Return subset of `widths` strictly smaller than image width without encoding."""
    if not raw_bytes:
        return []
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            orig_w, orig_h = img.size
            if orig_w <= 0 or orig_h <= 0:
                return []
            return [w for w in widths if w < orig_w]
    except Exception:
        return []


def generate_responsive_webp_variants(raw_bytes, canonical_key, widths=RESPONSIVE_VARIANT_WIDTHS, quality=82):
    """Build deterministic `<canonical_key>.w<width>.webp` variants without upscaling."""
    normalized = normalize_media_path(canonical_key)
    if not normalized or not raw_bytes or not widths:
        return {}
    if os.path.splitext(normalized)[1].lower() == '.svg':
        return {}

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            orig_w, orig_h = img.size
            if orig_w <= 0 or orig_h <= 0:
                return {}
            if img.mode == 'P' and 'transparency' in img.info:
                img = img.convert('RGBA')
            elif img.mode not in ('RGB', 'RGBA'):
                img = img.convert('RGBA' if 'A' in img.getbands() else 'RGB')

            variants = {}
            for width in widths:
                if width >= orig_w:
                    continue
                target_h = max(1, round((orig_h * width) / orig_w))
                resized = img.resize((width, target_h), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                resized.save(buf, format='WEBP', quality=quality, method=4)
                variants[variant_key_for(normalized, width)] = buf.getvalue()
            return variants
    except Exception as exc:
        logger.debug('Skipping responsive variant generation for %s: %s', normalized, exc)
        return {}


class CloudflareR2HybridStorage(PersistentDatabaseMediaStorage):
    """
    Stores media in Cloudflare R2 when R2_* env vars are configured, while keeping
    PersistentDatabaseMediaStorage as local/Postgres mirror & offline test fallback.
    """

    def __init__(self, *args, r2_client=None, **kwargs):
        super().__init__(*args, **kwargs)
        self._explicit_r2_client = r2_client

    @property
    def r2(self):
        return self._explicit_r2_client if self._explicit_r2_client is not None else R2Client()

    @property
    def r2_enabled(self):
        return self.r2.configured

    def _save(self, name, content):
        if hasattr(content, 'seek'):
            content.seek(0)
        raw_bytes = content.read()
        if hasattr(content, 'seek'):
            content.seek(0)

        saved_name = super()._save(name, ContentFile(raw_bytes, name=os.path.basename(name)))
        normalized = normalize_media_path(saved_name)

        if not self.r2_enabled:
            return saved_name

        client = self.r2
        uploaded_keys = []
        try:
            client.put_object(normalized, raw_bytes, content_type=guess_content_type(normalized))
            uploaded_keys.append(normalized)

            variants = generate_responsive_webp_variants(raw_bytes, normalized)
            for v_key, v_bytes in variants.items():
                client.put_object(v_key, v_bytes, content_type='image/webp')
                uploaded_keys.append(v_key)
        except Exception:
            for u_key in reversed(uploaded_keys):
                try:
                    client.delete_object(u_key)
                except Exception:
                    pass
            try:
                super().delete(saved_name)
            except Exception:
                pass
            raise

        return saved_name

    def _open(self, name, mode='rb'):
        try:
            return super()._open(name, mode=mode)
        except FileNotFoundError:
            if self.r2_enabled:
                normalized = normalize_media_path(name)
                raw = self.r2.get_object(normalized)
                if raw is not None:
                    return ContentFile(raw, name=os.path.basename(normalized))
            raise

    def exists(self, name):
        if super().exists(name):
            return True
        if self.r2_enabled:
            normalized = normalize_media_path(name)
            if normalized:
                try:
                    return self.r2.head_object(normalized)
                except Exception:
                    return False
        return False

    def delete(self, name):
        super().delete(name)
        if not self.r2_enabled:
            return
        normalized = normalize_media_path(name)
        if not normalized:
            return
        client = self.r2
        keys_to_delete = [normalized] + [variant_key_for(normalized, w) for w in RESPONSIVE_VARIANT_WIDTHS]
        for key in keys_to_delete:
            try:
                client.delete_object(key)
            except Exception as exc:
                logger.warning('Could not delete R2 object %s: %s', key, exc)

    def url(self, name):
        normalized = normalize_media_path(name)
        public_base = get_r2_public_base_url()
        if public_base and self.r2_enabled and normalized:
            return f'{public_base}/{normalized}'
        return super().url(name)


def _comma_field_contains(queryset, field_name, target_norm):
    """Return True if any row's comma-separated icon field references target_norm."""
    basename = os.path.basename(target_norm)
    if not basename:
        return False
    for raw_value in queryset.filter(**{f'{field_name}__icontains': basename}).values_list(field_name, flat=True):
        for token in str(raw_value or '').split(','):
            if normalize_media_path(token) == target_norm:
                return True
    return False


def is_media_path_referenced(path, exclude=None):
    """
    Check whether any catalog, banner, brand, category, or intake row still
    references `path` (normalized e.g. `static/foo.webp`).

    `exclude` can be a tuple `(ModelClass, pk)` to ignore the row being replaced/deleted.
    """
    target_norm = normalize_media_path(path)
    if not target_norm:
        return False
    basename = os.path.basename(target_norm)

    try:
        from sevenshadesapp.models import (
            Banner,
            Brands,
            BudgetDeal,
            CategoryShowcaseItem,
            ExploreCategoryItem,
            MainCategory,
            MySubCategory,
            Product,
            ProductDetails,
            ShopkeeperIntakeItem,
        )
    except Exception:
        return False

    def _qs(model):
        qs = model.objects.all()
        if exclude and exclude[0] is model and exclude[1] is not None:
            qs = qs.exclude(pk=exclude[1])
        return qs

    single_image_models = (
        (MainCategory, 'icon'),
        (MySubCategory, 'icon'),
        (Brands, 'icon'),
        (Product, 'icon'),
        (BudgetDeal, 'icon'),
        (CategoryShowcaseItem, 'selected_image'),
        (ExploreCategoryItem, 'selected_image'),
    )
    for model, field in single_image_models:
        try:
            for val in _qs(model).filter(**{f'{field}__icontains': basename}).values_list(field, flat=True):
                if normalize_media_path(val) == target_norm:
                    return True
        except DatabaseError:
            continue

    for model in (ProductDetails, Banner):
        try:
            if _comma_field_contains(_qs(model), 'icon', target_norm):
                return True
        except DatabaseError:
            continue

    try:
        for photos_val in _qs(ShopkeeperIntakeItem).values_list('photos', flat=True):
            items = photos_val if isinstance(photos_val, (list, tuple)) else []
            for entry in items:
                candidate = entry.get('path') or entry.get('url') if isinstance(entry, dict) else entry
                if normalize_media_path(candidate) == target_norm:
                    return True
    except DatabaseError:
        pass

    return False


def safe_delete_media(path_or_paths, exclude=None):
    """
    Delete media path(s) only when no database row still references them.
    Supports comma-separated strings or iterables of paths.
    """
    if not path_or_paths:
        return 0
    if isinstance(path_or_paths, str):
        candidates = [p.strip() for p in path_or_paths.split(',') if p.strip()]
    else:
        candidates = [str(p).strip() for p in path_or_paths if str(p).strip()]

    deleted = 0
    for item in dict.fromkeys(candidates):
        norm = normalize_media_path(item)
        if not norm:
            continue
        if is_media_path_referenced(norm, exclude=exclude):
            logger.info('Preserving shared media %s because another record still references it.', norm)
            continue
        try:
            default_storage.delete(norm)
            deleted += 1
        except Exception as exc:
            logger.warning('safe_delete_media failed for %s: %s', norm, exc)
    return deleted
