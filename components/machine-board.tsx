"use client";

import Link from "next/link";
import { useState } from "react";
import { boardOrders, rollupQueueParts, waitingPartJobs, type BoardKey } from "@/lib/machine-board";
import { FLOW_MAINLINE, roleScenarioCards } from "@/lib/flow-scenarios";
import { partReceived } from "@/lib/schedule-doc";
import { WO_STATUS_LABEL, fmtTime, partAvailOf } from "@/lib/format";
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

function QueuePartsSummary() {
  const { state } = useStore();
  if (!state) return null;
  const rows = rollupQueueParts(state);
  return (
    <div className="card">
      <div className="card-hd">
        <span>待生产配件汇总</span>
        <span className="muted">{rows.length ? `${rows.length} 种配件` : "暂无"}</span>
      </div>
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>配件</th>
              <th className="num">排单合计</th>
              <th className="num">还差合计</th>
              <th className="num">可用库存</th>
              <th>关联排单号</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.partId}>
                <td>
                  {row.sku ? `${row.sku} ` : ""}
                  {row.name}
                  <div className="muted">{row.spec || "—"}</div>
                </td>
                <td className="num">
                  {row.qty}
                  {row.unit}
                </td>
                <td className={row.short > 0 ? "num low" : "num"}>
                  {row.short}
                  {row.unit}
                </td>
                <td className="num">
                  {row.avail}
                  {row.unit}
                </td>
                <td>
                  {row.links.length ? (
                    <span className="links">
                      {row.links.map((link) => (
                        <Link key={`${row.partId}-${link.label}`} href={link.href}>
                          {link.label}
                        </Link>
                      ))}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <div className="empty">目前没有待生产配件</div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function MachineHome() {
  const { state } = useStore();
  if (!state) return null;
  const cards = roleScenarioCards(state);
  return (
    <div>
      <PageHeader title={`${state.me.name}，你好`} desc="你只处理配件生产：接单 → 填入库。不会改销售单状态；包装还要回销售单安排。" />
      <div className="flow-mainline" aria-label="整单主线">
        <span className="muted">主线</span>
        <b>{FLOW_MAINLINE}</b>
      </div>
      <div className="todo-cards">
        {cards.map((card) => (
          <Link key={`${card.href}-${card.label}`} className={card.alert ? "todo-card alert" : "todo-card"} href={card.href} title={card.hint}>
            <span>{card.label}</span>
            <b>{card.count}</b>
            <em>{card.hint}</em>
          </Link>
        ))}
      </div>
      <QueuePartsSummary />
    </div>
  );
}

export function MachineQueue() {
  const { state, act, busy } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  if (!state) return null;
  const jobs = waitingPartJobs(state).filter(
    (job) => textHit(job.orderNo, queryOf(values, "orderNo")) && textHit(job.salesName, queryOf(values, "sales")) && textHit(job.customerName, queryOf(values, "customer")),
  );
  return (
    <div>
      <PageHeader title="待生产" desc={`${jobs.length} 张配件生产单等一楼确认。上面先看配件汇总方便排产；确认后生成生产单，并进入待入库。`} />
      <QueuePartsSummary />
      <FilterPanel
        idPrefix="queue"
        fields={[
          { type: "text", key: "orderNo", label: "订单号", placeholder: "请输入订单号" },
          { type: "text", key: "customer", label: "客户", placeholder: "请输入客户" },
          { type: "text", key: "sales", label: "业务员", placeholder: "请输入业务员" },
        ]}
        values={values}
        onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
        onClear={() => setValues({})}
      />
      {jobs.length === 0 ? <div className="card"><div className="empty">{filtering(values) ? "没有符合条件的排单" : "没有待生产的排单"}</div></div> : null}
      {jobs.map((job) => (
        <div className="card" key={job.scheduleId || job.orderId}>
          <div className="card-hd">
            <span>
              <Link href={job.scheduleId ? `/schedule/${job.scheduleId}` : `/orders/${job.orderId}`}>{job.orderNo}</Link>
              <span className="muted"> {[job.customerName, job.salesName].filter(Boolean).join(" · ")}</span>
            </span>
            <button
              className="btn btn-sm btn-primary"
              type="button"
              disabled={busy}
              onClick={() => act("partwo.confirm", job.scheduleId ? { scheduleId: job.scheduleId } : { orderId: job.orderId }, "已确认，生产单进入待入库")}
            >
              确认
            </button>
          </div>
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>配件</th>
                  <th className="num">排单数量</th>
                  <th className="num">还差</th>
                  <th className="num">可用库存</th>
                </tr>
              </thead>
              <tbody>
                {job.parts.length === 0 ? (
                  <tr>
                    <td colSpan={4}>这张排单没有关联配件</td>
                  </tr>
                ) : null}
                {job.parts.map((part) => {
                  const avail = partAvailOf(state, part.partId);
                  return (
                  <tr key={part.partId}>
                    <td>{part.name}</td>
                    <td className="num">
                      {part.qty}
                      {part.unit}
                    </td>
                    <td className={part.short > 0 ? "num low" : "num"}>{part.short > 0 ? `${part.short}${part.unit}` : "齐"}</td>
                    <td className="num">
                      {avail}
                      {part.unit}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

export function MachinePartInbound() {
  const { state, act, busy, notify } = useStore();
  const [qty, setQty] = useState<Record<string, string>>({});
  if (!state) return null;
  const rows = state.workOrders.filter((wo) => wo.status === "done_pending_inbound" || wo.status === "in_progress");
  return (
    <div>
      <PageHeader title="待入库" desc="填写本次入库数量。这张生产单里的配件全部入库后，进入入库完成。" />
      {rows.length === 0 ? <div className="card"><div className="empty">没有待入库的生产单</div></div> : null}
      {rows.map((wo) => {
        const order = state.orders.find((item) => item.id === wo.orderId);
        const schedule = wo.scheduleId ? state.schedules.find((item) => item.id === wo.scheduleId) : undefined;
        const got = schedule ? partReceived(state.inbounds, schedule.id) : {};
        const parts = schedule
          ? schedule.lines
              .map((line) => ({ id: line.id, partId: line.partId, sku: line.sku, name: line.name, unit: line.unit, qty: Math.max(0, line.qty - (got[line.partId] || 0)) }))
              .filter((line) => line.qty > 0)
          : (order?.partMakes || []).filter((item) => item.qty > 0);
        return (
          <div className="card" key={wo.id}>
            <div className="card-hd">
              <span>
                {wo.woNo}
                <span className="muted"> {wo.orderNo} {order?.customerName || ""}</span>
              </span>
              <span className="links">
                <Link href={schedule ? `/schedule/${schedule.id}` : `/production/${wo.id}`}>打开</Link>
                {schedule ? <Link href={`/schedule/${schedule.id}?edit=1`}>编辑</Link> : null}
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(`确定删除生产单 ${wo.woNo}？已入库配件将冲回库存。`)) return;
                    act("wo.delete", { id: wo.id }, "已删除生产单");
                  }}
                >
                  删除
                </button>
              </span>
            </div>
            {parts.length === 0 ? (
              <div className="card-bd">这张单没有待入库的配件。</div>
            ) : (
              <div className="table-wrap">
                <table className="sheet">
                  <thead>
                    <tr>
                      <th>配件</th>
                      <th className="num">还差</th>
                      <th className="num">可用库存</th>
                      <th className="num">本次入库</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {parts.map((part) => {
                      const avail = partAvailOf(state, part.partId);
                      return (
                      <tr key={part.id}>
                        <td>
                          {part.sku} {part.name}
                        </td>
                        <td className="num low">
                          {part.qty}
                          {part.unit}
                        </td>
                        <td className="num">
                          {avail}
                          {part.unit}
                        </td>
                        <td className="num">
                          <input
                            style={{ width: 88 }}
                            inputMode="numeric"
                            aria-label={`${part.name}本次入库`}
                            value={qty[`${wo.id}:${part.partId}`] || ""}
                            onChange={(event) => setQty({ ...qty, [`${wo.id}:${part.partId}`]: event.target.value.replace(/\D/g, "") })}
                          />
                        </td>
                        <td>
                          <button
                            className="btn btn-sm btn-primary"
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              const amount = Number(qty[`${wo.id}:${part.partId}`]);
                              if (!Number.isInteger(amount) || amount <= 0) return notify("入库数量必须是大于 0 的整数");
                              const done = await act(
                                "part.report",
                                schedule ? { partId: part.partId, qty: amount, scheduleId: schedule.id, woId: wo.id } : { partId: part.partId, qty: amount, orderId: wo.orderId, woId: wo.id },
                                amount >= part.qty ? "已入库" : `已入库 ${amount}${part.unit}，还差 ${part.qty - amount}${part.unit}`,
                              );
                              if (done.ok) setQty((current) => ({ ...current, [`${wo.id}:${part.partId}`]: "" }));
                            }}
                          >
                            入库
                          </button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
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

