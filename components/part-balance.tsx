"use client";

import Link from "next/link";
import { can } from "@/lib/format";
import { expandLineBomNeeds } from "@/lib/mix-color";
import type { Part, PublicState, SalesOrder } from "@/lib/types";
import { useStore } from "./shell";

export type PartNeedRow = {
  partId: string;
  sku: string;
  name: string;
  spec: string;
  unit: string;
  per: string;
  planned: number;
  finish: number;
  issued: number;
  make: number;
  avail: number;
};

function ensure(merged: Map<string, PartNeedRow>, state: PublicState, order: SalesOrder, part: Part) {
  const existing = merged.get(part.id);
  if (existing) return existing;
  const stock = state.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
  const row: PartNeedRow = {
    partId: part.id,
    sku: part.sku,
    name: part.name,
    spec: part.spec,
    unit: part.unit,
    per: "",
    planned: 0,
    finish: 0,
    issued: (order.partIssues || []).find((item) => item.partId === part.id)?.qty || 0,
    make: (order.partMakes || []).find((item) => item.partId === part.id)?.qty || 0,
    avail: stock ? stock.onHand - stock.reserved : 0,
  };
  merged.set(part.id, row);
  return row;
}

export function collectPartNeeds(state: PublicState, order: SalesOrder, finishPiecesByLine?: Record<string, number>) {
  const merged = new Map<string, PartNeedRow>();
  for (const line of order.lines) {
    const product = state.products.find((item) => item.id === line.productId);
    if (!product?.bom?.length) continue;
    const plannedPieces = Math.max(0, line.qtyToProduce) * line.packQty;
    const finishPieces = finishPiecesByLine?.[line.id] ?? plannedPieces;
    const plannedNeed = expandLineBomNeeds(line, product, state.parts, plannedPieces);
    const finishNeed = expandLineBomNeeds(line, product, state.parts, finishPieces);
    const partIds = new Set([...plannedNeed.keys(), ...finishNeed.keys()]);
    for (const partId of partIds) {
      const part = state.parts.find((item) => item.id === partId);
      if (!part) continue;
      const row = ensure(merged, state, order, part);
      const templateQty = product.bom.find((link) => {
        const template = state.parts.find((item) => item.id === link.partId);
        return template && template.name === part.name;
      })?.qty;
      const label = `${product.sku} 每件 ${templateQty ?? "—"}`;
      row.per = row.per ? `${row.per}，${label}` : label;
      row.planned += plannedNeed.get(partId) || 0;
      row.finish += finishNeed.get(partId) || 0;
    }
  }
  for (const item of [...(order.partIssues || []), ...(order.partMakes || [])]) {
    const part = state.parts.find((entry) => entry.id === item.partId);
    if (part) ensure(merged, state, order, part);
  }
  return [...merged.values()];
}

export function PartBalanceTable({ rows, showFinish }: { rows: PartNeedRow[]; showFinish?: boolean }) {
  const { state } = useStore();
  const canInbound = Boolean(state && can(state.me.activeRole, ["machine"]));
  if (!rows.length) return <p className="muted">这张单的成品还没有关联配件。</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>配件</th>
            <th>用量</th>
            <th className="num">排单需要</th>
            {showFinish ? <th className="num">按完工需要</th> : null}
            <th className="num">已出库</th>
            <th className="num">一楼待产</th>
            <th className="num">可用库存</th>
            {canInbound ? <th></th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const compare = showFinish ? row.finish : row.planned;
            return (
              <tr key={row.partId}>
                <td>
                  {row.sku} {row.name}
                  <div className="muted">{row.spec || "—"}</div>
                </td>
                <td className="muted">{row.per || "—"}</td>
                <td className="num">
                  {row.planned}
                  {row.unit}
                </td>
                {showFinish ? (
                  <td className={row.finish > row.planned ? "num strong" : "num"}>
                    {row.finish}
                    {row.unit}
                  </td>
                ) : null}
                <td className="num">{row.issued ? `${row.issued}${row.unit}` : "—"}</td>
                <td className="num">{row.make ? `${row.make}${row.unit}` : "—"}</td>
                <td className={compare > 0 && row.avail < compare ? "num low" : "num"}>
                  {row.avail}
                  {row.unit}
                </td>
                {canInbound ? (
                  <td>
                    <Link href={`/parts/inbound?part=${row.partId}`}>去入库</Link>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
