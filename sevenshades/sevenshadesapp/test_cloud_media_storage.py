import io
from unittest.mock import MagicMock

from django.core.files.base import ContentFile
from django.test import SimpleTestCase, TestCase, override_settings
from PIL import Image

from sevenshadesapp.catalog_export import absolute_media_url
from sevenshadesapp.cloud_media_storage import (
    CACHE_CONTROL_IMMUTABLE,
    CloudflareR2HybridStorage,
    R2Client,
    generate_responsive_webp_variants,
    safe_delete_media,
    variant_key_for,
)
from sevenshadesapp.management.commands.sync_media_to_r2 import sync_media_assets
from sevenshadesapp.models import (
    Brands,
    MainCategory,
    MySubCategory,
    Product,
    ProductDetails,
    StoredMediaFile,
)


def _make_webp_bytes(width=1200, height=1200, color=(40, 110, 200)):
    img = Image.new('RGB', (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format='WEBP', quality=90)
    return buf.getvalue()


def _mock_response(status_code=200, content=b'', text=''):
    resp = MagicMock()
    resp.status_code = status_code
    resp.content = content
    resp.text = text or (content.decode('utf-8', errors='ignore') if isinstance(content, (bytes, bytearray)) else '')
    return resp


class R2ClientAndVariantsTests(SimpleTestCase):
    def test_sigv4_put_retry_and_list_objects(self):
        session = MagicMock()
        list_xml = (
            b'<?xml version="1.0" encoding="UTF-8"?>'
            b'<ListBucketResult>'
            b'<IsTruncated>false</IsTruncated>'
            b'<Contents><Key>static/a.webp</Key></Contents>'
            b'<Contents><Key>static/a.webp.w320.webp</Key></Contents>'
            b'</ListBucketResult>'
        )
        session.request.side_effect = [
            _mock_response(503, text='Service Unavailable'),
            _mock_response(200),
            _mock_response(200, content=list_xml),
        ]

        client = R2Client(
            account_id='acct123',
            access_key_id='key123',
            secret_access_key='secret123',
            bucket_name='doordrape-media',
            session=session,
        )
        client.put_object('static/a.webp', b'webp-data')

        self.assertEqual(session.request.call_count, 2)
        first_call = session.request.call_args_list[1]
        headers = first_call.kwargs['headers']
        self.assertIn('AWS4-HMAC-SHA256 Credential=key123/', headers['Authorization'])
        self.assertIn('/auto/s3/aws4_request', headers['Authorization'])
        self.assertEqual(headers['cache-control'], CACHE_CONTROL_IMMUTABLE)
        self.assertEqual(headers['content-type'], 'image/webp')

        keys = client.list_objects_v2(prefix='static/')
        self.assertEqual(keys, {'static/a.webp', 'static/a.webp.w320.webp'})

    def test_generate_responsive_webp_variants_skips_upscaling(self):
        raw = _make_webp_bytes(width=1000, height=1200)
        variants = generate_responsive_webp_variants(raw, 'static/kurti_abc12345.webp')
        self.assertEqual(
            set(variants.keys()),
            {
                'static/kurti_abc12345.webp.w320.webp',
                'static/kurti_abc12345.webp.w480.webp',
                'static/kurti_abc12345.webp.w640.webp',
                'static/kurti_abc12345.webp.w960.webp',
            },
        )
        for v_bytes in variants.values():
            with Image.open(io.BytesIO(v_bytes)) as img:
                self.assertEqual(img.format, 'WEBP')


class CloudflareR2HybridStorageTests(TestCase):
    @override_settings(
        R2_ACCOUNT_ID='acct123',
        R2_ACCESS_KEY_ID='key123',
        R2_SECRET_ACCESS_KEY='secret123',
        R2_BUCKET_NAME='doordrape-media',
        R2_PUBLIC_BASE_URL='https://media.doordrape.com',
        MEDIA_CDN_URL='https://media.doordrape.com',
    )
    def test_save_url_delete_and_rollback_with_mock_r2(self):
        put_keys = []
        deleted_keys = []

        def fake_request(method, url, headers=None, data=None, timeout=None):
            path_part = url.split('/doordrape-media/', 1)[-1].split('?', 1)[0]
            if method == 'HEAD':
                return _mock_response(404)
            if method == 'PUT':
                put_keys.append(path_part)
                return _mock_response(200)
            if method == 'DELETE':
                deleted_keys.append(path_part)
                return _mock_response(204)
            return _mock_response(404)

        session = MagicMock()
        session.request.side_effect = fake_request
        client = R2Client(session=session)
        storage = CloudflareR2HybridStorage(r2_client=client)

        saved = storage._save('static/test_cloud_item.webp', ContentFile(_make_webp_bytes(1000, 1000), name='test_cloud_item.webp'))
        self.assertEqual(saved, 'static/test_cloud_item.webp')
        self.assertIn('static/test_cloud_item.webp', put_keys)
        self.assertIn(variant_key_for(saved, 320), put_keys)
        self.assertIn(variant_key_for(saved, 640), put_keys)
        self.assertEqual(storage.url(saved), 'https://media.doordrape.com/static/test_cloud_item.webp')
        self.assertEqual(
            absolute_media_url(saved),
            'https://media.doordrape.com/static/test_cloud_item.webp',
        )

        storage.delete(saved)
        self.assertIn('static/test_cloud_item.webp', deleted_keys)
        self.assertIn(variant_key_for(saved, 320), deleted_keys)

    @override_settings(
        R2_ACCOUNT_ID='acct123',
        R2_ACCESS_KEY_ID='key123',
        R2_SECRET_ACCESS_KEY='secret123',
        R2_BUCKET_NAME='doordrape-media',
    )
    def test_partial_r2_failure_rolls_back_canonical_and_db_copy(self):
        calls = []

        def failing_request(method, url, headers=None, data=None, timeout=None):
            calls.append((method, url))
            if method == 'PUT' and url.endswith('.w320.webp'):
                return _mock_response(500, text='Internal error')
            if method == 'PUT':
                return _mock_response(200)
            return _mock_response(204)

        session = MagicMock()
        session.request.side_effect = failing_request
        client = R2Client(session=session, max_retries=0)
        storage = CloudflareR2HybridStorage(r2_client=client)

        with self.assertRaises(RuntimeError):
            storage._save('static/rollback_item.webp', ContentFile(_make_webp_bytes(800, 800), name='rollback_item.webp'))

        delete_urls = [u for m, u in calls if m == 'DELETE']
        self.assertTrue(any(u.endswith('/static/rollback_item.webp') for u in delete_urls))
        self.assertFalse(StoredMediaFile.objects.filter(path='static/rollback_item.webp').exists())

    def test_safe_delete_media_preserves_shared_variant_image(self):
        storage = CloudflareR2HybridStorage()
        shared_name = storage.save('static/shared_dress_asset.webp', ContentFile(_make_webp_bytes(600, 600), name='shared_dress_asset.webp'))

        main = MainCategory.objects.create(maincategoryname='Women', icon=shared_name)
        sub = MySubCategory.objects.create(maincategoryid=main, subcategoryname='Kurtis', icon=shared_name)
        brand = Brands.objects.create(brandname='Anouk')
        product = Product.objects.create(
            maincategoryid=main,
            subcategoryid=sub,
            brandid=brand,
            productname='Kurti',
            description='Cotton kurti',
            icon=shared_name,
        )
        v1 = ProductDetails.objects.create(
            productid=product,
            productsubname='Floral',
            qty=5,
            size='M',
            price=999,
            offerprice=799,
            color='Blue',
            icon=shared_name,
        )
        v2 = ProductDetails.objects.create(
            productid=product,
            productsubname='Floral',
            qty=4,
            size='L',
            price=999,
            offerprice=799,
            color='Blue',
            icon=shared_name,
        )

        v1_id = v1.id
        v1.delete()
        deleted_count = safe_delete_media(shared_name)
        self.assertEqual(deleted_count, 0)
        self.assertTrue(storage.exists(shared_name))

        # Remove remaining references, then safe_delete_media removes the asset
        v2.delete()
        MainCategory.objects.filter(pk=main.pk).update(icon='other.webp')
        MySubCategory.objects.filter(pk=sub.pk).update(icon='other.webp')
        Product.objects.filter(pk=product.pk).update(icon='other.webp')
        deleted_count = safe_delete_media(shared_name)
        self.assertEqual(deleted_count, 1)
        self.assertFalse(storage.exists(shared_name))
        self.assertNotEqual(v1_id, 0)

    def test_sync_media_to_r2_is_idempotent(self):
        raw = _make_webp_bytes(900, 900)
        StoredMediaFile.objects.create(
            path='static/db_only_item.webp',
            content_type='image/webp',
            content=raw,
            byte_size=len(raw),
        )
        remote_objects = set()

        class FakeR2Client:
            configured = True

            def list_objects_v2(self, prefix=''):
                return {k for k in remote_objects if k.startswith(prefix)}

            def put_object(self, key, raw_bytes, content_type=None):
                remote_objects.add(key)

        fake = FakeR2Client()
        first = sync_media_assets(r2_client=fake)
        self.assertIn('static/db_only_item.webp', remote_objects)
        self.assertIn('static/db_only_item.webp.w320.webp', remote_objects)
        self.assertGreaterEqual(first['uploaded_canonical'], 1)

        second = sync_media_assets(r2_client=fake)
        self.assertEqual(second['uploaded_canonical'], 0)
        self.assertEqual(second['uploaded_variants'], 0)
