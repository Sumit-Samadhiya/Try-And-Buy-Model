"""Catalog Excel (.xlsx with embedded images) and CSV export utilities."""
import csv
from io import BytesIO
import logging
from pathlib import Path

from django.conf import settings
from django.core.files.storage import default_storage
from PIL import Image, ImageOps

from .models import Product

logger = logging.getLogger('sevenshadesapp.catalog_export')

THUMB_BOX = (64, 80)
ROW_HEIGHT_PT = 64
DEFAULT_PUBLIC_ORIGIN = 'https://doordrape.com'


def safe_spreadsheet_cell(value):
    """Neutralize spreadsheet formula injection while preserving numbers cleanly."""
    if value is None:
        return ''
    if isinstance(value, (int, float)):
        return value
    text = str(value).replace('\r\n', ' ').replace('\n', ' ').strip()
    if text and text[0] in ('=', '+', '-', '@', '\t', '\r'):
        return "'" + text
    return text


def absolute_media_url(path, media_origin=DEFAULT_PUBLIC_ORIGIN):
    """Convert stored media/relative paths into full clickable HTTPS URLs."""
    raw = str(path or '').strip()
    if not raw:
        return ''
    if raw.startswith(('http://', 'https://')):
        return raw
    rel = raw.replace('\\', '/').lstrip('/')
    from sevenshadesapp.cloud_media_storage import get_r2_public_base_url, r2_is_configured
    cdn_base = get_r2_public_base_url()
    if cdn_base and r2_is_configured():
        if rel.startswith('media/'):
            rel = rel[len('media/'):]
        if not rel.startswith('static/'):
            rel = f'static/{rel}'
        return f'{cdn_base}/{rel}'
    base = str(media_origin or DEFAULT_PUBLIC_ORIGIN).rstrip('/')
    if rel.startswith('media/'):
        return f'{base}/{rel}'
    if rel.startswith('static/'):
        return f'{base}/media/{rel}'
    return f'{base}/media/static/{rel}'


def _storage_candidates(path):
    raw = str(path or '').replace('\\', '/').strip().lstrip('/')
    if not raw or raw.startswith(('http://', 'https://')):
        return []
    if raw.startswith('media/'):
        raw = raw[len('media/'):]
    candidates = [raw]
    if not raw.startswith('static/'):
        candidates.append(f'static/{raw}')
    return candidates


def resolve_excel_thumbnail(path, thumb_cache):
    """Load an uploaded image (disk or Postgres fallback) and return compact PNG bytes for Excel."""
    raw = str(path or '').strip()
    if not raw:
        return None
    if raw in thumb_cache:
        return thumb_cache[raw]

    raw_bytes = None
    for candidate in _storage_candidates(raw):
        try:
            if default_storage.exists(candidate):
                with default_storage.open(candidate, 'rb') as f:
                    raw_bytes = f.read()
                if raw_bytes:
                    break
        except Exception:
            continue

    if raw_bytes is None:
        # Check MEDIA_ROOT directly as a secondary local fallback
        media_root = Path(settings.MEDIA_ROOT).resolve()
        for candidate in _storage_candidates(raw):
            file_path = (media_root / candidate).resolve()
            try:
                file_path.relative_to(media_root)
            except ValueError:
                continue
            if file_path.is_file():
                try:
                    raw_bytes = file_path.read_bytes()
                    break
                except OSError:
                    pass

    if not raw_bytes:
        thumb_cache[raw] = None
        return None

    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            img.thumbnail(THUMB_BOX, Image.Resampling.LANCZOS)
            has_alpha = 'A' in img.getbands() or 'transparency' in img.info
            img = img.convert('RGBA' if has_alpha else 'RGB')
            out = BytesIO()
            img.save(out, format='PNG', optimize=True)
            data = (out.getvalue(), img.size)
            thumb_cache[raw] = data
            return data
    except Exception as exc:
        logger.warning('Could not decode thumbnail for export (%s): %s', raw, exc)
        thumb_cache[raw] = None
        return None


def _split_image_paths(raw):
    return [part.strip() for part in str(raw or '').split(',') if part.strip()]


def build_catalog_export_rows(media_origin=DEFAULT_PUBLIC_ORIGIN):
    """Collect flattened variant rows and product-level summary rows from the live catalog."""
    products = (
        Product.objects.select_related('maincategoryid', 'subcategoryid', 'brandid')
        .prefetch_related('productdetails_set')
        .order_by('-id')
    )

    variant_rows = []
    product_rows = []

    for prod in products:
        cat_name = prod.maincategoryid.maincategoryname if prod.maincategoryid else ''
        sub_name = prod.subcategoryid.subcategoryname if prod.subcategoryid else ''
        brand_name = prod.brandid.brandname if prod.brandid else ''
        prod_cover = str(prod.icon or '').strip()
        prod_cover_url = absolute_media_url(prod_cover, media_origin)

        variants = list(prod.productdetails_set.all().order_by('id'))
        total_stock = sum(max(0, int(v.qty or 0)) for v in variants)
        effective_prices = [
            int(v.offerprice) if (v.offerprice and 0 < v.offerprice < (v.price or 0)) else int(v.price or 0)
            for v in variants
            if (v.price or 0) > 0 or (v.offerprice or 0) > 0
        ]
        colors = list(dict.fromkeys((v.color or '').strip() for v in variants if (v.color or '').strip()))
        sizes = list(dict.fromkeys((v.size or '').strip() for v in variants if (v.size or '').strip()))

        product_rows.append({
            'cover_path': prod_cover,
            'product_id': prod.id,
            'product_name': prod.productname,
            'category': cat_name,
            'subcategory': sub_name,
            'brand': brand_name,
            'variants_count': len(variants),
            'total_stock': total_stock,
            'min_price': min(effective_prices) if effective_prices else 0,
            'max_price': max(effective_prices) if effective_prices else 0,
            'colors': ', '.join(colors),
            'sizes': ', '.join(sizes),
            'description': prod.description,
            'cover_url': prod_cover_url,
        })

        if not variants:
            variant_rows.append({
                'image_path': prod_cover,
                'product_id': prod.id,
                'product_name': prod.productname,
                'category': cat_name,
                'subcategory': sub_name,
                'brand': brand_name,
                'variant_id': '',
                'variant_name': '',
                'color': '',
                'size': '',
                'sku': '',
                'qty': 0,
                'price': 0,
                'offerprice': 0,
                'offertype': '',
                'avg_rating': 0,
                'total_reviews': 0,
                'description': prod.description,
                'primary_image_url': prod_cover_url,
                'all_image_urls': prod_cover_url,
                'product_cover_url': prod_cover_url,
            })
            continue

        for v in variants:
            v_images = _split_image_paths(v.icon)
            primary_path = v_images[0] if v_images else prod_cover
            primary_url = absolute_media_url(primary_path, media_origin)
            all_urls = ', '.join(absolute_media_url(p, media_origin) for p in v_images) or prod_cover_url
            variant_rows.append({
                'image_path': primary_path,
                'product_id': prod.id,
                'product_name': prod.productname,
                'category': cat_name,
                'subcategory': sub_name,
                'brand': brand_name,
                'variant_id': v.id,
                'variant_name': v.productsubname,
                'color': v.color,
                'size': v.size,
                'sku': v.sku,
                'qty': int(v.qty or 0),
                'price': int(v.price or 0),
                'offerprice': int(v.offerprice or 0),
                'offertype': v.offertype,
                'avg_rating': float(v.avg_rating or 0),
                'total_reviews': int(v.total_reviews or 0),
                'description': v.description or prod.description,
                'primary_image_url': primary_url,
                'all_image_urls': all_urls,
                'product_cover_url': prod_cover_url,
            })

    return variant_rows, product_rows


VARIANT_HEADERS = [
    'Image',
    'Product ID',
    'Product Name',
    'Category',
    'Subcategory',
    'Brand',
    'Variant ID',
    'Variant Name',
    'Color',
    'Size',
    'SKU',
    'Stock Qty',
    'MRP (₹)',
    'Offer Price (₹)',
    'Offer Type',
    'Avg Rating',
    'Reviews',
    'Description',
    'Primary Image URL',
    'All Image URLs',
    'Product Cover URL',
]

SUMMARY_HEADERS = [
    'Cover Image',
    'Product ID',
    'Product Name',
    'Category',
    'Subcategory',
    'Brand',
    'Variants Count',
    'Total Stock',
    'Min Effective Price (₹)',
    'Max Effective Price (₹)',
    'Colors',
    'Sizes',
    'Description',
    'Product Cover URL',
]


def export_catalog_csv(media_origin=DEFAULT_PUBLIC_ORIGIN) -> bytes:
    """Export all products and variants with image URLs as UTF-8 BOM CSV."""
    variant_rows, _ = build_catalog_export_rows(media_origin)
    buf = BytesIO()
    buf.write(b'\xef\xbb\xbf')
    from io import StringIO
    text_buf = StringIO()
    writer = csv.writer(text_buf)
    writer.writerow(VARIANT_HEADERS[1:])  # Omit binary Excel image column in CSV
    for row in variant_rows:
        writer.writerow([
            safe_spreadsheet_cell(row['product_id']),
            safe_spreadsheet_cell(row['product_name']),
            safe_spreadsheet_cell(row['category']),
            safe_spreadsheet_cell(row['subcategory']),
            safe_spreadsheet_cell(row['brand']),
            safe_spreadsheet_cell(row['variant_id']),
            safe_spreadsheet_cell(row['variant_name']),
            safe_spreadsheet_cell(row['color']),
            safe_spreadsheet_cell(row['size']),
            safe_spreadsheet_cell(row['sku']),
            safe_spreadsheet_cell(row['qty']),
            safe_spreadsheet_cell(row['price']),
            safe_spreadsheet_cell(row['offerprice']),
            safe_spreadsheet_cell(row['offertype']),
            safe_spreadsheet_cell(row['avg_rating']),
            safe_spreadsheet_cell(row['total_reviews']),
            safe_spreadsheet_cell(row['description']),
            safe_spreadsheet_cell(row['primary_image_url']),
            safe_spreadsheet_cell(row['all_image_urls']),
            safe_spreadsheet_cell(row['product_cover_url']),
        ])
    buf.write(text_buf.getvalue().encode('utf-8'))
    return buf.getvalue()


def export_catalog_xlsx(media_origin=DEFAULT_PUBLIC_ORIGIN) -> bytes:
    """Export an Excel (.xlsx) workbook with embedded product/variant thumbnails and image URLs."""
    import xlsxwriter

    variant_rows, product_rows = build_catalog_export_rows(media_origin)
    thumb_cache = {}
    out = BytesIO()
    workbook = xlsxwriter.Workbook(out, {'in_memory': True})

    header_fmt = workbook.add_format({
        'bold': True,
        'bg_color': '#0F172A',
        'font_color': '#FFFFFF',
        'valign': 'vcenter',
        'align': 'center',
        'border': 1,
    })
    cell_fmt = workbook.add_format({'valign': 'vcenter', 'text_wrap': True})
    price_fmt = workbook.add_format({'valign': 'vcenter', 'num_format': '₹#,##0'})
    int_fmt = workbook.add_format({'valign': 'vcenter', 'num_format': '#,##0'})
    url_fmt = workbook.add_format({'valign': 'vcenter', 'font_color': '#2563EB', 'underline': True, 'text_wrap': True})

    # Sheet 1: Products & Variants (every variant + embedded image)
    ws_var = workbook.add_worksheet('Products & Variants')
    ws_var.freeze_panes(1, 0)
    ws_var.set_row(0, 28)
    for col, title in enumerate(VARIANT_HEADERS):
        ws_var.write(0, col, title, header_fmt)
    if variant_rows:
        ws_var.autofilter(0, 0, len(variant_rows), len(VARIANT_HEADERS) - 1)

    var_widths = [13, 11, 30, 14, 18, 15, 11, 24, 14, 10, 16, 11, 12, 14, 14, 11, 10, 34, 42, 46, 42]
    for col, width in enumerate(var_widths):
        ws_var.set_column(col, col, width)

    for idx, row in enumerate(variant_rows, start=1):
        thumb = resolve_excel_thumbnail(row['image_path'], thumb_cache)
        ws_var.set_row(idx, ROW_HEIGHT_PT if thumb else 26)
        if thumb:
            png_bytes, _ = thumb
            ws_var.insert_image(
                idx,
                0,
                f'var_{idx}.png',
                {'image_data': BytesIO(png_bytes), 'x_offset': 6, 'y_offset': 4, 'object_position': 1},
            )
        else:
            ws_var.write(idx, 0, 'No Image', cell_fmt)

        ws_var.write(idx, 1, safe_spreadsheet_cell(row['product_id']), int_fmt)
        ws_var.write(idx, 2, safe_spreadsheet_cell(row['product_name']), cell_fmt)
        ws_var.write(idx, 3, safe_spreadsheet_cell(row['category']), cell_fmt)
        ws_var.write(idx, 4, safe_spreadsheet_cell(row['subcategory']), cell_fmt)
        ws_var.write(idx, 5, safe_spreadsheet_cell(row['brand']), cell_fmt)
        ws_var.write(idx, 6, safe_spreadsheet_cell(row['variant_id']), cell_fmt)
        ws_var.write(idx, 7, safe_spreadsheet_cell(row['variant_name']), cell_fmt)
        ws_var.write(idx, 8, safe_spreadsheet_cell(row['color']), cell_fmt)
        ws_var.write(idx, 9, safe_spreadsheet_cell(row['size']), cell_fmt)
        ws_var.write(idx, 10, safe_spreadsheet_cell(row['sku']), cell_fmt)
        ws_var.write(idx, 11, safe_spreadsheet_cell(row['qty']), int_fmt)
        ws_var.write(idx, 12, safe_spreadsheet_cell(row['price']), price_fmt)
        ws_var.write(idx, 13, safe_spreadsheet_cell(row['offerprice']), price_fmt)
        ws_var.write(idx, 14, safe_spreadsheet_cell(row['offertype']), cell_fmt)
        ws_var.write(idx, 15, safe_spreadsheet_cell(row['avg_rating']), cell_fmt)
        ws_var.write(idx, 16, safe_spreadsheet_cell(row['total_reviews']), int_fmt)
        ws_var.write(idx, 17, safe_spreadsheet_cell(row['description']), cell_fmt)
        ws_var.write(idx, 18, safe_spreadsheet_cell(row['primary_image_url']), url_fmt)
        ws_var.write(idx, 19, safe_spreadsheet_cell(row['all_image_urls']), url_fmt)
        ws_var.write(idx, 20, safe_spreadsheet_cell(row['product_cover_url']), url_fmt)

    # Sheet 2: Products Summary
    ws_sum = workbook.add_worksheet('Products Summary')
    ws_sum.freeze_panes(1, 0)
    ws_sum.set_row(0, 28)
    for col, title in enumerate(SUMMARY_HEADERS):
        ws_sum.write(0, col, title, header_fmt)
    if product_rows:
        ws_sum.autofilter(0, 0, len(product_rows), len(SUMMARY_HEADERS) - 1)

    sum_widths = [13, 11, 30, 14, 18, 15, 14, 12, 18, 18, 22, 18, 36, 42]
    for col, width in enumerate(sum_widths):
        ws_sum.set_column(col, col, width)

    for idx, row in enumerate(product_rows, start=1):
        thumb = resolve_excel_thumbnail(row['cover_path'], thumb_cache)
        ws_sum.set_row(idx, ROW_HEIGHT_PT if thumb else 26)
        if thumb:
            png_bytes, _ = thumb
            ws_sum.insert_image(
                idx,
                0,
                f'sum_{idx}.png',
                {'image_data': BytesIO(png_bytes), 'x_offset': 6, 'y_offset': 4, 'object_position': 1},
            )
        else:
            ws_sum.write(idx, 0, 'No Image', cell_fmt)

        ws_sum.write(idx, 1, safe_spreadsheet_cell(row['product_id']), int_fmt)
        ws_sum.write(idx, 2, safe_spreadsheet_cell(row['product_name']), cell_fmt)
        ws_sum.write(idx, 3, safe_spreadsheet_cell(row['category']), cell_fmt)
        ws_sum.write(idx, 4, safe_spreadsheet_cell(row['subcategory']), cell_fmt)
        ws_sum.write(idx, 5, safe_spreadsheet_cell(row['brand']), cell_fmt)
        ws_sum.write(idx, 6, safe_spreadsheet_cell(row['variants_count']), int_fmt)
        ws_sum.write(idx, 7, safe_spreadsheet_cell(row['total_stock']), int_fmt)
        ws_sum.write(idx, 8, safe_spreadsheet_cell(row['min_price']), price_fmt)
        ws_sum.write(idx, 9, safe_spreadsheet_cell(row['max_price']), price_fmt)
        ws_sum.write(idx, 10, safe_spreadsheet_cell(row['colors']), cell_fmt)
        ws_sum.write(idx, 11, safe_spreadsheet_cell(row['sizes']), cell_fmt)
        ws_sum.write(idx, 12, safe_spreadsheet_cell(row['description']), cell_fmt)
        ws_sum.write(idx, 13, safe_spreadsheet_cell(row['cover_url']), url_fmt)

    workbook.close()
    return out.getvalue()
