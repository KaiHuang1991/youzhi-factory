import { lineUncovered, openForOrderQty, partAvailOf } from "./format";
import { orderPartNeeds, waitingPackOrders } from "./part-demand";
import {
  linePartsIssuedForProduce,
  orderPartsComplete,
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

export type PackBoardRow = {
  order: SalesOrder;
  needs: { partId: string; sku: string; name: string; spec: string; unit: string; qty: number }[];
  gaps: PackBoardGap[];
  readyProducts: { productId: string; label: string; lineIds: string[] }[];
  allComplete: boolean;
  allocatedDone: boolean;
  packableProducts: string[];
  canPackNow: boolean;
  complete: boolean;
  floorGap: number;
};

function issuedQty(order: Pick<SalesOrder, "partIssues">, partId: string) {
  return (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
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
      const needs = orderPartNeeds(order, state.products, state.parts, state.workOrders);
      const gaps = needs
        .map((line) => {
          const left = Math.max(0, line.qty - issuedQty(order, line.partId));
          const avail = partAvailOf(state, line.partId);
          const onFloor = partsStillWithFloor(state.schedules, state.inbounds, state.workOrders, line.partId);
          return {
            ...line,
            left,
            avail,
            onFloor,
            floorGap: Math.max(0, left - avail - onFloor),
          };
        })
        .filter((line) => line.left > 0);
      const readyProducts = productsReadyToAllocate(order, state);
      const allComplete = orderPartsComplete(order, state);
      const allocatedDone = needs.length > 0 && gaps.length === 0;
      const packableProducts = [
        ...new Set(
          order.lines
            .filter((line) => {
              const left = lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id));
              if (left <= 0) return false;
              if (line.qtyToProduce > 0 || line.qtyFromStock > 0) return false;
              return linePartsIssuedForProduce(order, line, line.boxCount, state);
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

export function issuedPartQty(order: Pick<SalesOrder, "partIssues">, partId: string) {
  return issuedQty(order, partId);
}
