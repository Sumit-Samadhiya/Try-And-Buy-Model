"""Generate hidden catalog search keywords for DoorDrape products."""

import re


SUBCATEGORY_SYNONYMS = {
    'shirt': ['shirt', 'shirts', 'collared shirt', 'button down', 'office wear', 'workwear'],
    'shirts': ['shirt', 'shirts', 'collared shirt', 'button down', 'office wear', 'workwear'],
    'kurti': ['kurti', 'kurtis', 'kurta', 'ethnic wear', 'indian wear', 'tunic', 'festive wear', 'daily ethnic'],
    'kurtis': ['kurti', 'kurtis', 'kurta', 'kurta set', 'ethnic wear', 'indian wear', 'festive wear', 'tunic'],
    'kurta': ['kurta', 'kurti', 'ethnic wear', 'indian wear', 'festive wear', 'traditional'],
    'baggy jeans': ['baggy jeans', 'wide leg jeans', 'loose fit jeans', 'relaxed denim', 'streetwear', 'denim'],
    'jeans': ['jeans', 'denim', 'pants', 'trousers', 'bottomwear', 'casual denim'],
    'oversized t-shirts': ['oversized tee', 'oversized tshirt', 't-shirt', 'tee', 'baggy tee', 'drop shoulder', 'streetwear', 'casual tee'],
    't-shirts': ['tshirt', 't-shirt', 'tee', 'casual top', 'everyday tee'],
    'shoes': ['shoes', 'sneakers', 'footwear', 'sports shoes', 'trainers', 'walking shoes', 'kicks'],
    'boots': ['boots', 'ankle boots', 'chelsea boots', 'footwear', 'winter boots', 'heeled boots'],
    'western dress': ['dress', 'western dress', 'one piece', 'party dress', 'evening wear', 'outing dress', 'date outfit'],
    'dress': ['dress', 'one piece', 'party dress', 'western wear', 'outing outfit'],
    'tops': ['top', 'tops', 'blouse', 'western top', 'casual top', 'college wear', 'workwear top'],
    'shorts': ['shorts', 'casual shorts', 'summer wear', 'loungewear', 'active shorts'],
    'hoodies': ['hoodie', 'hoodies', 'sweatshirt', 'winter wear', 'pullover', 'fleece', 'streetwear'],
    'co-ord': ['coord', 'co-ord', 'co-ord set', 'matching set', 'two piece set', 'resort wear'],
    'saree': ['saree', 'sari', 'ethnic wear', 'festive drape', 'wedding wear', 'traditional'],
    'lehenga': ['lehenga', 'bridal', 'festive wear', 'wedding outfit', 'indian ethnic'],
}

TOKEN_SYNONYMS = {
    'formal': ['formal', 'office wear', 'interview outfit', 'business casual', 'meeting wear'],
    'casual': ['casual', 'everyday wear', 'daily wear', 'college wear', 'weekend outfit'],
    'silk': ['silk', 'satin finish', 'festive', 'party wear', 'dressy', 'luxurious'],
    'cotton': ['cotton', 'breathable', 'summer friendly', 'all day comfort', 'soft fabric'],
    'denim': ['denim', 'jeans', 'indigo', 'casualwear', 'street style'],
    'rayon': ['rayon', 'viscose', 'lightweight', 'flowy', 'breathable'],
    'satin': ['satin', 'glossy', 'party wear', 'evening wear', 'date night'],
    'leather': ['leather', 'faux leather', 'chelsea', 'dress shoes', 'winter footwear'],
    'floral': ['floral', 'flower print', 'botanical print', 'summer print', 'brunch outfit'],
    'embroidered': ['embroidered', 'embroidery', 'threadwork', 'festive', 'traditional craft'],
    'anarkali': ['anarkali', 'flared kurta', 'festive ethnic', 'wedding guest', 'traditional set'],
    'maxi': ['maxi dress', 'long dress', 'flowy dress', 'vacation outfit', 'resort wear'],
    'bodycon': ['bodycon', 'fitted dress', 'clubwear', 'cocktail dress', 'party wear'],
    'midi': ['midi dress', 'knee length', 'evening dress', 'brunch dress'],
    'peplum': ['peplum', 'flared top', 'smocked', 'feminine top', 'date top'],
    'wrap': ['wrap top', 'tie waist', 'v neck', 'office to evening'],
    'oversized': ['oversized', 'loose fit', 'relaxed fit', 'baggy fit', 'streetwear'],
    'loose': ['loose fit', 'relaxed fit', 'baggy', 'comfort fit'],
    'relaxed': ['relaxed fit', 'comfort fit', 'easy fit'],
    'sneakers': ['sneakers', 'casual shoes', 'streetwear shoes', 'everyday sneakers'],
    'running': ['running shoes', 'jogging', 'sports shoes', 'gym footwear', 'marathon'],
    'training': ['training shoes', 'gym shoes', 'workout', 'fitness', 'cross training'],
    'drycell': ['gym wear', 'activewear', 'workout tshirt', 'sweat wicking', 'fitness'],
    'tracksuit': ['tracksuit', 'jogger set', 'gym set', 'activewear', 'travel outfit', 'athleisure'],
    'fleece': ['fleece', 'soft loungewear', 'jogger', 'athleisure', 'cozy'],
    'terry': ['french terry', 'loungewear', 'sweat shorts', 'summer comfort'],
    'chelsea': ['chelsea boots', 'slip on boots', 'ankle boots', 'heeled boots'],
    'platform': ['platform', 'chunky sole', 'lug sole', 'edgy boots'],
    'printed': ['printed', 'pattern', 'graphic', 'statement wear'],
    'graphic': ['graphic', 'logo print', 'streetwear'],
    'try': ['try and buy', 'doorstep trial'],
}

COLOR_SYNONYMS = {
    'black': ['black', 'jet black', 'dark'],
    'white': ['white', 'off white', 'ivory', 'cream'],
    'blue': ['blue', 'navy', 'indigo', 'denim blue', 'sky blue'],
    'red': ['red', 'ruby', 'maroon', 'burgundy', 'wine'],
    'burgundy': ['burgundy', 'maroon', 'wine', 'deep red'],
    'green': ['green', 'emerald', 'olive', 'sage'],
    'yellow': ['yellow', 'mustard', 'haldi yellow'],
    'mustard': ['mustard', 'haldi', 'yellow', 'festive yellow'],
    'teal': ['teal', 'peacock blue', 'turquoise'],
    'lavender': ['lavender', 'lilac', 'pastel purple'],
    'champagne': ['champagne', 'beige', 'gold neutral', 'cream'],
    'tan': ['tan', 'brown', 'camel'],
    'grey': ['grey', 'gray', 'charcoal'],
}


def generate_product_keywords(
    product_name='',
    description='',
    category_name='',
    subcategory_name='',
    brand_name='',
    colors=None,
    max_length=950,
):
    """Build deduplicated comma-separated hidden search keywords for a Product."""
    terms = []
    seen = set()

    def add_term(raw):
        clean = re.sub(r'\s+', ' ', str(raw or '').strip(' ,.|;/\t\r\n')).lower()
        if len(clean) < 2 or clean in seen:
            return
        seen.add(clean)
        terms.append(clean)

    # 1. Category, gender, subcategory, and brand aliases
    cat_clean = str(category_name or '').strip().lower()
    if cat_clean == 'men':
        for t in ('men', 'mens', 'menswear', 'guys', 'boys'):
            add_term(t)
    elif cat_clean == 'women':
        for t in ('women', 'womens', 'womenswear', 'ladies', 'girls'):
            add_term(t)
    elif cat_clean:
        add_term(cat_clean)

    sub_clean = str(subcategory_name or '').strip().lower()
    if sub_clean:
        add_term(sub_clean)
        if sub_clean in SUBCATEGORY_SYNONYMS:
            for s in SUBCATEGORY_SYNONYMS[sub_clean]:
                add_term(s)
        else:
            # Longest-key word-boundary match so "oversized t-shirts" won't match "shirt"
            for key in sorted(SUBCATEGORY_SYNONYMS.keys(), key=len, reverse=True):
                if re.search(rf'(?:^|\b){re.escape(key)}(?:\b|$)', sub_clean):
                    for s in SUBCATEGORY_SYNONYMS[key]:
                        add_term(s)
                    break

    if brand_name:
        add_term(brand_name)

    # 2. Extract style, fabric, silhouette, and occasion keywords from name + description
    combined_text = f"{product_name or ''} {description or ''} {subcategory_name or ''}".lower()
    words = re.findall(r"[a-z0-9]+", combined_text)
    for w in words:
        if w in TOKEN_SYNONYMS:
            for s in TOKEN_SYNONYMS[w]:
                add_term(s)
        elif w in COLOR_SYNONYMS:
            for s in COLOR_SYNONYMS[w]:
                add_term(s)

    # 3. Variant colors & shade synonyms
    for raw_color in (colors or []):
        c_str = str(raw_color or '').strip()
        if not c_str:
            continue
        add_term(c_str)
        for part in re.findall(r"[a-z]+", c_str.lower()):
            add_term(part)
            for s in COLOR_SYNONYMS.get(part, ()):
                add_term(s)

    # 4. Universal DoorDrape Try & Buy intent terms
    add_term('try and buy')
    add_term('doordrape')

    # Join cleanly within max_length without chopping a keyword in half
    output = []
    running = 0
    for term in terms:
        piece_len = len(term) + (2 if output else 0)
        if running + piece_len > max_length:
            break
        output.append(term)
        running += piece_len
    return ', '.join(output)
