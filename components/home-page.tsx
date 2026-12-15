"use client";

import Link from "next/link";
import { useState } from "react";
import { ROLE_LABEL, shipBucket, shipProgressText } from "@/lib/format";
import {
  COMMON_SCENARIOS,
  FLOW_MAINLINE,
  resolveOrderScenario,
  roleScenarioCards,
  roleTodoOrders,
} from "@/lib/flow-scenarios";
import { MachineHome } from "./machine-board";
import { useStore } from "./shell";
import { Empty, Tag } from "./ui";

export function HomePage() {
  const { state, act, busy } = useStore();
  const [showScenes, setShowScenes] = useState(false);
  if (!state) return null;
  const role = state.me.activeRole;
  if (role === "machine") return <MachineHome />;

  const cards = roleScenarioCards(state);
  const todos = roleTodoOrders(state);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{state.me.name}，你好</h1>
          <p>
            当前身份是{ROLE_LABEL[role]}。先看下方场景数字，再点待办里的主按钮处理。
          </p>
        </div>
      </div>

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

      <div className="grid-2">
        <div className="card">
          <div className="card-hd">待办</div>
          <div className="card-bd">
            {todos.length === 0 ? (
              <Empty>当前没有待办</Empty>
            ) : (
              todos.map((order) => {
                const scenario = resolveOrderScenario(order, state, role);
                const action = scenario.primary || { href: `/orders/${order.id}`, label: "查看" };
                return (
                  <div className="todo" key={order.id}>
                    <span>
                      <b>{order.orderNo}</b> {order.customerName}
                      <Tag value={scenario.id} label={scenario.short} />
                      {shipBucket(order) !== "none" ? (
                        <span className="muted" style={{ marginLeft: 6 }}>
                          {shipProgressText(order)}
                        </span>
                      ) : null}
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {scenario.title}
                      </div>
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
                    if (!window.confirm("恢复后会清掉当前操作，回到最初演示数据。")) return;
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

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-hd">
          <span>常见场景</span>
          <button className="btn btn-sm" type="button" onClick={() => setShowScenes((v) => !v)}>
            {showScenes ? "收起" : "展开"}
          </button>
        </div>
        {showScenes ? (
          <div className="card-bd scenario-guide">
            {COMMON_SCENARIOS.map((scene) => (
              <div className="scenario-guide-item" key={scene.id}>
                <b>
                  {scene.id}. {scene.title}
                </b>
                <ol>
                  {scene.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
              </div>
            ))}
            <p className="muted" style={{ marginBottom: 0 }}>
              更细说明见侧栏外文档《用户使用说明书》。
            </p>
          </div>
        ) : (
          <div className="card-bd muted">点展开可看 6 条最短路径（有库存发货 / 缺配件 / 包装入库 / 业务改单 / 出库 / 收款）。</div>
        )}
      </div>
    </div>
  );
}
