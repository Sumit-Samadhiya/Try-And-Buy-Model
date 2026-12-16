from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from .models import AdminLogin, SignUp, TryOrder, FinalOrder, SupportTicket, DeliveryRider

PASSWORD='Reports-test-872!'
class AdminWorkspaceTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin=AdminLogin.objects.create(emailid='reports@example.test',mobileno='9000000081',password=PASSWORD)
        cls.customer=SignUp.objects.create(mobileno='9000000082',emailid='customer@example.test',fname='Report',lname='Customer',password=PASSWORD)
        cls.other=SignUp.objects.create(mobileno='9000000083',emailid='other@example.test',password=PASSWORD)
        cls.rider=DeliveryRider.objects.create(rider_id='RDR-TKTTEST',name='Support Rider',phone='9000000085',password=PASSWORD,status='Active')
        cls.order=TryOrder.objects.create(order_id='REPORT1',mobileno=cls.customer.pk,status='DELIVERED',try_fee=49,trial_fee_paid=True,try_payment_mode='razorpay')
        FinalOrder.objects.create(try_order=cls.order,order_id='FREPORT1',items_total=500,wallet_credit=49,final_payable=451,payment_status='paid',payment_mode='cash')
        pending=TryOrder.objects.create(order_id='REPORT2',mobileno=cls.other.pk,status='SELECTION_SUBMITTED')
        FinalOrder.objects.create(try_order=pending,order_id='FREPORT2',items_total=300,final_payable=300,payment_status='pending',payment_mode='cash')
    def post(self,client,endpoint,data):
        token=client.get('/api/auth_csrf').json()['csrfToken']
        return client.post('/api/'+endpoint,data,format='json',HTTP_X_CSRFTOKEN=token)
    def login(self,role='admin',account=None):
        client=APIClient(enforce_csrf_checks=True)
        if role=='admin':
            account=account or self.admin
            endpoint,body='check_admin_login',{'emailid':account.emailid}
        elif role=='rider':
            account=account or self.rider
            endpoint,body='delivery_rider_login',{'phone':account.phone}
        else:
            account=account or self.customer
            endpoint,body='check_costumer_login',{'mobileno':account.pk}
        self.assertEqual(self.post(client,endpoint,dict(body,password=PASSWORD)).status_code,200)
        return client
    def test_sales_totals_filters_and_pagination(self):
        client=self.login()
        data=client.get('/api/admin_sales_report').json()
        self.assertEqual(data['summary']['collected'],500)
        self.assertEqual(data['summary']['outstanding'],300)
        data=client.get('/api/admin_sales_report',{'payment':'paid','q':'Report','page_size':10}).json()
        self.assertEqual(data['total'],1)
        self.assertEqual(data['data'][0]['customer']['email'],'customer@example.test')
        self.assertEqual(client.get('/api/admin_sales_report',{'page':2,'page_size':10}).json()['data'],[])
        self.assertEqual(client.get('/api/admin_sales_report',{'from':'2099-01-01'}).json()['total'],0)
    def test_bad_filters_and_access(self):
        client=self.login()
        for query in ({'from':'bad'},{'from':'2026-02-01','to':'2026-01-01'},{'page':0},{'mode':'fake'},{'page_size':999}):
            self.assertEqual(client.get('/api/admin_sales_report',query).status_code,400)
        customer=self.login('customer')
        for endpoint in ('admin_sales_report','admin_quick_dashboard','admin_tickets'):
            self.assertEqual(customer.get('/api/'+endpoint).status_code,403)
            self.assertEqual(APIClient().get('/api/'+endpoint).status_code,401)
    def test_customer_ticket_visible_to_admin_and_update_returns_to_owner(self):
        customer=self.login('customer')
        result=self.post(customer,'create_ticket',{'subject':'Delivery timing','message':'Please help confirm the delivery time.','status':'Resolved','customer':self.other.pk})
        self.assertEqual(result.status_code,201)
        ticket=result.json()['data']
        self.assertEqual(ticket['customer']['mobile'],self.customer.pk)
        self.assertEqual(ticket['status'],'Open')
        other=self.login('customer',self.other)
        self.assertEqual(other.get('/api/customer_tickets').json()['data'],[])
        admin=self.login()
        rows=admin.get('/api/admin_tickets',{'q':'customer@example.test','status':'Open'}).json()
        self.assertEqual(rows['total'],1)
        payload={'id':ticket['id'],'version':1,'status':'Resolved','priority':'High','response':'Your delivery time is being confirmed.'}
        self.assertEqual(self.post(customer,'admin_ticket_update',payload).status_code,403)
        self.assertEqual(self.post(admin,'admin_ticket_update',payload).status_code,200)
        self.assertEqual(self.post(admin,'admin_ticket_update',payload).status_code,409)
        self.assertEqual(customer.get('/api/customer_tickets').json()['data'][0]['status'],'Resolved')
        self.assertEqual(admin.get('/api/admin_tickets',{'priority':'Urgent'}).json()['total'],0)
    def test_ticket_validation_and_csrf(self):
        customer=self.login('customer')
        self.assertEqual(self.post(customer,'create_ticket',{'subject':'x','message':'short'}).status_code,400)
        self.assertEqual(customer.post('/api/create_ticket',{'subject':'Hello','message':'A real question here.'},format='json').status_code,403)
    def test_dashboard_counts_and_date_scope(self):
        admin=self.login()
        result=admin.get('/api/admin_quick_dashboard').json()['data']
        self.assertEqual((result['orders'],result['completed'],result['collected']),(2,1,500))
        self.assertEqual(admin.get('/api/admin_quick_dashboard',{'from':'2099-01-01'}).json()['data']['orders'],0)
    def test_rider_ticket_lifecycle(self):
        rider=self.login('rider')
        result=self.post(rider,'rider_create_ticket',{'subject':'Route Blockage','message':'Main road is blocked for VIP movement.'})
        self.assertEqual(result.status_code,201)
        ticket=result.json()['data']
        self.assertEqual(ticket['rider']['phone'],self.rider.phone)
        self.assertEqual(ticket['source'],'Rider')
        self.assertEqual(len(rider.get('/api/rider_tickets').json()['data']),1)
        admin=self.login('admin')
        admin_view=admin.get('/api/admin_tickets',{'source':'Rider'}).json()
        self.assertEqual(admin_view['total'],1)
        update_res=self.post(admin,'admin_ticket_update',{'id':ticket['id'],'version':1,'status':'In Progress','priority':'High','response':'Take alternate bypass lane.'})
        self.assertEqual(update_res.status_code,200)
        rider_tickets=rider.get('/api/rider_tickets').json()['data']
        self.assertEqual(rider_tickets[0]['status'],'In Progress')
        self.assertEqual(rider_tickets[0]['response'],'Take alternate bypass lane.')

    def test_admin_catalog_export_xlsx_with_images_and_csv(self):
        import tempfile
        import zipfile
        from io import BytesIO
        from pathlib import Path
        from PIL import Image
        from django.core.files.base import ContentFile
        from django.core.files.storage import default_storage
        from django.test import override_settings
        from .models import MainCategory, MySubCategory, Brands, Product, ProductDetails

        # Unauthenticated / customer / rider requests must be blocked
        self.assertIn(self.client.get('/api/admin_catalog_export?export_type=xlsx').status_code, (401, 403))
        self.assertIn(self.login('customer').get('/api/admin_catalog_export?export_type=csv').status_code, (401, 403))

        with tempfile.TemporaryDirectory() as media_dir, override_settings(MEDIA_ROOT=media_dir):
            img_buf = BytesIO()
            Image.new('RGB', (120, 160), 'purple').save(img_buf, format='WEBP')
            img_path = default_storage.save('static/export_kurti.webp', ContentFile(img_buf.getvalue()))

            cat = MainCategory.objects.create(maincategoryname='Women')
            sub = MySubCategory.objects.create(maincategoryid=cat, subcategoryname='Kurtis')
            brand = Brands.objects.create(brandname='DoorDrape')
            prod = Product.objects.create(
                maincategoryid=cat,
                subcategoryid=sub,
                brandid=brand,
                productname='Embroidered Anarkali',
                description='Cotton festive wear',
                icon=img_path,
            )
            ProductDetails.objects.create(
                maincategoryid=cat,
                subcategoryid=sub,
                brandid=brand,
                productid=prod,
                productsubname='Anarkali - Wine M',
                description='Cotton festive wear',
                qty=8,
                price=1499,
                offerprice=999,
                color='Wine',
                size='M',
                sku='DD-WINE-M',
                offertype='Festive',
                icon=img_path,
            )

            admin = self.login('admin')
            xlsx_res = admin.get('/api/admin_catalog_export?export_type=xlsx&origin=https://doordrape.com')
            self.assertEqual(xlsx_res.status_code, 200)
            self.assertIn('spreadsheetml.sheet', xlsx_res['Content-Type'])
            self.assertIn('.xlsx', xlsx_res['Content-Disposition'])
            with zipfile.ZipFile(BytesIO(xlsx_res.content), 'r') as zf:
                names = zf.namelist()
                self.assertTrue(any(n.startswith('xl/media/image') for n in names), names)
                self.assertIn('xl/worksheets/sheet1.xml', names)
                self.assertIn('xl/worksheets/sheet2.xml', names)

            csv_res = admin.get('/api/admin_catalog_export?export_type=csv&origin=https://doordrape.com')
            self.assertEqual(csv_res.status_code, 200)
            self.assertIn('text/csv', csv_res['Content-Type'])
            csv_text = csv_res.content.decode('utf-8-sig')
            self.assertIn('Embroidered Anarkali', csv_text)
            self.assertIn('Anarkali - Wine M', csv_text)
            self.assertIn(f'https://doordrape.com/media/{img_path}', csv_text)
            self.assertTrue(Path(media_dir, img_path).exists())

    def test_django_admin_registers_users_and_addresses(self):
        from django.contrib import admin as dj_admin
        from .models import UserAddress, WhatsAppOtp
        for model in (SignUp, UserAddress, AdminLogin, WhatsAppOtp):
            self.assertIn(model, dj_admin.site._registry)

    def test_admin_users_list_and_save_customer_records(self):
        from .models import UserAddress
        anon = APIClient(enforce_csrf_checks=True)
        self.assertEqual(anon.get('/api/admin_users_list').status_code, 401)
        customer_client = self.login('customer')
        self.assertEqual(customer_client.get('/api/admin_users_list').status_code, 403)
        self.assertEqual(self.post(customer_client, 'admin_user_save', {'mobileno': '9000000099', 'fname': 'Hacker', 'password': 'StrongPassword!99'}).status_code, 403)

        admin = self.login('admin')
        create_res = self.post(admin, 'admin_user_save', {
            'mobileno': '9111222444',
            'fname': 'Aarav',
            'lname': '',
            'emailid': 'aarav@example.test',
            'password': 'StrongPassword!99',
            'is_edit': False,
            'address': '14 Civil Lines',
            'city': 'Jhansi',
            'postcode': '284001',
            'address_type': 'Residential',
        })
        self.assertEqual(create_res.status_code, 200, create_res.content)
        self.assertTrue(create_res.json()['created'])
        saved = SignUp.objects.get(pk='9111222444')
        self.assertEqual(saved.fname, 'Aarav')
        self.assertEqual(UserAddress.objects.filter(mobileno=saved, postcode='284001').count(), 1)

        list_res = admin.get('/api/admin_users_list', {'q': 'Aarav'})
        self.assertEqual(list_res.status_code, 200)
        payload = list_res.json()
        self.assertEqual(payload['total'], 1)
        row = payload['data'][0]
        self.assertEqual(row['mobileno'], '9111222444')
        self.assertEqual(row['addresses_count'], 1)
        self.assertNotIn('password', row)

        edit_res = self.post(admin, 'admin_user_save', {
            'mobileno': '9111222444',
            'fname': 'Aarav Updated',
            'lname': 'Verma',
            'emailid': '',
            'is_edit': True,
        })
        self.assertEqual(edit_res.status_code, 200, edit_res.content)
        saved.refresh_from_db()
        self.assertEqual(saved.fname, 'Aarav Updated')
        self.assertIsNone(saved.emailid)
