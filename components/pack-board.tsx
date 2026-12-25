"use client";

import Link from "next/link";
import { useState } from "react";
import { can, orderListTime } from "@/lib/format";
import { buildPackBoardRows, packOrderStamp } from "@/lib/pack-board";
import { ListFoot, pageOf } from "./list-page";
import { OrderStamp } from "./order-stamp";
import { useStore } from "./shell";
import { Empty } from "./ui";

function gapText(gaps: { name: string; spec?: string; left: number; unit: string; floorGap: number; avail: number }[]) {
  return gaps
    .map((line) => {
      const label = line.spec ? `${line.name} ${line.spec}` : line.name;
      return line.floorGap > 0
        ? `${label} ${line.left}${line.unit}（需一楼 ${line.floorGap}${line.unit}）`
        : line.avail < line.left
          ? `${label} ${line.left}${line.unit}（库存 ${line.avail}，等一楼入库）`
          : `${label} ${line.left}${line.unit}`;
    })
    .join("，");
}

export function PackBoardCard() {
  const { state } = useStore();
  const [page, setPage] = useState(1);
  if (!state) return null;
  const role = state.me.activeRole;
  const rows = buildPackBoardRows(state);
  const view = pageOf(rows, page);
  const packReadyCount = rows.filter((row) => row.canPackNow || row.allocatedDone).length;
  const allocCount = rows.filter((row) => row.complete && !row.allocatedDone && !row.canPackNow).length;
  // 「还缺」= 还不能点分配（库存/一楼不够），不要把「可分配但未领」的单算进来
  const shortCount = rows.filter((row) => !row.complete && !row.allocatedDone && !row.canPackNow && row.gaps.length > 0).length;

  return (
    <div className="card">
      <div className="card-hd">
        <span>
          待处理订单
          {packReadyCount > 0 ? ` · ${packReadyCount} 张可包装` : ""}
          {allocCount > 0 ? ` · ${allocCount} 张可分配` : ""}
          {shortCount > 0 ? ` · ${shortCount} 张还缺配件` : ""}
        </span>
      </div>
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>单号</th>
              <th>客户</th>
              <th>日期</th>
              <th>情况</th>
              <th>所需 / 已分配 / 库存</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {view.slice.map((row) => {
              const { order, needs, gaps, complete, allComplete, readyProducts, allocatedDone, packableProducts, canPackNow } = row;
              const partialAlloc = !allocatedDone && readyProducts.length > 0;
              return (
                <tr key={order.id} className={canPackNow || allocatedDone || complete ? "row-ready" : undefined}>
                  <td className="strong">
                    <span className="order-stamp-row">
                      <OrderStamp stamp={order.listStamp || packOrderStamp({ ...row, awaitingInbound: Boolean(order.awaitingInbound) })} />
                      <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                    </span>
                  </td>
                  <td>{order.customerName}</td>
                  <td>{orderListTime(order)}</td>
                  <td>
                    {canPackNow ? (
                      <>
                        <span className="status-dot ok">{allocatedDone ? "可安排包装" : "可先包装单款"}</span>
                        <div className="muted" style={{ marginTop: 4 }}>
                          {packableProducts.join("、")}
                        </div>
                        {gaps.length > 0 ? (
                          <div className="status-dot warn" style={{ marginTop: 4 }} title={gapText(gaps)}>
                            其余还缺配件
                          </div>
                        ) : null}
                        {!allocatedDone && partialAlloc ? (
                          <div className="muted" style={{ marginTop: 4 }}>
                            还可分配：{readyProducts.map((item) => item.label).join("、")}
                          </div>
                        ) : null}
                      </>
                    ) : allComplete ? (
                      <span className="status-dot ok">配件齐全可分配</span>
                    ) : partialAlloc ? (
                      <>
                        <span className="status-dot ok">部分可分配</span>
                        <div className="muted" style={{ marginTop: 4 }}>
                          {readyProducts.map((item) => item.label).join("、")}
                        </div>
                        {gaps.length > 0 ? (
                          <div className="status-dot warn" style={{ marginTop: 4 }} title={gapText(gaps)}>
                            其余还缺配件
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <span className="status-dot bad" title={gapText(gaps) || undefined}>
                        还缺配件{gaps.length ? ` · ${gaps.length} 项` : ""}
                      </span>
                    )}
                  </td>
                  <td>
                    {needs.length ? (
                      <div className="pack-need-list">
                        {needs.map((line) => {
                          const left = Math.max(0, line.qty - line.covered);
                          const enough = left <= 0 || line.avail >= left;
                          return (
                            <div
                              key={line.partId}
                              className={enough ? "pack-need-row" : "pack-need-row short"}
                              title={
                                left <= 0
                                  ? `${line.name} 已分配齐；库存 ${line.avail}${line.unit}`
                                  : enough
                                    ? `${line.name} 还差 ${left}${line.unit}，库存够分配`
                                    : `${line.name} 还差 ${left}${line.unit}，库存仅 ${line.avail}${line.unit}`
                              }
                            >
                              <span>
                                {line.name}
                                {line.spec ? ` ${line.spec}` : ""} {line.covered}/{line.qty}
                                {line.unit}
                              </span>
                              <span className={enough ? "pack-need-stock ok" : "pack-need-stock low"}>
                                库存 {line.avail}
                                {line.unit}
                                {left > 0 ? (enough ? " · 够" : " · 不够") : ""}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      "没有配件"
                    )}
                  </td>
                  <td>
                    {can(role, ["packaging"]) ? (
                      <span className="row-actions">
                        {!allocatedDone && (readyProducts.length > 0 || allComplete) ? (
                          <Link
                            className="btn btn-sm"
                            href={`/orders/${order.id}#schedule`}
                            title={
                              allComplete
                                ? "进入订单分配配件并安排包装"
                                : `进入订单分配：${readyProducts.map((item) => item.label).join("、")}`
                            }
                          >
                            {allComplete ? "分配" : "去分配"}
                          </Link>
                        ) : null}
                        {!canPackNow && !allocatedDone && readyProducts.length === 0 && !allComplete ? (
                          row.floorGap > 0 ? (
                            <Link className="btn btn-sm" href="/schedule" title="库存不够，先到配件生产安排一楼">
                              去配件生产
                            </Link>
                          ) : (
                            <Link className="btn btn-sm" href={`/orders/${order.id}#schedule`} title="进入订单查看缺口">
                              查看
                            </Link>
                          )
                        ) : null}
                        {canPackNow ? (
                          <Link className="btn btn-sm btn-primary" href={`/orders/${order.id}`} title={`去安排：${packableProducts.join("、")}`}>
                            去包装
                          </Link>
                        ) : null}
                      </span>
                    ) : canPackNow || !complete ? (
                      <Link className="btn btn-sm" href={`/orders/${order.id}`}>
                        查看
                      </Link>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {view.total === 0 ? (
              <tr>
                <td colSpan={6}>
                  <Empty>没有待分配或可包装的订单（单款齐了也会出现在这里）</Empty>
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
