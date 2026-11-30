from io import StringIO
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase

from sevenshadesapp.models import (
    Banner,
    Brands,
    BudgetDeal,
    DeliveryRider,
    FinalOrder,
    FinalOrderItem,
    GatewayPayment,
    MainCategory,
    MySubCategory,
    OrderReceipt,
    Product,
    ProductDetails,
    ProductReview,
    TrialReturn,
    TryOrder,
    TryOrderItem,
)


class ClearDemoDataCommandTests(TestCase):
    def setUp(self):
        self.women = MainCategory.objects.create(maincategoryname="Women", icon="static/women.png")
        self.men = MainCategory.objects.create(maincategoryname="Men", icon="static/men.png")
        self.sub = MySubCategory.objects.create(maincategoryid=self.women, subcategoryname="Kurtis", icon="static/kurti.png")
        self.keep_brand = Brands.objects.create(brandname="DoorDrape", icon="static/dd.png")
        self.demo_brand = Brands.objects.create(brandname="Rare Rabbit", icon="static/rr.png")
        self.product = Product.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.sub,
            brandid=self.demo_brand,
            productname="Demo Kurti",
            description="Demo description",
            icon="static/p.png",
        )
        self.variant = ProductDetails.objects.create(
            maincategoryid=self.women,
            subcategoryid=self.sub,
            brandid=self.demo_brand,
            productid=self.product,
            productsubname="Demo Kurti - Red",
            description="Demo variant",
            qty=10,
            price=999,
            color="Red",
            size="M",
            offerprice=799,
            offertype="Festive",
            icon="static/v.png",
        )
        ProductReview.objects.create(product_details=self.variant, user_mobile="9999999999", rating=5)
        BudgetDeal.objects.create(
            title="Demo Deal",
            price_tag="Under 999",
            max_price=999,
            maincategoryid=self.women,
            subcategoryid=self.sub,
        )
        Banner.objects.create(bannerdescription="Women|Demo Banner|Keep me", icon="static/b.png")

        self.rider = DeliveryRider.objects.create(
            rider_id="R1",
            name="Test Rider",
            phone="8888888888",
            password="pass",
            bike_number="UP93AA0001",
            zone="Jhansi",
        )
        self.try_order = TryOrder.objects.create(
            order_id="TRL-000001",
            mobileno="9999999999",
            address_text="Test",
            city="Jhansi",
            country="India",
            postcode="284001",
            assigned_rider=self.rider,
        )
        self.try_item = TryOrderItem.objects.create(
            try_order=self.try_order,
            product_details=self.variant,
            product_name="Demo Kurti",
            brand_name="Rare Rabbit",
            qty=1,
            unit_price=799,
            line_total=799,
        )
        self.final_order = FinalOrder.objects.create(try_order=self.try_order, order_id="FIN-000001")
        FinalOrderItem.objects.create(
            final_order=self.final_order,
            try_order_item=self.try_item,
            product_name="Demo Kurti",
            brand_name="Rare Rabbit",
        )
        TrialReturn.objects.create(item=self.try_item, condition="Good", recorded_by="R1")
        GatewayPayment.objects.create(try_order=self.try_order, purpose="trial", revision=1, amount_paise=4900)
        OrderReceipt.objects.create(final_order=self.final_order, number="RCPT-1", snapshot={})

    def test_blocks_without_yes_and_blocks_without_include_orders_when_protected(self):
        with self.assertRaises(CommandError):
            call_command("clear_demo_data", include_orders=True)
        with self.assertRaises(CommandError):
            call_command("clear_demo_data", yes=True)

    def test_clears_demo_data_and_preserves_main_categories_banners_and_doordrape_brand(self):
        out = StringIO()
        call_command("clear_demo_data", yes=True, include_orders=True, stdout=out)

        self.assertEqual(MainCategory.objects.count(), 2)
        self.assertEqual(Banner.objects.count(), 1)
        self.assertEqual(list(Brands.objects.values_list("brandname", flat=True)), ["DoorDrape"])

        self.assertEqual(MySubCategory.objects.count(), 0)
        self.assertEqual(Product.objects.count(), 0)
        self.assertEqual(ProductDetails.objects.count(), 0)
        self.assertEqual(ProductReview.objects.count(), 0)
        self.assertEqual(BudgetDeal.objects.count(), 0)
        self.assertEqual(TryOrder.objects.count(), 0)
        self.assertEqual(FinalOrder.objects.count(), 0)
        self.assertEqual(OrderReceipt.objects.count(), 0)
        self.assertEqual(GatewayPayment.objects.count(), 0)
        self.assertEqual(TrialReturn.objects.count(), 0)
