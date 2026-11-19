import type { InboundTicket, PartSchedule, WorkOrder } from "./types";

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
