import { lineUncovered, openForOrderQty } from "./format";

type NeedLine = {
  id: string;
  productId: string;
  sku?: string;
  productName?: string;
  variantId?: string;
  warehouseId?: string;
  boxCount: number;
  packQty: number;
  deliveredQty: number;
  reservedRemaining: number;
  orderPool: number;
  qtyToProduce?: number;
  receivedForOrder?: number;
};

type NeedOrder = {
  id: string;
  orderNo: string;
  customerName: string;
  orderDate?: string;
  status: string;
  reschedule?: boolean;
  lines: NeedLine[];
  partIssues?: { partId: string; qty: number }[];
};

type NeedProduct = { id: string; sku?: string; name?: string; source?: "make" | "buy"; bom?: { partId: string; qty: number }[] };

export function isBuyProduct(product: Pick<NeedProduct, "source"> | undefined | null) {
  return product?.source === "buy";
}
type NeedPart = { id: string; sku: string; name: string; spec: string; unit: string; warehouseId: string };
type NeedStock = { itemType: string; itemId: string; warehouseId: string; onHand: number; reserved: number };
type NeedWo = { orderId: string; status: string; lines: { orderLineId: string; qtyForOrder: number }[] };

export type PartRollupOrder = { orderId: string; orderNo: string; customerName: string; qty: number };

export type PartRollup = {
  partId: string;
  sku: string;
  name: string;
  spec: string;
  unit: string;
  need: number;
  avail: number;
  short: number;
  orders: PartRollupOrder[];
};

export function waitingPackOrders<T extends { status: string; reschedule?: boolean }>(orders: T[]) {
  return orders.filter((order) => order.status === "pending_schedule" || order.status === "schedule_rejected");
}

function issuedQtyOf(order: Pick<NeedOrder, "partIssues">, partId: string) {
  return (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
}

/** 订单是否仍有自制成品未关联配件（外购不算；未关联不算可包装） */
export function orderMissingBom(order: Pick<NeedOrder, "lines">, products: NeedProduct[]) {
  return order.lines.some((line) => {
    const product = products.find((item) => item.id === line.productId);
    if (isBuyProduct(product)) return false;
    return !(product?.bom || []).some((link) => link.qty > 0);
  });
}

/** 待排单里仍有未关联配件成品的销售单（全部关联后不再出现） */
export function ordersMissingBom<T extends NeedOrder>(orders: T[], products: NeedProduct[]) {
  return waitingPackOrders(orders).filter((order) => orderMissingBom(order, products));
}

/** 订单中尚未关联配件的自制成品（去重；外购不列入） */
export function unlinkedBomProducts(order: Pick<NeedOrder, "lines">, products: NeedProduct[]) {
  const seen = new Set<string>();
  const rows: { productId: string; sku: string; name: string }[] = [];
  for (const line of order.lines) {
    if (!line.productId || seen.has(line.productId)) continue;
    seen.add(line.productId);
    const product = products.find((item) => item.id === line.productId);
    if (isBuyProduct(product)) continue;
    if ((product?.bom || []).some((link) => link.qty > 0)) continue;
    rows.push({
      productId: line.productId,
      sku: (product?.sku || line.sku || "").trim(),
      // 档案缺失时回退订单行上的成品名，避免列表显示「—」
      name: (product?.name || line.productName || "").trim(),
    });
  }
  return rows;
}

/** 配件已全部分配（或全外购/纯占用无需配件），可以安排包装的订单 */
export function orderReadyToPack(
  order: NeedOrder,
  products: NeedProduct[],
  parts: NeedPart[],
  workOrders: NeedWo[],
  stocks: NeedStock[] = [],
) {
  if (order.status === "schedule_rejected") return false;
  if (order.status !== "pending_schedule" && !order.reschedule) return false;
  // 自制成品未关联配件时不算可包装（无 BOM 时 needs 也会为空，必须先拦）
  if (orderMissingBom(order, products)) return false;
  const needs = orderPartNeeds(order, products, parts, workOrders, stocks);
  // 无配件需求：全外购，或成品库存已够可纯占用
  if (!needs.length) return true;
  return needs.every((line) => issuedQtyOf(order, line.partId) >= line.qty);
}

export function ordersReadyToPack(input: {
  orders: NeedOrder[];
  products: NeedProduct[];
  parts: NeedPart[];
  workOrders: NeedWo[];
  stocks?: NeedStock[];
}) {
  return input.orders.filter((order) =>
    orderReadyToPack(order, input.products, input.parts, input.workOrders, input.stocks || []),
  );
}

/** 需分配配件的件数：只计包装生产箱，成品可占用部分不计 */
export function orderPartPieces(
  order: NeedOrder,
  line: NeedLine,
  workOrders: NeedWo[],
  stocks: NeedStock[] = [],
) {
  const pendingProduce = Math.max(0, (line.qtyToProduce || 0) - (line.receivedForOrder || 0));
  const coveredByPack = Math.max(0, line.orderPool + pendingProduce);
  const coveredByFg = Math.max(0, line.reservedRemaining);
  const demandLeft = Math.max(0, line.boxCount - line.deliveredQty);
  const remaining = Math.max(0, demandLeft - coveredByFg - coveredByPack);
  const stock = stocks.find(
    (item) =>
      item.itemType === "variant" &&
      item.itemId === (line.variantId || "") &&
      item.warehouseId === (line.warehouseId || ""),
  );
  const avail = stock ? Math.max(0, stock.onHand - stock.reserved) : 0;
  // 无库存数据时退回 uncovered（再排单/旧调用兼容）
  if (!stocks.length) {
    const boxes = order.reschedule
      ? Math.max(0, lineUncovered(line, openForOrderQty(workOrders, order.id, line.id)))
      : Math.max(0, line.boxCount - line.deliveredQty - coveredByFg);
    return boxes * line.packQty;
  }
  const futureProduce = Math.max(0, remaining - avail);
  return (coveredByPack + futureProduce) * line.packQty;
}

export function orderPartNeeds(
  order: NeedOrder,
  products: NeedProduct[],
  parts: NeedPart[],
  workOrders: NeedWo[],
  stocks: NeedStock[] = [],
) {
  const rows = new Map<string, { partId: string; sku: string; name: string; spec: string; unit: string; qty: number }>();
  for (const line of order.lines) {
    const pieces = orderPartPieces(order, line, workOrders, stocks);
    if (pieces <= 0) continue;
    const product = products.find((item) => item.id === line.productId);
    for (const link of product?.bom || []) {
      const part = parts.find((item) => item.id === link.partId);
      if (!part) continue;
      const qty = pieces * Math.max(0, link.qty);
      if (qty <= 0) continue;
      const row = rows.get(part.id) || { partId: part.id, sku: part.sku, name: part.name, spec: part.spec, unit: part.unit, qty: 0 };
      row.qty += qty;
      rows.set(part.id, row);
    }
  }
  return [...rows.values()];
}

export function rollupWaitingParts(input: {
  orders: NeedOrder[];
  products: NeedProduct[];
  parts: NeedPart[];
  stocks: NeedStock[];
  workOrders: NeedWo[];
}) {
  const waiting = waitingPackOrders(input.orders);
  const rows = new Map<string, PartRollup>();
  const byOrder = new Map<string, Map<string, number>>();

  function availOf(part: NeedPart) {
    const stock = input.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
    return stock ? stock.onHand - stock.reserved : 0;
  }

  for (const order of waiting) {
    const mine = new Map<string, number>();
    for (const line of order.lines) {
      const pieces = orderPartPieces(order, line, input.workOrders, input.stocks);
      if (pieces <= 0) continue;
      const product = input.products.find((item) => item.id === line.productId);
      for (const link of product?.bom || []) {
        const part = input.parts.find((item) => item.id === link.partId);
        if (!part) continue;
        const qty = pieces * Math.max(0, link.qty);
        if (qty <= 0) continue;
        mine.set(part.id, (mine.get(part.id) || 0) + qty);
        const row = rows.get(part.id) || {
          partId: part.id,
          sku: part.sku,
          name: part.name,
          spec: part.spec,
          unit: part.unit,
          need: 0,
          avail: availOf(part),
          short: 0,
          orders: [],
        };
        row.need += qty;
        const found = row.orders.find((item) => item.orderId === order.id);
        if (found) found.qty += qty;
        else row.orders.push({ orderId: order.id, orderNo: order.orderNo, customerName: order.customerName, qty });
        rows.set(part.id, row);
      }
    }
    byOrder.set(order.id, mine);
  }

  const list = [...rows.values()].map((row) => ({ ...row, short: Math.max(0, row.need - row.avail) }));
  list.sort((a, b) => b.short - a.short || a.sku.localeCompare(b.sku));
  const ready: Record<string, boolean> = {};
  for (const order of waiting) {
    const mine = byOrder.get(order.id) || new Map<string, number>();
    ready[order.id] =
      mine.size > 0 &&
      [...mine.entries()].every(([partId, qty]) => {
        const row = list.find((item) => item.partId === partId);
        return qty <= (row?.avail || 0);
      });
  }
  return { rows: list, ready };
}

export function partShortages(input: {
  orders: NeedOrder[];
  products: NeedProduct[];
  parts: NeedPart[];
  workOrders: NeedWo[];
  stocks?: NeedStock[];
}) {
  const rows = new Map<string, { partId: string; sku: string; name: string; spec: string; unit: string; short: number }>();
  const stocks = input.stocks || [];
  for (const order of waitingPackOrders(input.orders)) {
    const own = new Map<string, { sku: string; name: string; spec: string; unit: string; qty: number }>();
    for (const line of order.lines) {
      const pieces = orderPartPieces(order, line, input.workOrders, stocks);
      if (pieces <= 0) continue;
      const product = input.products.find((item) => item.id === line.productId);
      for (const link of product?.bom || []) {
        const part = input.parts.find((item) => item.id === link.partId);
        if (!part) continue;
        const qty = pieces * Math.max(0, link.qty);
        if (qty <= 0) continue;
        const row = own.get(part.id) || { sku: part.sku, name: part.name, spec: part.spec, unit: part.unit, qty: 0 };
        row.qty += qty;
        own.set(part.id, row);
      }
    }
    for (const issue of order.partIssues || []) {
      const row = own.get(issue.partId);
      if (row) row.qty = Math.max(0, row.qty - issue.qty);
    }
    for (const [partId, row] of own) {
      if (row.qty <= 0) continue;
      const total = rows.get(partId) || { partId, sku: row.sku, name: row.name, spec: row.spec, unit: row.unit, short: 0 };
      total.short += row.qty;
      rows.set(partId, total);
    }
  }
  return [...rows.values()].filter((row) => row.short > 0).sort((a, b) => b.short - a.short || a.sku.localeCompare(b.sku));
}
