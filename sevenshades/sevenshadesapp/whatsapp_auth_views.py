import json
import logging
import os
import re
import secrets
import time
import urllib.request
import urllib.error
from datetime import timedelta
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password, check_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.http import JsonResponse
from django.utils import timezone
from rest_framework.decorators import api_view

from .models import WhatsAppOtp, SignUp, DeliveryRider
from .mobile_tokens import issue_token
from .serializer import SignUpSafeSerializer, DeliveryRiderSerializer
from .security import establish_session

logger = logging.getLogger(__name__)

RE_MOBILE = re.compile(r'^[6-9]\d{9}$')
RE_OTP = re.compile(r'^\d{6}$')


def _get_service_url():
    """Retrieve configured WhatsApp Baileys service URL dynamically from settings or environment."""
    configured = getattr(settings, 'WHATSAPP_SERVICE_URL', None) or os.environ.get('WHATSAPP_SERVICE_URL', '')
    url = str(configured).strip().rstrip('/') if configured else 'http://127.0.0.1:5001'
    return url or 'http://127.0.0.1:5001'


def _clean_phone(raw):
    digits = re.sub(r'\D', '', str(raw or '').strip())
    if len(digits) == 11 and digits.startswith('0'):
        digits = digits[1:]
    if len(digits) == 12 and digits.startswith('91'):
        digits = digits[2:]
    return digits


def _get_service_api_key():
    """Retrieve shared API key for the WhatsApp Baileys microservice."""
    configured = getattr(settings, 'WHATSAPP_SERVICE_API_KEY', None) or os.environ.get('WHATSAPP_SERVICE_API_KEY', '')
    return str(configured).strip()


def _call_baileys_service(endpoint, payload=None, method='POST', timeout=18):
    service_url = _get_service_url()
    url = f"{service_url}/{endpoint.lstrip('/')}"
    data_bytes = json.dumps(payload).encode('utf-8') if payload is not None else None
    headers = {
        'User-Agent': 'SevenShades-Backend/1.0',
        'Accept': 'application/json'
    }
    api_key = _get_service_api_key()
    if api_key:
        headers['x-api-key'] = api_key
    if payload is not None:
        headers['Content-Type'] = 'application/json'

    max_attempts = 2 if endpoint == 'send-otp' else 1
    for attempt in range(max_attempts):
        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                content = resp.read().decode('utf-8')
                return resp.status, json.loads(content) if content else {}
        except urllib.error.HTTPError as exc:
            try:
                err_content = json.loads(exc.read().decode('utf-8'))
            except Exception:
                err_content = {'message': 'WhatsApp verification service is temporarily busy. Please try again in a few moments.'}
            if exc.code in (502, 503, 504) and attempt + 1 < max_attempts:
                time.sleep(1.0)
                continue
            return exc.code, err_content
        except Exception as exc:
            logger.warning("Failed to reach WhatsApp Baileys service at %s (attempt %s): %s", url, attempt + 1, exc)
            if attempt + 1 < max_attempts:
                time.sleep(1.0)
                continue
            return 503, {
                'message': 'WhatsApp service unreachable.',
                'target_url': url,
                'detail': str(exc)
            }


@api_view(['POST'])
def send_whatsapp_otp(request):
    """Generate and dispatch a 6-digit WhatsApp OTP with strict rate limiting and 5-min TTL."""
    data = request.data
    raw_phone = data.get('phone') or data.get('mobileno')
    phone = _clean_phone(raw_phone)
    purpose = str(data.get('purpose') or 'login').strip().lower()

    if not phone or not RE_MOBILE.fullmatch(phone):
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Enter a valid 10-digit Indian mobile number.'
        }, status=400)

    # Validate purpose constraints before sending OTP (Do NOT send OTP to unregistered numbers on login or reset)
    if purpose in ('login', 'reset'):
        if not SignUp.objects.filter(mobileno=phone).exists():
            return JsonResponse({
                'status': False,
                'success': False,
                'message': 'No account found with this mobile number. Please sign up first.',
                'errors': {'mobileno': 'No account found with this mobile number. Please sign up first.'}
            }, status=404)
    elif purpose == 'rider_reset':
        if not DeliveryRider.objects.filter(phone=phone).exists():
            return JsonResponse({
                'status': False,
                'success': False,
                'message': 'No registered rider account found with this mobile number.',
                'errors': {'phone': 'No registered rider account found with this mobile number.'}
            }, status=404)
    elif purpose == 'signup':
        if SignUp.objects.filter(mobileno=phone).exists():
            return JsonResponse({
                'status': False,
                'success': False,
                'message': 'An account already exists with this mobile number. Please sign in.',
                'errors': {'mobileno': 'An account already exists with this mobile number. Please sign in.'}
            }, status=409)

    now = timezone.now()

    # Rate Limit 1: Max 3 attempts per 15 minutes
    recent_attempts = WhatsAppOtp.objects.filter(phone=phone, created_at__gte=now - timedelta(minutes=15)).count()
    if recent_attempts >= 3:
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Too many OTP requests. Maximum 3 attempts allowed per 15 minutes.'
        }, status=429)

    # Rate Limit 2: 60-second cooldown per phone number
    if WhatsAppOtp.objects.filter(phone=phone, created_at__gte=now - timedelta(seconds=60)).exists():
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Please wait 60 seconds before requesting another WhatsApp OTP.'
        }, status=429)

    # Invalidate previous unconsumed OTPs for this number
    WhatsAppOtp.objects.filter(phone=phone, is_consumed=False).update(is_consumed=True)

    # Generate 6-digit cryptographically secure numeric OTP
    otp_code = f"{secrets.randbelow(900000) + 100000:06d}"
    otp_hash = make_password(otp_code)
    expires_at = now + timedelta(minutes=5)

    otp_record = WhatsAppOtp.objects.create(
        phone=phone,
        otp_hash=otp_hash,
        expires_at=expires_at
    )

    # Dispatch message via self-hosted Baileys socket service
    status_code, resp = _call_baileys_service('send-otp', {'phone': phone, 'otp': otp_code})

    if status_code != 200 or not resp.get('success'):
        if settings.DEBUG and getattr(settings, 'OTP_TEST_MODE', False):
            return JsonResponse({
                'status': True,
                'success': True,
                'message': 'Development OTP is ready. Use OTP: 123456.',
                'phone': phone,
                'cooldown': 60,
                'expiresIn': 300,
                'test_mode': True
            })
        otp_record.delete()  # Clean up record so rate limit isn't penalized if socket is down
        raw_err = str(resp.get('message') or '').strip()
        if 'bad-request' in raw_err.lower():
            error_msg = 'Unable to send WhatsApp OTP to this number. Please check that this number is active on WhatsApp.'
            resp_status = 400
        elif status_code == 400:
            error_msg = raw_err or 'Unable to send WhatsApp OTP to this number. Please verify the number and try again.'
            resp_status = 400
        elif raw_err.lower() in ('service unavailable', 'bad gateway', 'gateway timeout'):
            error_msg = 'WhatsApp verification service is temporarily busy. Please try again in a few moments.'
            resp_status = 503
        else:
            error_msg = raw_err or 'WhatsApp verification service is temporarily unavailable. Please try again in a few moments.'
            resp_status = 503 if status_code in (502, 503, 504) else 500
        return JsonResponse({
            'status': False,
            'success': False,
            'message': error_msg
        }, status=resp_status)

    return JsonResponse({
        'status': True,
        'success': True,
        'message': 'OTP sent to your WhatsApp successfully.',
        'phone': phone,
        'cooldown': 60,
        'expiresIn': 300,
    })


@api_view(['POST'])
def verify_whatsapp_otp(request):
    """Verify 6-digit WhatsApp OTP for login, registration, or password reset."""
    data = request.data
    raw_phone = data.get('phone') or data.get('mobileno')
    phone = _clean_phone(raw_phone)
    otp = str(data.get('otp') or '').strip()
    purpose = str(data.get('purpose') or 'login').strip().lower()

    if not phone or not RE_MOBILE.fullmatch(phone):
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Enter a valid 10-digit Indian mobile number.'
        }, status=400)

    if not otp or not RE_OTP.fullmatch(otp):
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Enter the 6-digit verification code received on WhatsApp.'
        }, status=400)

    now = timezone.now()
    otp_record = WhatsAppOtp.objects.filter(
        phone=phone,
        is_consumed=False,
        expires_at__gte=now
    ).order_by('-created_at').first()

    if not otp_record:
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Invalid or expired OTP. Please request a new code.'
        }, status=400)

    # Brute-force protection: Max 5 incorrect attempts per OTP challenge
    if otp_record.attempts >= 5:
        otp_record.is_consumed = True
        otp_record.save(update_fields=['is_consumed'])
        return JsonResponse({
            'status': False,
            'success': False,
            'message': 'Too many incorrect attempts. Please request a new OTP.'
        }, status=429)

    if not check_password(otp, otp_record.otp_hash):
        if settings.DEBUG and getattr(settings, 'OTP_TEST_MODE', False) and otp == '123456':
            pass
        else:
            otp_record.attempts += 1
            otp_record.save(update_fields=['attempts'])
            remaining = 5 - otp_record.attempts
            return JsonResponse({
                'status': False,
                'success': False,
                'message': f'Incorrect verification code. {remaining} attempt{"s" if remaining != 1 else ""} remaining.'
            }, status=400)

    # 1. Reset Password Flow
    if purpose == 'reset':
        password = str(data.get('password') or '')
        confirm_password = str(data.get('confirm_password') or '')
        if not password or not confirm_password:
            return JsonResponse({'status': False, 'success': False, 'message': 'New password and confirmation are required.'}, status=400)
        if password != confirm_password:
            return JsonResponse({'status': False, 'success': False, 'message': 'Passwords do not match.', 'errors': {'confirm_password': 'Passwords do not match.'}}, status=400)
        try:
            validate_password(password)
        except ValidationError as exc:
            return JsonResponse({'status': False, 'success': False, 'message': ' '.join(exc.messages), 'errors': {'password': ' '.join(exc.messages)}}, status=400)

        account = SignUp.objects.filter(mobileno=phone).first()
        if not account:
            return JsonResponse({'status': False, 'success': False, 'message': 'No account found with this mobile number.'}, status=404)

        otp_record.is_consumed = True
        otp_record.save(update_fields=['is_consumed'])

        account.password = make_password(password)
        account.save(update_fields=['password'])

        u, _ = get_user_model().objects.get_or_create(username=phone)
        u.password = account.password
        u.save(update_fields=['password'])

        establish_session(request, 'customer', account)
        token = issue_token(account)
        user_data = SignUpSafeSerializer(account).data
        return JsonResponse({
            'status': True,
            'success': True,
            'message': 'Password reset successfully. You are now signed in.',
            'token': token,
            'token_type': 'Bearer',
            'expires_in': 3600,
            'created': False,
            'user': user_data,
            'data': [user_data]
        })

    # 1b. Rider Self-Service Reset Password Flow
    elif purpose == 'rider_reset':
        password = str(data.get('password') or '')
        confirm_password = str(data.get('confirm_password') or '')
        if not password or not confirm_password:
            return JsonResponse({'status': False, 'success': False, 'message': 'New password and confirmation are required.'}, status=400)
        if password != confirm_password:
            return JsonResponse({'status': False, 'success': False, 'message': 'Passwords do not match.'}, status=400)
        if len(password) < 8 or password.isdigit():
            return JsonResponse({'status': False, 'success': False, 'message': 'Use at least 8 characters; avoid a numeric-only password.'}, status=400)
        try:
            validate_password(password)
        except ValidationError as exc:
            return JsonResponse({'status': False, 'success': False, 'message': ' '.join(exc.messages)}, status=400)

        rider = DeliveryRider.objects.filter(phone=phone).first()
        if not rider:
            return JsonResponse({'status': False, 'success': False, 'message': 'No registered rider found with this mobile number.'}, status=404)

        otp_record.is_consumed = True
        otp_record.save(update_fields=['is_consumed'])

        rider.password = make_password(password)
        rider.save()

        return JsonResponse({
            'status': True,
            'success': True,
            'message': 'Rider password reset successfully. Please log in with your new password.',
            'data': DeliveryRiderSerializer(rider).data
        })

    # 2. Signup Flow
    elif purpose == 'signup':
        password = str(data.get('password') or '')
        confirm_password = str(data.get('confirm_password') or '')
        fname = str(data.get('fname') or 'Customer').strip()
        lname = str(data.get('lname') or '').strip()
        raw_email = str(data.get('emailid') or '').strip().lower()
        clean_email = raw_email if raw_email else None

        if clean_email:
            if SignUp.objects.filter(emailid__iexact=clean_email).exists():
                return JsonResponse({
                    'status': False,
                    'success': False,
                    'message': 'An account with this email address already exists. Please sign in or use a different email.',
                    'errors': {'emailid': 'This email address is already registered.'}
                }, status=409)

        if password or confirm_password:
            if password != confirm_password:
                return JsonResponse({'status': False, 'success': False, 'message': 'Passwords do not match.', 'errors': {'confirm_password': 'Passwords do not match.'}}, status=400)
            try:
                validate_password(password)
            except ValidationError as exc:
                return JsonResponse({'status': False, 'success': False, 'message': ' '.join(exc.messages), 'errors': {'password': ' '.join(exc.messages)}}, status=400)

        account = SignUp.objects.filter(mobileno=phone).first()
        if account:
            return JsonResponse({'status': False, 'success': False, 'message': 'An account already exists with this mobile number. Please sign in.'}, status=409)

        otp_record.is_consumed = True
        otp_record.save(update_fields=['is_consumed'])

        account = SignUp.objects.create(
            mobileno=phone,
            fname=fname or 'Customer',
            lname=lname,
            emailid=clean_email,
            password=make_password(password) if password else make_password(None)
        )
        get_user_model().objects.get_or_create(
            username=phone,
            defaults={
                'first_name': account.fname,
                'last_name': account.lname,
                'email': account.emailid or '',
                'password': account.password,
            }
        )
        establish_session(request, 'customer', account)
        token = issue_token(account)
        user_data = SignUpSafeSerializer(account).data
        return JsonResponse({
            'status': True,
            'success': True,
            'message': 'Account created successfully via WhatsApp verification.',
            'token': token,
            'token_type': 'Bearer',
            'expires_in': 3600,
            'created': True,
            'user': user_data,
            'data': [user_data]
        })

    # 3. Default Login Flow (Only allow registered accounts)
    else:
        account = SignUp.objects.filter(mobileno=phone).first()
        if not account:
            return JsonResponse({
                'status': False,
                'success': False,
                'message': 'No account found with this mobile number. Please sign up first.',
                'errors': {'mobileno': 'No account found with this mobile number.'}
            }, status=404)

        otp_record.is_consumed = True
        otp_record.save(update_fields=['is_consumed'])

        get_user_model().objects.get_or_create(
            username=phone,
            defaults={
                'first_name': account.fname,
                'last_name': account.lname,
                'email': account.emailid or '',
                'password': account.password or make_password(None),
            }
        )
        establish_session(request, 'customer', account)
        token = issue_token(account)
        user_data = SignUpSafeSerializer(account).data

        return JsonResponse({
            'status': True,
            'success': True,
            'message': 'Signed in successfully via WhatsApp.',
            'token': token,
            'token_type': 'Bearer',
            'expires_in': 3600,
            'created': False,
            'user': user_data,
            'data': [user_data],
        })


@api_view(['GET'])
def whatsapp_warm(request):
    """Lightweight public ping to wake the WhatsApp Baileys service before OTP submission."""
    status_code, resp = _call_baileys_service('health', method='GET', timeout=12)
    return JsonResponse({
        'status': True,
        'service_online': status_code == 200,
        'connected': bool(resp.get('connected')) if isinstance(resp, dict) else False,
    })


def _mask_phone(phone):
    digits = str(phone or '')
    return ('******' + digits[-4:]) if len(digits) >= 4 else '******'


def _get_otp_telemetry():
    now = timezone.now()
    since_24h = now - timedelta(hours=24)
    total_24h = WhatsAppOtp.objects.filter(created_at__gte=since_24h).count()
    verified_24h = WhatsAppOtp.objects.filter(created_at__gte=since_24h, is_consumed=True).count()
    recent = []
    for row in WhatsAppOtp.objects.order_by('-created_at')[:10]:
        recent.append({
            'id': row.id,
            'phone_masked': _mask_phone(row.phone),
            'created_at': row.created_at.isoformat() if row.created_at else None,
            'expires_at': row.expires_at.isoformat() if row.expires_at else None,
            'is_consumed': bool(row.is_consumed),
            'is_expired': bool(row.expires_at and row.expires_at < now),
            'attempts': int(row.attempts or 0),
        })
    return {
        'total_24h': total_24h,
        'verified_24h': verified_24h,
        'recent_otps': recent,
    }


def _build_admin_status_response(status_code, resp, message=None, wake_ms=None):
    service_url = _get_service_url()
    otp_stats = _get_otp_telemetry()
    if status_code == 200 and isinstance(resp, dict):
        payload = {
            'status': True,
            'service_online': True,
            'is_connected': resp.get('isConnected', False),
            'user_jid': resp.get('userJid'),
            'has_qr': resp.get('hasQr', False),
            'qr_code': resp.get('currentQr'),
            'qr_data_url': resp.get('qrDataUrl'),
            'auth_store_type': resp.get('authStoreType'),
            'reconnect_attempts': resp.get('reconnectAttempts', 0),
            'last_disconnect_code': resp.get('lastDisconnectCode'),
            'last_disconnect_error': resp.get('lastDisconnectError'),
            'wa_version': resp.get('waVersion'),
            'node_version': resp.get('nodeVersion'),
            'memory_mb': resp.get('memoryMb'),
            'instance_id': resp.get('instanceId'),
            'socket_seq': resp.get('socketSeq'),
            'uptime_sec': resp.get('uptimeSec'),
            'diagnostics': resp.get('diagnostics'),
            'otp_stats': otp_stats,
        }
        if message:
            payload['message'] = message
        if wake_ms is not None:
            payload['wake_ms'] = wake_ms
        return JsonResponse(payload)
    return JsonResponse({
        'status': False,
        'service_online': False,
        'is_connected': False,
        'message': 'WhatsApp Baileys service is currently offline or sleeping.',
        'details': resp.get('message') if isinstance(resp, dict) else str(resp),
        'target_configured': bool(service_url),
        'otp_stats': otp_stats,
    }, status=503)


@api_view(['GET'])
def whatsapp_status(request):
    """Inspect WhatsApp Baileys service connection status, QR data, and OTP telemetry (admin-only)."""
    status_code, resp = _call_baileys_service('status', method='GET', timeout=15)
    return _build_admin_status_response(status_code, resp)


@api_view(['POST'])
def whatsapp_wake(request):
    """Wake the WhatsApp Baileys service if asleep and return current status (admin-only)."""
    started = time.monotonic()
    health_code, health_resp = _call_baileys_service('health', method='GET', timeout=35)
    wake_ms = int((time.monotonic() - started) * 1000)
    if health_code != 200:
        return _build_admin_status_response(health_code, health_resp, wake_ms=wake_ms)
    status_code, resp = _call_baileys_service('status', method='GET', timeout=15)
    return _build_admin_status_response(
        status_code,
        resp,
        message='WhatsApp server is awake and ready.' if resp.get('isConnected') else 'WhatsApp server is awake. Scan the QR code below to link.',
        wake_ms=wake_ms,
    )


@api_view(['POST'])
def whatsapp_reconnect(request):
    """Reconnect the Baileys socket or unlink and generate a fresh QR code (admin-only)."""
    reset_session = bool(request.data.get('reset_session'))
    status_code, resp = _call_baileys_service(
        'reconnect',
        {'resetSession': reset_session},
        method='POST',
        timeout=30,
    )
    msg = resp.get('message') if isinstance(resp, dict) else None
    return _build_admin_status_response(status_code, resp, message=msg)


@api_view(['POST'])
def whatsapp_send_media(request):
    """Send a rendered Reel MP4 + caption via WhatsApp Baileys service (admin-only)."""
    import base64

    phone = _clean_phone(request.data.get('phone'))
    if not RE_MOBILE.match(phone):
        return JsonResponse({'status': False, 'message': 'Valid 10-digit WhatsApp mobile is required.'}, status=400)

    uploaded = request.FILES.get('video')
    if not uploaded:
        return JsonResponse({'status': False, 'message': 'Video file ("video") is required.'}, status=400)

    if uploaded.size > 16 * 1024 * 1024:
        return JsonResponse({'status': False, 'message': 'Video file must be 16 MB or smaller for WhatsApp.'}, status=400)

    media_b64 = base64.b64encode(uploaded.read()).decode('ascii')
    caption = str(request.data.get('caption') or '')[:4000]
    file_name = str(request.data.get('file_name') or getattr(uploaded, 'name', '') or 'doordrape-reel.mp4')[:120]

    status_code, resp = _call_baileys_service(
        'send-media',
        {
            'phone': phone,
            'caption': caption,
            'mediaBase64': media_b64,
            'fileName': file_name,
            'mimetype': getattr(uploaded, 'content_type', '') or 'video/mp4',
        },
        method='POST',
        timeout=55,
    )
    if status_code == 200 and isinstance(resp, dict) and resp.get('success'):
        return JsonResponse({
            'status': True,
            'success': True,
            'message': resp.get('message') or 'WhatsApp media dispatched successfully.',
            'phone': phone,
            'data': resp.get('data'),
        })
    return JsonResponse({
        'status': False,
        'success': False,
        'message': (resp.get('message') if isinstance(resp, dict) else None) or 'Unable to send WhatsApp media right now.',
    }, status=status_code if status_code in (400, 503) else 502)
