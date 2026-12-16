import ast
import json
import logging
from collections import Counter
from datetime import datetime, time, timedelta
from urllib.parse import parse_qs, urlparse

from django.db import models
from django.db.models import Count, Q
from django.http.response import JsonResponse
from django.utils import timezone
from rest_framework.decorators import api_view

from sevenshadesapp.models import AnalyticsEvent, FinalOrder, TryOrder

logger = logging.getLogger(__name__)

ADMIN_RIDER_PREFIXES = ('/admindashboard', '/adminlogin', '/delivery')

EVENT_LABELS = {
    'page_view': 'Visited Page',
    'view_item': 'Viewed Product',
    'add_to_cart': 'Added to Try Bag',
    'remove_from_cart': 'Removed from Bag',
    'checkout_step': 'Started Checkout',
    'order_placed': 'Placed Order',
    'search': 'Searched Catalog',
    'login_success': 'Signed In',
    'signup_success': 'New Sign Up',
    'button_click': 'Clicked Button',
}


def _get_client_ip(request):
    x_forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR')
    if x_forwarded_for:
        return x_forwarded_for.split(',')[0].strip()
    return request.META.get('REMOTE_ADDR')


def _format_page_label(raw_path):
    path = str(raw_path or '').strip()
    if not path or path == '/':
        return 'Home Page'
    parsed = urlparse(path)
    base = (parsed.path or '/').rstrip('/').lower() or '/'
    qs = parse_qs(parsed.query)

    if base in ('/', '/home'):
        return 'Home Page'
    if base.startswith('/productpage'):
        title = (qs.get('title') or qs.get('category') or [''])[0].strip()
        return f'{title} Collection' if title else 'Catalog Browse'
    if base.startswith('/productdetailspage'):
        return 'Product Details'
    if base.startswith('/mybagdisplay') or base.startswith('/maincartdisplay'):
        return 'Try Bag'
    if base.startswith('/displaycheckout'):
        return 'Checkout'
    if base.startswith('/profile'):
        return 'My Profile & Orders'
    if base.startswith('/signindisplay'):
        return 'Customer Sign In'
    if base.startswith('/signupdisplay'):
        return 'Customer Sign Up'
    if base.startswith('/admindashboard'):
        section = base.replace('/admindashboard', '').strip('/') or 'dashboard'
        return f'Admin: {section.title()}'
    if base.startswith('/adminlogin'):
        return 'Admin Login'
    if base.startswith('/delivery'):
        return 'Rider Portal'
    return path[:60]


def _format_event_label(event_name):
    if not event_name:
        return 'Activity'
    return EVENT_LABELS.get(event_name, event_name.replace('_', ' ').title())


def _extract_source(props):
    if not isinstance(props, dict):
        return 'Direct'
    explicit = str(props.get('source') or '').strip()
    if explicit:
        return explicit[:40]
    ref = str(props.get('referrer') or '').strip()
    if not ref:
        return 'Direct'
    try:
        host = (urlparse(ref).hostname or '').lower()
    except Exception:
        host = ''
    if not host or 'doordrape.com' in host or 'localhost' in host:
        return 'Direct'
    if 'google.' in host:
        return 'Google'
    if 'instagram.' in host:
        return 'Instagram'
    if 'facebook.' in host or 'fb.' in host:
        return 'Facebook'
    if 'whatsapp.' in host or 'wa.me' in host:
        return 'WhatsApp'
    return host.replace('www.', '')[:40]


def _extract_device(props):
    if not isinstance(props, dict):
        return 'Unknown'
    explicit = str(props.get('device_type') or '').strip().lower()
    if explicit in ('mobile', 'desktop'):
        return explicit.title()
    width = props.get('screen_width')
    try:
        w = int(width)
        if w > 0:
            return 'Mobile' if w <= 768 else 'Desktop'
    except Exception:
        pass
    return 'Unknown'


def _format_summary(event_type, event_name, page_label, props):
    if not isinstance(props, dict):
        props = {}
    if event_type == 'PAGE_VIEW':
        source = _extract_source(props)
        return page_label if source == 'Direct' else f'{page_label} · via {source}'
    if event_name == 'view_item':
        name = props.get('product_name') or 'Product'
        price = props.get('price')
        return f'{name} (₹{price})' if price else str(name)
    if event_name == 'add_to_cart':
        name = props.get('product_name') or 'Item'
        size = props.get('size')
        return f'{name} · Size {size}' if size else str(name)
    if event_name == 'remove_from_cart':
        return str(props.get('product_name') or 'Removed item from Try Bag')
    if event_name == 'search':
        q = props.get('query') or ''
        return f'Searched "{q}"' if q else 'Catalog search'
    if event_name == 'checkout_step':
        step = props.get('step') or 'Checkout'
        return f'Step: {step}'
    if event_name == 'order_placed':
        oid = props.get('order_id') or ''
        amt = props.get('amount')
        return f'Order #{oid}' + (f' · ₹{amt}' if amt else '')
    return page_label


def _admin_noise_q():
    q = Q(user_role__in=['admin', 'rider'])
    for prefix in ADMIN_RIDER_PREFIXES:
        q |= Q(page_path__istartswith=prefix)
    return q


@api_view(['GET'])
def GetOrderAnalytics(request):
    try:
        total_orders = TryOrder.objects.count()
        completed_orders = TryOrder.objects.filter(status__in=['DELIVERED', 'NO_PURCHASE']).count()
        final_collections = FinalOrder.objects.filter(payment_status='paid').aggregate(models.Sum('final_payable'))['final_payable__sum'] or 0
        trial_collections = TryOrder.objects.filter(trial_fee_paid=True).aggregate(models.Sum('try_fee'))['try_fee__sum'] or 0
        total_revenue = final_collections + trial_collections

        return JsonResponse({
            'status': True,
            'data': {
                'total_orders': total_orders,
                'completed_orders': completed_orders,
                'total_revenue': total_revenue
            }
        }, safe=False)
    except Exception as e:
        logger.exception('GetOrderAnalytics error: %s', e)
        return JsonResponse({'status': False, 'message': 'Unable to fetch analytics'}, safe=False)


@api_view(['POST'])
def TrackAnalyticsEvent(request):
    """
    Ingest page view and user interaction tracking events from frontend.
    Accepts either a single event dictionary or a list of events { "events": [...] }.
    """
    try:
        payload = getattr(request, 'data', {})
        events_data = []
        if isinstance(payload, dict):
            raw_events = payload.get('events')
            if hasattr(payload, 'getlist'):
                qd_list = payload.getlist('events')
                if len(qd_list) > 1 or (len(qd_list) == 1 and not isinstance(raw_events, list)):
                    raw_events = qd_list

            if isinstance(raw_events, list):
                events_data = raw_events
            elif raw_events:
                events_data = [raw_events]
            elif any(k in payload for k in ('event_name', 'page_path', 'event_type')):
                events_data = [payload]
        elif isinstance(payload, list):
            events_data = payload

        parsed_events = []
        for item in events_data:
            if isinstance(item, str):
                try:
                    item = json.loads(item)
                except Exception:
                    try:
                        item = ast.literal_eval(item)
                    except Exception:
                        continue
            if isinstance(item, dict):
                parsed_events.append(item)

        if not parsed_events:
            return JsonResponse({'status': False, 'message': 'No event payload provided'}, status=400)

        ip = _get_client_ip(request)
        ua = (request.META.get('HTTP_USER_AGENT') or '')[:500]
        actor_role = getattr(request, 'account_role', None) or 'anonymous'
        actor = getattr(request, 'account', None)
        default_mobile = ''
        if actor:
            default_mobile = str(getattr(actor, 'mobileno', None) or getattr(actor, 'phone', None) or getattr(actor, 'emailid', ''))

        instances = []
        for raw in parsed_events[:50]:
            if not isinstance(raw, dict):
                continue
            event_name = str(raw.get('event_name') or 'custom_event').strip()[:100]
            if not event_name:
                continue

            event_type = raw.get('event_type') or ('PAGE_VIEW' if event_name == 'page_view' else 'USER_EVENT')
            if event_type not in ('PAGE_VIEW', 'USER_EVENT'):
                event_type = 'USER_EVENT'

            page_path = str(raw.get('page_path') or '')[:255]
            page_title = str(raw.get('page_title') or '')[:255]
            session_id = str(raw.get('session_id') or '')[:100]
            user_mobile = str(raw.get('user_mobile') or default_mobile)[:20]
            user_role = str(raw.get('user_role') or actor_role)[:20]
            props = raw.get('properties')
            if not isinstance(props, dict):
                props = {}

            instances.append(AnalyticsEvent(
                event_type=event_type,
                event_name=event_name,
                page_path=page_path,
                page_title=page_title,
                user_mobile=user_mobile,
                user_role=user_role,
                session_id=session_id,
                properties=props,
                ip_address=ip if ip and len(ip) <= 45 else None,
                user_agent=ua
            ))

        if instances:
            AnalyticsEvent.objects.bulk_create(instances)

        return JsonResponse({'status': True, 'count': len(instances)})
    except Exception as e:
        logger.exception('TrackAnalyticsEvent error: %s', e)
        return JsonResponse({'status': False, 'message': 'Tracking failed silently'}, status=200)


@api_view(['GET'])
def GetAnalyticsDashboard(request):
    """
    Returns clean, customer-focused analytics insights, shopping funnel, device/source splits,
    and recent activity ledger for the Admin Panel.
    """
    try:
        qs = AnalyticsEvent.objects.all()
        now = timezone.now()
        local_today = timezone.localtime(now).date()

        range_preset = request.GET.get('range', '').strip().lower()
        from_date_str = request.GET.get('from', '').strip()
        to_date_str = request.GET.get('to', '').strip()

        if range_preset == 'today' and not from_date_str:
            qs = qs.filter(created_at__gte=timezone.make_aware(datetime.combine(local_today, time.min)))
        elif range_preset == '7d' and not from_date_str:
            qs = qs.filter(created_at__gte=timezone.make_aware(datetime.combine(local_today - timedelta(days=6), time.min)))
        elif range_preset == '30d' and not from_date_str:
            qs = qs.filter(created_at__gte=timezone.make_aware(datetime.combine(local_today - timedelta(days=29), time.min)))

        if from_date_str:
            try:
                from_d = datetime.fromisoformat(from_date_str)
                qs = qs.filter(created_at__gte=timezone.make_aware(datetime.combine(from_d.date(), time.min)))
            except Exception:
                pass
        if to_date_str:
            try:
                to_d = datetime.fromisoformat(to_date_str)
                qs = qs.filter(created_at__lte=timezone.make_aware(datetime.combine(to_d.date(), time.max)))
            except Exception:
                pass

        scope = request.GET.get('scope', 'customer').strip().lower()
        if scope != 'all':
            qs = qs.exclude(_admin_noise_q())

        event_type_filter = request.GET.get('event_type', '').strip()
        if event_type_filter in ('PAGE_VIEW', 'USER_EVENT'):
            qs = qs.filter(event_type=event_type_filter)

        search_q = request.GET.get('q', '').strip()
        if search_q:
            qs = qs.filter(
                Q(page_path__icontains=search_q) |
                Q(event_name__icontains=search_q) |
                Q(user_mobile__icontains=search_q)
            )

        total_records = qs.count()
        page_views_count = qs.filter(event_type='PAGE_VIEW').count()
        user_events_count = qs.filter(event_type='USER_EVENT').count()
        unique_sessions_count = qs.values('session_id').exclude(session_id='').distinct().count()
        unique_users_count = qs.values('user_mobile').exclude(user_mobile='').distinct().count()

        # Readable Top Pages
        raw_top_pages = list(
            qs.filter(event_type='PAGE_VIEW')
            .exclude(page_path='')
            .values('page_path')
            .annotate(views=Count('id'))
            .order_by('-views')[:10]
        )
        top_pages = [
            {
                'page_path': row['page_path'],
                'page_label': _format_page_label(row['page_path']),
                'views': row['views'],
            }
            for row in raw_top_pages
        ]

        # Readable Top Events
        raw_top_events = list(
            qs.filter(event_type='USER_EVENT')
            .values('event_name')
            .annotate(count=Count('id'))
            .order_by('-count')[:10]
        )
        top_events = [
            {
                'event_name': row['event_name'],
                'event_label': _format_event_label(row['event_name']),
                'count': row['count'],
            }
            for row in raw_top_events
        ]

        # Compute funnel, device split, traffic sources, top products & searches efficiently
        device_counts = Counter()
        source_counts = Counter()
        product_stats = {}
        search_counts = Counter()
        funnel_sessions = {
            'visitors': set(),
            'product_views': set(),
            'add_to_cart': set(),
            'checkout': set(),
            'orders': set(),
        }
        bag_adds_total = 0
        orders_tracked_total = 0

        for row in qs.order_by('-created_at').values(
            'event_type', 'event_name', 'page_path', 'session_id', 'properties'
        )[:2000]:
            sid = row['session_id'] or ''
            props = row['properties'] if isinstance(row['properties'], dict) else {}
            ev_name = row['event_name']
            path_lower = str(row['page_path'] or '').lower()

            if sid:
                funnel_sessions['visitors'].add(sid)

            if row['event_type'] == 'PAGE_VIEW':
                device_counts[_extract_device(props)] += 1
                source_counts[_extract_source(props)] += 1
                if sid and '/productdetailspage' in path_lower:
                    funnel_sessions['product_views'].add(sid)
                if sid and '/displaycheckout' in path_lower:
                    funnel_sessions['checkout'].add(sid)
            else:
                if ev_name == 'view_item':
                    if sid:
                        funnel_sessions['product_views'].add(sid)
                    pname = str(props.get('product_name') or '').strip()
                    if pname:
                        entry = product_stats.setdefault(pname, {'name': pname, 'views': 0, 'bag_adds': 0})
                        entry['views'] += 1
                elif ev_name == 'add_to_cart':
                    bag_adds_total += 1
                    if sid:
                        funnel_sessions['add_to_cart'].add(sid)
                    pname = str(props.get('product_name') or '').strip()
                    if pname:
                        entry = product_stats.setdefault(pname, {'name': pname, 'views': 0, 'bag_adds': 0})
                        entry['bag_adds'] += 1
                elif ev_name == 'checkout_step' and sid:
                    funnel_sessions['checkout'].add(sid)
                elif ev_name == 'order_placed':
                    orders_tracked_total += 1
                    if sid:
                        funnel_sessions['orders'].add(sid)
                elif ev_name == 'search':
                    term = str(props.get('query') or '').strip().lower()
                    if term:
                        search_counts[term] += 1

        visitors_num = unique_sessions_count or len(funnel_sessions['visitors'])
        orders_num = max(len(funnel_sessions['orders']), orders_tracked_total)
        conversion_pct = round((orders_num / visitors_num) * 100, 1) if visitors_num else 0.0

        top_products = sorted(
            product_stats.values(),
            key=lambda x: (x['views'] + x['bag_adds'] * 2, x['views']),
            reverse=True,
        )[:8]

        top_searches = [{'query': q_term, 'count': cnt} for q_term, cnt in search_counts.most_common(8)]
        traffic_sources = [{'source': src, 'visits': cnt} for src, cnt in source_counts.most_common(6)]
        device_split = [
            {'device': label, 'count': device_counts.get(label, 0)}
            for label in ('Mobile', 'Desktop', 'Unknown')
            if device_counts.get(label, 0) > 0
        ]

        # Recent 50 Events Log with plain-English summaries
        recent_events = []
        for row in qs.order_by('-created_at')[:50]:
            props = row.properties if isinstance(row.properties, dict) else {}
            page_label = _format_page_label(row.page_path)
            recent_events.append({
                'id': row.id,
                'created_at': row.created_at.isoformat(),
                'event_type': row.event_type,
                'event_name': row.event_name,
                'event_label': _format_event_label(row.event_name),
                'page_path': row.page_path,
                'page_label': page_label,
                'page_title': row.page_title,
                'user_mobile': row.user_mobile,
                'user_role': row.user_role,
                'session_id': row.session_id,
                'device_type': _extract_device(props),
                'source': _extract_source(props),
                'summary': _format_summary(row.event_type, row.event_name, page_label, props),
                'properties': props,
                'ip_address': row.ip_address or '',
            })

        total_db_records = AnalyticsEvent.objects.count()
        admin_noise_records = AnalyticsEvent.objects.filter(_admin_noise_q()).count()

        return JsonResponse({
            'status': True,
            'data': {
                'total_records': total_records,
                'total_db_records': total_db_records,
                'admin_noise_records': admin_noise_records,
                'page_views': page_views_count,
                'user_events': user_events_count,
                'unique_sessions': unique_sessions_count,
                'unique_users': unique_users_count,
                'bag_adds': bag_adds_total,
                'orders_tracked': orders_tracked_total,
                'conversion_rate': conversion_pct,
                'funnel': [
                    {'stage': 'Visited Store', 'count': visitors_num},
                    {'stage': 'Viewed Product', 'count': len(funnel_sessions['product_views'])},
                    {'stage': 'Added to Try Bag', 'count': max(len(funnel_sessions['add_to_cart']), bag_adds_total)},
                    {'stage': 'Started Checkout', 'count': len(funnel_sessions['checkout'])},
                    {'stage': 'Placed Order', 'count': orders_num},
                ],
                'device_split': device_split,
                'traffic_sources': traffic_sources,
                'top_products': top_products,
                'top_searches': top_searches,
                'top_pages': top_pages,
                'top_events': top_events,
                'recent_events': recent_events,
            }
        })
    except Exception as e:
        logger.exception('GetAnalyticsDashboard error: %s', e)
        return JsonResponse({'status': False, 'message': 'Unable to fetch analytics data'}, status=500)


@api_view(['POST'])
def CleanupAnalyticsData(request):
    """Remove old or noisy AnalyticsEvent rows safely from the Admin Panel."""
    mode = str(request.data.get('mode') or '').strip().lower()
    now = timezone.now()
    local_today = timezone.localtime(now).date()

    if mode == 'before_today':
        cutoff = timezone.make_aware(datetime.combine(local_today, time.min))
        deleted_count, _ = AnalyticsEvent.objects.filter(created_at__lt=cutoff).delete()
        label = 'older records before today'
    elif mode == 'older_than_days':
        try:
            days = int(request.data.get('days') or 7)
        except (TypeError, ValueError):
            days = 7
        days = max(1, min(days, 365))
        cutoff = now - timedelta(days=days)
        deleted_count, _ = AnalyticsEvent.objects.filter(created_at__lt=cutoff).delete()
        label = f'records older than {days} day{"s" if days != 1 else ""}'
    elif mode == 'admin_noise':
        deleted_count, _ = AnalyticsEvent.objects.filter(_admin_noise_q()).delete()
        label = 'internal admin and rider tracking noise'
    elif mode == 'all':
        deleted_count, _ = AnalyticsEvent.objects.all().delete()
        label = 'all analytics history'
    else:
        return JsonResponse({'status': False, 'message': 'Choose a valid cleanup mode.'}, status=400)

    remaining_count = AnalyticsEvent.objects.count()
    return JsonResponse({
        'status': True,
        'deleted_count': deleted_count,
        'remaining_count': remaining_count,
        'message': f'Removed {deleted_count} {label}. {remaining_count} records remain.',
    })
