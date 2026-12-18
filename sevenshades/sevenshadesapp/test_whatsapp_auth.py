from datetime import timedelta
from unittest.mock import patch
from django.contrib.auth.hashers import make_password
from django.test import TestCase, Client
from django.utils import timezone
from .models import WhatsAppOtp, SignUp


class WhatsAppAuthTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.phone = "9876543210"
        self.registered_user = SignUp.objects.create(
            mobileno=self.phone,
            fname="Registered",
            lname="Customer",
            emailid="registered@example.test",
            password=make_password("Secret123456")
        )

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_send_whatsapp_otp_success_and_rate_limit_60s(self, mock_baileys):
        mock_baileys.return_value = (200, {'success': True, 'messageId': 'MSG123'})

        # 1. First send request for existing registered user on login
        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': self.phone, 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get('success'))
        self.assertEqual(res.json().get('cooldown'), 60)

        # Check DB
        otp_rec = WhatsAppOtp.objects.filter(phone=self.phone, is_consumed=False).first()
        self.assertIsNotNone(otp_rec)

        # 2. Immediate second request (within 60s) -> should be rate limited
        res2 = self.client.post('/api/auth/send-whatsapp-otp', {'phone': self.phone, 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res2.status_code, 429)
        self.assertIn('60 seconds', res2.json().get('message', ''))

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_send_whatsapp_otp_unregistered_rejected_on_login(self, mock_baileys):
        unregistered = "9111222333"
        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': unregistered, 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 404)
        self.assertFalse(res.json().get('status'))
        self.assertIn('sign up first', res.json().get('message', '').lower())
        # Ensure no socket call was made
        mock_baileys.assert_not_called()

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_send_whatsapp_otp_unregistered_rejected_on_reset(self, mock_baileys):
        unregistered = "9111222333"
        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': unregistered, 'purpose': 'reset'}, content_type='application/json')
        self.assertEqual(res.status_code, 404)
        self.assertFalse(res.json().get('status'))
        self.assertIn('sign up first', res.json().get('message', '').lower())
        mock_baileys.assert_not_called()

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_send_whatsapp_otp_registered_rejected_on_signup(self, mock_baileys):
        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': self.phone, 'purpose': 'signup'}, content_type='application/json')
        self.assertEqual(res.status_code, 409)
        self.assertFalse(res.json().get('status'))
        self.assertIn('already exists', res.json().get('message', '').lower())
        mock_baileys.assert_not_called()

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_rate_limit_max_3_attempts_in_15_minutes(self, mock_baileys):
        mock_baileys.return_value = (200, {'success': True, 'messageId': 'MSG123'})
        now = timezone.now()

        # Simulate 3 previous attempts in last 10 minutes (older than 60s each)
        for i in range(3):
            rec = WhatsAppOtp.objects.create(
                phone=self.phone,
                otp_hash="fakehash",
                expires_at=now + timedelta(minutes=5),
                is_consumed=True
            )
            WhatsAppOtp.objects.filter(pk=rec.pk).update(created_at=now - timedelta(minutes=5 + i))

        # 4th attempt within 15 minutes should be blocked
        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': self.phone, 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 429)
        self.assertIn('Maximum 3 attempts', res.json().get('message', ''))

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_send_whatsapp_otp_baileys_service_unavailable(self, mock_baileys):
        mock_baileys.return_value = (503, {'success': False, 'message': 'WhatsApp service is temporarily unavailable.'})

        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': self.phone, 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 503)
        self.assertIn('temporarily unavailable', res.json().get('message', ''))

        # Verify no active unconsumed OTP was left in DB
        self.assertFalse(WhatsAppOtp.objects.filter(phone=self.phone, is_consumed=False).exists())

    def test_verify_whatsapp_otp_success_existing_login(self):
        now = timezone.now()
        WhatsAppOtp.objects.create(
            phone=self.phone,
            otp_hash=make_password("654321"),
            created_at=now,
            expires_at=now + timedelta(minutes=5),
            is_consumed=False
        )

        res = self.client.post('/api/auth/verify-whatsapp-otp', {'phone': self.phone, 'otp': '654321', 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get('success'))
        self.assertFalse(data.get('created'))  # Existing user was NOT newly created
        self.assertTrue(data.get('token'))

        # Check OTP is marked consumed
        otp_rec = WhatsAppOtp.objects.get(phone=self.phone)
        self.assertTrue(otp_rec.is_consumed)

    def test_verify_whatsapp_otp_unregistered_rejected_on_login(self):
        unregistered = "9111222333"
        now = timezone.now()
        WhatsAppOtp.objects.create(
            phone=unregistered,
            otp_hash=make_password("654321"),
            created_at=now,
            expires_at=now + timedelta(minutes=5),
            is_consumed=False
        )

        res = self.client.post('/api/auth/verify-whatsapp-otp', {'phone': unregistered, 'otp': '654321', 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 404)
        self.assertFalse(res.json().get('status'))
        self.assertIn('sign up first', res.json().get('message', '').lower())

    def test_verify_whatsapp_otp_success_signup_new_user(self):
        new_phone = "9111999888"
        now = timezone.now()
        WhatsAppOtp.objects.create(
            phone=new_phone,
            otp_hash=make_password("654321"),
            created_at=now,
            expires_at=now + timedelta(minutes=5),
            is_consumed=False
        )

        payload = {
            'phone': new_phone,
            'otp': '654321',
            'purpose': 'signup',
            'fname': 'Newbie',
            'lname': 'Test',
            'emailid': 'newbie@example.test',
            'password': 'StrongPassword123!',
            'confirm_password': 'StrongPassword123!'
        }
        res = self.client.post('/api/auth/verify-whatsapp-otp', payload, content_type='application/json')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data.get('success'))
        self.assertTrue(data.get('created'))
        self.assertTrue(data.get('token'))

        # Check user created in DB
        account = SignUp.objects.filter(mobileno=new_phone).first()
        self.assertIsNotNone(account)
        self.assertEqual(account.fname, 'Newbie')

    def test_verify_whatsapp_otp_incorrect_code(self):
        now = timezone.now()
        WhatsAppOtp.objects.create(
            phone=self.phone,
            otp_hash=make_password("112233"),
            created_at=now,
            expires_at=now + timedelta(minutes=5),
            is_consumed=False
        )

        res = self.client.post('/api/auth/verify-whatsapp-otp', {'phone': self.phone, 'otp': '999999'}, content_type='application/json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('Incorrect', res.json().get('message', ''))

        # Attempts incremented
        otp_rec = WhatsAppOtp.objects.get(phone=self.phone)
        self.assertEqual(otp_rec.attempts, 1)

    def test_verify_whatsapp_otp_expired(self):
        now = timezone.now()
        WhatsAppOtp.objects.create(
            phone=self.phone,
            otp_hash=make_password("123456"),
            created_at=now - timedelta(minutes=10),
            expires_at=now - timedelta(minutes=5),  # expired
            is_consumed=False
        )

        res = self.client.post('/api/auth/verify-whatsapp-otp', {'phone': self.phone, 'otp': '123456'}, content_type='application/json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('expired', res.json().get('message', '').lower())

    def test_whatsapp_status_requires_admin(self):
        res = self.client.get('/api/auth/whatsapp-status')
        self.assertEqual(res.status_code, 401)

    @patch('sevenshadesapp.whatsapp_auth_views.urllib.request.urlopen')
    def test_call_baileys_service_attaches_api_key_header(self, mock_urlopen):
        from django.test import override_settings
        from .whatsapp_auth_views import _call_baileys_service

        class _FakeResp:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def read(self): return b'{"success": true}'

        mock_urlopen.return_value = _FakeResp()
        with override_settings(WHATSAPP_SERVICE_API_KEY='secret-wa-key-123'):
            code, body = _call_baileys_service('send-otp', {'phone': '9876543210', 'otp': '123456'})
        self.assertEqual(code, 200)
        self.assertTrue(body.get('success'))
        sent_req = mock_urlopen.call_args[0][0]
        self.assertEqual(sent_req.get_header('X-api-key'), 'secret-wa-key-123')

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_send_whatsapp_otp_masks_baileys_bad_request(self, mock_baileys):
        mock_baileys.return_value = (500, {'success': False, 'message': 'Failed to send WhatsApp OTP: bad-request'})
        res = self.client.post('/api/auth/send-whatsapp-otp', {'phone': self.phone, 'purpose': 'login'}, content_type='application/json')
        self.assertEqual(res.status_code, 400)
        msg = res.json().get('message', '')
        self.assertNotIn('bad-request', msg)
        self.assertIn('WhatsApp', msg)
        self.assertFalse(WhatsAppOtp.objects.filter(phone=self.phone, is_consumed=False).exists())

    def test_signup_allows_missing_lname_and_preserves_otp_on_password_error(self):
        new_phone = "9111999777"
        now = timezone.now()
        WhatsAppOtp.objects.create(
            phone=new_phone,
            otp_hash=make_password("654321"),
            created_at=now,
            expires_at=now + timedelta(minutes=5),
            is_consumed=False
        )
        # Weak password fails without consuming valid OTP
        bad_payload = {
            'phone': new_phone,
            'otp': '654321',
            'purpose': 'signup',
            'fname': 'SingleName',
            'password': 'password',
            'confirm_password': 'password',
        }
        bad_res = self.client.post('/api/auth/verify-whatsapp-otp', bad_payload, content_type='application/json')
        self.assertEqual(bad_res.status_code, 400)
        self.assertFalse(WhatsAppOtp.objects.get(phone=new_phone).is_consumed)

        # Retry with strong password and omitted lname succeeds
        good_payload = {**bad_payload, 'password': 'Strong-Password!991', 'confirm_password': 'Strong-Password!991'}
        good_res = self.client.post('/api/auth/verify-whatsapp-otp', good_payload, content_type='application/json')
        self.assertEqual(good_res.status_code, 200)
        self.assertTrue(good_res.json().get('created'))
        self.assertTrue(WhatsAppOtp.objects.get(phone=new_phone).is_consumed)
        account = SignUp.objects.get(mobileno=new_phone)
        self.assertEqual(account.fname, 'SingleName')
        self.assertEqual(account.lname, '')

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_whatsapp_warm_is_public(self, mock_baileys):
        mock_baileys.return_value = (200, {'status': 'connected', 'connected': True})
        res = self.client.get('/api/auth/whatsapp-warm')
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get('connected'))

    def test_whatsapp_admin_controls_require_admin_auth(self):
        self.assertEqual(self.client.post('/api/auth/whatsapp-wake', {}, content_type='application/json').status_code, 401)
        self.assertEqual(self.client.post('/api/auth/whatsapp-reconnect', {'reset_session': False}, content_type='application/json').status_code, 401)

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_whatsapp_admin_wake_and_reconnect_flow(self, mock_baileys):
        from .models import AdminLogin

        AdminLogin.objects.create(
            emailid='wa-admin@example.test',
            adminname='WA Admin',
            password=make_password('AdminPass!999')
        )
        login_res = self.client.post(
            '/api/check_admin_login',
            {'emailid': 'wa-admin@example.test', 'password': 'AdminPass!999'},
            content_type='application/json'
        )
        self.assertEqual(login_res.status_code, 200)

        WhatsAppOtp.objects.create(
            phone='9084442791',
            otp_hash=make_password('123456'),
            expires_at=timezone.now() + timedelta(minutes=5),
            is_consumed=False,
        )

        mock_baileys.side_effect = [
            (200, {'status': 'connected', 'connected': True}),
            (200, {
                'isConnected': True,
                'userJid': '918601364762:1@s.whatsapp.net',
                'hasQr': False,
                'qrDataUrl': None,
                'authStoreType': 'postgres',
                'waVersion': [2, 3000, 1058448691],
                'nodeVersion': 'v26.15.0',
                'memoryMb': 110,
                'diagnostics': {'lastSendTrace': {'step': 'sent'}},
            }),
            (200, {
                'isConnected': False,
                'hasQr': True,
                'currentQr': 'mock-qr-string',
                'qrDataUrl': 'data:image/png;base64,iVBOR',
                'message': 'WhatsApp session cleared.',
            }),
        ]

        wake_res = self.client.post('/api/auth/whatsapp-wake', {}, content_type='application/json')
        self.assertEqual(wake_res.status_code, 200)
        wake_data = wake_res.json()
        self.assertTrue(wake_data.get('service_online'))
        self.assertTrue(wake_data.get('is_connected'))
        self.assertEqual(wake_data.get('auth_store_type'), 'postgres')
        recent = wake_data.get('otp_stats', {}).get('recent_otps', [])
        self.assertTrue(any(item['phone_masked'] == '******2791' for item in recent))

        reconn_res = self.client.post('/api/auth/whatsapp-reconnect', {'reset_session': True}, content_type='application/json')
        self.assertEqual(reconn_res.status_code, 200)
        reconn_data = reconn_res.json()
        self.assertTrue(reconn_data.get('has_qr'))
        self.assertEqual(reconn_data.get('qr_data_url'), 'data:image/png;base64,iVBOR')

    @patch('sevenshadesapp.whatsapp_auth_views._call_baileys_service')
    def test_whatsapp_send_media_admin_only(self, mock_baileys):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from .models import AdminLogin

        mp4_bytes = b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 32
        vid = SimpleUploadedFile('reel.mp4', mp4_bytes, content_type='video/mp4')
        anon_res = self.client.post('/api/auth/whatsapp-send-media', {'phone': '8840476647', 'video': vid})
        self.assertEqual(anon_res.status_code, 401)

        AdminLogin.objects.create(
            emailid='media-admin@example.test',
            adminname='Media Admin',
            password=make_password('AdminPass!999')
        )
        self.assertEqual(
            self.client.post(
                '/api/check_admin_login',
                {'emailid': 'media-admin@example.test', 'password': 'AdminPass!999'},
                content_type='application/json',
            ).status_code,
            200,
        )
        mock_baileys.return_value = (200, {'success': True, 'message': 'Dispatched', 'data': {'messageId': 'VID1'}})
        vid2 = SimpleUploadedFile('reel.mp4', mp4_bytes, content_type='video/mp4')
        ok_res = self.client.post(
            '/api/auth/whatsapp-send-media',
            {'phone': '8840476647', 'caption': 'DoorDrape Test Reel', 'video': vid2},
        )
        self.assertEqual(ok_res.status_code, 200)
        self.assertTrue(ok_res.json().get('success'))

    def test_check_customer_mobile_registered_vs_new(self):
        res_reg = self.client.post('/api/auth/check-mobile', {'mobileno': f'+91 {self.phone}'}, content_type='application/json')
        self.assertEqual(res_reg.status_code, 200)
        self.assertTrue(res_reg.json().get('exists'))

        res_new = self.client.post('/api/auth/check-mobile', {'mobileno': '9011223344'}, content_type='application/json')
        self.assertEqual(res_new.status_code, 200)
        self.assertFalse(res_new.json().get('exists'))

        res_bad = self.client.post('/api/auth/check-mobile', {'mobileno': '123'}, content_type='application/json')
        self.assertEqual(res_bad.status_code, 400)
