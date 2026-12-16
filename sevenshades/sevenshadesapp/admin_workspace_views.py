from datetime import date, datetime, time, timedelta
from functools import wraps
import re
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q, F, Sum, Count, Max, Case, When, Value, CharField
from django.db.models.functions import Coalesce
from django.core.cache import cache
from django.core.files.storage import default_storage
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from rest_framework.decorators import api_view
from .models import TryOrder, FinalOrder, SignUp, UserAddress, DeliveryRider, Product, ProductDetails, SupportTicket, DeliveryZone, ExcludedArea, BudgetDeal, MainCategory, MySubCategory, CategoryShowcaseItem, ExploreCategoryItem

from .security import failure

STATUSES = {value for value, label in TryOrder._meta.get_field('status').choices}
TICKET_STATUSES = ('Open','In Progress','Resolved','Closed')
PRIORITIES = ('Low','Normal','High','Urgent')
PINCODE = re.compile(r'^[1-9][0-9]{5}$')

def clean_pincodes(raw):
    """Validate a comma-separated pincode list and return it normalised.

    Raises ValueError naming the first invalid entry. Indian PINs are six
    digits and never start with zero.
    """
    codes = [code.strip() for code in raw.split(',') if code.strip()]
    if not codes:
        raise ValueError('Enter at least one 6-digit pincode.')
    for code in codes:
        if not PINCODE.match(code):
            raise ValueError(f'"{code}" is not a valid 6-digit pincode.')
    return ','.join(dict.fromkeys(codes))

def query_errors(view):
    @wraps(view)
    def run(request):
        try: return view(request)
        except (ValueError, TypeError, OverflowError): return failure('Check filter dates, page and selected values.',400)
    return run

def filters(request, rows, date_field='created_at'):
    start, end = request.GET.get('from',''), request.GET.get('to','')
    start = date.fromisoformat(start) if start else None
    end = date.fromisoformat(end) if end else None
    if start and end and start > end: raise ValueError('dates')
    if start: rows = rows.filter(**{date_field+'__gte':timezone.make_aware(datetime.combine(start,time.min))})
    if end: rows = rows.filter(**{date_field+'__lt':timezone.make_aware(datetime.combine(end+timedelta(days=1),time.min))})
    return rows

def page(request, rows):
    number = int(request.GET.get('page','1'))
    size = int(request.GET.get('page_size','20'))
    if number < 1 or size not in (10,20,50): raise ValueError('page')
    return list(rows[(number-1)*size:number*size]), number, size

def bounded_limit(request, default=50, maximum=200):
    value = int(request.GET.get('limit', default))
    if value < 1:
        raise ValueError('limit')
    return min(value, maximum)

def customer_data(customer, mobile=''):
    return {'name': (customer.fname+' '+customer.lname).strip() if customer else 'Customer',
        'mobile': str(customer.pk) if customer else mobile, 'email':customer.emailid if customer else ''}

@api_view(['GET'])
@query_errors
def SalesReport(request):
    orders = filters(request,TryOrder.objects.all())
    status, mode, payment = (request.GET.get(key,'') for key in ('status','mode','payment'))
    if status and status not in STATUSES: raise ValueError('status')
    if mode and mode not in ('cash','razorpay','free','no_charge'): raise ValueError('mode')
    if payment and payment not in ('paid','pending'): raise ValueError('payment')
    if status: orders = orders.filter(status=status)
    query = request.GET.get('q','').strip()
    if len(query)>120: raise ValueError('search')
    if query:
        mobiles = SignUp.objects.filter(Q(fname__icontains=query)|Q(lname__icontains=query)|Q(emailid__icontains=query)).values('mobileno')
        orders = orders.filter(Q(order_id__icontains=query)|Q(mobileno__icontains=query)|Q(city__icontains=query)|Q(mobileno__in=mobiles))
    # Resolve payment state/mode in the database so mode and payment filters discard
    # rows before they are fetched. FinalOrder is a reverse one-to-one, so the outer
    # join cannot fan out. Mirrors the per-row fallbacks used when building rows below.
    orders = orders.annotate(
        resolved_state=Coalesce('finalorder__payment_status', Value('pending')),
        resolved_mode=Case(
            When(Q(finalorder__payment_mode__isnull=False) & ~Q(finalorder__payment_mode=''),
                 then=F('finalorder__payment_mode')),
            default=F('try_payment_mode'), output_field=CharField()))
    if mode: orders = orders.filter(resolved_mode=mode)
    if payment: orders = orders.filter(resolved_state=payment)
    finals = {row.try_order_id:row for row in FinalOrder.objects.filter(try_order__in=orders.values('pk'))}
    customers = {str(row.pk):row for row in SignUp.objects.filter(pk__in=orders.values('mobileno'))}
    rows=[]
    for order in orders.order_by('-created_at','-pk'):
        final=finals.get(order.pk)
        state=final.payment_status if final else 'pending'
        method=(final.payment_mode if final and final.payment_mode else order.try_payment_mode)
        trial=order.try_fee if order.trial_fee_paid else 0
        collected=final.final_payable if final and state=='paid' else 0
        rows.append({'order_id':order.order_id,'created_at':order.created_at.isoformat(),'customer':customer_data(customers.get(order.mobileno),order.mobileno),
            'city':order.city,'status':order.status,'payment_status':state,'payment_mode':method,'items_total':final.items_total if final else 0,
            'trial_collected':trial,'fee_adjusted':final.wallet_credit if final else 0,'final_collected':collected,'collected':trial+collected,
            'balance': final.final_payable if final and state!='paid' else 0,'selected_count':final.selected_items_count if final else 0})
    counts={}
    for row in rows: counts[row['status']]=counts.get(row['status'],0)+1
    summary={'orders':len(rows),'completed':sum(row['status'] in ('DELIVERED','NO_PURCHASE') for row in rows),
        'collected':sum(row['collected'] for row in rows),'trial_collected':sum(row['trial_collected'] for row in rows),
        'final_collected':sum(row['final_collected'] for row in rows),'outstanding':sum(row['balance'] for row in rows),'statuses':counts}
    selected, number, size=page(request,rows)
    return JsonResponse({'status':True,'data':selected,'total':len(rows),'page':number,'page_size':size,'summary':summary})

@api_view(['GET'])
@query_errors
def QuickDashboard(request):
    orders=filters(request,TryOrder.objects.all())
    counts={}
    for state in orders.values_list('status',flat=True): counts[state]=counts.get(state,0)+1
    final_collected = FinalOrder.objects.filter(try_order__in=orders, payment_status='paid').aggregate(total=Sum('final_payable'))['total'] or 0
    trial_collected = orders.filter(trial_fee_paid=True).aggregate(total=Sum('try_fee'))['total'] or 0
    collected = final_collected + trial_collected
    return JsonResponse({'status':True,'data':{'orders':orders.count(),'collected':collected,'completed':orders.filter(status__in=['DELIVERED','NO_PURCHASE']).count(),
      'unassigned':orders.filter(status='TRY_REQUESTED').count(),'awaiting_approval':orders.filter(status='AWAITING_SELECTION_APPROVAL').count(),
      'active_riders':DeliveryRider.objects.filter(status='Active').count(),'low_stock':ProductDetails.objects.filter(qty__lte=3).count(),
      'open_tickets':SupportTicket.objects.filter(status__in=['Open','In Progress']).count(),'statuses':counts,
      'recent':list(orders.order_by('-created_at','-pk').values('order_id','mobileno','status','created_at')[:6])}})

def ticket_data(ticket):
    customer = customer_data(ticket.customer) if ticket.customer else None
    rider = {
        'rider_id': ticket.rider.rider_id,
        'name': ticket.rider.name,
        'phone': ticket.rider.phone,
        'bike_number': ticket.rider.bike_number,
        'zone': ticket.rider.zone,
    } if ticket.rider else None
    return {'id': ticket.pk, 'reference': f'TKT-{ticket.pk:06d}', 'customer': customer, 'rider': rider,
        'source': 'Rider' if rider else 'Customer', 'subject': ticket.subject,
        'message': ticket.message, 'status': ticket.status, 'priority': ticket.priority, 'response': ticket.response, 'version': ticket.version,
        'created_at': ticket.created_at.isoformat(), 'updated_at': ticket.updated_at.isoformat()}

@api_view(['POST'])
def CreateTicket(request):
    subject,message=request.data.get('subject'),request.data.get('message')
    if not isinstance(subject,str) or not 3<=len(subject.strip())<=120 or not isinstance(message,str) or not 10<=len(message.strip())<=2000:
        return failure('Subject must be 3–120 characters and message 10–2000 characters.',400)
    if SupportTicket.objects.filter(customer=request.account,created_at__gte=timezone.now()-timedelta(minutes=1)).count()>=3:
        return failure('Please wait before raising another ticket.',429)
    ticket=SupportTicket.objects.create(customer=request.account,subject=subject.strip(),message=message.strip())
    return JsonResponse({'status':True,'data':ticket_data(ticket)},status=201)

@api_view(['GET'])
@query_errors
def CustomerTickets(request):
    limit = bounded_limit(request)
    tickets = SupportTicket.objects.filter(customer=request.account).select_related('customer').order_by('-created_at')[:limit]
    return JsonResponse({'status':True,'data':[ticket_data(row) for row in tickets]})

@api_view(['POST'])
def RiderCreateTicket(request):
    subject, message = request.data.get('subject'), request.data.get('message')
    if not isinstance(subject, str) or not 3 <= len(subject.strip()) <= 120 or not isinstance(message, str) or not 10 <= len(message.strip()) <= 2000:
        return failure('Subject must be 3–120 characters and message 10–2000 characters.', 400)
    if SupportTicket.objects.filter(rider=request.account, created_at__gte=timezone.now() - timedelta(minutes=1)).count() >= 3:
        return failure('Please wait before raising another ticket.', 429)
    ticket = SupportTicket.objects.create(rider=request.account, subject=subject.strip(), message=message.strip())
    return JsonResponse({'status': True, 'data': ticket_data(ticket)}, status=201)

@api_view(['GET'])
@query_errors
def RiderTickets(request):
    limit = bounded_limit(request)
    tickets = SupportTicket.objects.filter(rider=request.account).select_related('rider').order_by('-created_at')[:limit]
    return JsonResponse({'status': True, 'data': [ticket_data(row) for row in tickets]})

@api_view(['GET'])
@query_errors
def AdminTickets(request):
    rows=filters(request,SupportTicket.objects.select_related('customer', 'rider'))
    for field,allowed in [('status',TICKET_STATUSES),('priority',PRIORITIES)]:
        value=request.GET.get(field,'')
        if value and value not in allowed: raise ValueError(field)
        if value: rows=rows.filter(**{field:value})
    source = request.GET.get('source', '').strip()
    if source == 'Customer':
        rows = rows.filter(customer__isnull=False)
    elif source == 'Rider':
        rows = rows.filter(rider__isnull=False)
    query=request.GET.get('q','').strip()
    if len(query)>120: raise ValueError('search')
    if query:
        rows=rows.filter(
            Q(subject__icontains=query)|
            Q(customer__fname__icontains=query)|
            Q(customer__lname__icontains=query)|
            Q(customer__mobileno__icontains=query)|
            Q(customer__emailid__icontains=query)|
            Q(rider__name__icontains=query)|
            Q(rider__phone__icontains=query)|
            Q(rider__rider_id__icontains=query)
        )
    total=rows.count()
    selected,number,size=page(request,rows.order_by('-created_at','-pk'))
    return JsonResponse({'status':True,'data':[ticket_data(row) for row in selected],'total':total,'page':number,'page_size':size})

@api_view(['POST'])
@transaction.atomic
def UpdateTicket(request):
    data=request.data
    if type(data.get('id')) is not int or type(data.get('version')) is not int or data.get('status') not in TICKET_STATUSES or data.get('priority') not in PRIORITIES or not isinstance(data.get('response',''),str) or len(data.get('response',''))>2000:
        return failure('Check ticket status, priority and response (up to 2000 characters).',400)
    SupportTicket.objects.filter(pk=data['id']).update(version=F('version'))
    ticket=SupportTicket.objects.select_for_update().select_related('customer', 'rider').filter(pk=data['id']).first()
    if not ticket: return failure('Ticket not found.',404)
    if ticket.version!=data['version']: return failure('This ticket changed. Refresh before saving.',409)
    ticket.status,ticket.priority,ticket.response=data['status'],data['priority'],data.get('response','').strip()
    ticket.version+=1
    ticket.updated_by=str(request.account.pk)
    ticket.save()
    return JsonResponse({'status':True,'data':ticket_data(ticket)})


@api_view(['GET'])
def ListDeliveryZones(request):
    zones = DeliveryZone.objects.all().order_by('zone_name')
    data = []
    for z in zones:
        codes = [c.strip() for c in z.postcodes.split(',') if c.strip()]
        data.append({
            'id': z.pk,
            'zone_name': z.zone_name,
            'postcodes': z.postcodes,
            'postcodes_count': len(codes)
        })
    return JsonResponse({'status': True, 'data': data})


@api_view(['POST'])
@transaction.atomic
def SaveDeliveryZone(request):
    data = request.data
    zone_id = data.get('id')
    name = (data.get('zone_name') or '').strip()
    postcodes = (data.get('postcodes') or '').strip()
    if not name or not postcodes:
        return failure('Zone name and postcodes are required.', 400)
    try:
        postcodes = clean_pincodes(postcodes)
    except ValueError as exc:
        return failure(str(exc), 400)

    if zone_id:
        zone = DeliveryZone.objects.filter(pk=zone_id).first()
        if not zone:
            return failure('Zone not found.', 404)
        if DeliveryZone.objects.filter(zone_name__iexact=name).exclude(pk=zone_id).exists():
            return failure('Another zone with this name already exists.', 409)
        zone.zone_name = name
        zone.postcodes = postcodes
        zone.save()
    else:
        if DeliveryZone.objects.filter(zone_name__iexact=name).exists():
            return failure('A zone with this name already exists.', 409)
        zone = DeliveryZone.objects.create(zone_name=name, postcodes=postcodes)

    return JsonResponse({
        'status': True,
        'message': 'Zone saved successfully',
        'data': {
            'id': zone.pk,
            'zone_name': zone.zone_name,
            'postcodes': zone.postcodes
        }
    })


@api_view(['POST'])
def DeleteDeliveryZone(request):
    zone_id = request.data.get('id')
    zone = DeliveryZone.objects.filter(pk=zone_id).first()
    if not zone:
        return failure('Zone not found.', 404)
    zone.delete()
    return JsonResponse({'status': True, 'message': 'Zone deleted successfully'})


@api_view(['GET'])
def ListExcludedAreas(request):
    areas = ExcludedArea.objects.all().order_by('area_name')
    return JsonResponse({'status': True, 'data': [
        {'id': a.pk, 'area_name': a.area_name, 'postcode': a.postcode} for a in areas
    ]})


@api_view(['POST'])
@transaction.atomic
def SaveExcludedArea(request):
    data = request.data
    area_id = data.get('id')
    name = (data.get('area_name') or '').strip()
    postcode = (data.get('postcode') or '').strip()
    if not name or not postcode:
        return failure('Area name and postcode are required.', 400)
    if not PINCODE.match(postcode):
        return failure(f'"{postcode}" is not a valid 6-digit pincode.', 400)

    if area_id:
        area = ExcludedArea.objects.filter(pk=area_id).first()
        if not area:
            return failure('Excluded area not found.', 404)
        if ExcludedArea.objects.filter(area_name__iexact=name).exclude(pk=area_id).exists():
            return failure('Another excluded area with this name already exists.', 409)
        area.area_name = name
        area.postcode = postcode
        area.save()
    else:
        if ExcludedArea.objects.filter(area_name__iexact=name).exists():
            return failure('An excluded area with this name already exists.', 409)
        area = ExcludedArea.objects.create(area_name=name, postcode=postcode)

    return JsonResponse({
        'status': True,
        'message': 'Excluded area saved successfully',
        'data': {'id': area.pk, 'area_name': area.area_name, 'postcode': area.postcode}
    })


@api_view(['POST'])
def DeleteExcludedArea(request):
    area_id = request.data.get('id')
    area = ExcludedArea.objects.filter(pk=area_id).first()
    if not area:
        return failure('Excluded area not found.', 404)
    area.delete()
    return JsonResponse({'status': True, 'message': 'Excluded area deleted successfully'})


@api_view(['GET'])
def ServiceablePincodesSummary(request):
    zones = DeliveryZone.objects.all().order_by('zone_name')
    pincode_map = {}
    for z in zones:
        codes = [c.strip() for c in z.postcodes.split(',') if c.strip()]
        for code in codes:
            if code not in pincode_map:
                pincode_map[code] = []
            pincode_map[code].append({'id': z.pk, 'zone_name': z.zone_name})

    pincodes_list = [
        {'pincode': pin, 'zones': z_list, 'zone_count': len(z_list)}
        for pin, z_list in sorted(pincode_map.items())
    ]

    excluded = [
        {'id': e.pk, 'area_name': e.area_name, 'postcode': e.postcode}
        for e in ExcludedArea.objects.all().order_by('area_name')
    ]

    zones_data = [
        {
            'id': z.pk,
            'zone_name': z.zone_name,
            'postcodes': z.postcodes,
            'postcodes_count': len([c for c in z.postcodes.split(',') if c.strip()])
        }
        for z in zones
    ]

    return JsonResponse({
        'status': True,
        'data': {
            'pincodes': pincodes_list,
            'zones': zones_data,
            'excluded_areas': excluded,
            'total_serviceable_pincodes': len(pincodes_list)
        }
    })


@api_view(['POST'])
@transaction.atomic
def AddPincode(request):
    pincode = str(request.data.get('pincode') or '').strip()
    zone_name = str(request.data.get('zone_name') or '').strip() or 'Jhansi Metropolitan Area'

    if not PINCODE.match(pincode):
        return failure(f'"{pincode}" is not a valid 6-digit Indian pincode.', 400)

    # 1. Update or create the target zone
    zone = DeliveryZone.objects.filter(zone_name__iexact=zone_name).first()
    if zone:
        current_codes = [c.strip() for c in zone.postcodes.split(',') if c.strip()]
        if pincode not in current_codes:
            current_codes.append(pincode)
            zone.postcodes = ','.join(current_codes)
            zone.save(update_fields=['postcodes'])
    else:
        zone = DeliveryZone.objects.create(zone_name=zone_name, postcodes=pincode)

    # 2. Also ensure General Delivery Zone contains it if general zone exists
    gen_zone = DeliveryZone.objects.filter(zone_name__iexact='General Delivery Zone').first()
    if gen_zone and gen_zone.pk != zone.pk:
        gen_codes = [c.strip() for c in gen_zone.postcodes.split(',') if c.strip()]
        if pincode not in gen_codes:
            gen_codes.append(pincode)
            gen_zone.postcodes = ','.join(gen_codes)
            gen_zone.save(update_fields=['postcodes'])

    return JsonResponse({
        'status': True,
        'message': f'Pincode {pincode} added to {zone.zone_name}.',
        'data': {'pincode': pincode, 'zone_name': zone.zone_name}
    })


@api_view(['POST'])
@transaction.atomic
def RemovePincode(request):
    pincode = str(request.data.get('pincode') or '').strip()
    if not pincode:
        return failure('Pincode is required.', 400)

    zones = DeliveryZone.objects.all()
    updated_count = 0
    for zone in zones:
        codes = [c.strip() for c in zone.postcodes.split(',') if c.strip()]
        if pincode in codes:
            new_codes = [c for c in codes if c != pincode]
            if new_codes:
                zone.postcodes = ','.join(new_codes)
                zone.save(update_fields=['postcodes'])
            else:
                zone.delete()
            updated_count += 1

    return JsonResponse({
        'status': True,
        'message': f'Pincode {pincode} removed successfully.'
    })



@api_view(['GET'])
def Admin_Budget_Bazaar_List(request):
    try:
        from .userinterface import get_deal_effective_products
        deals = BudgetDeal.objects.all().select_related('maincategoryid', 'subcategoryid').order_by('order_index', 'id')
        data = []
        for d in deals:
            sub_icon = str(d.subcategoryid.icon).strip() if d.subcategoryid and d.subcategoryid.icon else ''
            main_icon = str(d.maincategoryid.icon).strip() if d.maincategoryid and d.maincategoryid.icon else ''

            icon_url = str(d.icon).strip() if d.icon else ''
            if icon_url:
                clean_path = icon_url if icon_url.startswith('static/') else f'static/{icon_url}'
                try:
                    if not (default_storage.exists(clean_path) or default_storage.exists(icon_url)):
                        icon_url = sub_icon or main_icon or icon_url
                except Exception:
                    pass
            if not icon_url:
                icon_url = sub_icon or main_icon

            active_count = get_deal_effective_products(d).count()
            data.append({
                'id': d.id,
                'title': d.title,
                'price_tag': d.price_tag,
                'max_price': d.max_price,
                'maincategoryid': d.maincategoryid_id,
                'maincategoryname': d.maincategoryid.maincategoryname if d.maincategoryid else '',
                'subcategoryid': d.subcategoryid_id,
                'subcategoryname': d.subcategoryid.subcategoryname if d.subcategoryid else '',
                'subcategory_icon': sub_icon,
                'maincategory_icon': main_icon,
                'icon': icon_url,
                'tier_color': d.tier_color,
                'order_index': d.order_index,
                'is_active': d.is_active,
                'selection_mode': d.selection_mode,
                'included_product_ids': d.included_product_ids or [],
                'excluded_product_ids': d.excluded_product_ids or [],
                'active_product_count': active_count,
            })

        gallery_by_subcategory = {}
        for prod in Product.objects.prefetch_related('productdetails_set').all().order_by('-id')[:60]:
            bucket = gallery_by_subcategory.setdefault(str(prod.subcategoryid_id or 'all'), [])
            if len(bucket) >= 8:
                continue
            for img in _collect_product_gallery_images(prod, prod.productdetails_set.all().order_by('id')):
                if img not in bucket and len(bucket) < 8:
                    bucket.append(img)

        return JsonResponse({'status': True, 'data': data, 'gallery_by_subcategory': gallery_by_subcategory})
    except Exception as e:
        logger.exception('Admin_Budget_Bazaar_List error: %s', e)
        return failure('Unable to fetch budget deals.', 500)


@api_view(['POST'])
@transaction.atomic
def Admin_Budget_Bazaar_Save(request):
    try:
        deal_id = request.data.get('id')
        title = (request.data.get('title') or '').strip()
        price_tag = (request.data.get('price_tag') or '').strip()
        max_price = request.data.get('max_price')
        maincategoryid = request.data.get('maincategoryid')
        subcategoryid = request.data.get('subcategoryid')
        tier_color = (request.data.get('tier_color') or 'blue').strip()
        order_index = int(request.data.get('order_index') or 0)
        is_active = str(request.data.get('is_active', 'true')).lower() in ('true', '1')
        selection_mode = request.data.get('selection_mode')

        if not title:
            return failure('Title is required.', 400)
        if not price_tag:
            return failure('Price tag is required (e.g. Under ₹499).', 400)

        max_price_val = None
        if max_price not in (None, '', 'null'):
            try:
                max_price_val = int(max_price)
            except (ValueError, TypeError):
                max_price_val = None

        main_cat = MainCategory.objects.filter(id=maincategoryid).first() if maincategoryid else None
        sub_cat = MySubCategory.objects.filter(id=subcategoryid).first() if subcategoryid else None

        if sub_cat and not main_cat:
            main_cat = sub_cat.maincategoryid

        uploaded_icon = None
        if 'icon' in request.FILES:
            from .upload_security import validate_uploaded_image, prepare_stored_image
            raw_upload = request.FILES['icon']
            errors = validate_uploaded_image(raw_upload)
            if errors:
                return failure(errors[0], 400)
            uploaded_icon = prepare_stored_image(raw_upload, fallback_ext='.webp', max_dimension=1200, quality=88)

        icon_path = str(request.data.get('icon_path') or '').strip()

        if deal_id:
            deal = BudgetDeal.objects.filter(id=deal_id).first()
            if not deal:
                return failure('Deal not found.', 404)
            deal.title = title
            deal.price_tag = price_tag
            deal.max_price = max_price_val
            deal.maincategoryid = main_cat
            deal.subcategoryid = sub_cat
            deal.tier_color = tier_color
            deal.order_index = order_index
            deal.is_active = is_active
            if selection_mode:
                deal.selection_mode = selection_mode
            if uploaded_icon is not None:
                deal.icon = uploaded_icon
            elif icon_path:
                deal.icon.name = icon_path
            deal.save()
            msg = 'Budget deal updated successfully.'
        else:
            deal = BudgetDeal.objects.create(
                title=title,
                price_tag=price_tag,
                max_price=max_price_val,
                maincategoryid=main_cat,
                subcategoryid=sub_cat,
                tier_color=tier_color,
                order_index=order_index,
                is_active=is_active,
                selection_mode=selection_mode or 'auto',
                icon=uploaded_icon if uploaded_icon is not None else (icon_path or None)
            )
            msg = 'Budget deal created successfully.'

        cache.delete('user_home_bootstrap_v1')
        return JsonResponse({
            'status': True,
            'message': msg,
            'data': {
                'id': deal.id,
                'title': deal.title,
                'price_tag': deal.price_tag,
                'max_price': deal.max_price,
                'maincategoryid': deal.maincategoryid_id,
                'subcategoryid': deal.subcategoryid_id,
                'tier_color': deal.tier_color,
                'order_index': deal.order_index,
                'is_active': deal.is_active,
            },
        })
    except Exception as e:
        logger.exception('Admin_Budget_Bazaar_Save error: %s', e)
        return failure('Failed to save budget deal.', 500)


@api_view(['POST'])
@transaction.atomic
def Admin_Budget_Bazaar_Reorder(request):
    """Update Budget Bazaar display order cleanly in one request."""
    try:
        ordered_ids = request.data.get('ordered_ids') or []
        if not isinstance(ordered_ids, list):
            return failure('ordered_ids must be a list.', 400)
        for idx, deal_id in enumerate(ordered_ids, start=1):
            BudgetDeal.objects.filter(id=deal_id).update(order_index=idx)
        cache.delete('user_home_bootstrap_v1')
        return JsonResponse({'status': True, 'message': 'Budget Bazaar order updated.'})
    except Exception as e:
        logger.exception('Admin_Budget_Bazaar_Reorder error: %s', e)
        return failure('Failed to reorder deals.', 500)


@api_view(['GET'])
def Admin_Budget_Bazaar_Products_Get(request):
    """
    Returns products for a deal with pricing and inclusion/exclusion status.
    Admin can view which products are shown or hidden.
    """
    try:
        deal_id = request.query_params.get('deal_id') or request.query_params.get('id')
        if not deal_id:
            return failure('Deal ID is required.', 400)
        deal = BudgetDeal.objects.filter(id=deal_id).first()
        if not deal:
            return failure('Deal not found.', 404)

        cat_scope = request.query_params.get('scope', 'all')
        qs = Product.objects.all().select_related('maincategoryid', 'subcategoryid', 'brandid').prefetch_related('productdetails_set').order_by('pk')
        if cat_scope == 'deal_category':
            if deal.subcategoryid_id:
                qs = qs.filter(subcategoryid=deal.subcategoryid_id)
            elif deal.maincategoryid_id:
                qs = qs.filter(maincategoryid=deal.maincategoryid_id)

        included_ids = set(deal.included_product_ids or [])
        excluded_ids = set(deal.excluded_product_ids or [])

        products_data = []
        for prod in qs:
            vars = list(prod.productdetails_set.all())
            offerprices = [v.offerprice for v in vars if 0 < v.offerprice <= v.price]
            prices = [v.price for v in vars if v.price > 0]
            min_op = min(offerprices) if offerprices else 0
            min_p = min(prices) if prices else 0
            eff = min_op if min_op > 0 else min_p

            default_visible = True
            if deal.max_price and deal.max_price > 0:
                default_visible = bool(eff > 0 and eff <= deal.max_price)

            if deal.selection_mode == 'custom':
                is_visible = prod.id in included_ids
            else:
                if prod.id in excluded_ids:
                    is_visible = False
                elif prod.id in included_ids:
                    is_visible = True
                else:
                    is_visible = default_visible

            products_data.append({
                'id': prod.id,
                'productname': prod.productname,
                'brandname': prod.brandid.brandname if prod.brandid else '',
                'maincategoryname': prod.maincategoryid.maincategoryname if prod.maincategoryid else '',
                'maincategoryid': prod.maincategoryid_id,
                'subcategoryname': prod.subcategoryid.subcategoryname if prod.subcategoryid else '',
                'subcategoryid': prod.subcategoryid_id,
                'icon': str(prod.icon),
                'min_price': min_p,
                'min_offerprice': min_op,
                'effective_price': eff,
                'default_visible': default_visible,
                'is_visible': is_visible,
                'is_in_deal_category': (
                    (deal.subcategoryid_id and prod.subcategoryid_id == deal.subcategoryid_id) or
                    (deal.maincategoryid_id and not deal.subcategoryid_id and prod.maincategoryid_id == deal.maincategoryid_id) or
                    (not deal.maincategoryid_id and not deal.subcategoryid_id)
                ),
            })

        deal_info = {
            'id': deal.id,
            'title': deal.title,
            'price_tag': deal.price_tag,
            'max_price': deal.max_price,
            'maincategoryid': deal.maincategoryid_id,
            'maincategoryname': deal.maincategoryid.maincategoryname if deal.maincategoryid else '',
            'subcategoryid': deal.subcategoryid_id,
            'subcategoryname': deal.subcategoryid.subcategoryname if deal.subcategoryid else '',
            'selection_mode': deal.selection_mode,
            'included_product_ids': deal.included_product_ids or [],
            'excluded_product_ids': deal.excluded_product_ids or [],
        }

        return JsonResponse({
            'status': True,
            'deal': deal_info,
            'products': products_data,
            'total_products': len(products_data),
            'visible_count': sum(1 for p in products_data if p['is_visible'])
        })
    except Exception as e:
        logger.exception('Admin_Budget_Bazaar_Products_Get error: %s', e)
        return failure('Failed to fetch deal products.', 500)


@api_view(['POST'])
@transaction.atomic
def Admin_Budget_Bazaar_Products_Save(request):
    """
    Saves product visibility preferences for a deal:
    Accepts:
      - deal_id: int
      - selection_mode: 'auto' | 'custom'
      - included_product_ids: list of int
      - excluded_product_ids: list of int
    """
    try:
        deal_id = request.data.get('deal_id') or request.data.get('id')
        if not deal_id:
            return failure('Deal ID is required.', 400)
        deal = BudgetDeal.objects.filter(id=deal_id).first()
        if not deal:
            return failure('Deal not found.', 404)

        selection_mode = request.data.get('selection_mode') or 'auto'
        included = request.data.get('included_product_ids', [])
        excluded = request.data.get('excluded_product_ids', [])

        if isinstance(included, str):
            import json
            try: included = json.loads(included)
            except: included = []
        if isinstance(excluded, str):
            import json
            try: excluded = json.loads(excluded)
            except: excluded = []

        deal.selection_mode = selection_mode
        deal.included_product_ids = [int(x) for x in included if str(x).isdigit()]
        deal.excluded_product_ids = [int(x) for x in excluded if str(x).isdigit()]
        deal.save()

        return JsonResponse({
            'status': True,
            'message': f'Product visibility updated for deal "{deal.title}".',
            'data': {
                'deal_id': deal.id,
                'selection_mode': deal.selection_mode,
                'included_count': len(deal.included_product_ids),
                'excluded_count': len(deal.excluded_product_ids),
            }
        })
    except Exception as e:
        logger.exception('Admin_Budget_Bazaar_Products_Save error: %s', e)
        return failure('Failed to save deal products.', 500)


@api_view(['POST'])
@transaction.atomic
def Admin_Budget_Bazaar_Delete(request):
    try:
        deal_id = request.data.get('id')
        if not deal_id:
            return failure('Deal ID is required.', 400)
        deal = BudgetDeal.objects.filter(id=deal_id).first()
        if not deal:
            return failure('Deal not found.', 404)
        deal.delete()
        cache.delete('user_home_bootstrap_v1')
        return JsonResponse({'status': True, 'message': 'Budget deal deleted successfully.'})
    except Exception as e:
        logger.exception('Admin_Budget_Bazaar_Delete error: %s', e)
        return failure('Failed to delete budget deal.', 500)


def _collect_product_gallery_images(product, variants):
    """Collect deduplicated image paths from a product cover and all its variants."""
    seen = set()
    images = []
    raw_sources = [str(product.icon or '')] + [str(v.icon or '') for v in variants]
    for src in raw_sources:
        for part in src.split(','):
            clean = part.strip()
            if clean and clean not in seen:
                seen.add(clean)
                images.append(clean)
    return images


@api_view(['GET'])
def Admin_Showcase_Get(request):
    """Return curated homepage showcase slots and selectable product images for a MainCategory."""
    try:
        main_id = request.query_params.get('maincategoryid')
        categories = list(MainCategory.objects.all().order_by('id'))
        selected_cat = (
            MainCategory.objects.filter(id=main_id).first()
            if main_id else (next((c for c in categories if (c.maincategoryname or '').lower() == 'women'), None) or (categories[0] if categories else None))
        )
        if not selected_cat:
            return JsonResponse({'status': True, 'maincategoryid': None, 'items': [], 'products': []})

        products = list(
            Product.objects.filter(maincategoryid=selected_cat)
            .select_related('subcategoryid', 'brandid')
            .prefetch_related('productdetails_set')
            .order_by('-id')
        )
        product_data = []
        for prod in products:
            variants = list(prod.productdetails_set.all().order_by('id'))
            color_map = {}
            for v in variants:
                c = (v.color or '').strip() or 'Default'
                if c not in color_map:
                    color_map[c] = {
                        'variant_id': v.id,
                        'color': c,
                        'images': [],
                        'price': v.price,
                        'offerprice': v.offerprice,
                    }
                for img in str(v.icon or '').split(','):
                    clean = img.strip()
                    if clean and clean not in color_map[c]['images']:
                        color_map[c]['images'].append(clean)
            product_data.append({
                'id': prod.id,
                'productname': prod.productname,
                'subcategoryname': prod.subcategoryid.subcategoryname if prod.subcategoryid else '',
                'brandname': prod.brandid.brandname if prod.brandid else '',
                'images': _collect_product_gallery_images(prod, variants),
                'variants': list(color_map.values()),
            })

        showcase_rows = CategoryShowcaseItem.objects.filter(
            maincategoryid=selected_cat, is_active=True
        ).select_related('product', 'variant').order_by('order_index', 'id')

        items = [{
            'id': row.id,
            'product_id': row.product_id,
            'variant_id': row.variant_id,
            'selected_image': row.selected_image,
            'custom_badge': row.custom_badge,
            'custom_title': row.custom_title,
            'order_index': row.order_index,
        } for row in showcase_rows]

        return JsonResponse({
            'status': True,
            'maincategoryid': selected_cat.id,
            'maincategoryname': selected_cat.maincategoryname,
            'items': items,
            'products': product_data,
        })
    except Exception as e:
        logger.exception('Admin_Showcase_Get error: %s', e)
        return failure('Unable to load showcase configuration.', 500)


@api_view(['POST'])
@transaction.atomic
def Admin_Showcase_Save(request):
    """Save curated product + image slots for 'Shop for Women' / 'Shop for Men'."""
    try:
        main_id = request.data.get('maincategoryid')
        main_cat = MainCategory.objects.filter(id=main_id).first()
        if not main_cat:
            return failure('Choose a valid main category.', 400)

        raw_items = request.data.get('items', [])
        if isinstance(raw_items, str):
            import json
            try:
                raw_items = json.loads(raw_items)
            except (ValueError, TypeError):
                return failure('Invalid showcase items payload.', 400)
        if not isinstance(raw_items, list):
            return failure('Showcase items must be a list.', 400)
        if len(raw_items) > 8:
            return failure('You can pin at most 8 showcase items per section.', 400)

        CategoryShowcaseItem.objects.filter(maincategoryid=main_cat).delete()

        created = []
        for idx, entry in enumerate(raw_items):
            if not isinstance(entry, dict) or not entry.get('product_id'):
                continue
            prod = Product.objects.filter(id=entry.get('product_id'), maincategoryid=main_cat).first()
            if not prod:
                return failure(f'Selected product does not belong to {main_cat.maincategoryname}.', 400)
            var_id = entry.get('variant_id')
            variant = ProductDetails.objects.filter(id=var_id, productid=prod).first() if var_id else None
            selected_image = str(entry.get('selected_image') or '').strip()
            custom_badge = str(entry.get('custom_badge') or '').strip()[:70]
            custom_title = str(entry.get('custom_title') or '').strip()[:70]
            row = CategoryShowcaseItem.objects.create(
                maincategoryid=main_cat,
                product=prod,
                variant=variant,
                selected_image=selected_image,
                custom_badge=custom_badge,
                custom_title=custom_title,
                order_index=idx,
                is_active=True,
            )
            created.append(row.id)

        cache.delete('user_home_bootstrap_v1')
        return JsonResponse({
            'status': True,
            'message': f'Updated {main_cat.maincategoryname} homepage showcase ({len(created)} item{"s" if len(created) != 1 else ""}).',
            'count': len(created),
        })
    except Exception as e:
        logger.exception('Admin_Showcase_Save error: %s', e)
        return failure('Failed to save showcase configuration.', 500)


@api_view(['GET'])
def Admin_Explore_Get(request):
    """Return curated homepage 'Explore by Category' slots and selectable images per subcategory."""
    try:
        subcategories = list(MySubCategory.objects.select_related('maincategoryid').all().order_by('id'))
        products = list(Product.objects.prefetch_related('productdetails_set').all().order_by('-id'))
        images_by_sub = {}
        for sub in subcategories:
            imgs = []
            sub_icon = str(sub.icon or '').strip()
            if sub_icon:
                imgs.append(sub_icon)
            images_by_sub[sub.id] = imgs
        for prod in products:
            bucket = images_by_sub.setdefault(prod.subcategoryid_id, [])
            for img in _collect_product_gallery_images(prod, prod.productdetails_set.all().order_by('id')):
                if img not in bucket:
                    bucket.append(img)

        sub_data = [{
            'id': sub.id,
            'subcategoryname': sub.subcategoryname,
            'maincategoryname': sub.maincategoryid.maincategoryname if sub.maincategoryid else '',
            'icon': str(sub.icon or '').strip(),
            'images': images_by_sub.get(sub.id, []),
        } for sub in subcategories]

        rows = ExploreCategoryItem.objects.filter(is_active=True).select_related('subcategory').order_by('order_index', 'id')
        items = [{
            'id': row.id,
            'subcategory_id': row.subcategory_id,
            'selected_image': row.selected_image,
            'custom_title': row.custom_title,
            'order_index': row.order_index,
        } for row in rows]

        return JsonResponse({'status': True, 'items': items, 'subcategories': sub_data})
    except Exception as e:
        logger.exception('Admin_Explore_Get error: %s', e)
        return failure('Unable to load Explore by Category configuration.', 500)


@api_view(['POST'])
@transaction.atomic
def Admin_Explore_Save(request):
    """Save curated subcategory slots for homepage 'Explore by Category'."""
    try:
        raw_items = request.data.get('items', [])
        if isinstance(raw_items, str):
            import json
            try:
                raw_items = json.loads(raw_items)
            except (ValueError, TypeError):
                return failure('Invalid explore category items payload.', 400)
        if not isinstance(raw_items, list):
            return failure('Explore category items must be a list.', 400)
        if len(raw_items) > 12:
            return failure('You can feature at most 12 categories in Explore by Category.', 400)

        ExploreCategoryItem.objects.all().delete()

        created = []
        for idx, entry in enumerate(raw_items):
            if not isinstance(entry, dict) or not entry.get('subcategory_id'):
                continue
            sub = MySubCategory.objects.filter(id=entry.get('subcategory_id')).first()
            if not sub:
                return failure('Selected subcategory does not exist.', 400)
            selected_image = str(entry.get('selected_image') or '').strip()
            custom_title = str(entry.get('custom_title') or '').strip()[:70]
            row = ExploreCategoryItem.objects.create(
                subcategory=sub,
                selected_image=selected_image,
                custom_title=custom_title,
                order_index=idx,
                is_active=True,
            )
            created.append(row.id)

        cache.delete('user_home_bootstrap_v1')
        return JsonResponse({
            'status': True,
            'message': f'Updated Explore by Category ({len(created)} item{"s" if len(created) != 1 else ""}).',
            'count': len(created),
        })
    except Exception as e:
        logger.exception('Admin_Explore_Save error: %s', e)
        return failure('Failed to save Explore by Category configuration.', 500)


@api_view(['POST'])
def Admin_Explore_Upload_Image(request):
    """Upload and optimize a cover image directly from Showcase Manager."""
    try:
        upload = request.FILES.get('icon') or request.FILES.get('image')
        if not upload:
            return failure('Please select an image file to upload.', 400)
        from .upload_security import validate_uploaded_image, prepare_stored_image
        errors = validate_uploaded_image(upload)
        if errors:
            return failure(errors[0], 400)
        stored = prepare_stored_image(upload, fallback_ext='.webp', max_dimension=1600, quality=88)
        saved_path = default_storage.save('static/' + stored.name, stored)
        return JsonResponse({'status': True, 'path': saved_path})
    except Exception as e:
        logger.exception('Admin_Explore_Upload_Image error: %s', e)
        return failure('Failed to upload cover image.', 500)


@api_view(['GET'])
def Admin_Catalog_Export(request):
    """Export all products and variants (with embedded thumbnails in .xlsx or clickable URLs in .csv)."""
    try:
        from .catalog_export import export_catalog_csv, export_catalog_xlsx
        fmt = str(request.query_params.get('export_type') or request.query_params.get('file_type') or 'xlsx').strip().lower()
        if fmt not in ('xlsx', 'csv'):
            return failure('Export type must be xlsx or csv.', 400)

        origin_header = request.headers.get('Origin') or request.query_params.get('origin') or ''
        if origin_header.startswith(('http://', 'https://')):
            media_origin = origin_header.rstrip('/')
        else:
            media_origin = request.build_absolute_uri('/').rstrip('/')

        stamp = timezone.now().strftime('%Y%m%d_%H%M')
        if fmt == 'csv':
            payload = export_catalog_csv(media_origin)
            response = HttpResponse(payload, content_type='text/csv; charset=utf-8')
            filename = f'doordrape-catalog-{stamp}.csv'
        else:
            payload = export_catalog_xlsx(media_origin)
            response = HttpResponse(
                payload,
                content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            )
            filename = f'doordrape-catalog-{stamp}.xlsx'

        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        response['Access-Control-Expose-Headers'] = 'Content-Disposition'
        response['Cache-Control'] = 'no-store'
        return response
    except Exception as e:
        logger.exception('Admin_Catalog_Export error: %s', e)
        return failure('Failed to export catalog.', 500)


@api_view(['GET'])
@query_errors
def Admin_Users_List(request):
    """List registered customers with saved address and order counts for the admin panel."""
    rows = SignUp.objects.all().order_by('fname', 'mobileno')
    query = request.GET.get('q', '').strip()
    if len(query) > 120:
        raise ValueError('search')
    if query:
        rows = rows.filter(
            Q(mobileno__icontains=query) |
            Q(fname__icontains=query) |
            Q(lname__icontains=query) |
            Q(emailid__icontains=query)
        )

    total = rows.count()
    selected, number, size = page(request, rows)
    mobiles = [row.mobileno for row in selected]

    addresses_by_mobile = {}
    for addr in UserAddress.objects.filter(mobileno_id__in=mobiles).order_by('-id'):
        addresses_by_mobile.setdefault(addr.mobileno_id, []).append({
            'id': addr.id,
            'address': addr.address,
            'city': addr.city,
            'country': addr.country,
            'postcode': addr.postcode,
            'address_type': addr.address_type,
        })

    orders_by_mobile = {
        row['mobileno']: {
            'orders_count': row['orders_count'],
            'last_order_at': row['last_order_at'].isoformat() if row['last_order_at'] else None,
        }
        for row in TryOrder.objects.filter(mobileno__in=mobiles)
        .values('mobileno')
        .annotate(orders_count=Count('id'), last_order_at=Max('created_at'))
    }

    data = []
    for user in selected:
        addrs = addresses_by_mobile.get(user.mobileno, [])
        order_meta = orders_by_mobile.get(user.mobileno, {'orders_count': 0, 'last_order_at': None})
        data.append({
            'mobileno': user.mobileno,
            'fname': user.fname,
            'lname': user.lname,
            'emailid': user.emailid or '',
            'addresses_count': len(addrs),
            'addresses': addrs,
            'orders_count': order_meta['orders_count'],
            'last_order_at': order_meta['last_order_at'],
        })

    total_all = SignUp.objects.count()
    summary = {
        'total_users': total_all,
        'with_email': SignUp.objects.exclude(emailid__isnull=True).exclude(emailid='').count(),
        'with_addresses': UserAddress.objects.values('mobileno').distinct().count(),
        'with_orders': TryOrder.objects.values('mobileno').distinct().count(),
    }

    return JsonResponse({
        'status': True,
        'data': data,
        'summary': summary,
        'total': total,
        'page': number,
        'page_size': size,
    })


@api_view(['POST'])
@transaction.atomic
def Admin_User_Save(request):
    """Create or update a registered customer record (and optional address) in backend DB."""
    data = request.data
    mobile = re.sub(r'\D', '', str(data.get('mobileno') or '').strip())
    if len(mobile) == 11 and mobile.startswith('0'):
        mobile = mobile[1:]
    elif len(mobile) == 12 and mobile.startswith('91'):
        mobile = mobile[2:]

    if not re.fullmatch(r'[6-9][0-9]{9}', mobile):
        return failure('Enter a valid 10-digit Indian mobile number.', 400)

    fname = str(data.get('fname') or '').strip()
    lname = str(data.get('lname') or '').strip()
    raw_email = str(data.get('emailid') or '').strip().lower()
    clean_email = raw_email or None
    password = str(data.get('password') or '')
    is_edit = bool(data.get('is_edit'))

    if not fname:
        return failure('First name is required.', 400)

    existing = SignUp.objects.select_for_update().filter(mobileno=mobile).first()
    if not existing and is_edit:
        return failure('Customer account not found.', 404)
    if existing and not is_edit and data.get('is_edit') is False:
        return failure('A customer with this mobile number already exists.', 409)

    if clean_email:
        email_conflict = SignUp.objects.filter(emailid__iexact=clean_email)
        if existing:
            email_conflict = email_conflict.exclude(pk=existing.pk)
        if email_conflict.exists():
            return JsonResponse({
                'status': False,
                'message': 'An account with this email address already exists.',
                'errors': {'emailid': 'An account with this email address already exists.'},
            }, status=409)

    if not existing and not password:
        return JsonResponse({
            'status': False,
            'message': 'Password is required when creating a new customer.',
            'errors': {'password': 'Password is required for a new user.'},
        }, status=400)

    if password:
        if len(password) < 8 or password.isdigit():
            return JsonResponse({
                'status': False,
                'message': 'Use at least 8 characters and avoid a numeric-only password.',
                'errors': {'password': 'Use at least 8 characters; avoid a numeric-only password.'},
            }, status=400)
        try:
            validate_password(password)
        except ValidationError as exc:
            msg = ' '.join(exc.messages)
            return JsonResponse({
                'status': False,
                'message': msg,
                'errors': {'password': msg},
            }, status=400)

    if existing:
        existing.fname = fname
        existing.lname = lname
        existing.emailid = clean_email
        if password:
            existing.password = make_password(password)
        existing.save()
        account = existing
        created = False
    else:
        account = SignUp.objects.create(
            mobileno=mobile,
            fname=fname,
            lname=lname,
            emailid=clean_email,
            password=make_password(password),
        )
        created = True

    get_user_model().objects.update_or_create(
        username=mobile,
        defaults={
            'first_name': account.fname,
            'last_name': account.lname,
            'email': account.emailid or '',
            'password': account.password,
        },
    )

    address_text = str(data.get('address') or '').strip()
    city = str(data.get('city') or '').strip()
    postcode = str(data.get('postcode') or '').strip()
    country = str(data.get('country') or 'India').strip() or 'India'
    address_type = str(data.get('address_type') or 'Residential').strip() or 'Residential'
    if address_text and city and postcode:
        UserAddress.objects.create(
            mobileno=account,
            address=address_text,
            city=city,
            country=country,
            postcode=postcode,
            address_type=address_type,
        )

    return JsonResponse({
        'status': True,
        'created': created,
        'message': 'Customer created and saved to backend.' if created else 'Customer details saved to backend.',
        'data': {
            'mobileno': account.mobileno,
            'fname': account.fname,
            'lname': account.lname,
            'emailid': account.emailid or '',
        },
    })
