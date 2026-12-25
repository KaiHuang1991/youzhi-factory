"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  can,
  deliveredAmount,
  fmtTime,
  orderListTime,
  isOrderUnfinished,
  money,
  orderAmount,
  orderFullyReady,
  orderHasPendingShip,
  ORDER_STATUS_LABEL,
  orderReadyLabel,
  paidAmountOf,
  unpaidAmountOf,
  payBucket,
  payLabel,
  hasGoodsReturn,
  returnedBoxesOf,
  shipBucket,
  shipLabel,
  shipProgressText,
} from "@/lib/format";
import { dateHit, filtering, queryOf, salesOrderMatch, textHit, unique } from "@/lib/list-filter";
import { orderReadyToPack } from "@/lib/part-demand";
import { resolveOrderScenario } from "@/lib/flow-scenarios";
import { orderProgressHint } from "@/lib/order-progress";
import { rowClick } from "@/lib/row-click";
import { FilterPanel, salesFilterFields } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { orderPackStamp } from "@/lib/pack-board";
import { OrderStamp } from "./order-stamp";
import { PackBoardCard } from "./pack-board";
import { ReceiptBoardCard } from "./receipt-board";
import { useStore } from "./shell";
import { Empty, PageHeader } from "./ui";
import type { PublicState, SalesOrder } from "@/lib/types";

function packReady(order: SalesOrder, state: PublicState) {
  return orderReadyToPack(order, state.products, state.parts, state.workOrders, state.stocks);
}

function statusCell(order: SalesOrder, state: PublicState) {
  const hint = orderProgressHint(order, state);
  const scenario = resolveOrderScenario(order, state, state.me.activeRole);
  let main: ReactNode;
  if (orderHasPendingShip(order.id, state.outbounds)) main = <span className="mz-mid">等待仓库发货</span>;
  else if (packReady(order, state)) main = <span className="ready-mark">可包装</span>;
  else if (order.status === "pending_schedule") main = <span className="mz-bad">{ORDER_STATUS_LABEL.pending_schedule}</span>;
  else if (order.status === "schedule_rejected") main = <span className="mz-bad">{ORDER_STATUS_LABEL.schedule_rejected}</span>;
  else if (order.status === "draft") main = <span className="muted">{ORDER_STATUS_LABEL.draft}</span>;
  else {
    const ready = orderReadyLabel(order, state.outbounds);
    if (ready === "全部备齐") main = <span className="ready-mark">全部备齐</span>;
    else if (ready === "待入库") main = <span className="mz-bad">待入库</span>;
    else if (ready === "部分可出") main = <span className="mz-mid">部分可出</span>;
    else if (ready === "未备齐") main = <span className="mz-bad">未备齐</span>;
    else if (order.status === "in_production") main = <span className="mz-mid">{ORDER_STATUS_LABEL.in_production}</span>;
    else if (order.status === "production_done") main = <span className="ready-mark">{ORDER_STATUS_LABEL.production_done}</span>;
    else if (order.status === "partial_delivered") {
      main = (
        <span className="mz-mid">
          {ORDER_STATUS_LABEL.partial_delivered}
          <div style={{ fontWeight: 500, fontSize: 12 }}>{shipProgressText(order)}</div>
        </span>
      );
    } else if (order.status === "ready_to_deliver") main = <span className="ready-mark">{ORDER_STATUS_LABEL.ready_to_deliver}</span>;
    else if (order.status === "fully_delivered") {
      main = (
        <span className="ready-mark">
          {ORDER_STATUS_LABEL.fully_delivered}
          <div style={{ fontWeight: 500, fontSize: 12 }}>{shipProgressText(order)}</div>
        </span>
      );
    } else main = <span>{hint.statusLabel}</span>;
  }
  const nextText = scenario.primary?.label || hint.next;
  if (!nextText || nextText === "—") return main;
  return (
    <span>
      {main}
      <div className="muted" style={{ fontWeight: 500, fontSize: 12, marginTop: 2 }}>
        {scenario.short} · {nextText}
      </div>
    </span>
  );
}

function OrderTable({
  rows,
  state,
  emptyText,
  showStatus,
  filtered,
  onClearFilter,
}: {
  rows: SalesOrder[];
  state: PublicState;
  emptyText: string;
  showStatus: boolean;
  filtered?: boolean;
  onClearFilter?: () => void;
}) {
  const router = useRouter();
  return (
    <div className="table-wrap">
      <table className="sheet">
        <thead>
          <tr>
            <th>单号</th>
            <th>客户名称</th>
            <th>日期</th>
            {showStatus ? <th>订单状态</th> : null}
            <th className="num">合同金额</th>
            <th className="num">已送金额</th>
            <th className="num">未收款</th>
            <th className="num">已收款</th>
            <th>收款状态</th>
            <th>发货进度</th>
            <th>制单人</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((order) => {
            const contract = orderAmount(order);
            const sent = deliveredAmount(order);
            const received = paidAmountOf(order);
            const unpaid = Math.max(0, contract - received);
            const pay = payBucket(order);
            const ship = shipBucket(order);
            const returned = hasGoodsReturn(order);
            const canPack = packReady(order, state);
            const pendingShip = orderHasPendingShip(order.id, state.outbounds);
            const stockReady = orderFullyReady(order) && !pendingShip;
            return (
              <tr key={order.id} className={canPack || stockReady ? "click row-ready" : "click"} {...rowClick(() => router.push(`/orders/${order.id}`))}>
                <td className="strong">
                  <span className="order-stamp-row">
                    {(() => {
                      const stamp = order.listStamp || orderPackStamp(order, state);
                      return stamp ? <OrderStamp stamp={stamp} /> : null;
                    })()}
                    <span>{order.orderNo}</span>
                  </span>
                  {returned ? (
                    <div className="mz-bad" style={{ fontWeight: 500, fontSize: 12 }}>
                      有退货 {returnedBoxesOf(order)} 箱
                    </div>
                  ) : null}
                </td>
                <td>{order.customerName}</td>
                <td>{orderListTime(order)}</td>
                {showStatus ? <td>{statusCell(order, state)}</td> : null}
                <td className="num">{money(contract)}</td>
                <td className="num">{money(sent)}</td>
                <td className="num">{money(unpaid)}</td>
                <td className="num">{money(received)}</td>
                <td className={pay === "full" ? "mz-ok" : pay === "partial" ? "mz-mid" : "mz-bad"}>{payLabel(order)}</td>
                <td className={ship === "full" ? "mz-ok" : ship === "partial" ? "mz-mid" : "mz-bad"}>
                  {shipLabel(order)}
                  {returned ? <div className="mz-bad">有退货</div> : null}
                </td>
                <td>{order.creatorName}</td>
              </tr>
            );
          })}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={showStatus ? 11 : 10}>
                <Empty
                  action={
                    filtered && onClearFilter ? (
                      <button type="button" className="btn btn-sm" onClick={onClearFilter}>
                        清空筛选
                      </button>
                    ) : undefined
                  }
                >
                  {emptyText}
                </Empty>
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function OrdersPage() {
  const { state, openTab } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [openPage, setOpenPage] = useState(1);
  const [donePage, setDonePage] = useState(1);
  if (!state) return null;
  const role = state.me.activeRole;
  const hints = {
    customers: unique(state.orders.map((order) => order.customerName)),
    products: unique(state.products.map((product) => `${product.sku} ${product.name}`)),
    colors: unique(state.products.flatMap((product) => product.variants.map((variant) => variant.color))),
    sales: unique(state.orders.map((order) => order.creatorName)),
  };
  const matched = state.orders.filter((order) => salesOrderMatch(order, values) && order.status !== "cancelled");
  // 包装/管理员上方已有「待处理订单」看板，下方只列真正待入库，避免重复
  const packBoardView = role === "packaging" || role === "admin";
  const salesBoardView = role === "sales";
  const openRows = matched.filter((order) => {
    if (!isOrderUnfinished(order)) return false;
    if (packBoardView) return Boolean(order.awaitingInbound);
    return true;
  });
  const doneRows = matched.filter((order) => !isOrderUnfinished(order));
  const openView = pageOf(openRows, openPage);
  const doneView = pageOf(doneRows, donePage);
  const fields = salesFilterFields(hints);
  const isFiltering = filtering(values);
  const openTitle = packBoardView ? "待入库订单" : "未完成订单";
  const clearFilter = () => {
    setValues({});
    setOpenPage(1);
    setDonePage(1);
  };

  return (
    <div>
      <PageHeader
        title="销售单"
        desc={
          packBoardView
            ? "发货进度各部门一致。上方待处理，中间待入库，下方已完成。"
            : salesBoardView
              ? "按发货/收款标签查看全部订单；单号左侧印章为订单状态，可在详情登记收款。"
              : "发货进度各部门一致：列表「发货进度」显示已送箱数（如已送 12/24 箱）。上方未完成、下方已完成；侧栏角标为未完成数量。"
        }
        extra={
          can(role, ["sales"]) ? (
            <button className="btn btn-primary" type="button" onClick={() => openTab("/orders/new")}>
              再来一单
            </button>
          ) : null
        }
      />
      {packBoardView ? <PackBoardCard /> : null}
      <FilterPanel
        idPrefix="orders"
        fields={fields}
        values={values}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }));
          setOpenPage(1);
          setDonePage(1);
        }}
        onClear={clearFilter}
      />
      {salesBoardView ? (
        <ReceiptBoardCard filterValues={values} onClearFilter={clearFilter} />
      ) : (
        <>
          <div className="card">
            <div className="card-hd">
              {openTitle} · {openView.total}
            </div>
            <OrderTable
              rows={openView.slice}
              state={state}
              showStatus
              filtered={isFiltering}
              onClearFilter={clearFilter}
              emptyText={
                isFiltering
                  ? `没有符合条件的${openTitle}（筛没了）`
                  : packBoardView
                    ? "当前没有待入库订单"
                    : "当前没有未完成订单"
              }
            />
            <ListFoot total={openView.total} page={openView.current} pages={openView.pages} onPage={setOpenPage} />
          </div>
          <div className="card">
            <div className="card-hd">已完成订单 · {doneView.total}</div>
            <OrderTable
              rows={doneView.slice}
              state={state}
              showStatus={false}
              filtered={isFiltering}
              onClearFilter={clearFilter}
              emptyText={isFiltering ? "没有符合条件的已完成订单（筛没了）" : "还没有已完成订单"}
            />
            <ListFoot total={doneView.total} page={doneView.current} pages={doneView.pages} onPage={setDonePage} />
          </div>
        </>
      )}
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
