"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  deliveredAmount,
  money,
  orderAmount,
  orderListTime,
  paidAmountOf,
  payBucket,
  payLabel,
  shipBucket,
  shipLabel,
  unpaidAmountOf,
} from "@/lib/format";
import { filtering, salesOrderMatch } from "@/lib/list-filter";
import { salesOrderStamp } from "@/lib/order-list-stamp";
import { rowClick } from "@/lib/row-click";
import type { SalesOrder } from "@/lib/types";
import { ListFoot, pageOf } from "./list-page";
import { OrderStamp } from "./order-stamp";
import { useStore } from "./shell";
import { Empty } from "./ui";

type ReceiptTab = "all" | "unshipped_unpaid" | "unshipped_paid" | "shipped_unpaid" | "shipped_paid";

const TABS: { key: ReceiptTab; label: string; tone: string }[] = [
  { key: "all", label: "全部订单", tone: "tone-all" },
  { key: "unshipped_unpaid", label: "未发货未收款", tone: "tone-warn" },
  { key: "unshipped_paid", label: "未发货已收款", tone: "tone-info" },
  { key: "shipped_unpaid", label: "已发货未收款", tone: "tone-danger" },
  { key: "shipped_paid", label: "已发货已收款", tone: "tone-ok" },
];

function isShipped(order: SalesOrder) {
  return shipBucket(order) !== "none";
}

function isPaid(order: SalesOrder) {
  return payBucket(order) === "full";
}

function matchTab(order: SalesOrder, tab: ReceiptTab) {
  if (order.status === "cancelled") return false;
  if (tab === "all") return true;
  const shipped = isShipped(order);
  const paid = isPaid(order);
  if (tab === "unshipped_unpaid") return !shipped && !paid;
  if (tab === "unshipped_paid") return !shipped && paid;
  if (tab === "shipped_unpaid") return shipped && !paid;
  return shipped && paid;
}

/** 销售端销售单：发货/收款标签看板（合并原未完成/已完成列表） */
export function ReceiptBoardCard({
  filterValues = {},
  onClearFilter,
}: {
  filterValues?: Record<string, string>;
  onClearFilter?: () => void;
}) {
  const { state } = useStore();
  const router = useRouter();
  const [tab, setTab] = useState<ReceiptTab>("shipped_unpaid");
  const [page, setPage] = useState(1);
  useEffect(() => {
    setPage(1);
  }, [filterValues]);
  if (!state) return null;

  const matched = state.orders.filter((order) => salesOrderMatch(order, filterValues) && order.status !== "cancelled");
  const isFiltering = filtering(filterValues);
  const counts = Object.fromEntries(
    TABS.map((item) => [item.key, matched.filter((order) => matchTab(order, item.key)).length]),
  ) as Record<ReceiptTab, number>;

  const rows = matched
    .filter((order) => matchTab(order, tab))
    .sort((a, b) => {
      if (tab === "unshipped_paid" || tab === "shipped_paid") {
        return paidAmountOf(b) - paidAmountOf(a) || b.createdAt.localeCompare(a.createdAt);
      }
      if (tab === "all") return b.createdAt.localeCompare(a.createdAt);
      return unpaidAmountOf(b) - unpaidAmountOf(a) || b.createdAt.localeCompare(a.createdAt);
    });
  const view = pageOf(rows, page);
  const unpaidTotal = rows.reduce((sum, order) => sum + unpaidAmountOf(order), 0);
  const paidTotal = rows.reduce((sum, order) => sum + paidAmountOf(order), 0);
  const tabLabel = TABS.find((item) => item.key === tab)?.label || "订单";

  let summaryExtra = "";
  if (rows.length) {
    if (tab === "unshipped_paid" || tab === "shipped_paid") summaryExtra = ` · 合计已收 ${money(paidTotal)}`;
    else if (tab === "all") {
      const stillUnpaid = rows.filter((order) => unpaidAmountOf(order) > 0.001).length;
      summaryExtra = stillUnpaid ? ` · ${stillUnpaid} 张未收清 · 合计未收 ${money(unpaidTotal)}` : ` · 合计已收 ${money(paidTotal)}`;
    } else summaryExtra = ` · 合计未收 ${money(unpaidTotal)}`;
  }

  return (
    <div className="card">
      <div className="card-hd board-tab-hd">
        <div className="board-tabs" role="tablist" aria-label="销售单">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className={`${item.tone}${tab === item.key ? " on" : ""}`}
              onClick={() => {
                setTab(item.key);
                setPage(1);
              }}
            >
              {item.label}
              <em>{counts[item.key]}</em>
            </button>
          ))}
        </div>
      </div>
      <div className="board-tab-summary">
        {tabLabel}
        {rows.length ? ` · ${rows.length} 张` : ""}
        {summaryExtra}
      </div>
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>单号</th>
              <th>客户</th>
              <th>日期</th>
              <th className="num">合同金额</th>
              <th className="num">已送金额</th>
              <th className="num">已收款</th>
              <th className="num">未收款</th>
              <th>收款状态</th>
              <th>发货进度</th>
              <th>制单人</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {view.slice.map((order) => {
              const contract = orderAmount(order);
              const sent = deliveredAmount(order);
              const received = paidAmountOf(order);
              const unpaid = unpaidAmountOf(order);
              const pay = payBucket(order);
              const ship = shipBucket(order);
              const stamp = order.listStamp || salesOrderStamp(order, state);
              const canCollect = unpaid > 0.001;
              return (
                <tr key={order.id} className="click" {...rowClick(() => router.push(`/orders/${order.id}`))}>
                  <td className="strong">
                    <span className="order-stamp-row">
                      <OrderStamp stamp={stamp} />
                      <span>{order.orderNo}</span>
                    </span>
                  </td>
                  <td>{order.customerName}</td>
                  <td>{orderListTime(order)}</td>
                  <td className="num">{money(contract)}</td>
                  <td className="num">{money(sent)}</td>
                  <td className="num">{money(received)}</td>
                  <td className={`num ${unpaid > 0.001 ? "mz-bad" : ""}`}>{money(unpaid)}</td>
                  <td className={pay === "full" ? "mz-ok" : pay === "partial" ? "mz-mid" : "mz-bad"}>{payLabel(order)}</td>
                  <td className={ship === "full" || ship === "over" ? "mz-ok" : ship === "partial" ? "mz-mid" : "mz-bad"}>
                    {shipLabel(order)}
                  </td>
                  <td>{order.creatorName}</td>
                  <td>
                    <Link
                      className={`btn btn-sm ${canCollect ? "btn-primary" : ""}`}
                      href={`/orders/${order.id}`}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {canCollect ? "去收款" : "查看"}
                    </Link>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11}>
                  <Empty
                    action={
                      isFiltering && onClearFilter ? (
                        <button type="button" className="btn btn-sm" onClick={onClearFilter}>
                          清空筛选
                        </button>
                      ) : undefined
                    }
                  >
                    {isFiltering ? `没有符合条件的${tabLabel}（筛没了）` : `当前没有${tabLabel}`}
                  </Empty>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
    </div>
  );
}
