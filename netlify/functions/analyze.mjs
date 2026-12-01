// Netlify Function to fetch and extract a public webpage's structure & text
// so the AI can analyze live websites without browser CORS restrictions.

function corsHeaders(req) {
  const origin = req.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function jsonResponse(req, data, status = 200) {
  return Response.json(data, {
    status,
    headers: corsHeaders(req),
  });
}

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function decodeEntities(str) {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function extractPageSummary(html, finalUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '(No title)';

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const description = metaDescMatch ? decodeEntities(metaDescMatch[1].trim()) : '';

  const viewportMatch = html.match(/<meta[^>]+name=["']viewport["'][^>]*>/i);
  const langMatch = html.match(/<html[^>]+lang=["']([^"']+)["']/i);

  const headings = [];
  const headingRegex = /<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let hMatch;
  while ((hMatch = headingRegex.exec(html)) !== null && headings.length < 20) {
    const clean = decodeEntities(hMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (clean) headings.push(`${hMatch[1].toUpperCase()}: ${clean.slice(0, 120)}`);
  }

  const scriptCount = (html.match(/<script\b/gi) || []).length;
  const stylesheetCount = (html.match(/<link[^>]+rel=["']stylesheet["']/gi) || []).length;
  const imageCount = (html.match(/<img\b/gi) || []).length;
  const imagesMissingAlt = (html.match(/<img\b(?![^>]*\balt=)[^>]*>/gi) || []).length;
  const linkCount = (html.match(/<a\b/gi) || []).length;
  const formCount = (html.match(/<form\b/gi) || []).length;

  const techHints = [];
  if (/__NEXT_DATA__|_next\/static/i.test(html)) techHints.push('Next.js');
  if (/__NUXT__/i.test(html)) techHints.push('Nuxt');
  if (/data-reactroot|react-dom/i.test(html)) techHints.push('React');
  if (/ng-version/i.test(html)) techHints.push('Angular');
  if (/svelte/i.test(html)) techHints.push('Svelte');
  if (/tailwind|tw-/i.test(html)) techHints.push('Tailwind CSS');
  if (/wp-content|wp-includes/i.test(html)) techHints.push('WordPress');
  if (/cdn\.shopify\.com/i.test(html)) techHints.push('Shopify');
  if (/webflow/i.test(html)) techHints.push('Webflow');

  const textContent = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ).slice(0, 4500);

  return {
    url: finalUrl,
    title,
    description,
    lang: langMatch ? langMatch[1] : 'not set',
    hasViewportMeta: Boolean(viewportMatch),
    headings,
    stats: {
      htmlBytes: html.length,
      scripts: scriptCount,
      stylesheets: stylesheetCount,
      images: imageCount,
      imagesMissingAlt,
      links: linkCount,
      forms: formCount,
    },
    techHints,
    textExcerpt: textContent,
  };
}

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed. Use POST.' }, 405);
  }

  try {
    const body = await req.json().catch(() => null);
    let rawUrl = String(body?.url || '').trim();

    if (!rawUrl) {
      return jsonResponse(req, { error: 'Please provide a website URL.' }, 400);
    }

    if (!/^https?:\/\//i.test(rawUrl)) {
      rawUrl = `https://${rawUrl}`;
    }

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return jsonResponse(req, { error: 'Invalid URL format.' }, 400);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return jsonResponse(req, { error: 'Only http:// and https:// URLs are supported.' }, 400);
    }

    if (isBlockedHost(parsed.hostname)) {
      return jsonResponse(req, { error: 'Private or local network URLs cannot be analyzed.' }, 400);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    const response = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'OpenRouterStudioBot/1.0 (+https://netlify.com)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      },
    }).finally(() => clearTimeout(timeout));

    if (!response.ok) {
      return jsonResponse(req, { error: `Target website returned HTTP ${response.status}.` }, 502);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/') && !contentType.includes('xml') && !contentType.includes('json')) {
      return jsonResponse(req, { error: `Unsupported content type: ${contentType}` }, 400);
    }

    const fullText = await response.text();
    const cappedHtml = fullText.slice(0, 250_000);
    const summary = extractPageSummary(cappedHtml, response.url || parsed.toString());

    return jsonResponse(req, { summary }, 200);
  } catch (err) {
    if (err?.name === 'AbortError') {
      return jsonResponse(req, { error: 'Timed out while fetching that website (10s limit).' }, 504);
    }
    console.error('[/api/analyze] Error:', err);
    return jsonResponse(req, { error: err?.message || 'Failed to fetch the target website.' }, 500);
  }
};

export const config = {
  path: '/api/analyze',
};
