"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  COMPANY,
  INBOUND_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  OUTBOUND_STATUS_LABEL,
  WO_STATUS_LABEL,
  can,
  deliveredAmount,
  seesPartQty,
  fmtTime,
  lineAmount,
  lineExcess,
  linePieces,
  lineShippable,
  lineShortfall,
  lineUncovered,
  openForOrderQty,
  money,
  orderAmount,
  orderDemandLeft,
  orderFullyReady,
  orderShippable,
  paidAmountOf,
  PAY_ACCOUNTS,
  RETURN_DISPOSITION_LABEL,
  hasGoodsReturn,
  returnedBoxesOf,
  unpaidAmountOf,
  scheduleApplied,
  salesCanEditOrder,
  shanghaiDay,
  productLabel,
  shipBucket,
  shipLabel,
  shipProgressText,
} from "@/lib/format";
import type { OrderLine, Part, ProductPart, ReturnDisposition, SalesOrder } from "@/lib/types";
import { useStore } from "./shell";
import { ColorDot, Modal, PageHeader, ReasonDialog, Tag } from "./ui";
import { collectPartNeeds } from "./part-balance";
import { expandLineBomNeeds, lineMixColors, missingMixPartColorLabels, mixColorLabel } from "@/lib/mix-color";
import { orderPartNeeds, rollupWaitingParts } from "@/lib/part-demand";
import { isBuyProduct } from "@/lib/part-demand";
import { issuedCoveredForProduct, linePartsIssuedForProduce, linePartsNeedBoxes, productsReadyToAllocate } from "@/lib/schedule-doc";
import { cartonVolumeM3, formatVolumeM3, lineVolumeM3, orderVolumeM3 } from "@/lib/carton-volume";
import { ORDER_LIFECYCLE_STEPS, orderProgressHint } from "@/lib/order-progress";
import { resolveOrderScenario } from "@/lib/flow-scenarios";
import { uid } from "@/lib/uid";
import { PartSearch } from "./part-picker";
import { OrderForm } from "./order-form";

type Plan = Record<string, { from: number; produce: number }>;

type ProductBom = {
  id: string;
  sku: string;
  name: string;
  pieces: number;
  produced: number;
  ordered: number;
  bom: ProductPart[];
  source?: "make" | "buy";
};

type PartRow = {
  partId: string;
  sku: string;
  name: string;
  spec: string;
  unit: string;
  need: number;
  avail: number;
  outbound: number;
  suggestMake: number;
  sources: string[];
};

export function OrderDetail({ id, startEditing = false }: { id: string; startEditing?: boolean }) {
  const router = useRouter();
  const { state, act, busy, notify, openTab } = useStore();
  const pageRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(startEditing);
  const [plan, setPlan] = useState<Plan>({});
  const [planFor, setPlanFor] = useState("");
  const [ship, setShip] = useState<Record<string, number>>({});
  const [shipKey, setShipKey] = useState("");
  const [scheduleNote, setScheduleNote] = useState("");
  const [bomFor, setBomFor] = useState("");
  const [bomDraft, setBomDraft] = useState<{ productId: string; items: ProductPart[] } | null>(null);
  const [dialog, setDialog] = useState<"cancel" | "rejectShip" | null>(null);
  const [tool, setTool] = useState<null | "share" | "mail" | "buy">(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptDate, setReceiptDate] = useState("");
  const [receiptAmount, setReceiptAmount] = useState("");
  const [receiptAccount, setReceiptAccount] = useState<string>(PAY_ACCOUNTS?.[0] ?? "现金");
  const [receiptRemark, setReceiptRemark] = useState("");
  const [returnOpen, setReturnOpen] = useState(false);
  const [editingReturnId, setEditingReturnId] = useState<string | null>(null);
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [returnDisp, setReturnDisp] = useState<Record<string, ReturnDisposition>>({});
  const [returnNote, setReturnNote] = useState("");
  const order = state?.orders.find((item) => item.id === id) || null;
  const signature = order ? order.lines.map((line) => `${line.id}:${line.deliveredQty}:${line.orderPool}:${line.reservedRemaining}`).join("|") : "";
  const partIssueKey = order
    ? (order.partIssues || []).map((item) => `${item.partId}:${item.qty}`).join("|")
    : "";
  const [planIssueKey, setPlanIssueKey] = useState("");

  useEffect(() => {
    if (!state || !order) return;
    const sameOrder = planFor === order.id;
    const sameIssues = planIssueKey === partIssueKey;
    if (sameOrder && sameIssues) return;
    const canContinuePack =
      order.lines.some((line) => lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id)) > 0) &&
      ["in_production", "ready_to_deliver", "production_done", "partial_delivered"].includes(order.status);
    if (order.status !== "pending_schedule" && !canContinuePack) return;
    const next: Plan = {};
    for (const line of order.lines) {
      const row = state.stocks.find((item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId);
      const avail = row ? Math.max(0, row.onHand - row.reserved) : 0;
      const demand =
        order.status !== "pending_schedule"
          ? lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id))
          : line.boxCount;
      const from = Math.min(avail, demand);
      const short = Math.max(0, demand - from);
      const partsOk = linePartsIssuedForProduce(order, line, short, state);
      // 有成品库存可直接占用，不看配件；短差要包装时才要求配件齐
      next[line.id] = { from, produce: short > 0 && partsOk ? short : 0 };
    }
    setPlan(next);
    setPlanFor(order.id);
    setPlanIssueKey(partIssueKey);
  }, [state, order, planFor, planIssueKey, partIssueKey]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "F8") return;
      if (!pageRef.current || pageRef.current.closest("[hidden]")) return;
      event.preventDefault();
      window.print();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!order || shipKey === signature) return;
    const next: Record<string, number> = {};
    for (const line of order.lines) next[line.id] = lineShippable(line);
    setShip(next);
    setShipKey(signature);
  }, [order, signature, shipKey]);

  useEffect(() => {
    if (!order || typeof window === "undefined") return;
    function scrollToHash() {
      const hash = window.location.hash;
      if (hash !== "#ship" && hash !== "#link-bom" && hash !== "#schedule") return;
      const selector =
        hash === "#ship" ? "[data-ship], #ship" : hash === "#link-bom" ? "#link-bom" : "#schedule";
      window.setTimeout(() => {
        pageRef.current?.querySelector(selector)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 120);
    }
    scrollToHash();
    window.addEventListener("hashchange", scrollToHash);
    return () => window.removeEventListener("hashchange", scrollToHash);
  }, [order]);

  const deferredUnscheduled =
    !!state &&
    !!order &&
    order.lines.some((line) => lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id)) > 0);
  const scheduling =
    !!state &&
    !!order &&
    can(state.me.activeRole, ["packaging"]) &&
    (order.status === "pending_schedule" ||
      (deferredUnscheduled &&
        ["in_production", "ready_to_deliver", "production_done", "partial_delivered"].includes(order.status)));

  const partPlan = useMemo(() => {
    if (!state || !order) return { rows: [] as PartRow[], products: [] as ProductBom[] };
    const products = new Map<string, ProductBom>();
    for (const line of order.lines) {
      const product = state.products.find((item) => item.id === line.productId);
      if (!product) continue;
      const produce = Math.max(0, Number(plan[line.id]?.produce) || 0);
      const current = products.get(product.id) || {
        id: product.id,
        sku: product.sku,
        name: product.name,
        pieces: 0,
        produced: 0,
        ordered: 0,
        bom: product.bom || [],
        source: product.source === "buy" ? "buy" : "make",
      };
      current.produced += produce * line.packQty;
      // 未填实产时按短差（扣成品可用）估配件，不用整单箱数
      if (order.status === "pending_schedule") {
        current.ordered += linePartsNeedBoxes(line, state.stocks) * line.packQty;
      }
      current.bom = product.bom || [];
      current.source = product.source === "buy" ? "buy" : "make";
      products.set(product.id, current);
    }
    const merged = new Map<string, PartRow>();
    for (const product of products.values()) {
      product.pieces =
        order.status !== "pending_schedule" ? product.produced : product.produced > 0 ? product.produced : product.ordered;
      const links = bomDraft?.productId === product.id ? bomDraft.items : product.bom;
      for (const link of links) {
        const part = state.parts.find((item) => item.id === link.partId);
        if (!part) continue;
        const need = product.pieces * link.qty;
        const row = merged.get(part.id) || {
          partId: part.id,
          sku: part.sku,
          name: part.name,
          spec: part.spec,
          unit: part.unit,
          need: 0,
          avail: 0,
          outbound: 0,
          suggestMake: 0,
          sources: [],
        };
        const stock = state.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
        row.avail = stock ? stock.onHand - stock.reserved : 0;
        row.need += need;
        row.sources.push(`${product.sku} 每件 ${link.qty}`);
        merged.set(part.id, row);
      }
    }
    const rows = [...merged.values()].filter((row) => order.status === "pending_schedule" || row.need > 0).map((row) => {
      const outbound = Math.min(row.need, Math.max(0, row.avail));
      return { ...row, outbound, suggestMake: Math.max(0, row.need - outbound) };
    });
    return { rows, products: [...products.values()] };
  }, [state, order, plan, bomDraft]);

  const scheduleHints = useMemo(() => {
    type PartShort = { partId: string; name: string; unit: string; gap: number; avail: number; short: number };
    if (!state || !order || !scheduling) {
      return {
        problems: [] as string[],
        tips: [] as string[],
        partShorts: [] as PartShort[],
        linePartShorts: {} as Record<string, PartShort[]>,
      };
    }
    const problems: string[] = [];
    const tips: string[] = [];
    let anyPack = false;
    const packNeed = new Map<string, number>();
    const linePartNeed = new Map<string, Map<string, number>>();
    const adding = order.status !== "pending_schedule";
    for (const line of order.lines) {
      const item = plan[line.id];
      if (!item) continue;
      const row = state.stocks.find((stock) => stock.itemType === "variant" && stock.itemId === line.variantId && stock.warehouseId === line.warehouseId);
      const avail = row ? row.onHand - row.reserved : 0;
      if (item.from < 0 || item.produce < 0) problems.push(`${line.color} 数量不能为负`);
      const demand = adding
        ? lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id))
        : line.boxCount;
      const willProduce = item.produce > 0 || (adding && item.from === 0 && item.produce === 0 && line.qtyToProduce > 0);
      if (item.from === 0 && item.produce === 0 && !(adding && line.qtyToProduce > 0)) continue;
      if (item.from > 0 || item.produce > 0) anyPack = true;
      if (item.from > 0 || item.produce > 0) {
        if (item.from > demand) problems.push(`${line.color} 占用不能超过${adding ? "还要排的箱数" : "需求"}`);
        if (item.from > avail) problems.push(`${line.color} 可用只有 ${avail} 箱`);
        if (item.produce < demand - item.from) problems.push(`${line.color} 实际生产不能小于短差（不排本款请填 0）`);
      }
      // 按本轮实产箱数校验配件（可高于短差多包装进库存；成品占用不计）
      if (willProduce || item.produce > 0 || (adding && line.qtyToProduce > 0)) {
        const product = state.products.find((entry) => entry.id === line.productId);
        const produceBoxes = Math.max(
          item.produce || 0,
          adding && item.produce === 0 ? line.qtyToProduce : 0,
        );
        const mine = linePartNeed.get(line.id) || new Map<string, number>();
        for (const [partId, qty] of expandLineBomNeeds(line, product, state.parts, produceBoxes * line.packQty)) {
          if (qty <= 0) continue;
          packNeed.set(partId, (packNeed.get(partId) || 0) + qty);
          mine.set(partId, (mine.get(partId) || 0) + qty);
        }
        linePartNeed.set(line.id, mine);
      }
    }
    if (!anyPack) problems.push("请至少安排一款产品；配件未齐的行填 0 可先排齐了的款");
    const partShorts: PartShort[] = [];
    const shortPartIds = new Set<string>();
    for (const [partId, need] of packNeed) {
      const part = state.parts.find((item) => item.id === partId);
      const issued = (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
      const gap = need - issued;
      if (gap <= 0) continue;
      const stock = state.stocks.find(
        (row) => row.itemType === "part" && row.itemId === partId && row.warehouseId === part?.warehouseId,
      );
      const partAvail = stock ? stock.onHand - stock.reserved : 0;
      const label = part?.name || partId;
      const unit = part?.unit || "";
      // 库存够：安排包装时会按实产自动补扣，不拦确认；库存不够才拦截
      if (partAvail < gap) {
        const short = gap - partAvail;
        const shown = part?.spec ? `${label} ${part.spec}` : label;
        partShorts.push({ partId, name: shown, unit, gap, avail: partAvail, short });
        shortPartIds.add(partId);
        problems.push(`${shown} 还缺 ${short}${unit}（实产需再扣 ${gap}${unit}，可用 ${partAvail}${unit}）`);
      } else {
        const shown = part?.spec ? `${label} ${part.spec}` : label;
        tips.push(`${shown} 将按实产再扣 ${gap}${unit}（可用 ${partAvail}${unit}）`);
      }
    }
    // 按行归集：本行实产用到的不足配件（输入框标红 + 行下提示）
    const linePartShorts: Record<string, PartShort[]> = {};
    for (const [lineId, needs] of linePartNeed) {
      const rows: PartShort[] = [];
      for (const [partId, lineNeed] of needs) {
        if (!shortPartIds.has(partId)) continue;
        const found = partShorts.find((item) => item.partId === partId);
        if (!found) continue;
        rows.push({ ...found, gap: Math.min(found.gap, lineNeed) });
      }
      if (rows.length) linePartShorts[lineId] = rows;
    }
    return { problems, tips, partShorts, linePartShorts };
  }, [state, order, plan, scheduling]);
  const problems = scheduleHints.problems;

  if (!state) return null;
  if (!order) return <PageHeader title="没有这张销售单" />;
  if (editing && salesCanEditOrder(order.status)) {
    return (
      <OrderForm
        id={order.id}
        embedded
        onCancel={() => setEditing(false)}
        onSaved={() => setEditing(false)}
      />
    );
  }
  const partRollup = rollupWaitingParts(state).rows;

  const role = state.me.activeRole;
  const whName = (warehouseId: string) => state.warehouses.find((item) => item.id === warehouseId)?.name || warehouseId;
  const availOf = (line: OrderLine) => stockOf(line).avail;
  const stockOf = (line: OrderLine) => {
    const row = state.stocks.find((item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId);
    const onHand = row?.onHand || 0;
    const reserved = row?.reserved || 0;
    return { onHand, reserved, avail: onHand - reserved };
  };
  const wos = state.workOrders.filter((item) => item.orderId === order.id);
  const inbounds = state.inbounds.filter((item) => item.orderId === order.id && item.source !== "part");
  const outbounds = state.outbounds.filter((item) => item.orderId === order.id);
  const docs = [
    ...wos.map((wo) => ({
      key: wo.id,
      kind: "生产单",
      no: wo.woNo,
      at: wo.createdAt || "",
      status: WO_STATUS_LABEL[wo.status],
      statusValue: wo.status,
      extra: wo.stocking ? "备货" : wo.lines.map((line) => line.color).join("、"),
      href: `/production/${wo.id}`,
    })),
    ...inbounds.map((ticket) => ({
      key: ticket.id,
      kind: ticket.source === "pack" ? "包装入库" : "成品入库",
      no: ticket.ticketNo,
      at: ticket.createdAt,
      status: INBOUND_STATUS_LABEL[ticket.status],
      statusValue: ticket.status,
      extra: ticket.lines
        .map((line) => {
          const qty =
            ticket.status === "pending"
              ? line.forOrderQty + line.excessQty
              : (line.actualForOrder ?? line.forOrderQty) + (line.actualExcess ?? line.excessQty);
          return `${line.spec || line.name} ${qty}箱`;
        })
        .join("；"),
      href: `/warehouse/inbound/${ticket.id}`,
    })),
    ...outbounds.map((ticket) => ({
      key: ticket.id,
      kind: "出库单",
      no: ticket.ticketNo,
      at: ticket.createdAt,
      status: OUTBOUND_STATUS_LABEL[ticket.status],
      statusValue: ticket.status,
      extra: `${ticket.lines.reduce((sum, line) => sum + line.qty, 0)} 箱`,
      href: `/warehouse/outbound/${ticket.id}`,
    })),
  ].sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  const openRequest = outbounds.find((item) => item.status === "requested");
  const canShip = orderShippable(order) > 0;
  const scheduled = scheduleApplied(order.status);
  const orderReturns = (state.returns || [])
    .filter((item) => item.orderId === order.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const warehouseRole = can(role, ["warehouse"]);
  const canManageReturns = warehouseRole && order.status !== "cancelled";
  const canReturn = canManageReturns && order.lines.some((line) => line.deliveredQty > 0);
  const editingReturn = editingReturnId
    ? orderReturns.find((item) => item.id === editingReturnId) || null
    : null;
  const returnExtraByLine: Record<string, number> = {};
  if (editingReturn) {
    for (const line of editingReturn.lines) {
      returnExtraByLine[line.orderLineId] = (returnExtraByLine[line.orderLineId] || 0) + line.qty;
    }
  }
  const returnEditableLines = order.lines.filter(
    (line) => line.deliveredQty + (returnExtraByLine[line.id] || 0) > 0,
  );

  function openCreateReturn() {
    const qty: Record<string, string> = {};
    const disp: Record<string, ReturnDisposition> = {};
    for (const line of order.lines) {
      if (line.deliveredQty <= 0) continue;
      qty[line.id] = "";
      disp[line.id] = "hold";
    }
    setEditingReturnId(null);
    setReturnQty(qty);
    setReturnDisp(disp);
    setReturnNote("");
    setReturnOpen(true);
  }

  function openEditReturn(row: (typeof orderReturns)[number]) {
    const qty: Record<string, string> = {};
    const disp: Record<string, ReturnDisposition> = {};
    for (const line of order.lines) {
      const hit = row.lines.find((item) => item.orderLineId === line.id);
      const max = line.deliveredQty + (hit?.qty || 0);
      if (max <= 0) continue;
      qty[line.id] = hit ? String(hit.qty) : "";
      disp[line.id] = hit?.disposition || "hold";
    }
    setEditingReturnId(row.id);
    setReturnQty(qty);
    setReturnDisp(disp);
    setReturnNote(row.note || "");
    setReturnOpen(true);
  }

  function demandOf(line: OrderLine) {
    if (order!.status !== "pending_schedule") {
      return lineUncovered(line, openForOrderQty(state!.workOrders, order!.id, line.id));
    }
    return line.boxCount;
  }

  /** 继续包装：只处理还没齐全的行，已备齐的产品不再出现在排单表 */
  const scheduleOpenOnly = !!order && order.status !== "pending_schedule";
  const scheduleLines = order
    ? scheduleOpenOnly
      ? order.lines.filter((line) => demandOf(line) > 0)
      : order.lines
    : [];
  const scheduleOpenProductIds = new Set(scheduleLines.map((line) => line.productId));
  const scheduleOpenLabels = [
    ...new Set(
      scheduleLines.map((line) => {
        const product = state?.products.find((item) => item.id === line.productId);
        return product ? productLabel(product.sku, product.name) : `${line.sku} ${line.color}`.trim();
      }),
    ),
  ];

  function fillSuggest() {
    const next: Plan = {};
    for (const line of order!.lines) {
      const avail = Math.max(0, availOf(line));
      const demand = demandOf(line);
      const from = Math.min(avail, demand);
      const short = Math.max(0, demand - from);
      const partsOk = linePartsIssuedForProduce(order!, line, short, state!);
      next[line.id] = { from, produce: short > 0 && partsOk ? short : 0 };
    }
    setPlan(next);
  }

  function fillDemo() {
    const next: Plan = {};
    for (const line of order!.lines) {
      const avail = Math.max(0, availOf(line));
      const from = Math.min(avail, line.boxCount);
      next[line.id] = { from, produce: Math.max(line.boxCount - from, 10) };
    }
    setPlan(next);
  }

  /** 分配配件时带上表单实产，短差之上多做的箱也按实产扣配件 */
  function allocateProduceLines(productId?: string) {
    return order!.lines
      .filter((line) => !productId || line.productId === productId)
      .map((line) => ({ lineId: line.id, qtyToProduce: plan[line.id]?.produce || 0 }))
      .filter((row) => row.qtyToProduce > 0);
  }

  async function confirmSchedule() {
    if (problems.length) return notify(problems[0]);
    const adding = order!.status !== "pending_schedule";
    const openIds = new Set(scheduleLines.map((line) => line.id));
    const done = await act(
      adding ? "schedule.add" : "schedule.confirm",
      {
        orderId: order!.id,
        note: scheduleNote,
        lines: order!.lines.map((line) => {
          // 继续包装：已齐全的行强制 0/0，只排未齐全产品
          if (adding && !openIds.has(line.id)) {
            return { lineId: line.id, qtyFromStock: 0, qtyToProduce: 0 };
          }
          return {
            lineId: line.id,
            qtyFromStock: plan[line.id]?.from || 0,
            qtyToProduce: plan[line.id]?.produce || 0,
          };
        }),
        parts: partPlan.rows.filter((row) => row.need > 0).map((row) => ({ partId: row.partId, qty: row.need })),
      },
      adding ? "已继续安排包装（仅未齐全产品）" : "已安排包装",
    );
    if (done.ok) setPlanFor("");
  }

  async function requestOrShip() {
    const lines = order!.lines
      .map((line) => ({ lineId: line.id, qty: Number(ship[line.id] || 0) }))
      .filter((line) => line.qty > 0);
    if (lines.length === 0) return notify("请填写送货数量");
    await act("outbound.request", { orderId: order!.id, lines }, "已提交发货申请，等仓库确认");
  }

  const pieces = order.lines.reduce((sum, line) => sum + linePieces(line), 0);
  const sales = can(role, ["sales"]);
  const scenario = resolveOrderScenario(order, state, role);
  const canDelete =
    sales &&
    !["partial_delivered", "fully_delivered", "closed", "cancelled"].includes(order.status) &&
    order.lines.every((line) => line.deliveredQty <= 0);
  const brief = orderText(order, state.products);

  function goShip() {
    const node = pageRef.current?.querySelector("[data-ship]");
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (order.status === "fully_delivered" || order.status === "closed") return notify("这张单已经送完");
    if (openRequest) return notify("已经有一张待确认的送货申请");
    if (!sales && can(role, ["warehouse"])) return notify("等销售提交发货申请后才能出库");
    notify("还没有可送数量。排单并入库之后才能生成送货单");
  }

  async function copyOrder() {
    const done = await act(
      "order.save",
      {
        customerName: order.customerName,
        contact: order.contact,
        address: order.address,
        orderDate: shanghaiDay(),
        planDate: order.planDate,
        remark: order.remark,
        lines: order.lines.map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          mixColors: lineMixColors(line, state.products.find((item) => item.id === line.productId)),
          boxCount: line.boxCount,
          unitPrice: line.unitPrice,
          warehouseId: line.warehouseId,
          remark: line.remark,
        })),
      },
      "已复制成一张新草稿",
    );
    if (done.ok && done.result?.id) router.push(`/orders/${done.result.id}`);
  }

  function exportOrder() {
    const header = ["编号", "产品", "颜色", "箱量", "每箱数量", "总数量", "单价", "金额", "外箱尺寸", "体积", "送货数量", "备注"];
    const rows = order.lines.map((line, index) => {
      const product = state.products.find((item) => item.id === line.productId);
      const colorText = mixColorLabel(line.mixColors, line.color, product, line.mixVariantIds);
      const volume = lineVolumeM3(line.outerSize, line.boxCount);
      return [index + 1, productLabel(line.sku, line.productName), colorText, line.boxCount, line.packQty, linePieces(line), line.unitPrice, lineAmount(line), line.outerSize, volume == null ? "" : formatVolumeM3(volume), line.deliveredQty, line.remark]
        .map(csvCell)
        .join(",");
    });
    downloadCsv(`${order.orderNo}.csv`, [`客户,${csvCell(order.customerName)}`, `单号,${csvCell(order.orderNo)}`, `合同金额,${orderAmount(order)}`, "", header.join(","), ...rows].join("\n"));
  }
  const assignNeeds = orderPartNeeds(order, state.products, state.parts, state.workOrders, state.stocks).map((line) => {
    const issued = (order.partIssues || []).filter((item) => item.partId === line.partId).reduce((sum, item) => sum + item.qty, 0);
    const part = state.parts.find((item) => item.id === line.partId);
    const stock = part ? state.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId) : undefined;
    const avail = stock ? stock.onHand - stock.reserved : 0;
    return { ...line, issued, avail, left: Math.max(0, line.qty - issued) };
  });
  const missingMixPartColors = [
    ...new Set(
      order.lines.flatMap((line) => {
        const product = state.products.find((item) => item.id === line.productId);
        return missingMixPartColorLabels(product, state.parts, lineMixColors(line, product));
      }),
    ),
  ];
  const assignLeft = assignNeeds.some((line) => line.left > 0);
  const hasIssuedParts = (order.partIssues || []).some((item) => item.qty > 0);
  const packInboundConfirmed = state.inbounds.some(
    (ticket) => ticket.orderId === order.id && ticket.source === "pack" && ticket.status === "confirmed",
  );
  const canDeallocate =
    can(role, ["packaging"]) &&
    hasIssuedParts &&
    !packInboundConfirmed &&
    !["partial_delivered", "fully_delivered", "closed", "cancelled"].includes(order.status) &&
    order.lines.every((line) => line.receivedForOrder <= 0 && line.receivedExcess <= 0 && line.deliveredQty <= 0);
  const readyProducts = productsReadyToAllocate(order, state);
  const canAllocate = readyProducts.length > 0;
  const missingBom = partPlan.products.some((product) => !isBuyProduct(product) && product.bom.length === 0);
  const buyOnly =
    partPlan.products.length > 0 && partPlan.products.every((product) => isBuyProduct(product));
  const someLineOccupiable = order.lines.some((line) => Math.min(Math.max(0, availOf(line)), demandOf(line)) > 0);
  const needsProduce = order.lines.some((line) => {
    const demand = demandOf(line);
    return Math.max(0, demand - Math.min(Math.max(0, availOf(line)), demand)) > 0;
  });
  // 只有还要包装生产且缺 BOM 时才卡「先关联配件」；纯占用成品不要求配件
  const needsBom = missingBom && needsProduce && !someLineOccupiable;
  const partsReady =
    !missingBom && ((assignNeeds.length > 0 && !assignLeft) || (assignNeeds.length === 0 && buyOnly));
  const someLinePackable =
    !missingBom &&
    order.lines.some((line) => {
      const demand = demandOf(line);
      const from = Math.min(Math.max(0, availOf(line)), demand);
      const short = Math.max(0, demand - from);
      return short > 0 && linePartsIssuedForProduce(order, line, short, state);
    });
  // 有成品可占用即可安排；要包装生产才卡配件齐套
  const canShowPack =
    !needsBom &&
    (someLineOccupiable ||
      partsReady ||
      someLinePackable ||
      buyOnly ||
      order.lines.some((line) => (plan[line.id]?.produce || 0) > 0 || (plan[line.id]?.from || 0) > 0));
  const partMakes = scheduling ? [] : (order.partMakes || []).filter((item) => item.qty > 0);
  const productPartGroups = (() => {
    const seen = new Set<string>();
    const groups: {
      productId: string;
      label: string;
      buy: boolean;
      complete: boolean;
      parts: {
        partId: string;
        sku: string;
        name: string;
        spec: string;
        unit: string;
        need: number;
        covered: number;
        left: number;
        avail: number;
      }[];
    }[] = [];
    for (const line of order.lines) {
      if (seen.has(line.productId)) continue;
      seen.add(line.productId);
      // 继续包装只列未齐全产品
      if (scheduleOpenOnly && !scheduleOpenProductIds.has(line.productId)) continue;
      const product = state.products.find((item) => item.id === line.productId);
      const buy = isBuyProduct(product);
      const label = product ? productLabel(product.sku, product.name) : line.sku;
      const needMap = new Map<string, number>();
      if (!buy && product) {
        for (const row of order.lines) {
          if (row.productId !== line.productId) continue;
          if (scheduleOpenOnly && demandOf(row) <= 0) continue;
          // 已填实产按实产；否则按短差（成品可占用不计）
          const boxes = linePartsNeedBoxes(row, state.stocks, plan[row.id]?.produce || 0);
          const pieces = boxes * row.packQty;
          for (const [partId, qty] of expandLineBomNeeds(row, product, state.parts, pieces)) {
            if (qty > 0) needMap.set(partId, (needMap.get(partId) || 0) + qty);
          }
        }
      }
      const parts = [...needMap.entries()].map(([partId, need]) => {
        const part = state.parts.find((item) => item.id === partId);
        const assign = assignNeeds.find((item) => item.partId === partId);
        const covered = issuedCoveredForProduct(order, line.productId, partId, state);
        return {
          partId,
          sku: part?.sku || assign?.sku || "",
          name: part?.name || assign?.name || partId,
          spec: part?.spec || assign?.spec || "",
          unit: part?.unit || assign?.unit || "",
          need,
          covered,
          left: Math.max(0, need - covered),
          avail: assign?.avail ?? 0,
        };
      });
      const complete = buy || (parts.length > 0 && parts.every((item) => item.left <= 0));
      groups.push({ productId: line.productId, label, buy, complete, parts });
    }
    return groups;
  })();

  return (
    <div ref={pageRef}>
      <div className="screen-only">
        <PageHeader
          title={order.orderNo}
          desc={`${order.customerName} · ${order.orderDate}`}
          extra={
            <div className="detail-actions">
              <Tag
                value={shipBucket(order) === "over" ? "over" : shipBucket(order) === "partial" && ["fully_delivered", "closed"].includes(order.status) ? "partial_delivered" : order.status}
                label={shipBucket(order) === "over" ? "超发货" : shipBucket(order) === "partial" && ["fully_delivered", "closed"].includes(order.status) ? "部分交付" : ORDER_STATUS_LABEL[order.status]}
              />
              {shipBucket(order) === "partial" || shipBucket(order) === "full" || shipBucket(order) === "over" ? (
                <Tag value={shipBucket(order) === "full" ? "fully_delivered" : shipBucket(order) === "partial" ? "partial_delivered" : "over"} label={shipLabel(order)} />
              ) : null}
              {hasGoodsReturn(order) ? <Tag value="rejected" label={`有退货 ${returnedBoxesOf(order)} 箱`} /> : null}
              {openRequest ? <Tag value="requested" label="等待仓库发货" /> : null}
              <Link className="btn" href="/orders">
                返回列表
              </Link>
            </div>
          }
        />
        {(() => {
          const progress = orderProgressHint(order, state);
          return (
            <>
              <div className="order-lifecycle" aria-label="订单进度">
                {ORDER_LIFECYCLE_STEPS.map((step, index) => {
                  const active = progress.lifecycleIndex === index;
                  const done = progress.lifecycleIndex > index;
                  return (
                    <Fragment key={step.key}>
                      {index > 0 ? <span className="order-lifecycle-sep" aria-hidden /> : null}
                      <span className={active ? "order-lifecycle-step on" : done ? "order-lifecycle-step done" : "order-lifecycle-step"}>
                        <i>{index + 1}</i>
                        <b>{step.label}</b>
                        {active && progress.lifecycleNote ? <em>{progress.lifecycleNote}</em> : null}
                      </span>
                    </Fragment>
                  );
                })}
              </div>
              <div className="card scenario-panel">
                <div className="card-hd">
                  <span>当前场景 · {scenario.title}</span>
                  {scenario.primary &&
                  (scenario.primary.href.includes("#") || scenario.primary.href !== `/orders/${order.id}`) ? (
                    <Link className="btn btn-sm btn-primary" href={scenario.primary.href}>
                      {scenario.primary.label}
                    </Link>
                  ) : null}
                </div>
                <div className="card-bd">
                  <p style={{ marginTop: 0 }}>{scenario.summary}</p>
                  <ol className="scenario-steps">
                    {scenario.steps.map((step, index) => {
                      const done = index < scenario.stepIndex;
                      const on = index === scenario.stepIndex;
                      return (
                        <li key={`${step.actor}-${step.action}`} className={on ? "on" : done ? "done" : undefined}>
                          <span className="muted">{step.actor}</span> {step.action}
                          {on ? <em>当前</em> : done ? <em className="ok">完成</em> : null}
                        </li>
                      );
                    })}
                  </ol>
                  {progress.relatedScheduleNos.length ? (
                    <p className="muted" style={{ marginBottom: 0 }}>
                      关联配件生产：
                      <span className="links">
                        {progress.relatedScheduleNos.slice(0, 3).map((no) => {
                          const ticket = state.schedules.find((item) => item.scheduleNo === no);
                          return ticket ? (
                            <Link key={no} href={`/schedule/${ticket.id}`}>
                              {no}
                            </Link>
                          ) : (
                            <span key={no}>{no}</span>
                          );
                        })}
                      </span>
                    </p>
                  ) : null}
                </div>
              </div>
            </>
          );
        })()}
        {order.status === "schedule_rejected" ? <div className="hint">安排被驳回：{order.rejectedReason}。销售改单后可以重新提交。</div> : null}
        {order.shortageNote ? <div className="hint">欠产：{order.shortageNote}。已入库的部分可以先送，未齐的数量不会自动补进库存。</div> : null}
        {scheduleApplied(order.status) ? (
          <div className={openRequest || orderFullyReady(order) || orderDemandLeft(order) <= 0 ? "hint hint-ok" : "hint"}>
            {`发货进度：${shipProgressText(order)}。`}
            {orderDemandLeft(order) <= 0
              ? "订单箱数已全部送完。"
              : openRequest
                ? `已提交申请 ${openRequest.ticketNo}，等待仓库发货（${openRequest.lines.reduce((sum, line) => sum + line.qty, 0)} 箱）。`
                : order.awaitingInbound
                  ? `仓库待确认入库。待送 ${orderDemandLeft(order)} 箱，当前可出 ${orderShippable(order)} 箱。`
                  : orderFullyReady(order)
                    ? `全部备齐。待送 ${orderDemandLeft(order)} 箱均可申请出库（可出 ${orderShippable(order)} 箱）。`
                    : `未全部备齐。待送 ${orderDemandLeft(order)} 箱，当前可出 ${orderShippable(order)} 箱${
                        order.lines.some((line) => lineUncovered(line) > 0)
                          ? `，尚缺 ${order.lines.reduce((sum, line) => sum + lineUncovered(line), 0)} 箱`
                          : ""
                      }。`}
          </div>
        ) : null}
        {order.status === "cancelled" ? <div className="hint">订单已取消。{order.cancelReason}</div> : null}

        <div className="card">
          <div className="card-bd order-sheet-top">
            <div className="meta">
              <div>
                <span>客户名称</span>
                <b>{order.customerName}</b>
              </div>
              <div>
                <span>联系人</span>
                <b>{order.contact || "—"}</b>
              </div>
              <div>
                <span>销售日期</span>
                <b>{order.orderDate}</b>
              </div>
              <div>
                <span>计划收货日期</span>
                <b>{order.planDate || "—"}</b>
              </div>
              <div className="wide">
                <span>送货地址</span>
                <b>{order.address || "—"}</b>
              </div>
              <div>
                <span>默认仓库</span>
                <b>{order.lines[0] ? whName(order.lines[0].warehouseId) : "—"}</b>
              </div>
              <div>
                <span>制单人</span>
                <b>{order.creatorName}</b>
              </div>
              <div>
                <span>排单人</span>
                <b>{order.scheduleBy ? `${order.scheduleBy} ${fmtTime(order.scheduleAt)}` : "—"}</b>
              </div>
            </div>
            <div className="order-sheet-side">
              <span>销售单号</span>
              <b>{order.orderNo}</b>
              <span>合同金额</span>
              <b className="contract">{money(orderAmount(order))}</b>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-hd">
            <span>订单信息</span>
            <b className="contract">合同金额：{money(orderAmount(order))}</b>
          </div>
          <div className="table-wrap">
            <table className="line-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>产品</th>
                  <th>图片</th>
                  <th>颜色</th>
                  <th className="num" title="仓库现存总箱数">成品库存</th>
                  <th className="num" title="已被订单预留">占用库存</th>
                  <th className="num" title="成品库存 − 占用库存">可用数量</th>
                  <th className="num">箱量</th>
                  <th className="num">总箱数</th>
                  <th className="num">每箱数量</th>
                  <th className="num">总数量</th>
                  <th className="num">单价</th>
                  <th className="num">金额</th>
                  <th>外箱尺寸</th>
                  <th className="num">体积</th>
                  <th className="num">送货数量</th>
                  <th>仓库</th>
                  {scheduled ? (
                    <>
                      <th className="num" title="包装确认时从公共库存预留">占用</th>
                      <th className="num" title="需求 − 占用">短差</th>
                      <th className="num" title="包装确认的实际生产">实产</th>
                      <th className="num" title="实产 − 短差，入库后进公共库存">超额</th>
                      <th className="num" title="仓库入库后只服务本单">本单池</th>
                      <th className="num" title="占用剩余 + 本单池，且不超过未送需求">可出</th>
                      <th>备齐</th>
                    </>
                  ) : null}
                  <th>备注</th>
                </tr>
              </thead>
              <tbody>
                {order.lines.map((line, index) => {
                  const product = state.products.find((item) => item.id === line.productId);
                  const photo = product?.variants.find((item) => item.id === line.variantId)?.image || product?.image;
                  const colorText = mixColorLabel(line.mixColors, line.color, product, line.mixVariantIds);
                  return (
                    <tr key={line.id}>
                      <td>{index + 1}</td>
                      <td>{productLabel(line.sku, line.productName)}</td>
                      <td>{photo ? <img className="line-thumb" src={photo} alt="" /> : <ColorDot color={line.color} bare />}</td>
                      <td>{colorText}</td>
                      <td className="num">{stockOf(line).onHand}</td>
                      <td className="num">{stockOf(line).reserved}</td>
                      <td className="num">{stockOf(line).avail}</td>
                      <td className="num strong">{line.boxCount}</td>
                      <td className="num">{line.boxCount}</td>
                      <td className="num">{line.packQty}</td>
                      <td className="num">{linePieces(line)}</td>
                      <td className="num">{line.unitPrice.toFixed(2)}</td>
                      <td className="num">{money(lineAmount(line))}</td>
                      <td>{line.outerSize || "—"}</td>
                      <td className="num" title={cartonVolumeM3(line.outerSize) != null ? `单箱 ${formatVolumeM3(cartonVolumeM3(line.outerSize))} × ${line.boxCount} 箱` : undefined}>
                        {formatVolumeM3(lineVolumeM3(line.outerSize, line.boxCount))}
                      </td>
                      <td className="num">
                        {line.deliveredQty}
                        <div className="muted">{line.deliveredQty * line.packQty} 件</div>
                      </td>
                      <td>{whName(line.warehouseId)}</td>
                      {scheduled ? (
                        <>
                          <td className="num">{line.qtyFromStock}</td>
                          <td className="num">{lineShortfall(line)}</td>
                          <td className="num">{line.qtyToProduce}</td>
                          <td className="num">{lineExcess(line)}</td>
                          <td className="num">{line.orderPool}</td>
                          <td className="num">{lineShippable(line)}</td>
                          <td>
                            {line.deliveredQty >= line.boxCount ? (
                              <span className="mz-ok">已送完</span>
                            ) : lineUncovered(line) <= 0 ? (
                              <span className="ready-mark">已备齐</span>
                            ) : lineShippable(line) > 0 ? (
                              <span className="mz-mid">部分</span>
                            ) : order.awaitingInbound ? (
                              <span className="mz-bad">待入库</span>
                            ) : (
                              <span className="mz-bad">未齐</span>
                            )}
                          </td>
                        </>
                      ) : null}
                      <td>{line.remark}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>合计　{(order.lines.reduce((sum, line) => sum + (line.weight || 0) * line.boxCount, 0) || 0).toFixed(1)}kg　体积 {formatVolumeM3(orderVolumeM3(order.lines))}</td>
                  <td />
                  <td />
                  <td />
                  <td className="num">{order.lines.reduce((sum, line) => sum + line.boxCount, 0)}</td>
                  <td className="num">{order.lines.reduce((sum, line) => sum + line.boxCount, 0)}</td>
                  <td />
                  <td className="num">{pieces}</td>
                  <td />
                  <td className="num">{money(orderAmount(order))}</td>
                  <td />
                  <td className="num">{formatVolumeM3(orderVolumeM3(order.lines))}</td>
                  <td className="num">{order.lines.reduce((sum, line) => sum + line.deliveredQty, 0)}</td>
                  <td />
                  {scheduled ? (
                    <>
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td className="num">{orderShippable(order)}</td>
                      <td>{orderFullyReady(order) ? <span className="ready-mark">全部备齐</span> : null}</td>
                    </>
                  ) : null}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div className="card" id="receipt">
          <div className="card-hd">
            <span>收款信息</span>
            {sales && order.status !== "cancelled" ? (
              <button
                className="btn btn-sm btn-primary"
                type="button"
                onClick={() => {
                  const unpaid = unpaidAmountOf(order);
                  setReceiptDate(shanghaiDay());
                  setReceiptAmount(unpaid > 0 ? String(unpaid) : "");
                  setReceiptAccount(PAY_ACCOUNTS?.[0] ?? "现金");
                  setReceiptRemark("");
                  setReceiptOpen(true);
                }}
              >
                收款
              </button>
            ) : null}
          </div>
          <div className="card-bd pay-line">
            <div>
              <span>已送货</span>
              <b>{money(deliveredAmount(order))}</b>
            </div>
            <div>
              <span>已收款</span>
              <b>{money(paidAmountOf(order))}</b>
            </div>
            <div>
              <span>未收款</span>
              <b className={unpaidAmountOf(order) > 0 ? "mz-bad" : undefined}>{money(unpaidAmountOf(order))}</b>
            </div>
            <div>
              <span>合同金额</span>
              <b>{money(orderAmount(order))}</b>
            </div>
          </div>
          {(() => {
            const rows = (state.receipts || []).filter((item) => item.orderId === order.id);
            if (!rows.length) {
              return <div className="empty" style={{ padding: "8px 16px 16px" }}>还没有收款记录</div>;
            }
            return (
              <div className="table-wrap">
                <table className="sheet">
                  <thead>
                    <tr>
                      <th>收款日期</th>
                      <th className="num">收款金额</th>
                      <th>收款账户</th>
                      <th>备注</th>
                      <th>收款单号</th>
                      <th>登记人</th>
                      {sales ? <th></th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>{row.payDate}</td>
                        <td className="num">{money(row.amount)}</td>
                        <td>{row.account}</td>
                        <td>{row.remark || "—"}</td>
                        <td className="strong">{row.receiptNo}</td>
                        <td>{row.creatorName}</td>
                        {sales ? (
                          <td>
                            <button
                              className="btn btn-sm"
                              type="button"
                              disabled={busy}
                              onClick={() => act("receipt.delete", { id: row.id }, "已删除收款记录")}
                            >
                              删除
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>

        {scheduling ? (
          <div className="card" id="schedule">
            <div className="card-hd">
              <span>
                {needsBom ? "① 先关联配件" : buyOnly ? "外购成品·安排占用/入库" : !canShowPack ? "② 分配配件" : "③ 安排包装"}
              </span>
              {canShowPack ? (
                <span className="links">
                  <button className="btn btn-sm" type="button" onClick={fillSuggest}>
                    按建议填入
                  </button>
                  {order.remark.includes("演示") ? (
                    <button className="btn btn-sm" type="button" onClick={fillDemo} data-testid="fill-demo">
                      按演示改为产 10 箱
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
            <div className="card-bd">
              <div className="schedule-next">
                {needsBom
                  ? "当前：先给自制成品关联配件。"
                  : buyOnly
                    ? "当前：外购成品可直接占用库存并安排入库。"
                    : !canShowPack
                      ? scheduleOpenOnly
                        ? `当前：给未齐全产品分配配件${scheduleOpenLabels.length ? `（${scheduleOpenLabels.join("、")}）` : ""}。`
                        : "当前：要生产包装的款须先分配配件；有成品库存的可直接占用，不必等配件。"
                      : someLineOccupiable && !needsProduce
                        ? "当前：成品库存够，可直接占用安排发货，无需分配配件。"
                        : scheduleOpenOnly
                          ? `当前：确认未齐全产品的包装箱数并安排包装${scheduleOpenLabels.length ? `（${scheduleOpenLabels.join("、")}）` : ""}。`
                          : "当前：有库存先占用；短差要包装；实产可高于短差，多出进库存。"}
              </div>
              {canShowPack ? (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>产品 / 颜色</th>
                          <th className="num">{scheduleOpenOnly ? "还要排" : "需求"}</th>
                          <th className="num">成品库存</th>
                          <th className="num">占用库存</th>
                          <th className="num">可用数量</th>
                          <th className="num">{scheduleOpenOnly ? "再占用现有成品" : "占用现有成品"}</th>
                          <th className="num">短差</th>
                          <th className="num">建议包装</th>
                          <th className="num">{scheduleOpenOnly ? "再包装箱数" : "本单包装箱数"}</th>
                          <th className="num">本单份额</th>
                          <th className="num">多包装进库存</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scheduleLines.map((line) => {
                          const item = plan[line.id] || { from: 0, produce: 0 };
                          const stock = stockOf(line);
                          const avail = stock.avail;
                          const demand = demandOf(line);
                          const shortfall = demand - item.from;
                          const excess = Math.max(0, item.produce - shortfall);
                          const partShorts = scheduleHints.linePartShorts[line.id] || [];
                          const produceWarn = partShorts.length > 0;
                          return (
                            <Fragment key={line.id}>
                              <tr className={produceWarn ? "row-part-short" : undefined}>
                                <td>
                                  {line.sku} {line.color}
                                </td>
                                <td className="num">{demand}</td>
                                <td className="num">{stock.onHand}</td>
                                <td className="num">{stock.reserved}</td>
                                <td className="num">{avail}</td>
                                <td className="num">
                                  <input
                                    style={{ width: 72, marginLeft: "auto" }}
                                    type="number"
                                    min={0}
                                    value={item.from}
                                    disabled={demand <= 0}
                                    data-testid={`reserve-${line.id}`}
                                    onChange={(event) => setPlan({ ...plan, [line.id]: { ...item, from: Number(event.target.value) } })}
                                  />
                                </td>
                                <td className="num">{shortfall}</td>
                                <td className="num">{Math.max(0, shortfall)}</td>
                                <td className="num">
                                  <input
                                    className={produceWarn ? "input-warn" : undefined}
                                    style={{ width: 72, marginLeft: "auto" }}
                                    type="number"
                                    min={0}
                                    value={item.produce}
                                    disabled={demand <= 0}
                                    title={
                                      produceWarn
                                        ? `实产配件不够：${partShorts.map((p) => `${p.name}还缺${p.short}${p.unit}`).join("，")}`
                                        : undefined
                                    }
                                    data-testid={`produce-${line.id}`}
                                    onChange={(event) => setPlan({ ...plan, [line.id]: { ...item, produce: Number(event.target.value) } })}
                                  />
                                </td>
                                <td className="num">{Math.max(0, item.produce - excess)}</td>
                                <td className="num">{excess}</td>
                              </tr>
                              {produceWarn ? (
                                <tr className="row-part-short-tip">
                                  <td colSpan={11}>
                                    <div className="produce-part-short">
                                      <b>本单包装箱数 {item.produce}：配件不足</b>
                                      {partShorts.map((part) => (
                                        <span key={part.partId}>
                                          {part.name} 还缺 {part.short}
                                          {part.unit}
                                          <em>
                                            （需再扣 {part.gap}
                                            {part.unit}，可用 {part.avail}
                                            {part.unit}）
                                          </em>
                                        </span>
                                      ))}
                                    </div>
                                  </td>
                                </tr>
                              ) : null}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className={problems.length ? "formula bad" : "formula"} style={{ marginTop: 12 }}>
                    {scheduleLines.map((line) => {
                      const item = plan[line.id] || { from: 0, produce: 0 };
                      const demand = demandOf(line);
                      const shortfall = demand - item.from;
                      const excess = Math.max(0, item.produce - Math.max(0, shortfall));
                      const forOrder = item.produce - excess;
                      return (
                        <div key={line.id}>
                          {line.color}：需求 {demand} = 占用现有 {item.from} + 短差 {shortfall}；包装 {item.produce} = 本单 {forOrder} + 进库存 {excess}
                        </div>
                      );
                    })}
                    <div>可以多包装：多出的箱入库进公共库存；本单可送货仍按订单需求，不会超送。</div>
                    {scheduleHints.tips.map((item) => (
                      <div key={item}>{item}</div>
                    ))}
                    {scheduleHints.partShorts.length > 0 ? (
                      <div className="produce-part-short-summary">
                        <b>以下配件不够，请减少实产或先补配件：</b>
                        {scheduleHints.partShorts.map((part) => (
                          <div key={part.partId}>
                            {part.name} 还缺 {part.short}
                            {part.unit}（可用 {part.avail}
                            {part.unit}）
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {problems
                      .filter((item) => !scheduleHints.partShorts.some((part) => item.startsWith(part.name)))
                      .map((item) => (
                        <div key={item}>{item}</div>
                      ))}
                  </div>
                </>
              ) : null}
              <div style={{ marginTop: canShowPack ? 16 : 0 }}>
                <div className="links" id="link-bom" style={{ marginBottom: 8 }}>
                  <span className="strong">配件明细</span>
                  {partPlan.products.map((product) => {
                    const buy = isBuyProduct(product);
                    if (buy) return null;
                    if (scheduleOpenOnly && !scheduleOpenProductIds.has(product.id)) return null;
                    return (
                      <button
                        key={product.id}
                        className="btn btn-sm"
                        type="button"
                        onClick={() => {
                          if (bomFor === product.id) {
                            setBomFor("");
                            setBomDraft(null);
                            return;
                          }
                          setBomFor(product.id);
                          setBomDraft({ productId: product.id, items: product.bom });
                        }}
                      >
                        {productLabel(product.sku, product.name)} {product.bom.length ? "调整物料" : "物料管理"}
                      </button>
                    );
                  })}
                </div>
                {can(role, ["packaging"]) && missingMixPartColors.length > 0 ? (
                  <div className="mix-bom-hint" style={{ marginBottom: 12 }}>
                    <div>
                      本单混装组成色在配件档案中还缺：{missingMixPartColors.join("、")}。可先补进档案（库存 0），再安排生产或分配。
                    </div>
                    <button
                      className="btn btn-sm btn-primary"
                      type="button"
                      style={{ marginTop: 8 }}
                      disabled={busy}
                      onClick={() =>
                        act(
                          "order.ensureMixPartColors",
                          { id: order.id },
                          `已补齐 ${missingMixPartColors.length} 项配件颜色`,
                        )
                      }
                    >
                      补齐到配件档案
                    </button>
                  </div>
                ) : null}
                {partPlan.products.map((product) => {
                  const buy = isBuyProduct(product);
                  if (buy || bomFor !== product.id) return null;
                  return (
                    <div key={product.id} style={{ marginBottom: 12 }}>
                      <BomEditor
                        initial={product.bom}
                        parts={state.parts}
                        busy={busy}
                        onDraft={(items) => {
                          const key = items.map((item) => `${item.partId}:${item.qty}`).join("|");
                          setBomDraft((current) => {
                            const prev = current && current.productId === product.id ? current.items.map((item) => `${item.partId}:${item.qty}`).join("|") : null;
                            if (prev === key) return current;
                            return { productId: product.id, items };
                          });
                        }}
                        onClose={() => {
                          setBomFor("");
                          setBomDraft(null);
                        }}
                        onSave={async (items) => {
                          const done = await act("product.bom", { productId: product.id, items }, "配件关联已保存");
                          if (done.ok) {
                            setBomFor("");
                            setBomDraft(null);
                          }
                        }}
                        onInvalid={(message) => notify(message)}
                      />
                    </div>
                  );
                })}
                {productPartGroups.some((group) => group.parts.length > 0 || group.buy) ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>产品</th>
                          <th>配件</th>
                          <th className="num">订单需要</th>
                          <th className="num">已分配</th>
                          <th className="num">可用库存</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {productPartGroups.flatMap((group) => {
                          // 该款剩余缺口都能被可用库存覆盖即可分配（不依赖整单是否仍是待排单）
                          const stockReady =
                            readyProducts.some((item) => item.productId === group.productId) ||
                            (group.parts.length > 0 &&
                              group.parts.some((part) => part.left > 0) &&
                              group.parts.every((part) => part.left <= 0 || part.avail >= part.left));
                          const canAllocProduct = can(role, ["packaging"]) && stockReady && !group.complete;
                          if (group.buy) {
                            return [
                              <tr key={group.productId} className="row-ready">
                                <td>
                                  <div className="strong">{group.label}</div>
                                  <div className="ready-mark">齐套</div>
                                </td>
                                <td className="muted">外购，无需配件</td>
                                <td className="num">—</td>
                                <td className="num">—</td>
                                <td className="num">—</td>
                                <td></td>
                              </tr>,
                            ];
                          }
                          if (!group.parts.length) {
                            return [
                              <tr key={group.productId} className="row-short">
                                <td>
                                  <div className="strong">{group.label}</div>
                                  <div className="low">未齐</div>
                                </td>
                                <td className="low">未关联配件</td>
                                <td className="num">—</td>
                                <td className="num">—</td>
                                <td className="num">—</td>
                                <td></td>
                              </tr>,
                            ];
                          }
                          return group.parts.map((part, index) => (
                            <tr key={`${group.productId}-${part.partId}`} className={group.complete ? "row-ready" : "row-short"}>
                              {index === 0 ? (
                                <td rowSpan={group.parts.length}>
                                  <div className="strong">{group.label}</div>
                                  <div className={group.complete ? "ready-mark" : "low"}>{group.complete ? "齐套" : "未齐"}</div>
                                </td>
                              ) : null}
                              <td>
                                {part.sku} {part.name}
                                {part.spec ? <div className="muted">{part.spec}</div> : null}
                              </td>
                              <td className="num">
                                {part.need}
                                {part.unit}
                              </td>
                              <td className="num">
                                {part.covered}
                                {part.unit}
                                {part.left <= 0 ? <div className="ready-mark">齐</div> : null}
                              </td>
                              <td className={part.left > part.avail ? "num low" : "num"}>
                                {part.avail}
                                {part.unit}
                              </td>
                              {index === 0 ? (
                                <td rowSpan={group.parts.length}>
                                  {group.complete ? (
                                    <span className="ready-mark">已分配</span>
                                  ) : can(role, ["packaging"]) ? (
                                    <button
                                      className="btn btn-sm btn-primary"
                                      type="button"
                                      disabled={busy || !canAllocProduct}
                                      title={
                                        canAllocProduct
                                          ? `分配 ${group.label} 全部配件`
                                          : "该产品配件库存未齐，不能分配"
                                      }
                                      data-testid={`alloc-product-${group.productId}`}
                                      onClick={() =>
                                        act(
                                          "schedule.allocate",
                                          {
                                            orderId: order.id,
                                            productId: group.productId,
                                            lines: allocateProduceLines(group.productId),
                                          },
                                          `已分配 ${group.label}`,
                                        )
                                      }
                                    >
                                      分配
                                    </button>
                                  ) : null}
                                </td>
                              ) : null}
                            </tr>
                          ));
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : buyOnly ? (
                  <p className="muted">外购成品无需关联配件。</p>
                ) : (
                  <p className="muted">还没有关联配件。点上方「物料管理」，选这个成品要用的奶嘴、瓶盖等，并填写每个成品用几个。</p>
                )}
              </div>
              <label className="field" style={{ marginTop: 12 }}>
                <span>排单备注</span>
                <textarea rows={2} value={scheduleNote} onChange={(event) => setScheduleNote(event.target.value)} />
              </label>
              <div className="action-bar detail-actions" style={{ marginTop: 12 }}>
                {canDeallocate ? (
                  <button
                    className="btn"
                    type="button"
                    disabled={busy}
                    title="仅用于错配纠错：退回已分配配件后重做。临时减货请业务改箱数，不必点此"
                    onClick={() => act("schedule.deallocate", { orderId: order.id }, "已撤回分配，可重新分配")}
                  >
                    {busy ? "处理中…" : "重新分配"}
                  </button>
                ) : null}
                {assignLeft && can(role, ["packaging"]) ? (
                  <button
                    className="btn"
                    type="button"
                    disabled={busy || !canAllocate}
                    title={
                      canAllocate
                        ? readyProducts.length
                          ? `可分配已齐的 ${readyProducts.map((item) => item.label).join("、")}`
                          : "可分配"
                        : assignLeft
                          ? "还没有单款产品的配件齐全"
                          : "已分配完"
                    }
                    onClick={() =>
                      act(
                        "schedule.allocate",
                        { orderId: order.id, lines: allocateProduceLines() },
                        "已分配配件齐全的成品",
                      )
                    }
                  >
                    {busy ? "处理中…" : partsReady ? "分配配件" : "分配已齐款"}
                  </button>
                ) : null}
                {canShowPack ? (
                  <button
                    className="btn btn-primary"
                    type="button"
                    disabled={busy || problems.length > 0}
                    title={problems.length > 0 ? problems[0] : "确认包装数量并生成待入库单"}
                    data-testid="confirm-schedule"
                    onClick={confirmSchedule}
                  >
                    {busy ? "处理中…" : order.status !== "pending_schedule" ? "继续安排包装" : "安排包装"}
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {seesPartQty(role) && partMakes.length > 0 ? (
          <div className="card">
            <div className="card-hd">配件待产</div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>配件</th>
                    <th className="num">待产数量</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {partMakes.map((item) => {
                    const part = state.parts.find((entry) => entry.id === item.partId);
                    return (
                      <tr key={item.id}>
                        <td>
                          {item.sku} {item.name}
                          {part?.spec ? <div className="muted">{part.spec}</div> : null}
                        </td>
                        <td className="num">
                          {item.qty}
                          {item.unit}
                        </td>
                        <td>
                          {can(role, ["machine"]) ? <Link href={`/parts/inbound?part=${item.partId}`}>去入库</Link> : "一楼入库"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {canShip && !openRequest && !sales && can(role, ["warehouse"]) ? (
          <div className="card" data-ship>
            <div className="card-hd">出库送货</div>
            <div className="card-bd">还有 {orderShippable(order)} 箱可以送，但销售还没提交发货申请。仓库不能直接出库。</div>
          </div>
        ) : null}

        {canShip && !openRequest && sales ? (
          <div className="card" data-ship>
            <div className="card-hd">申请发货</div>
            <div className="card-bd">
              <div className="hint">
                可送数量 = 剩余占用 + 本单可出货池，且不超过还没送完的需求。仓库按本单申请数量确认出库。客户少要货时改小箱数或少填申请即可，不必改入库。
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>产品 / 颜色</th>
                      <th className="num">需求</th>
                      <th className="num">已送</th>
                      <th className="num">占用剩余</th>
                      <th className="num">本单池</th>
                      <th className="num">本次可送</th>
                      <th className="num">本次送货</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.lines.map((line) => (
                      <tr key={line.id}>
                        <td>
                          {line.sku} {line.color}
                        </td>
                        <td className="num">{line.boxCount}</td>
                        <td className="num">{line.deliveredQty}</td>
                        <td className="num">{line.reservedRemaining}</td>
                        <td className="num">{line.orderPool}</td>
                        <td className="num">{lineShippable(line)}</td>
                        <td className="num">
                          <input
                            style={{ width: 72, marginLeft: "auto" }}
                            type="number"
                            min={0}
                            max={lineShippable(line)}
                            value={ship[line.id] ?? 0}
                            data-testid={`ship-${line.id}`}
                            onChange={(event) => setShip({ ...ship, [line.id]: Number(event.target.value) })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="action-bar" style={{ marginTop: 12 }}>
                <button className="btn btn-primary" type="button" disabled={busy} data-testid="confirm-ship" onClick={requestOrShip}>
                  提交发货申请
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {canReturn || orderReturns.length ? (
          <div className="card" data-return id="return">
            <div className="card-hd">
              <span>客户退货</span>
              {canReturn ? (
                <button className="btn btn-sm btn-primary" type="button" onClick={openCreateReturn}>
                  登记退货
                </button>
              ) : null}
            </div>
            <div className="card-bd">
              <p className="hint" style={{ marginTop: 0 }}>
                客户把货退回后，仓库填写退回箱数，并选择：继续占用给本单（可再发），或归入自由成品库存。
              </p>
              {orderReturns.length ? (
                <div className="table-wrap">
                  <table className="sheet">
                    <thead>
                      <tr>
                        <th>退货单</th>
                        <th>时间</th>
                        <th>明细</th>
                        <th>备注</th>
                        <th>登记人</th>
                        {canManageReturns ? <th></th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {orderReturns.map((row) => (
                        <tr key={row.id}>
                          <td className="strong">{row.returnNo}</td>
                          <td>{fmtTime(row.createdAt)}</td>
                          <td>
                            {row.lines
                              .map(
                                (line) =>
                                  `${line.color} ${line.qty}箱（${RETURN_DISPOSITION_LABEL[line.disposition]}）`,
                              )
                              .join("；")}
                          </td>
                          <td>{row.note || "—"}</td>
                          <td>{row.creatorName}</td>
                          {canManageReturns ? (
                            <td>
                              <div className="action-bar" style={{ justifyContent: "flex-end", gap: 6 }}>
                                <button
                                  className="btn btn-sm"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => openEditReturn(row)}
                                >
                                  编辑
                                </button>
                                <button
                                  className="btn btn-sm"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    if (!window.confirm(`确定删除退货单 ${row.returnNo}？将冲回库存与已送数量。`)) return;
                                    act("return.delete", { id: row.id }, "已删除退货单");
                                  }}
                                >
                                  删除
                                </button>
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="muted">还没有退货记录</div>
              )}
            </div>
          </div>
        ) : null}

        {openRequest ? (
          <div className="card" data-ship id="ship">
            <div className="card-hd">
              <span>发货申请 {openRequest.ticketNo}</span>
              <Tag value={openRequest.status} label={OUTBOUND_STATUS_LABEL[openRequest.status]} />
            </div>
            <div className="card-bd">
              <p>
                {openRequest.requestedByName} 申请送货，等仓库确认。库存还没有扣。
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>产品</th>
                      <th>颜色</th>
                      <th className="num">申请箱数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openRequest.lines.map((line) => (
                      <tr key={line.id}>
                        <td>{line.name}</td>
                        <td>{line.color}</td>
                        <td className="num">{line.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {sales || can(role, ["warehouse"]) ? (
                <div className="action-bar" style={{ marginTop: 12 }}>
                  {sales ? (
                    <button
                      className="btn"
                      type="button"
                      disabled={busy}
                      data-testid="cancel-request"
                      onClick={() => act("outbound.cancel", { id: openRequest.id }, "已撤回发货申请")}
                    >
                      撤回申请
                    </button>
                  ) : null}
                  {can(role, ["warehouse"]) ? (
                    <>
                      <button className="btn btn-danger" type="button" onClick={() => setDialog("rejectShip")}>
                        驳回申请
                      </button>
                      <button
                        className="btn btn-primary"
                        type="button"
                        disabled={busy}
                        data-testid="confirm-request"
                        onClick={() => act("outbound.confirm", { id: openRequest.id }, "已确认出库")}
                      >
                        确认出库
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="grid-2">
          <div className="card">
            <div className="card-hd">关联单据</div>
            <div className="table-wrap">
              <table className="sheet">
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>单号</th>
                    <th>状态</th>
                    <th>摘要</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((row) => (
                    <tr key={row.key}>
                      <td>{row.kind}</td>
                      <td className="strong">
                        <Link href={row.href}>{row.no}</Link>
                      </td>
                      <td>
                        <Tag value={row.statusValue} label={row.status} />
                      </td>
                      <td>{row.extra || "—"}</td>
                      <td>
                        <Link href={row.href}>查看</Link>
                      </td>
                    </tr>
                  ))}
                  {docs.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <div className="empty">还没有关联单据</div>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card">
            <div className="card-hd">处理记录</div>
            <div className="card-bd">
              <ul className="timeline">
                {order.events.map((event, index) => (
                  <li key={`${event.at}-${index}`}>
                    <span className="muted">{fmtTime(event.at)}</span>
                    <span>
                      <b>{event.action}</b> · {event.actor}
                      <div className="muted">{event.detail}</div>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-hd">备注</div>
          <div className="card-bd">{order.remark || "—"}</div>
        </div>

        <div className="mz-dock">
          {sales ? (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() =>
                openTab(`/orders/new?customer=${encodeURIComponent(order.customerName)}`)
              }
            >
              再来一单
            </button>
          ) : null}
          <button className="btn" type="button" onClick={() => setTool("share")}>
            分享订单
          </button>
          {sales ? (
            <button className="btn btn-danger" type="button" onClick={() => (canDelete ? setDialog("cancel") : notify("已送货或已结束的订单不能删除"))}>
              删除
            </button>
          ) : null}
          <button className="btn" type="button" onClick={() => setTool("mail")}>
            发邮件
          </button>
          {sales ? (
            <button className="btn" type="button" disabled={busy} onClick={copyOrder} title="复制本单全部明细为新草稿">
              复制明细
            </button>
          ) : null}
          <button className="btn" type="button" onClick={exportOrder}>
            导出
          </button>
          {sales && salesCanEditOrder(order.status) ? (
            <button className="btn" type="button" onClick={() => setEditing(true)}>
              编辑
            </button>
          ) : null}
          {sales || can(role, ["warehouse"]) ? (
            <button className="btn" type="button" onClick={goShip}>
              生成送货单
            </button>
          ) : null}
          <button className="btn" type="button" onClick={() => setTool("buy")}>
            生成采购单
          </button>
          <button className="btn btn-primary" type="button" onClick={() => window.print()}>
            打印(F8)
          </button>
        </div>
      </div>

      <section className="print-sheet">
        <p className="print-title">
          <img src="/logo.png" alt="" />
          {COMPANY}
        </p>
        <p>送货清单 · {order.orderNo}</p>
        <p>
          客户：{order.customerName}　联系人：{order.contact || "—"}
        </p>
        <p>地址：{order.address || "—"}</p>
        <table>
          <thead>
            <tr>
              <th>产品</th>
              <th>颜色</th>
              <th>箱数</th>
              <th>每箱</th>
              <th>件数</th>
              <th>已送箱数</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((line) => (
              <tr key={line.id}>
                <td>
                  {productLabel(line.sku, line.productName)}
                </td>
                <td>{line.color}</td>
                <td>{line.boxCount}</td>
                <td>{line.packQty}</td>
                <td>{linePieces(line)}</td>
                <td>{line.deliveredQty}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>金额 {money(orderAmount(order))}。送货不超过订单需求。</p>
      </section>

      {dialog === "rejectShip" && openRequest ? (
        <ReasonDialog
          title="驳回发货申请"
          label="驳回原因"
          confirmText="驳回申请"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const done = await act("outbound.reject", { id: openRequest.id, reason }, "已驳回发货申请");
            if (done.ok) setDialog(null);
          }}
        />
      ) : null}
      {dialog === "cancel" ? (
        <ReasonDialog
          title="删除订单"
          label="删除原因。订单会从列表里删除，占用释放，并通知排单"
          confirmText="确认删除"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const done = await act("order.cancel", { id: order.id, reason }, "订单已删除，已通知排单");
            if (done.ok) router.push("/orders");
          }}
        />
      ) : null}
      {tool === "share" ? (
        <Modal title="分享订单" onClose={() => setTool(null)}>
          <p className="muted">复制下面的内容，发给客户或同事。系统里没有单独的分享账号。</p>
          <textarea readOnly rows={6} value={brief} />
          <div className="modal-actions">
            <button
              className="btn btn-primary"
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(brief);
                  notify("已复制到剪贴板", "ok");
                  setTool(null);
                } catch {
                  notify("复制失败，请手动选择文本");
                }
              }}
            >
              复制
            </button>
          </div>
        </Modal>
      ) : null}
      {tool === "mail" ? (
        <Modal title="发邮件" onClose={() => setTool(null)}>
          <p className="muted">客户档案里没有邮箱。打开邮件后自己填写收件人，正文已经带上这张单。</p>
          <textarea readOnly rows={6} value={brief} />
          <div className="modal-actions">
            <a className="btn btn-primary" href={`mailto:?subject=${encodeURIComponent(`销售单 ${order.orderNo} ${order.customerName}`)}&body=${encodeURIComponent(brief)}`}>
              打开邮件
            </a>
          </div>
        </Modal>
      ) : null}
      {tool === "buy" ? (
        <Modal title="采购清单" wide onClose={() => setTool(null)}>
          <p className="muted">按这张销售单还要生产的数量列出物料缺口，不另存采购单。</p>
          <BuyTable order={order} showParts={seesPartQty(role)} />
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setTool(null)}>
              关闭
            </button>
          </div>
        </Modal>
      ) : null}
      {receiptOpen ? (
        <Modal title={`收款 · ${order.orderNo}`} onClose={() => setReceiptOpen(false)}>
          <p className="hint" style={{ marginTop: 0 }}>
            合同 {money(orderAmount(order))} · 已收 {money(paidAmountOf(order))} · 未收{" "}
            <span className={unpaidAmountOf(order) > 0 ? "mz-bad" : undefined}>{money(unpaidAmountOf(order))}</span>
          </p>
          <label className="field">
            <span>收款日期</span>
            <input type="date" value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} />
          </label>
          <label className="field">
            <span>收款金额</span>
            <input
              className="qty-input"
              inputMode="decimal"
              value={receiptAmount}
              onChange={(event) => setReceiptAmount(event.target.value.replace(/[^\d.]/g, ""))}
              placeholder="元"
            />
          </label>
          <label className="field">
            <span>收款账户</span>
            <select value={receiptAccount} onChange={(event) => setReceiptAccount(event.target.value)}>
              {(PAY_ACCOUNTS ?? ["现金", "微信", "支付宝", "银行转账", "其他"]).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>备注</span>
            <input value={receiptRemark} onChange={(event) => setReceiptRemark(event.target.value)} placeholder="如：微信转账备注" />
          </label>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setReceiptOpen(false)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={async () => {
                const done = await act(
                  "receipt.create",
                  {
                    orderId: order.id,
                    payDate: receiptDate,
                    amount: Number(receiptAmount),
                    account: receiptAccount,
                    remark: receiptRemark,
                  },
                  "收款已登记",
                );
                if (done.ok) setReceiptOpen(false);
              }}
            >
              确认收款
            </button>
          </div>
        </Modal>
      ) : null}
      {returnOpen ? (
        <Modal
          title={`${editingReturn ? "编辑退货" : "登记退货"} · ${order.orderNo}${editingReturn ? ` · ${editingReturn.returnNo}` : ""}`}
          wide
          onClose={() => {
            setReturnOpen(false);
            setEditingReturnId(null);
          }}
        >
          <p className="hint" style={{ marginTop: 0 }}>
            只填需要退回的行。每行选择继续占用本单，或归入自由成品库存。退回箱数不能超过可退数量。
          </p>
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>产品 / 颜色</th>
                  <th className="num">可退</th>
                  <th className="num">本次退回</th>
                  <th>回仓后处理</th>
                </tr>
              </thead>
              <tbody>
                {returnEditableLines.map((line) => {
                  const max = line.deliveredQty + (returnExtraByLine[line.id] || 0);
                  return (
                    <tr key={line.id}>
                      <td>
                        {line.sku} {line.productName} · {line.color}
                      </td>
                      <td className="num">{max}</td>
                      <td className="num">
                        <input
                          className="qty-input"
                          style={{ width: 88, marginLeft: "auto" }}
                          inputMode="numeric"
                          value={returnQty[line.id] ?? ""}
                          onChange={(event) =>
                            setReturnQty((current) => ({
                              ...current,
                              [line.id]: event.target.value.replace(/[^\d]/g, ""),
                            }))
                          }
                          placeholder="0"
                        />
                      </td>
                      <td>
                        <select
                          value={returnDisp[line.id] || "hold"}
                          onChange={(event) =>
                            setReturnDisp((current) => ({
                              ...current,
                              [line.id]: event.target.value as ReturnDisposition,
                            }))
                          }
                        >
                          <option value="hold">{RETURN_DISPOSITION_LABEL.hold}</option>
                          <option value="free">{RETURN_DISPOSITION_LABEL.free}</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <label className="field" style={{ marginTop: 12 }}>
            <span>备注</span>
            <input value={returnNote} onChange={(event) => setReturnNote(event.target.value)} placeholder="如：破损退回 / 客户多订" />
          </label>
          <div className="modal-actions">
            <button
              className="btn"
              type="button"
              onClick={() => {
                setReturnOpen(false);
                setEditingReturnId(null);
              }}
            >
              取消
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={async () => {
                const lines = returnEditableLines
                  .map((line) => ({
                    lineId: line.id,
                    qty: Number(returnQty[line.id] || 0),
                    disposition: returnDisp[line.id] || "hold",
                  }))
                  .filter((line) => line.qty > 0);
                if (lines.length === 0) return notify("请填写退回数量");
                const done = editingReturn
                  ? await act("return.update", { id: editingReturn.id, lines, note: returnNote }, "退货已修改")
                  : await act("outbound.return", { orderId: order.id, lines, note: returnNote }, "退货已登记");
                if (done.ok) {
                  setReturnOpen(false);
                  setEditingReturnId(null);
                }
              }}
            >
              {editingReturn ? "保存修改" : "确认退货"}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function orderText(order: SalesOrder, products: { id: string; variants: { id: string; color: string }[] }[] = []) {
  const lines = order.lines
    .map((line, index) => {
      const product = products.find((item) => item.id === line.productId);
      const color = mixColorLabel(line.mixColors, line.color, product, line.mixVariantIds);
      const volume = lineVolumeM3(line.outerSize, line.boxCount);
      const size = line.outerSize ? ` ${line.outerSize}` : "";
      const vol = volume == null ? "" : ` ${formatVolumeM3(volume)}`;
      return `${index + 1}. ${productLabel(line.sku, line.productName)} ${color} ${line.boxCount}箱 × ${line.packQty}${size}${vol}`;
    })
    .join("\n");
  const link = `${location.origin}/orders/${order.id}`;
  const volume = orderVolumeM3(order.lines);
  return `销售单 ${order.orderNo}\n客户：${order.customerName}\n地址：${order.address || "—"}\n合同金额：${money(orderAmount(order))}${volume == null ? "" : `\n体积：${formatVolumeM3(volume)}`}\n${lines}\n${link}`;
}

function csvCell(value: string | number) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function BuyTable({ order, showParts }: { order: SalesOrder; showParts: boolean }) {
  const { state } = useStore();
  if (!state) return null;
  if (showParts) {
    const rows = collectPartNeeds(state, order);
    if (!rows.length) return <p>这张单的产品还没有关联配件。</p>;
    return (
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>配件</th>
              <th>规格</th>
              <th className="num">需要</th>
              <th className="num">可用</th>
              <th className="num">缺口</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const short = Math.max(0, row.planned - row.avail);
              return (
                <tr key={row.partId}>
                  <td>
                    {row.sku} {row.name}
                  </td>
                  <td>{row.spec || "—"}</td>
                  <td className="num">
                    {row.planned}
                    {row.unit}
                  </td>
                  <td className="num">
                    {row.avail}
                    {row.unit}
                  </td>
                  <td className="num">
                    {short}
                    {row.unit}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
  const scheduled = scheduleApplied(order.status);
  return (
    <div className="table-wrap">
      <p className="muted">当前身份看不到配件库存，先按成品还要生产的箱数列出。</p>
      <table className="sheet">
        <thead>
          <tr>
            <th>产品</th>
            <th>颜色</th>
            <th className="num">箱数</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.id}>
              <td>{productLabel(line.sku, line.productName)}</td>
              <td>{line.color}</td>
              <td className="num">{scheduled ? line.qtyToProduce : line.boxCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BomEditor({
  initial,
  parts,
  busy,
  onClose,
  onSave,
  onDraft,
  onInvalid,
}: {
  initial: ProductPart[];
  parts: Part[];
  busy: boolean;
  onClose: () => void;
  onSave: (items: { partId: string; qty: number }[]) => Promise<void>;
  onDraft: (items: ProductPart[]) => void;
  onInvalid: (message: string) => void;
}) {
  const [rows, setRows] = useState<{ key: string; partId: string; qty: string }[]>(
    initial.length ? initial.map((item) => ({ key: item.partId, partId: item.partId, qty: String(item.qty) })) : [{ key: "new", partId: "", qty: "1" }],
  );

  function publish(next: { key: string; partId: string; qty: string }[]) {
    setRows(next);
    onDraft(
      next
        .filter((row) => row.partId)
        .map((row) => {
          const qty = Number(row.qty);
          return { partId: row.partId, qty: Number.isInteger(qty) && qty > 0 ? qty : 0 };
        }),
    );
  }

  function pickPart(key: string, partId: string) {
    if (!partId) {
      publish(rows.map((item) => (item.key === key ? { ...item, partId: "" } : item)));
      return;
    }
    const picked = parts.find((item) => item.id === partId);
    if (
      picked &&
      rows.some((item) => {
        if (item.key === key || !item.partId) return false;
        const other = parts.find((part) => part.id === item.partId);
        return other?.name === picked.name;
      })
    ) {
      onInvalid("同名配件只需关联一次（颜色开单时自动匹配）");
      return;
    }
    const next = rows.map((item) => (item.key === key ? { ...item, partId } : item));
    if (partId && next.every((item) => item.partId)) next.push({ key: uid(), partId: "", qty: "1" });
    publish(next);
  }

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <div className="card-bd">
        {rows.map((row) => (
          <div className="inline-inputs" key={row.key} style={{ marginBottom: 8, alignItems: "flex-start" }}>
            <PartSearch mode="family" parts={parts} partId={row.partId} onChange={(partId) => pickPart(row.key, partId)} />
            <input
              style={{ marginTop: 0 }}
              value={row.qty}
              onChange={(event) => publish(rows.map((item) => (item.key === row.key ? { ...item, qty: event.target.value } : item)))}
              aria-label="每个成品用量"
            />
            <span className="muted" style={{ marginTop: 6 }}>
              个 / 每个成品
            </span>
            <button
              className="btn btn-sm"
              style={{ marginTop: 3 }}
              type="button"
              onClick={() => {
                const next = rows.filter((item) => item.key !== row.key);
                publish(next.length ? next : [{ key: "new", partId: "", qty: "1" }]);
              }}
            >
              去掉
            </button>
          </div>
        ))}
        <div className="links">
          <button
            className="btn btn-sm btn-primary"
            type="button"
            disabled={busy}
            onClick={() => {
              const items = rows.filter((row) => row.partId).map((row) => ({ partId: row.partId, qty: Number(row.qty) }));
              if (items.length === 0) {
                if (initial.length > 0 && !window.confirm("确定清空该成品的全部配件关联？")) return;
                void onSave([]);
                return;
              }
              if (items.some((item) => !Number.isInteger(item.qty) || item.qty <= 0)) {
                onInvalid("每个成品用量必须是大于 0 的整数");
                return;
              }
              const names = items
                .map((item) => parts.find((part) => part.id === item.partId)?.name || item.partId)
                .filter(Boolean);
              if (new Set(names).size !== names.length) {
                onInvalid("同一成品里同名配件只能关联一次");
                return;
              }
              void onSave(items);
            }}
          >
            保存关联
          </button>
          <button className="btn btn-sm" type="button" onClick={onClose}>
            取消
          </button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          搜索配件名称后点选种类即可，无需选颜色。同名配件只关联一次；点「去掉」后保存即可取消关联。
        </p>
      </div>
    </div>
  );
}
