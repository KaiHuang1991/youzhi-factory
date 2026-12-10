"use client";

import Link from "next/link";
import { useState } from "react";
import { can, money, unpaidAmountOf } from "@/lib/format";
import { filtering, queryOf, textHit } from "@/lib/list-filter";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

export function ReceiptsPage() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  if (!can(state.me.activeRole, ["sales"])) {
    return <PageHeader title="收款" desc="收款登记仅业务部可操作。" />;
  }

  const rows = [...(state.receipts || [])]
    .filter((row) => {
      if (!textHit(row.receiptNo, queryOf(values, "receiptNo"))) return false;
      if (!textHit(row.orderNo, queryOf(values, "orderNo"))) return false;
      if (!textHit(row.customerName, queryOf(values, "customer"))) return false;
      if (!textHit(row.account, queryOf(values, "account"))) return false;
      if (!textHit(row.remark, queryOf(values, "remark"))) return false;
      return true;
    })
    .sort((a, b) => b.payDate.localeCompare(a.payDate) || b.createdAt.localeCompare(a.createdAt));
  const view = pageOf(rows, page);
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  const unpaidOrders = state.orders
    .filter((order) => order.status !== "cancelled" && unpaidAmountOf(order) > 0.001)
    .sort((a, b) => unpaidAmountOf(b) - unpaidAmountOf(a))
    .slice(0, 8);

  return (
    <div>
      <PageHeader
        title="收款"
        desc={`共 ${rows.length} 笔收款，合计 ${money(total)}。可在销售单详情点「收款」登记；一单可分多笔。`}
      />
      {unpaidOrders.length ? (
        <div className="card">
          <div className="card-hd">待收款订单</div>
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>销售单</th>
                  <th>客户</th>
                  <th className="num">未收款</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {unpaidOrders.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                    </td>
                    <td>{order.customerName}</td>
                    <td className="num mz-bad">{money(unpaidAmountOf(order))}</td>
                    <td>
                      <Link className="btn btn-sm btn-primary" href={`/orders/${order.id}`}>
                        去收款
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <FilterPanel
        idPrefix="rcpt"
        fields={[
          { type: "text", key: "receiptNo", label: "收款单号", placeholder: "SK…" },
          { type: "text", key: "orderNo", label: "销售单号", placeholder: "YZ…" },
          { type: "text", key: "customer", label: "客户", placeholder: "客户名" },
          { type: "text", key: "account", label: "账户", placeholder: "现金/微信…" },
          { type: "text", key: "remark", label: "备注", placeholder: "备注" },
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
                <th>收款单号</th>
                <th>收款日期</th>
                <th>销售单</th>
                <th>客户</th>
                <th className="num">金额</th>
                <th>账户</th>
                <th>备注</th>
                <th>登记人</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((row) => (
                <tr key={row.id}>
                  <td className="strong">{row.receiptNo}</td>
                  <td>{row.payDate}</td>
                  <td>
                    <Link href={`/orders/${row.orderId}`}>{row.orderNo}</Link>
                  </td>
                  <td>{row.customerName}</td>
                  <td className="num">{money(row.amount)}</td>
                  <td>{row.account}</td>
                  <td>{row.remark || "—"}</td>
                  <td>{row.creatorName}</td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty">{filtering(values) ? "没有符合条件的收款" : "还没有收款记录，打开销售单点「收款」"}</div>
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
