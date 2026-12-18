from sevenshadesapp import payment_recovery_views
from sevenshadesapp import admin_workspace_views
from sevenshadesapp import location_views, geocoding_views
from sevenshadesapp import settlement_views
"""
URL configuration for sevenshades project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.0/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from sevenshadesapp.health import health, ready
from django.urls import path
from sevenshadesapp import maincategory_views,mysubcategory_views,brands_views,product_views,productdetails_views,admin_login_view,userinterface,banner_views,signup_views,order_views,delivery_ops_views,inventory_views,admin_analytics_views,coupon_views,whatsapp_auth_views,shopkeeper_intake_views

from django.urls import include,re_path
from sevenshadesapp import auth_views
from sevenshadesapp.security import protect_api
from sevenshadesapp import firebase_views
from sevenshadesapp.upload_security import secure_media_serve


urlpatterns = [
    path('health/', health, name='health'),
    path('ready/', ready, name='ready'),
    path('api/auth/firebase-login/', firebase_views.firebase_login),
    path('api/auth/firebase-login', firebase_views.firebase_login),
    path('api/auth/send-otp/', firebase_views.legacy_otp_disabled),
    path('api/auth/verify-otp/', firebase_views.legacy_otp_disabled),
    path('api/auth/send-whatsapp-otp/', whatsapp_auth_views.send_whatsapp_otp),
    path('api/auth/send-whatsapp-otp', whatsapp_auth_views.send_whatsapp_otp),
    path('api/auth/verify-whatsapp-otp/', whatsapp_auth_views.verify_whatsapp_otp),
    path('api/auth/verify-whatsapp-otp', whatsapp_auth_views.verify_whatsapp_otp),
    path('api/auth/whatsapp-status/', whatsapp_auth_views.whatsapp_status),
    path('api/auth/whatsapp-status', whatsapp_auth_views.whatsapp_status),
    path('api/auth/whatsapp-wake/', whatsapp_auth_views.whatsapp_wake),
    path('api/auth/whatsapp-wake', whatsapp_auth_views.whatsapp_wake),
    path('api/auth/whatsapp-reconnect/', whatsapp_auth_views.whatsapp_reconnect),
    path('api/auth/whatsapp-reconnect', whatsapp_auth_views.whatsapp_reconnect),
    path('api/auth/whatsapp-send-media/', whatsapp_auth_views.whatsapp_send_media),
    path('api/auth/whatsapp-send-media', whatsapp_auth_views.whatsapp_send_media),
    path('api/auth/whatsapp-warm/', whatsapp_auth_views.whatsapp_warm),
    path('api/auth/whatsapp-warm', whatsapp_auth_views.whatsapp_warm),
    path('api/admin_payment_recovery', payment_recovery_views.RecoveryQueue),
    path('api/admin_expire_reservations', payment_recovery_views.ExpireReservations),
    path('api/admin_recover_payment', payment_recovery_views.RecoverPayment),
    path('api/admin_check_payment', payment_recovery_views.CheckPayment),
    path('api/admin_quick_dashboard', admin_workspace_views.QuickDashboard),
    path('api/admin_sales_report', admin_workspace_views.SalesReport),
    path('api/admin_tickets', admin_workspace_views.AdminTickets),
    path('api/admin_ticket_update', admin_workspace_views.UpdateTicket),
    path('api/admin_users_list', admin_workspace_views.Admin_Users_List),
    path('api/admin_user_save', admin_workspace_views.Admin_User_Save),
    path('api/admin_delivery_zones', admin_workspace_views.ListDeliveryZones),
    path('api/admin_delivery_zone_save', admin_workspace_views.SaveDeliveryZone),
    path('api/admin_delivery_zone_delete', admin_workspace_views.DeleteDeliveryZone),
    path('api/admin_pincodes_summary', admin_workspace_views.ServiceablePincodesSummary),
    path('api/admin_pincode_add', admin_workspace_views.AddPincode),
    path('api/admin_pincode_remove', admin_workspace_views.RemovePincode),
    path('api/admin_excluded_areas', admin_workspace_views.ListExcludedAreas),
    path('api/admin_excluded_area_save', admin_workspace_views.SaveExcludedArea),
    path('api/admin_excluded_area_delete', admin_workspace_views.DeleteExcludedArea),
    path('api/customer_tickets', admin_workspace_views.CustomerTickets),
    path('api/create_ticket', admin_workspace_views.CreateTicket),
    path('api/rider_tickets', admin_workspace_views.RiderTickets),
    path('api/rider_create_ticket', admin_workspace_views.RiderCreateTicket),
    path('api/otp_config', firebase_views.legacy_otp_disabled),
    path('api/otp_request', firebase_views.legacy_otp_disabled),
    path('api/otp_login', firebase_views.legacy_otp_disabled),
    path('api/reset_password', firebase_views.legacy_otp_disabled),
    path('api/pincode_lookup', location_views.PincodeLookup),
    path('api/pincode_lookup/', location_views.PincodeLookup),
    path('api/geocoding', geocoding_views.Geocoding),
    path('api/address_location', location_views.AddressLocation),
    path('api/rider_location', location_views.RiderLocation),
    path('api/rider_suggestions', location_views.RiderSuggestions),
    path('api/route_eta', location_views.RouteETA),
    path('payments/razorpay/webhook', settlement_views.RazorpayWebhook),
    path('api/settlement_detail', settlement_views.SettlementDetail),
    path('api/customer_approve_bill', settlement_views.CustomerApproveBill),
    path('api/payment_capabilities', settlement_views.PaymentCapabilities),
    path('api/payment_create', settlement_views.PaymentCreate),
    path('api/payment_reconcile', settlement_views.PaymentReconcile),
    path('api/payment_verify', settlement_views.PaymentVerify),
    path('api/receipt_download', settlement_views.ReceiptDownload),
    path('api/generate_qr', settlement_views.GenerateQrCode),
    path('api/generate_qr/', settlement_views.GenerateQrCode),
    path('admin/', admin.site.urls),
    path('api/auth_csrf', auth_views.CsrfToken),
    path('api/auth_session', auth_views.CurrentSession),
    path('api/auth_logout', auth_views.Logout),
    path('api/maincategory_submit', maincategory_views.MainCategory_Submit),
    path('api/maincategory_list', maincategory_views.MainCategory_List),
    path('api/editmaincategory_icon', maincategory_views.EditCategory_Icon),
    path('api/editmaincategory_data', maincategory_views.EditCategory_Data),
    path('api/deletemaincategorydata', maincategory_views.DeleteCategory_Data),
    path('api/mysubcategory_submit', mysubcategory_views.MySubCategory_Submit),
    path('api/mysubcategory_list', mysubcategory_views.MySubCategory_List),
    path('api/editmysubcategory_icon', mysubcategory_views.EditMySubCategory_Icon),
    path('api/editmysubcategory_data', mysubcategory_views.EditMySubCategory_Data),
    path('api/deletemysubcategorydata', mysubcategory_views.DeleteMySubCategory_Data),
    path('api/brand_submit', brands_views.Brands_Submit),
    path('api/brand_list', brands_views.Brands_List),
    path('api/editbrand_icon', brands_views.EditBrands_Icon),
    path('api/editbrand_data', brands_views.EditBrands_Data),
    path('api/deletebranddata', brands_views.DeleteBrands_Data),
    path('api/product_submit', product_views.Product_Submit),
    path('api/product_list', product_views.Product_List),
    path('api/editproduct_icon', product_views.EditProduct_Icon),
    path('api/editproduct_data', product_views.EditProduct_Data),
    path('api/deleteproductdata', product_views.DeleteProduct_Data),
    path('api/product_mysubcategory_list_by_maincategoryid', product_views.mysubcategory_list_by_maincategoryid),
    path('api/productdetails_submit', productdetails_views.ProductDetails_Submit),
    path('api/productdetails_batch_submit', productdetails_views.ProductDetails_BatchSubmit),
    path('api/productdetails_list', productdetails_views.ProductDetails_List),
    path('api/editproductdetails_icon', productdetails_views.EditProductDetails_Icon),
    path('api/editproductdetails_data', productdetails_views.EditProductDetails_Data),
    path('api/deleteproductdetails', productdetails_views.DeleteProductDetails_Data),
    path('api/productdetail_product_list_by_subcategoryid', productdetails_views.Productdetail_product_list_by_subcategoryid),
    path('api/productdetail_brand_list_by_productid', productdetails_views.Productdetail_brand_list_by_productid),
    path('api/check_admin_login', admin_login_view.CheckAdminLogin),
    path('api/user_main_category_list', userinterface.User_MainCategory_List),
    path('api/user_mysubcategory_list_by_maincategoryid', userinterface.user_mysubcategory_list_by_maincategoryid),
    path('api/user_brand_list', userinterface.Brands_List),
    path('api/user_banner_list', userinterface.Banner_List),
    path('api/user_subcategory_list', userinterface.Subcategory_List),
    path('api/user_category_list', userinterface.Category_List),
    path('api/user_maincategory_list', userinterface.MainCategory_List),
    path('api/user_products_maincategory', userinterface.User_Products_Maincategory),
    path('api/user_home_bootstrap', userinterface.User_Home_Bootstrap),
    path('api/user_productsdetails_by_id', userinterface.User_ProductsDetails_By_Id),
    path('api/user_product_list', userinterface.User_Product_List),
    path('api/user_search_products', userinterface.User_Search_Products),
    path('api/product_review_eligibility', order_views.ProductReviewEligibility),
    path('api/submit_product_review', order_views.SubmitProductReview),
    path('api/fetch_product_reviews', order_views.FetchProductReviews),
    path('api/banner_submit', banner_views.Banner_Submit),
    path('api/signup_submit', firebase_views.legacy_otp_disabled),
    path('api/auth/check-mobile/', signup_views.CheckCustomerMobile),
    path('api/auth/check-mobile', signup_views.CheckCustomerMobile),
    path('api/check_costumer_login', signup_views.CheckCostumerLogin),
    path('api/fetch_user_address', signup_views.FetchUserAddress),
    path('api/address_submit', signup_views.Address_Submit),
    path('api/address_update', signup_views.Address_Update),
    path('api/address_delete', signup_views.Address_Delete),
    path('api/try_order_create', order_views.TryOrderCreate),
    path('api/delivery_selection_update', order_views.DeliverySelectionUpdate),
    path('api/submit_final_selection', order_views.SubmitFinalSelection),
    path('api/final_payment_update', order_views.FinalPaymentUpdate),
    path('api/user_order_lifecycle_list', order_views.UserOrderLifecycleList),
    path('api/admin_order_lifecycle_list', order_views.AdminOrderLifecycleList),
    path('api/generate_invoice', order_views.GenerateInvoice),
    path('api/generate_invoice/<str:order_id>', order_views.GenerateInvoice),


    path('api/delivery_rider_create', delivery_ops_views.DeliveryRiderCreate),
    path('api/delivery_rider_update', delivery_ops_views.DeliveryRiderUpdate),
    path('api/delivery_rider_reset_password', delivery_ops_views.DeliveryRiderResetPassword),
    path('api/delivery_rider_reset_password/', delivery_ops_views.DeliveryRiderResetPassword),
    path('api/delivery_rider_list', delivery_ops_views.DeliveryRiderList),
    path('api/delivery_rider_login', delivery_ops_views.DeliveryRiderLogin),
    path('api/delivery_assign_order', delivery_ops_views.DeliveryAssignOrder),
    path('api/delivery_order_reassign', delivery_ops_views.DeliveryOrderReassign),
    path('api/delivery_assignments_list', delivery_ops_views.DeliveryAssignmentsList),
    path('api/delivery_assignment_update_status', delivery_ops_views.DeliveryAssignmentUpdateStatus),
    path('api/delivery_rider_tasks', delivery_ops_views.DeliveryRiderTasks),
    path('api/delivery_batch_list', delivery_ops_views.DeliveryBatchList),
    path('api/generate_delivery_batch', delivery_ops_views.GenerateDeliveryBatch),
    path('api/optimize_route', delivery_ops_views.OptimizeRoute),
    path('api/scan_tamper_proof_tag', inventory_views.ScanTamperProofTag),
    path('api/update_hygiene_status', inventory_views.UpdateHygieneStatus),
    path('api/process_return', inventory_views.ProcessReturn),
    path('api/cancel_trial', inventory_views.CancelTrial),
    path('api/inventory_returns', inventory_views.InventoryReturns),
    path('api/trial_return_items', inventory_views.TrialReturnItems),
    path('api/get_order_analytics', admin_analytics_views.GetOrderAnalytics),
    path('api/analytics_track', admin_analytics_views.TrackAnalyticsEvent),
    path('api/admin_analytics_dashboard', admin_analytics_views.GetAnalyticsDashboard),
    path('api/admin_analytics_cleanup', admin_analytics_views.CleanupAnalyticsData),
    path('api/list_delivery_zones', admin_workspace_views.ListDeliveryZones),
    path('api/save_delivery_zone', admin_workspace_views.SaveDeliveryZone),
    path('api/delete_delivery_zone', admin_workspace_views.DeleteDeliveryZone),
    path('api/list_excluded_areas', admin_workspace_views.ListExcludedAreas),
    path('api/save_excluded_area', admin_workspace_views.SaveExcludedArea),
    path('api/delete_excluded_area', admin_workspace_views.DeleteExcludedArea),
    path('api/user_budget_bazaar_list', userinterface.User_Budget_Bazaar_List),
    path('api/user_budget_bazaar_products', userinterface.User_Budget_Bazaar_Products),
    path('api/admin_budget_bazaar_list', admin_workspace_views.Admin_Budget_Bazaar_List),
    path('api/admin_budget_bazaar_save', admin_workspace_views.Admin_Budget_Bazaar_Save),
    path('api/admin_budget_bazaar_reorder', admin_workspace_views.Admin_Budget_Bazaar_Reorder),
    path('api/admin_budget_bazaar_delete', admin_workspace_views.Admin_Budget_Bazaar_Delete),
    path('api/admin_budget_bazaar_products', admin_workspace_views.Admin_Budget_Bazaar_Products_Get),
    path('api/admin_budget_bazaar_products_save', admin_workspace_views.Admin_Budget_Bazaar_Products_Save),
    path('api/admin_showcase_get', admin_workspace_views.Admin_Showcase_Get),
    path('api/admin_showcase_save', admin_workspace_views.Admin_Showcase_Save),
    path('api/admin_explore_get', admin_workspace_views.Admin_Explore_Get),
    path('api/admin_explore_save', admin_workspace_views.Admin_Explore_Save),
    path('api/admin_explore_upload_image', admin_workspace_views.Admin_Explore_Upload_Image),
    path('api/admin_catalog_export', admin_workspace_views.Admin_Catalog_Export),
    path('api/admin_coupon_list', coupon_views.AdminCouponList),
    path('api/admin_coupon_save', coupon_views.AdminCouponSave),
    path('api/admin_coupon_toggle', coupon_views.AdminCouponToggle),
    path('api/admin_coupon_delete', coupon_views.AdminCouponDelete),
    path('api/admin_coupon_dependencies', coupon_views.AdminCouponDependencies),
    path('api/validate_coupon', coupon_views.ValidateCoupon),
    path('api/shopkeeper_list', shopkeeper_intake_views.Shopkeeper_List),
    path('api/shopkeeper_save', shopkeeper_intake_views.Shopkeeper_Save),
    path('api/intake_analyze', shopkeeper_intake_views.Intake_Analyze),
    path('api/intake_studio_photo', shopkeeper_intake_views.Intake_Studio_Photo),
    path('api/intake_photoshoot', shopkeeper_intake_views.Intake_Photoshoot),
    path('api/intake_list', shopkeeper_intake_views.Intake_List),
    path('api/intake_submit', shopkeeper_intake_views.Intake_Submit),
    path('api/intake_update', shopkeeper_intake_views.Intake_Update),
    path('api/intake_delete', shopkeeper_intake_views.Intake_Delete),
    path('api/intake_publish', shopkeeper_intake_views.Intake_Publish),
    path('api/intake_export_csv', shopkeeper_intake_views.Intake_Export_CSV),
    path('api/intake_export_sheet', shopkeeper_intake_views.Intake_Export_Sheet),
    re_path(r'^media/(?P<path>.*)$', secure_media_serve, name='media_serve'),
    re_path(r'^(?P<path>static/.*)$', secure_media_serve, name='static_serve'),
]


# Unclassified API routes are admin-only by default.
for route in urlpatterns:
    pattern = str(route.pattern)
    if pattern.startswith('api/'):
        endpoint = pattern[4:].strip('/') if pattern.startswith('api/auth/') else pattern[4:].split('/')[0]
        route.callback = protect_api(route.callback, endpoint, route.callback.__module__ == userinterface.__name__)

handler400 = 'sevenshadesapp.error_handling.custom_bad_request'
handler403 = 'sevenshadesapp.error_handling.custom_permission_denied'
handler404 = 'sevenshadesapp.error_handling.custom_page_not_found'
handler500 = 'sevenshadesapp.error_handling.custom_server_error'
