"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { can, fmtTime } from "@/lib/format";
import { orderPartNeeds, partShortages, rollupWaitingParts, waitingPackOrders } from "@/lib/part-demand";
import { partReceived, scheduleStage, scheduleStageClass, SCHEDULE_STAGE_LABEL, type ScheduleStage } from "@/lib/schedule-doc";
import type { InboundTicket, PartSchedule, WorkOrder } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

const STAGE_OPTIONS: { value: ScheduleStage; label: string }[] = [
  { value: "pending", label: "待排单" },
  { value: "released", label: "已排单" },
  { value: "await_inbound", label: "待配件入库" },
  { value: "partial", label: "部分完成" },
  { value: "done", label: "已完成" },
];

function lineText(name: string, qty: number, unit: string, got: number) {
  return got >= qty ? `${name} ${qty}${unit} 已入库` : `${name} ${qty}${unit}`;
}

function issuedQty(order: { partIssues?: { partId: string; qty: number }[] }, partId: string) {
  return (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
}

function partAvailOf(state: { parts: { id: string; warehouseId: string }[]; stocks: { itemType: string; itemId: string; warehouseId: string; onHand: number; reserved: number }[] }, partId: string) {
  const part = state.parts.find((item) => item.id === partId);
  if (!part) return 0;
  const row = state.stocks.find((item) => item.itemType === "part" && item.itemId === partId && item.warehouseId === part.warehouseId);
  return row ? row.onHand - row.reserved : 0;
}

function orderCovered(state: Parameters<typeof partAvailOf>[0], needs: { partId: string; qty: number }[], issued: (partId: string) => number) {
  const gaps = needs.map((line) => ({ partId: line.partId, left: Math.max(0, line.qty - issued(line.partId)) })).filter((line) => line.left > 0);
  if (!gaps.length) return false;
  return gaps.every((line) => partAvailOf(state, line.partId) >= line.left);
}

function stillWithFloor(schedules: PartSchedule[], inbounds: InboundTicket[], workOrders: WorkOrder[], partId: string) {
  let sum = 0;
  for (const ticket of schedules) {
    if (ticket.status !== "released") continue;
    if (scheduleStage(ticket, inbounds, workOrders) === "done") continue;
    const line = ticket.lines.find((item) => item.partId === partId);
    if (!line) continue;
    const got = partReceived(inbounds, ticket.id)[partId] || 0;
    sum += Math.max(0, line.qty - got);
  }
  return sum;
}

export function SchedulePage() {
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [orderPage, setOrderPage] = useState(1);
  const [makeQty, setMakeQty] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  if (!state) return null;
  const role = state.me.activeRole;
  const stage = (values.stage || "") as ScheduleStage | "";
  const shortages = partShortages(state);
  const suggested = shortages
    .map((row) => ({
      ...row,
      suggest: Math.max(0, row.short - partAvailOf(state, row.partId) - stillWithFloor(state.schedules, state.inbounds, state.workOrders, row.partId)),
    }))
    .filter((row) => row.suggest > 0 || row.short > 0);
  const orders = waitingPackOrders(state.orders).filter((order) => {
    const needs = orderPartNeeds(order, state.products, state.parts, state.workOrders);
    return needs.some((line) => issuedQty(order, line.partId) < line.qty);
  });
  const orderView = pageOf(orders, orderPage);
  const saved = state.schedules
    .map((ticket) => {
      const current = scheduleStage(ticket, state.inbounds, state.workOrders);
      const got = partReceived(state.inbounds, ticket.id);
      return { ticket, current, got };
    })
    .filter((row) => !stage || row.current === stage);
  const view = pageOf(saved, page);

  function startEdit() {
    const next: Record<string, string> = {};
    for (const row of suggested) next[row.partId] = String(row.suggest > 0 ? row.suggest : row.short);
    setMakeQty(next);
    setEditing(true);
  }

  async function submitFloor1() {
    const lines = Object.entries(makeQty)
      .map(([partId, qty]) => ({ partId, qty: Number(qty) }))
      .filter((line) => Number.isInteger(line.qty) && line.qty > 0);
    if (!lines.length) return notify("请填写要安排的配件数量");
    const done = await act("schedule.save", { lines, release: true, note: "按订单缺少安排一楼" }, "已交给一楼生产");
    if (done.ok) setEditing(false);
  }

  return (
    <div>
      <PageHeader
        title="排单"
        desc="订单路径：看缺少 → 安排一楼（可改数量）→ 入库后分配 → 销售单上安排包装。备货路径：不绑订单的配件排单。"
        extra={can(role, ["packaging"]) ? <Link className="btn" href="/schedule/new">备货排单</Link> : null}
      />
      <div className="card">
        <div className="card-hd">
          <span>① 所有订单所需配件统计</span>
          {can(role, ["packaging"]) ? (
            editing ? (
              <span className="links">
                <button className="btn btn-sm" type="button" disabled={busy} onClick={() => setEditing(false)}>
                  取消
                </button>
                <button className="btn btn-sm btn-primary" type="button" disabled={busy} onClick={submitFloor1}>
                  确认交给一楼
                </button>
              </span>
            ) : (
              <button
                className="btn btn-sm btn-primary"
                type="button"
                disabled={busy || suggested.length === 0}
                title={suggested.length ? "可改数量后再交给一楼" : "目前没有缺少的配件"}
                onClick={startEdit}
              >
                安排一楼生产
              </button>
            )
          ) : null}
        </div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>配件</th>
                <th className="num">订单还缺</th>
                {editing ? <th className="num">交给一楼</th> : null}
              </tr>
            </thead>
            <tbody>
              {(editing ? suggested : shortages).map((row) => (
                <tr key={row.partId}>
                  <td>
                    {row.sku} {row.name}
                    <div className="muted">{row.spec || "—"}</div>
                  </td>
                  <td className="num low">
                    {row.short}
                    {row.unit}
                  </td>
                  {editing ? (
                    <td className="num">
                      <input
                        className="qty-input"
                        style={{ width: 88, marginLeft: "auto" }}
                        inputMode="numeric"
                        value={makeQty[row.partId] ?? ""}
                        onChange={(event) => setMakeQty((current) => ({ ...current, [row.partId]: event.target.value.replace(/[^\d]/g, "") }))}
                      />
                    </td>
                  ) : null}
                </tr>
              ))}
              {(editing ? suggested : shortages).length === 0 ? (
                <tr>
                  <td colSpan={editing ? 3 : 2}>
                    <div className="empty">目前没有缺少的配件</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">② 待分配订单</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>单号</th>
                <th>客户</th>
                <th>日期</th>
                <th>所需配件</th>
                <th>已分配</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {orderView.slice.map((order) => {
                const needs = orderPartNeeds(order, state.products, state.parts, state.workOrders);
                const covered = orderCovered(state, needs, (partId) => issuedQty(order, partId));
                return (
                  <tr key={order.id}>
                    <td className="strong">
                      <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                    </td>
                    <td>{order.customerName}</td>
                    <td>{order.orderDate}</td>
                    <td>{needs.length ? needs.map((line) => `${line.name} ${line.qty}${line.unit}`).join("，") : "没有配件"}</td>
                    <td>
                      {needs.length
                        ? needs.map((line) => `${line.name} ${issuedQty(order, line.partId)}/${line.qty}${line.unit}`).join("，")
                        : "—"}
                    </td>
                    <td>
                      {can(role, ["packaging"]) ? (
                        <button
                          className="btn btn-sm btn-primary"
                          type="button"
                          disabled={busy || !covered}
                          title={covered ? "按这张订单所需的配件一次分配" : "库存不够这张订单所需的配件"}
                          onClick={() => act("schedule.allocate", { orderId: order.id }, "已按订单所需分配配件")}
                        >
                          分配
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {orderView.total === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">没有待分配的订单</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={orderView.total} page={orderView.current} pages={orderView.pages} onPage={setOrderPage} />
      </div>
      <FilterPanel
        idPrefix="schedule"
        fields={[{ type: "select", key: "stage", label: "单据状态", options: STAGE_OPTIONS }]}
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
        <div className="card-hd">③ 一楼配件进度</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>单号</th>
                <th>日期</th>
                <th>配件</th>
                <th>状态</th>
                <th>制单人</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((row) => (
                <tr key={row.ticket.id} className="click" onClick={() => router.push(`/schedule/${row.ticket.id}`)}>
                  <td className="strong">{row.ticket.scheduleNo}</td>
                  <td>{row.ticket.scheduleDate}</td>
                  <td>{row.ticket.lines.map((line) => lineText(line.name, line.qty, line.unit, row.got[line.partId] || 0)).join("，") || "—"}</td>
                  <td className={scheduleStageClass(row.current)}>{SCHEDULE_STAGE_LABEL[row.current]}</td>
                  <td>{row.ticket.creatorName}</td>
                  <td>
                    <Link href={`/schedule/${row.ticket.id}`}>查看</Link>
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">{stage ? "没有符合条件的排单" : "还没有交给一楼的配件排单"}</div>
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

export function ScheduleForm() {
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [lines, setLines] = useState<{ partId: string; qty: string }[]>(() => {
    if (!state) return [{ partId: "", qty: "" }];
    const starter = rollupWaitingParts(state).rows.filter((row) => row.short > 0).map((row) => ({ partId: row.partId, qty: String(row.short) }));
    return starter.length ? starter : [{ partId: "", qty: "" }];
  });
  const [note, setNote] = useState("");
  if (!state) return null;
  const rolled = rollupWaitingParts(state);
  if (!can(state.me.activeRole, ["packaging"])) return <PageHeader title="排单" desc="只有产品包装可以新建排单。" />;

  function setLine(index: number, patch: Partial<{ partId: string; qty: string }>) {
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  async function save(release: boolean) {
    const payload = lines.filter((line) => line.partId).map((line) => ({ partId: line.partId, qty: Number(line.qty) }));
    if (!payload.length) return notify("请选择配件并填写数量");
    if (payload.some((line) => !Number.isInteger(line.qty) || line.qty <= 0)) return notify("排单数量必须是大于 0 的整数");
    const done = await act("schedule.save", { lines: payload, note, release }, release ? "已排单，已交给一楼" : "已保存为待排单");
    if (done.ok && done.result?.id) router.push(`/schedule/${done.result.id}`);
  }

  return (
    <div>
      <PageHeader title="备货排单" desc="不绑销售单。三楼自选配件和数量交给一楼，入库后进入配件公共库存，供以后订单分配。" />
      {rolled.rows.length ? (
        <div className="card">
          <div className="card-hd">订单配件统计</div>
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>配件</th>
                  <th className="num">需求合计</th>
                  <th className="num">可用库存</th>
                  <th className="num">还差</th>
                </tr>
              </thead>
              <tbody>
                {rolled.rows.map((row) => (
                  <tr key={row.partId}>
                    <td>
                      {row.sku} {row.name}
                    </td>
                    <td className="num">
                      {row.need}
                      {row.unit}
                    </td>
                    <td className="num">
                      {row.avail}
                      {row.unit}
                    </td>
                    <td className={row.short > 0 ? "num low" : "num"}>{row.short > 0 ? `${row.short}${row.unit}` : "齐"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <div className="card">
        <div className="card-hd">排单配件</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>配件</th>
                <th className="num">排单数量</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={index}>
                  <td>
                    <select aria-label={`配件${index + 1}`} value={line.partId} onChange={(event) => setLine(index, { partId: event.target.value })}>
                      <option value="">请选择配件</option>
                      {state.parts.map((part) => (
                        <option key={part.id} value={part.id}>
                          {part.sku} {part.name} {part.spec}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="num">
                    <input
                      style={{ width: 96 }}
                      inputMode="numeric"
                      aria-label={`数量${index + 1}`}
                      value={line.qty}
                      onChange={(event) => setLine(index, { qty: event.target.value.replace(/\D/g, "") })}
                    />
                  </td>
                  <td>
                    <button className="btn btn-sm" type="button" onClick={() => setLines((current) => current.filter((_, i) => i !== index))}>
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-bd">
          <button className="btn btn-sm" type="button" onClick={() => setLines((current) => [...current, { partId: "", qty: "" }])}>
            添加配件
          </button>
          <label className="muted" style={{ display: "block", marginTop: 12 }}>
            备注
            <input value={note} onChange={(event) => setNote(event.target.value)} style={{ display: "block", width: "100%", marginTop: 4 }} />
          </label>
          <div className="row-actions" style={{ marginTop: 12 }}>
            <button className="btn" type="button" disabled={busy} onClick={() => save(false)}>
              保存待排单
            </button>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => save(true)}>
              确认排单
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function OrderScheduleDetail({ id }: { id: string }) {
  const { state } = useStore();
  if (!state) return null;
  const order = state.orders.find((item) => item.id === id);
  if (!order) return <PageHeader title="没有这张排单" />;
  const needs = orderPartNeeds(order, state.products, state.parts, state.workOrders);
  return (
    <div>
      <PageHeader title={order.orderNo} desc={`${order.customerName} · 配件在排单页分配，这张销售单不再单独排单。`} extra={<Link className="btn" href="/schedule">返回排单</Link>} />
      <div className="card">
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>配件</th>
                <th className="num">需求</th>
                <th className="num">已分配</th>
              </tr>
            </thead>
            <tbody>
              {needs.map((line) => (
                <tr key={line.partId}>
                  <td>
                    {line.sku} {line.name}
                  </td>
                  <td className="num">
                    {line.qty}
                    {line.unit}
                  </td>
                  <td className="num">
                    {issuedQty(order, line.partId)}
                    {line.unit}
                  </td>
                </tr>
              ))}
              {needs.length === 0 ? (
                <tr>
                  <td colSpan={3}>这张单没有配件</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ScheduleDetail({ id }: { id: string }) {
  const { state, act, busy } = useStore();
  if (!state) return null;
  const ticket = state.schedules.find((item) => item.id === id);
  if (!ticket) return <OrderScheduleDetail id={id} />;
  const stage = scheduleStage(ticket, state.inbounds, state.workOrders);
  const got = partReceived(state.inbounds, ticket.id);
  const wo = state.workOrders.find((item) => item.scheduleId === ticket.id && item.status !== "cancelled");
  return (
    <div>
      <PageHeader
        title={ticket.scheduleNo}
        desc={ticket.note || "配件排单"}
        extra={
          <>
            <span className={scheduleStageClass(stage)}>{SCHEDULE_STAGE_LABEL[stage]}</span>
            {stage === "pending" && can(state.me.activeRole, ["packaging"]) ? (
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => act("schedule.release", { id: ticket.id }, "已排单，已交给一楼")}>
                确认排单
              </button>
            ) : null}
          </>
        }
      />
      <div className="card">
        <div className="card-bd meta">
          <div>
            <span>单号</span>
            <b>{ticket.scheduleNo}</b>
          </div>
          <div>
            <span>日期</span>
            <b>{ticket.scheduleDate}</b>
          </div>
          <div>
            <span>制单人</span>
            <b>{ticket.creatorName}</b>
          </div>
          <div>
            <span>状态</span>
            <b className={scheduleStageClass(stage)}>{SCHEDULE_STAGE_LABEL[stage]}</b>
          </div>
          <div>
            <span>确认</span>
            <b>{ticket.releasedBy ? `${ticket.releasedBy} ${fmtTime(ticket.releasedAt)}` : "—"}</b>
          </div>
          {wo ? (
            <div>
              <span>生产单</span>
              <b>
                <Link href={`/production/${wo.id}`}>{wo.woNo}</Link>
              </b>
            </div>
          ) : null}
        </div>
      </div>
      <div className="card">
        <div className="card-hd">排单配件</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>配件</th>
                <th>规格</th>
                <th className="num">排单数量</th>
                <th className="num">已入库</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {ticket.lines.map((line) => {
                const received = got[line.partId] || 0;
                const finished = received >= line.qty;
                return (
                  <tr key={line.id}>
                    <td>
                      {line.sku} {line.name}
                    </td>
                    <td>{line.spec || "—"}</td>
                    <td className="num">
                      {line.qty}
                      {line.unit}
                    </td>
                    <td className="num">
                      {received}
                      {line.unit}
                    </td>
                    <td className={finished ? "mz-ok" : "mz-bad"}>{finished ? "已入库" : `还差 ${line.qty - received}${line.unit}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
