from django.core.cache import cache
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from sevenshadesapp.models import (
    Banner,
    Brands,
    BudgetDeal,
    Coupon,
    DeliveryAssignment,
    DeliveryBatch,
    FinalOrder,
    FinalOrderItem,
    GatewayPayment,
    MainCategory,
    MySubCategory,
    OrderReceipt,
    Product,
    ProductDetails,
    ProductReview,
    ReturnedItem,
    ShopkeeperIntakeItem,
    TamperProofTag,
    TrialReturn,
    TryOrder,
    TryOrderItem,
)


class Command(BaseCommand):
    help = "Safely remove demo catalog data (and optionally demo orders) while keeping MainCategories, Banners, and DoorDrape brand."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Show exact counts that would be deleted without modifying the database.",
        )
        parser.add_argument(
            "--yes",
            action="store_true",
            help="Confirm destructive deletion without interactive confirmation.",
        )
        parser.add_argument(
            "--include-orders",
            action="store_true",
            help="Also remove demo orders and order-linked records (required when variants are protected by TryOrderItem).",
        )
        parser.add_argument(
            "--keep-brand",
            action="append",
            default=None,
            help="Brand name to preserve (case-insensitive). Defaults to DoorDrape.",
        )
        parser.add_argument(
            "--drop-main-categories",
            action="store_true",
            help="Also delete MainCategory records (kept by default).",
        )
        parser.add_argument(
            "--include-banners",
            action="store_true",
            help="Also delete Banner records (kept by default).",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        include_orders = options["include_orders"]
        drop_main = options["drop_main_categories"]
        include_banners = options["include_banners"]
        keep_brands = options["keep_brand"] if options["keep_brand"] is not None else ["DoorDrape"]

        if not dry_run and not options["yes"]:
            raise CommandError("Pass --yes to confirm deletion (or --dry-run to preview counts).")

        keep_brand_ids = list(
            Brands.objects.filter(
                pk__in=[
                    b.pk
                    for b in Brands.objects.all()
                    if any(b.brandname.strip().lower() == k.strip().lower() for k in keep_brands)
                ]
            ).values_list("pk", flat=True)
        )

        # Check protected references if orders are NOT being cleared.
        if not include_orders and TryOrderItem.objects.filter(product_details__isnull=False).exists():
            linked_count = TryOrderItem.objects.filter(product_details__isnull=False).count()
            raise CommandError(
                f"{linked_count} TryOrderItem record(s) reference ProductDetails via PROTECT. "
                "Re-run with --include-orders to remove demo orders first."
            )

        summary = {
            "OrderReceipt": OrderReceipt.objects.count() if include_orders else 0,
            "GatewayPayment": GatewayPayment.objects.count() if include_orders else 0,
            "TrialReturn": TrialReturn.objects.count() if include_orders else 0,
            "TamperProofTag": TamperProofTag.objects.count() if include_orders else 0,
            "ReturnedItem": ReturnedItem.objects.count() if include_orders else 0,
            "FinalOrderItem": FinalOrderItem.objects.count() if include_orders else 0,
            "FinalOrder": FinalOrder.objects.count() if include_orders else 0,
            "DeliveryAssignment": DeliveryAssignment.objects.count() if include_orders else 0,
            "TryOrderItem": TryOrderItem.objects.count() if include_orders else 0,
            "TryOrder": TryOrder.objects.count() if include_orders else 0,
            "DeliveryBatch": DeliveryBatch.objects.count() if include_orders else 0,
            "BudgetDeal": BudgetDeal.objects.count(),
            "ProductReview": ProductReview.objects.count(),
            "ShopkeeperIntakeItem": ShopkeeperIntakeItem.objects.count(),
            "ProductDetails": ProductDetails.objects.count(),
            "Product": Product.objects.count(),
            "MySubCategory": MySubCategory.objects.count(),
            "Brands_to_delete": Brands.objects.exclude(pk__in=keep_brand_ids).count(),
            "Brands_kept": Brands.objects.filter(pk__in=keep_brand_ids).count(),
            "MainCategory_to_delete": MainCategory.objects.count() if drop_main else 0,
            "MainCategory_kept": 0 if drop_main else MainCategory.objects.count(),
            "Banner_to_delete": Banner.objects.count() if include_banners else 0,
            "Banner_kept": 0 if include_banners else Banner.objects.count(),
        }

        for k, v in summary.items():
            self.stdout.write(f"  {k}: {v}")

        if dry_run:
            self.stdout.write(self.style.WARNING("Dry-run only. No database changes made."))
            return

        with transaction.atomic():
            if include_orders:
                OrderReceipt.objects.all().delete()
                GatewayPayment.objects.all().delete()
                TrialReturn.objects.all().delete()
                TamperProofTag.objects.all().delete()
                ReturnedItem.objects.all().delete()
                FinalOrderItem.objects.all().delete()
                FinalOrder.objects.all().delete()
                DeliveryAssignment.objects.all().delete()
                TryOrderItem.objects.all().delete()
                TryOrder.objects.all().delete()
                DeliveryBatch.objects.all().delete()

            BudgetDeal.objects.all().delete()
            ProductReview.objects.all().delete()
            ShopkeeperIntakeItem.objects.all().delete()

            # Remove any stale subcategory/product-targeted coupons so target_ids don't dangle.
            stale_scopes = ["subcategory", "product"]
            if drop_main:
                stale_scopes.append("category")
            Coupon.objects.filter(scope__in=stale_scopes).delete()

            ProductDetails.objects.all().delete()
            Product.objects.all().delete()
            MySubCategory.objects.all().delete()
            Brands.objects.exclude(pk__in=keep_brand_ids).delete()

            if drop_main:
                MainCategory.objects.all().delete()
            if include_banners:
                Banner.objects.all().delete()

        cache.clear()
        self.stdout.write(self.style.SUCCESS("Demo data cleared successfully and cache flushed."))
