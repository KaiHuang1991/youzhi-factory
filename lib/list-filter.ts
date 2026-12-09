import { isoDay, payBucket, shipBucket } from "./format";
import type { Product, SalesOrder } from "./types";

export function queryOf(values: Record<string, string>, key: string) {
  return (values[key] || "").trim().toLowerCase();
}

export function filtering(values: Record<string, string>) {
  return Object.values(values).some((item) => item.trim());
}

export function textHit(value: string | number | undefined | null, query: string) {
  if (!query) return true;
  return String(value ?? "").toLowerCase().includes(query);
}

export function dateHit(value: string | undefined, from: string, to: string) {
  const day = isoDay(value);
  if (from && (!day || day < from)) return false;
  if (to && (!day || day > to)) return false;
  return true;
}

export function salesOrderMatch(order: SalesOrder, values: Record<string, string>) {
  const customer = queryOf(values, "customer");
  if (customer && !`${order.customerName} ${order.contact}`.toLowerCase().includes(customer)) return false;
  if (!textHit(order.contact, queryOf(values, "phone"))) return false;
  if (!textHit(order.orderNo, queryOf(values, "orderNo"))) return false;
  const remark = queryOf(values, "remark");
  if (remark && !`${order.remark} ${order.lines.map((line) => line.remark).join(" ")}`.toLowerCase().includes(remark)) return false;
  if (values.ship && shipBucket(order) !== values.ship) return false;
  if (values.pay && payBucket(order) !== values.pay) return false;
  if (!dateHit(order.orderDate, values.from || "", values.to || "")) return false;
  const product = queryOf(values, "product");
  if (product && !order.lines.some((line) => `${line.sku} ${line.productName}`.toLowerCase().includes(product))) return false;
  const color = queryOf(values, "color");
  if (color && !order.lines.some((line) => line.color.toLowerCase().includes(color))) return false;
  if (!textHit(order.creatorName, queryOf(values, "sales"))) return false;
  if (!textHit(order.address, queryOf(values, "address"))) return false;
  return true;
}

export function productMatch(product: Product, values: Record<string, string>) {
  if (!textHit(product.sku, queryOf(values, "sku"))) return false;
  if (!textHit(product.name, queryOf(values, "name"))) return false;
  if (values.category && product.category !== values.category) return false;
  const color = queryOf(values, "color");
  if (color && !product.variants.some((variant) => variant.color.toLowerCase().includes(color))) return false;
  if (values.tag && !product.tags.includes(values.tag)) return false;
  if (!textHit(product.remark, queryOf(values, "remark"))) return false;
  if (values.warehouseId && product.warehouseId !== values.warehouseId) return false;
  return true;
}

export function unique(values: Array<string | undefined>) {
  return [...new Set(values.map((item) => (item || "").trim()).filter(Boolean))];
}
