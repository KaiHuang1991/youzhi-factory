"use client";

import Link from "next/link";
import { useState } from "react";
import { can } from "@/lib/format";
import { buildPackBoardRows } from "@/lib/pack-board";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";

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
          待分配 / 可包装订单
          {packReadyCount > 0 ? ` · ${packReadyCount} 张可包装` : ""}
          {allocCount > 0 ? ` · ${allocCount} 张可分配` : ""}
          {shortCount > 0 ? ` · ${shortCount} 张还缺` : ""}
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
              <th>所需 / 已分配</th>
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
                    <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                  </td>
                  <td>{order.customerName}</td>
                  <td>{order.orderDate}</td>
                  <td>
                    {canPackNow ? (
                      <>
                        <span className="ready-mark">
                          {allocatedDone ? "可安排包装" : "可先包装单款"}：{packableProducts.join("、")}
                        </span>
                        {gaps.length > 0 ? (
                          <div className="low" style={{ marginTop: 4 }}>
                            其余还缺分配：
                        {gaps
                          .map((line) =>
                            line.floorGap > 0
                              ? `${line.name} ${line.left}${line.unit}（需一楼 ${line.floorGap}${line.unit}）`
                              : line.avail < line.left
                                ? `${line.name} ${line.left}${line.unit}（库存 ${line.avail}，等一楼入库）`
                                : `${line.name} ${line.left}${line.unit}`,
                          )
                          .join("，")}
                      </div>
                        ) : null}
                        {!allocatedDone && partialAlloc ? (
                          <div className="muted" style={{ marginTop: 4 }}>
                            还可分配：{readyProducts.map((item) => item.label).join("、")}
                          </div>
                        ) : null}
                      </>
                    ) : allComplete ? (
                      <span className="ready-mark">配件齐全可分配</span>
                    ) : partialAlloc ? (
                      <>
                        <span className="ready-mark">部分可分配：{readyProducts.map((item) => item.label).join("、")}</span>
                        {gaps.length > 0 ? (
                          <div className="low" style={{ marginTop: 4 }}>
                            其余还缺：
                            {gaps
                              .map((line) =>
                                line.floorGap > 0
                                  ? `${line.name} ${line.left}${line.unit}（需一楼 ${line.floorGap}${line.unit}）`
                                  : line.avail < line.left
                                    ? `${line.name} ${line.left}${line.unit}（库存 ${line.avail}，等一楼入库）`
                                    : `${line.name} ${line.left}${line.unit}`,
                              )
                              .join("，")}
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <span className="low">
                        还缺：
                        {gaps
                          .map((line) =>
                            line.floorGap > 0
                              ? `${line.name} ${line.left}${line.unit}（需一楼 ${line.floorGap}${line.unit}）`
                              : line.avail < line.left
                                ? `${line.name} ${line.left}${line.unit}（库存 ${line.avail}，等一楼入库）`
                                : `${line.name} ${line.left}${line.unit}（库存已够，待分配）`,
                          )
                          .join("，") || "—"}
                      </span>
                    )}
                  </td>
                  <td>
                    {needs.length
                      ? needs.map((line) => `${line.name} ${line.covered}/${line.qty}${line.unit}`).join("，")
                      : "没有配件"}
                  </td>
                  <td>
                    {can(role, ["packaging"]) ? (
                      <span className="links">
                        {canPackNow ? (
                          <Link className="btn btn-sm btn-primary" href={`/orders/${order.id}`} title={`去安排：${packableProducts.join("、")}`}>
                            去包装
                          </Link>
                        ) : null}
                        {!allocatedDone && (readyProducts.length > 0 || allComplete) ? (
                          <Link
                            className="btn btn-sm btn-primary"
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
                            <Link className="btn btn-sm" href="/schedule" title="库存不够，先到排单安排一楼">
                              去排单
                            </Link>
                          ) : gaps.some((line) => line.avail < line.left) ? (
                            <Link className="btn btn-sm" href={`/orders/${order.id}#schedule`} title="库存不够，等一楼入库或查看缺口">
                              查看
                            </Link>
                          ) : (
                            <Link className="btn btn-sm" href={`/orders/${order.id}#schedule`} title="进入订单查看缺口并分配">
                              去分配
                            </Link>
                          )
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
                  <div className="empty">没有待分配或可包装的订单（单款齐了也会出现在这里）</div>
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
