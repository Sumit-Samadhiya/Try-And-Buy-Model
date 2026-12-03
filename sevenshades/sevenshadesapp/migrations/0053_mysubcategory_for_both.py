from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('sevenshadesapp', '0052_explorecategoryitem'),
    ]

    operations = [
        migrations.AddField(
            model_name='mysubcategory',
            name='for_both',
            field=models.BooleanField(default=False),
        ),
    ]
