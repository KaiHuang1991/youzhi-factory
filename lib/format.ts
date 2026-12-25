import type { OrderLine, OrderStatus, OutboundStatus, InboundStatus, Role, SalesOrder, StockRow, WoStatus } from "./types";

export const COMPANY = "浙江佑智母婴用品有限公司";

export const ROLE_LABEL: Record<Role, string> = {
  sales: "销售",
  packaging: "产品包装",
  machine: "机器房",
  warehouse: "仓库",
  admin: "管理员",
};

/** 浏览器标签页用的部门名 */
export const DEPT_LABEL: Record<Role, string> = {
  sales: "业务部",
  packaging: "包装",
  machine: "生产部",
  warehouse: "仓库",
  admin: "管理部",
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  draft: "草稿",
  pending_schedule: "待三楼处理",
  schedule_rejected: "已退回销售",
  ready_to_deliver: "可发货",
  in_production: "包装中/待入库",
  production_done: "已包装入库",
  partial_delivered: "部分发货",
  fully_delivered: "全部发货",
  closed: "已关闭",
  cancelled: "已取消",
};

/** 常用收款账户（秒账风格） */
export const PAY_ACCOUNTS = ["现金", "微信", "支付宝", "银行转账", "其他"] as const;

export const NAV_EMOJI: Record<string, string> = {
  "/": "🏠",
  "/orders": "🧾",
  "/orders/shipped": "✅",
  "/customers": "👤",
  "/receipts": "💰",
  "/users": "🔑",
  "/themes": "🎨",
  "/products": "📦",
  "/products/bom": "🔗",
  "/schedule": "📋",
  "/warehouse/inbound": "📥",
  "/warehouse/outbound": "🚚",
  "/warehouse/stock": "🏬",
  "/warehouse/reservations": "📌",
  "/parts/stock": "🧩",
  "/parts": "🗂️",
  "/parts/inbound": "➕",
  "/production/queue": "⏳",
  "/production/inbound": "📥",
  "/production/finished": "✔️",
  "/notifications": "🔔",
};

export const WO_STATUS_LABEL: Record<WoStatus, string> = {
  pending: "待开工",
  in_progress: "生产中",
  done_pending_inbound: "待入库",
  completed: "已完成",
  cancelled: "已取消",
};

export const INBOUND_STATUS_LABEL: Record<InboundStatus, string> = {
  pending: "待确认",
  confirmed: "已入库",
  partial: "部分入库",
  rejected: "已拒收",
};

export const OUTBOUND_STATUS_LABEL: Record<OutboundStatus, string> = {
  requested: "待出库",
  shipped: "已送货",
  rejected: "已驳回",
  cancelled: "已撤回",
};

export const RETURN_DISPOSITION_LABEL = {
  hold: "继续占用本单",
  free: "归入自由库存",
} as const;

export const LEDGER_LABEL: Record<string, string> = {
  inbound: "入库",
  outbound: "出库",
  adjust: "调整",
  reserve: "占用",
  release: "释放占用",
};

export const COLOR_HEX: Record<string, string> = {
  混装: "linear-gradient(135deg,#ffb6c1,#8ec5ff 55%,#b7eb8f)",
  粉色: "#ff9cbe",
  蓝色: "#69b1ff",
  绿色: "#73d13d",
  白色: "#f7f7f7",
  透明: "#e6f4ff",
  黄色: "#ffd666",
  紫色: "#b37feb",
  米色: "#f0d9b5",
  红色: "#ff7875",
};

export function can(role: Role, roles: Role[]) {
  return role === "admin" || roles.includes(role);
}

export function matchesQuery(query: string, ...parts: Array<string | number | undefined | null>) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return parts.some((part) => String(part ?? "").toLowerCase().includes(q));
}

export function shanghaiDay(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function shanghaiStamp(d = new Date()) {
  return shanghaiDay(d).replace(/-/g, "");
}

export function fmtTime(iso?: string) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

/** 精确到秒：2026-12-16 10:41:05 */
export function fmtDateTime(iso?: string) {
  if (!iso) return "—";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

/** 销售单列表用：已提交用提交时间，否则创建时间 */
export function orderListTime(order: { submittedAt?: string; createdAt?: string }) {
  return fmtDateTime(order.submittedAt || order.createdAt);
}

export function fmtDay(isoOrDay?: string) {
  if (!isoOrDay) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDay)) return isoOrDay;
  return shanghaiDay(new Date(isoOrDay));
}

export function money(n: number) {
  const v = Math.round((n + Number.EPSILON) * 100) / 100;
  return (
    "¥" +
    v.toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function linePieces(line: Pick<OrderLine, "boxCount" | "packQty">) {
  return line.boxCount * line.packQty;
}

export function lineAmount(line: Pick<OrderLine, "boxCount" | "packQty" | "unitPrice">) {
  return linePieces(line) * line.unitPrice;
}

export function orderAmount(order: Pick<SalesOrder, "lines">) {
  return order.lines.reduce((sum, line) => sum + lineAmount(line), 0);
}

export function deliveredAmount(order: Pick<SalesOrder, "lines">) {
  return order.lines.reduce((sum, line) => sum + line.deliveredQty * line.packQty * line.unitPrice, 0);
}

export function sumBoxes(order: Pick<SalesOrder, "lines">, key: "boxCount" | "deliveredQty") {
  return order.lines.reduce((sum, line) => sum + line[key], 0);
}

export function shipBucket(order: Pick<SalesOrder, "lines">) {
  const need = sumBoxes(order, "boxCount");
  const sent = sumBoxes(order, "deliveredQty");
  if (sent <= 0) return "none";
  if (sent > need) return "over";
  if (need > 0 && sent >= need) return "full";
  return "partial";
}

export function returnedBoxesOf(order: Pick<SalesOrder, "lines">) {
  return order.lines.reduce((sum, line) => sum + (Math.max(0, Number(line.returnedQty) || 0)), 0);
}

/** 有退货且尚未补发齐：全部/超发货后不再标「有退货」 */
export function hasGoodsReturn(order: Pick<SalesOrder, "lines">) {
  if (returnedBoxesOf(order) <= 0) return false;
  const ship = shipBucket(order);
  return ship !== "full" && ship !== "over";
}

/** 各部门订单模块共用的发货箱数进度，如「已送 12/24 箱」 */
export function shipProgressText(order: Pick<SalesOrder, "lines">) {
  return `已送 ${sumBoxes(order, "deliveredQty")}/${sumBoxes(order, "boxCount")} 箱`;
}

export function shipLabel(order: Pick<SalesOrder, "lines">) {
  const bucket = shipBucket(order);
  const progress = shipProgressText(order);
  if (bucket === "over") return `超发货 · ${progress}`;
  if (bucket === "full") return `全部送货 · ${progress}`;
  if (bucket === "partial") return `部分送货 · ${progress}`;
  return "未送货";
}

export function paidAmountOf(order: Pick<SalesOrder, "paidAmount">) {
  return Math.max(0, Math.round((Number(order.paidAmount) || 0) * 100) / 100);
}

export function unpaidAmountOf(order: Pick<SalesOrder, "lines" | "paidAmount">) {
  return Math.max(0, Math.round((orderAmount(order) - paidAmountOf(order)) * 100) / 100);
}

export function payBucket(order: Pick<SalesOrder, "lines" | "paidAmount">) {
  const contract = orderAmount(order);
  const received = paidAmountOf(order);
  if (received <= 0 || contract <= 0) return "none";
  if (received + 0.001 >= contract) return "full";
  return "partial";
}

export function payLabel(order: Pick<SalesOrder, "lines" | "paidAmount">) {
  const bucket = payBucket(order);
  if (bucket === "full") return "全部收款";
  if (bucket === "partial") return "部分收款";
  return "未收款";
}

export function isoDay(value?: string) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return shanghaiDay(new Date(value));
}

export function lineShortfall(line: Pick<OrderLine, "boxCount" | "qtyFromStock">) {
  return line.boxCount - line.qtyFromStock;
}

export function lineUncovered(line: Pick<OrderLine, "boxCount" | "deliveredQty" | "reservedRemaining" | "orderPool">, openForOrder = 0) {
  return Math.max(0, line.boxCount - line.deliveredQty - line.reservedRemaining - line.orderPool - Math.max(0, openForOrder));
}

export function openForOrderQty(
  workOrders: { orderId: string; status: string; lines: { orderLineId: string; qtyForOrder: number }[] }[],
  orderId: string,
  lineId: string,
) {
  let qty = 0;
  for (const wo of workOrders) {
    if (wo.orderId !== orderId || wo.status === "cancelled" || wo.status === "completed") continue;
    for (const line of wo.lines) {
      if (line.orderLineId === lineId) qty += line.qtyForOrder;
    }
  }
  return qty;
}

export function lineExcess(line: Pick<OrderLine, "boxCount" | "qtyFromStock" | "qtyToProduce">) {
  return Math.max(0, line.qtyToProduce - lineShortfall(line));
}

export function lineForOrder(line: Pick<OrderLine, "boxCount" | "qtyFromStock" | "qtyToProduce">) {
  return line.qtyToProduce - lineExcess(line);
}

export function scheduleApplied(status: OrderStatus) {
  return !["draft", "pending_schedule", "schedule_rejected", "cancelled"].includes(status);
}

/** 业务员可改单：草稿、待三楼、已退回。包装已安排后不能再改。 */
export function salesCanEditOrder(status: OrderStatus) {
  return status === "draft" || status === "pending_schedule" || status === "schedule_rejected";
}

export function lineShippable(line: OrderLine) {
  const demandLeft = line.boxCount - line.deliveredQty;
  const ready = line.reservedRemaining + line.orderPool;
  return Math.max(0, Math.min(demandLeft, ready));
}

export function orderShippable(order: SalesOrder) {
  if (!["ready_to_deliver", "in_production", "production_done", "partial_delivered"].includes(order.status)) {
    return 0;
  }
  return order.lines.reduce((sum, line) => sum + lineShippable(line), 0);
}

/** 未送完的需求箱数 */
export function orderDemandLeft(order: Pick<SalesOrder, "lines">) {
  return order.lines.reduce((sum, line) => sum + Math.max(0, line.boxCount - line.deliveredQty), 0);
}

/** 成品是否已全部备齐（剩余需求都能从占用+本单池出） */
export function orderFullyReady(order: SalesOrder) {
  if (order.awaitingInbound) return false;
  if (!["ready_to_deliver", "in_production", "production_done", "partial_delivered"].includes(order.status)) return false;
  if (orderDemandLeft(order) <= 0) return false;
  return order.lines.every((line) => lineUncovered(line) === 0);
}

/** 是否已有待仓库确认的发货申请 */
export function orderHasPendingShip(
  orderId: string,
  outbounds: { orderId: string; status: string }[],
) {
  return outbounds.some((ticket) => ticket.orderId === orderId && ticket.status === "requested");
}

/** 销售端「销售单」角标：已备齐且尚未提交发货申请的订单数 */
export function ordersReadyForSales(
  orders: SalesOrder[],
  outbounds: { orderId: string; status: string }[] = [],
) {
  return orders.filter((order) => orderFullyReady(order) && !orderHasPendingShip(order.id, outbounds));
}

/** 未完成订单：未取消，且尚未全部送货/结案 */
export function isOrderUnfinished(order: SalesOrder) {
  if (order.status === "cancelled") return false;
  const settled = shipBucket(order) === "full" || shipBucket(order) === "over" || order.status === "closed";
  return !settled;
}

export function unfinishedOrders(orders: SalesOrder[]) {
  return orders.filter(isOrderUnfinished);
}

/** 某成品仓公共可用箱数 */
export function variantAvail(
  stocks: StockRow[],
  variantId: string,
  warehouseId: string,
) {
  const row = stocks.find((item) => item.itemType === "variant" && item.itemId === variantId && item.warehouseId === warehouseId);
  if (!row) return 0;
  return Math.max(0, row.onHand - row.reserved);
}

export type VariantNeedHit = {
  orderId: string;
  orderNo: string;
  customerName: string;
  lineId: string;
  color: string;
  sku: string;
  productName: string;
  warehouseId: string;
  need: number;
  reservedRemaining: number;
  orderPool: number;
};

/** 仍缺某品某仓成品的未完结订单行（可接收占用调度） */
export function ordersNeedingVariant(
  orders: SalesOrder[],
  workOrders: { orderId: string; status: string; lines: { orderLineId: string; qtyForOrder: number }[] }[],
  variantId: string,
  warehouseId: string,
  excludeLineId?: string,
): VariantNeedHit[] {
  const hits: VariantNeedHit[] = [];
  for (const order of orders) {
    if (!isOrderUnfinished(order)) continue;
    for (const line of order.lines) {
      if (line.variantId !== variantId || line.warehouseId !== warehouseId) continue;
      if (excludeLineId && line.id === excludeLineId) continue;
      const need = lineUncovered(line, openForOrderQty(workOrders, order.id, line.id));
      if (need <= 0) continue;
      hits.push({
        orderId: order.id,
        orderNo: order.orderNo,
        customerName: order.customerName,
        lineId: line.id,
        color: line.color,
        sku: line.sku,
        productName: line.productName,
        warehouseId: line.warehouseId,
        need,
        reservedRemaining: line.reservedRemaining,
        orderPool: line.orderPool,
      });
    }
  }
  return hits.sort((a, b) => b.need - a.need || a.orderNo.localeCompare(b.orderNo));
}

export function productLabel(sku: string, name: string) {
  const s = (sku || "").trim();
  const n = (name || "").trim();
  if (!s) return n;
  if (!n) return s;
  // 货号与名称相同（或名称已以货号开头）时不再拼两次
  if (s.toLowerCase() === n.toLowerCase()) return n;
  if (n.toLowerCase().startsWith(`${s.toLowerCase()} `) || n.toLowerCase().startsWith(`${s.toLowerCase()}-`)) return n;
  return `${s} ${n}`;
}

export function partLabel(sku: string, name: string, spec = "") {
  const base = productLabel(sku, name);
  const sp = (spec || "").trim();
  if (!sp) return base;
  if (base.toLowerCase().includes(sp.toLowerCase())) return base;
  return `${base} ${sp}`;
}

export function orderReadyLabel(
  order: SalesOrder,
  outbounds: { orderId: string; status: string }[] = [],
) {
  if (orderHasPendingShip(order.id, outbounds)) return "等待仓库发货";
  if (order.awaitingInbound) return "待入库";
  if (orderFullyReady(order)) return "全部备齐";
  if (orderShippable(order) > 0) return "部分可出";
  if (order.shortageNote) return "未备齐";
  return "";
}

export function availOf(onHand: number, reserved: number) {
  return onHand - reserved;
}

/** 配件可用库存（现存 − 占用） */
export function partAvailOf(
  state: {
    parts: { id: string; warehouseId: string }[];
    stocks: { itemType: string; itemId: string; warehouseId: string; onHand: number; reserved: number }[];
  },
  partId: string,
) {
  const part = state.parts.find((item) => item.id === partId);
  if (!part) return 0;
  const row = state.stocks.find((item) => item.itemType === "part" && item.itemId === partId && item.warehouseId === part.warehouseId);
  return row ? row.onHand - row.reserved : 0;
}

export function colorFill(color: string) {
  return COLOR_HEX[color] || "#d9d9d9";
}

export interface NavItem {
  href: string;
  label: string;
  group: string;
}

const NAV: Record<Role, NavItem[]> = {
  sales: [
    { href: "/", label: "工作台", group: "业务" },
    { href: "/orders", label: "销售单", group: "业务" },
    { href: "/orders/shipped", label: "已出库", group: "业务" },
    { href: "/customers", label: "客户档案", group: "业务" },
    { href: "/receipts", label: "收款", group: "业务" },
    { href: "/products", label: "产品", group: "资料" },
    { href: "/warehouse/stock", label: "库存查询", group: "仓储" },
    { href: "/warehouse/reservations", label: "占用中", group: "仓储" },
    { href: "/notifications", label: "消息", group: "消息" },
  ],
  packaging: [
    { href: "/", label: "工作台", group: "业务" },
    { href: "/schedule", label: "配件生产", group: "业务" },
    { href: "/orders", label: "销售单", group: "业务" },
    { href: "/products", label: "产品", group: "资料" },
    { href: "/products/bom", label: "产品物料管理", group: "资料" },
    { href: "/warehouse/inbound", label: "包装入库", group: "仓储" },
    { href: "/parts/stock", label: "配件库存", group: "配件" },
    { href: "/parts", label: "配件档案", group: "配件" },
    { href: "/warehouse/stock", label: "库存查询", group: "仓储" },
    { href: "/warehouse/reservations", label: "占用中", group: "仓储" },
    { href: "/notifications", label: "消息", group: "消息" },
  ],
  machine: [
    { href: "/", label: "工作台", group: "生产" },
    { href: "/production/queue", label: "待生产", group: "生产" },
    { href: "/production/inbound", label: "待入库", group: "生产" },
    { href: "/production/finished", label: "入库完成", group: "生产" },
    { href: "/parts/inbound", label: "配件入库", group: "配件" },
    { href: "/parts/stock", label: "配件库存", group: "配件" },
    { href: "/parts", label: "配件档案", group: "配件" },
    { href: "/notifications", label: "消息", group: "消息" },
  ],
  warehouse: [
    { href: "/", label: "工作台", group: "业务" },
    { href: "/warehouse/inbound", label: "待入库", group: "仓储" },
    { href: "/warehouse/outbound", label: "出库送货", group: "仓储" },
    { href: "/warehouse/stock", label: "库存查询", group: "仓储" },
    { href: "/warehouse/reservations", label: "占用中", group: "仓储" },
    { href: "/products", label: "产品", group: "资料" },
    { href: "/orders", label: "销售单", group: "业务" },
    { href: "/notifications", label: "消息", group: "消息" },
  ],
  admin: [],
};

export function seesPartQty(role: Role) {
  return role === "admin" || role === "packaging" || role === "machine";
}

export function navFor(role: Role): NavItem[] {
  if (role === "admin") {
    const seen = new Set<string>();
    const merged: NavItem[] = [];
    for (const roleKey of ["sales", "packaging", "machine", "warehouse"] as Role[]) {
      for (const item of NAV[roleKey]) {
        if (seen.has(item.href)) continue;
        seen.add(item.href);
        merged.push(item);
      }
    }
    merged.push({ href: "/users", label: "账号管理", group: "系统" });
    merged.push({ href: "/themes", label: "节日主题", group: "系统" });
    return merged;
  }
  return NAV[role];
}

/** 当前身份是否允许打开该路径（含销售单详情等子页） */
export function pathAllowed(role: Role, href: string) {
  if (!href || href === "/") return true;
  const path = href.split("?")[0] || href;
  // 一楼侧栏是 /production/queue 等，详情页在 /production/:id，需一并放行
  if ((role === "machine" || role === "admin") && (path === "/production" || path.startsWith("/production/"))) {
    return true;
  }
  const bases = navFor(role)
    .map((item) => item.href)
    .filter((item) => item && item !== "/")
    .sort((a, b) => b.length - a.length);
  return bases.some((base) => path === base || path.startsWith(`${base}/`));
}

/** 可分配的角色（含管理员） */
export const ASSIGNABLE_ROLES: Role[] = ["sales", "packaging", "machine", "warehouse", "admin"];

export function groupNav(items: NavItem[]) {
  const groups: { name: string; items: NavItem[] }[] = [];
  for (const item of items) {
    let group = groups.find((g) => g.name === item.group);
    if (!group) {
      group = { name: item.group, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}
