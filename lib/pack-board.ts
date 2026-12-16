import { lineUncovered, openForOrderQty, partAvailOf } from "./format";
import { waitingPackOrders } from "./part-demand";
import {
  linePartsIssuedForProduce,
  orderPartsComplete,
  orderPartsPendingAllocate,
  ordersReadyToAllocate,
  partsStillWithFloor,
  productsReadyToAllocate,
} from "./schedule-doc";
import type { PublicState, SalesOrder } from "./types";

export type PackBoardGap = {
  partId: string;
  sku: string;
  name: string;
  spec: string;
  unit: string;
  left: number;
  avail: number;
  onFloor: number;
  floorGap: number;
};

export type PackBoardNeed = {
  partId: string;
  sku: string;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  covered: number;
  /** 配件仓可用库存（onHand − reserved） */
  avail: number;
};

export type PackBoardRow = {
  order: SalesOrder;
  needs: PackBoardNeed[];
  gaps: PackBoardGap[];
  readyProducts: { productId: string; label: string; lineIds: string[] }[];
  allComplete: boolean;
  allocatedDone: boolean;
  packableProducts: string[];
  canPackNow: boolean;
  complete: boolean;
  floorGap: number;
  /** 成品仓仍有可用库存可占用 */
  hasFgStock: boolean;
};

export type PackOrderStamp = {
  key: "inbound" | "pack" | "alloc" | "pending" | "stock" | "wait";
  label: "待入库" | "可包装" | "分配配件" | "待分配" | "有库存" | "等待配件";
};

/** 包装看板 / 销售单列表：单号前印章文案 */
export function packOrderStamp(
  row: Pick<PackBoardRow, "canPackNow" | "allocatedDone" | "allComplete" | "readyProducts" | "floorGap" | "gaps" | "hasFgStock"> & {
    awaitingInbound?: boolean;
  },
): PackOrderStamp {
  // 已安排包装、等仓库确认入库：优先于「可包装」
  if (row.awaitingInbound) return { key: "inbound", label: "待入库" };
  if (row.canPackNow || row.allocatedDone) return { key: "pack", label: "可包装" };
  if (row.allComplete) return { key: "pending", label: "待分配" };
  if (row.readyProducts.length > 0) return { key: "alloc", label: "分配配件" };
  if (row.hasFgStock && (row.floorGap > 0 || row.gaps.length > 0)) return { key: "stock", label: "有库存" };
  if (row.floorGap > 0 || row.gaps.length > 0) return { key: "wait", label: "等待配件" };
  if (row.hasFgStock) return { key: "stock", label: "有库存" };
  return { key: "pending", label: "待分配" };
}

/** 任意销售单推算包装印章（列表页用） */
export function orderPackStamp(order: SalesOrder, state: PublicState): PackOrderStamp | null {
  if (!["pending_schedule", "schedule_rejected", "in_production", "ready_to_deliver", "production_done", "partial_delivered"].includes(order.status)) {
    return null;
  }
  const pending = orderPartsPendingAllocate(order, state);
  const readyProducts = productsReadyToAllocate(order, state);
  const allComplete = orderPartsComplete(order, state);
  const allocatedDone = pending.length === 0 && (order.partIssues || []).some((item) => item.qty > 0);
  const hasFgStock = order.lines.some((line) => {
    const left = lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id));
    if (left <= 0) return false;
    const stock = state.stocks.find(
      (item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId,
    );
    return Boolean(stock && stock.onHand - stock.reserved > 0);
  });
  const packable = order.lines.some((line) => {
    const left = lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id));
    if (left <= 0) return false;
    if (line.qtyToProduce > 0 || line.qtyFromStock > 0) return false;
    const stock = state.stocks.find(
      (item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId,
    );
    const avail = stock ? Math.max(0, stock.onHand - stock.reserved) : 0;
    const from = Math.min(avail, left);
    const short = Math.max(0, left - from);
    if (from > 0) return true;
    return short > 0 && linePartsIssuedForProduce(order, line, short, state);
  });
  const gaps = pending.filter((line) => line.left > 0);
  const floorGap = gaps.reduce((sum, line) => {
    const avail = partAvailOf(state, line.partId);
    const onFloor = partsStillWithFloor(state.schedules, state.inbounds, state.workOrders, line.partId);
    return sum + Math.max(0, line.left - avail - onFloor);
  }, 0);
  return packOrderStamp({
    awaitingInbound: Boolean(order.awaitingInbound),
    canPackNow: packable || allocatedDone,
    allocatedDone,
    allComplete,
    readyProducts,
    floorGap,
    gaps: gaps.map((line) => ({
      partId: line.partId,
      sku: line.sku,
      name: line.name,
      spec: line.spec,
      unit: line.unit,
      left: line.left,
      avail: 0,
      onFloor: 0,
      floorGap: 0,
    })),
    hasFgStock,
  });
}

function packBoardOrders(state: PublicState) {
  const byId = new Map<string, SalesOrder>();
  for (const order of waitingPackOrders(state.orders)) byId.set(order.id, order);
  for (const order of state.orders) {
    if (byId.has(order.id)) continue;
    if (!["in_production", "ready_to_deliver", "production_done", "partial_delivered"].includes(order.status)) continue;
    const hasDeferred = order.lines.some(
      (line) =>
        line.qtyToProduce === 0 &&
        line.qtyFromStock === 0 &&
        lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id)) > 0,
    );
    if (hasDeferred) byId.set(order.id, order);
  }
  return [...byId.values()];
}

/** 待分配 / 还缺 / 单款可包装 / 已分配待包装的销售单（含库存不足需一楼的缺单） */
export function buildPackBoardRows(state: PublicState): PackBoardRow[] {
  const readyIds = new Set(ordersReadyToAllocate(state).map((order) => order.id));
  const waitingIds = new Set(waitingPackOrders(state.orders).map((order) => order.id));
  return packBoardOrders(state)
    .map((order) => {
      const pending = orderPartsPendingAllocate(order, state);
      const needs = pending.map((line) => {
        const avail = partAvailOf(state, line.partId);
        return {
          partId: line.partId,
          sku: line.sku,
          name: line.name,
          spec: line.spec,
          unit: line.unit,
          qty: line.need,
          covered: line.covered,
          avail,
        };
      });
      const gaps = pending
        .filter((line) => line.left > 0)
        .map((line) => {
          const avail = partAvailOf(state, line.partId);
          const onFloor = partsStillWithFloor(state.schedules, state.inbounds, state.workOrders, line.partId);
          return {
            partId: line.partId,
            sku: line.sku,
            name: line.name,
            spec: line.spec,
            unit: line.unit,
            left: line.left,
            avail,
            onFloor,
            floorGap: Math.max(0, line.left - avail - onFloor),
          };
        });
      const readyProducts = productsReadyToAllocate(order, state);
      const allComplete = orderPartsComplete(order, state);
      // 待分配成品都已归账配齐，且订单上确有已分配记录（避免无 BOM/外购被当成「已分配完」）
      const allocatedDone = pending.length === 0 && (order.partIssues || []).some((item) => item.qty > 0);
      const packableProducts = [
        ...new Set(
          order.lines
            .filter((line) => {
              const left = lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id));
              if (left <= 0) return false;
              if (line.qtyToProduce > 0 || line.qtyFromStock > 0) return false;
              const stock = state.stocks.find(
                (item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId,
              );
              const avail = stock ? Math.max(0, stock.onHand - stock.reserved) : 0;
              const from = Math.min(avail, left);
              const short = Math.max(0, left - from);
              // 有成品可占用即可排；短差要包装才要求配件齐
              if (from > 0) return true;
              return short > 0 && linePartsIssuedForProduce(order, line, short, state);
            })
            .map((line) => {
              const product = state.products.find((item) => item.id === line.productId);
              if (!product) return `${line.sku} ${line.color}`.trim();
              const label = product.sku && product.sku !== product.name ? `${product.sku} ${product.name}` : product.name || product.sku;
              return label;
            }),
        ),
      ];
      // 含已部分包装、仍可再分配其它款的单（不等待 pending_schedule 才算可分配）
      const canAllocMore = readyProducts.length > 0 || allComplete;
      const hasFgStock = order.lines.some((line) => {
        const left = lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id));
        if (left <= 0) return false;
        const stock = state.stocks.find(
          (item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId,
        );
        return Boolean(stock && stock.onHand - stock.reserved > 0);
      });
      return {
        order,
        needs,
        gaps,
        readyProducts,
        allComplete,
        allocatedDone,
        packableProducts,
        canPackNow: packableProducts.length > 0,
        complete: readyIds.has(order.id) || canAllocMore,
        floorGap: gaps.reduce((sum, line) => sum + line.floorGap, 0),
        hasFgStock,
      };
    })
    .filter(
      (row) =>
        waitingIds.has(row.order.id) ||
        row.gaps.length > 0 ||
        row.allocatedDone ||
        row.readyProducts.length > 0 ||
        row.canPackNow,
    )
    .sort((a, b) => {
      const rankOf = (row: PackBoardRow) => {
        if (row.canPackNow || row.allocatedDone) return 0;
        if (row.allComplete || row.readyProducts.length > 0) return 1;
        return 2;
      };
      const ra = rankOf(a);
      const rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      return a.order.orderDate.localeCompare(b.order.orderDate) || a.order.orderNo.localeCompare(b.order.orderNo);
    });
}

