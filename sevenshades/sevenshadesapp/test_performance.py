import json
import tempfile
from io import BytesIO
from pathlib import Path
from PIL import Image
from django.test import SimpleTestCase, TestCase, RequestFactory, override_settings
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIRequestFactory
from .models import MainCategory, MySubCategory, Brands, Product, ProductDetails, BudgetDeal
from .upload_security import optimize_uploaded_image, generate_thumbnail, secure_media_serve
from .userinterface import User_Products_Maincategory, Brands_List, User_Budget_Bazaar_List, User_Home_Bootstrap


class ImagePerformanceTests(SimpleTestCase):
    def test_optimizer_keeps_format_and_transparency_after_resize(self):
        for fmt in ('PNG', 'WEBP', 'JPEG'):
            with self.subTest(fmt=fmt):
                source = BytesIO()
                Image.new('RGB' if fmt == 'JPEG' else 'RGBA', (2000, 1000)).save(source, fmt)
                result = Image.open(BytesIO(optimize_uploaded_image(source, 400)))
                self.assertEqual(result.format, fmt)
                self.assertEqual(result.size, (400, 200))
                if fmt != 'JPEG':
                    self.assertEqual(result.getpixel((0, 0))[3], 0)

    def test_thumbnail_is_bounded_and_served_with_correct_mime(self):
        with tempfile.TemporaryDirectory() as directory, override_settings(MEDIA_ROOT=directory):
            source = Path(directory) / 'photo.png'
            Image.new('RGBA', (1000, 2000)).save(source)
            request = RequestFactory().get('/media/photo.png?thumbnail=1')
            response = secure_media_serve(request, 'photo.png')
            self.assertEqual(response['Content-Type'], 'image/webp')
            self.assertEqual(Image.open(BytesIO(response.content)).size, (250, 500))
            self.assertEqual(response['Cache-Control'], 'public, max-age=86400, stale-while-revalidate=604800')

    def test_dynamic_width_webp_resizing_and_etag_304(self):
        with tempfile.TemporaryDirectory() as directory, override_settings(MEDIA_ROOT=directory):
            source = Path(directory) / 'lookbook.png'
            Image.new('RGBA', (1600, 2000), (20, 80, 120, 255)).save(source)
            request = RequestFactory().get('/media/lookbook.png?w=640&format=webp')
            response = secure_media_serve(request, 'lookbook.png')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response['Content-Type'], 'image/webp')
            self.assertEqual(Image.open(BytesIO(response.content)).size, (640, 800))
            self.assertIn('s-maxage=604800', response['CDN-Cache-Control'])
            etag = response['ETag']

            cached_req = RequestFactory().get('/media/lookbook.png?w=640&format=webp', HTTP_IF_NONE_MATCH=etag)
            cached_res = secure_media_serve(cached_req, 'lookbook.png')
            self.assertEqual(cached_res.status_code, 304)


class CatalogLimitTests(TestCase):
    def test_filtered_brands_use_one_query_and_return_unique_matching_brands(self):
        category = MainCategory.objects.create(maincategoryname='Men')
        sub = MySubCategory.objects.create(maincategoryid=category, subcategoryname='Shirts')
        brand = Brands.objects.create(brandname='Matching')
        Brands.objects.create(brandname='Unused')
        for index in range(8):
            Product.objects.create(maincategoryid=category, subcategoryid=sub, brandid=brand, productname=f'Shirt {index}')
        request = APIRequestFactory().post('/', {'maincategoryid': category.pk, 'subcategoryid': sub.pk}, format='json')
        with CaptureQueriesContext(connection) as queries:
            response = Brands_List(request)
        self.assertEqual([row['id'] for row in json.loads(response.content)['data']], [brand.pk])
        self.assertEqual(len(queries), 1)

    def test_limit_is_applied_in_sql_and_full_catalog_remains_available(self):
        category = MainCategory.objects.create(maincategoryname='Men')
        sub = MySubCategory.objects.create(maincategoryid=category, subcategoryname='Shirts')
        brand = Brands.objects.create(brandname='Test')
        for index in range(8):
            Product.objects.create(maincategoryid=category, subcategoryid=sub, brandid=brand, productname=f'Product {index}')
        factory = APIRequestFactory()
        with CaptureQueriesContext(connection) as queries:
            response = User_Products_Maincategory(factory.post('/', {'maincategoryid': category.pk, 'limit': 6}, format='json'))
        self.assertEqual(len(json.loads(response.content)['data']), 6)
        self.assertTrue(any('LIMIT 6' in query['sql'] for query in queries))
        response = User_Products_Maincategory(factory.post('/', {'maincategoryid': category.pk}, format='json'))
        self.assertEqual(len(json.loads(response.content)['data']), 8)

    def test_budget_bazaar_list_uses_constant_queries_and_bootstrap_sets_cache_headers(self):
        from django.core.cache import cache
        cache.clear()
        category = MainCategory.objects.create(maincategoryname='Men')
        sub = MySubCategory.objects.create(maincategoryid=category, subcategoryname='Shirts')
        brand = Brands.objects.create(brandname='Test')
        for idx in range(8):
            prod = Product.objects.create(maincategoryid=category, subcategoryid=sub, brandid=brand, productname=f'Item {idx}')
            ProductDetails.objects.create(productid=prod, maincategoryid=category, subcategoryid=sub, brandid=brand, qty=2, price=600, offerprice=399, color='Blue', size='M')
        for d_idx in range(6):
            BudgetDeal.objects.create(title=f'Under 499 {d_idx}', price_tag='Under 499', max_price=499, maincategoryid=category, subcategoryid=sub, order_index=d_idx, is_active=True)

        factory = APIRequestFactory()
        with CaptureQueriesContext(connection) as queries:
            res = User_Budget_Bazaar_List(factory.get('/api/user_budget_bazaar_list'))
        self.assertEqual(len(json.loads(res.content)['data']), 6)
        self.assertTrue(all(d['product_count'] == 8 for d in json.loads(res.content)['data']))
        self.assertLessEqual(len(queries), 4)
        self.assertIn('stale-while-revalidate', res['Cache-Control'])

        boot = User_Home_Bootstrap(factory.get('/api/user_home_bootstrap'))
        self.assertEqual(boot.status_code, 200)
        self.assertIn('stale-while-revalidate', boot['Cache-Control'])
