"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { INBOUND_STATUS_LABEL, LEDGER_LABEL, ORDER_STATUS_LABEL, OUTBOUND_STATUS_LABEL, can, fmtTime, seesPartQty } from "@/lib/format";
import { dateHit, filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import type { InboundLine, LedgerEntry, Product, PublicState } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { PageHeader, ReasonDialog, Tag } from "./ui";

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

/** 库存流水展示：订单 / 业务员 / 产品 / 出入数量（兼容旧流水） */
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
  }

  return { orderId, orderNo, salesName, productName, qty };
}

function fmtQty(qty: number) {
  if (qty > 0) return `+${qty}`;
  return String(qty);
}

function blankPackLine(productId: string, variantId: string) {
  return { key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, productId, variantId, qty: "" };
}

function productGoods(products: Product[]) {
  return products.flatMap((product) =>
    product.variants.map((variant) => ({
      productId: product.id,
      variantId: variant.id,
      sku: product.sku,
      name: product.name,
      color: variant.color,
    })),
  );
}

function ProductSearch({
  products,
  productId,
  variantId,
  onPick,
}: {
  products: Product[];
  productId: string;
  variantId: string;
  onPick: (productId: string, variantId: string) => void;
}) {
  const goods = productGoods(products);
  const selected = goods.find((item) => item.productId === productId && item.variantId === variantId);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const matches = goods.filter((item) => !q || `${item.sku} ${item.name} ${item.color}`.toLowerCase().includes(q)).slice(0, 12);

  useEffect(() => {
    if (!open) return;
    function onDoc(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div className="goods-pick" ref={rootRef}>
      <input
        value={open ? query : selected ? `${selected.sku} ${selected.name}` : ""}
        placeholder="货号 / 名称 / 颜色"
        aria-label="搜索商品"
        onFocus={() => {
          setQuery("");
          setOpen(true);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "Enter" && matches[0]) {
            event.preventDefault();
            onPick(matches[0].productId, matches[0].variantId);
            setOpen(false);
          }
        }}
      />
      {open ? (
        <div className="goods-menu">
          {matches.length === 0 ? <div className="muted">没有匹配的商品</div> : null}
          {matches.map((item) => (
            <button
              key={item.variantId}
              type="button"
              className={item.variantId === variantId ? "on" : ""}
              onClick={() => {
                onPick(item.productId, item.variantId);
                setOpen(false);
              }}
            >
              <b>{item.sku}</b> {item.name}
              <span>{item.color}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function InboundList() {
  const { state, act, busy, notify } = useStore();
  const [lines, setLines] = useState<ReturnType<typeof blankPackLine>[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (!state?.products.length || lines.length > 0) return;
    const product = state.products[0];
    setLines([blankPackLine(product.id, product.variants[0]?.id || "")]);
  }, [state, lines.length]);
  if (!state) return null;
  const role = state.me.activeRole;
  const canPack = can(role, ["warehouse"]);
  const packagingView = can(role, ["packaging"]) && !can(role, ["warehouse"]);
  const visible = seesPartQty(role) ? state.inbounds : state.inbounds.filter((ticket) => ticket.source !== "part");
  const rows = [...visible]
    .filter((ticket) => {
      if (packagingView && ticket.source === "part") return false;
      if (packagingView && !ticket.orderId && ticket.source !== "pack") return false;
      if (!textHit(ticket.ticketNo, queryOf(values, "ticketNo"))) return false;
      if (!textHit(ticket.orderNo || "", queryOf(values, "orderNo"))) return false;
      if (values.status && ticket.status !== values.status) return false;
      if (!dateHit(ticket.createdAt, values.from || "", values.to || "")) return false;
      const product = queryOf(values, "product");
      if (product && !ticket.lines.some((line) => `${line.name} ${line.spec}`.toLowerCase().includes(product))) return false;
      const color = queryOf(values, "color");
      if (color && !ticket.lines.some((line) => line.spec.toLowerCase().includes(color))) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.status === "pending" && b.status !== "pending") return -1;
      if (b.status === "pending" && a.status !== "pending") return 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
  const view = pageOf(rows, page);
  const pendingCount = rows.filter((ticket) => ticket.status === "pending").length;
  const productOf = (id: string) => state.products.find((item) => item.id === id);

  function setLine(key: string, patch: Partial<(typeof lines)[number]>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  return (
    <div>
      <PageHeader
        title={packagingView ? "包装入库" : "待入库"}
        desc={
          packagingView
            ? "三楼安排包装后，这里列出待入库产品和关联订单。二楼仓库确认后数量进入本单可出货池或公共库存。"
            : "三楼安排包装后生成待入库单。确认后本单份额进入可出货池，超额进入公共库存。也可直接开一张无订单的包装入库。"
        }
        extra={pendingCount ? <b>待入库 {pendingCount}</b> : null}
      />
      {canPack && state.products.length > 0 ? (
        <div className="card">
          <div className="card-hd">新建入库单</div>
          <div className="table-wrap menu-wrap">
            <table>
              <thead>
                <tr>
                  <th>产品</th>
                  <th>颜色</th>
                  <th className="num">数量(箱)</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const product = productOf(line.productId) || state.products[0];
                  return (
                    <tr key={line.key}>
                      <td>
                        <ProductSearch
                          products={state.products}
                          productId={product.id}
                          variantId={line.variantId}
                          onPick={(productId, variantId) => setLine(line.key, { productId, variantId })}
                        />
                      </td>
                      <td>
                        <select value={line.variantId} onChange={(event) => setLine(line.key, { variantId: event.target.value })}>
                          {product.variants.map((variant) => (
                            <option key={variant.id} value={variant.id}>
                              {variant.color}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="num">
                        <input
                          className="qty-input"
                          inputMode="numeric"
                          placeholder="数量"
                          value={line.qty}
                          onChange={(event) => setLine(line.key, { qty: event.target.value.replace(/[^\d]/g, "") })}
                        />
                      </td>
                      <td>
                        <button
                          className="btn btn-sm"
                          type="button"
                          onClick={() => setLines((current) => (current.length === 1 ? current : current.filter((item) => item.key !== line.key)))}
                        >
                          去掉
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="card-bd action-bar">
            <button
              className="btn"
              type="button"
              onClick={() => {
                const product = state.products[0];
                setLines((current) => [...current, blankPackLine(product.id, product.variants[0]?.id || "")]);
              }}
            >
              添加产品
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={async () => {
                const payload = lines
                  .filter((line) => line.variantId && line.qty)
                  .map((line) => ({ variantId: line.variantId, qty: Number(line.qty) }));
                if (payload.length === 0) return notify("请填写入库数量");
                const done = await act("inbound.pack", { lines: payload }, "入库单已生成");
                if (done.ok) {
                  const product = state.products[0];
                  setLines([blankPackLine(product.id, product.variants[0]?.id || "")]);
                }
              }}
            >
              生成入库单
            </button>
          </div>
        </div>
      ) : null}
      <FilterPanel
        idPrefix="pack-in"
        fields={[
          { type: "text", key: "ticketNo", label: "入库单", placeholder: "请输入入库单号" },
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          { type: "text", key: "product", label: "产品", placeholder: "请选择或输入", options: unique(state.products.map((product) => `${product.sku} ${product.name}`)) },
          { type: "text", key: "color", label: "颜色", placeholder: "请选择或输入", options: unique(state.products.flatMap((product) => product.variants.map((variant) => variant.color))) },
          { type: "select", key: "status", label: "状态", options: Object.entries(INBOUND_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
          { type: "dates", from: "from", to: "to", label: "入库日期" },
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
        <div className="card-hd">{packagingView ? "待入库产品" : "入库单"}</div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>入库单</th>
                <th>关联订单</th>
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
              {view.slice.map((ticket) => (
                <tr key={ticket.id}>
                  <td className="strong">{ticket.ticketNo}</td>
                  <td>
                    {ticket.orderId ? (
                      <Link href={`/orders/${ticket.orderId}`}>{ticket.orderNo || ticket.orderId}</Link>
                    ) : (
                      "—"
                    )}
                  </td>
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
                    {canPack ? (
                      <Link href={`/warehouse/inbound/${ticket.id}`}>{ticket.status === "pending" ? "去确认" : "查看"}</Link>
                    ) : (
                      <Link href={`/warehouse/inbound/${ticket.id}`}>查看</Link>
                    )}
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <div className="empty">{filtering(values) ? "没有符合条件的入库单" : packagingView ? "还没有待入库的包装" : "还没有入库单"}</div>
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

export function InboundDetail({ id }: { id: string }) {
  const { state, act, busy, notify } = useStore();
  const ticket = state?.inbounds.find((item) => item.id === id);
  const [vals, setVals] = useState<Record<string, { forOrder: number; excess: number; warehouseId: string }>>({});
  const [loaded, setLoaded] = useState("");
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    if (!ticket || loaded === ticket.id) return;
    const next: typeof vals = {};
    for (const line of ticket.lines) {
      next[line.id] = {
        forOrder: line.actualForOrder ?? line.forOrderQty,
        excess: line.actualExcess ?? line.excessQty,
        warehouseId: line.warehouseId,
      };
    }
    setVals(next);
    setLoaded(ticket.id);
  }, [ticket, loaded]);

  if (!state) return null;
  if (!ticket) return <PageHeader title="没有这张入库单" />;
  const editable = ticket.status === "pending" && can(state.me.activeRole, ["warehouse"]);
  const packTicket = ticket.source === "pack";
  const whOf = (line: InboundLine) => state.warehouses.filter((item) => item.kind === (line.itemType === "part" ? "parts" : "finished"));

  return (
    <div>
      <PageHeader
        title={ticket.ticketNo}
        desc={
          ticket.orderNo
            ? `销售单 ${ticket.orderNo}`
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
        {packTicket
          ? "仓库填写实收箱数后确认入库。本单份额进入可出货池，超额进入公共库存；实收少于应收时请填写原因。"
          : "本单份额只进入这张销售单的可出货池，不进公共库存。超额确认后才能被以后的订单占用。实收可以少于报完工，但要写原因。"}
      </div>
      <div className="card">
        <div className="card-hd">{packTicket ? "入库产品" : null}</div>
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
                const value = vals[line.id] || { forOrder: line.forOrderQty, excess: line.excessQty, warehouseId: line.warehouseId };
                return (
                  <tr key={line.id}>
                    <td>{line.name}</td>
                    <td>{line.spec || "—"}</td>
                    <td className="num">{line.forOrderQty}</td>
                    <td className="num">{line.excessQty}</td>
                    <td className="num">
                      {editable ? (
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
                        line.actualForOrder ?? "—"
                      )}
                    </td>
                    <td className="num">
                      {editable ? (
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
              <span>短收原因（实收少于应收时必填）</span>
              <textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            <div className="action-bar" style={{ marginTop: 12 }}>
              <button className="btn btn-danger" type="button" onClick={() => setRejecting(true)}>
                整单拒收
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy}
                data-testid="confirm-inbound"
                onClick={async () => {
                  const lines = ticket.lines.map((line) => ({
                    lineId: line.id,
                    actualForOrder: vals[line.id]?.forOrder ?? line.forOrderQty,
                    actualExcess: vals[line.id]?.excess ?? line.excessQty,
                    warehouseId: vals[line.id]?.warehouseId || line.warehouseId,
                  }));
                  if (lines.some((line) => !Number.isInteger(line.actualForOrder) || !Number.isInteger(line.actualExcess))) {
                    return notify("实收须为整数");
                  }
                  await act("inbound.confirm", { id: ticket.id, lines, reason }, "入库已确认");
                }}
              >
                确认入库
              </button>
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
  const { state, act, busy } = useStore();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [requestPage, setRequestPage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  if (!state) return null;
  const data = state;
  function outboundHit(ticket: (typeof data.outbounds)[number]) {
    const order = data.orders.find((item) => item.id === ticket.orderId);
    if (!textHit(ticket.ticketNo, queryOf(values, "ticketNo"))) return false;
    if (!textHit(ticket.orderNo, queryOf(values, "orderNo"))) return false;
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
      <PageHeader title="出库送货" desc="销售提交发货申请后，仓库才能确认出库。确认后才扣减占用和本单池，送货不超过订单需求。" />
      <FilterPanel
        idPrefix="out"
        fields={[
          { type: "text", key: "ticketNo", label: "出库单", placeholder: "请输入出库单号" },
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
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
                  <tr key={ticket.id}>
                    <td className="strong">{ticket.ticketNo}</td>
                    <td>
                      <Link href={`/orders/${ticket.orderId}`}>{ticket.orderNo}</Link>
                    </td>
                    <td>{order?.creatorName || ticket.requestedByName}</td>
                    <td>{ticket.customerName}</td>
                    <td className="num">{ticket.lines.reduce((sum, line) => sum + line.qty, 0)}</td>
                    <td className="links">
                      {canConfirm ? (
                        <>
                          <button className="btn btn-sm btn-danger" type="button" onClick={() => setRejectId(ticket.id)}>
                            驳回
                          </button>
                          <button className="btn btn-sm btn-primary" type="button" disabled={busy} onClick={() => act("outbound.confirm", { id: ticket.id }, "已确认出库")}>
                            确认出库
                          </button>
                        </>
                      ) : (
                        <Link href={`/orders/${ticket.orderId}`}>查看</Link>
                      )}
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
              </tr>
            </thead>
            <tbody>
              {historyView.slice.map((ticket) => {
                const order = state.orders.find((item) => item.id === ticket.orderId);
                return (
                  <tr key={ticket.id}>
                    <td>{ticket.ticketNo}</td>
                    <td>
                      <Link href={`/orders/${ticket.orderId}`}>{ticket.orderNo}</Link>
                    </td>
                    <td>{order?.creatorName || ticket.requestedByName}</td>
                    <td>
                      <Tag value={ticket.status} label={OUTBOUND_STATUS_LABEL[ticket.status]} />
                    </td>
                    <td className="num">{ticket.lines.reduce((sum, line) => sum + line.qty, 0)}</td>
                    <td>{ticket.confirmedByName || "—"}</td>
                    <td>{fmtTime(ticket.confirmedAt || ticket.requestedAt)}</td>
                  </tr>
                );
              })}
              {historyView.total === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">{missed ? "没有匹配的单号" : "还没有出库记录"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={historyView.total} page={historyView.current} pages={historyView.pages} onPage={setHistoryPage} />
      </div>
      {rejectId ? (
        <ReasonDialog
          title="驳回发货申请"
          label="原因"
          confirmText="驳回"
          danger
          onClose={() => setRejectId(null)}
          onConfirm={async (reason) => {
            const done = await act("outbound.reject", { id: rejectId, reason }, "已驳回");
            if (done.ok) setRejectId(null);
          }}
        />
      ) : null}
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
  const variantRows = state.products.flatMap((product) =>
    product.variants.map((variant) => {
      const stock = state.stocks.find((item) => item.itemType === "variant" && item.itemId === variant.id && item.warehouseId === product.warehouseId);
      return { product, variant, stock, warehouseId: product.warehouseId };
    }),
  ).filter(({ product, variant, stock, warehouseId }) => {
    if (!textHit(product.sku, queryOf(stockFilter, "sku"))) return false;
    if (!textHit(product.name, queryOf(stockFilter, "name"))) return false;
    if (!textHit(variant.color, queryOf(stockFilter, "color"))) return false;
    if (stockFilter.warehouseId && warehouseId !== stockFilter.warehouseId) return false;
    const onHand = stock?.onHand || 0;
    if (stockFilter.stock === "low" && !(onHand < variant.stockLower)) return false;
    if (stockFilter.stock === "has" && onHand <= 0) return false;
    if (stockFilter.stock === "empty" && onHand !== 0) return false;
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
      if (q && !textHit(entry.note, q) && !textHit(view.orderNo, q) && !textHit(view.salesName, q) && !textHit(view.productName, q)) return false;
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
        desc="点「改」再编辑成品库存或下限；占用库存由订单决定不可改；可用数量 = 成品库存 − 占用库存。"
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
                <th className="num">成品库存</th>
                <th className="num">占用库存</th>
                <th className="num">可用数量</th>
                <th className="num">下限</th>
              </tr>
            </thead>
            <tbody>
              {variantView.slice.map(({ product, variant, stock, warehouseId }) => {
                const onHand = stock?.onHand || 0;
                const reserved = stock?.reserved || 0;
                const editingOnHand = editing?.variantId === variant.id && editing.field === "onHand";
                const editingLower = editing?.variantId === variant.id && editing.field === "stockLower";
                const shownOnHand = editingOnHand ? Number(editing.value || 0) : onHand;
                const avail = shownOnHand - reserved;
                const lower = editingLower ? Number(editing.value || 0) : variant.stockLower;
                const lowStock = onHand < variant.stockLower;
                return (
                  <tr key={variant.id} className={lowStock ? "stock-low" : undefined}>
                    <td>{product.sku}</td>
                    <td>{product.name}</td>
                    <td>{variant.color}</td>
                    <td>{state.warehouses.find((item) => item.id === warehouseId)?.name}</td>
                    <td className="num">
                      {editingOnHand ? (
                        <span className="stock-edit-row">
                          <input
                            className="qty-input"
                            inputMode="numeric"
                            autoFocus
                            aria-label={`${product.sku} ${variant.color}成品库存`}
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
                          <span className="stock-val">{onHand}</span>
                          {canEdit ? (
                            <button className="stock-edit-btn" type="button" disabled={busy} onClick={() => startEdit(variant.id, "onHand", onHand)}>
                              改
                            </button>
                          ) : null}
                        </span>
                      )}
                    </td>
                    <td className="num" title="由订单占用自动汇总，不可手改">
                      <span className="stock-val">{reserved}</span>
                    </td>
                    <td className={avail < lower ? "num low" : "num"} title="成品库存 − 占用库存">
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
            { type: "text", key: "note", label: "单号 / 业务员 / 产品", placeholder: "请输入关键词" },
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
                </tr>
              ))}
              {ledgerView.total === 0 ? (
                <tr>
                  <td colSpan={6}>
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

export function ReservationsPage() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const rows = state.orders.flatMap((order) =>
    order.lines
      .filter((line) => line.reservedRemaining > 0 && textHit(order.orderNo, queryOf(values, "orderNo")) && textHit(order.customerName, queryOf(values, "customer")) && textHit(`${line.sku} ${line.productName}`, queryOf(values, "product")) && textHit(line.color, queryOf(values, "color")))
      .map((line) => ({ order, line })),
  );
  const view = pageOf(rows, page);
  return (
    <div>
      <PageHeader title="占用中" desc="包装确认排单后自动占用。这里只读，出库或取消订单时才会释放。" />
      <FilterPanel
        idPrefix="hold"
        fields={[
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名" },
          { type: "text", key: "product", label: "产品", placeholder: "请输入产品" },
          { type: "text", key: "color", label: "颜色", placeholder: "请输入颜色" },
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
                <th className="num">已送</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map(({ order, line }) => (
                <tr key={line.id}>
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
                  <td className="num">{line.deliveredQty}</td>
                  <td>
                    <Tag value={order.status} label={ORDER_STATUS_LABEL[order.status]} />
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <div className="empty">{filtering(values) ? "没有符合条件的占用" : "当前没有占用"}</div>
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

export function OutboundDetail({ id }: { id: string }) {
  const { state } = useStore();
  if (!state) return null;
  const ticket = state.outbounds.find((item) => item.id === id);
  if (!ticket) return <PageHeader title="没有这张出库单" />;
  const boxes = ticket.lines.reduce((sum, line) => sum + line.qty, 0);
  return (
    <div>
      <PageHeader
        title={ticket.ticketNo}
        desc={`${ticket.customerName} · 销售单 ${ticket.orderNo}`}
        extra={
          <>
            <Tag value={ticket.status} label={OUTBOUND_STATUS_LABEL[ticket.status]} />
            <Link className="btn" href={`/orders/${ticket.orderId}`}>
              销售单
            </Link>
          </>
        }
      />
      <div className="card">
        <div className="card-bd meta">
          <div>
            <span>客户名称</span>
            <b>{ticket.customerName}</b>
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
            <b>{ticket.address || "—"}</b>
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
            <span>备注</span>
            <b>{ticket.note || "—"}</b>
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
                  <td className="num">{line.qty}</td>
                  <td>{line.unit}</td>
                  <td className="num">{line.fromReserved ?? "—"}</td>
                  <td className="num">{line.fromPool ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
