// ============================================================================
// CHANGE YOUR MODEL HERE
// Hardcoded on the backend so visitors cannot override the model from the browser.
// Must keep the `:free` suffix to use the free NVIDIA Nemotron 3.5 Super VL model.
// Browse free models at: https://openrouter.ai/models?q=free
// ============================================================================
const MODEL = 'nvidia/nemotron-3.5-super-vl:free';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const ALLOWED_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);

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

function getApiKey() {
  if (typeof Netlify !== 'undefined' && Netlify?.env?.get) {
    return Netlify.env.get('OPENROUTER_API_KEY');
  }
  return process.env.OPENROUTER_API_KEY;
}

export default async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed. Use POST.' }, 405);
  }

  const apiKey = getApiKey();
  if (!apiKey || apiKey === 'your_key_here') {
    return jsonResponse(
      req,
      {
        error:
          'Server is missing OPENROUTER_API_KEY. Set it in .env.local (local) or Netlify Environment Variables with Functions scope (production).',
      },
      500
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const rawMessages = body?.messages;

    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
      return jsonResponse(
        req,
        { error: 'Request body must include a non-empty "messages" array.' },
        400
      );
    }

    // Validate reasoning effort against strict allowlist (defaults to "medium")
    const requestedEffort = typeof body?.effort === 'string' ? body.effort.toLowerCase().trim() : 'medium';
    const effort = ALLOWED_EFFORTS.has(requestedEffort) ? requestedEffort : 'medium';

    // Sanitize messages: only forward valid roles and content
    const allowedRoles = new Set(['system', 'user', 'assistant']);
    const messages = rawMessages
      .filter(
        (m) =>
          m &&
          typeof m === 'object' &&
          allowedRoles.has(m.role) &&
          (typeof m.content === 'string' || Array.isArray(m.content))
      )
      .slice(-24)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    if (messages.length === 0) {
      return jsonResponse(req, { error: 'No valid messages provided.' }, 400);
    }

    const referer = req.headers.get('origin') || req.url || 'http://localhost:3000';

    const upstream = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': referer,
        'X-Title': 'OpenRouter Studio',
      },
      // Model is strictly hardcoded here — any client-supplied model is ignored
      body: JSON.stringify({
        model: MODEL,
        messages,
        reasoning: { effort },
      }),
    });

    const data = await upstream.json().catch(() => null);

    if (!upstream.ok) {
      const upstreamMessage =
        data?.error?.message ||
        data?.message ||
        `OpenRouter returned HTTP ${upstream.status}`;
      return jsonResponse(req, { error: upstreamMessage, status: upstream.status }, upstream.status);
    }

    return jsonResponse(req, { ...data, applied_effort: effort }, 200);
  } catch (err) {
    console.error('[/api/chat] Error:', err);
    return jsonResponse(
      req,
      { error: err?.message || 'Unexpected server error while contacting OpenRouter.' },
      500
    );
  }
};

export const config = {
  path: '/api/chat',
};
