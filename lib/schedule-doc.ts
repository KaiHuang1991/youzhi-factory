import { lineUncovered, openForOrderQty } from "./format";
import { orderMissingBom, orderPartNeeds, orderReadyToPack, waitingPackOrders } from "./part-demand";
import type { InboundTicket, Part, PartSchedule, Product, SalesOrder, StockRow, WorkOrder } from "./types";

export type ScheduleStage = "pending" | "released" | "await_inbound" | "partial" | "done";

export const SCHEDULE_STAGE_LABEL: Record<ScheduleStage, string> = {
  pending: "未交一楼",
  released: "已交一楼",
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

/**
 * 仍待分配的成品所需配件（按成品顺序归账已分配量）。
 * 再排单时不可把已做完款的 partIssues 冲到未齐款上，否则会误判「齐全」。
 */
export function orderPartsPendingAllocate(
  order: SalesOrder,
  input: { products: Product[]; parts: Part[]; stocks: StockRow[] },
) {
  const byPart = new Map<
    string,
    { partId: string; sku: string; name: string; spec: string; unit: string; need: number; covered: number; left: number }
  >();
  const seen = new Set<string>();
  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    const want = productBomNeed(order, line.productId, input);
    const rows: { partId: string; need: number; covered: number; left: number }[] = [];
    let hasGap = false;
    for (const [partId, need] of want) {
      const covered = issuedCoveredForProduct(order, line.productId, partId, input);
      const left = Math.max(0, need - covered);
      if (left > 0) hasGap = true;
      rows.push({ partId, need, covered, left });
    }
    if (!hasGap) continue;
    for (const row of rows) {
      const part = input.parts.find((item) => item.id === row.partId);
      const cur = byPart.get(row.partId) || {
        partId: row.partId,
        sku: part?.sku || "",
        name: part?.name || row.partId,
        spec: part?.spec || "",
        unit: part?.unit || "",
        need: 0,
        covered: 0,
        left: 0,
      };
      cur.need += row.need;
      cur.covered += row.covered;
      cur.left += row.left;
      byPart.set(row.partId, cur);
    }
  }
  return [...byPart.values()];
}

/** 仍有配件缺口的成品 id（与分配按钮同一套归账） */
export function productsNeedingAllocate(order: SalesOrder, input: { products: Product[]; stocks: StockRow[] }) {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    const want = productBomNeed(order, line.productId, input);
    let hasGap = false;
    for (const [partId, need] of want) {
      if (need - issuedCoveredForProduct(order, line.productId, partId, input) > 0) {
        hasGap = true;
        break;
      }
    }
    if (hasGap) ids.push(line.productId);
  }
  return ids;
}

/** 订单所需配件是否全部齐全（每一款待分配成品都能从库存一次配齐；与「分配」按钮一致） */
export function orderPartsComplete(
  order: SalesOrder,
  input: { products: Product[]; parts: Part[]; stocks: StockRow[]; workOrders: WorkOrder[] },
) {
  const needing = productsNeedingAllocate(order, input);
  if (!needing.length) return false;
  const readyIds = new Set(productsReadyToAllocate(order, input).map((item) => item.productId));
  return needing.every((id) => readyIds.has(id));
}

/** 配件相关：包装在制/本单池箱数（成品仓占用 reservedRemaining 不耗配件） */
export function linePartsHeldBoxes(
  line: Pick<SalesOrder["lines"][number], "orderPool" | "qtyToProduce" | "receivedForOrder">,
) {
  const pendingProduce = Math.max(0, line.qtyToProduce - line.receivedForOrder);
  return Math.max(0, line.orderPool + pendingProduce);
}

/**
 * 本行还需要配件覆盖的箱数（成品占用不计配件）：
 * - 已安排/在制包装箱（含超额备货实产）
 * - 或未安排时：扣掉可占用成品后的短差
 * - plannedProduce：表单已填实产时按实产计（可高于短差，例短差 8、要做 12 → 12）
 */
export function linePartsNeedBoxes(
  line: Pick<
    SalesOrder["lines"][number],
    | "boxCount"
    | "deliveredQty"
    | "reservedRemaining"
    | "orderPool"
    | "qtyToProduce"
    | "receivedForOrder"
    | "variantId"
    | "warehouseId"
  >,
  stocks: StockRow[],
  plannedProduce?: number,
) {
  const demandLeft = Math.max(0, line.boxCount - line.deliveredQty);
  const coveredByPack = linePartsHeldBoxes(line);
  const coveredByFg = Math.max(0, line.reservedRemaining);
  const remaining = Math.max(0, demandLeft - coveredByFg - coveredByPack);
  const stock = stocks.find(
    (item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId,
  );
  const avail = stock ? Math.max(0, stock.onHand - stock.reserved) : 0;
  const futureProduce = Math.max(0, remaining - avail);
  const byShortfall = coveredByPack + futureProduce;
  const planned =
    typeof plannedProduce === "number" && Number.isFinite(plannedProduce) && plannedProduce > 0
      ? Math.floor(plannedProduce)
      : 0;
  // 实产可高于短差（多包装进库存），配件按较大者计；成品占用仍不占配件
  return Math.max(byShortfall, planned, coveredByPack);
}

/** 仍由本单持有/在制的箱数（占用+本单池+待入库包装）；缺货箱不占已分配归账 */
export function lineKeptBoxes(line: Pick<SalesOrder["lines"][number], "boxCount" | "deliveredQty" | "reservedRemaining" | "orderPool" | "qtyToProduce" | "receivedForOrder">) {
  const pendingProduce = Math.max(0, line.qtyToProduce - line.receivedForOrder);
  const held = line.reservedRemaining + line.orderPool + pendingProduce;
  return Math.min(Math.max(0, line.boxCount - line.deliveredQty), Math.max(0, held));
}

function bomPiecesFromBoxes(
  line: SalesOrder["lines"][number],
  boxes: number,
  input: { products: Product[] },
) {
  const need = new Map<string, number>();
  const pieces = Math.max(0, boxes) * line.packQty;
  if (pieces <= 0) return need;
  const product = input.products.find((item) => item.id === line.productId);
  for (const link of product?.bom || []) {
    const qty = pieces * Math.max(0, link.qty);
    if (qty > 0) need.set(link.partId, (need.get(link.partId) || 0) + qty);
  }
  return need;
}

function lineOrderBomNeed(
  line: SalesOrder["lines"][number],
  input: { products: Product[]; stocks: StockRow[] },
) {
  return bomPiecesFromBoxes(line, linePartsNeedBoxes(line, input.stocks), input);
}

function lineKeptBomNeed(
  line: SalesOrder["lines"][number],
  input: { products: Product[] },
) {
  // 归账只认包装路径持有箱，成品占用不占配件已分配
  return bomPiecesFromBoxes(line, linePartsHeldBoxes(line), input);
}

function productPartNeed(
  order: SalesOrder,
  productId: string,
  partId: string,
  input: { products: Product[]; stocks?: StockRow[] },
  mode: "full" | "kept",
) {
  let need = 0;
  for (const row of order.lines) {
    if (row.productId !== productId) continue;
    if (mode === "kept") {
      need += lineKeptBomNeed(row, input).get(partId) || 0;
    } else {
      need += lineOrderBomNeed(row, { products: input.products, stocks: input.stocks || [] }).get(partId) || 0;
    }
  }
  return need;
}

/**
 * 共用配件按订单成品顺序归账：
 * 1) 先满足仍持有/在制箱；2) 剩余已分配量再按顺序给尚未占用的缺口。
 * 货被调度走且配件已退回后，缺货款归 0 → 显示未分配。
 */
export function issuedCoveredForProduct(
  order: SalesOrder,
  productId: string,
  partId: string,
  input: { products: Product[]; stocks?: StockRow[] },
) {
  let left = issuedOf(order, partId);
  const productIds: string[] = [];
  const seen = new Set<string>();
  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    productIds.push(line.productId);
  }

  const keptTake = new Map<string, number>();
  for (const id of productIds) {
    const need = productPartNeed(order, id, partId, input, "kept");
    const take = Math.min(need, left);
    keptTake.set(id, take);
    left -= take;
  }

  const gapTake = new Map<string, number>();
  for (const id of productIds) {
    const full = productPartNeed(order, id, partId, input, "full");
    const kept = productPartNeed(order, id, partId, input, "kept");
    const gap = Math.max(0, full - kept);
    const take = Math.min(gap, left);
    gapTake.set(id, take);
    left -= take;
  }

  return (keptTake.get(productId) || 0) + (gapTake.get(productId) || 0);
}

function productBomNeed(order: SalesOrder, productId: string, input: { products: Product[]; stocks: StockRow[] }) {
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

/** 某成品行按「需包装生产」箱数所需配件是否已分配够；纯占用/外购无需配件视为齐 */
export function linePartsIssuedForProduce(
  order: SalesOrder,
  line: SalesOrder["lines"][number],
  _produceBoxes: number,
  input: { products: Product[]; parts: Part[]; stocks: StockRow[] },
) {
  const product = input.products.find((item) => item.id === line.productId);
  if (product?.source === "buy") return true;
  const want = productBomNeed(order, line.productId, input);
  // 成品库存已够、无需生产包装 → 不需要配件
  if (![...want.values()].some((qty) => qty > 0)) return true;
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
    return orderPartsPendingAllocate(order, input).some((line) => {
      if (line.left <= 0) return false;
      const part = input.parts.find((item) => item.id === line.partId);
      if (!part) return false;
      const avail = partAvail(input.stocks, part);
      const withFloor = partsStillWithFloor(input.schedules, input.inbounds, input.workOrders, line.partId);
      return line.left > avail + withFloor;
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
    const needs = orderPartNeeds(order, input.products, input.parts, input.workOrders, input.stocks);
    const hasUnallocated = needs.some((line) => issuedOf(order, line.partId) < line.qty);
    if (hasUnallocated) {
      ids.add(order.id);
      continue;
    }
    if (orderReadyToPack(order, input.products, input.parts, input.workOrders, input.stocks)) {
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
