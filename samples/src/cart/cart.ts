// Seeded bug: applying a coupon code that the shop does not know reads `discount` from
// an undefined coupon and throws a TypeError.

export interface Item {
  name: string;
  price: number;
  qty: number;
}

export interface Coupon {
  code: string;
  discount: number;
}

const COUPONS: Coupon[] = [{ code: 'WELCOME10', discount: 0.1 }];

export function subtotal(items: Item[]): number {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

export function findCoupon(code: string): Coupon | undefined {
  return COUPONS.find((c) => c.code === code.trim().toUpperCase());
}

export function applyCoupon(items: Item[], code: string): number {
  const coupon = findCoupon(code);
  const total = subtotal(items);
  return total - total * (coupon as Coupon).discount;
}
