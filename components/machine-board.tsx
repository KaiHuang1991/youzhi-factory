"use client";

import Link from "next/link";
import { useState } from "react";
import { boardCounts, boardOrders, pendingPartQueues, type BoardKey } from "@/lib/machine-board";
import { WO_STATUS_LABEL, fmtTime } from "@/lib/format";
import { dateHit, filtering, queryOf, textHit } from "@/lib/list-filter";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { PageHeader, Tag } from "./ui";

const BOARDS: { key: BoardKey; href: string; label: string }[] = [
  { key: "queue", href: "/production/queue", label: "待生产" },
  { key: "doing", href: "/production/doing", label: "生产中" },
  { key: "inbound", href: "/production/inbound", label: "待入库" },
  { key: "finished", href: "/production/finished", label: "入库完成" },
];

export function MachineHome() {
  const { state } = useStore();
  if (!state) return null;
  const counts = boardCounts(state);
  return (
    <div>
      <PageHeader title={`${state.me.name}，你好`} desc="这里只看一楼生产：待生产、生产中、待入库、入库完成。" />
      <div className="stats stats-4">
        {BOARDS.map((item) => (
          <Link className="stat" href={item.href} key={item.key}>
            <span>{item.label}</span>
            <b>{counts[item.key]}</b>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function MachineQueue() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  if (!state) return null;
  const { queues, covered } = pendingPartQueues(state);
  const count = boardCounts(state).queue;
  function keep(orderNo: string, woNo: string, salesName: string, woId: string) {
    const wo = state!.workOrders.find((item) => item.id === woId);
    return textHit(orderNo, queryOf(values, "orderNo")) && textHit(woNo, queryOf(values, "woNo")) && textHit(salesName, queryOf(values, "sales")) && dateHit(wo?.createdAt, values.from || "", values.to || "");
  }
  const shownQueues = queues
    .map((part) => {
      const lines = part.lines.filter((line) => keep(line.orderNo, line.woNo, line.salesName, line.woId));
      return { ...part, lines, total: lines.reduce((sum, line) => sum + line.qty, 0) };
    })
    .filter((part) => part.lines.length > 0);
  const shownCovered = covered.filter((row) => keep(row.orderNo, row.woNo, row.salesName, row.woId));
  return (
    <div>
      <PageHeader title="待生产" desc={`${count} 张单还没开始生产。相同配件已按三楼排单汇总。`} />
      <FilterPanel
        idPrefix="queue"
        fields={[
          { type: "text", key: "orderNo", label: "订单号", placeholder: "请输入订单号" },
          { type: "text", key: "woNo", label: "排单号", placeholder: "请输入排单号" },
          { type: "text", key: "sales", label: "业务员", placeholder: "请输入业务员" },
          { type: "dates", from: "from", to: "to", label: "开单日期" },
        ]}
        values={values}
        onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
        onClear={() => setValues({})}
      />
      {shownQueues.length === 0 && shownCovered.length === 0 ? <div className="card"><div className="empty">{filtering(values) ? "没有符合条件的单" : "没有待生产的单"}</div></div> : null}
      {shownQueues.map((part) => (
        <div className="card" key={part.partId}>
          <div className="card-hd">
            <span>{part.name}</span>
            <b>合计 {part.total}{part.unit}</b>
          </div>
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>订单号</th>
                  <th>排单号</th>
                  <th>业务员</th>
                  <th className="num">数量</th>
                </tr>
              </thead>
              <tbody>
                {part.lines.map((line) => (
                  <tr key={`${part.partId}-${line.woId}`}>
                    <td>
                      <Link href={`/orders/${line.orderId}`}>{line.orderNo}</Link>
                    </td>
                    <td>
                      <Link href={`/production/${line.woId}`}>{line.woNo}</Link>
                    </td>
                    <td>{line.salesName}</td>
                    <td className="num">
                      {line.qty}
                      {line.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {shownCovered.length > 0 ? (
        <div className="card">
          <div className="card-hd">配件已够，不用再生产</div>
          <OrderTable rows={shownCovered} />
        </div>
      ) : null}
    </div>
  );
}

export function MachineList({ board }: { board: BoardKey }) {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const meta = BOARDS.find((item) => item.key === board)!;
  const rows = boardOrders(state, board).map((wo) => {
    const order = state.orders.find((item) => item.id === wo.orderId);
    return {
      orderId: wo.orderId,
      orderNo: order?.orderNo || wo.orderNo,
      woId: wo.id,
      woNo: wo.woNo,
      salesName: order?.creatorName || "—",
      status: wo.status,
      time: wo.completedAt || wo.startedAt || wo.createdAt,
    };
  });
  const shown = rows.filter((row) => textHit(row.orderNo, queryOf(values, "orderNo")) && textHit(row.woNo, queryOf(values, "woNo")) && textHit(row.salesName, queryOf(values, "sales")) && dateHit(row.time, values.from || "", values.to || ""));
  const view = pageOf(shown, page);
  return (
    <div>
      <PageHeader title={meta.label} desc={`${rows.length} 张`} />
      <FilterPanel
        idPrefix={`board-${board}`}
        fields={[
          { type: "text", key: "orderNo", label: "订单号", placeholder: "请输入订单号" },
          { type: "text", key: "woNo", label: "排单号", placeholder: "请输入排单号" },
          { type: "text", key: "sales", label: "业务员", placeholder: "请输入业务员" },
          { type: "dates", from: "from", to: "to", label: "日期" },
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
                <th>订单号</th>
                <th>排单号</th>
                <th>业务员</th>
                <th>状态</th>
                <th>时间</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((row) => (
                <tr key={row.woId}>
                  <td>
                    <Link href={`/orders/${row.orderId}`}>{row.orderNo}</Link>
                  </td>
                  <td className="strong">{row.woNo}</td>
                  <td>{row.salesName}</td>
                  <td>
                    <Tag value={row.status} label={WO_STATUS_LABEL[row.status]} />
                  </td>
                  <td>{fmtTime(row.time)}</td>
                  <td>
                    <Link href={`/production/${row.woId}`}>打开</Link>
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">{filtering(values) ? "没有符合条件的单" : `没有${meta.label}的单`}</div>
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

function OrderTable({ rows }: { rows: { orderId: string; orderNo: string; woId: string; woNo: string; salesName: string }[] }) {
  const [page, setPage] = useState(1);
  const view = pageOf(rows, page);
  return (
    <>
    <div className="table-wrap">
      <table className="sheet">
        <thead>
          <tr>
            <th>订单号</th>
            <th>排单号</th>
            <th>业务员</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {view.slice.map((row) => (
            <tr key={row.woId}>
              <td>
                <Link href={`/orders/${row.orderId}`}>{row.orderNo}</Link>
              </td>
              <td>
                <Link href={`/production/${row.woId}`}>{row.woNo}</Link>
              </td>
              <td>{row.salesName}</td>
              <td>
                <Link href={`/production/${row.woId}`}>打开</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
    </>
  );
}
