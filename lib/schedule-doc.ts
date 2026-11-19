import { orderPartNeeds, waitingPackOrders } from "./part-demand";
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

/** 库存已够、可以立刻点「分配」的待处理订单（必须全部齐全） */
export function ordersReadyToAllocate(input: {
  orders: SalesOrder[];
  products: Product[];
  parts: Part[];
  stocks: StockRow[];
  workOrders: WorkOrder[];
}) {
  return waitingPackOrders(input.orders).filter((order) => orderPartsComplete(order, input));
}

/** 侧栏「排单」角标：待安排一楼 + 已可分配 + 草稿排单 */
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
  const readyIds = new Set(ordersReadyToAllocate(input).map((order) => order.id));
  const arrangeWaiting = waitingPackOrders(input.orders).filter((order) => {
    if (readyIds.has(order.id)) return false;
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
  return drafts + arrangeWaiting + readyIds.size;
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
