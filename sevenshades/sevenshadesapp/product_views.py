from django.core.cache import cache
from django.db import transaction
from django.db.models import F, Avg, Count, Prefetch
from django.http import JsonResponse
from rest_framework.decorators import api_view
from .models import MySubCategory, Product, ProductDetails, TryOrderItem
from .serializer import MySubCategoryGetSerializer, ProductSerializer, ProductGetSerializer
from .security import failure


def save_product(request, instance=None, image_only=False):
    from .upload_security import sanitize_filename, prepare_stored_image
    fields = ['icon'] if image_only else ['maincategoryid','subcategoryid','brandid','productname','description','keywords','shopkeeper']
    if instance is None: fields.append('icon')
    raw_icon = request.FILES.get('icon') or request.data.get('icon')
    if hasattr(raw_icon, 'name') and hasattr(raw_icon, 'read'):
        raw_icon = prepare_stored_image(raw_icon, fallback_ext='.webp', max_dimension=1600, quality=88)
    elif hasattr(raw_icon, 'name'):
        raw_icon.name = sanitize_filename(raw_icon.name, fallback_ext='.webp')
    payload = {}
    for key in fields:
        if key == 'icon':
            payload[key] = raw_icon
        elif key == 'keywords':
            raw_kw = request.data.get('keywords')
            if raw_kw is not None:
                payload[key] = str(raw_kw).strip()
            elif instance is None:
                payload[key] = ''
        elif key == 'shopkeeper':
            raw_shop = request.data.get('shopkeeper')
            if raw_shop is not None:
                payload[key] = str(raw_shop).strip() or None
        else:
            payload[key] = request.data.get(key)
    serializer = ProductSerializer(instance, data=payload, partial=image_only or instance is not None)
    if not serializer.is_valid():
        return JsonResponse({'status':False,'message':'Check the product fields.','errors':serializer.errors},status=400)
    saved = serializer.save()
    if instance is None and not str(saved.keywords or '').strip():
        from .keyword_helper import generate_product_keywords
        auto_kw = generate_product_keywords(
            product_name=saved.productname,
            description=saved.description,
            category_name=saved.maincategoryid.maincategoryname if saved.maincategoryid else '',
            subcategory_name=saved.subcategoryid.subcategoryname if saved.subcategoryid else '',
            brand_name=saved.brandid.brandname if saved.brandid else '',
        )
        if auto_kw:
            Product.objects.filter(pk=saved.pk).update(keywords=auto_kw)
            saved.keywords = auto_kw
    cache.delete('user_home_bootstrap_v1')
    return JsonResponse({
        'status': True,
        'message': 'Product saved successfully.',
        'id': saved.pk,
        'product': ProductGetSerializer(saved, context={'include_shop': True}).data,
    })

@api_view(['POST'])
def Product_Submit(request):
    return save_product(request)

@api_view(['POST'])
def mysubcategory_list_by_maincategoryid(request):
    from .mysubcategory_views import subcategories_for_maincategory
    rows=subcategories_for_maincategory(request.data.get('maincategoryid'))
    return JsonResponse({'status':True,'data':MySubCategoryGetSerializer(rows,many=True).data})

def catalog_products():
    # Aggregate once rather than issuing six queries for every product.
    return Product.objects.select_related('maincategoryid', 'subcategoryid', 'brandid', 'shopkeeper').annotate(
        catalog_variant_count=Count('productdetails', distinct=True),
        catalog_review_count=Count('productdetails__productreview', distinct=True),
        catalog_avg_rating=Avg('productdetails__productreview__rating'),
    ).prefetch_related(Prefetch(
        'productdetails_set',
        queryset=ProductDetails.objects.filter(qty__gt=0).only('id', 'productid', 'price', 'offerprice'),
        to_attr='catalog_available_variants',
    )).order_by('-pk')


@api_view(['GET'])
def Product_List(request):
    rows=catalog_products()
    return JsonResponse({'status':True,'data':ProductGetSerializer(rows,many=True,context={'include_shop': True}).data})

@api_view(['POST'])
@transaction.atomic
def EditProduct_Icon(request):
    Product.objects.filter(pk=request.data.get('id')).update(productname=F('productname'))
    product=Product.objects.select_for_update().filter(pk=request.data.get('id')).first()
    if not product: return failure('Product not found.',404)
    return save_product(request,product,image_only=True)

@api_view(['POST'])
@transaction.atomic
def EditProduct_Data(request):
    Product.objects.filter(pk=request.data.get('id')).update(productname=F('productname'))
    product=Product.objects.select_for_update().filter(pk=request.data.get('id')).first()
    if not product: return failure('Product not found.',404)

    old_productname = product.productname
    old_description = product.description

    main_id = request.data.get('maincategoryid')
    sub_id = request.data.get('subcategoryid')
    if main_id and sub_id:
        from .mysubcategory_views import subcategory_matches_maincategory
        sub = MySubCategory.objects.filter(pk=sub_id).first()
        if sub and not subcategory_matches_maincategory(sub, main_id):
            return JsonResponse({
                'status': False,
                'message': 'Selected subcategory does not belong to the chosen category.',
                'errors': {'subcategoryid': ['Choose a subcategory under the selected category.']},
            }, status=400)

    response = save_product(request, product)
    if response.status_code != 200:
        return response

    product.refresh_from_db()
    variants = list(ProductDetails.objects.select_for_update().filter(productid=product))
    if variants:
        bulk_fields = ['maincategoryid', 'subcategoryid', 'brandid']
        desc_changed = product.description != old_description
        if desc_changed:
            bulk_fields.append('description')

        name_changed = product.productname != old_productname
        for variant in variants:
            variant.maincategoryid_id = product.maincategoryid_id
            variant.subcategoryid_id = product.subcategoryid_id
            variant.brandid_id = product.brandid_id
            if desc_changed:
                variant.description = product.description
            if name_changed and variant.productsubname:
                if variant.productsubname == old_productname:
                    variant.productsubname = product.productname[:70]
                    if 'productsubname' not in bulk_fields:
                        bulk_fields.append('productsubname')
                elif old_productname and variant.productsubname.startswith((old_productname + ' ', old_productname + '-')):
                    variant.productsubname = (product.productname + variant.productsubname[len(old_productname):])[:70]
                    if 'productsubname' not in bulk_fields:
                        bulk_fields.append('productsubname')

        ProductDetails.objects.bulk_update(variants, bulk_fields)

    cache.delete(f'product_details_{product.pk}')
    cache.delete('user_home_bootstrap_v1')
    count = len(variants)
    msg = (
        f'Product and {count} variant{"s" if count != 1 else ""} updated successfully.'
        if count
        else 'Product saved successfully.'
    )
    return JsonResponse({
        'status': True,
        'message': msg,
        'id': product.pk,
        'variants_updated': count,
        'product': ProductGetSerializer(product, context={'include_shop': True}).data,
    })

@api_view(['POST'])
@transaction.atomic
def DeleteProduct_Data(request):
    Product.objects.filter(pk=request.data.get('id')).update(productname=F('productname'))
    product=Product.objects.select_for_update().filter(pk=request.data.get('id')).first()
    if not product: return failure('Product not found.',404)

    variants = list(ProductDetails.objects.select_for_update().filter(productid=product))
    variant_ids = [v.pk for v in variants]
    if variant_ids and TryOrderItem.objects.filter(product_details_id__in=variant_ids, stock_reserved=True).exists():
        return failure('This product has variants reserved in an active trial order. Complete, return, or cancel that order first.', 409)

    if variant_ids:
        # Preserve historical order snapshots on TryOrderItem before removing variants.
        TryOrderItem.objects.filter(product_details_id__in=variant_ids, stock_reserved=False).update(product_details=None)
        ProductDetails.objects.filter(pk__in=variant_ids).delete()

    pid = product.pk
    product.delete()
    cache.delete(f'product_details_{pid}')
    cache.delete('user_home_bootstrap_v1')
    count = len(variant_ids)
    msg = (
        f'Product and {count} variant{"s" if count != 1 else ""} deleted.'
        if count
        else 'Product deleted.'
    )
    return JsonResponse({'status': True, 'message': msg, 'variants_deleted': count})
