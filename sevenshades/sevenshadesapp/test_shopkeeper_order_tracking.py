from io import BytesIO
import tempfile
from PIL import Image
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import (
    AdminLogin,
    Brands,
    DeliveryRider,
    DeliveryZone,
    MainCategory,
    MySubCategory,
    Product,
    ProductDetails,
    Shopkeeper,
    SignUp,
    TryOrderItem,
    UserAddress,
)


class ShopkeeperOrderTrackingTests(TestCase):
    def setUp(self):
        self.media = tempfile.TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        self.settings_override = override_settings(MEDIA_ROOT=self.media.name)
        self.settings_override.enable()
        self.addCleanup(self.settings_override.disable)

        self.admin = AdminLogin.objects.create(
            emailid='shopops@example.test',
            mobileno='9000000091',
            password='Admin-pass-shop-123!',
        )
        self.customer = SignUp.objects.create(
            mobileno='9000000092',
            fname='Aarav',
            lname='Test',
            emailid='aarav@example.test',
            password='User-pass-shop-123!',
        )
        self.address = UserAddress.objects.create(
            mobileno=self.customer,
            address='221B Civil Lines',
            city='Jhansi',
            country='India',
            postcode='284001',
            address_type='Residential',
        )
        self.rider = DeliveryRider.objects.create(
            rider_id='RID-SHOP-1',
            name='Rohan Rider',
            phone='9000000093',
            password='Rider-pass-shop-123!',
            bike_number='UP93AB1234',
            zone='Central',
            status='Active',
        )
        DeliveryZone.objects.create(zone_name='Jhansi Central', postcodes='284001')

        self.cat = MainCategory.objects.create(maincategoryname='Menswear')
        self.sub = MySubCategory.objects.create(maincategoryid=self.cat, subcategoryname='Casuals')
        self.brand = Brands.objects.create(brandname='UrbanFit')

        self.shop1 = Shopkeeper.objects.create(
            shop_code='SH01',
            shop_name='Sharma Menswear',
            owner_name='Rajesh Sharma',
            phone='9811111111',
            address='Sadar Bazar Gate 2, Jhansi',
        )
        self.shop2 = Shopkeeper.objects.create(
            shop_code='SH02',
            shop_name='Royal Garments',
            owner_name='Vikram Verma',
            phone='9822222222',
            address='Sipri Bazar Main Road, Jhansi',
        )

        self.prod1 = Product.objects.create(
            maincategoryid=self.cat,
            subcategoryid=self.sub,
            brandid=self.brand,
            productname='Slim Fit Blue Jeans',
            description='Stretch denim',
            shopkeeper=self.shop1,
        )
        self.prod2 = Product.objects.create(
            maincategoryid=self.cat,
            subcategoryid=self.sub,
            brandid=self.brand,
            productname='Oxford White Shirt',
            description='Pure cotton',
            shopkeeper=self.shop2,
        )

        self.var1 = ProductDetails.objects.create(
            maincategoryid=self.cat,
            subcategoryid=self.sub,
            brandid=self.brand,
            productid=self.prod1,
            productsubname='Slim Fit Blue Jeans - Indigo',
            description='Stretch denim',
            qty=5,
            price=1200,
            offerprice=999,
            color='Indigo',
            size='32',
            offertype='None',
            sku='SH01-001-32',
        )
        self.var2 = ProductDetails.objects.create(
            maincategoryid=self.cat,
            subcategoryid=self.sub,
            brandid=self.brand,
            productid=self.prod2,
            productsubname='Oxford White Shirt - White',
            description='Pure cotton',
            qty=5,
            price=900,
            offerprice=0,
            color='White',
            size='L',
            offertype='None',
            sku='SH02-004-L',
        )

    def _client_with_csrf(self):
        return APIClient(enforce_csrf_checks=True)

    def _post(self, client, endpoint, data, fmt='json'):
        token = client.get('/api/auth_csrf').json()['csrfToken']
        return client.post(f'/api/{endpoint}', data, format=fmt, HTTP_X_CSRFTOKEN=token)

    def _image(self):
        buf = BytesIO()
        Image.new('RGB', (4, 4), 'green').save(buf, format='PNG')
        return SimpleUploadedFile('tee.png', buf.getvalue(), content_type='image/png')

    def test_admin_can_assign_shopkeeper_to_manual_product_and_public_api_hides_it(self):
        admin_client = self._client_with_csrf()
        self.assertEqual(
            self._post(admin_client, 'check_admin_login', {'emailid': self.admin.emailid, 'password': 'Admin-pass-shop-123!'}).status_code,
            200,
        )
        res = self._post(
            admin_client,
            'product_submit',
            {
                'maincategoryid': self.cat.pk,
                'subcategoryid': self.sub.pk,
                'brandid': self.brand.pk,
                'productname': 'Cargo Joggers',
                'description': 'Heavy twill',
                'shopkeeper': str(self.shop1.pk),
                'icon': self._image(),
            },
            fmt='multipart',
        )
        self.assertEqual(res.status_code, 200, res.content)
        payload = res.json()['product']
        self.assertEqual(payload['shopkeeper'], self.shop1.pk)
        self.assertEqual(payload['shopkeeper_info']['shop_code'], 'SH01')

        # Public storefront endpoints must never expose shopkeeper info
        public_res = admin_client.get(f'/api/user_products_maincategory?maincategoryid={self.cat.pk}')
        self.assertEqual(public_res.status_code, 200)
        for row in public_res.json()['data']:
            self.assertNotIn('shopkeeper', row)
            self.assertNotIn('shopkeeper_info', row)

    def test_multi_shop_order_snapshots_shops_for_admin_and_rider_but_hides_from_customer(self):
        cust_client = self._client_with_csrf()
        self.assertEqual(
            self._post(cust_client, 'check_costumer_login', {'mobileno': self.customer.mobileno, 'password': 'User-pass-shop-123!'}).status_code,
            200,
        )
        from datetime import timedelta
        from django.utils import timezone
        order_res = self._post(
            cust_client,
            'try_order_create',
            {
                'address_id': self.address.pk,
                'scheduled_date': (timezone.localdate() + timedelta(days=1)).isoformat(),
                'delivery_slot': '02:00 PM - 06:00 PM',
                'items': [
                    {'product_details_id': self.var1.pk, 'size': '32', 'qty': 1},
                    {'product_details_id': self.var2.pk, 'size': 'L', 'qty': 1},
                ],
            },
        )
        self.assertEqual(order_res.status_code, 200, order_res.content)
        order_data = order_res.json()['data']
        order_id = order_data['order_id']

        # Customer create & lifecycle responses hide shop fields
        self.assertNotIn('pickup_shops', order_data)
        for item in order_data['tryorderitem_set']:
            for hidden_key in ('shopkeeper', 'shop_code', 'shop_name', 'shop_phone', 'shop_address', 'sku'):
                self.assertNotIn(hidden_key, item)

        cust_orders = self._post(cust_client, 'user_order_lifecycle_list', {}).json()['data']
        self.assertNotIn('pickup_shops', cust_orders[0]['try_order'])
        for item in cust_orders[0]['try_order']['tryorderitem_set']:
            self.assertNotIn('shop_code', item)
            self.assertNotIn('shop_name', item)

        cust_settlement = self._post(cust_client, 'settlement_detail', {'order_id': order_id}).json()['data']
        self.assertNotIn('pickup_shops', cust_settlement['try_order'])

        # Snapshot in DB remains immutable even if Shopkeeper details change later
        self.shop1.shop_name = 'Renamed Shop'
        self.shop1.phone = '9000000000'
        self.shop1.save()
        saved_item1 = TryOrderItem.objects.get(try_order__order_id=order_id, product_details=self.var1)
        self.assertEqual(saved_item1.shop_code, 'SH01')
        self.assertEqual(saved_item1.shop_name, 'Sharma Menswear')
        self.assertEqual(saved_item1.shop_phone, '9811111111')
        self.assertEqual(saved_item1.sku, 'SH01-001-32')

        # Admin sees grouped pickup shops & per-item shop fields
        admin_client = self._client_with_csrf()
        self.assertEqual(
            self._post(admin_client, 'check_admin_login', {'emailid': self.admin.emailid, 'password': 'Admin-pass-shop-123!'}).status_code,
            200,
        )
        admin_orders = admin_client.get('/api/admin_order_lifecycle_list').json()['data']
        target = next(r['try_order'] for r in admin_orders if r['try_order']['order_id'] == order_id)
        self.assertEqual(len(target['pickup_shops']), 2)
        self.assertEqual({s['shop_code'] for s in target['pickup_shops']}, {'SH01', 'SH02'})

        assign_res = self._post(admin_client, 'delivery_assign_order', {'order_id': order_id, 'rider_id': self.rider.rider_id})
        self.assertEqual(assign_res.status_code, 200)

        # Rider sees shop-wise grouped checklist & per-item shop tags in tasks and settlement_detail
        rider_client = self._client_with_csrf()
        self.assertEqual(
            self._post(rider_client, 'delivery_rider_login', {'phone': self.rider.phone, 'password': 'Rider-pass-shop-123!'}).status_code,
            200,
        )
        tasks_res = self._post(rider_client, 'delivery_rider_tasks', {'phone': self.rider.phone}).json()['data']
        self.assertEqual(len(tasks_res[0]['try_order']['pickup_shops']), 2)

        rider_detail = self._post(rider_client, 'settlement_detail', {'order_id': order_id}).json()['data']
        shops = rider_detail['try_order']['pickup_shops']
        self.assertEqual(len(shops), 2)
        sh01 = next(s for s in shops if s['shop_code'] == 'SH01')
        self.assertEqual(sh01['shop_name'], 'Sharma Menswear')
        self.assertEqual(sh01['shop_phone'], '9811111111')
        self.assertEqual(sh01['items'][0]['sku'], 'SH01-001-32')
