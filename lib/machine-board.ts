import type { PublicState, WoStatus } from "./types";

export type BoardKey = "queue" | "doing" | "inbound" | "finished";

const STATUS: Record<BoardKey, WoStatus> = {
  queue: "pending",
  doing: "in_progress",
  inbound: "done_pending_inbound",
  finished: "completed",
};

export function boardOrders(state: PublicState, key: BoardKey) {
  return state.workOrders.filter((wo) => wo.status === STATUS[key]);
}

function jobParts(state: PublicState, order: PublicState["orders"][number], wo: PublicState["workOrders"][number] | undefined) {
  const makes = (order.partMakes || []).filter((item) => item.qty > 0);
  if (makes.length) return makes.map((item) => ({ partId: item.partId, name: item.name, qty: item.qty, short: item.qty, unit: item.unit }));
  const lines = wo?.lines?.length ? wo.lines : order.lines;
  const rows = new Map<string, { partId: string; name: string; qty: number; short: number; unit: string }>();
  for (const line of lines) {
    const pieces = Math.max(0, line.qtyToProduce) * line.packQty;
    if (pieces <= 0) continue;
    const product = state.products.find((item) => item.id === line.productId);
    for (const link of product?.bom || []) {
      const part = state.parts.find((item) => item.id === link.partId);
      if (!part) continue;
      const qty = pieces * Math.max(0, link.qty);
      const row = rows.get(part.id) || { partId: part.id, name: part.name, qty: 0, short: 0, unit: part.unit };
      row.qty += qty;
      rows.set(part.id, row);
    }
  }
  for (const row of rows.values()) {
    let got = 0;
    for (const ticket of state.inbounds) {
      if (ticket.source !== "part" || ticket.orderId !== order.id || ticket.status === "rejected") continue;
      for (const line of ticket.lines) {
        if (line.itemId === row.partId) got += line.actualForOrder ?? line.forOrderQty;
      }
    }
    row.short = Math.max(0, row.qty - got);
  }
  return [...rows.values()];
}

export function waitingPartJobs(state: PublicState) {
  const jobs: { scheduleId: string; orderId: string; orderNo: string; customerName: string; salesName: string; woId: string; woNo: string; parts: { partId: string; name: string; qty: number; short: number; unit: string }[] }[] = [];
  for (const doc of state.schedules || []) {
    if (doc.status !== "released") continue;
    const wo = state.workOrders.find((item) => item.scheduleId === doc.id && item.status !== "cancelled");
    if (wo && wo.status !== "pending") continue;
    jobs.push({
      scheduleId: doc.id,
      orderId: "",
      orderNo: doc.scheduleNo,
      customerName: "",
      salesName: doc.creatorName,
      woId: wo?.id || "",
      woNo: wo?.woNo || "",
      parts: doc.lines.map((line) => ({ partId: line.partId, name: line.name, qty: line.qty, short: line.qty, unit: line.unit })),
    });
  }
  const seen = new Set<string>();
  for (const wo of state.workOrders) {
    if (wo.status !== "pending") continue;
    const order = state.orders.find((item) => item.id === wo.orderId);
    if (!order) continue;
    seen.add(order.id);
    jobs.push({
      scheduleId: "",
      orderId: order.id,
      orderNo: order.orderNo,
      customerName: order.customerName,
      salesName: order.creatorName,
      woId: wo.id,
      woNo: wo.woNo,
      parts: jobParts(state, order, wo),
    });
  }
  for (const order of state.orders) {
    if (seen.has(order.id)) continue;
    if (!(order.partMakes || []).some((item) => item.qty > 0)) continue;
    if (state.workOrders.some((wo) => wo.orderId === order.id && (wo.status === "done_pending_inbound" || wo.status === "in_progress"))) continue;
    jobs.push({
      scheduleId: "",
      orderId: order.id,
      orderNo: order.orderNo,
      customerName: order.customerName,
      salesName: order.creatorName,
      woId: "",
      woNo: "",
      parts: jobParts(state, order, undefined),
    });
  }
  return jobs;
}

export function boardCounts(state: PublicState) {
  return {
    queue: waitingPartJobs(state).length,
    doing: boardOrders(state, "doing").length,
    inbound: state.workOrders.filter((wo) => wo.status === "done_pending_inbound" || wo.status === "in_progress").length,
    finished: boardOrders(state, "finished").length,
  };
}

export interface PartQueueLine {
  orderId: string;
  orderNo: string;
  woId: string;
  woNo: string;
  salesName: string;
  qty: number;
  unit: string;
}

export interface PartQueue {
  partId: string;
  name: string;
  unit: string;
  total: number;
  lines: PartQueueLine[];
}

export function pendingPartQueues(state: PublicState) {
  const queues = new Map<string, PartQueue>();
  const covered: { orderId: string; orderNo: string; woId: string; woNo: string; salesName: string }[] = [];
  for (const wo of boardOrders(state, "queue")) {
    const order = state.orders.find((item) => item.id === wo.orderId);
    const salesName = order?.creatorName || "—";
    const makes = (order?.partMakes || []).filter((item) => item.qty > 0);
    if (!makes.length) {
      covered.push({ orderId: wo.orderId, orderNo: order?.orderNo || wo.orderNo, woId: wo.id, woNo: wo.woNo, salesName });
      continue;
    }
    for (const make of makes) {
      const row = queues.get(make.partId) || { partId: make.partId, name: make.name, unit: make.unit, total: 0, lines: [] };
      row.total += make.qty;
      row.lines.push({
        orderId: wo.orderId,
        orderNo: order?.orderNo || wo.orderNo,
        woId: wo.id,
        woNo: wo.woNo,
        salesName,
        qty: make.qty,
        unit: make.unit,
      });
      queues.set(make.partId, row);
    }
  }
  return { queues: [...queues.values()], covered };
}
