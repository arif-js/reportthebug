export function onRequest() {
  return new Response(JSON.stringify({ error: 'database connection refused' }), {
    status: 500,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  });
}
