import { applyCoupon, subtotal, type Item } from './cart';

const items: Item[] = [
  { name: 'Blue mug', price: 12, qty: 2 },
  { name: 'Tea sampler', price: 18, qty: 1 },
];

function money(n: number): string {
  return `$${n.toFixed(2)}`;
}

const list = document.getElementById('items')!;
for (const item of items) {
  const li = document.createElement('li');
  li.textContent = `${item.name} × ${item.qty} · ${money(item.price * item.qty)}`;
  list.append(li);
}
const totalEl = document.getElementById('total')!;
totalEl.textContent = money(subtotal(items));

document.getElementById('apply')!.addEventListener('click', () => {
  const code = (document.getElementById('coupon') as HTMLInputElement).value;
  console.info('Applying coupon');
  totalEl.textContent = money(applyCoupon(items, code));
});
