from django.db import migrations, models
from sevenshadesapp.keyword_helper import generate_product_keywords


def backfill_existing_product_keywords(apps, schema_editor):
    Product = apps.get_model('sevenshadesapp', 'Product')
    ProductDetails = apps.get_model('sevenshadesapp', 'ProductDetails')

    for product in Product.objects.select_related('maincategoryid', 'subcategoryid', 'brandid').all():
        if str(getattr(product, 'keywords', '') or '').strip():
            continue
        colors = list(
            ProductDetails.objects.filter(productid_id=product.pk)
            .values_list('color', flat=True)
            .distinct()
        )
        kw = generate_product_keywords(
            product_name=product.productname,
            description=product.description,
            category_name=product.maincategoryid.maincategoryname if product.maincategoryid else '',
            subcategory_name=product.subcategoryid.subcategoryname if product.subcategoryid else '',
            brand_name=product.brandid.brandname if product.brandid else '',
            colors=colors,
        )
        if kw:
            Product.objects.filter(pk=product.pk).update(keywords=kw)


class Migration(migrations.Migration):

    dependencies = [
        ('sevenshadesapp', '0053_mysubcategory_for_both'),
    ]

    operations = [
        migrations.AddField(
            model_name='product',
            name='keywords',
            field=models.TextField(blank=True, default=''),
        ),
        migrations.RunPython(backfill_existing_product_keywords, migrations.RunPython.noop),
    ]
