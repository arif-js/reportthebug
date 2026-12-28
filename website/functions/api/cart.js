export function onRequest() {
  return new Response(JSON.stringify({ items: 2 }), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  });
}
