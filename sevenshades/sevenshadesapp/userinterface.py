import logging
from django.core.cache import cache
from django.core.files.storage import default_storage
from django.db.models import Prefetch
from django.shortcuts import render
from django.http.response import JsonResponse
from rest_framework.parsers import JSONParser
from rest_framework import status
from sevenshadesapp.models import MainCategory,MySubCategory,Brands,Product,Banner,ProductDetails,BudgetDeal,CategoryShowcaseItem,ExploreCategoryItem
from sevenshadesapp.serializer import MainCategorySerializer,MySubCategorySerializer,MySubCategoryGetSerializer,BrandsSerializer,ProductGetSerializer,BannerSerializer,ProductDetailsGetSerializer
from rest_framework.decorators import api_view

logger = logging.getLogger(__name__)
HOME_BOOTSTRAP_CACHE_KEY = 'user_home_bootstrap_v1'
CATALOG_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=120'


def _cached_json(payload, **kwargs):
    response = JsonResponse(payload, **kwargs)
    response['Cache-Control'] = CATALOG_CACHE_CONTROL
    return response


@api_view(['GET','POST','DELETE'])
def User_MainCategory_List(request):
     try:
          if request.method=='GET':
               maincategory_list=MainCategory.objects.all()
               maincategory_serializer_list=MainCategorySerializer(maincategory_list,many=True)
               return JsonResponse({"data":maincategory_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in User_MainCategory_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
               
@api_view(['GET','POST','DELETE'])
def user_mysubcategory_list_by_maincategoryid(request):
     try:
          if request.method=='POST':
               from .mysubcategory_views import subcategories_for_maincategory
               maincategoryid=request.data['maincategoryid']
               mysubcategory_list=subcategories_for_maincategory(maincategoryid)
               mysubcategory_serializer_list=MySubCategoryGetSerializer(mysubcategory_list,many=True)
               return JsonResponse({"data":mysubcategory_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in user_mysubcategory_list_by_maincategoryid: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
     


@api_view(['GET','POST'])
def Brands_List(request):
     try:
          if request.method=='POST':
               sid=request.data.get('subcategoryid')
               mid=request.data.get('maincategoryid')
               if sid and mid:
                   brand_ids=Product.objects.filter(subcategoryid_id=sid, maincategoryid_id=mid).values('brandid_id')
                   brand_list=Brands.objects.filter(pk__in=brand_ids).order_by('pk')
                   finalresult=BrandsSerializer(brand_list,many=True).data
                   return JsonResponse({"data":finalresult, "status":True})
               else:
                   brand_list=Brands.objects.all()
                   brand_serializer_list=BrandsSerializer(brand_list,many=True)
                   return JsonResponse({"data":brand_serializer_list.data, "status":True})
          elif request.method=='GET':
               brand_list=Brands.objects.all()
               brand_serializer_list=BrandsSerializer(brand_list,many=True)
               return JsonResponse({"data":brand_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in Brands_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
     
def fetchData(field,data):
     data=list(data)
     result={}
     for row in data:
          mydata=dict(row)
          record=(dict(mydata[field]))
          result[record['id']]=record
     finalresult=list(result.values())
     return(finalresult)


   
@api_view(['GET','POST','DELETE'])
def Banner_List(request):
     try:
          if request.method=='GET':
               banner_list=Banner.objects.all()
               banner_serializer_list=BannerSerializer(banner_list,many=True)
               if not banner_serializer_list.data:
                    return JsonResponse({"data":[],"status":False,"message":"No banners found"},safe=False)
               return JsonResponse({"data":banner_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in Banner_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
     

@api_view(['GET','POST','DELETE'])
def Subcategory_List(request):
     try:
          if request.method=='GET':
         
               mysubcategory_list=MySubCategory.objects.all()
               mysubcategory_serializer_list=MySubCategorySerializer(mysubcategory_list,many=True)
               return JsonResponse({"data":mysubcategory_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in Subcategory_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
     
@api_view(['GET','POST','DELETE'])
def Category_List(request):
     try:
          if request.method=='GET':
         
               maincategory_list=MainCategory.objects.all()
               maincategory_serializer_list=MainCategorySerializer(maincategory_list,many=True)
               return JsonResponse({"data":maincategory_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in Category_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
     

@api_view(['GET','POST','DELETE'])
def MainCategory_List(request):
     try:
          if request.method=='GET':
         
               maincategory_list=MainCategory.objects.all()
               maincategory_serializer_list=MainCategorySerializer(maincategory_list,many=True)
               return JsonResponse({"data":maincategory_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in MainCategory_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)
     

def serialize_flipkart_color_listings(products_qs, limit=None):
     from sevenshadesapp.serializer import MainCategorySerializer, MySubCategorySerializer, BrandsSerializer
     listings = []
     products = products_qs.select_related('maincategoryid', 'subcategoryid', 'brandid').prefetch_related('productdetails_set')
     if limit:
          products = products[:limit]
     for prod in products:
          variants = list(prod.productdetails_set.all())
          cat_data = MainCategorySerializer(prod.maincategoryid).data if prod.maincategoryid else None
          sub_data = MySubCategorySerializer(prod.subcategoryid).data if prod.subcategoryid else None
          brand_data = BrandsSerializer(prod.brandid).data if prod.brandid else None

          if not variants:
               single_icon = str(prod.icon)
               listings.append({
                    'id': prod.id,
                    'listing_id': f"{prod.id}_default",
                    'productname': prod.productname,
                    'display_title': prod.productname,
                    'color': '',
                    'description': prod.description,
                    'icon': single_icon,
                    'images': [single_icon] if single_icon else [],
                    'min_price': 0,
                    'min_offerprice': 0,
                    'available_sizes': [],
                    'all_sizes': [],
                    'is_available': False,
                    'variants_count': 0,
                    'avg_rating': 0.0,
                    'total_reviews': 0,
                    'brandname': prod.brandid.brandname if prod.brandid else '',
                    'categoryname': prod.maincategoryid.maincategoryname if prod.maincategoryid else '',
                    'maincategoryid': cat_data,
                    'subcategoryid': sub_data,
                    'brandid': brand_data,
               })
               continue

          colors_map = {}
          for var in variants:
               c = var.color.strip() if var.color else 'Default'
               if c not in colors_map:
                    colors_map[c] = []
               colors_map[c].append(var)

          for color_name, color_variants in colors_map.items():
               color_images = []
               seen_imgs = set()
               for v in color_variants:
                    if not v.icon:
                         continue
                    for raw_img in str(v.icon).split(','):
                         clean_img = raw_img.strip()
                         if clean_img and clean_img not in seen_imgs:
                              seen_imgs.add(clean_img)
                              color_images.append(clean_img)
                              if len(color_images) >= 4:
                                   break
                    if len(color_images) >= 4:
                         break
               first_icon = color_images[0] if color_images else str(prod.icon)
               if not color_images and first_icon:
                    color_images = [first_icon]

               prices = [v.price for v in color_variants if v.price > 0]
               offerprices = [v.offerprice for v in color_variants if 0 < v.offerprice <= v.price]

               min_p = min(prices) if prices else 0
               min_op = min(offerprices) if offerprices else 0

               in_stock_sizes = [v.size for v in color_variants if v.qty > 0 and v.size]
               all_sizes = [{'size': v.size, 'in_stock': v.qty > 0} for v in color_variants if v.size]
               is_avail = any(v.qty > 0 for v in color_variants)

               reviewed = [v for v in color_variants if v.total_reviews > 0]
               avg_r = round(sum(v.avg_rating for v in reviewed) / len(reviewed), 1) if reviewed else 0.0
               tot_rev = sum(v.total_reviews for v in color_variants)

               display_title = f"{prod.productname} ({color_name})" if color_name and color_name != 'Default' else prod.productname

               listings.append({
                    'id': prod.id,
                    'listing_id': f"{prod.id}_{color_name}",
                    'productname': prod.productname,
                    'display_title': display_title,
                    'color': color_name if color_name != 'Default' else '',
                    'description': prod.description,
                    'icon': first_icon,
                    'images': color_images,
                    'min_price': min_p,
                    'min_offerprice': min_op,
                    'available_sizes': in_stock_sizes,
                    'all_sizes': all_sizes,
                    'is_available': is_avail,
                    'variants_count': len(color_variants),
                    'avg_rating': avg_r,
                    'total_reviews': tot_rev,
                    'brandname': prod.brandid.brandname if prod.brandid else '',
                    'categoryname': prod.maincategoryid.maincategoryname if prod.maincategoryid else '',
                    'maincategoryid': cat_data,
                    'subcategoryid': sub_data,
                    'brandid': brand_data,
               })

     return listings

def get_maincategory_showcase_listings(maincategoryid, limit=8, curated_only=False):
     """Return curated showcase listings first (with admin-selected image/title/badge).
     When `curated_only` is True (used by the homepage), only admin-pinned items are returned.
     Otherwise fills up to `limit` with separate colour-variant cards (Flipkart style).
     """
     curated_rows = list(
          CategoryShowcaseItem.objects.filter(maincategoryid=maincategoryid, is_active=True)
          .select_related('product', 'variant')
          .order_by('order_index', 'id')
     )
     listings = []
     used_listing_keys = set()

     if curated_rows:
          curated_prod_ids = [r.product_id for r in curated_rows]
          serialized = serialize_flipkart_color_listings(Product.objects.filter(pk__in=curated_prod_ids))
          by_product = {}
          for entry in serialized:
               by_product.setdefault(entry['id'], []).append(entry)

          for row in curated_rows:
               candidates = by_product.get(row.product_id) or []
               if not candidates:
                    continue
               chosen = candidates[0]
               if row.variant_id and row.variant:
                    target_color = (row.variant.color or '').strip().lower()
                    chosen = next((c for c in candidates if (c.get('color') or '').strip().lower() == target_color), chosen)
               card = dict(chosen)
               if row.selected_image:
                    card['icon'] = row.selected_image
                    card['showcase_image'] = row.selected_image
                    existing = [img for img in (card.get('images') or []) if img != row.selected_image]
                    card['images'] = [row.selected_image, *existing][:4]
               if row.custom_badge:
                    card['custom_badge'] = row.custom_badge
               if row.custom_title:
                    card['custom_title'] = row.custom_title
               listings.append(card)
               used_listing_keys.add((row.product_id, (card.get('color') or '').strip().lower()))
               if limit and len(listings) >= limit:
                    return listings[:limit]

     if curated_only:
          return listings[:limit] if limit else listings

     remaining = (limit - len(listings)) if limit else None
     if remaining is None or remaining > 0:
          extra_qs = Product.objects.filter(maincategoryid=maincategoryid).order_by('-pk')
          for entry in serialize_flipkart_color_listings(extra_qs, limit=limit):
               key = (entry['id'], (entry.get('color') or '').strip().lower())
               if key in used_listing_keys:
                    continue
               used_listing_keys.add(key)
               listings.append(entry)
               if limit and len(listings) >= limit:
                    break
     return listings


@api_view(['GET','POST','DELETE'])
def User_Products_Maincategory(request):
     try:
          if request.method in ('GET', 'POST'):
               maincategoryid = request.query_params.get('maincategoryid') if request.method == 'GET' else request.data.get('maincategoryid')
               limit = request.query_params.get('limit') if request.method == 'GET' else request.data.get('limit')
               raw_curated = request.query_params.get('curated_only') if request.method == 'GET' else request.data.get('curated_only')
               curated_only = str(raw_curated or '').strip().lower() in ('1', 'true', 'yes')
               if not maincategoryid:
                    return JsonResponse({"data": [], "status": False}, safe=False)
               try:
                    if limit in (None, ''):
                         limit_num = None
                    else:
                         limit_num = int(limit)
                         if limit_num <= 0:
                              limit_num = 6
               except (ValueError, TypeError):
                    limit_num = 6
               data = get_maincategory_showcase_listings(maincategoryid, limit=limit_num, curated_only=curated_only)
               return _cached_json({"data": data, "status": True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in User_Products_Maincategory: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)

     

@api_view(['GET','POST','DELETE'])
def User_ProductsDetails_By_Id(request):
     try:
          if request.method == 'GET':
               productid = request.query_params.get('productid')
          elif request.method == 'POST':
               productid = request.data.get('productid')
          else:
               return JsonResponse({"data":[],"status":False},safe=False)

          if not productid or not str(productid).isdigit():
               return JsonResponse({"data":[],"status":False},safe=False)

          pid = int(productid)
          cache_key = f"product_details_{pid}"
          cached = cache.get(cache_key)
          if cached is not None:
               return _cached_json({"data": cached, "status": True})

          productdetails_list = ProductDetails.objects.filter(productid_id=pid).select_related(
              'maincategoryid', 'subcategoryid', 'brandid', 'productid'
          )
          productdetails_serializer_list = ProductDetailsGetSerializer(productdetails_list, many=True)
          data = productdetails_serializer_list.data
          cache.set(cache_key, data, timeout=300)
          return _cached_json({"data": data, "status": True})
     except Exception as e:
          logger.exception('Error in User_ProductsDetails_By_Id: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)


@api_view(['GET'])
def User_Product_List(request):
     try:
          from time import perf_counter
          started = perf_counter()
          product_list = Product.objects.order_by('pk')
          for field in ('maincategoryid', 'subcategoryid', 'brandid'):
               value = request.query_params.get(field)
               if value:
                    if not value.isdigit() or int(value) < 1:
                         return JsonResponse({'status': False, 'message': 'Invalid collection filter.'}, status=400)
                    product_list = product_list.filter(**{field: int(value)})
          pagination = {}
          if 'page' in request.query_params:
               try:
                    page = int(request.query_params['page'])
                    size = int(request.query_params.get('page_size', 12))
                    if page < 1 or size < 1 or size > 24:
                         raise ValueError()
               except (ValueError, TypeError):
                    return JsonResponse({'status': False, 'message': 'Invalid page or page size (1-24).'}, status=400)
               # Fetch one extra ID to determine continuation without COUNT or loading all variants.
               offset = (page - 1) * size
               ids = list(product_list.values_list('pk', flat=True)[offset:offset + size + 1])
               pagination = {'next_page': page + 1 if len(ids) > size else None, 'page': page}
               product_list = product_list.filter(pk__in=ids[:size])
          data = serialize_flipkart_color_listings(product_list)
          response = _cached_json({'data': data, 'status': True, **pagination})
          response['Server-Timing'] = f'catalog;dur={(perf_counter() - started) * 1000:.1f}'
          return response
     except Exception as e:
          logger.exception('Error in User_Product_List: %s', e)
          return JsonResponse({"data": [], "status": False}, safe=False)


def get_deal_effective_products(deal):
    """
    Returns queryset of Product objects active in a BudgetDeal.
    Supports auto (by default price <= max_price, or all if no max_price) and custom selection,
    respecting excluded_product_ids and included_product_ids.
    """
    base_qs = Product.objects.all().select_related('maincategoryid', 'subcategoryid', 'brandid').prefetch_related('productdetails_set')
    if deal.subcategoryid_id:
        base_qs = base_qs.filter(subcategoryid=deal.subcategoryid_id)
    elif deal.maincategoryid_id:
        base_qs = base_qs.filter(maincategoryid=deal.maincategoryid_id)

    included_ids = set(deal.included_product_ids or [])
    excluded_ids = set(deal.excluded_product_ids or [])

    if deal.selection_mode == 'custom':
        if not included_ids:
            return Product.objects.none()
        return Product.objects.filter(id__in=included_ids).select_related('maincategoryid', 'subcategoryid', 'brandid').prefetch_related('productdetails_set')

    eligible_ids = []
    for prod in base_qs:
        p_id = prod.id
        if p_id in excluded_ids:
            continue
        if p_id in included_ids:
            eligible_ids.append(p_id)
            continue

        vars = prod.productdetails_set.all()
        offerprices = [v.offerprice for v in vars if 0 < v.offerprice <= v.price]
        prices = [v.price for v in vars if v.price > 0]
        min_op = min(offerprices) if offerprices else 0
        min_p = min(prices) if prices else 0
        eff = min_op if min_op > 0 else min_p

        if eff > 0:
            if deal.max_price is None or deal.max_price <= 0:
                eligible_ids.append(p_id)
            elif eff <= deal.max_price:
                eligible_ids.append(p_id)

    for inc_id in included_ids:
        if inc_id not in eligible_ids and inc_id not in excluded_ids:
            eligible_ids.append(inc_id)

    return Product.objects.filter(id__in=eligible_ids).select_related('maincategoryid', 'subcategoryid', 'brandid').prefetch_related('productdetails_set')


def _get_budget_bazaar_list_data():
    deals = list(
        BudgetDeal.objects.filter(is_active=True)
        .select_related('maincategoryid', 'subcategoryid')
        .order_by('order_index', 'id')
    )
    if not deals:
        return []

    # Load product pricing once across all deals to avoid N+1 per-deal scans.
    prod_rows = list(
        Product.objects.only('id', 'maincategoryid_id', 'subcategoryid_id')
        .prefetch_related(Prefetch(
            'productdetails_set',
            queryset=ProductDetails.objects.only('id', 'productid_id', 'price', 'offerprice'),
        ))
    )
    prod_meta = {}
    for p in prod_rows:
        variants = p.productdetails_set.all()
        offerprices = [v.offerprice for v in variants if 0 < v.offerprice <= v.price]
        prices = [v.price for v in variants if v.price > 0]
        eff = min(offerprices) if offerprices else (min(prices) if prices else 0)
        prod_meta[p.id] = (p.maincategoryid_id, p.subcategoryid_id, eff)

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

        included_ids = set(d.included_product_ids or [])
        excluded_ids = set(d.excluded_product_ids or [])
        if d.selection_mode == 'custom':
            prod_count = sum(1 for pid in included_ids if pid in prod_meta)
        else:
            matched_ids = set()
            for pid, (m_id, s_id, eff) in prod_meta.items():
                if pid in excluded_ids:
                    continue
                if d.subcategoryid_id and s_id != d.subcategoryid_id:
                    continue
                if not d.subcategoryid_id and d.maincategoryid_id and m_id != d.maincategoryid_id:
                    continue
                if pid in included_ids or (eff > 0 and (d.max_price is None or d.max_price <= 0 or eff <= d.max_price)):
                    matched_ids.add(pid)
            for inc_id in included_ids:
                if inc_id not in excluded_ids and inc_id in prod_meta:
                    matched_ids.add(inc_id)
            prod_count = len(matched_ids)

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
            'selection_mode': d.selection_mode,
            'product_count': prod_count,
        })
    return data


@api_view(['GET'])
def User_Budget_Bazaar_List(request):
    try:
        return _cached_json({'data': _get_budget_bazaar_list_data(), 'status': True})
    except Exception as e:
        logger.exception('Error in User_Budget_Bazaar_List: %s', e)
        return JsonResponse({'data': [], 'status': False}, safe=False)


def _get_curated_explore_categories():
    """Return ONLY admin-curated subcategories for homepage 'Explore by Category'."""
    rows = (
        ExploreCategoryItem.objects.filter(is_active=True)
        .select_related('subcategory', 'subcategory__maincategoryid')
        .order_by('order_index', 'id')
    )
    items = []
    for row in rows:
        sub = row.subcategory
        if not sub:
            continue
        items.append({
            'id': sub.id,
            'subcategoryname': row.custom_title or sub.subcategoryname,
            'icon': row.selected_image or str(sub.icon or ''),
            'maincategoryid': sub.maincategoryid_id,
            'categoryname': sub.maincategoryid.maincategoryname if sub.maincategoryid else '',
        })
    return items


@api_view(['GET'])
def User_Home_Bootstrap(request):
    """Single cached payload for homepage banners, categories, showcase collections, and deals."""
    try:
        cached = cache.get(HOME_BOOTSTRAP_CACHE_KEY)
        if cached is not None:
            return _cached_json(cached)

        banners = BannerSerializer(Banner.objects.all(), many=True).data
        subcategories = MySubCategorySerializer(MySubCategory.objects.all(), many=True).data
        maincategories = MainCategorySerializer(MainCategory.objects.all(), many=True).data
        explore_categories = _get_curated_explore_categories()

        men_cat = next((c for c in maincategories if (c.get('maincategoryname') or '').lower() == 'men'), None)
        women_cat = next((c for c in maincategories if (c.get('maincategoryname') or '').lower() == 'women'), None)

        men_products = get_maincategory_showcase_listings(men_cat['id'], limit=8, curated_only=True) if men_cat else []
        women_products = get_maincategory_showcase_listings(women_cat['id'], limit=8, curated_only=True) if women_cat else []
        budget_deals = _get_budget_bazaar_list_data()

        payload = {
            'status': True,
            'banners': banners,
            'subcategories': subcategories,
            'explore_categories': explore_categories,
            'maincategories': maincategories,
            'men_products': men_products,
            'women_products': women_products,
            'budget_deals': budget_deals,
        }
        cache.set(HOME_BOOTSTRAP_CACHE_KEY, payload, timeout=60)
        return _cached_json(payload)
    except Exception as e:
        logger.exception('Error in User_Home_Bootstrap: %s', e)
        return JsonResponse({'status': False, 'message': 'Unable to load homepage collections.'}, status=500)


@api_view(['GET'])
def User_Budget_Bazaar_Products(request):
    """
    Returns color listings for a specific BudgetDeal or price-filtered collection.
    Supports deal_id with admin-curated product inclusions/exclusions, or fallback query params.
    """
    try:
        deal_id = request.query_params.get('deal_id') or request.query_params.get('id')
        deal = None
        if deal_id:
            deal = BudgetDeal.objects.filter(id=deal_id, is_active=True).first()

        if deal:
            products_qs = get_deal_effective_products(deal)
            listings = serialize_flipkart_color_listings(products_qs)
            deal_data = {
                'id': deal.id,
                'title': deal.title,
                'price_tag': deal.price_tag,
                'max_price': deal.max_price,
                'tier_color': deal.tier_color,
                'selection_mode': deal.selection_mode,
            }
            return JsonResponse({'status': True, 'deal': deal_data, 'data': listings, 'count': len(listings)})

        # Fallback if no deal_id: filter by max_price, subcategoryid, maincategoryid
        max_p = request.query_params.get('max_price') or request.query_params.get('maxPrice')
        sub_id = request.query_params.get('subcategoryid') or request.query_params.get('id')
        main_id = request.query_params.get('maincategoryid') or request.query_params.get('category')

        qs = Product.objects.all().select_related('maincategoryid', 'subcategoryid', 'brandid').prefetch_related('productdetails_set')
        if sub_id:
            qs = qs.filter(subcategoryid=sub_id)
        elif main_id:
            qs = qs.filter(maincategoryid=main_id)

        try:
            max_price_num = int(max_p) if max_p else None
        except (ValueError, TypeError):
            max_price_num = None

        if max_price_num and max_price_num > 0:
            filtered_ids = []
            for p in qs:
                vars = p.productdetails_set.all()
                offerprices = [v.offerprice for v in vars if 0 < v.offerprice <= v.price]
                prices = [v.price for v in vars if v.price > 0]
                min_op = min(offerprices) if offerprices else 0
                min_p = min(prices) if prices else 0
                eff = min_op if min_op > 0 else min_p
                if eff > 0 and eff <= max_price_num:
                    filtered_ids.append(p.id)
            qs = qs.filter(id__in=filtered_ids)

        listings = serialize_flipkart_color_listings(qs)
        return JsonResponse({'status': True, 'deal': None, 'data': listings, 'count': len(listings)})
    except Exception as e:
        logger.exception('Error in User_Budget_Bazaar_Products: %s', e)
        return JsonResponse({'status': False, 'data': [], 'message': str(e)}, status=500)


@api_view(['GET', 'POST'])
def User_Search_Products(request):
    """Public debounced catalog search across products, categories, subcategories, and brands."""
    try:
        q = request.GET.get('q', '') or request.GET.get('search', '') or request.GET.get('query', '')
        if not q and request.method == 'POST':
            data = request.data if isinstance(request.data, dict) else {}
            q = data.get('q', '') or data.get('search', '') or data.get('query', '')
        q = str(q or '').strip()

        if not q:
            return JsonResponse({'status': True, 'data': [], 'query': '', 'count': 0})

        from django.db.models import Q
        import re
        # 1. Search products (by hidden keywords + name, description, brand, category, subcategory)
        phrase_q = (
            Q(productname__icontains=q) |
            Q(description__icontains=q) |
            Q(keywords__icontains=q) |
            Q(brandid__brandname__icontains=q) |
            Q(subcategoryid__subcategoryname__icontains=q) |
            Q(maincategoryid__maincategoryname__icontains=q)
        )
        tokens = [t for t in re.split(r'\s+', q) if len(t) >= 2]
        if len(tokens) > 1:
            token_q = Q()
            for tok in tokens[:6]:
                token_q &= (
                    Q(productname__icontains=tok) |
                    Q(description__icontains=tok) |
                    Q(keywords__icontains=tok) |
                    Q(brandid__brandname__icontains=tok) |
                    Q(subcategoryid__subcategoryname__icontains=tok) |
                    Q(maincategoryid__maincategoryname__icontains=tok)
                )
            combined_q = phrase_q | token_q
        else:
            combined_q = phrase_q
        products_qs = Product.objects.filter(combined_q).distinct()[:25]
        product_listings = serialize_flipkart_color_listings(products_qs)
        for p in product_listings:
            p['type'] = 'product'

        # 2. Search subcategories
        subcats = MySubCategory.objects.filter(subcategoryname__icontains=q)[:10]
        subcat_data = [{**item, 'type': 'subcategory'} for item in MySubCategorySerializer(subcats, many=True).data]

        # 3. Search main categories
        maincats = MainCategory.objects.filter(maincategoryname__icontains=q)[:5]
        maincat_data = [{**item, 'type': 'maincategory'} for item in MainCategorySerializer(maincats, many=True).data]

        # 4. Search brands
        brands = Brands.objects.filter(brandname__icontains=q)[:10]
        brand_data = [{**item, 'type': 'brand'} for item in BrandsSerializer(brands, many=True).data]

        combined = subcat_data + maincat_data + brand_data + product_listings
        return JsonResponse({'status': True, 'data': combined, 'query': q, 'count': len(combined)})
    except Exception as e:
        logger.exception('Error in User_Search_Products: %s', e)
        return JsonResponse({'status': False, 'data': [], 'message': str(e), 'query': q}, safe=False)
