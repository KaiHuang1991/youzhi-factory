import {
  unpaidAmountOf,
  orderFullyReady,
  orderHasPendingShip,
  orderShippable,
  productLabel,
  partAvailOf,
} from "./format";
import { orderMissingBom, orderReadyToPack, partShortages, unlinkedBomProducts } from "./part-demand";
import { orderProgressHint } from "./order-progress";
import { packagingOrdersBadge, partsStillWithFloor } from "./schedule-doc";
import { waitingPartJobs } from "./machine-board";
import type { PublicState, Role, SalesOrder } from "./types";

/** 全角色统一主线（工作台顶部） */
export const FLOW_MAINLINE = "开单 → 三楼安排 →（缺料则配件生产）→ 包装入库 → 发货 → 完成";

export type ScenarioId =
  | "draft_submit"
  | "reject_resubmit"
  | "parts_then_pack"
  | "stock_or_pack"
  | "pack_inbound"
  | "ship_outbound"
  | "pay_close"
  | "done"
  | "cancelled"
  | "other";

export type ScenarioStep = {
  actor: string;
  action: string;
};

export type PrimaryAction = {
  href: string;
  label: string;
};

export type OrderScenario = {
  id: ScenarioId;
  title: string;
  short: string;
  summary: string;
  steps: ScenarioStep[];
  /** 0-based current step in steps[] */
  stepIndex: number;
  primary: PrimaryAction | null;
};

export type ScenarioCard = {
  href: string;
  label: string;
  hint: string;
  count: number;
  alert: boolean;
};

export const COMMON_SCENARIOS: { id: string; title: string; lines: string[] }[] = [
  {
    id: "S1",
    title: "成品有库存：直接占用发货",
    lines: ["包装在销售单占用成品", "业务申请发货", "仓库确认出库"],
  },
  {
    id: "S2",
    title: "缺配件：先生产再包装",
    lines: ["包装到「配件生产」交一楼", "一楼入库配件", "回销售单分配并安排包装"],
  },
  {
    id: "S3",
    title: "要包装生产再发货",
    lines: ["包装安排实产", "仓库确认包装入库", "业务申请发货"],
  },
  {
    id: "S4",
    title: "业务改单后重提",
    lines: ["业务自行改单或删单重开", "再提交给三楼", "包装重新安排"],
  },
  {
    id: "S5",
    title: "发货与出库",
    lines: ["业务按可出数量申请", "仓库确认出库", "可部分多次发"],
  },
  {
    id: "S6",
    title: "收款与关单",
    lines: ["业务登记收款", "发齐后关闭订单"],
  },
];

function canPack(order: SalesOrder, state: PublicState) {
  return orderReadyToPack(order, state.products, state.parts, state.workOrders, state.stocks);
}

function pendingPackInbound(order: SalesOrder, state: PublicState) {
  return state.inbounds.find((item) => item.orderId === order.id && item.source === "pack" && item.status === "pending");
}

function pendingOutbound(order: SalesOrder, state: PublicState) {
  return state.outbounds.find((item) => item.orderId === order.id && item.status === "requested");
}

function needsPartsHelp(order: SalesOrder, state: PublicState) {
  if (order.status !== "pending_schedule") return false;
  if (canPack(order, state)) return false;
  const hint = orderProgressHint(order, state);
  return hint.waitingParts || !canPack(order, state);
}

/** 解析本单当前场景 + 本角色主按钮 */
export function resolveOrderScenario(order: SalesOrder, state: PublicState, role: Role): OrderScenario {
  const progress = orderProgressHint(order, state);
  const packIn = pendingPackInbound(order, state);
  const outReq = pendingOutbound(order, state);
  const shippable = orderShippable(order) > 0;
  const unpaid = unpaidAmountOf(order) > 0.001;

  const primaryFor = (action: PrimaryAction | null): PrimaryAction | null => action;

  if (order.status === "cancelled") {
    return {
      id: "cancelled",
      title: "已取消",
      short: "已取消",
      summary: progress.detail,
      steps: [{ actor: "—", action: "订单已取消" }],
      stepIndex: 0,
      primary: primaryFor({ href: `/orders/${order.id}`, label: "查看订单" }),
    };
  }

  if (order.status === "draft") {
    return {
      id: "draft_submit",
      title: "草稿待提交",
      short: "草稿",
      summary: "填好客户与产品后，提交给三楼安排。",
      steps: [
        { actor: "业务", action: "编辑并提交给三楼" },
        { actor: "包装", action: "安排占用或包装" },
        { actor: "业务", action: "申请发货" },
      ],
      stepIndex: 0,
      primary: primaryFor(
        role === "sales" || role === "admin"
          ? { href: `/orders/${order.id}`, label: "去编辑提交" }
          : { href: `/orders/${order.id}`, label: "查看订单" },
      ),
    };
  }

  if (order.status === "schedule_rejected") {
    return {
      id: "reject_resubmit",
      title: "已退回，改单再提",
      short: "已退回",
      summary: progress.detail,
      steps: [
        { actor: "业务", action: "改单后重新提交" },
        { actor: "包装", action: "重新安排" },
      ],
      stepIndex: 0,
      primary: primaryFor(
        role === "sales" || role === "admin"
          ? { href: `/orders/${order.id}`, label: "去改单" }
          : { href: `/orders/${order.id}`, label: "查看原因" },
      ),
    };
  }

  if (order.status === "pending_schedule") {
    if (orderMissingBom(order, state.products)) {
      const unlinked = unlinkedBomProducts(order, state.products);
      const productNames =
        unlinked.map((item) => productLabel(item.sku, item.name)).filter(Boolean).join("、") || "成品";
      return {
        id: "parts_then_pack",
        title: "先关联产品物料",
        short: "待关联",
        summary: "本单有自制成品尚未关联配件。请在下方给成品维护物料，再安排包装；无成品库存时不能当可包装。",
        steps: [
          { actor: "包装", action: "在本单关联成品物料" },
          { actor: "包装", action: "缺料则交一楼生产" },
          { actor: "包装", action: "回销售单安排包装" },
          { actor: "业务", action: "申请发货" },
        ],
        stepIndex: 0,
        primary: primaryFor(
          role === "packaging" || role === "admin"
            ? { href: `/orders/${order.id}#link-bom`, label: `${productNames} 物料管理` }
            : { href: `/orders/${order.id}`, label: "查看订单" },
        ),
      };
    }

    if (progress.waitingParts || (needsPartsHelp(order, state) && !canPack(order, state))) {
      const waitingFloor = progress.waitingParts;
      return {
        id: "parts_then_pack",
        title: waitingFloor ? "缺配件，一楼生产中" : "缺配件，先去生产",
        short: waitingFloor ? "等配件" : "缺配件",
        summary: waitingFloor
          ? "配件已交一楼。到货后仍要回到本销售单分配并安排包装（配件生产不会改销售单状态）。"
          : "成品/配件不够。请先到「配件生产」交给一楼；齐了再回本单安排包装。",
        steps: [
          { actor: "包装", action: "配件生产交给一楼" },
          { actor: "一楼", action: "接单并入库配件" },
          { actor: "包装", action: "回销售单分配并安排包装" },
          { actor: "业务", action: "申请发货" },
        ],
        stepIndex: waitingFloor ? 1 : 0,
        primary: primaryFor(
          role === "packaging" || role === "admin"
            ? waitingFloor
              ? canPack(order, state)
                ? { href: `/orders/${order.id}#schedule`, label: "去安排包装" }
                : { href: "/schedule", label: "查看配件生产" }
              : { href: "/schedule", label: "去配件生产" }
            : role === "machine"
              ? { href: "/production/queue", label: "去待生产" }
              : { href: `/orders/${order.id}`, label: "查看进度" },
        ),
      };
    }

    const ready = canPack(order, state);
    return {
      id: "stock_or_pack",
      title: ready ? "可安排包装" : "待三楼安排",
      short: ready ? "可包装" : "待安排",
      summary: ready
        ? "配件/库存已够。包装在本单分配（如需）并确认安排；有成品库存可直接占用。"
        : "等待包装在本销售单上安排占用或实产。",
      steps: [
        { actor: "包装", action: "占用库存或安排包装" },
        { actor: "仓库", action: "若有包装入库则确认" },
        { actor: "业务", action: "申请发货" },
        { actor: "仓库", action: "确认出库" },
      ],
      stepIndex: 0,
      primary: primaryFor(
        role === "packaging" || role === "admin"
          ? ready
            ? { href: `/orders/${order.id}#schedule`, label: "去安排包装" }
            : { href: `/orders/${order.id}#schedule`, label: "去安排" }
          : { href: `/orders/${order.id}`, label: "查看订单" },
      ),
    };
  }

  if (outReq) {
    return {
      id: "ship_outbound",
      title: "等待仓库出库",
      short: "待出库",
      summary: `已提交发货申请 ${outReq.ticketNo}，等仓库确认出库。`,
      steps: [
        { actor: "业务", action: "申请发货" },
        { actor: "仓库", action: "确认出库" },
        { actor: "业务", action: "可登记收款" },
      ],
      stepIndex: 1,
      primary: primaryFor(
        role === "warehouse" || role === "admin"
          ? { href: `/warehouse/outbound/${outReq.id}`, label: "去确认出库" }
          : role === "sales"
            ? { href: `/orders/${order.id}#ship`, label: "查看出库申请" }
            : { href: `/orders/${order.id}`, label: "查看订单" },
      ),
    };
  }

  if (packIn || order.awaitingInbound || order.status === "in_production") {
    return {
      id: "pack_inbound",
      title: "包装中，等成品入库",
      short: "待入库",
      summary: "包装已安排。仓库确认包装入库后，业务才能按可出数量发货。",
      steps: [
        { actor: "包装", action: "已安排包装" },
        { actor: "仓库", action: "确认成品入库" },
        { actor: "业务", action: "申请发货" },
      ],
      stepIndex: 1,
      primary: primaryFor(
        role === "warehouse" || role === "admin"
          ? packIn
            ? { href: `/warehouse/inbound/${packIn.id}`, label: "去确认入库" }
            : { href: "/warehouse/inbound", label: "去待入库" }
          : shippable && role === "sales"
            ? { href: `/orders/${order.id}#ship`, label: "可先申请发货" }
            : role === "packaging"
              ? { href: "/warehouse/inbound", label: "看出入库跟进" }
              : null,
      ),
    };
  }

  if (order.status === "fully_delivered" || order.status === "closed") {
    if (order.status === "fully_delivered" && unpaid) {
      return {
        id: "pay_close",
        title: "已发齐，待收款/关单",
        short: "待收款",
        summary: "货已送完。业务可登记收款，收齐后关闭订单。",
        steps: [
          { actor: "业务", action: "登记收款" },
          { actor: "业务", action: "关闭订单" },
        ],
        stepIndex: 0,
        primary: primaryFor(
          role === "sales" || role === "admin"
            ? { href: `/orders/${order.id}#receipt`, label: "去收款" }
            : { href: `/orders/${order.id}`, label: "查看订单" },
        ),
      };
    }
    return {
      id: "done",
      title: order.status === "closed" ? "已关闭" : "全部发货",
      short: order.status === "closed" ? "已关闭" : "已发齐",
      summary: progress.detail,
      steps: [{ actor: "—", action: "本单主流程已结束" }],
      stepIndex: 0,
      primary: primaryFor({ href: `/orders/${order.id}`, label: "查看订单" }),
    };
  }

  if (shippable || orderFullyReady(order) || order.status === "ready_to_deliver" || order.status === "production_done" || order.status === "partial_delivered") {
    return {
      id: "ship_outbound",
      title: order.status === "partial_delivered" ? "部分发货，可继续送" : "货已备齐，可发货",
      short: order.status === "partial_delivered" ? "部分发货" : "可发货",
      summary: progress.detail,
      steps: [
        { actor: "业务", action: "按可出数量申请发货" },
        { actor: "仓库", action: "确认出库" },
        { actor: "业务", action: "收款 / 关单" },
      ],
      stepIndex: 0,
      primary: primaryFor(
        role === "sales" || role === "admin"
          ? { href: `/orders/${order.id}#ship`, label: "去申请发货" }
          : role === "warehouse"
            ? { href: "/warehouse/outbound", label: "看出库" }
            : { href: `/orders/${order.id}`, label: "查看订单" },
      ),
    };
  }

  return {
    id: "other",
    title: progress.current,
    short: progress.statusLabel,
    summary: progress.detail,
    steps: [{ actor: "—", action: progress.next }],
    stepIndex: 0,
    primary: primaryFor({ href: `/orders/${order.id}`, label: "查看订单" }),
  };
}

function floorNeedCount(state: PublicState) {
  const shortages = partShortages({
    orders: state.orders,
    products: state.products,
    parts: state.parts,
    workOrders: state.workOrders,
    stocks: state.stocks,
  });
  return shortages
    .map((row) => {
      const avail = partAvailOf(state, row.partId);
      const onFloor = partsStillWithFloor(state.schedules, state.inbounds, state.workOrders, row.partId);
      return Math.max(0, row.short - avail - onFloor);
    })
    .filter((n) => n > 0).length;
}

/** 工作台场景卡片（按身份） */
export function roleScenarioCards(state: PublicState): ScenarioCard[] {
  const role = state.me.activeRole;
  const drafts = state.orders.filter((o) => o.status === "draft" || o.status === "schedule_rejected").length;
  const pendingArrange = state.orders.filter((o) => o.status === "pending_schedule").length;
  const packWaiting = packagingOrdersBadge(state);
  const packCanConfirm = state.orders.filter((o) =>
    orderReadyToPack(o, state.products, state.parts, state.workOrders, state.stocks),
  ).length;
  const floorNeed = floorNeedCount(state);
  const pendingIn = state.inbounds.filter((t) => t.status === "pending" && (t.source === "pack" || role === "warehouse" || role === "admin")).length;
  const pendingOut = state.outbounds.filter((t) => t.status === "requested").length;
  const shippable = state.orders.filter((o) => orderShippable(o) > 0 && !orderHasPendingShip(o.id, state.outbounds)).length;
  const unpaid = state.orders.filter((o) => ["fully_delivered", "partial_delivered", "ready_to_deliver", "production_done"].includes(o.status) && unpaidAmountOf(o) > 0.001).length;
  const producing = waitingPartJobs(state).length;
  const machineInbound = state.workOrders.filter((w) => w.status === "done_pending_inbound" || w.status === "in_progress").length;

  if (role === "sales") {
    return [
      { href: "/orders", label: "草稿 / 退回", hint: "改单或提交给三楼", count: drafts, alert: drafts > 0 },
      { href: "/orders", label: "可申请发货", hint: "按可出箱数提交出库", count: shippable, alert: shippable > 0 },
      { href: "/warehouse/outbound", label: "出库跟进", hint: "看仓库是否已确认", count: pendingOut, alert: pendingOut > 0 },
      { href: "/receipts", label: "待收款", hint: "登记收款或关单", count: unpaid, alert: unpaid > 0 },
    ];
  }
  if (role === "packaging") {
    return [
      { href: "/orders", label: "待安排包装", hint: "在销售单占用或安排实产", count: packWaiting, alert: packWaiting > 0 },
      { href: "/schedule", label: "缺配件去生产", hint: "只补配件，不改销售单状态", count: floorNeed, alert: floorNeed > 0 },
      { href: "/warehouse/inbound", label: "包装入库跟进", hint: "看成品是否已入库", count: pendingIn, alert: pendingIn > 0 },
      { href: "/orders", label: "可包装", hint: "配件已齐可直接安排", count: packCanConfirm, alert: packCanConfirm > 0 },
    ];
  }
  if (role === "warehouse") {
    return [
      { href: "/warehouse/inbound", label: "待确认成品入库", hint: "确认包装送来的入库单", count: pendingIn, alert: pendingIn > 0 },
      { href: "/warehouse/outbound", label: "待确认出库", hint: "按发货申请出库", count: pendingOut, alert: pendingOut > 0 },
      { href: "/orders/shipped", label: "已出库", hint: "查历史出库", count: state.outbounds.filter((t) => t.status === "shipped").length, alert: false },
      { href: "/warehouse/stock", label: "库存查询", hint: "成品库存与占用", count: 0, alert: false },
    ];
  }
  if (role === "machine") {
    return [
      { href: "/production/queue", label: "待接单", hint: "确认包装交来的配件生产", count: producing, alert: producing > 0 },
      { href: "/production/inbound", label: "待填入库", hint: "填写配件入库数量", count: machineInbound, alert: machineInbound > 0 },
      { href: "/production/finished", label: "入库完成", hint: "已完成的生产单", count: state.workOrders.filter((w) => w.status === "completed").length, alert: false },
      { href: "/parts/stock", label: "配件库存", hint: "查看配件现存", count: 0, alert: false },
    ];
  }
  // admin
  return [
    { href: "/orders", label: "待三楼安排", hint: "包装待处理销售单", count: pendingArrange, alert: pendingArrange > 0 },
    { href: "/schedule", label: "缺配件生产", hint: "一楼配件缺口", count: floorNeed || producing, alert: floorNeed + producing > 0 },
    { href: "/warehouse/inbound", label: "待入库", hint: "成品待确认", count: pendingIn, alert: pendingIn > 0 },
    { href: "/warehouse/outbound", label: "待出库", hint: "发货申请待确认", count: pendingOut, alert: pendingOut > 0 },
  ];
}

/** 工作台待办订单列表（按身份） */
export function roleTodoOrders(state: PublicState): SalesOrder[] {
  const role = state.me.activeRole;
  if (role === "sales") {
    return state.orders
      .filter(
        (order) =>
          ["draft", "schedule_rejected", "partial_delivered", "ready_to_deliver", "production_done"].includes(order.status) ||
          orderShippable(order) > 0 ||
          orderHasPendingShip(order.id, state.outbounds),
      )
      .slice(0, 10);
  }
  if (role === "packaging") {
    return state.orders.filter((order) => order.status === "pending_schedule" || order.status === "in_production" || order.awaitingInbound).slice(0, 10);
  }
  if (role === "warehouse") {
    const ids = new Set([
      ...state.inbounds.filter((t) => t.status === "pending").map((t) => t.orderId || ""),
      ...state.outbounds.filter((t) => t.status === "requested").map((t) => t.orderId),
    ]);
    return state.orders.filter((order) => ids.has(order.id)).slice(0, 10);
  }
  if (role === "machine") {
    return [];
  }
  return state.orders.filter((order) => !["cancelled", "closed", "fully_delivered"].includes(order.status)).slice(0, 10);
}
