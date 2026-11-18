"use client";

import Link from "next/link";
import { useState } from "react";
import { ORDER_STATUS_LABEL, can, fmtTime, lineExcess, lineShortfall, money, orderAmount, scheduleApplied, sumBoxes } from "@/lib/format";
import { filtering, salesOrderMatch, unique } from "@/lib/list-filter";
import { FilterPanel, salesFilterFields } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { PageHeader, Tag } from "./ui";

export function SchedulePage() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const rows = state.orders.filter((order) => (order.status === "pending_schedule" || order.status === "schedule_rejected" || order.reschedule) && salesOrderMatch(order, values));
  const view = pageOf(rows, page);
  const hints = {
    customers: unique(state.orders.map((order) => order.customerName)),
    products: unique(state.products.map((product) => `${product.sku} ${product.name}`)),
    colors: unique(state.products.flatMap((product) => product.variants.map((variant) => variant.color))),
    sales: unique(state.orders.map((order) => order.creatorName)),
  };
  return (
    <div>
      <PageHeader title="排单" desc="三楼确认排单时占用成品库存。销售改多箱数后提交的再排单也在这里，只排多出来的箱数。" />
      <FilterPanel
        idPrefix="schedule"
        fields={salesFilterFields(hints)}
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
                <th>客户</th>
                <th>日期</th>
                <th className="num">金额</th>
                <th className="num">箱数</th>
                <th>状态</th>
                <th>摘要</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((order) => (
                <tr key={order.id}>
                  <td className="strong">{order.orderNo}</td>
                  <td>{order.customerName}</td>
                  <td>{order.orderDate}</td>
                  <td className="num">{money(orderAmount(order))}</td>
                  <td className="num">{sumBoxes(order, "boxCount")}</td>
                  <td>
                    <Tag value={order.reschedule ? "pending_schedule" : order.status} label={order.reschedule ? "再排单" : ORDER_STATUS_LABEL[order.status]} />
                  </td>
                  <td className="muted">{order.lines.map((line) => `${line.color} ${line.boxCount}箱`).join("，")}</td>
                  <td>
                    {order.status === "pending_schedule" || order.reschedule ? (
                      <Link className="btn btn-sm btn-primary" href={`/orders/${order.id}#schedule`}>
                        {order.reschedule ? "再排单" : "去排单"}
                      </Link>
                    ) : (
                      <Link href={`/orders/${order.id}`}>查看</Link>
                    )}
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty">{filtering(values) ? "没有符合条件的排单" : "没有待排单"}</div>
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

export function ScheduleDetail({ id }: { id: string }) {
  const { state } = useStore();
  if (!state) return null;
  const order = state.orders.find((item) => item.id === id);
  if (!order) return <PageHeader title="没有这张排单" />;
  const scheduled = Boolean(order.scheduleBy) || scheduleApplied(order.status);
  const wos = state.workOrders.filter((item) => item.orderId === order.id);
  const label = order.reschedule ? "待再排单" : order.status === "schedule_rejected" ? "已驳回" : order.status === "pending_schedule" ? "待排单" : scheduled ? "已排单" : "未排单";
  return (
    <div>
      <PageHeader
        title={`排单 ${order.orderNo}`}
        desc={`${order.customerName} · ${label}`}
        extra={
          <>
            <Tag value={order.status} label={ORDER_STATUS_LABEL[order.status]} />
            <Link className="btn" href={`/orders/${order.id}`}>
              销售单
            </Link>
            {(order.status === "pending_schedule" || order.reschedule) && can(state.me.activeRole, ["packaging"]) ? (
              <Link className="btn btn-primary" href={`/orders/${order.id}#schedule`}>
                去确认
              </Link>
            ) : null}
          </>
        }
      />
      {order.status === "schedule_rejected" ? <div className="hint">排单被驳回：{order.rejectedReason}</div> : null}
      {order.reschedule ? <div className="hint">销售把增加的箱数交了过来。确认时只排还没覆盖的数量，已送货的不变。</div> : null}
      {!scheduled && order.status === "pending_schedule" ? <div className="hint">这张销售单还没有确认排单。确认后会占用库存，并生成生产单。</div> : null}
      <div className="card">
        <div className="card-bd meta">
          <div>
            <span>客户名称</span>
            <b>{order.customerName}</b>
          </div>
          <div>
            <span>销售单</span>
            <b>
              <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
            </b>
          </div>
          <div>
            <span>状态</span>
            <b>
              <Tag value={label === "已排单" ? "confirmed" : "pending_schedule"} label={label} />
            </b>
          </div>
          <div>
            <span>排单人</span>
            <b>{order.scheduleBy ? `${order.scheduleBy} ${fmtTime(order.scheduleAt)}` : "—"}</b>
          </div>
          <div className="wide">
            <span>排单备注</span>
            <b>{order.scheduleNote || "—"}</b>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">排单明细</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>产品</th>
                <th>颜色</th>
                <th className="num">需求</th>
                <th className="num">占用</th>
                <th className="num">短差</th>
                <th className="num">实产</th>
                <th className="num">超额</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    {line.sku} {line.productName}
                  </td>
                  <td>{line.color}</td>
                  <td className="num">{line.boxCount}</td>
                  <td className="num">{scheduled ? line.qtyFromStock : "—"}</td>
                  <td className="num">{scheduled ? lineShortfall(line) : "—"}</td>
                  <td className="num">{scheduled ? line.qtyToProduce : "—"}</td>
                  <td className="num">{scheduled ? lineExcess(line) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {wos.length ? (
        <div className="card">
          <div className="card-hd">生成的生产单</div>
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>生产单</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {wos.map((wo) => (
                  <tr key={wo.id}>
                    <td className="strong">
                      <Link href={`/production/${wo.id}`}>{wo.woNo}</Link>
                    </td>
                    <td>
                      <Link href={`/production/${wo.id}`}>查看</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
