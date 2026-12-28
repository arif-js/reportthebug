const STRICT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'";

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/orders') return json(500, { error: 'database connection refused' });
    if (url.pathname === '/api/ping') return json(200, { ok: true });
    if (url.pathname === '/api/cart') return json(200, { items: 2 });
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    if (url.pathname.startsWith('/strict')) {
      headers.set('Content-Security-Policy', STRICT_CSP);
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
};
