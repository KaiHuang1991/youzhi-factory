"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  INBOUND_STATUS_LABEL,
  LEDGER_LABEL,
  ORDER_STATUS_LABEL,
  OUTBOUND_STATUS_LABEL,
  can,
  fmtTime,
  isOrderUnfinished,
  lineUncovered,
  openForOrderQty,
  ordersNeedingVariant,
  seesPartQty,
  variantAvail,
  type VariantNeedHit,
} from "@/lib/format";
import { dateHit, filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import { rowClick } from "@/lib/row-click";
import type { InboundLine, LedgerEntry, OrderLine, PublicState, SalesOrder } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { Modal, PageHeader, ReasonDialog, Tag } from "./ui";

function ticketQty(lines: InboundLine[]) {
  return lines.reduce((sum, line) => sum + (line.actualForOrder ?? line.forOrderQty) + (line.actualExcess ?? line.excessQty), 0);
}

/** 从说明里抠箱数（本单池出入库常不改现存） */
function qtyFromLedgerNote(entry: LedgerEntry) {
  const match = entry.note.match(/([+-]?\d+)\s*箱/);
  if (!match) return 0;
  const n = Math.abs(Number(match[1]) || 0);
  if (!n) return 0;
  if (entry.type === "outbound" || entry.type === "release") return -n;
  if (entry.type === "inbound" || entry.type === "reserve" || entry.type === "adjust") {
    return entry.note.includes("-") && /-\d+\s*箱/.test(entry.note) ? -n : n;
  }
  return entry.deltaOnHand || n;
}

/** 从流水备注提炼可读原因（去掉入库单号前缀时仍保留关键语义） */
function ledgerReasonOf(entry: LedgerEntry) {
  const note = (entry.note || "").trim();
  if (note) {
    if (/超额|公共库存|自由库存/.test(note)) return note;
    if (/本单可出货池|不进公共库存/.test(note)) return note;
    if (/退货/.test(note)) return note;
    if (/占用|释放/.test(note)) return note;
    if (/手改|调整|盘点|改库存/.test(note)) return note;
    if (/备货/.test(note)) return note;
    return note;
  }
  if (entry.type === "adjust") return "手改成品库存";
  if (entry.type === "reserve") return "订单占用库存";
  if (entry.type === "release") return "释放订单占用";
  if (entry.type === "inbound") return entry.refType === "return" ? "退货回仓" : "入库（未注明明细）";
  if (entry.type === "outbound") return "出库扣减库存";
  return "—";
}

/** 库存流水展示：订单 / 业务员 / 产品 / 出入数量 / 原因（兼容旧流水） */
function ledgerViewOf(entry: LedgerEntry, state: PublicState) {
  let orderId = "";
  let orderNo = "—";
  let salesName = "—";
  let productName = "—";
  let qty = entry.deltaOnHand !== 0 ? entry.deltaOnHand : entry.deltaReserved !== 0 && (entry.type === "reserve" || entry.type === "release") ? entry.deltaReserved : 0;
  if (qty === 0) qty = qtyFromLedgerNote(entry);

  if (entry.itemType === "variant") {
    for (const product of state.products) {
      const variant = product.variants.find((item) => item.id === entry.itemId);
      if (!variant) continue;
      productName = `${product.sku} ${product.name} ${variant.color}`;
      break;
    }
  } else {
    const part = state.parts.find((item) => item.id === entry.itemId);
    if (part) productName = `${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}`;
  }

  if (entry.type === "adjust") {
    // 手改库存：显示仓管操作人
    salesName = entry.actor || "—";
  } else if (entry.refType === "order") {
    const order = state.orders.find((item) => item.id === entry.refId);
    if (order) {
      orderId = order.id;
      orderNo = order.orderNo;
      salesName = order.creatorName;
    }
  } else if (entry.refType === "inbound") {
    const ticket = state.inbounds.find((item) => item.id === entry.refId || item.ticketNo === entry.refId);
    if (ticket) {
      orderId = ticket.orderId || "";
      const order = ticket.orderId ? state.orders.find((item) => item.id === ticket.orderId) : undefined;
      orderNo = ticket.orderNo || order?.orderNo || "—";
      salesName = order?.creatorName || entry.actor || "—";
    } else {
      salesName = entry.actor || "—";
    }
  } else if (entry.refType === "outbound") {
    const ticket = state.outbounds.find((item) => item.id === entry.refId || item.ticketNo === entry.refId);
    if (ticket) {
      orderId = ticket.orderId;
      orderNo = ticket.orderNo;
      const order = state.orders.find((item) => item.id === ticket.orderId);
      salesName = order?.creatorName || ticket.requestedByName || "—";
    }
  } else if (entry.refType === "return") {
    const ret = state.returns.find((item) => item.id === entry.refId || item.returnNo === entry.refId);
    if (ret) {
      orderId = ret.orderId;
      orderNo = ret.orderNo;
      const order = state.orders.find((item) => item.id === ret.orderId);
      salesName = order?.creatorName || entry.actor || "—";
    } else {
      salesName = entry.actor || "—";
    }
  }

  return { orderId, orderNo, salesName, productName, qty, reason: ledgerReasonOf(entry) };
}

function fmtQty(qty: number) {
  if (qty > 0) return `+${qty}`;
  return String(qty);
}

export function InboundList() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [openPage, setOpenPage] = useState(1);
  const [donePage, setDonePage] = useState(1);
  if (!state) return null;
  const role = state.me.activeRole;
  const canPack = can(role, ["warehouse"]);
  const packagingView = can(role, ["packaging"]) && !can(role, ["warehouse"]);
  const visible = seesPartQty(role) ? state.inbounds : state.inbounds.filter((ticket) => ticket.source !== "part");
  const matched = [...visible]
    .filter((ticket) => {
      if (packagingView && ticket.source === "part") return false;
      if (packagingView && !ticket.orderId && ticket.source !== "pack") return false;
      if (!textHit(ticket.ticketNo, queryOf(values, "ticketNo"))) return false;
      if (!textHit(ticket.orderNo || "", queryOf(values, "orderNo"))) return false;
      const salesName = ticket.orderId
        ? state.orders.find((item) => item.id === ticket.orderId)?.creatorName || ""
        : "";
      if (!textHit(salesName, queryOf(values, "sales"))) return false;
      if (!dateHit(ticket.confirmedAt || ticket.createdAt, values.from || "", values.to || "")) return false;
      const product = queryOf(values, "product");
      if (product && !ticket.lines.some((line) => `${line.name} ${line.spec}`.toLowerCase().includes(product))) return false;
      const color = queryOf(values, "color");
      if (color && !ticket.lines.some((line) => line.spec.toLowerCase().includes(color))) return false;
      return true;
    })
    .sort((a, b) => (b.confirmedAt || b.createdAt).localeCompare(a.confirmedAt || a.createdAt));
  const openRows = matched.filter((ticket) => ticket.status === "pending");
  const doneRows = matched.filter((ticket) => ticket.status !== "pending");
  const openView = pageOf(openRows, openPage);
  const doneView = pageOf(doneRows, donePage);
  const salesOf = (orderId?: string) =>
    orderId ? state.orders.find((item) => item.id === orderId)?.creatorName || "—" : "—";

  function InboundTable({
    rows,
    emptyText,
    showPendingAction,
  }: {
    rows: typeof matched;
    emptyText: string;
    showPendingAction: boolean;
  }) {
    return (
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>入库单</th>
              <th>关联订单</th>
              <th>业务员</th>
              <th>来源</th>
              <th>产品</th>
              <th className="num">数量</th>
              <th>状态</th>
              <th>操作人</th>
              <th>时间</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((ticket) => (
              <tr key={ticket.id}>
                <td className="strong">{ticket.ticketNo}</td>
                <td>
                  {ticket.orderId ? (
                    <Link href={`/orders/${ticket.orderId}`}>{ticket.orderNo || ticket.orderId}</Link>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{salesOf(ticket.orderId)}</td>
                <td>{ticket.source === "part" ? "配件" : ticket.source === "pack" ? "三楼包装" : "生产完工"}</td>
                <td>
                  {ticket.lines
                    .map((line) => `${line.name} ${line.spec}（本单 ${line.forOrderQty} / 超额 ${line.excessQty}）`)
                    .join("；") || "—"}
                </td>
                <td className="num">{ticketQty(ticket.lines)}</td>
                <td>
                  <Tag value={ticket.status} label={INBOUND_STATUS_LABEL[ticket.status]} />
                </td>
                <td>{ticket.status === "pending" ? "待仓管确认" : ticket.confirmedBy || ticket.createdBy}</td>
                <td>{fmtTime(ticket.confirmedAt || ticket.createdAt)}</td>
                <td>
                  <Link href={`/warehouse/inbound/${ticket.id}`}>
                    {showPendingAction && canPack && ticket.status === "pending" ? "去确认" : "查看"}
                  </Link>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={10}>
                  <div className="empty">{emptyText}</div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={packagingView ? "包装入库" : "待入库"}
        desc={
          packagingView
            ? "上方待确认入库；下方已入库/已拒收。入库单由排单按订单生成，仓库只负责确认。"
            : "上方待确认入库；下方已入库/部分入库/已拒收。入库单由三楼排单按订单安排生成，仓库不能自行开单。"
        }
        extra={openView.total ? <b>待确认 {openView.total}</b> : null}
      />
      <FilterPanel
        idPrefix="pack-in"
        fields={[
          { type: "text", key: "ticketNo", label: "入库单", placeholder: "请输入入库单号" },
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          {
            type: "text",
            key: "sales",
            label: "业务员",
            placeholder: "请选择或输入",
            options: unique(state.orders.map((order) => order.creatorName).filter(Boolean)),
          },
          { type: "text", key: "product", label: "产品", placeholder: "请选择或输入", options: unique(state.products.map((product) => `${product.sku} ${product.name}`)) },
          { type: "text", key: "color", label: "颜色", placeholder: "请选择或输入", options: unique(state.products.flatMap((product) => product.variants.map((variant) => variant.color))) },
          { type: "dates", from: "from", to: "to", label: "日期" },
        ]}
        values={values}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }));
          setOpenPage(1);
          setDonePage(1);
        }}
        onClear={() => {
          setValues({});
          setOpenPage(1);
          setDonePage(1);
        }}
      />
      <div className="card">
        <div className="card-hd">待确认入库 · {openView.total}</div>
        <InboundTable
          rows={openView.slice}
          showPendingAction
          emptyText={filtering(values) ? "没有符合条件的待确认入库" : packagingView ? "还没有待确认的包装入库" : "当前没有待确认入库"}
        />
        <ListFoot total={openView.total} page={openView.current} pages={openView.pages} onPage={setOpenPage} />
      </div>
      <div className="card">
        <div className="card-hd">已入库记录 · {doneView.total}</div>
        <InboundTable
          rows={doneView.slice}
          showPendingAction={false}
          emptyText={filtering(values) ? "没有符合条件的已入库记录" : "还没有已入库记录"}
        />
        <ListFoot total={doneView.total} page={doneView.current} pages={doneView.pages} onPage={setDonePage} />
      </div>
    </div>
  );
}

export function InboundDetail({ id }: { id: string }) {
  const { state, act, busy, notify } = useStore();
  const ticket = state?.inbounds.find((item) => item.id === id);
  const [vals, setVals] = useState<
    Record<string, { expectFor: number; expectEx: number; forOrder: number; excess: number; warehouseId: string }>
  >({});
  const [loaded, setLoaded] = useState("");
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    if (!ticket || loaded === ticket.id) return;
    const next: typeof vals = {};
    for (const line of ticket.lines) {
      next[line.id] = {
        expectFor: line.forOrderQty,
        expectEx: line.excessQty,
        forOrder: line.actualForOrder ?? line.forOrderQty,
        excess: line.actualExcess ?? line.excessQty,
        warehouseId: line.warehouseId,
      };
    }
    setVals(next);
    setReason(ticket.reason || "");
    setLoaded(ticket.id);
  }, [ticket, loaded]);

  useEffect(() => {
    setLoaded("");
  }, [id]);

  if (!state) return null;
  if (!ticket) return <PageHeader title="没有这张入库单" />;
  const role = state.me.activeRole;
  const pending = ticket.status === "pending";
  const done = ticket.status === "confirmed" || ticket.status === "partial";
  const canWarehouse = can(role, ["warehouse"]);
  // 包装部入库单只读：本单/超额数量在安排包装时已定，不能在入库单再改
  const editable = canWarehouse && (pending || done);
  const packTicket = ticket.source === "pack";
  const packViewOnly = can(role, ["packaging"]) && !canWarehouse;
  const whOf = (line: InboundLine) => state.warehouses.filter((item) => item.kind === (line.itemType === "part" ? "parts" : "finished"));
  const salesName = ticket.orderId
    ? state.orders.find((item) => item.id === ticket.orderId)?.creatorName || "—"
    : "—";

  function linePayload(mode: "update" | "confirm") {
    return ticket!.lines.map((line) => {
      const value = vals[line.id];
      if (pending && mode === "update") {
        return {
          lineId: line.id,
          forOrderQty: value?.expectFor ?? line.forOrderQty,
          excessQty: value?.expectEx ?? line.excessQty,
          warehouseId: value?.warehouseId || line.warehouseId,
        };
      }
      return {
        lineId: line.id,
        actualForOrder: value?.forOrder ?? line.actualForOrder ?? line.forOrderQty,
        actualExcess: value?.excess ?? line.actualExcess ?? line.excessQty,
        warehouseId: value?.warehouseId || line.warehouseId,
        forOrderQty: value?.expectFor ?? line.forOrderQty,
        excessQty: value?.expectEx ?? line.excessQty,
      };
    });
  }

  return (
    <div>
      <PageHeader
        title={ticket.ticketNo}
        desc={
          ticket.orderNo
            ? `销售单 ${ticket.orderNo} · 业务员 ${salesName}`
            : packTicket
              ? `${ticket.createdBy} 于 ${fmtTime(ticket.createdAt)} 开单`
              : "配件入库"
        }
        extra={
          <>
            <Tag value={ticket.status} label={INBOUND_STATUS_LABEL[ticket.status]} />
            {ticket.woId ? <Link className="btn" href={`/production/${ticket.woId}`}>生产单</Link> : null}
            {ticket.orderId ? <Link className="btn" href={`/orders/${ticket.orderId}`}>销售单</Link> : null}
            <Link className="btn" href="/warehouse/inbound">
              返回
            </Link>
          </>
        }
      />
      <div className="hint">
        {packViewOnly
          ? "包装入库单仅供查看。本单应收与超额应收在安排包装时已确定，如需调整请回销售单重新安排包装。"
          : pending
            ? packTicket
              ? "确认入库时填写实收；应收数量以安排包装为准，一般不必改。实收少于应收时请填写原因。"
              : "可先改应收数量并保存；确认入库后数量进入本单可出货池或公共库存。"
            : done
              ? "已确认仍可改实收数量（会冲回原入账再按新数量入账）。若本单池已出库，需先改出库单。"
              : "已拒收的入库单不能再改。"}
      </div>
      <div className="card">
        <div className="card-hd">{packTicket ? "入库产品" : "入库明细"}</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{packTicket ? "产品" : "物料"}</th>
                <th>{packTicket ? "颜色" : "规格"}</th>
                <th className="num">本单应收</th>
                <th className="num">超额应收</th>
                <th className="num">本单实收</th>
                <th className="num">超额实收</th>
                <th>入库仓库</th>
              </tr>
            </thead>
            <tbody>
              {ticket.lines.map((line) => {
                const value = vals[line.id] || {
                  expectFor: line.forOrderQty,
                  expectEx: line.excessQty,
                  forOrder: line.actualForOrder ?? line.forOrderQty,
                  excess: line.actualExcess ?? line.excessQty,
                  warehouseId: line.warehouseId,
                };
                return (
                  <tr key={line.id}>
                    <td>{line.name}</td>
                    <td>{line.spec || "—"}</td>
                    <td className="num">
                      {editable && pending && !packTicket ? (
                        <input
                          className="qty-input"
                          style={{ width: 80, marginLeft: "auto" }}
                          type="number"
                          min={0}
                          value={value.expectFor}
                          onChange={(event) =>
                            setVals({ ...vals, [line.id]: { ...value, expectFor: Number(event.target.value) } })
                          }
                        />
                      ) : (
                        line.forOrderQty
                      )}
                    </td>
                    <td className="num">
                      {editable && pending && !packTicket ? (
                        <input
                          className="qty-input"
                          style={{ width: 80, marginLeft: "auto" }}
                          type="number"
                          min={0}
                          value={value.expectEx}
                          onChange={(event) =>
                            setVals({ ...vals, [line.id]: { ...value, expectEx: Number(event.target.value) } })
                          }
                        />
                      ) : (
                        line.excessQty
                      )}
                    </td>
                    <td className="num">
                      {editable && (pending || done) && canWarehouse ? (
                        <input
                          className="qty-input"
                          style={{ width: 80, marginLeft: "auto" }}
                          type="number"
                          min={0}
                          value={value.forOrder}
                          data-testid={`in-for-${line.id}`}
                          onChange={(event) => setVals({ ...vals, [line.id]: { ...value, forOrder: Number(event.target.value) } })}
                        />
                      ) : (
                        line.actualForOrder ?? (pending ? "—" : "—")
                      )}
                    </td>
                    <td className="num">
                      {editable && (pending || done) && canWarehouse ? (
                        <input
                          className="qty-input"
                          style={{ width: 80, marginLeft: "auto" }}
                          type="number"
                          min={0}
                          value={value.excess}
                          data-testid={`in-ex-${line.id}`}
                          onChange={(event) => setVals({ ...vals, [line.id]: { ...value, excess: Number(event.target.value) } })}
                        />
                      ) : (
                        line.actualExcess ?? "—"
                      )}
                    </td>
                    <td>
                      {editable ? (
                        <select value={value.warehouseId} onChange={(event) => setVals({ ...vals, [line.id]: { ...value, warehouseId: event.target.value } })}>
                          {whOf(line).map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        state.warehouses.find((item) => item.id === line.warehouseId)?.name
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {editable ? (
          <div className="card-bd">
            <label className="field">
              <span>{pending ? "短收原因（确认时实收少于应收必填）" : "修改说明（实收少于应收时必填）"}</span>
              <textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            <div className="action-bar" style={{ marginTop: 12 }}>
              {pending && canWarehouse ? (
                <button className="btn btn-danger" type="button" onClick={() => setRejecting(true)}>
                  整单拒收
                </button>
              ) : null}
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={async () => {
                  const lines = linePayload("update");
                  if (pending) {
                    await act("inbound.update", { id: ticket.id, lines, reason }, "入库单已保存");
                    setLoaded("");
                    return;
                  }
                  if (lines.some((line) => !Number.isInteger(line.actualForOrder) || !Number.isInteger(line.actualExcess))) {
                    return notify("实收须为整数");
                  }
                  await act("inbound.update", { id: ticket.id, lines, reason }, "入库单已修改");
                  setLoaded("");
                }}
              >
                保存修改
              </button>
              {pending && canWarehouse ? (
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busy}
                  data-testid="confirm-inbound"
                  onClick={async () => {
                    const expectLines = linePayload("update");
                    const saved = await act("inbound.update", { id: ticket.id, lines: expectLines, reason });
                    if (!saved.ok) return;
                    const lines = linePayload("confirm");
                    if (lines.some((line) => !Number.isInteger(line.actualForOrder) || !Number.isInteger(line.actualExcess))) {
                      return notify("实收须为整数");
                    }
                    await act("inbound.confirm", { id: ticket.id, lines, reason }, "入库已确认");
                    setLoaded("");
                  }}
                >
                  确认入库
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="card-bd muted">
            {ticket.confirmedBy ? `${ticket.confirmedBy} 于 ${fmtTime(ticket.confirmedAt)} 处理` : null}
            {ticket.reason ? ` · ${ticket.reason}` : null}
          </div>
        )}
      </div>
      {rejecting ? (
        <ReasonDialog
          title="拒收入库"
          label="拒收原因"
          confirmText="确认拒收"
          danger
          onClose={() => setRejecting(false)}
          onConfirm={async (text) => {
            const tip = packTicket ? "已拒收，请三楼重新安排包装入库" : "已拒收，机器房可重新报完工";
            const done = await act("inbound.reject", { id: ticket.id, reason: text }, tip);
            if (done.ok) setRejecting(false);
          }}
        />
      ) : null}
    </div>
  );
}

export function OutboundPage() {
  const { state } = useStore();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [requestPage, setRequestPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  if (!state) return null;
  const data = state;
  function outboundHit(ticket: (typeof data.outbounds)[number]) {
    const order = data.orders.find((item) => item.id === ticket.orderId);
    if (!textHit(ticket.ticketNo, queryOf(values, "ticketNo"))) return false;
    if (!textHit(ticket.orderNo, queryOf(values, "orderNo"))) return false;
    if (!textHit(order?.creatorName || ticket.requestedByName || "", queryOf(values, "sales"))) return false;
    if (!textHit(ticket.customerName, queryOf(values, "customer"))) return false;
    if (!textHit(order?.contact, queryOf(values, "phone"))) return false;
    if (!textHit(ticket.address || order?.address, queryOf(values, "address"))) return false;
    if (values.status && ticket.status !== values.status) return false;
    if (!dateHit(ticket.confirmedAt || ticket.requestedAt, values.from || "", values.to || "")) return false;
    return true;
  }
  const requests = state.outbounds.filter((ticket) => ticket.status === "requested" && outboundHit(ticket));
  const history = state.outbounds.filter((ticket) => ticket.status !== "requested" && outboundHit(ticket));
  const requestView = pageOf(requests, requestPage);
  const historyView = pageOf(history, historyPage);
  const canConfirm = can(state.me.activeRole, ["warehouse"]);
  const missed = filtering(values);

  return (
    <div>
      <PageHeader title="出库送货" desc="销售提交发货申请后，仓库按申请数量确认出库。确认后才扣减占用和本单池；不能超过订单需求与可出库存。" />
      <FilterPanel
        idPrefix="out"
        fields={[
          { type: "text", key: "ticketNo", label: "出库单", placeholder: "请输入出库单号" },
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          {
            type: "text",
            key: "sales",
            label: "业务员",
            placeholder: "请选择或输入",
            options: unique(state.orders.map((order) => order.creatorName).filter(Boolean)),
          },
          { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名或电话", options: unique(state.orders.map((order) => order.customerName)) },
          { type: "text", key: "phone", label: "电话号码", placeholder: "请输入电话" },
          { type: "select", key: "status", label: "送货状态", options: Object.entries(OUTBOUND_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
          { type: "dates", from: "from", to: "to", label: "日期" },
          { type: "text", key: "address", label: "送货地址", placeholder: "请输入送货地址" },
        ]}
        values={values}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }));
          setRequestPage(1);
          setHistoryPage(1);
        }}
        onClear={() => {
          setValues({});
          setRequestPage(1);
          setHistoryPage(1);
        }}
      />
      <div className="card">
        <div className="card-hd">待确认的发货申请</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>出库单</th>
                <th>销售单</th>
                <th>业务员</th>
                <th>客户</th>
                <th className="num">箱数</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {requestView.slice.map((ticket) => {
                const order = state.orders.find((item) => item.id === ticket.orderId);
                return (
                  <tr key={ticket.id} className="click" {...rowClick(() => router.push(`/warehouse/outbound/${ticket.id}`))}>
                    <td className="strong">{ticket.ticketNo}</td>
                    <td>
                      <Link href={`/orders/${ticket.orderId}`} onClick={(event) => event.stopPropagation()}>
                        {ticket.orderNo}
                      </Link>
                    </td>
                    <td>{order?.creatorName || ticket.requestedByName}</td>
                    <td>{ticket.customerName}</td>
                    <td className="num">{ticket.lines.reduce((sum, line) => sum + line.qty, 0)}</td>
                    <td className="links" onClick={(event) => event.stopPropagation()}>
                      <Link href={`/warehouse/outbound/${ticket.id}`}>编辑</Link>
                      {canConfirm ? (
                        <Link className="btn btn-sm btn-primary" href={`/orders/${ticket.orderId}#ship`}>
                          去出库
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {requestView.total === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">{missed ? "没有匹配的单号" : "没有待确认的申请"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={requestView.total} page={requestView.current} pages={requestView.pages} onPage={setRequestPage} />
      </div>
      <div className="card">
        <div className="card-hd">出库记录</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>出库单</th>
                <th>销售单</th>
                <th>业务员</th>
                <th>状态</th>
                <th className="num">箱数</th>
                <th>确认人</th>
                <th>时间</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {historyView.slice.map((ticket) => {
                const order = state.orders.find((item) => item.id === ticket.orderId);
                return (
                  <tr key={ticket.id} className="click" {...rowClick(() => router.push(`/warehouse/outbound/${ticket.id}`))}>
                    <td>{ticket.ticketNo}</td>
                    <td>
                      <Link href={`/orders/${ticket.orderId}`} onClick={(event) => event.stopPropagation()}>
                        {ticket.orderNo}
                      </Link>
                    </td>
                    <td>{order?.creatorName || ticket.requestedByName}</td>
                    <td>
                      <Tag value={ticket.status} label={OUTBOUND_STATUS_LABEL[ticket.status]} />
                    </td>
                    <td className="num">{ticket.lines.reduce((sum, line) => sum + line.qty, 0)}</td>
                    <td>{ticket.confirmedByName || "—"}</td>
                    <td>{fmtTime(ticket.confirmedAt || ticket.requestedAt)}</td>
                    <td>
                      <Link href={`/warehouse/outbound/${ticket.id}`} onClick={(event) => event.stopPropagation()}>
                        {ticket.status === "shipped" ? "编辑" : "查看"}
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {historyView.total === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty">{missed ? "没有匹配的单号" : "还没有出库记录"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={historyView.total} page={historyView.current} pages={historyView.pages} onPage={setHistoryPage} />
      </div>
    </div>
  );
}

export function StockPage() {
  const { state, act, busy, notify } = useStore();
  const [stockFilter, setStockFilter] = useState<Record<string, string>>({});
  const [poolFilter, setPoolFilter] = useState<Record<string, string>>({});
  const [ledgerFilter, setLedgerFilter] = useState<Record<string, string>>({});
  const [variantPage, setVariantPage] = useState(1);
  const [poolPage, setPoolPage] = useState(1);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [editing, setEditing] = useState<{ variantId: string; field: "onHand" | "stockLower"; value: string } | null>(null);
  if (!state) return null;
  const role = state.me.activeRole;
  const canView = role === "sales" || role === "packaging" || role === "warehouse" || role === "admin";
  if (!canView) {
    return <PageHeader title="库存查询" desc="库存查询只对业务、包装和仓库开放。" />;
  }
  const canEdit = can(role, ["warehouse"]);
  const finishedWh = state.warehouses.filter((item) => item.kind === "finished");
  // 本单入库在 orderPool，不进公共 onHand；汇总后与占用一起显示在仓库库存里
  const poolByVariant = new Map<string, number>();
  for (const order of state.orders) {
    for (const line of order.lines) {
      if (line.orderPool <= 0) continue;
      poolByVariant.set(line.variantId, (poolByVariant.get(line.variantId) || 0) + line.orderPool);
    }
  }
  const variantRows = state.products.flatMap((product) =>
    product.variants.map((variant) => {
      const stock = state.stocks.find((item) => item.itemType === "variant" && item.itemId === variant.id && item.warehouseId === product.warehouseId);
      const onHand = stock?.onHand || 0;
      const reserved = stock?.reserved || 0;
      const orderPool = poolByVariant.get(variant.id) || 0;
      const warehouseQty = onHand + orderPool;
      const occupied = reserved + orderPool;
      const avail = onHand - reserved;
      return { product, variant, stock, warehouseId: product.warehouseId, onHand, reserved, orderPool, warehouseQty, occupied, avail };
    }),
  ).filter((row) => {
    if (!textHit(row.product.sku, queryOf(stockFilter, "sku"))) return false;
    if (!textHit(row.product.name, queryOf(stockFilter, "name"))) return false;
    if (!textHit(row.variant.color, queryOf(stockFilter, "color"))) return false;
    if (stockFilter.warehouseId && row.warehouseId !== stockFilter.warehouseId) return false;
    if (stockFilter.stock === "low" && !(row.warehouseQty < row.variant.stockLower)) return false;
    if (stockFilter.stock === "has" && row.warehouseQty <= 0) return false;
    if (stockFilter.stock === "empty" && row.warehouseQty !== 0) return false;
    if (stockFilter.stock === "occupied" && row.occupied <= 0) return false;
    return true;
  });
  const pools = state.orders.flatMap((order) =>
    order.lines
      .filter((line) => line.orderPool > 0 && textHit(order.orderNo, queryOf(poolFilter, "orderNo")) && textHit(order.customerName, queryOf(poolFilter, "customer")) && textHit(`${line.sku} ${line.productName}`, queryOf(poolFilter, "product")) && textHit(line.color, queryOf(poolFilter, "color")))
      .map((line) => ({ order, line })),
  );
  const ledgerRows = state.ledger
    .filter((entry) => entry.itemType === "variant")
    .map((entry) => ({ entry, view: ledgerViewOf(entry, state) }))
    .filter(({ entry, view }) => {
      const q = queryOf(ledgerFilter, "note");
      if (q && !textHit(entry.note, q) && !textHit(view.reason, q) && !textHit(view.orderNo, q) && !textHit(view.salesName, q) && !textHit(view.productName, q)) return false;
      return dateHit(entry.at, ledgerFilter.from || "", ledgerFilter.to || "");
    });
  const variantView = pageOf(variantRows, variantPage);
  const poolView = pageOf(pools, poolPage);
  const ledgerView = pageOf(ledgerRows, ledgerPage);

  function startEdit(variantId: string, field: "onHand" | "stockLower", current: number) {
    setEditing({ variantId, field, value: String(current) });
  }

  function cancelEdit() {
    setEditing(null);
  }

  async function saveEdit(warehouseId: string, current: { onHand: number; stockLower: number }) {
    if (!editing) return;
    const { variantId, field, value } = editing;
    if (!/^\d+$/.test(value)) {
      notify(field === "onHand" ? "成品库存请输入非负整数" : "下限请输入非负整数");
      return;
    }
    const next = Number(value);
    if (field === "onHand" && next === current.onHand) {
      setEditing(null);
      return;
    }
    if (field === "stockLower" && next === current.stockLower) {
      setEditing(null);
      return;
    }
    const payload = field === "onHand" ? { variantId, warehouseId, onHand: next } : { variantId, warehouseId, stockLower: next };
    const done = await act("stock.setFinished", payload, field === "onHand" ? "成品库存已更新" : "库存下限已更新");
    if (done.ok) setEditing(null);
  }

  return (
    <div>
      <PageHeader
        title="库存查询"
        desc="仓库库存含公共库存与本单已入库；占用含订单预留和本单池；可用 = 公共库存 − 预留。点「改」只改公共库存。"
      />
      <div className="card">
        <div className="card-hd">成品</div>
        <FilterPanel
          plain
          idPrefix="fg-stock"
          fields={[
            { type: "text", key: "sku", label: "货号", placeholder: "请输入货号" },
            { type: "text", key: "name", label: "名称", placeholder: "请选择或输入", options: unique(state.products.map((item) => item.name)) },
            { type: "text", key: "color", label: "颜色", placeholder: "请选择或输入", options: unique(state.products.flatMap((item) => item.variants.map((variant) => variant.color))) },
            { type: "select", key: "warehouseId", label: "仓库", options: finishedWh.map((item) => ({ value: item.id, label: item.name })) },
            {
              type: "select",
              key: "stock",
              label: "库存",
              options: [
                { value: "low", label: "低于下限" },
                { value: "has", label: "有库存" },
                { value: "occupied", label: "有占用" },
                { value: "empty", label: "无库存" },
              ],
            },
          ]}
          values={stockFilter}
          onChange={(key, value) => {
            setStockFilter((current) => ({ ...current, [key]: value }));
            setVariantPage(1);
          }}
          onClear={() => {
            setStockFilter({});
            setVariantPage(1);
          }}
        />
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>货号</th>
                <th>名称</th>
                <th>颜色</th>
                <th>仓库</th>
                <th className="num" title="公共库存 + 本单已入库">仓库库存</th>
                <th className="num" title="订单预留 + 本单池，不可手改">占用数量</th>
                <th className="num" title="公共库存 − 预留">可用数量</th>
                <th className="num">下限</th>
              </tr>
            </thead>
            <tbody>
              {variantView.slice.map((row) => {
                const { product, variant, warehouseId, onHand, reserved, orderPool, warehouseQty, occupied } = row;
                const editingOnHand = editing?.variantId === variant.id && editing.field === "onHand";
                const editingLower = editing?.variantId === variant.id && editing.field === "stockLower";
                const shownOnHand = editingOnHand ? Number(editing.value || 0) : onHand;
                const shownWarehouse = shownOnHand + orderPool;
                const avail = shownOnHand - reserved;
                const lower = editingLower ? Number(editing.value || 0) : variant.stockLower;
                const lowStock = warehouseQty < variant.stockLower;
                return (
                  <tr key={variant.id} className={lowStock ? "stock-low" : undefined}>
                    <td>{product.sku}</td>
                    <td>{product.name}</td>
                    <td>{variant.color}</td>
                    <td>{state.warehouses.find((item) => item.id === warehouseId)?.name}</td>
                    <td className="num" title={orderPool > 0 ? `公共 ${onHand} + 本单池 ${orderPool}` : "公共库存"}>
                      {editingOnHand ? (
                        <span className="stock-edit-row">
                          <input
                            className="qty-input"
                            inputMode="numeric"
                            autoFocus
                            aria-label={`${product.sku} ${variant.color}公共库存`}
                            disabled={busy}
                            value={editing.value}
                            onChange={(event) => setEditing({ ...editing, value: event.target.value.replace(/[^\d]/g, "") })}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") saveEdit(warehouseId, { onHand, stockLower: variant.stockLower });
                              if (event.key === "Escape") cancelEdit();
                            }}
                          />
                          <button className="stock-ok" type="button" disabled={busy} onClick={() => saveEdit(warehouseId, { onHand, stockLower: variant.stockLower })}>
                            保存
                          </button>
                          <button className="stock-cancel" type="button" disabled={busy} onClick={cancelEdit}>
                            取消
                          </button>
                        </span>
                      ) : (
                        <span className="stock-cell">
                          <span className="stock-val">{shownWarehouse}</span>
                          {canEdit ? (
                            <button
                              className="stock-edit-btn"
                              type="button"
                              disabled={busy}
                              title="只改公共库存；本单池随订单出入库变化"
                              onClick={() => startEdit(variant.id, "onHand", onHand)}
                            >
                              改
                            </button>
                          ) : null}
                        </span>
                      )}
                    </td>
                    <td className={occupied > 0 ? "num mz-mid" : "num"} title={orderPool > 0 ? `预留 ${reserved} + 本单池 ${orderPool}` : "订单预留"}>
                      <span className="stock-val">{occupied}</span>
                    </td>
                    <td className={avail < lower ? "num low" : "num"} title="公共库存 − 预留">
                      <span className="stock-val">{avail}</span>
                    </td>
                    <td className="num">
                      {editingLower ? (
                        <span className="stock-edit-row">
                          <input
                            className="qty-input"
                            inputMode="numeric"
                            autoFocus
                            aria-label={`${product.sku} ${variant.color}下限`}
                            disabled={busy}
                            value={editing.value}
                            onChange={(event) => setEditing({ ...editing, value: event.target.value.replace(/[^\d]/g, "") })}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") saveEdit(warehouseId, { onHand, stockLower: variant.stockLower });
                              if (event.key === "Escape") cancelEdit();
                            }}
                          />
                          <button className="stock-ok" type="button" disabled={busy} onClick={() => saveEdit(warehouseId, { onHand, stockLower: variant.stockLower })}>
                            保存
                          </button>
                          <button className="stock-cancel" type="button" disabled={busy} onClick={cancelEdit}>
                            取消
                          </button>
                        </span>
                      ) : (
                        <span className="stock-cell">
                          <span className="stock-val">{variant.stockLower}</span>
                          {canEdit ? (
                            <button className="stock-edit-btn" type="button" disabled={busy} onClick={() => startEdit(variant.id, "stockLower", variant.stockLower)}>
                              改
                            </button>
                          ) : null}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {variantView.total === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty">{filtering(stockFilter) ? "没有符合条件的成品库存" : "还没有成品"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={variantView.total} page={variantView.current} pages={variantView.pages} onPage={setVariantPage} />
      </div>
      <div className="card">
        <div className="card-hd">本单可出货池</div>
        <FilterPanel
          plain
          idPrefix="pool"
          fields={[
            { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
            { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名" },
            { type: "text", key: "product", label: "产品", placeholder: "请输入产品" },
            { type: "text", key: "color", label: "颜色", placeholder: "请输入颜色" },
          ]}
          values={poolFilter}
          onChange={(key, value) => {
            setPoolFilter((current) => ({ ...current, [key]: value }));
            setPoolPage(1);
          }}
          onClear={() => {
            setPoolFilter({});
            setPoolPage(1);
          }}
        />
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>销售单</th>
                <th>客户</th>
                <th>产品</th>
                <th>颜色</th>
                <th className="num">池内(箱)</th>
              </tr>
            </thead>
            <tbody>
              {poolView.slice.map(({ order, line }) => (
                <tr key={line.id}>
                  <td>
                    <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                  </td>
                  <td>{order.customerName}</td>
                  <td>
                    {line.sku} {line.productName}
                  </td>
                  <td>{line.color}</td>
                  <td className="num">{line.orderPool}</td>
                </tr>
              ))}
              {poolView.total === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty">{filtering(poolFilter) ? "没有符合条件的本单池" : "现在没有本单池。生产入库的本单份额会出现在这里。"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={poolView.total} page={poolView.current} pages={poolView.pages} onPage={setPoolPage} />
      </div>
      <div className="card">
        <div className="card-hd">
          <span>库存流水</span>
        </div>
        <FilterPanel
          plain
          idPrefix="ledger"
          fields={[
            { type: "text", key: "note", label: "单号 / 原因 / 产品", placeholder: "请输入关键词" },
            { type: "dates", from: "from", to: "to", label: "日期" },
          ]}
          values={ledgerFilter}
          onChange={(key, value) => {
            setLedgerFilter((current) => ({ ...current, [key]: value }));
            setLedgerPage(1);
          }}
          onClear={() => {
            setLedgerFilter({});
            setLedgerPage(1);
          }}
        />
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>订单</th>
                <th>业务员</th>
                <th>产品名称</th>
                <th className="num">出/入库数量</th>
                <th>原因</th>
              </tr>
            </thead>
            <tbody>
              {ledgerView.slice.map(({ entry, view }) => (
                <tr key={entry.id}>
                  <td>{fmtTime(entry.at)}</td>
                  <td>{LEDGER_LABEL[entry.type] || entry.type}</td>
                  <td>
                    {view.orderId ? (
                      <Link href={`/orders/${view.orderId}`}>{view.orderNo}</Link>
                    ) : (
                      view.orderNo
                    )}
                  </td>
                  <td>{view.salesName}</td>
                  <td>{view.productName}</td>
                  <td className="num">{fmtQty(view.qty)}</td>
                  <td className="ledger-reason" title={view.reason}>
                    {view.reason}
                  </td>
                </tr>
              ))}
              {ledgerView.total === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">{filtering(ledgerFilter) ? "没有符合条件的流水" : "还没有库存流水"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={ledgerView.total} page={ledgerView.current} pages={ledgerView.pages} onPage={setLedgerPage} />
      </div>
    </div>
  );
}

type HoldRow = { order: SalesOrder; line: OrderLine; uncovered: number; avail: number };

export function ReservationsPage() {
  const { state, act, busy, notify } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [transfer, setTransfer] = useState<null | HoldRow>(null);
  const [fromStock, setFromStock] = useState<null | HoldRow>(null);
  const [qty, setQty] = useState("");
  const [targetKey, setTargetKey] = useState("");
  const [targetQuery, setTargetQuery] = useState("");

  if (!state) return null;
  const role = state.me.activeRole;
  const canMove = can(role, ["sales", "warehouse"]);

  const rows: HoldRow[] = state.orders.flatMap((order) => {
    if (!isOrderUnfinished(order)) return [];
    return order.lines
      .map((line) => {
        const uncovered = lineUncovered(line, openForOrderQty(state.workOrders, order.id, line.id));
        const avail = variantAvail(state.stocks, line.variantId, line.warehouseId);
        return { order, line, uncovered, avail };
      })
      .filter(({ line, uncovered }) => line.reservedRemaining > 0 || line.orderPool > 0 || uncovered > 0)
      .filter(
        ({ order, line }) =>
          textHit(order.orderNo, queryOf(values, "orderNo")) &&
          textHit(order.customerName, queryOf(values, "customer")) &&
          textHit(`${line.sku} ${line.productName}`, queryOf(values, "product")) &&
          textHit(line.color, queryOf(values, "color")),
      )
      .filter(({ line, uncovered, avail }) => {
        if (values.scope === "transfer") return line.reservedRemaining + line.orderPool > 0;
        if (values.scope === "restock") return uncovered > 0 && avail > 0;
        return true;
      });
  });
  const view = pageOf(rows, page);

  function openTransfer(row: HoldRow) {
    const movable = row.line.reservedRemaining + row.line.orderPool;
    setTransfer(row);
    setFromStock(null);
    setQty(String(Math.min(movable, 1) || movable));
    setTargetKey("");
    setTargetQuery("");
  }

  function openFromStock(row: HoldRow) {
    setFromStock(row);
    setTransfer(null);
    setQty(String(Math.min(row.uncovered, row.avail, 1) || Math.min(row.uncovered, row.avail)));
    setTargetKey(`${row.order.id}|${row.line.id}`);
    setTargetQuery("");
  }

  function closeDialogs() {
    setTransfer(null);
    setFromStock(null);
    setQty("");
    setTargetKey("");
    setTargetQuery("");
  }

  const transferTargets: VariantNeedHit[] = transfer
    ? ordersNeedingVariant(state.orders, state.workOrders, transfer.line.variantId, transfer.line.warehouseId, transfer.line.id).filter(
        (hit) =>
          !targetQuery.trim() ||
          `${hit.orderNo} ${hit.customerName} ${hit.color}`.toLowerCase().includes(targetQuery.trim().toLowerCase()),
      )
    : [];

  const stockTargets: VariantNeedHit[] = fromStock
    ? ordersNeedingVariant(state.orders, state.workOrders, fromStock.line.variantId, fromStock.line.warehouseId).filter(
        (hit) =>
          !targetQuery.trim() ||
          `${hit.orderNo} ${hit.customerName} ${hit.color}`.toLowerCase().includes(targetQuery.trim().toLowerCase()),
      )
    : [];

  async function confirmTransfer() {
    if (!transfer) return;
    const n = Number(qty);
    if (!Number.isInteger(n) || n <= 0) return notify("请填写大于 0 的整数箱数");
    const [orderId, lineId] = targetKey.split("|");
    if (!orderId || !lineId) return notify("请选择目标订单");
    const hit = transferTargets.find((item) => item.orderId === orderId && item.lineId === lineId);
    if (!hit) return notify("目标订单无效");
    const movable = transfer.line.reservedRemaining + transfer.line.orderPool;
    if (n > movable) return notify(`源单可调度只有 ${movable} 箱（占用 ${transfer.line.reservedRemaining} + 本单池 ${transfer.line.orderPool}）`);
    if (n > hit.need) return notify(`目标最多还能接收 ${hit.need} 箱`);
    const done = await act(
      "reservation.transfer",
      {
        sourceOrderId: transfer.order.id,
        sourceLineId: transfer.line.id,
        targetOrderId: orderId,
        targetLineId: lineId,
        qty: n,
      },
      `已调度 ${n} 箱到 ${hit.orderNo}`,
    );
    if (done.ok) closeDialogs();
  }

  async function confirmFromStock() {
    if (!fromStock) return;
    const n = Number(qty);
    if (!Number.isInteger(n) || n <= 0) return notify("请填写大于 0 的整数箱数");
    const [orderId, lineId] = targetKey.split("|");
    if (!orderId || !lineId) return notify("请选择目标订单");
    const hit = stockTargets.find((item) => item.orderId === orderId && item.lineId === lineId);
    if (!hit) return notify("目标订单无效");
    const avail = variantAvail(state.stocks, fromStock.line.variantId, fromStock.line.warehouseId);
    if (n > avail) return notify(`公共可用只有 ${avail} 箱`);
    if (n > hit.need) return notify(`目标最多还能占用 ${hit.need} 箱`);
    const done = await act(
      "reservation.fromStock",
      { orderId, lineId, qty: n },
      `已从公共库存占用 ${n} 箱到 ${hit.orderNo}`,
    );
    if (done.ok) closeDialogs();
  }

  return (
    <div>
      <PageHeader
        title="占用中"
        desc="可把慢单的占用或已包装本单池调度给急单（实物数量不变，只改订单归属）；公共可用库存也可占用到缺货单。调度后两边订单状态会一起更新。"
        extra={canMove ? <span className="muted">销售 / 仓库可调度</span> : null}
      />
      <FilterPanel
        idPrefix="hold"
        fields={[
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名" },
          { type: "text", key: "product", label: "产品", placeholder: "请输入产品" },
          { type: "text", key: "color", label: "颜色", placeholder: "请输入颜色" },
          {
            type: "select",
            key: "scope",
            label: "范围",
            options: [
              { value: "transfer", label: "仅可跨单调度" },
              { value: "restock", label: "仅缺货可回补" },
            ],
          },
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
                <th>销售单</th>
                <th>客户</th>
                <th>产品</th>
                <th>颜色</th>
                <th>仓库</th>
                <th className="num">需求</th>
                <th className="num">占用剩余</th>
                <th className="num">本单池</th>
                <th className="num">缺货</th>
                <th className="num">已送</th>
                <th>状态</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((row) => {
                const { order, line, uncovered, avail } = row;
                const movable = line.reservedRemaining + line.orderPool;
                return (
                  <tr key={`${order.id}-${line.id}`} className={uncovered > 0 ? "row-ready" : undefined}>
                    <td>
                      <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                    </td>
                    <td>{order.customerName}</td>
                    <td>
                      {line.sku} {line.productName}
                    </td>
                    <td>{line.color}</td>
                    <td>{state.warehouses.find((item) => item.id === line.warehouseId)?.name}</td>
                    <td className="num">{line.boxCount}</td>
                    <td className="num">{line.reservedRemaining}</td>
                    <td className="num">{line.orderPool}</td>
                    <td className={uncovered > 0 ? "num mz-bad" : "num"}>{uncovered}</td>
                    <td className="num">{line.deliveredQty}</td>
                    <td>
                      <Tag value={order.status} label={ORDER_STATUS_LABEL[order.status]} />
                      {uncovered > 0 ? <span className="mz-bad"> · 缺货</span> : null}
                    </td>
                    <td>
                      {canMove && movable > 0 ? (
                        <button className="btn btn-sm" type="button" onClick={() => openTransfer(row)}>
                          调度
                        </button>
                      ) : null}{" "}
                      {canMove && uncovered > 0 && avail > 0 ? (
                        <button className="btn btn-sm btn-primary" type="button" onClick={() => openFromStock(row)}>
                          从库存占用
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={12}>
                    <div className="empty">{filtering(values) ? "没有符合条件的记录" : "当前没有占用或缺货行"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>

      {transfer ? (
        <Modal title="调度到其他订单" onClose={closeDialogs} wide>
          <p className="hint" style={{ marginTop: 0 }}>
            源：{transfer.order.orderNo} · {transfer.line.sku} {transfer.line.color} · 可调度{" "}
            {transfer.line.reservedRemaining + transfer.line.orderPool} 箱（占用 {transfer.line.reservedRemaining} + 本单池{" "}
            {transfer.line.orderPool}）。先扣占用再扣本单池；包装实物数量不变，只改订单归属，两边状态会同步更新。
          </p>
          <label className="field">
            <span>调度箱数</span>
            <input className="qty-input" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value.replace(/[^\d]/g, ""))} />
          </label>
          <label className="field">
            <span>搜索目标订单</span>
            <input value={targetQuery} placeholder="单号或客户" onChange={(event) => setTargetQuery(event.target.value)} />
          </label>
          <div className="table-wrap" style={{ maxHeight: 280, overflow: "auto", marginTop: 8 }}>
            <table className="sheet">
              <thead>
                <tr>
                  <th></th>
                  <th>销售单</th>
                  <th>客户</th>
                  <th>颜色</th>
                  <th className="num">缺货</th>
                </tr>
              </thead>
              <tbody>
                {transferTargets.map((hit) => {
                  const key = `${hit.orderId}|${hit.lineId}`;
                  return (
                    <tr key={key} className={targetKey === key ? "row-ready" : undefined}>
                      <td>
                        <input type="radio" name="transfer-target" checked={targetKey === key} onChange={() => setTargetKey(key)} />
                      </td>
                      <td>{hit.orderNo}</td>
                      <td>{hit.customerName}</td>
                      <td>{hit.color}</td>
                      <td className="num">{hit.need}</td>
                    </tr>
                  );
                })}
                {transferTargets.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty">没有其他缺该产品的未发货订单</div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={closeDialogs}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirmTransfer()}>
              确认调度
            </button>
          </div>
        </Modal>
      ) : null}

      {fromStock ? (
        <Modal title="从公共库存占用" onClose={closeDialogs} wide>
          <p className="hint" style={{ marginTop: 0 }}>
            {fromStock.line.sku} {fromStock.line.color} · 公共可用{" "}
            {variantAvail(state.stocks, fromStock.line.variantId, fromStock.line.warehouseId)} 箱。可占用到任意仍缺该品的未发货订单。
          </p>
          <label className="field">
            <span>占用箱数</span>
            <input className="qty-input" inputMode="numeric" value={qty} onChange={(event) => setQty(event.target.value.replace(/[^\d]/g, ""))} />
          </label>
          <label className="field">
            <span>搜索目标订单</span>
            <input value={targetQuery} placeholder="单号或客户" onChange={(event) => setTargetQuery(event.target.value)} />
          </label>
          <div className="table-wrap" style={{ maxHeight: 280, overflow: "auto", marginTop: 8 }}>
            <table className="sheet">
              <thead>
                <tr>
                  <th></th>
                  <th>销售单</th>
                  <th>客户</th>
                  <th>颜色</th>
                  <th className="num">缺货</th>
                </tr>
              </thead>
              <tbody>
                {stockTargets.map((hit) => {
                  const key = `${hit.orderId}|${hit.lineId}`;
                  return (
                    <tr key={key} className={targetKey === key ? "row-ready" : undefined}>
                      <td>
                        <input type="radio" name="stock-target" checked={targetKey === key} onChange={() => setTargetKey(key)} />
                      </td>
                      <td>{hit.orderNo}</td>
                      <td>{hit.customerName}</td>
                      <td>{hit.color}</td>
                      <td className="num">{hit.need}</td>
                    </tr>
                  );
                })}
                {stockTargets.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty">没有缺该产品的未发货订单</div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={closeDialogs}>
              取消
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirmFromStock()}>
              确认占用
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function OutboundDetail({ id }: { id: string }) {
  const { state, act, busy, notify } = useStore();
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState("");
  const [rejecting, setRejecting] = useState(false);

  const ticket = state?.outbounds.find((item) => item.id === id);

  useEffect(() => {
    setLoaded("");
  }, [id]);

  useEffect(() => {
    if (!ticket || loaded === ticket.id) return;
    const next: Record<string, string> = {};
    for (const line of ticket.lines) next[line.id] = String(line.qty);
    setQtys(next);
    setAddress(ticket.address || "");
    setNote(ticket.note || "");
    setLoaded(ticket.id);
  }, [ticket, loaded]);

  if (!state) return null;
  if (!ticket) return <PageHeader title="没有这张出库单" />;
  const order = state.orders.find((item) => item.id === ticket.orderId);
  const salesName = order?.creatorName || ticket.requestedByName || "—";
  const role = state.me.activeRole;
  const requested = ticket.status === "requested";
  const shipped = ticket.status === "shipped";
  const canEditRequested =
    requested &&
    (can(role, ["warehouse"]) || (can(role, ["sales"]) && order?.creatorId === state.me.id));
  const canEditShipped = shipped && can(role, ["warehouse"]);
  const editable = canEditRequested || canEditShipped;
  const boxes = ticket.lines.reduce((sum, line) => sum + (editable ? Number(qtys[line.id] || 0) : line.qty), 0);

  return (
    <div>
      <PageHeader
        title={ticket.ticketNo}
        desc={`${ticket.customerName} · 销售单 ${ticket.orderNo} · 业务员 ${salesName}`}
        extra={
          <>
            <Tag value={ticket.status} label={OUTBOUND_STATUS_LABEL[ticket.status]} />
            <Link className="btn" href={`/orders/${ticket.orderId}`}>
              销售单
            </Link>
            <Link className="btn" href="/warehouse/outbound">
              返回
            </Link>
          </>
        }
      />
      <div className="hint">
        {requested
          ? "按业务申请数量出库即可；待确认时可改数量、地址和备注。销售可撤回；确认后才扣库存。"
          : shipped
            ? "已出库仍可改数量（会冲回原出库再按新数量出库）。"
            : ticket.status === "cancelled"
              ? "销售已撤回，可在销售单重新申请发货。"
              : "已驳回的出库单不能修改。"}
      </div>
      <div className="card">
        <div className="card-bd meta">
          <div>
            <span>客户名称</span>
            <b>{ticket.customerName}</b>
          </div>
          <div>
            <span>业务员</span>
            <b>{salesName}</b>
          </div>
          <div>
            <span>销售单</span>
            <b>
              <Link href={`/orders/${ticket.orderId}`}>{ticket.orderNo}</Link>
            </b>
          </div>
          <div>
            <span>状态</span>
            <b>
              <Tag value={ticket.status} label={OUTBOUND_STATUS_LABEL[ticket.status]} />
            </b>
          </div>
          <div>
            <span>箱数</span>
            <b>{boxes}</b>
          </div>
          <div className="wide">
            <span>送货地址</span>
            {editable ? (
              <input value={address} onChange={(event) => setAddress(event.target.value)} />
            ) : (
              <b>{ticket.address || "—"}</b>
            )}
          </div>
          <div>
            <span>申请人</span>
            <b>
              {ticket.requestedByName} {fmtTime(ticket.requestedAt)}
            </b>
          </div>
          <div>
            <span>确认人</span>
            <b>{ticket.confirmedByName ? `${ticket.confirmedByName} ${fmtTime(ticket.confirmedAt)}` : "—"}</b>
          </div>
          <div className="wide">
            <span>{ticket.status === "rejected" ? "驳回理由" : "备注"}</span>
            {editable ? (
              <input value={note} onChange={(event) => setNote(event.target.value)} />
            ) : (
              <b>{ticket.note || "—"}</b>
            )}
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">出库明细</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>产品</th>
                <th>颜色</th>
                <th className="num">数量</th>
                <th>单位</th>
                <th className="num">占用</th>
                <th className="num">本单池</th>
              </tr>
            </thead>
            <tbody>
              {ticket.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.name}</td>
                  <td>{line.color}</td>
                  <td className="num">
                    {editable ? (
                      <input
                        className="qty-input"
                        style={{ width: 88, marginLeft: "auto" }}
                        inputMode="numeric"
                        value={qtys[line.id] ?? String(line.qty)}
                        onChange={(event) =>
                          setQtys((current) => ({ ...current, [line.id]: event.target.value.replace(/[^\d]/g, "") }))
                        }
                      />
                    ) : (
                      line.qty
                    )}
                  </td>
                  <td>{line.unit}</td>
                  <td className="num">{line.fromReserved ?? "—"}</td>
                  <td className="num">{line.fromPool ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {editable || (requested && can(role, ["sales"]) && (order?.creatorId === state.me.id || ticket.requestedBy === state.me.id)) ? (
          <div className="card-bd">
            <div className="action-bar">
              {requested && can(role, ["sales"]) && (order?.creatorId === state.me.id || ticket.requestedBy === state.me.id) ? (
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const done = await act("outbound.cancel", { id: ticket.id }, "已撤回发货申请");
                    if (done.ok) setLoaded("");
                  }}
                >
                  撤回申请
                </button>
              ) : null}
              {requested && can(role, ["warehouse"]) ? (
                <button className="btn btn-danger" type="button" onClick={() => setRejecting(true)}>
                  驳回
                </button>
              ) : null}
              {editable ? (
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const lines = ticket.lines.map((line) => ({
                      lineId: line.orderLineId,
                      qty: Number(qtys[line.id] || 0),
                    }));
                    if (lines.every((line) => line.qty <= 0)) return notify("请至少填写一行送货数量");
                    const done = await act(
                      "outbound.update",
                      { id: ticket.id, lines, address, note },
                      "出库单已保存",
                    );
                    if (done.ok) setLoaded("");
                  }}
                >
                  保存修改
                </button>
              ) : null}
              {requested && can(role, ["warehouse"]) ? (
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const lines = ticket.lines.map((line) => ({
                      lineId: line.orderLineId,
                      qty: Number(qtys[line.id] || 0),
                    }));
                    if (lines.every((line) => line.qty <= 0)) return notify("请至少填写一行送货数量");
                    const saved = await act("outbound.update", { id: ticket.id, lines, address, note });
                    if (!saved.ok) return;
                    await act("outbound.confirm", { id: ticket.id }, "已确认出库");
                    setLoaded("");
                  }}
                >
                  确认出库
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {rejecting ? (
        <ReasonDialog
          title="驳回发货申请"
          label="驳回原因"
          confirmText="确认驳回"
          danger
          onClose={() => setRejecting(false)}
          onConfirm={async (text) => {
            const done = await act("outbound.reject", { id: ticket.id, reason: text }, "已驳回发货申请");
            if (done.ok) setRejecting(false);
          }}
        />
      ) : null}
    </div>
  );
}
