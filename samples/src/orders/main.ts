// Seeded bug: the orders API answers 500, and the page shows a generic error.

interface Order {
  id: string;
  total: number;
}

async function loadOrders(): Promise<void> {
  const status = document.getElementById('status')!;
  status.textContent = 'Loading…';
  const res = await fetch('/api/orders?page=1', { headers: { Authorization: 'Bearer sample-secret-token-123456', Accept: 'application/json' } });
  if (!res.ok) {
    const body = (await res.json()) as { error: string };
    console.error(`Could not load orders: ${res.status} ${body.error}`);
    status.textContent = 'Something went wrong. Please try again.';
    return;
  }
  const orders = (await res.json()) as Order[];
  status.textContent = `${orders.length} orders`;
}

document.getElementById('load')!.addEventListener('click', () => {
  void loadOrders();
});
