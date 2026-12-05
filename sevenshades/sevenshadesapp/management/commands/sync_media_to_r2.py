import concurrent.futures
import os
import re
import threading
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from sevenshadesapp.cloud_media_storage import (
    R2Client,
    generate_responsive_webp_variants,
    list_expected_variant_widths,
    variant_key_for,
)
from sevenshadesapp.media_storage import guess_content_type, normalize_media_path

SUPPORTED_EXTENSIONS = {'.webp', '.png', '.jpg', '.jpeg', '.gif', '.avif', '.svg'}


def _ensure_static_key(raw):
    key = normalize_media_path(raw)
    if not key:
        return ''
    if key.startswith('media/'):
        key = key[len('media/'):]
    return key if key.startswith('static/') else f'static/{key}'


def _collect_local_and_db_media():
    """Return mapping of normalized key -> callable returning raw bytes."""
    assets = {}

    static_dirs = []
    base_static = Path(settings.BASE_DIR) / 'static'
    if base_static.is_dir():
        static_dirs.append(base_static)
    media_static = Path(settings.MEDIA_ROOT) / 'static'
    if media_static.is_dir() and media_static.resolve() != base_static.resolve():
        static_dirs.append(media_static)

    for root_dir in static_dirs:
        for file_path in sorted(root_dir.rglob('*')):
            if not file_path.is_file():
                continue
            if file_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
                continue
            rel = file_path.relative_to(root_dir).as_posix()
            key = _ensure_static_key(f'static/{rel}')
            if key and not re.search(r'\.w\d+\.webp$', key):
                assets[key] = lambda p=file_path: p.read_bytes()

    try:
        from sevenshadesapp.models import StoredMediaFile
        for row in StoredMediaFile.objects.all().iterator():
            key = _ensure_static_key(row.path)
            if not key:
                continue
            ext = os.path.splitext(key)[1].lower()
            if ext and ext not in SUPPORTED_EXTENSIONS:
                continue
            if key not in assets and getattr(row, 'content', None) is not None:
                raw = bytes(row.content)
                assets[key] = lambda b=raw: b
    except Exception:
        pass

    return assets


def _collect_referenced_db_keys():
    """Collect normalized media keys referenced by live catalog and storefront models."""
    referenced = set()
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
        return referenced

    for model, field in (
        (MainCategory, 'icon'),
        (MySubCategory, 'icon'),
        (Brands, 'icon'),
        (Product, 'icon'),
        (BudgetDeal, 'icon'),
        (CategoryShowcaseItem, 'selected_image'),
        (ExploreCategoryItem, 'selected_image'),
    ):
        for val in model.objects.values_list(field, flat=True):
            norm = _ensure_static_key(val)
            if norm:
                referenced.add(norm)

    for model in (ProductDetails, Banner):
        for raw in model.objects.values_list('icon', flat=True):
            for token in str(raw or '').split(','):
                norm = _ensure_static_key(token)
                if norm:
                    referenced.add(norm)

    for photos_val in ShopkeeperIntakeItem.objects.values_list('photos', flat=True):
        items = photos_val if isinstance(photos_val, (list, tuple)) else []
        for entry in items:
            token = entry.get('path') or entry.get('url') if isinstance(entry, dict) else entry
            norm = _ensure_static_key(token)
            if norm:
                referenced.add(norm)

    return referenced


def sync_media_assets(r2_client=None, dry_run=False, verify_only=False, force=False, stdout=None):
    """Sync local/DB media and pre-generated WebP responsive variants to Cloudflare R2."""
    client = r2_client or R2Client()
    assets = _collect_local_and_db_media()
    referenced = _collect_referenced_db_keys()

    existing_keys = set()
    if client.configured:
        existing_keys = client.list_objects_v2(prefix='static/')
    elif not dry_run:
        raise CommandError(
            'Cloudflare R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, '
            'R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME) must be configured.'
        )

    stats = {
        'total_assets': len(assets),
        'referenced_db_keys': len(referenced),
        'uploaded_canonical': 0,
        'skipped_canonical': 0,
        'uploaded_variants': 0,
        'skipped_variants': 0,
        'missing_referenced': [],
    }

    upload_jobs = []
    for key in sorted(assets.keys()):
        raw_bytes = None
        need_canonical = force or (key not in existing_keys)
        if need_canonical:
            raw_bytes = assets[key]()
            if not dry_run and not verify_only:
                upload_jobs.append((key, raw_bytes, guess_content_type(key)))
            stats['uploaded_canonical'] += 1
        else:
            stats['skipped_canonical'] += 1

        if raw_bytes is None:
            raw_bytes = assets[key]()
        expected_widths = list_expected_variant_widths(raw_bytes)
        missing_widths = [w for w in expected_widths if force or (variant_key_for(key, w) not in existing_keys)]
        stats['skipped_variants'] += len(expected_widths) - len(missing_widths)
        if missing_widths:
            if dry_run or verify_only:
                stats['uploaded_variants'] += len(missing_widths)
            else:
                variants = generate_responsive_webp_variants(raw_bytes, key, widths=missing_widths)
                for v_key, v_bytes in variants.items():
                    upload_jobs.append((v_key, v_bytes, 'image/webp'))
                    stats['uploaded_variants'] += 1

    if upload_jobs and not dry_run and not verify_only:
        if r2_client is not None:
            for obj_key, obj_bytes, obj_type in upload_jobs:
                client.put_object(obj_key, obj_bytes, content_type=obj_type)
        else:
            thread_local = threading.local()

            def _upload_one(job):
                obj_key, obj_bytes, obj_type = job
                local_client = getattr(thread_local, 'client', None)
                if local_client is None:
                    local_client = R2Client()
                    thread_local.client = local_client
                local_client.put_object(obj_key, obj_bytes, content_type=obj_type)

            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(_upload_one, upload_jobs))

    known_after_sync = set(existing_keys)
    if not verify_only and client.configured:
        known_after_sync |= set(assets.keys())
    stats['missing_referenced'] = sorted(k for k in referenced if k not in known_after_sync and k not in assets)

    if stdout is not None:
        mode = 'VERIFY-ONLY' if verify_only else ('DRY-RUN' if dry_run else 'SYNCED')
        stdout.write(
            f'[{mode}] assets={stats["total_assets"]} '
            f'canonical_uploaded={stats["uploaded_canonical"]} canonical_existing={stats["skipped_canonical"]} '
            f'variants_uploaded={stats["uploaded_variants"]} variants_existing={stats["skipped_variants"]} '
            f'missing_db_refs={len(stats["missing_referenced"])}'
        )
    return stats


class Command(BaseCommand):
    help = 'Upload existing static/StoredMediaFile assets and responsive WebP variants to Cloudflare R2.'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help='Scan files and print planned uploads without writing to R2.')
        parser.add_argument('--verify-only', action='store_true', help='Check which objects/variants would need upload without mutating R2.')
        parser.add_argument('--force', action='store_true', help='Re-upload canonical files and responsive variants even if already present in R2.')

    def handle(self, *args, **options):
        stats = sync_media_assets(
            dry_run=options['dry_run'],
            verify_only=options['verify_only'],
            force=options['force'],
            stdout=self.stdout,
        )
        if stats['missing_referenced']:
            self.stderr.write(
                f'Warning: {len(stats["missing_referenced"])} DB-referenced paths were not found locally or in R2: '
                + ', '.join(stats['missing_referenced'][:10])
            )
