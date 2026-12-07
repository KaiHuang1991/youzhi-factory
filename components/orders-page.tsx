"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  can,
  deliveredAmount,
  fmtTime,
  money,
  orderAmount,
  orderFullyReady,
  orderHasPendingShip,
  orderReadyLabel,
  paidAmountOf,
  payBucket,
  payLabel,
  shipBucket,
  shipLabel,
} from "@/lib/format";
import { dateHit, filtering, queryOf, salesOrderMatch, textHit, unique } from "@/lib/list-filter";
import { orderReadyToPack } from "@/lib/part-demand";
import { FilterPanel, salesFilterFields, type FilterField } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { PackBoardCard } from "./pack-board";
import { useStore } from "./shell";
import { PageHeader } from "./ui";
import type { PublicState, SalesOrder } from "@/lib/types";

const STAGE_OPTIONS = [
  { value: "open", label: "未完成" },
  { value: "draft", label: "草稿" },
  { value: "pending_schedule", label: "待排单" },
  { value: "ready_pack", label: "可包装" },
  { value: "producing", label: "生产中" },
  { value: "stock_ready", label: "全部备齐" },
  { value: "awaiting_ship", label: "等待仓库发货" },
  { value: "ship", label: "待出库" },
  { value: "done", label: "已交付" },
];

function packReady(order: SalesOrder, state: PublicState) {
  return orderReadyToPack(order, state.products, state.parts, state.workOrders);
}

function stageHit(order: SalesOrder, stage: string, state: PublicState) {
  if (!stage) return true;
  if (stage === "draft") return order.status === "draft";
  if (stage === "ready_pack") return packReady(order, state);
  if (stage === "pending_schedule") return (order.status === "pending_schedule" || order.status === "schedule_rejected" || Boolean(order.reschedule)) && !packReady(order, state);
  if (stage === "producing") return order.status === "in_production" || order.awaitingInbound;
  if (stage === "awaiting_ship") return orderHasPendingShip(order.id, state.outbounds);
  if (stage === "stock_ready") return orderFullyReady(order) && !orderHasPendingShip(order.id, state.outbounds);
  if (stage === "ship") return ["ready_to_deliver", "production_done", "partial_delivered"].includes(order.status) || (order.status === "fully_delivered" && shipBucket(order) === "partial");
  if (stage === "done") return shipBucket(order) === "full" || shipBucket(order) === "over" || (order.status === "closed" && shipBucket(order) !== "partial");
  const settled = shipBucket(order) === "full" || shipBucket(order) === "over" || (order.status === "closed" && shipBucket(order) !== "partial");
  return order.status !== "cancelled" && !settled;
}

function statusCell(order: SalesOrder, state: PublicState) {
  if (orderHasPendingShip(order.id, state.outbounds)) return <span className="mz-mid">等待仓库发货</span>;
  if (packReady(order, state)) return <span className="ready-mark">可包装</span>;
  if (order.status === "pending_schedule" || order.reschedule) return <span className="mz-bad">待排单</span>;
  const ready = orderReadyLabel(order, state.outbounds);
  if (ready === "全部备齐") return <span className="ready-mark">全部备齐</span>;
  if (ready === "待入库") return <span className="mz-bad">待入库</span>;
  if (ready === "部分可出") return <span className="mz-mid">部分可出</span>;
  if (ready === "未备齐") return <span className="mz-bad">未备齐</span>;
  return null;
}

export function OrdersPage() {
  const { state } = useStore();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const role = state.me.activeRole;
  const hints = {
    customers: unique(state.orders.map((order) => order.customerName)),
    products: unique(state.products.map((product) => `${product.sku} ${product.name}`)),
    colors: unique(state.products.flatMap((product) => product.variants.map((variant) => variant.color))),
    sales: unique(state.orders.map((order) => order.creatorName)),
  };
  const rows = state.orders.filter((order) => salesOrderMatch(order, values) && stageHit(order, values.stage || "", state));
  const fields: FilterField[] = salesFilterFields(hints);
  const payIndex = fields.findIndex((field) => field.type === "select" && field.key === "pay");
  fields.splice(payIndex + 1, 0, { type: "select", key: "stage", label: "单据状态", options: STAGE_OPTIONS });
  const view = pageOf(rows, page);

  return (
    <div>
      <PageHeader
        title="销售单"
        desc="上方是待分配/可包装（含单款可先包装）；下方是全部销售单。单号按 YZ + 日期 + 当日流水。"
        extra={can(role, ["sales"]) ? <Link className="btn btn-primary" href="/orders/new">新建销售单</Link> : null}
      />
      <PackBoardCard />
      <FilterPanel
        idPrefix="orders"
        fields={fields}
        values={values}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }));
          setPage(1);
        }}
        onClear={() => {
          setValues({});
          setPage(1);
        }}
      />
      <div className="card">
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>单号</th>
                <th>客户名称</th>
                <th>日期</th>
                <th>状态</th>
                <th className="num">合同金额</th>
                <th className="num">已送货</th>
                <th className="num">未收款</th>
                <th className="num">已收款</th>
                <th>收款状态</th>
                <th>送货状态</th>
                <th>制单人</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((order) => {
                const contract = orderAmount(order);
                const sent = deliveredAmount(order);
                const received = paidAmountOf(order);
                const unpaid = Math.max(0, contract - received);
                const pay = payBucket(order);
                const ship = shipBucket(order);
                const canPack = packReady(order, state);
                const pendingShip = orderHasPendingShip(order.id, state.outbounds);
                const stockReady = orderFullyReady(order) && !pendingShip;
                return (
                  <tr key={order.id} className={canPack || stockReady ? "click row-ready" : "click"} onClick={() => router.push(`/orders/${order.id}`)}>
                    <td className="strong">{order.orderNo}</td>
                    <td>{order.customerName}</td>
                    <td>{order.orderDate}</td>
                    <td>{statusCell(order, state)}</td>
                    <td className="num">{money(contract)}</td>
                    <td className="num">{money(sent)}</td>
                    <td className="num">{money(unpaid)}</td>
                    <td className="num">{money(received)}</td>
                    <td className={pay === "full" ? "mz-ok" : pay === "partial" ? "mz-mid" : "mz-bad"}>{payLabel(order)}</td>
                    <td className={ship === "full" ? "mz-ok" : ship === "partial" ? "mz-mid" : "mz-bad"}>{shipLabel(order)}</td>
                    <td>{order.creatorName}</td>
                  </tr>
                );
              })}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={11}>
                    <div className="empty">没有符合条件的销售单</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>
    </div>
  );
}

export function ShippedPage() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const rows = state.outbounds
    .filter((ticket) => ticket.status === "shipped")
    .filter((ticket) => {
      const order = state.orders.find((item) => item.id === ticket.orderId);
      if (!textHit(ticket.ticketNo, queryOf(values, "ticketNo"))) return false;
      if (!textHit(ticket.orderNo, queryOf(values, "orderNo"))) return false;
      if (!textHit(ticket.customerName, queryOf(values, "customer"))) return false;
      if (!textHit(order?.contact, queryOf(values, "phone"))) return false;
      if (!textHit(order?.address, queryOf(values, "address"))) return false;
      if (!dateHit(ticket.confirmedAt || ticket.requestedAt, values.from || "", values.to || "")) return false;
      const product = queryOf(values, "product");
      if (product && !ticket.lines.some((line) => line.name.toLowerCase().includes(product))) return false;
      const color = queryOf(values, "color");
      if (color && !ticket.lines.some((line) => line.color.toLowerCase().includes(color))) return false;
      return true;
    })
    .sort((a, b) => (b.confirmedAt || b.requestedAt).localeCompare(a.confirmedAt || a.requestedAt));
  const view = pageOf(rows, page);

  return (
    <div>
      <PageHeader title="已出库" desc="仓库确认送货之后的记录。这里只查看，不改库存。" />
      <FilterPanel
        idPrefix="shipped"
        fields={[
          { type: "text", key: "ticketNo", label: "出库单", placeholder: "请输入出库单号" },
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名" },
          { type: "text", key: "phone", label: "电话号码", placeholder: "请输入电话" },
          { type: "dates", from: "from", to: "to", label: "送货日期" },
          { type: "text", key: "product", label: "产品", placeholder: "请输入产品" },
          { type: "text", key: "color", label: "颜色", placeholder: "请输入颜色" },
          { type: "text", key: "address", label: "送货地址", placeholder: "请输入送货地址" },
        ]}
        values={values}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }));
          setPage(1);
        }}
        onClear={() => {
          setValues({});
          setPage(1);
        }}
      />
      <div className="card">
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>出库单</th>
                <th>销售单</th>
                <th>客户</th>
                <th>明细</th>
                <th className="num">箱数</th>
                <th>确认人</th>
                <th>时间</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((ticket) => (
                <tr key={ticket.id}>
                  <td className="strong">{ticket.ticketNo}</td>
                  <td>
                    <Link href={`/orders/${ticket.orderId}`}>{ticket.orderNo}</Link>
                  </td>
                  <td>{ticket.customerName}</td>
                  <td>{ticket.lines.map((line) => `${line.color} ${line.qty}${line.unit}`).join("，") || "—"}</td>
                  <td className="num">{ticket.lines.reduce((sum, line) => sum + line.qty, 0)}</td>
                  <td>{ticket.confirmedByName || "—"}</td>
                  <td>{fmtTime(ticket.confirmedAt || ticket.requestedAt)}</td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">{filtering(values) ? "没有符合条件的出库单" : "还没有已出库的送货单"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>
    </div>
  );
}
