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

export function boardCounts(state: PublicState) {
  return {
    queue: boardOrders(state, "queue").length,
    doing: boardOrders(state, "doing").length,
    inbound: boardOrders(state, "inbound").length,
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
