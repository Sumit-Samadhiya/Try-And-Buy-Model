// Same-origin Edge CDN proxy for dynamic backend media (/media/<path>?w=...&format=webp).
// Never caches error responses so backend cold-starts or re-uploads recover immediately.
const ALLOWED_EXT = /\.(jpe?g|png|webp|avif)$/i;
const ALLOWED_WIDTHS = new Set(['320', '480', '640', '800', '960', '1280', '1600']);

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).end();
  }

  const rawPath = Array.isArray(req.query.path) ? req.query.path.join('/') : String(req.query.path || '');
  const cleanPath = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\0') || !ALLOWED_EXT.test(cleanPath)) {
    return res.status(400).end();
  }

  const params = new URLSearchParams();
  if (req.query.w && ALLOWED_WIDTHS.has(String(req.query.w))) {
    params.set('w', String(req.query.w));
  }
  if (req.query.format === 'webp') {
    params.set('format', 'webp');
  }
  if (req.query.thumbnail === '1') {
    params.set('thumbnail', '1');
  }
  const qs = params.toString();

  try {
    const origin = new URL(process.env.CATALOG_ORIGIN || process.env.REACT_APP_API_URL || 'https://doordrape-backend.onrender.com');
    if (origin.protocol !== 'https:') throw new Error('HTTPS origin required');

    const upstreamUrl = `${origin.origin}/media/${cleanPath}${qs ? `?${qs}` : ''}`;
    const response = await fetch(upstreamUrl, {
      method: req.method,
      headers: { Accept: 'image/webp,image/avif,image/*,*/*' },
      signal: AbortSignal.timeout(25000),
      redirect: 'error',
    });

    if (!response.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(response.status === 404 ? 404 : 503).end();
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).end();
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vercel-CDN-Cache-Control', 'public, s-maxage=604800, stale-while-revalidate=2592000');
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=604800, stale-while-revalidate=2592000');
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    const etag = response.headers.get('etag');
    if (etag) res.setHeader('ETag', etag);

    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    return res.status(200).send(buffer);
  } catch (_) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).end();
  }
};
