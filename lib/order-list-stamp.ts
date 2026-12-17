import { orderFullyReady, orderHasPendingShip, shipBucket } from "@/lib/format";
import { orderPackStamp, type PackOrderStamp } from "@/lib/pack-board";
import type { PublicState, SalesOrder } from "@/lib/types";

export type ListStamp = {
  key: string;
  label: string;
};

/** 销售单列表：单号左侧订单状态印章（包装流程优先，否则按销售进度） */
export function salesOrderStamp(order: SalesOrder, state: PublicState): ListStamp {
  if (order.status === "cancelled") return { key: "done", label: "已取消" };
  if (order.status === "draft") return { key: "draft", label: "草稿" };
  if (order.status === "schedule_rejected") return { key: "reject", label: "已退回" };
  if (orderHasPendingShip(order.id, state.outbounds)) return { key: "shipwait", label: "待发货" };

  const pack: PackOrderStamp | null = orderPackStamp(order, state);
  if (pack) return pack;

  if (order.status === "closed") return { key: "done", label: "已关闭" };
  const ship = shipBucket(order);
  if (ship === "full" || ship === "over") return { key: "shipped", label: "已发齐" };
  if (ship === "partial") return { key: "partial", label: "部分发" };
  if (orderFullyReady(order)) return { key: "ready", label: "可发货" };
  if (order.awaitingInbound) return { key: "inbound", label: "待入库" };
  if (order.status === "pending_schedule") return { key: "pending", label: "待三楼" };
  if (order.status === "ready_to_deliver" || order.status === "production_done") return { key: "ready", label: "可发货" };
  if (order.status === "in_production") return { key: "pack", label: "包装中" };
  if (order.status === "fully_delivered") return { key: "shipped", label: "已发齐" };
  if (order.status === "partial_delivered") return { key: "partial", label: "部分发" };
  return { key: "pending", label: "进行中" };
}
