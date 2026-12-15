import {
  ORDER_STATUS_LABEL,
  orderFullyReady,
  orderHasPendingShip,
  shipProgressText,
} from "./format";
import { orderMissingBom, orderPartNeeds, orderReadyToPack } from "./part-demand";
import { scheduleStage } from "./schedule-doc";
import type { PartSchedule, PublicState, SalesOrder } from "./types";

export type OrderLifecycleKey = "created" | "pack_arrange" | "pack_inbound" | "ship" | "done";

export const ORDER_LIFECYCLE_STEPS: { key: OrderLifecycleKey; label: string }[] = [
  { key: "created", label: "开单" },
  { key: "pack_arrange", label: "三楼安排" },
  { key: "pack_inbound", label: "包装入库" },
  { key: "ship", label: "发货" },
  { key: "done", label: "完成" },
];

export type OrderProgressHint = {
  /** 列表主状态 */
  statusLabel: string;
  /** 当前位置整句 */
  current: string;
  /** 下一步（列表可截断） */
  next: string;
  /** 详情完整提示 */
  detail: string;
  /** 关联在途配件生产单号 */
  relatedScheduleNos: string[];
  /** 是否卡在等配件（仍属「三楼安排」步） */
  waitingParts: boolean;
  lifecycleIndex: number;
  lifecycleNote?: string;
};

function orderBomPartIds(order: SalesOrder, state: PublicState) {
  const ids = new Set<string>();
  for (const line of order.lines) {
    const product = state.products.find((item) => item.id === line.productId);
    for (const link of product?.bom || []) {
      if (link.partId && link.qty > 0) ids.add(link.partId);
    }
  }
  // 若尚未维护 BOM，退回按缺口汇总的配件，避免完全对不上
  if (!ids.size) {
    for (const row of orderPartNeeds(order, state.products, state.parts, state.workOrders, state.stocks)) {
      ids.add(row.partId);
    }
  }
  return ids;
}

function openPartSchedulesForOrder(order: SalesOrder, state: PublicState): PartSchedule[] {
  const partIds = orderBomPartIds(order, state);
  if (!partIds.size) return [];
  return (state.schedules || []).filter((ticket) => {
    if (ticket.status !== "released") return false;
    if (scheduleStage(ticket, state.inbounds, state.workOrders) === "done") return false;
    return ticket.lines.some((line) => partIds.has(line.partId));
  });
}

function truncNext(text: string, max = 20) {
  const t = text.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

/** 销售单当前位置 / 下一步（列表与详情共用） */
export function orderProgressHint(order: SalesOrder, state: PublicState): OrderProgressHint {
  const related = openPartSchedulesForOrder(order, state);
  const relatedNos = related.map((item) => item.scheduleNo);
  const relatedText = relatedNos.length ? relatedNos.slice(0, 2).join("、") + (relatedNos.length > 2 ? " 等" : "") : "";
  const canPack = orderReadyToPack(order, state.products, state.parts, state.workOrders, state.stocks);
  const pendingShip = orderHasPendingShip(order.id, state.outbounds);
  const statusLabel = ORDER_STATUS_LABEL[order.status] || order.status;

  if (order.status === "cancelled") {
    return {
      statusLabel,
      current: "订单已取消",
      next: "—",
      detail: "当前位置：已取消。",
      relatedScheduleNos: [],
      waitingParts: false,
      lifecycleIndex: -1,
    };
  }

  if (order.status === "draft") {
    return {
      statusLabel,
      current: "草稿",
      next: "业务提交给三楼",
      detail: "当前位置：草稿。下一步：业务提交给三楼。",
      relatedScheduleNos: relatedNos,
      waitingParts: false,
      lifecycleIndex: 0,
    };
  }

  if (order.status === "schedule_rejected") {
    return {
      statusLabel,
      current: "已退回销售",
      next: "业务改单后重新提交",
      detail: `当前位置：已退回销售${order.rejectedReason ? `（${order.rejectedReason}）` : ""}。下一步：业务改单后重新提交。`,
      relatedScheduleNos: relatedNos,
      waitingParts: false,
      lifecycleIndex: 1,
    };
  }

  if (order.status === "pending_schedule") {
    if (relatedNos.length) {
      const next = "到货后在本单安排包装";
      return {
        statusLabel,
        current: "等三楼安排包装",
        next: truncNext(next),
        detail: `当前位置：等三楼安排包装。相关配件已交一楼生产（${relatedText}），到货后仍要在本单点「安排包装」。`,
        relatedScheduleNos: relatedNos,
        waitingParts: true,
        lifecycleIndex: 1,
        lifecycleNote: "配件生产中",
      };
    }
    if (orderMissingBom(order, state.products)) {
      return {
        statusLabel,
        current: "等三楼安排包装",
        next: "先关联产品物料",
        detail: "当前位置：等三楼安排包装。本单有自制成品尚未关联配件，请在销售单下方做物料管理。",
        relatedScheduleNos: [],
        waitingParts: false,
        lifecycleIndex: 1,
        lifecycleNote: "待关联物料",
      };
    }
    if (canPack) {
      return {
        statusLabel,
        current: "等三楼安排包装",
        next: "包装分配并确认安排",
        detail: "当前位置：等三楼安排包装。下一步：包装分配配件并确认安排。",
        relatedScheduleNos: [],
        waitingParts: false,
        lifecycleIndex: 1,
      };
    }
    return {
      statusLabel,
      current: "等三楼安排包装",
      next: "包装安排或交一楼补配件",
      detail: "当前位置：等三楼安排包装。配件不足时可先到「配件生产」交给一楼；齐了后再回本单安排包装。",
      relatedScheduleNos: [],
      waitingParts: false,
      lifecycleIndex: 1,
    };
  }

  if (pendingShip) {
    return {
      statusLabel: "等待仓库发货",
      current: "等待仓库发货",
      next: "仓库确认出库",
      detail: "当前位置：等待仓库发货。下一步：仓库确认出库。",
      relatedScheduleNos: relatedNos,
      waitingParts: false,
      lifecycleIndex: 3,
    };
  }

  if (order.awaitingInbound || order.status === "in_production") {
    return {
      statusLabel: order.awaitingInbound ? "待入库" : statusLabel,
      current: "包装中，等成品入库",
      next: "仓库确认包装入库",
      detail: "当前位置：包装中，等仓库确认成品入库。",
      relatedScheduleNos: relatedNos,
      waitingParts: false,
      lifecycleIndex: 2,
    };
  }

  if (order.status === "fully_delivered" || order.status === "closed") {
    return {
      statusLabel,
      current: order.status === "closed" ? "已关闭" : "全部发货",
      next: order.status === "closed" ? "—" : "可关闭订单",
      detail: `当前位置：${statusLabel}。${shipProgressText(order)}。`,
      relatedScheduleNos: [],
      waitingParts: false,
      lifecycleIndex: 4,
    };
  }

  if (order.status === "partial_delivered") {
    return {
      statusLabel,
      current: "部分发货",
      next: "继续申请发货",
      detail: `当前位置：部分发货。${shipProgressText(order)}。下一步：业务可继续申请发货。`,
      relatedScheduleNos: relatedNos,
      waitingParts: false,
      lifecycleIndex: 3,
    };
  }

  if (orderFullyReady(order) || order.status === "ready_to_deliver" || order.status === "production_done") {
    return {
      statusLabel: orderFullyReady(order) ? "全部备齐" : statusLabel,
      current: "货已备齐",
      next: "业务申请发货",
      detail: "当前位置：货已备齐。下一步：业务申请发货。",
      relatedScheduleNos: relatedNos,
      waitingParts: false,
      lifecycleIndex: 3,
    };
  }

  return {
    statusLabel,
    current: statusLabel,
    next: "查看订单详情",
    detail: `当前位置：${statusLabel}。`,
    relatedScheduleNos: relatedNos,
    waitingParts: false,
    lifecycleIndex: Math.max(1, ORDER_LIFECYCLE_STEPS.findIndex((s) => s.key === "pack_arrange")),
  };
}
