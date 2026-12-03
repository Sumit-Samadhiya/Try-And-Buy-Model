import tempfile
from io import BytesIO
from PIL import Image
from django.test import TestCase, override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient
from .models import AdminLogin, MainCategory, MySubCategory, Brands, Product, ProductDetails, TryOrder, TryOrderItem

class CatalogTests(TestCase):
    def setUp(self):
        self.media=tempfile.TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        self.settings_override=override_settings(MEDIA_ROOT=self.media.name)
        self.settings_override.enable()
        self.addCleanup(self.settings_override.disable)
        from django.core.cache import cache
        cache.clear()
        self.admin=AdminLogin.objects.create(emailid='catalog@example.test',mobileno='9000000055',password='Catalog-test-872!')
        self.client=APIClient(enforce_csrf_checks=True)
        self.post('check_admin_login',{'emailid':self.admin.emailid,'password':'Catalog-test-872!'})
        self.category=MainCategory.objects.create(maincategoryname='Clothing')
        self.sub=MySubCategory.objects.create(maincategoryid=self.category,subcategoryname='Shirts')
        self.brand=Brands.objects.create(brandname='Test')
        self.product=Product.objects.create(maincategoryid=self.category,subcategoryid=self.sub,brandid=self.brand,productname='Shirt',description='Cotton')
        self.data={'maincategoryid':self.category.pk,'subcategoryid':self.sub.pk,'brandid':self.brand.pk,'productid':self.product.pk,'productsubname':'Blue M','description':'Cotton','qty':4,'price':500,'offerprice':0,'offertype':'None','size':'M','color':'Blue'}
    def post(self,endpoint,data,format='json'):
        token=self.client.get('/api/auth_csrf').json()['csrfToken']
        return self.client.post('/api/'+endpoint,data,format=format,HTTP_X_CSRFTOKEN=token)
    def image(self):
        content=BytesIO();Image.new('RGB',(2,2),'blue').save(content,format='PNG')
        return SimpleUploadedFile('shirt,blue.png',content.getvalue(),content_type='image/png')
    def variant(self):
        return ProductDetails.objects.create(**{key+'_id' if key in ('maincategoryid','subcategoryid','brandid','productid') else key:value for key,value in self.data.items()})
    def test_multipart_create_and_replace_multiple_images(self):
        result=self.post('productdetails_submit',dict(self.data,icon=[self.image(),self.image()]),'multipart')
        self.assertEqual(result.status_code,200,result.content)
        variant=ProductDetails.objects.get()
        self.assertEqual(len(variant.icon.split(',')),2)
        self.assertNotEqual(*variant.icon.split(','))
        self.assertEqual(self.post('editproductdetails_icon',{'id':variant.pk,'icon':[self.image(),self.image()]},'multipart').status_code,200)
        variant.refresh_from_db();self.assertEqual(len(variant.icon.split(',')),2)
    def test_product_crud_and_method_validation(self):
        data={key:self.data[key] for key in ('maincategoryid','subcategoryid','brandid','description')}
        result=self.post('product_submit',dict(data,productname='New shirt',icon=self.image()),'multipart')
        self.assertTrue(result.json()['status'],result.content)
        product=Product.objects.get(productname='New shirt')
        self.assertTrue(self.post('editproduct_data',dict(data,id=product.pk,productname='Updated')).json()['status'])
        self.assertEqual(self.client.get('/api/product_submit').status_code,400)  # Shared required-field guard rejects the empty GET before the view.
        self.assertTrue(self.post('deleteproductdata',{'id':product.pk}).json()['status'])
        self.assertEqual(self.post('deleteproductdata',{'id':product.pk}).status_code,404)
    def test_stale_stock_cannot_overwrite_checkout(self):
        variant=self.variant();ProductDetails.objects.filter(pk=variant.pk).update(qty=3)
        result=self.post('editproductdetails_data',dict(self.data,id=variant.pk,expected_qty=4))
        self.assertEqual(result.status_code,409)
        variant.refresh_from_db();self.assertEqual(variant.qty,3)
        result=self.post('editproductdetails_data',dict(self.data,id=variant.pk,expected_qty=3,qty=0))
        self.assertTrue(result.json()['status'],result.content)
        variant.refresh_from_db();self.assertEqual(variant.qty,0)
    def test_parent_and_order_linked_variants_protected(self):
        variant=self.variant()
        sibling=ProductDetails.objects.create(productid=self.product,maincategoryid=self.category,subcategoryid=self.sub,brandid=self.brand,productsubname='Shirt - Red',description='Cotton',qty=6,price=500,offerprice=0,offertype='None',size='L',color='Red')
        order=TryOrder.objects.create(order_id='CATALOG1',mobileno='9000000056')
        item=TryOrderItem.objects.create(try_order=order,product_details=variant,product_name=self.product.productname,brand_name=self.brand.brandname,size='M',color='Blue',qty=1,stock_reserved=True)
        # Active stock reservation protects both the variant and parent product from deletion.
        self.assertEqual(self.post('deleteproductdetails',{'id':variant.pk}).status_code,409)
        self.assertEqual(self.post('deleteproductdata',{'id':self.product.pk}).status_code,409)

        # Editing an ordered variant updates ONLY that variant while preserving order history snapshots.
        other_cat=MainCategory.objects.create(maincategoryname='Women')
        other_sub=MySubCategory.objects.create(maincategoryid=other_cat,subcategoryname='Tops')
        other_brand=Brands.objects.create(brandname='Other')
        other_prod=Product.objects.create(maincategoryid=other_cat,subcategoryid=other_sub,brandid=other_brand,productname='Other Top',description='Silk')
        res=self.post('editproductdetails_data',dict(self.data,id=variant.pk,expected_qty=4,maincategoryid=other_cat.pk,subcategoryid=other_sub.pk,brandid=other_brand.pk,productid=other_prod.pk,size='XL',color='Navy'))
        self.assertEqual(res.status_code,200,res.content)
        variant.refresh_from_db();sibling.refresh_from_db();self.product.refresh_from_db();item.refresh_from_db()
        self.assertEqual((variant.maincategoryid_id,variant.subcategoryid_id,variant.brandid_id,variant.productid_id,variant.size,variant.color),(other_cat.pk,other_sub.pk,other_brand.pk,other_prod.pk,'XL','Navy'))
        self.assertEqual((sibling.maincategoryid_id,sibling.brandid_id,sibling.productid_id,sibling.size,sibling.color),(self.category.pk,self.brand.pk,self.product.pk,'L','Red'))
        self.assertEqual((self.product.maincategoryid_id,self.product.brandid_id),(self.category.pk,self.brand.pk))
        self.assertEqual((item.product_name,item.brand_name,item.size,item.color),('Shirt','Test','M','Blue'))

        # Once reservation ends (settled/cancelled), direct product deletion removes product AND all its variants.
        TryOrderItem.objects.filter(pk=item.pk).update(stock_reserved=False)
        ProductDetails.objects.filter(pk=variant.pk).update(productid=self.product)
        del_res=self.post('deleteproductdata',{'id':self.product.pk})
        self.assertEqual(del_res.status_code,200,del_res.content)
        self.assertEqual(del_res.json().get('variants_deleted'),2)
        self.assertFalse(Product.objects.filter(pk=self.product.pk).exists())
        self.assertFalse(ProductDetails.objects.filter(pk__in=[variant.pk,sibling.pk]).exists())
        item.refresh_from_db()
        self.assertIsNone(item.product_details_id)
        self.assertEqual((item.product_name,item.brand_name,item.size,item.color),('Shirt','Test','M','Blue'))

    def test_parent_edit_updates_all_variants(self):
        v1=ProductDetails.objects.create(productid=self.product,maincategoryid=self.category,subcategoryid=self.sub,brandid=self.brand,productsubname='Shirt - Blue',description='Cotton',qty=4,price=500,offerprice=0,offertype='None',size='M',color='Blue')
        v2=ProductDetails.objects.create(productid=self.product,maincategoryid=self.category,subcategoryid=self.sub,brandid=self.brand,productsubname='Shirt - Red',description='Cotton',qty=2,price=500,offerprice=0,offertype='None',size='L',color='Red')
        new_cat=MainCategory.objects.create(maincategoryname='Outerwear')
        new_sub=MySubCategory.objects.create(maincategoryid=new_cat,subcategoryname='Overshirts')
        new_brand=Brands.objects.create(brandname='Other')

        # Mismatched category/subcategory is cleanly rejected.
        bad=self.post('editproduct_data',{'id':self.product.pk,'maincategoryid':new_cat.pk,'subcategoryid':self.sub.pk,'brandid':new_brand.pk,'productname':'Linen Shirt','description':'Soft linen'})
        self.assertEqual(bad.status_code,400)

        result=self.post('editproduct_data',{'id':self.product.pk,'maincategoryid':new_cat.pk,'subcategoryid':new_sub.pk,'brandid':new_brand.pk,'productname':'Linen Shirt','description':'Soft linen'})
        self.assertEqual(result.status_code,200,result.content)
        self.assertEqual(result.json().get('variants_updated'),2)
        for v, expected_sub in [(v1,'Linen Shirt - Blue'),(v2,'Linen Shirt - Red')]:
            v.refresh_from_db()
            self.assertEqual((v.maincategoryid_id,v.subcategoryid_id,v.brandid_id),(new_cat.pk,new_sub.pk,new_brand.pk))
            self.assertEqual(v.description,'Soft linen')
            self.assertEqual(v.productsubname,expected_sub)
    def test_invalid_create_does_not_write_files(self):
        from pathlib import Path
        result=self.post('productdetails_submit',dict(self.data,price=0,icon=self.image()),'multipart')
        self.assertEqual(result.status_code,400)
        self.assertFalse(ProductDetails.objects.exists())
        self.assertEqual(list(Path(self.media.name).rglob('*')),[])

    def test_all_parent_deletes_preserve_order_and_stock(self):
        from .models import TrialReturn
        variant=self.variant()
        order=TryOrder.objects.create(order_id='PROTECTED',mobileno='9000000056')
        item=TryOrderItem.objects.create(try_order=order,product_details=variant,qty=1,stock_reserved=True)
        returned=TrialReturn.objects.create(item=item,condition='Good',tag_intact=True)
        for endpoint,record in [('deletemaincategorydata',self.category),('deletemysubcategorydata',self.sub),('deletebranddata',self.brand)]:
            with self.subTest(endpoint=endpoint):
                result=self.post(endpoint,{'id':record.pk})
                self.assertEqual(result.status_code,409,result.content)
                self.assertIn('used',result.json()['message'])
                item.refresh_from_db();variant.refresh_from_db();returned.refresh_from_db()
                self.assertEqual(item.product_details_id,variant.pk)
                self.assertEqual(variant.qty,4)
                self.assertTrue(item.stock_reserved)
    def test_model_and_bulk_deletes_cannot_bypass_protection(self):
        from django.db.models.deletion import ProtectedError
        variant=self.variant()
        order=TryOrder.objects.create(order_id='ORMPROTECT',mobileno='9000000056')
        TryOrderItem.objects.create(try_order=order,product_details=variant,qty=1)
        for record in (self.category,self.sub,self.brand,self.product,variant):
            with self.subTest(model=type(record).__name__):
                with self.assertRaises(ProtectedError):
                    type(record).objects.filter(pk=record.pk).delete()
    def test_unused_parents_can_be_deleted(self):
        category=MainCategory.objects.create(maincategoryname='Unused')
        sub=MySubCategory.objects.create(maincategoryid=category,subcategoryname='Unused')
        brand=Brands.objects.create(brandname='Unused')
        self.assertEqual(self.post('deletemaincategorydata',{'id':category.pk}).status_code,409)
        for endpoint,record in [('deletemysubcategorydata',sub),('deletemaincategorydata',category),('deletebranddata',brand)]:
            self.assertTrue(self.post(endpoint,{'id':record.pk}).json()['status'])
            self.assertEqual(self.post(endpoint,{'id':record.pk}).status_code,404)
    def setup_purchased_review(self):
        from .models import SignUp, FinalOrder, FinalOrderItem
        variant=self.variant()
        user=SignUp.objects.create(mobileno='9000000056',emailid='review@example.test',fname='Buyer',password='Catalog-test-872!')
        order=TryOrder.objects.create(order_id='REVIEW',mobileno=user.pk,status='DELIVERED')
        item=TryOrderItem.objects.create(try_order=order,product_details=variant,qty=1,status='PURCHASED')
        final=FinalOrder.objects.create(try_order=order,order_id='FINREVIEW',status='completed',payment_status='paid')
        FinalOrderItem.objects.create(final_order=final,try_order_item=item)
        self.post('check_costumer_login',{'mobileno':user.pk,'password':'Catalog-test-872!'})
        return variant
    def test_review_requires_delivered_paid_purchased_item(self):
        from .models import FinalOrder, ProductReview
        variant = self.setup_purchased_review()
        payload = {'product_details_id': variant.pk, 'rating': 4, 'review_text': 'Fits well'}
        self.assertTrue(self.post('product_review_eligibility', payload).json()['eligible'])
        for model, field, invalid, valid in [
            (TryOrder, 'status', 'CANCELLED', 'DELIVERED'),
            (FinalOrder, 'status', 'ready_for_payment', 'completed'),
            (FinalOrder, 'payment_status', 'pending', 'paid'),
            (TryOrderItem, 'status', 'RETURNED', 'PURCHASED'),
            (TryOrder, 'mobileno', '9000000099', '9000000056'),
        ]:
            with self.subTest(field=field, invalid=invalid):
                model.objects.all().update(**{field: invalid})
                self.assertFalse(self.post('product_review_eligibility', payload).json()['eligible'])
                self.assertEqual(self.post('submit_product_review', payload).status_code, 403)
                self.assertFalse(ProductReview.objects.exists())
                model.objects.all().update(**{field: valid})
        self.assertTrue(self.post('submit_product_review', payload).json()['status'])
        payload['rating'] = 5
        self.assertTrue(self.post('submit_product_review', payload).json()['status'])
        self.assertEqual(ProductReview.objects.count(), 1)
        self.assertEqual(self.post('product_review_eligibility', payload).json()['review']['rating'], 5)

    def test_review_does_not_overwrite_stock_or_catalog(self):
        from unittest.mock import patch
        from .models import ProductReview
        variant=self.setup_purchased_review()
        create=ProductReview.objects.create
        def interleaved_write(**kwargs):
            # Deterministically reproduce a stale-instance write: another writer's
            # fields change after the review reads the variant, before ratings save.
            ProductDetails.objects.filter(pk=variant.pk).update(qty=2,price=700,icon='new.png')
            return create(**kwargs)
        with patch.object(ProductReview.objects,'create',side_effect=interleaved_write):
            result=self.post('submit_product_review',{'product_details_id':variant.pk,'rating':3,'review_text':'Good'})
        self.assertTrue(result.json()['status'],result.content)
        variant.refresh_from_db()
        self.assertEqual((variant.qty,variant.price,variant.icon),(2,700,'new.png'))
        self.assertEqual((variant.avg_rating,variant.total_reviews),(3,1))
        from .models import SignUp, FinalOrder, FinalOrderItem, TryOrderItem
        user2=SignUp.objects.create(mobileno='9000000057',emailid='review2@example.test',fname='Buyer2',password='Catalog-test-872!')
        order2=TryOrder.objects.create(order_id='REVIEW2',mobileno=user2.pk,status='DELIVERED')
        item2=TryOrderItem.objects.create(try_order=order2,product_details=variant,qty=1,status='PURCHASED')
        final2=FinalOrder.objects.create(try_order=order2,order_id='FINREVIEW2',status='completed',payment_status='paid')
        FinalOrderItem.objects.create(final_order=final2,try_order_item=item2)
        self.post('check_costumer_login',{'mobileno':user2.pk,'password':'Catalog-test-872!'})
        self.assertTrue(self.post('submit_product_review',{'product_details_id':variant.pk,'rating':5}).json()['status'])
        variant.refresh_from_db();self.assertEqual((variant.avg_rating,variant.total_reviews),(4,2))
    def test_failed_rating_write_rolls_back_review(self):
        from unittest.mock import patch
        from django.db import OperationalError
        from django.db.models.query import QuerySet
        from .models import ProductReview
        variant=self.setup_purchased_review()
        original=QuerySet.update
        def fail_rating(queryset,**kwargs):
            if 'total_reviews' in kwargs: raise OperationalError('simulated busy database')
            return original(queryset,**kwargs)
        with patch.object(QuerySet,'update',fail_rating):
            result=self.post('submit_product_review',{'product_details_id':variant.pk,'rating':4})
        self.assertEqual(result.status_code,409)
        self.assertFalse(ProductReview.objects.exists())
        variant.refresh_from_db();self.assertEqual((variant.qty,variant.total_reviews),(4,0))

    def test_database_review_uniqueness_and_rating_range_constraints(self):
        from django.db import IntegrityError, transaction
        from .models import ProductReview
        variant = self.setup_purchased_review()
        ProductReview.objects.create(product_details=variant, user_mobile='9000000055', rating=5, review_text='First')
        # Duplicate review for same user and variant must raise IntegrityError at DB level
        with self.assertRaises(IntegrityError), transaction.atomic():
            ProductReview.objects.create(product_details=variant, user_mobile='9000000055', rating=4, review_text='Duplicate')
        # Rating out of range (1-5) must raise IntegrityError
        with self.assertRaises(IntegrityError), transaction.atomic():
            ProductReview.objects.create(product_details=variant, user_mobile='9000000099', rating=6, review_text='Invalid')

    def test_productdetails_batch_submit_and_variant_matrix(self):
        import json
        batch_payload = {
            'maincategoryid': self.category.pk,
            'subcategoryid': self.sub.pk,
            'brandid': self.brand.pk,
            'productid': self.product.pk,
            'productsubname': 'Red Classic',
            'description': 'Pure cotton shirt in red',
            'color': 'Red',
            'offertype': 'None',
            'variants': json.dumps([
                {'size': 'S', 'price': 499, 'qty': 20, 'sku': 'RED-S', 'offerprice': 0},
                {'size': 'M', 'price': 499, 'qty': 35, 'sku': 'RED-M', 'offerprice': 0},
                {'size': 'L', 'price': 549, 'qty': 10, 'sku': 'RED-L', 'offerprice': 0},
                {'size': 'Free Size', 'price': 499, 'qty': 15, 'sku': 'RED-FS', 'offerprice': 0},
            ]),
            'icon': [self.image()]
        }
        res = self.post('productdetails_batch_submit', batch_payload, 'multipart')
        self.assertEqual(res.status_code, 200, res.content)
        data = res.json()
        self.assertTrue(data['status'])
        self.assertEqual(data.get('created'), 4)

        # Database Verification
        saved = list(ProductDetails.objects.filter(productid=self.product, color='Red').order_by('size'))
        self.assertEqual(len(saved), 4)
        sizes_saved = {v.size: {'qty': v.qty, 'price': v.price, 'sku': v.sku} for v in saved}
        self.assertEqual(sizes_saved['S'], {'qty': 20, 'price': 499, 'sku': 'RED-S'})
        self.assertEqual(sizes_saved['M'], {'qty': 35, 'price': 499, 'sku': 'RED-M'})
        self.assertEqual(sizes_saved['L'], {'qty': 10, 'price': 549, 'sku': 'RED-L'})
        self.assertEqual(sizes_saved['Free Size'], {'qty': 15, 'price': 499, 'sku': 'RED-FS'})

        # Validation: Duplicate size in payload rejected
        dup_payload = dict(batch_payload, color='Blue2', variants=json.dumps([
            {'size': 'S', 'price': 499, 'qty': 20, 'sku': 'BL-S'},
            {'size': 'S', 'price': 499, 'qty': 10, 'sku': 'BL-S2'}
        ]))
        res_dup = self.post('productdetails_batch_submit', dup_payload, 'multipart')
        self.assertEqual(res_dup.status_code, 400)
        self.assertFalse(ProductDetails.objects.filter(color='Blue2').exists())

        # Validation: Duplicate size already existing in DB for same (product, color) rolls back all
        res_conflict = self.post('productdetails_batch_submit', dict(batch_payload, color='Red', variants=json.dumps([
            {'size': 'S', 'price': 499, 'qty': 5, 'sku': 'RED-S2'},
            {'size': 'XL', 'price': 599, 'qty': 10, 'sku': 'RED-XL'}
        ])), 'multipart')
        self.assertEqual(res_conflict.status_code, 400)
        # Verify atomic rollback: XL must not be saved
        self.assertFalse(ProductDetails.objects.filter(productid=self.product, color='Red', size='XL').exists())

        # Validation: blank or invalid stock / price rejected
        res_invalid = self.post('productdetails_batch_submit', dict(batch_payload, color='Green', variants=json.dumps([
            {'size': 'M', 'price': '', 'qty': 10}
        ])), 'multipart')
        self.assertEqual(res_invalid.status_code, 400)



    def test_catalog_summary_uses_constant_queries_and_preserves_values(self):
        from .models import ProductReview
        from .product_views import catalog_products
        from .serializer import ProductGetSerializer
        for number in range(8):
            product = Product.objects.create(maincategoryid=self.category, subcategoryid=self.sub, brandid=self.brand, productname=f'Product {number}')
            first = ProductDetails.objects.create(productid=product, maincategoryid=self.category, subcategoryid=self.sub, brandid=self.brand, qty=2, price=1000, offerprice=700, color='Blue', size='M')
            ProductDetails.objects.create(productid=product, maincategoryid=self.category, subcategoryid=self.sub, brandid=self.brand, qty=0, price=400, offerprice=200, color='Blue', size='L')
            ProductReview.objects.create(product_details=first, user_mobile=f'900000{number:04}', rating=4)
            ProductReview.objects.create(product_details=first, user_mobile=f'800000{number:04}', rating=5)
        with self.assertNumQueries(2):
            rows = ProductGetSerializer(catalog_products(), many=True).data
        self.assertEqual(len(rows), 9)
        for row in rows:
            if row['id'] == self.product.pk:
                self.assertFalse(row['is_available'])
                self.assertEqual(row['total_reviews'], 0)
                continue
            self.assertTrue(row['is_available'])
            self.assertEqual(row['variants_count'], 2)
            self.assertEqual(row['total_reviews'], 2)
            self.assertEqual(row['avg_rating'], 4.5)
            self.assertEqual(row['min_price'], 1000)
            self.assertEqual(row['min_offerprice'], 700)

    def test_user_search_products_endpoint(self):
        # 1. Search with matching term 'Shirt'
        res = self.client.get('/api/user_search_products?q=Shirt')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data['status'])
        self.assertGreater(data['count'], 0)
        types = [item['type'] for item in data['data']]
        self.assertIn('subcategory', types)

        # 2. Empty query returns empty list with count 0
        res_empty = self.client.get('/api/user_search_products?q=')
        self.assertEqual(res_empty.status_code, 200)
        self.assertEqual(res_empty.json()['count'], 0)

        # 3. POST query with 'q' using self.post to provide CSRF token
        res_post = self.post('user_search_products', {'q': 'Cotton'})
        self.assertEqual(res_post.status_code, 200)
        self.assertTrue(res_post.json()['status'])

    def test_subcategory_for_both_men_and_women(self):
        men = MainCategory.objects.create(maincategoryname='Men')
        women = MainCategory.objects.create(maincategoryname='Women')
        kids = MainCategory.objects.create(maincategoryname='Kids')

        res = self.post(
            'mysubcategory_submit',
            {'maincategoryid': men.pk, 'subcategoryname': 'Oversized Hoodies', 'for_both': 'true', 'icon': self.image()},
            'multipart',
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(res.json()['status'])
        hoodies = MySubCategory.objects.get(subcategoryname='Oversized Hoodies')
        self.assertTrue(hoodies.for_both)

        # Shared subcategory shows under BOTH Men and Women, and NOT under Kids.
        for endpoint in ('user_mysubcategory_list_by_maincategoryid', 'product_mysubcategory_list_by_maincategoryid'):
            men_subs = [s['subcategoryname'] for s in self.post(endpoint, {'maincategoryid': men.pk}).json()['data']]
            women_subs = [s['subcategoryname'] for s in self.post(endpoint, {'maincategoryid': women.pk}).json()['data']]
            kids_subs = [s['subcategoryname'] for s in self.post(endpoint, {'maincategoryid': kids.pk}).json()['data']]
            self.assertIn('Oversized Hoodies', men_subs)
            self.assertIn('Oversized Hoodies', women_subs)
            self.assertNotIn('Oversized Hoodies', kids_subs)

        # Editing an existing product to Women + shared Men/Women subcategory succeeds.
        p_res = self.post('editproduct_data', {
            'id': self.product.pk,
            'maincategoryid': women.pk,
            'subcategoryid': hoodies.pk,
            'brandid': self.brand.pk,
            'productname': 'Unisex Fleece Hoodie',
            'description': 'Soft fleece',
        })
        self.assertEqual(p_res.status_code, 200, p_res.content)

        # Toggling for_both back to False removes it from Women.
        upd = self.post('editmysubcategory_data', {
            'id': hoodies.pk,
            'maincategoryid': men.pk,
            'subcategoryname': 'Oversized Hoodies',
            'for_both': False,
        })
        self.assertEqual(upd.status_code, 200, upd.content)
        women_subs_after = [s['subcategoryname'] for s in self.post('user_mysubcategory_list_by_maincategoryid', {'maincategoryid': women.pk}).json()['data']]
        self.assertNotIn('Oversized Hoodies', women_subs_after)

    def test_product_keywords_hidden_from_customer_and_power_search(self):
        data = {key: self.data[key] for key in ('maincategoryid', 'subcategoryid', 'brandid', 'description')}
        create_res = self.post('product_submit', dict(
            data,
            productname='Minimal Polo',
            keywords='office wear, weekend golf, breathable pique',
            icon=self.image(),
        ), 'multipart')
        self.assertEqual(create_res.status_code, 200, create_res.content)
        created_id = create_res.json()['id']

        # Public product listing & PDP endpoints never expose hidden keywords.
        public_list = self.client.get('/api/user_product_list').json()['data']
        matched_public = next(item for item in public_list if item['id'] == created_id)
        self.assertNotIn('keywords', matched_public)

        ProductDetails.objects.create(
            productid_id=created_id, maincategoryid=self.category, subcategoryid=self.sub, brandid=self.brand,
            productsubname='Minimal Polo - Ivory', description='Cotton', qty=3, price=999, offerprice=799,
            color='Ivory', size='M', offertype='None',
        )
        pdp_rows = self.post('user_productsdetails_by_id', {'productid': created_id}).json()['data']
        self.assertEqual(len(pdp_rows), 1)
        self.assertNotIn('keywords', pdp_rows[0]['productid'])

        # Searching by hidden keyword or multi-word phrase finds the product without exposing keywords.
        for query in ('weekend golf', 'pique', 'office breathable'):
            search_res = self.post('user_search_products', {'q': query}).json()
            self.assertTrue(search_res['status'])
            product_hits = [item for item in search_res['data'] if item.get('type') == 'product' and item.get('id') == created_id]
            self.assertEqual(len(product_hits), 1, f'Expected keyword hit for {query!r}')
            self.assertNotIn('keywords', product_hits[0])
