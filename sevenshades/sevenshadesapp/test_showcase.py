from django.core.cache import cache
from django.test import TestCase
from rest_framework.test import APIClient

from sevenshadesapp.models import (
    AdminLogin,
    Banner,
    Brands,
    CategoryShowcaseItem,
    ExploreCategoryItem,
    MainCategory,
    MySubCategory,
    Product,
    ProductDetails,
)


class ShowcaseAndBootstrapTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient(enforce_csrf_checks=True)
        self.admin = AdminLogin.objects.create(
            emailid='showcase_admin@example.test',
            mobileno='9000000077',
            password='AdminPassword123!',
        )
        token = self.client.get('/api/auth_csrf').json()['csrfToken']
        self.client.post(
            '/api/check_admin_login',
            {'emailid': self.admin.emailid, 'password': 'AdminPassword123!'},
            format='json',
            HTTP_X_CSRFTOKEN=token,
        )

        self.women = MainCategory.objects.create(maincategoryname='Women', icon='static/women.png')
        self.men = MainCategory.objects.create(maincategoryname='Men', icon='static/men.png')
        self.kurti_sub = MySubCategory.objects.create(maincategoryid=self.women, subcategoryname='Kurtis', icon='static/kurti.png')
        self.brand = Brands.objects.create(brandname='DoorDrape', icon='static/dd.png')
        Banner.objects.create(bannerdescription='Women|Hero|Edit', icon='static/hero.png')

        self.prod1 = Product.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.kurti_sub,
            brandid=self.brand,
            productname='Forest Clover Co-ord',
            description='Cotton set',
            icon='static/p1_cover.jpg',
        )
        self.var1 = ProductDetails.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.kurti_sub,
            brandid=self.brand,
            productid=self.prod1,
            productsubname='Forest Clover - Green',
            description='Cotton set',
            qty=10,
            price=1299,
            color='Green',
            size='M',
            offerprice=999,
            offertype='Festive',
            icon='static/p1_first.jpg,static/p1_second_lifestyle.jpg',
        )
        self.prod2 = Product.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.kurti_sub,
            brandid=self.brand,
            productname='Ivory Sunburst Set',
            description='Printed set',
            icon='static/p2_cover.jpg',
        )
        self.var2 = ProductDetails.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.kurti_sub,
            brandid=self.brand,
            productid=self.prod2,
            productsubname='Ivory Sunburst - Cream',
            description='Printed set',
            qty=8,
            price=1199,
            color='Cream',
            size='L',
            offerprice=899,
            offertype='None',
            icon='static/p2_first.jpg,static/p2_second.jpg',
        )

    def test_admin_can_curate_showcase_product_order_and_second_image(self):
        res_get = self.client.get(f'/api/admin_showcase_get?maincategoryid={self.women.id}')
        self.assertEqual(res_get.status_code, 200)
        body = res_get.json()
        self.assertTrue(body['status'])
        p1_entry = next(p for p in body['products'] if p['id'] == self.prod1.id)
        self.assertIn('static/p1_second_lifestyle.jpg', p1_entry['images'])

        token = self.client.get('/api/auth_csrf').json()['csrfToken']
        save_res = self.client.post(
            '/api/admin_showcase_save',
            {
                'maincategoryid': self.women.id,
                'items': [
                    {
                        'product_id': self.prod2.id,
                        'variant_id': self.var2.id,
                        'selected_image': 'static/p2_second.jpg',
                        'custom_badge': 'New Arrival',
                        'custom_title': 'Ivory Print Edit',
                    },
                    {
                        'product_id': self.prod1.id,
                        'variant_id': self.var1.id,
                        'selected_image': 'static/p1_second_lifestyle.jpg',
                        'custom_badge': 'Best Seller',
                        'custom_title': '',
                    },
                ],
            },
            format='json',
            HTTP_X_CSRFTOKEN=token,
        )
        self.assertEqual(save_res.status_code, 200)
        self.assertEqual(CategoryShowcaseItem.objects.filter(maincategoryid=self.women).count(), 2)

        # Public GET endpoint & home bootstrap both return curated order + exact selected images.
        pub = self.client.get(f'/api/user_products_maincategory?maincategoryid={self.women.id}&limit=4')
        self.assertEqual(pub.status_code, 200)
        cards = pub.json()['data']
        self.assertEqual(len(cards), 2)
        self.assertEqual(cards[0]['id'], self.prod2.id)
        self.assertEqual(cards[0]['icon'], 'static/p2_second.jpg')
        self.assertEqual(cards[0]['images'], ['static/p2_second.jpg', 'static/p2_first.jpg'])
        self.assertEqual(cards[0]['custom_badge'], 'New Arrival')
        self.assertEqual(cards[0]['custom_title'], 'Ivory Print Edit')
        self.assertEqual(cards[1]['id'], self.prod1.id)
        self.assertEqual(cards[1]['icon'], 'static/p1_second_lifestyle.jpg')
        self.assertEqual(cards[1]['images'], ['static/p1_second_lifestyle.jpg', 'static/p1_first.jpg'])

        boot = self.client.get('/api/user_home_bootstrap')
        self.assertEqual(boot.status_code, 200)
        boot_data = boot.json()
        self.assertTrue(boot_data['status'])
        self.assertEqual(len(boot_data['banners']), 1)
        # Homepage shows ONLY the 2 admin-curated showcase items (no extra auto-filled products)
        self.assertEqual(len(boot_data['women_products']), 2)
        self.assertEqual(boot_data['women_products'][0]['icon'], 'static/p2_second.jpg')

    def test_homepage_shows_no_auto_filled_products_when_showcase_is_empty(self):
        boot = self.client.get('/api/user_home_bootstrap')
        self.assertEqual(boot.status_code, 200)
        self.assertEqual(boot.json()['women_products'], [])
        curated_res = self.client.get(f'/api/user_products_maincategory?maincategoryid={self.women.id}&limit=8&curated_only=1')
        self.assertEqual(curated_res.status_code, 200)
        self.assertEqual(curated_res.json()['data'], [])

    def test_multiple_color_variants_of_same_product_appear_as_separate_cards(self):
        ProductDetails.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.kurti_sub,
            brandid=self.brand,
            productid=self.prod1,
            productsubname='Forest Clover - Pink',
            description='Cotton set',
            qty=7,
            price=1299,
            color='Pink',
            size='M',
            offerprice=999,
            offertype='Festive',
            icon='static/p1_pink.jpg',
        )
        res = self.client.get(f'/api/user_products_maincategory?maincategoryid={self.women.id}&limit=8')
        self.assertEqual(res.status_code, 200)
        prod1_cards = [c for c in res.json()['data'] if c['id'] == self.prod1.id]
        self.assertEqual({c['color'] for c in prod1_cards}, {'Green', 'Pink'})

    def test_cards_include_up_to_four_unique_variant_images(self):
        self.var1.icon = (
            'static/a.jpg,static/b.jpg,static/a.jpg,static/c.jpg,static/d.jpg,static/e.jpg'
        )
        self.var1.save(update_fields=['icon'])
        res = self.client.get(f'/api/user_products_maincategory?maincategoryid={self.women.id}&limit=8')
        self.assertEqual(res.status_code, 200)
        prod1_card = next(c for c in res.json()['data'] if c['id'] == self.prod1.id)
        self.assertEqual(
            prod1_card['images'],
            ['static/a.jpg', 'static/b.jpg', 'static/c.jpg', 'static/d.jpg'],
        )
        self.assertEqual(prod1_card['icon'], 'static/a.jpg')

    def test_admin_can_curate_and_clear_explore_by_category_section(self):
        extra_sub = MySubCategory.objects.create(maincategoryid=self.women, subcategoryname='Co-ord Sets', icon='static/coord.jpg')
        get_res = self.client.get('/api/admin_explore_get')
        self.assertEqual(get_res.status_code, 200)
        subs = get_res.json()['subcategories']
        kurti_entry = next(s for s in subs if s['id'] == self.kurti_sub.id)
        self.assertIn('static/p1_second_lifestyle.jpg', kurti_entry['images'])

        token = self.client.get('/api/auth_csrf').json()['csrfToken']
        save_res = self.client.post(
            '/api/admin_explore_save',
            {
                'items': [
                    {
                        'subcategory_id': extra_sub.id,
                        'selected_image': 'static/coord_custom.jpg',
                        'custom_title': 'Summer Co-ords',
                    },
                    {
                        'subcategory_id': self.kurti_sub.id,
                        'selected_image': 'static/p1_second_lifestyle.jpg',
                        'custom_title': '',
                    },
                ],
            },
            format='json',
            HTTP_X_CSRFTOKEN=token,
        )
        self.assertEqual(save_res.status_code, 200)
        self.assertEqual(ExploreCategoryItem.objects.count(), 2)

        boot = self.client.get('/api/user_home_bootstrap')
        self.assertEqual(boot.status_code, 200)
        explore = boot.json()['explore_categories']
        self.assertEqual([e['id'] for e in explore], [extra_sub.id, self.kurti_sub.id])
        self.assertEqual(explore[0]['subcategoryname'], 'Summer Co-ords')
        self.assertEqual(explore[0]['icon'], 'static/coord_custom.jpg')
        self.assertEqual(explore[1]['icon'], 'static/p1_second_lifestyle.jpg')

        # Clearing Explore by Category hides it without falling back to all subcategories
        clear_res = self.client.post('/api/admin_explore_save', {'items': []}, format='json', HTTP_X_CSRFTOKEN=token)
        self.assertEqual(clear_res.status_code, 200)
        boot_after = self.client.get('/api/user_home_bootstrap').json()
        self.assertEqual(boot_after['explore_categories'], [])
