export const groupOrderItemsByShop = (tryOrder) => {
  if (!tryOrder) return [];
  if (Array.isArray(tryOrder.pickup_shops) && tryOrder.pickup_shops.length > 0) {
    return tryOrder.pickup_shops;
  }
  const items = Array.isArray(tryOrder.tryorderitem_set) ? tryOrder.tryorderitem_set : [];
  const groups = new Map();
  items.forEach((item) => {
    const code = String(item?.shop_code || '').trim();
    const name = String(item?.shop_name || '').trim();
    const key = code || name || 'UNASSIGNED';
    if (!groups.has(key)) {
      groups.set(key, {
        shop_key: key,
        shop_code: code,
        shop_name: name || 'Unassigned / Direct Store',
        shop_phone: String(item?.shop_phone || '').trim(),
        shop_address: String(item?.shop_address || '').trim(),
        items: [],
      });
    }
    groups.get(key).items.push({
      id: item?.id,
      product_name: item?.product_name,
      brand_name: item?.brand_name,
      size: item?.size,
      color: item?.color,
      qty: item?.qty || 1,
      sku: item?.sku || '',
      status: item?.status,
    });
  });
  return Array.from(groups.values());
};

export const formatShopTag = (itemOrShop) => {
  if (!itemOrShop) return '';
  const code = String(itemOrShop.shop_code || itemOrShop.shopCode || '').trim();
  const name = String(itemOrShop.shop_name || itemOrShop.shopName || '').trim();
  if (code && name && name !== 'Unassigned / Direct Store') return `${code} · ${name}`;
  if (code) return code;
  if (name && name !== 'Unassigned / Direct Store') return name;
  return '';
};

export const sanitizePhoneHref = (phone) => {
  const clean = String(phone || '').replace(/[^\d+]/g, '');
  return clean ? `tel:${clean}` : '';
};

export const buildMapsSearchHref = (address) => {
  const clean = String(address || '').trim();
  return clean ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clean)}` : '';
};
