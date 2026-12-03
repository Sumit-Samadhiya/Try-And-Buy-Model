import logging
from django.core.cache import cache
from django.db.models import Q
from django.shortcuts import render
from django.http.response import JsonResponse
from rest_framework.parsers import JSONParser
from rest_framework import status

from sevenshadesapp.models import MainCategory, MySubCategory
from sevenshadesapp.serializer import MySubCategorySerializer
from sevenshadesapp.serializer import MySubCategoryGetSerializer
from rest_framework.decorators import api_view

logger = logging.getLogger(__name__)


def parse_bool_flag(value):
    if isinstance(value, bool):
        return value
    return str(value or '').strip().lower() in ('true', '1', 'yes')


def men_and_women_category_ids():
    return set(
        MainCategory.objects.filter(maincategoryname__iregex=r'^\s*(men|women)\s*$').values_list('id', flat=True)
    )


def subcategories_for_maincategory(maincategoryid):
    if not maincategoryid:
        return MySubCategory.objects.none()
    try:
        mid = int(maincategoryid)
    except (TypeError, ValueError):
        return MySubCategory.objects.none()
    both_ids = men_and_women_category_ids()
    if mid in both_ids and len(both_ids) >= 2:
        return MySubCategory.objects.filter(
            Q(maincategoryid_id=mid) | Q(for_both=True, maincategoryid_id__in=both_ids)
        ).select_related('maincategoryid').order_by('id')
    return MySubCategory.objects.filter(maincategoryid_id=mid).select_related('maincategoryid').order_by('id')


def subcategory_matches_maincategory(sub, main_id):
    if not sub or not main_id:
        return True
    try:
        mid = int(main_id)
    except (TypeError, ValueError):
        return False
    if sub.maincategoryid_id == mid:
        return True
    if not getattr(sub, 'for_both', False):
        return False
    both_ids = men_and_women_category_ids()
    return mid in both_ids and sub.maincategoryid_id in both_ids


@api_view(['GET','POST','DELETE'])
def MySubCategory_Submit(request):
    try:
        if request.method=='POST':
            from .upload_security import prepare_stored_image
            payload = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
            if 'for_both' in payload:
                payload['for_both'] = parse_bool_flag(payload.get('for_both'))
            icon_file = request.FILES.get('icon')
            if icon_file and hasattr(icon_file, 'read'):
                payload['icon'] = prepare_stored_image(icon_file, fallback_ext='.webp', max_dimension=1200, quality=88)
            mysubcategory_serializer=MySubCategorySerializer(data=payload)
        if(mysubcategory_serializer.is_valid()):
                mysubcategory_serializer.save()
                cache.delete('user_home_bootstrap_v1')
                return JsonResponse({"message":'SubCategory Submitted Successfully',"status":True},safe=False)
        else:
             return JsonResponse({"message":'Fail to submit ',"status":False},safe=False)
    except Exception as e:
        logger.exception("Error in MySubCategory_Submit: %s", e)
        return JsonResponse({"message":'Fail to submit ',"status":False},safe=False)
    



@api_view(['GET','POST','DELETE'])
def MySubCategory_List(request):
     try:
          if request.method=='GET':
               mysubcategory_list=MySubCategory.objects.all()
               mysubcategory_serializer_list=MySubCategoryGetSerializer(mysubcategory_list,many=True)
               return JsonResponse({"data":mysubcategory_serializer_list.data, "status":True})
          else:
               return JsonResponse({"data":[],"status":False},safe=False)
     except Exception as e:
          logger.exception('Error in MySubCategory_List: %s', e)
          return JsonResponse({"data":[],"status":False},safe=False)



@api_view(['GET','POST','DELETE'])
def EditMySubCategory_Icon(request):
    try:
        if request.method=='POST':
                from .upload_security import sanitize_filename, prepare_stored_image
                mysubcategory_data=MySubCategory.objects.get(pk=request.data['id'])
                icon_file = request.FILES.get('icon') or request.data.get('icon')
                if hasattr(icon_file, 'read') and hasattr(icon_file, 'name'):
                    icon_file = prepare_stored_image(icon_file, fallback_ext='.webp', max_dimension=1200, quality=88)
                elif hasattr(icon_file, 'name'):
                    icon_file.name = sanitize_filename(icon_file.name, fallback_ext='.webp')
                mysubcategory_data.icon=icon_file
                mysubcategory_data.save()
                cache.delete('user_home_bootstrap_v1')
                return JsonResponse({"message":'SubCategory Icon Updated',"status":True},safe=False)
        else:
             return JsonResponse({"message":'Fail to update Icon ',"status":False},safe=False)
    except Exception as e:
        logger.exception("Error in EditMySubCategory_Icon: %s", e)
        return JsonResponse({"message":'Fail to submit ',"status":False},safe=False)



@api_view(['GET','POST','DELETE'])
def EditMySubCategory_Data(request):
    try:
        if request.method == 'POST':
            mysubcategory_data = MySubCategory.objects.get(pk=request.data['id'])
            new_maincategory_id = int(request.data['maincategoryid'])
            if mysubcategory_data.maincategoryid_id != new_maincategory_id:
                from .models import Product
                if Product.objects.filter(subcategoryid=mysubcategory_data).exists():
                    return JsonResponse({
                        "message": 'Cannot change parent category while dependent products exist for this subcategory.',
                        "status": False
                    }, status=409)
            mysubcategory_data.maincategoryid_id = new_maincategory_id
            mysubcategory_data.subcategoryname = request.data['subcategoryname']
            if 'for_both' in request.data:
                mysubcategory_data.for_both = parse_bool_flag(request.data.get('for_both'))
            mysubcategory_data.save()
            cache.delete('user_home_bootstrap_v1')
            return JsonResponse({"message": 'SubCategory Data Updated', "status": True}, safe=False)
        else:
            return JsonResponse({"message": 'Fail to update Data', "status": False}, safe=False)
    except MySubCategory.DoesNotExist:
        return JsonResponse({"message": 'Subcategory not found', "status": False}, status=404)
    except Exception as e:
        logger.exception("Error in EditMySubCategory_Data: %s", e)
        return JsonResponse({"message": 'Fail to update Data', "status": False}, status=400)



@api_view(['POST'])
def DeleteMySubCategory_Data(request):
    from .catalog_integrity import delete_unused
    return delete_unused(MySubCategory, request.data.get('id'), 'Subcategory')
