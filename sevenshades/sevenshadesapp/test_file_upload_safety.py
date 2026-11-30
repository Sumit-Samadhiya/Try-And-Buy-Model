"""Unit tests for upload security, file validation, storage isolation, and execution prevention."""
import tempfile
import os
from io import BytesIO
from pathlib import Path
from PIL import Image
from django.test import TestCase, override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient, APIRequestFactory

from sevenshadesapp.models import AdminLogin
from sevenshadesapp.upload_security import (
    validate_uploaded_image,
    sanitize_filename,
    secure_media_serve,
    MAX_FILE_SIZE,
)


class FileUploadSafetyTests(TestCase):
    def setUp(self):
        self.media_temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.media_temp.cleanup)
        self.settings_override = override_settings(MEDIA_ROOT=self.media_temp.name)
        self.settings_override.enable()
        self.addCleanup(self.settings_override.disable)

        self.client = APIClient(enforce_csrf_checks=True)
        self.admin = AdminLogin.objects.create(
            emailid='upload_admin@example.test',
            mobileno='9000000088',
            password='AdminPassword123!'
        )
        self.client.post('/api/check_admin_login', {'emailid': self.admin.emailid, 'password': 'AdminPassword123!'})

    def make_image_file(self, filename='valid.png', fmt='PNG', size=(10, 10), color='red', extra_bytes=b'', content_type='image/png'):
        buf = BytesIO()
        Image.new('RGB', size, color).save(buf, format=fmt)
        data = buf.getvalue() + extra_bytes
        return SimpleUploadedFile(filename, data, content_type=content_type)

    def test_valid_png_and_jpeg_and_webp_accepted(self):
        png = self.make_image_file('valid.png', 'PNG', content_type='image/png')
        self.assertEqual(validate_uploaded_image(png), [])

        jpg = self.make_image_file('valid.jpg', 'JPEG', content_type='image/jpeg')
        self.assertEqual(validate_uploaded_image(jpg), [])

        webp = self.make_image_file('valid.webp', 'WEBP', content_type='image/webp')
        self.assertEqual(validate_uploaded_image(webp), [])

    def test_empty_file_rejected(self):
        empty = SimpleUploadedFile('empty.png', b'', content_type='image/png')
        errors = validate_uploaded_image(empty)
        self.assertTrue(any('empty' in e.lower() for e in errors))

    def test_oversized_file_rejected(self):
        huge_bytes = b'a' * (MAX_FILE_SIZE + 1024)
        oversized = SimpleUploadedFile('huge.png', huge_bytes, content_type='image/png')
        errors = validate_uploaded_image(oversized)
        self.assertTrue(any('5 mb' in e.lower() or 'exceeds' in e.lower() for e in errors))

    def test_non_image_disguised_as_image_rejected(self):
        fake = SimpleUploadedFile('malicious.png', b'not an image binary content', content_type='image/png')
        errors = validate_uploaded_image(fake)
        self.assertTrue(len(errors) > 0)
        self.assertTrue(any('magic bytes' in e.lower() or 'valid' in e.lower() for e in errors))

    def test_dangerous_extensions_rejected(self):
        for dang in ('shell.php', 'exploit.py', 'test.sh', 'virus.exe', 'page.html', 'script.js', 'image.svg'):
            f = SimpleUploadedFile(dang, b'\x89PNG\r\n\x1a\nfake', content_type='image/png')
            errors = validate_uploaded_image(f)
            self.assertTrue(len(errors) > 0, f"Expected {dang} to be rejected")
            self.assertTrue(any('not allowed' in e.lower() or 'only jpg' in e.lower() or 'suspicious' in e.lower() for e in errors))

    def test_double_extension_rejected(self):
        f = SimpleUploadedFile('shell.php.png', b'\x89PNG\r\n\x1a\nfake', content_type='image/png')
        errors = validate_uploaded_image(f)
        self.assertTrue(any('suspicious' in e.lower() or 'double extension' in e.lower() for e in errors))

    def test_path_traversal_in_filename_rejected(self):
        for bad_name in ('.._.._etc_passwd.jpg', 'subdir/test.png', 'folder\\test.png'):
            f = SimpleUploadedFile(bad_name, b'test', content_type='image/jpeg')
            errors = validate_uploaded_image(f)
            self.assertTrue(len(errors) > 0)

    def test_polyglot_script_tag_rejected(self):
        php_tag = b'<' + b'?php ' + b'echo "hello"; ' + b'?' + b'>'
        polyglot = self.make_image_file('polyglot.jpg', 'JPEG', extra_bytes=php_tag, content_type='image/jpeg')
        errors = validate_uploaded_image(polyglot)
        self.assertTrue(any('disallowed script' in e.lower() for e in errors))

    def test_polyglot_html_script_tag_rejected(self):
        script_tag = b'<' + b'script>console.log(1);</' + b'script>'
        polyglot = self.make_image_file('xss.png', 'PNG', extra_bytes=script_tag, content_type='image/png')
        errors = validate_uploaded_image(polyglot)
        self.assertTrue(any('disallowed script' in e.lower() for e in errors))

    def test_mismatched_magic_bytes_and_extension_rejected(self):
        buf = BytesIO()
        Image.new('RGB', (10, 10), 'green').save(buf, format='PNG')
        mismatched = SimpleUploadedFile('trick.jpg', buf.getvalue(), content_type='image/jpeg')
        errors = validate_uploaded_image(mismatched)
        self.assertTrue(len(errors) > 0)
        self.assertTrue(any('mismatched' in e.lower() or 'png' in e.lower() for e in errors))

    def test_sanitize_filename_strips_path_and_dangerous_chars(self):
        self.assertEqual(sanitize_filename('../../evil.png'), 'evil.png')
        self.assertEqual(sanitize_filename('..\\windows\\cmd.exe.jpg'), 'cmd_exe.jpg')
        self.assertEqual(sanitize_filename('shirt,blue(1).png'), 'shirt_blue_1_.png')
        self.assertEqual(sanitize_filename('file with spaces.png'), 'file_with_spaces.png')
        self.assertEqual(sanitize_filename('.png'), 'upload.png')

    def test_secure_media_serve_prevents_code_execution_and_enforces_headers(self):
        media_dir = Path(self.media_temp.name)
        img_path = media_dir / 'test_banner.jpg'
        buf = BytesIO()
        Image.new('RGB', (20, 20), 'yellow').save(buf, format='JPEG')
        img_path.write_bytes(buf.getvalue())

        factory = APIRequestFactory()
        req = factory.get('/media/test_banner.jpg')
        response = secure_media_serve(req, 'test_banner.jpg')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Content-Type'], 'image/jpeg')
        self.assertEqual(response['X-Content-Type-Options'], 'nosniff')
        self.assertIn("sandbox", response['Content-Security-Policy'])
        self.assertIn("default-src 'none'", response['Content-Security-Policy'])
        self.assertEqual(response['X-Frame-Options'], 'DENY')
        response.close()

    def test_secure_media_serve_blocks_path_traversal_and_non_images(self):
        factory = APIRequestFactory()

        # Path traversal
        req = factory.get('/media/../secret.txt')
        response = secure_media_serve(req, '../secret.txt')
        self.assertEqual(response.status_code, 403)

        # Non-image file attempt
        secret_file = Path(self.media_temp.name) / 'config.ini'
        secret_file.write_text('token=123')
        req2 = factory.get('/media/config.ini')
        response2 = secure_media_serve(req2, 'config.ini')
        self.assertEqual(response2.status_code, 403)

    def _insert_png_chunk(self, png_bytes: bytes, chunk_type: bytes, data: bytes) -> bytes:
        import zlib
        chunk = len(data).to_bytes(4, 'big') + chunk_type + data + zlib.crc32(chunk_type + data).to_bytes(4, 'big')
        # Insert right after IHDR (8-byte sig + 25-byte IHDR)
        return png_bytes[:33] + chunk + png_bytes[33:]

    def test_png_wbid_svg_badge_accepted_while_active_script_in_wbid_rejected(self):
        base = BytesIO()
        Image.new('RGB', (16, 16), 'white').save(base, format='PNG')
        raw = base.getvalue()

        benign_wbid = b'image/svg+xml\x00\x00\x00\t<svg width="716" height="90"></svg>'
        safe_png = SimpleUploadedFile('gemini.png', self._insert_png_chunk(raw, b'caBX', benign_wbid), content_type='image/png')
        self.assertEqual(validate_uploaded_image(safe_png), [])

        evil_wbid = b'image/svg+xml\x00<svg onload="alert(1)"><script>alert(1)</script></svg>'
        bad_png = SimpleUploadedFile('evil.png', self._insert_png_chunk(raw, b'caBX', evil_wbid), content_type='image/png')
        errors = validate_uploaded_image(bad_png)
        self.assertTrue(any('disallowed script' in e.lower() for e in errors))

    def test_png_text_chunk_polyglot_and_php_short_echo_rejected(self):
        base = BytesIO()
        Image.new('RGB', (16, 16), 'white').save(base, format='PNG')
        raw = base.getvalue()

        bad_text = self._insert_png_chunk(raw, b'tEXt', b'Comment\x00<script>alert(1)</script>')
        errors = validate_uploaded_image(SimpleUploadedFile('meta.png', bad_text, content_type='image/png'))
        self.assertTrue(any('disallowed script' in e.lower() for e in errors))

        short_echo = self.make_image_file('echo.jpg', 'JPEG', extra_bytes=b'<?= $x ?>', content_type='image/jpeg')
        errors2 = validate_uploaded_image(short_echo)
        self.assertTrue(any('disallowed script' in e.lower() for e in errors2))

    def test_compressed_idat_bytes_containing_three_byte_sequence_accepted(self):
        import zlib
        # Craft an IDAT-like sequence inside a real PNG? Even simpler: verify _scan_png_non_pixel_regions skips IDAT.
        from sevenshadesapp.upload_security import _scan_png_non_pixel_regions
        base = BytesIO()
        Image.new('RGB', (16, 16), 'blue').save(base, format='PNG')
        fake_idat_data = b'\x8f\x8f\x8f<?=\xf2\xfc'
        png_with_idat = self._insert_png_chunk(base.getvalue(), b'IDAT', fake_idat_data)
        strict_bytes, wbid_bytes = _scan_png_non_pixel_regions(png_with_idat)
        self.assertNotIn(b'<?=', strict_bytes)
        self.assertEqual(wbid_bytes, b'')

    def test_persistent_database_media_storage_restores_missing_disk_files(self):
        from django.core.files.storage import default_storage
        from sevenshadesapp.models import StoredMediaFile

        img = self.make_image_file('persisted.png', 'PNG', size=(32, 32), color='green')
        saved_path = default_storage.save('static/persisted_test.png', img)
        self.assertTrue(StoredMediaFile.objects.filter(path=saved_path).exists())

        disk_file = Path(self.media_temp.name) / saved_path
        self.assertTrue(disk_file.is_file())
        # Simulate an ephemeral container restart deleting local MEDIA_ROOT files
        disk_file.unlink()
        self.assertFalse(disk_file.is_file())
        self.assertTrue(default_storage.exists(saved_path))

        factory = APIRequestFactory()
        request = factory.get(f'/media/{saved_path}')
        response = secure_media_serve(request, saved_path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Cross-Origin-Resource-Policy'], 'cross-origin')
        if hasattr(response, 'close'):
            response.close()
        self.assertTrue(disk_file.is_file())

        default_storage.delete(saved_path)
        self.assertFalse(StoredMediaFile.objects.filter(path=saved_path).exists())

    def test_prepare_stored_image_converts_to_crisp_hashed_webp_with_alpha(self):
        from sevenshadesapp.upload_security import prepare_stored_image
        red_png = self.make_image_file('category.png', 'PNG', size=(2400, 1200), color='red')
        out1 = prepare_stored_image(red_png, max_dimension=1600, quality=88)
        self.assertTrue(out1.name.endswith('.webp'))
        self.assertRegex(out1.name, r'^category_[0-9a-f]{8}\.webp$')
        img1 = Image.open(BytesIO(out1.read()))
        self.assertEqual(img1.format, 'WEBP')
        self.assertEqual(img1.size, (1600, 800))

        blue_png = self.make_image_file('category.png', 'PNG', size=(2400, 1200), color='blue')
        out2 = prepare_stored_image(blue_png, max_dimension=1600, quality=88)
        self.assertNotEqual(out1.name, out2.name)
