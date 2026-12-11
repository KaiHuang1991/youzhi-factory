"use client";

import Link from "next/link";
import { ORDER_STATUS_LABEL, ROLE_LABEL, orderShippable, shipBucket, shipProgressText } from "@/lib/format";
import { waitingPartJobs } from "@/lib/machine-board";
import { packagingOrdersBadge, schedulePackagingBadge } from "@/lib/schedule-doc";
import type { PublicState, SalesOrder } from "@/lib/types";
import { MachineHome } from "./machine-board";
import { useStore } from "./shell";
import { Empty, Tag } from "./ui";

const STEPS = ["销售提交", "三楼配件/分配", "三楼安排包装", "二楼成品入库", "二楼出库"];

function stepState(order: SalesOrder) {
  if (order.status === "cancelled") return -1;
  if (order.status === "draft" || order.status === "schedule_rejected") return 0;
  if (order.status === "pending_schedule") return 1;
  if (order.status === "in_production" && !order.awaitingInbound) return 2;
  if (order.awaitingInbound) return 3;
  if (order.status === "ready_to_deliver" || order.status === "production_done" || order.status === "partial_delivered") return 4;
  return 5;
}

function nextMove(state: PublicState, order: SalesOrder) {
  const role = state.me.activeRole;
  const inbound = state.inbounds.find((item) => item.orderId === order.id && item.status === "pending");
  if ((role === "sales" || role === "admin") && (order.status === "draft" || order.status === "schedule_rejected")) {
    return { href: `/orders/${order.id}/edit`, label: "继续编辑" };
  }
  if ((role === "packaging" || role === "admin") && order.status === "pending_schedule") {
    return { href: `/orders/${order.id}`, label: "去处理" };
  }
  if ((role === "machine" || role === "admin") && (order.partMakes || []).some((item) => item.qty > 0)) {
    const accepted = state.workOrders.find((item) => item.orderId === order.id && item.status === "done_pending_inbound");
    return accepted ? { href: "/production/inbound", label: "去入库" } : { href: "/production/queue", label: "去确认" };
  }
  if ((role === "warehouse" || role === "admin") && inbound) {
    return { href: `/warehouse/inbound/${inbound.id}`, label: "去确认入库" };
  }
  if ((role === "warehouse" || role === "admin") && state.outbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "requested")) {
    return { href: `/orders/${order.id}`, label: "去确认出库" };
  }
  if ((role === "sales" || role === "admin") && orderShippable(order) > 0) {
    return { href: `/orders/${order.id}`, label: "申请发货" };
  }
  return { href: `/orders/${order.id}`, label: "查看订单" };
}

function roleTodoCards(state: PublicState) {
  const role = state.me.activeRole;
  const pendingSchedule = state.orders.filter((order) => order.status === "pending_schedule").length;
  const packWaiting = packagingOrdersBadge(state);
  const scheduleWaiting = schedulePackagingBadge(state);
  const pendingIn = state.inbounds.filter((ticket) => ticket.status === "pending").length;
  const pendingOut = state.outbounds.filter((ticket) => ticket.status === "requested").length;
  const shippable = state.orders.filter((order) => orderShippable(order) > 0).length;
  const drafts = state.orders.filter((order) => order.status === "draft" || order.status === "schedule_rejected").length;
  const producing = waitingPartJobs(state).length;

  if (role === "packaging") {
    return [
      { href: "/orders", label: "待分配 / 可包装", count: packWaiting, alert: packWaiting > 0 },
      { href: "/schedule", label: "待排单", count: scheduleWaiting || pendingSchedule, alert: (scheduleWaiting || pendingSchedule) > 0 },
      { href: "/warehouse/inbound", label: "待入库", count: pendingIn, alert: pendingIn > 0 },
      { href: "/warehouse/outbound", label: "待出库", count: pendingOut, alert: false },
    ];
  }
  if (role === "sales") {
    return [
      { href: "/orders", label: "待完善草稿", count: drafts, alert: drafts > 0 },
      { href: "/orders", label: "待排单跟进", count: pendingSchedule, alert: pendingSchedule > 0 },
      { href: "/orders", label: "可申请发货", count: shippable, alert: shippable > 0 },
      { href: "/warehouse/outbound", label: "待出库", count: pendingOut, alert: pendingOut > 0 },
    ];
  }
  if (role === "warehouse") {
    return [
      { href: "/warehouse/inbound", label: "待入库", count: pendingIn, alert: pendingIn > 0 },
      { href: "/warehouse/outbound", label: "待出库", count: pendingOut, alert: pendingOut > 0 },
      { href: "/orders", label: "待排单", count: pendingSchedule, alert: false },
      { href: "/orders/shipped", label: "已出库跟进", count: state.outbounds.filter((t) => t.status === "shipped").length, alert: false },
    ];
  }
  return [
    { href: "/orders", label: "待排单", count: pendingSchedule, alert: pendingSchedule > 0 },
    { href: "/orders", label: "待分配 / 包装", count: packWaiting, alert: packWaiting > 0 },
    { href: "/warehouse/inbound", label: "待入库", count: pendingIn, alert: pendingIn > 0 },
    { href: "/warehouse/outbound", label: "待出库", count: pendingOut, alert: pendingOut > 0 },
    { href: "/production/queue", label: "一楼配件", count: producing, alert: producing > 0 },
  ].slice(0, 4);
}

export function HomePage() {
  const { state, act, busy } = useStore();
  if (!state) return null;
  const role = state.me.activeRole;
  if (role === "machine") return <MachineHome />;
  const demo = state.orders.find((order) => order.id === "o_demo") || state.orders.find((order) => order.remark.includes("演示"));
  const showDemo = role === "admin" && Boolean(demo);
  const current = demo ? stepState(demo) : 0;
  const move = demo ? nextMove(state, demo) : null;
  const cards = roleTodoCards(state);

  const todos =
    role === "sales"
      ? state.orders
          .filter((order) => ["draft", "schedule_rejected", "partial_delivered", "ready_to_deliver", "production_done"].includes(order.status) || orderShippable(order) > 0)
          .slice(0, 8)
      : role === "packaging"
        ? state.orders.filter((order) => order.status === "pending_schedule" || order.status === "schedule_rejected").slice(0, 8)
        : role === "warehouse"
          ? state.orders.filter((order) => state.outbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "requested")).slice(0, 8)
          : state.orders.filter((order) => !["cancelled", "closed", "fully_delivered"].includes(order.status)).slice(0, 8);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{state.me.name}，你好</h1>
          <p>
            当前身份是{ROLE_LABEL[role]}。点下方待办数字进入对应列表，列表里的主按钮可直接处理。
          </p>
        </div>
      </div>

      <div className="todo-cards">
        {cards.map((card) => (
          <Link key={`${card.href}-${card.label}`} className={card.alert ? "todo-card alert" : "todo-card"} href={card.href}>
            <span>{card.label}</span>
            <b>{card.count}</b>
          </Link>
        ))}
      </div>

      {showDemo && demo && role === "admin" ? (
        <div className="card">
          <div className="card-hd">
            <span>
              演示单 {demo.orderNo} · {demo.customerName}
            </span>
            <span>
              <Tag value={demo.status} label={ORDER_STATUS_LABEL[demo.status]} />
              {demo.awaitingInbound ? <Tag value="await" label="待入库" /> : null}
            </span>
          </div>
          <div className="card-bd">
            <div className="steps">
              {STEPS.map((label, index) => (
                <div key={label} className={index < current ? "step done" : index === current ? "step on" : "step"}>
                  <em>{index < current ? "已完成" : index === current ? "当前" : "之后"}</em>
                  {label}
                </div>
              ))}
            </div>
            <div className="todo">
              <span>{demo.remark}</span>
              {move ? (
                <Link className="btn btn-primary" href={move.href}>
                  {move.label}
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid-2">
        <div className="card">
          <div className="card-hd">待办</div>
          <div className="card-bd">
            {todos.length === 0 ? (
              <Empty>当前没有待办</Empty>
            ) : (
              todos.map((order) => {
                const action = nextMove(state, order);
                return (
                  <div className="todo" key={order.id}>
                    <span>
                      {order.orderNo} {order.customerName} ·{" "}
                      <Tag value={order.status} label={ORDER_STATUS_LABEL[order.status]} />
                      {shipBucket(order) !== "none" ? (
                        <span className="muted" style={{ marginLeft: 6 }}>
                          {shipProgressText(order)}
                        </span>
                      ) : null}
                    </span>
                    <Link className="btn btn-sm btn-primary" href={action.href}>
                      {action.label}
                    </Link>
                  </div>
                );
              })
            )}
            {role === "admin" ? (
              <div style={{ marginTop: 12 }}>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm("恢复后会清掉当前操作，回到最初那张待排单。")) return;
                    act("system.reset", {}, "已恢复演示数据");
                  }}
                >
                  {busy ? "处理中…" : "恢复演示数据"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
        <div className="card">
          <div className="card-hd">
            <span>最新消息</span>
            <Link href="/notifications">全部</Link>
          </div>
          <div className="card-bd">
            {state.notifications.slice(0, 6).map((note) => (
              <div className={note.read ? "notice" : "notice unread"} key={note.id}>
                <b>{note.title}</b>
                <div className="muted">{note.body}</div>
              </div>
            ))}
            {state.notifications.length === 0 ? <Empty>还没有消息</Empty> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
