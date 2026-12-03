const DEFAULTS_KEY = 'doordrape_admin_catalog_defaults_v1';

const idOf = value => String(value?.id ?? value ?? '');

export function subcategoryMatchesMainCategory(sub, mainCategoryId, categories = []) {
  if (!sub) return false;
  if (!mainCategoryId) return true;
  const subMainId = idOf(sub.maincategoryid);
  const targetId = idOf(mainCategoryId);
  if (subMainId === targetId) return true;
  if (!sub.for_both) return false;
  const isMenOrWomen = (cid) => {
    const cat = (categories || []).find(c => idOf(c.id) === idOf(cid));
    const name = String(cat?.maincategoryname || '').trim().toLowerCase();
    return name === 'men' || name === 'women';
  };
  return isMenOrWomen(targetId) && isMenOrWomen(subMainId);
}

const SHOT_ORDER_RULES = [
  { rank: 1, regex: /(?:^|_)1_|clean[_ ]?studio|ghost[_ ]?mannequin/i },
  { rank: 2, regex: /(?:^|_)2_|on[_ -]?model|lifestyle/i },
  { rank: 3, regex: /(?:^|_)3_|flat[_ -]?lay|styled[_ ]?90|overhead/i },
  { rank: 4, regex: /(?:^|_)4_|fabric|macro|zoom/i },
];

export function sortCatalogFiles(files = []) {
  return [...files].sort((a, b) => {
    const rankOf = (file) => {
      const name = String(file?.name || '');
      const hit = SHOT_ORDER_RULES.find(r => r.regex.test(name));
      return hit ? hit.rank : 99;
    };
    return rankOf(a) - rankOf(b);
  });
}

export function cleanPrimaryColor(rawColors = '') {
  let text = String(rawColors || '').trim();
  if (!text) return '';
  const primaryMatch = text.match(/primary\s*:\s*([^|\n]+)/i);
  if (primaryMatch) {
    text = primaryMatch[1].trim();
  } else {
    text = text.split('|')[0].trim();
  }
  return text.slice(0, 70);
}

const tokenize = (str) =>
  String(str || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(w => w && !['wear', 'set', 'sets', 'and', 'for'].includes(w));

export function matchCategoryAndSubcategory(rawCategory = '', catalog = {}) {
  const categories = catalog.categories || [];
  const subcategories = catalog.subcategories || [];
  const rawLower = String(rawCategory || '').toLowerCase();
  const rawTokens = new Set(tokenize(rawCategory));

  // First match main category (check women vs men explicitly so 'women' isn't matched inside 'men').
  let matchedMain = null;
  if (/\bwomen|woman|ladies|girl|kurti|saree|lehenga|salwar|anarkali\b/i.test(rawLower)) {
    matchedMain = categories.find(c => String(c.maincategoryname || '').trim().toLowerCase() === 'women') || null;
  } else if (/\bmen|man|mens|boys|gents\b/i.test(rawLower)) {
    matchedMain = categories.find(c => String(c.maincategoryname || '').trim().toLowerCase() === 'men') || null;
  }
  if (!matchedMain && categories.length) {
    matchedMain = categories.find(c => rawTokens.has(String(c.maincategoryname || '').toLowerCase())) || null;
  }

  let bestSub = null;
  let bestScore = 0;
  const candidateSubs = matchedMain
    ? subcategories.filter(s => subcategoryMatchesMainCategory(s, matchedMain.id, categories))
    : subcategories;

  for (const sub of (candidateSubs.length ? candidateSubs : subcategories)) {
    const subLower = String(sub.subcategoryname || '').toLowerCase();
    const subTokens = tokenize(subLower);
    let score = 0;
    if (subLower && rawLower.includes(subLower)) score += 10;
    for (const tok of subTokens) {
      if (rawTokens.has(tok) || [...rawTokens].some(rt => rt.startsWith(tok) || tok.startsWith(rt))) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestSub = sub;
    }
  }

  if (bestSub && !matchedMain) {
    matchedMain = categories.find(c => idOf(c.id) === idOf(bestSub.maincategoryid)) || null;
  }

  return {
    maincategoryid: matchedMain ? idOf(matchedMain.id) : '',
    subcategoryid: bestSub ? idOf(bestSub.id) : '',
  };
}

function base64ToFile(base64Data, filename = 'flow_image.png', mimeType = 'image/png') {
  const cleanB64 = String(base64Data || '').replace(/^data:[^;]+;base64,/, '');
  const bin = atob(cleanB64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mimeType || 'image/png' });
}

function parseSectionedFlowText(rawText) {
  const sections = {};
  const headerRegex = /^===\s*([A-Z0-9 &/_-]+)\s*===\s*$/gm;
  const matches = [...rawText.matchAll(headerRegex)];
  for (let i = 0; i < matches.length; i += 1) {
    const key = matches[i][1].trim().toUpperCase();
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : rawText.length;
    sections[key] = rawText.slice(start, end).trim();
  }

  const title = sections['SEO PRODUCT TITLE'] || sections['TITLE'] || '';
  const colors = sections['COLOR SHADES'] || sections['COLORS'] || '';
  const descRaw = sections['PRODUCT DESCRIPTION'] || sections['DESCRIPTION'] || '';
  const catRaw = sections['CATEGORY & TAGS'] || sections['CATEGORY'] || '';
  const catLines = catRaw.split('\n').map(l => l.trim()).filter(Boolean);
  const categoryLine = catLines
    .map(l => l.replace(/^category\s*:\s*/i, '').trim())
    .find(l => l && !/^(tags|keywords)\s*:/i.test(l)) || '';
  const tagsLine = catLines.find(l => /^(tags|keywords)\s*:/i.test(l)) || '';
  const tagsFromSection = sections['SEARCH KEYWORDS'] || sections['KEYWORDS'] || '';
  const keywords = (tagsLine.replace(/^(tags|keywords)\s*:\s*/i, '').trim() || tagsFromSection).slice(0, 1000);

  const bulletsFree = descRaw
    .split('\n')
    .map(l => l.replace(/^[•\-*]\s*/, '').trim())
    .filter(Boolean)
    .join(' ');

  return {
    title,
    colors,
    overview: bulletsFree,
    category: categoryLine,
    keywords,
  };
}

function buildDescription(overview = '', bullets = []) {
  const cleanOverview = String(overview || '').trim();
  if (cleanOverview && cleanOverview.length <= 150) return cleanOverview;
  if (cleanOverview) return cleanOverview.slice(0, 147).trim() + '...';
  if (Array.isArray(bullets) && bullets.length) {
    const joined = bullets.map(b => String(b || '').trim()).filter(Boolean).join('. ');
    return joined.length <= 150 ? joined : joined.slice(0, 147).trim() + '...';
  }
  return '';
}

export function parseFlowInput(rawTextOrObj, catalog = {}) {
  let payload = null;
  if (rawTextOrObj && typeof rawTextOrObj === 'object') {
    payload = rawTextOrObj;
  } else {
    const text = String(rawTextOrObj || '').trim();
    if (!text) return null;
    const stripped = text.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
    if (stripped.startsWith('{') || stripped.startsWith('[')) {
      try {
        const parsed = JSON.parse(stripped);
        payload = Array.isArray(parsed) ? parsed[0] : parsed;
      } catch (_) {
        payload = parseSectionedFlowText(text);
      }
    } else if (/===\s*SEO PRODUCT TITLE\s*===/i.test(text) || /===\s*PRODUCT DESCRIPTION\s*===/i.test(text)) {
      payload = parseSectionedFlowText(text);
    } else {
      // Fallback: treat first line as product title and remaining lines as description.
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      payload = { title: lines[0] || '', overview: lines.slice(1).join(' ') };
    }
  }

  if (!payload || typeof payload !== 'object') return null;

  const productname = String(payload.productname || payload.title || '').trim().slice(0, 70);
  const color = cleanPrimaryColor(payload.color || payload.colors || '');
  const description = buildDescription(payload.description || payload.overview || '', payload.bullets);
  const { maincategoryid, subcategoryid } = matchCategoryAndSubcategory(
    `${payload.category || ''} ${productname}`,
    catalog,
  );

  const brands = catalog.brands || [];
  let brandid = '';
  if (payload.brand) {
    const bLower = String(payload.brand).trim().toLowerCase();
    const matchedBrand = brands.find(b => String(b.brandname || '').trim().toLowerCase() === bLower);
    if (matchedBrand) brandid = idOf(matchedBrand.id);
  }
  if (!brandid && brands.length) {
    const doordrape = brands.find(b => /doordrape/i.test(b.brandname || ''));
    brandid = idOf((doordrape || brands[0]).id);
  }

  const files = Array.isArray(payload.images)
    ? sortCatalogFiles(
        payload.images
          .filter(img => img && img.base64)
          .map((img, idx) =>
            base64ToFile(
              img.base64,
              img.filename || `catalog_${idx + 1}.png`,
              img.mimeType || 'image/png',
            )
          )
      )
    : [];

  const rawKeywords = payload.keywords ?? payload.search_keywords ?? payload.searchKeywords ?? payload.tags ?? '';
  const keywords = (Array.isArray(rawKeywords) ? rawKeywords.map(k => String(k || '').trim()).filter(Boolean).join(', ') : String(rawKeywords || '').trim()).slice(0, 1000);

  return {
    productname,
    color,
    description,
    keywords,
    maincategoryid,
    subcategoryid,
    brandid,
    price: payload.mrp || payload.price ? String(payload.mrp || payload.price) : '',
    offerprice: payload.offerprice !== undefined && payload.offerprice !== null && payload.offerprice !== ''
      ? String(payload.offerprice)
      : '',
    offertype: String(payload.offertype || '').trim(),
    sku: String(payload.sku || '').trim(),
    sizes: Array.isArray(payload.sizes) ? payload.sizes.map(s => String(s).trim()).filter(Boolean) : [],
    qty: payload.qty !== undefined && payload.qty !== null && payload.qty !== '' ? String(payload.qty) : '',
    files,
  };
}

export function loadCatalogDefaults() {
  try {
    return JSON.parse(localStorage.getItem(DEFAULTS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export function saveCatalogDefaults(next) {
  try {
    const merged = { ...loadCatalogDefaults(), ...next };
    localStorage.setItem(DEFAULTS_KEY, JSON.stringify(merged));
    return merged;
  } catch {
    return next;
  }
}
