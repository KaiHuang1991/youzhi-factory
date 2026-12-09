import { lineUncovered, openForOrderQty } from "./format";
import { orderMissingBom, orderPartNeeds, orderReadyToPack, waitingPackOrders } from "./part-demand";
import type { InboundTicket, Part, PartSchedule, Product, SalesOrder, StockRow, WorkOrder } from "./types";

export type ScheduleStage = "pending" | "released" | "await_inbound" | "partial" | "done";

export const SCHEDULE_STAGE_LABEL: Record<ScheduleStage, string> = {
  pending: "待排单",
  released: "已排单",
  await_inbound: "待配件入库",
  partial: "部分完成",
  done: "已完成",
};

export function partReceived(inbounds: InboundTicket[], scheduleId: string) {
  const got: Record<string, number> = {};
  for (const ticket of inbounds) {
    if (ticket.scheduleId !== scheduleId || ticket.source !== "part" || ticket.status === "rejected") continue;
    for (const line of ticket.lines) got[line.itemId] = (got[line.itemId] || 0) + (line.actualForOrder ?? line.forOrderQty);
  }
  return got;
}

/** 已交给一楼、还没收齐的数量，不算进「还要再安排」 */
export function partsStillWithFloor(schedules: PartSchedule[], inbounds: InboundTicket[], workOrders: Pick<WorkOrder, "scheduleId" | "status">[], partId: string) {
  let sum = 0;
  for (const ticket of schedules) {
    if (ticket.status !== "released") continue;
    if (scheduleStage(ticket, inbounds, workOrders) === "done") continue;
    const line = ticket.lines.find((item) => item.partId === partId);
    if (!line) continue;
    const got = partReceived(inbounds, ticket.id)[partId] || 0;
    sum += Math.max(0, line.qty - got);
  }
  return sum;
}

function partAvail(stocks: StockRow[], part: Pick<Part, "id" | "warehouseId">) {
  const row = stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
  return row ? row.onHand - row.reserved : 0;
}

function issuedOf(order: Pick<SalesOrder, "partIssues">, partId: string) {
  return (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
}

/** 订单所需配件是否全部齐全（每种缺口都能从库存一次配齐） */
export function orderPartsComplete(
  order: SalesOrder,
  input: { products: Product[]; parts: Part[]; stocks: StockRow[]; workOrders: WorkOrder[] },
) {
  const needs = orderPartNeeds(order, input.products, input.parts, input.workOrders);
  if (!needs.length) return false;
  const gaps = needs.map((line) => ({ partId: line.partId, left: Math.max(0, line.qty - issuedOf(order, line.partId)) })).filter((line) => line.left > 0);
  if (!gaps.length) return false;
  return gaps.every((line) => {
    const part = input.parts.find((item) => item.id === line.partId);
    return part ? partAvail(input.stocks, part) >= line.left : false;
  });
}

function lineOrderBomNeed(
  line: SalesOrder["lines"][number],
  input: { products: Product[] },
) {
  const need = new Map<string, number>();
  const pieces = line.boxCount * line.packQty;
  if (pieces <= 0) return need;
  const product = input.products.find((item) => item.id === line.productId);
  for (const link of product?.bom || []) {
    const qty = pieces * Math.max(0, link.qty);
    if (qty > 0) need.set(link.partId, (need.get(link.partId) || 0) + qty);
  }
  return need;
}

/** 共用配件按订单行出现的成品顺序归账：先出现的款先占用已分配量 */
export function issuedCoveredForProduct(
  order: SalesOrder,
  productId: string,
  partId: string,
  input: { products: Product[] },
) {
  let left = issuedOf(order, partId);
  const seen = new Set<string>();
  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    let need = 0;
    for (const row of order.lines) {
      if (row.productId !== line.productId) continue;
      need += lineOrderBomNeed(row, input).get(partId) || 0;
    }
    const take = Math.min(need, left);
    left -= take;
    if (line.productId === productId) return take;
  }
  return 0;
}

function productBomNeed(order: SalesOrder, productId: string, input: { products: Product[] }) {
  const need = new Map<string, number>();
  for (const row of order.lines) {
    if (row.productId !== productId) continue;
    for (const [partId, qty] of lineOrderBomNeed(row, input)) {
      need.set(partId, (need.get(partId) || 0) + qty);
    }
  }
  return need;
}

/** 按成品分组：哪些款配件库存已够可先分配 */
export function productsReadyToAllocate(
  order: SalesOrder,
  input: { products: Product[]; parts: Part[]; stocks: StockRow[]; workOrders: WorkOrder[] },
) {
  const ready: { productId: string; label: string; lineIds: string[] }[] = [];
  const seen = new Set<string>();
  const availLeft = new Map<string, number>();
  for (const part of input.parts) availLeft.set(part.id, partAvail(input.stocks, part));

  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    const group = order.lines.filter((item) => item.productId === line.productId);
    const want = productBomNeed(order, line.productId, input);
    const toIssue = new Map<string, number>();
    for (const [partId, need] of want) {
      const covered = issuedCoveredForProduct(order, line.productId, partId, input);
      const gap = Math.max(0, need - covered);
      if (gap > 0) toIssue.set(partId, gap);
    }
    if (![...toIssue.values()].some((qty) => qty > 0)) continue;
    let ok = true;
    for (const [partId, qty] of toIssue) {
      if ((availLeft.get(partId) || 0) < qty) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const [partId, qty] of toIssue) availLeft.set(partId, (availLeft.get(partId) || 0) - qty);
    const product = input.products.find((item) => item.id === line.productId);
    ready.push({
      productId: line.productId,
      lineIds: group.map((item) => item.id),
      label: product
        ? product.sku && product.sku !== product.name
          ? `${product.sku} ${product.name}`
          : product.name || product.sku
        : line.sku,
    });
  }
  return ready;
}

/** 某成品行按订单箱数所需配件是否已分配够（可先安排该款包装；未关联配件不算齐；外购无需配件） */
export function linePartsIssuedForProduce(
  order: SalesOrder,
  line: SalesOrder["lines"][number],
  _produceBoxes: number,
  input: { products: Product[]; parts: Part[] },
) {
  const product = input.products.find((item) => item.id === line.productId);
  if (product?.source === "buy") return true;
  const want = productBomNeed(order, line.productId, input);
  if (![...want.values()].some((qty) => qty > 0)) return false;
  for (const [partId, need] of want) {
    if (issuedCoveredForProduct(order, line.productId, partId, input) < need) return false;
  }
  return true;
}

/** 待排单，或已部分包装但仍有未排款、可继续分配的订单 */
function ordersOpenForAllocate(orders: SalesOrder[], workOrders: WorkOrder[]) {
  const seen = new Set<string>();
  const list: SalesOrder[] = [];
  for (const order of waitingPackOrders(orders)) {
    seen.add(order.id);
    list.push(order);
  }
  for (const order of orders) {
    if (seen.has(order.id)) continue;
    if (!["in_production", "ready_to_deliver", "production_done", "partial_delivered"].includes(order.status)) continue;
    const deferred = order.lines.some(
      (line) =>
        line.qtyToProduce === 0 &&
        line.qtyFromStock === 0 &&
        lineUncovered(line, openForOrderQty(workOrders, order.id, line.id)) > 0,
    );
    if (!deferred) continue;
    seen.add(order.id);
    list.push(order);
  }
  return list;
}

/** 库存已够、可以立刻点「分配」的待处理订单（整单齐或至少一款齐；含部分包装后继续分其它款） */
export function ordersReadyToAllocate(input: {
  orders: SalesOrder[];
  products: Product[];
  parts: Part[];
  stocks: StockRow[];
  workOrders: WorkOrder[];
}) {
  return ordersOpenForAllocate(input.orders, input.workOrders).filter(
    (order) => orderPartsComplete(order, input) || productsReadyToAllocate(order, input).length > 0,
  );
}

/** 侧栏「排单」角标：仅「还需一楼生产」+ 草稿。配件已够可分配的改计到销售单。 */
export function schedulePackagingBadge(input: {
  schedules: PartSchedule[];
  inbounds: InboundTicket[];
  workOrders: WorkOrder[];
  orders: SalesOrder[];
  products: Product[];
  parts: Part[];
  stocks: StockRow[];
}) {
  const drafts = input.schedules.filter((ticket) => ticket.status === "draft").length;
  const arrangeWaiting = waitingPackOrders(input.orders).filter((order) => {
    const needs = orderPartNeeds(order, input.products, input.parts, input.workOrders);
    return needs.some((line) => {
      const left = Math.max(0, line.qty - issuedOf(order, line.partId));
      if (left <= 0) return false;
      const part = input.parts.find((item) => item.id === line.partId);
      if (!part) return false;
      const avail = partAvail(input.stocks, part);
      const withFloor = partsStillWithFloor(input.schedules, input.inbounds, input.workOrders, line.partId);
      return left > avail + withFloor;
    });
  }).length;
  return drafts + arrangeWaiting;
}

/** 侧栏「销售单」包装角标：待分配 / 还缺 / 可包装（与销售单页「待分配」看板一致） */
export function packagingOrdersBadge(input: {
  orders: SalesOrder[];
  products: Product[];
  parts: Part[];
  stocks: StockRow[];
  workOrders: WorkOrder[];
}) {
  const ids = new Set<string>();
  for (const order of ordersOpenForAllocate(input.orders, input.workOrders)) {
    const needs = orderPartNeeds(order, input.products, input.parts, input.workOrders);
    const hasUnallocated = needs.some((line) => issuedOf(order, line.partId) < line.qty);
    if (hasUnallocated) {
      ids.add(order.id);
      continue;
    }
    if (orderReadyToPack(order, input.products, input.parts, input.workOrders)) {
      ids.add(order.id);
      continue;
    }
    if (needs.length > 0 && needs.every((line) => issuedOf(order, line.partId) >= line.qty)) {
      ids.add(order.id);
      continue;
    }
    if (!needs.length && !orderMissingBom(order, input.products) && waitingPackOrders([order]).length > 0) {
      ids.add(order.id);
    }
  }
  return ids.size;
}

/** 侧栏「配件库存」角标：未读的配件入库提醒 */
export function partsInboundBadge(notifications: { title: string; href?: string; read?: boolean }[]) {
  return notifications.filter((note) => !note.read && (note.title === "配件入库" || note.href === "/parts/stock")).length;
}

export function scheduleAccepted(workOrders: Pick<WorkOrder, "scheduleId" | "status">[], scheduleId: string) {
  return workOrders.some((wo) => wo.scheduleId === scheduleId && (wo.status === "done_pending_inbound" || wo.status === "in_progress" || wo.status === "completed"));
}

export function scheduleStage(ticket: PartSchedule, inbounds: InboundTicket[], workOrders: Pick<WorkOrder, "scheduleId" | "status">[]): ScheduleStage {
  if (ticket.status !== "released") return "pending";
  const got = partReceived(inbounds, ticket.id);
  const done = ticket.lines.filter((line) => (got[line.partId] || 0) >= line.qty).length;
  if (ticket.lines.length > 0 && done === ticket.lines.length) return "done";
  if (done > 0) return "partial";
  if (scheduleAccepted(workOrders, ticket.id)) return "await_inbound";
  return "released";
}

export function scheduleStageClass(stage: ScheduleStage) {
  if (stage === "done") return "mz-ok";
  if (stage === "partial" || stage === "released") return "mz-mid";
  return "mz-bad";
}
