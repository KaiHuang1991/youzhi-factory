"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { can, fmtTime, orderListTime, partAvailOf } from "@/lib/format";
import { orderPartNeeds, ordersMissingBom, partShortages, unlinkedBomProducts } from "@/lib/part-demand";
import { rowClick } from "@/lib/row-click";
import {
  partReceived,
  partsStillWithFloor,
  scheduleAccepted,
  scheduleStage,
  scheduleStageClass,
  SCHEDULE_STAGE_LABEL,
  type ScheduleStage,
} from "@/lib/schedule-doc";
import type { Part, Product } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

const STAGE_OPTIONS: { value: ScheduleStage; label: string }[] = [
  { value: "pending", label: "未交一楼" },
  { value: "released", label: "已交一楼" },
  { value: "await_inbound", label: "待配件入库" },
  { value: "partial", label: "部分完成" },
  { value: "done", label: "已完成" },
];

function lineText(name: string, qty: number, unit: string, got: number) {
  if (got <= 0) return `${name} ${qty}${unit}`;
  if (got >= qty) return `${name} ${qty}${unit} 已入库`;
  return `${name} ${got}/${qty}${unit}`;
}

/** 按一楼已入库数量汇总排单完成百分比（超额入库按计划量封顶） */
function inboundProgress(lines: { partId: string; qty: number }[], got: Record<string, number>) {
  const need = lines.reduce((sum, line) => sum + Math.max(0, line.qty), 0);
  const received = lines.reduce((sum, line) => sum + Math.min(Math.max(0, line.qty), Math.max(0, got[line.partId] || 0)), 0);
  const pct = need <= 0 ? 0 : Math.min(100, Math.round((received / need) * 100));
  return { need, received, pct };
}

function InboundProgressBar({ pct, received, need }: { pct: number; received: number; need: number }) {
  return (
    <div className="progress-cell" title={`已入库 ${received} / 计划 ${need}`}>
      <div className="progress-bar" aria-hidden>
        <i style={{ width: `${pct}%` }} />
      </div>
      <span className={pct >= 100 ? "ready-mark" : pct > 0 ? "muted" : "muted"}>
        {pct}%{need > 0 ? ` · ${received}/${need}` : ""}
      </span>
    </div>
  );
}

function issuedQty(order: { partIssues?: { partId: string; qty: number }[] }, partId: string) {
  return (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
}

export function SchedulePage() {
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [makeQty, setMakeQty] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  if (!state) return null;
  const role = state.me.activeRole;
  const stage = (values.stage || "") as ScheduleStage | "";
  const missingBomRows = ordersMissingBom(state.orders, state.products).flatMap((order) =>
    unlinkedBomProducts(order, state.products).map((product) => ({ order, product })),
  );
  const shortages = partShortages(state);
  // 一楼入库后库存已够的，不再出现在「还需一楼生产」；分配/包装改到销售单页
  const floorNeed = shortages
    .map((row) => {
      const avail = partAvailOf(state, row.partId);
      const onFloor = partsStillWithFloor(state.schedules, state.inbounds, state.workOrders, row.partId);
      return {
        ...row,
        avail,
        onFloor,
        suggest: Math.max(0, row.short - avail - onFloor),
      };
    })
    .filter((row) => row.suggest > 0);
  const coveredByStock = shortages.length > 0 && floorNeed.length === 0;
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
    for (const row of floorNeed) next[row.partId] = String(row.suggest);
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
        title="配件生产"
        desc="本页只补配件，不会改销售单状态；齐了请回销售单点安排包装。① 先关联未配配件的成品；② 还需一楼生产的配件；③ 一楼进度。"
        extra={
          <span className="links">
            <Link className="btn" href="/orders">
              销售单·安排包装
            </Link>
            {can(role, ["packaging"]) ? <Link className="btn" href="/schedule/new">备货配件生产</Link> : null}
          </span>
        }
      />
      <div className="hint" style={{ marginTop: 0 }}>
        记住：配件生产（PD 单）≠ 销售单安排。交一楼后销售单仍是「待三楼处理」，必须回到销售单完成占用/包装，状态才会往下走。
      </div>
      <div className="card">
        <div className="card-hd">
          <span>① 含未关联配件产品的订单</span>
          {missingBomRows.length > 0 ? <span className="mz-bad">{missingBomRows.length} 个待关联</span> : null}
        </div>
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>单号</th>
                <th>客户</th>
                <th>日期</th>
                <th>未关联成品</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {missingBomRows.map(({ order, product }) => {
                const label = productLabel(product.sku, product.name) || product.sku || product.name || product.productId;
                const search = productLabel(product.sku, product.name) || product.sku || product.name;
                const bomHref = `/products/bom?product=${encodeURIComponent(search)}&edit=${encodeURIComponent(product.productId)}`;
                return (
                  <tr key={`${order.id}-${product.productId}`}>
                    <td className="strong">
                      <Link href={`/orders/${order.id}`}>{order.orderNo}</Link>
                    </td>
                    <td>{order.customerName}</td>
                    <td>{orderListTime(order)}</td>
                    <td>
                      <Link href={bomHref}>{label}</Link>
                    </td>
                    <td>
                      <Link className="btn btn-sm btn-primary" href={bomHref}>
                        去关联
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {missingBomRows.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty">等待安排的自制成品都已关联配件（外购成品无需关联）</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">
          <span>② 还需一楼生产的配件</span>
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
                disabled={busy || floorNeed.length === 0}
                title={floorNeed.length ? "可改数量后再交给一楼" : "库存已够或暂无缺口"}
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
                <th className="num">订单未分配</th>
                <th className="num">可用库存</th>
                <th className="num">一楼在制</th>
                <th className="num">{editing ? "交给一楼" : "还需一楼"}</th>
              </tr>
            </thead>
            <tbody>
              {floorNeed.map((row) => (
                <tr key={row.partId}>
                  <td>
                    {row.sku} {row.name}
                    <div className="muted">{row.spec || "—"}</div>
                  </td>
                  <td className="num">
                    {row.short}
                    {row.unit}
                  </td>
                  <td className="num">
                    {row.avail}
                    {row.unit}
                  </td>
                  <td className="num">
                    {row.onFloor}
                    {row.unit}
                  </td>
                  <td className={editing ? "num" : "num low"}>
                    {editing ? (
                      <input
                        className="qty-input"
                        style={{ width: 88, marginLeft: "auto" }}
                        inputMode="numeric"
                        value={makeQty[row.partId] ?? ""}
                        onChange={(event) => setMakeQty((current) => ({ ...current, [row.partId]: event.target.value.replace(/[^\d]/g, "") }))}
                      />
                    ) : (
                      <>
                        {row.suggest}
                        {row.unit}
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {floorNeed.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty">
                      {coveredByStock
                        ? "一楼入库/现有库存已够。请到「销售单」页分配配件并安排包装。"
                        : "目前没有需要一楼再生产的配件"}
                    </div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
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
                <th>入库进度</th>
                <th>状态</th>
                <th>制单人</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((row) => {
                const progress = inboundProgress(row.ticket.lines, row.got);
                const packCanMutate =
                  can(role, ["packaging"]) && !scheduleAccepted(state.workOrders, row.ticket.id);
                return (
                  <tr key={row.ticket.id} className="click" {...rowClick(() => router.push(`/schedule/${row.ticket.id}`))}>
                    <td className="strong">{row.ticket.scheduleNo}</td>
                    <td>{row.ticket.scheduleDate}</td>
                    <td>{row.ticket.lines.map((line) => lineText(line.name, line.qty, line.unit, row.got[line.partId] || 0)).join("，") || "—"}</td>
                    <td>
                      <InboundProgressBar pct={progress.pct} received={progress.received} need={progress.need} />
                    </td>
                    <td className={scheduleStageClass(row.current)}>{SCHEDULE_STAGE_LABEL[row.current]}</td>
                    <td>{row.ticket.creatorName}</td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <span className="links">
                        <Link href={`/schedule/${row.ticket.id}`}>查看</Link>
                        {packCanMutate ? (
                          <>
                            <Link href={`/schedule/${row.ticket.id}?edit=1`}>编辑</Link>
                            <button
                              className="btn btn-sm"
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (!window.confirm(`确定删除排单 ${row.ticket.scheduleNo}？`)) return;
                                act("schedule.delete", { id: row.ticket.id }, "已删除排单");
                              }}
                            >
                              删除
                            </button>
                          </>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">{stage ? "没有符合条件的配件生产单" : "还没有交给一楼的配件生产单"}</div>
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

function productLabel(product: { sku: string; name: string }) {
  return product.sku && product.sku !== product.name ? `${product.sku} ${product.name}` : product.name || product.sku;
}

function normSku(value: string) {
  return value.toLowerCase().replace(/[\s\-_/]/g, "");
}

function productMatchesQuery(product: Product, parts: Part[], q: string) {
  if (!q) return true;
  if (`${product.sku} ${product.name}`.toLowerCase().includes(q)) return true;
  const compact = normSku(q);
  return (product.bom || []).some((link) => {
    const part = parts.find((item) => item.id === link.partId);
    if (!part) return false;
    const blob = `${part.sku} ${part.name} ${part.spec}`.toLowerCase();
    return blob.includes(q) || (compact.length >= 3 && normSku(`${part.sku} ${part.name}`).includes(compact));
  });
}

function ProductSearch({
  products,
  parts,
  productId,
  onPick,
}: {
  products: Product[];
  parts: Part[];
  productId: string;
  onPick: (productId: string, variantId: string) => void;
}) {
  const selected = products.find((item) => item.id === productId);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const matches = (q ? products.filter((item) => productMatchesQuery(item, parts, q)) : products).slice(0, 20);

  function pick(product: Product) {
    const first = product.variants[0]?.id || "";
    if (!first) return;
    onPick(product.id, first);
    setOpen(false);
  }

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
      <div className="goods-pick-row">
        {selected ? (
          selected.image ? <img className="goods-thumb" src={selected.image} alt="" /> : <span className="goods-thumb empty">无图</span>
        ) : (
          <span className="goods-thumb empty">主图</span>
        )}
        <input
          value={open ? query : selected ? productLabel(selected) : ""}
          placeholder="搜索成品货号、名称或配件编码"
          aria-label="搜索成品"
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
              pick(matches[0]);
            }
          }}
        />
      </div>
      {open ? (
        <div className="goods-menu">
          {matches.length === 0 ? <div className="muted">没有匹配的成品</div> : null}
          {matches.map((item) => (
            <button key={item.id} type="button" className={item.id === productId ? "on" : ""} onClick={() => pick(item)}>
              {item.image ? <img className="goods-thumb" src={item.image} alt="" /> : <span className="goods-thumb empty">无图</span>}
              <span className="goods-label">{productLabel(item)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ScheduleForm() {
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [productId, setProductId] = useState("");
  const [variantId, setVariantId] = useState("");
  const [boxCount, setBoxCount] = useState("");
  const [qtyByPart, setQtyByPart] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  if (!state) return null;
  if (!can(state.me.activeRole, ["packaging"])) return <PageHeader title="配件生产" desc="只有产品包装可以新建配件生产单。" />;

  const product = state.products.find((item) => item.id === productId);
  const variant = product?.variants.find((item) => item.id === variantId) || product?.variants[0];
  const packQty = variant?.packQty || 0;
  const boxes = Number(boxCount) || 0;
  const pieces = boxes * packQty;
  const bom = product?.bom || [];

  const rows = bom
    .map((link) => {
      const part = state.parts.find((item) => item.id === link.partId);
      if (!part) return null;
      const perPiece = Math.max(0, link.qty);
      const need = pieces * perPiece;
      const avail = partAvailOf(state, part.id);
      const short = Math.max(0, need - avail);
      const qty = qtyByPart[part.id] ?? (need > 0 ? String(need) : "");
      return { part, perPiece, need, avail, short, qty };
    })
    .filter(Boolean) as { part: (typeof state.parts)[number]; perPiece: number; need: number; avail: number; short: number; qty: string }[];

  function onPickProduct(nextProductId: string, nextVariantId: string) {
    setProductId(nextProductId);
    setVariantId(nextVariantId);
    setQtyByPart({});
  }

  function pickVariant(nextId: string) {
    setVariantId(nextId);
    setQtyByPart({});
  }

  function onBoxes(value: string) {
    const next = value.replace(/\D/g, "");
    setBoxCount(next);
    setQtyByPart({});
  }

  async function save(release: boolean) {
    if (!product) return notify("请先选择成品");
    if (!variant) return notify("请选择颜色规格");
    if (!bom.length) return notify("这个成品还没有关联配件，请先到「产品物料管理」里关联");
    if (!boxes) return notify("请填写备货箱数");
    const payload = rows
      .map((row) => ({ partId: row.part.id, qty: Number(row.qty) }))
      .filter((line) => line.qty > 0);
    if (!payload.length) return notify("请至少填写一个配件的排单数量");
    if (payload.some((line) => !Number.isInteger(line.qty) || line.qty <= 0)) return notify("排单数量必须是大于 0 的整数");
    const autoNote = `备货 ${product.sku} ${product.name} ${variant.color} ${boxes}箱（每箱${packQty}）`;
    const done = await act(
      "schedule.save",
      { lines: payload, note: note.trim() ? `${autoNote}；${note.trim()}` : autoNote, release },
      release ? "已交给一楼生产" : "已保存（未交一楼）",
    );
    if (done.ok && done.result?.id) router.push(`/schedule/${done.result.id}`);
  }

  return (
    <div>
      <PageHeader title="备货配件生产" desc="可搜成品货号/名称，也可直接搜配件编码（如 PJ-152）找出关联成品；填箱数后按 BOM 列出配件，再交给一楼。入库后进入配件公共库存。不改变销售单状态。" />
      <div className="card">
        <div className="card-hd">选择成品</div>
        <div className="card-bd grid-3">
          <label className="field">
            <span>成品</span>
            <ProductSearch products={state.products} parts={state.parts} productId={productId} onPick={onPickProduct} />
          </label>
          <label className="field">
            <span>颜色</span>
            <select aria-label="颜色" value={variant?.id || ""} disabled={!product} onChange={(event) => pickVariant(event.target.value)}>
              {!product ? <option value="">请先选成品</option> : null}
              {(product?.variants || []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.color}（每箱 {item.packQty}）
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>备货箱数</span>
            <input
              inputMode="numeric"
              aria-label="备货箱数"
              value={boxCount}
              placeholder="填写箱数"
              onChange={(event) => onBoxes(event.target.value)}
              disabled={!product}
            />
          </label>
        </div>
        {product && pieces > 0 ? (
          <div className="card-bd muted">按当前箱数约 {pieces} 件成品（{boxes} 箱 × 每箱 {packQty}）。</div>
        ) : null}
      </div>
      <div className="card">
        <div className="card-hd">成品所需配件</div>
        {!productId ? (
          <div className="empty">请先选择成品</div>
        ) : !bom.length ? (
          <div className="empty">
            这个成品还没有关联配件。请先到侧栏「产品物料管理」维护关联，再回来备货配件生产。
            <div style={{ marginTop: 8 }}>
              <Link
                className="btn btn-sm"
                href={
                  product
                    ? `/products/bom?product=${encodeURIComponent(productLabel(product.sku, product.name))}&edit=${encodeURIComponent(product.id)}`
                    : "/products/bom"
                }
              >
                去关联配件
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="sheet">
                <thead>
                  <tr>
                    <th>配件</th>
                    <th className="num">单件用量</th>
                    <th className="num">预计需求</th>
                    <th className="num">可用库存</th>
                    <th className="num">还差</th>
                    <th className="num">本次排单数量</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.part.id}>
                      <td>
                        {row.part.sku} {row.part.name}
                        {row.part.spec ? ` ${row.part.spec}` : ""}
                      </td>
                      <td className="num">
                        {row.perPiece}
                        {row.part.unit}
                      </td>
                      <td className="num">
                        {row.need}
                        {row.part.unit}
                      </td>
                      <td className="num">
                        {row.avail}
                        {row.part.unit}
                      </td>
                      <td className={row.short > 0 ? "num low" : "num"}>{row.short > 0 ? `${row.short}${row.part.unit}` : "齐"}</td>
                      <td className="num">
                        <input
                          style={{ width: 110 }}
                          inputMode="numeric"
                          aria-label={`${row.part.name}排单数量`}
                          value={row.qty}
                          onChange={(event) => {
                            const value = event.target.value.replace(/\D/g, "");
                            setQtyByPart((current) => ({ ...current, [row.part.id]: value }));
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card-bd">
              <label className="muted" style={{ display: "block" }}>
                备注
                <input value={note} onChange={(event) => setNote(event.target.value)} style={{ display: "block", width: "100%", marginTop: 4 }} placeholder="选填" />
              </label>
              <div className="row-actions" style={{ marginTop: 12 }}>
                <button className="btn" type="button" disabled={busy || !productId} onClick={() => save(false)}>
                  保存未交一楼
                </button>
                <button className="btn btn-primary" type="button" disabled={busy || !productId} onClick={() => save(true)}>
                  交给一楼
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function OrderScheduleDetail({ id }: { id: string }) {
  const { state } = useStore();
  if (!state) return null;
  const order = state.orders.find((item) => item.id === id);
  if (!order) return <PageHeader title="没有这张排单" />;
  const needs = orderPartNeeds(order, state.products, state.parts, state.workOrders, state.stocks);
  return (
    <div>
      <PageHeader title={order.orderNo} desc={`${order.customerName} · 配件在销售单页分配；本页只看配件生产进度。`} extra={<Link className="btn" href="/schedule">返回配件生产</Link>} />
      <div className="card">
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>配件</th>
                <th className="num">需求</th>
                <th className="num">已分配</th>
                <th className="num">可用库存</th>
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
                  <td className="num">
                    {partAvailOf(state, line.partId)}
                    {line.unit}
                  </td>
                </tr>
              ))}
              {needs.length === 0 ? (
                <tr>
                  <td colSpan={4}>这张单没有配件</td>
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
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [editQty, setEditQty] = useState<Record<string, string>>({});
  const [editNote, setEditNote] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (new URLSearchParams(window.location.search).get("edit") === "1") setEditing(true);
  }, [id]);

  const ticket = state?.schedules.find((item) => item.id === id);
  const wo = state?.workOrders.find((item) => item.scheduleId === id && item.status !== "cancelled");
  const accepted = state ? scheduleAccepted(state.workOrders, id) : false;
  const role = state?.me.activeRole;
  const packCanMutate = !!role && can(role, ["packaging"]) && !accepted;
  const machineCanMutate =
    !!role && can(role, ["machine"]) && !!wo && wo.status !== "completed" && wo.status !== "cancelled";
  const canMutate = packCanMutate || machineCanMutate;

  const ticketLineKey = ticket ? ticket.lines.map((line) => `${line.partId}:${line.qty}`).join("|") : "";
  useEffect(() => {
    if (!editing || !canMutate || !ticket) return;
    const next: Record<string, string> = {};
    for (const line of ticket.lines) next[line.partId] = String(line.qty);
    setEditQty(next);
    setEditNote(ticket.note || "");
    // ticketLineKey：排单数量变更后重新灌入编辑框
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, canMutate, ticket?.id, ticketLineKey]);

  if (!state) return null;
  if (!ticket) return <OrderScheduleDetail id={id} />;
  const stage = scheduleStage(ticket, state.inbounds, state.workOrders);
  const got = partReceived(state.inbounds, ticket.id);

  async function saveEdits() {
    const lines = ticket!.lines.map((line) => ({
      partId: line.partId,
      qty: Number(editQty[line.partId] || 0),
    }));
    if (lines.some((line) => !Number.isInteger(line.qty) || line.qty <= 0)) {
      return notify("排单数量必须是大于 0 的整数");
    }
    const done = packCanMutate
      ? await act("schedule.save", { id: ticket!.id, lines, note: editNote }, "排单已修改")
      : await act("wo.update", { id: wo!.id, lines, note: editNote }, "生产单已修改");
    if (done.ok) setEditing(false);
  }

  async function removeDoc() {
    if (packCanMutate) {
      if (!window.confirm(`确定删除排单 ${ticket!.scheduleNo}？`)) return;
      const done = await act("schedule.delete", { id: ticket!.id }, "已删除排单");
      if (done.ok) router.push("/schedule");
      return;
    }
    if (machineCanMutate && wo) {
      if (!window.confirm(`确定删除生产单 ${wo.woNo}？已入库配件将冲回库存，排单回到待生产。`)) return;
      const done = await act("wo.delete", { id: wo.id }, "已删除生产单");
      if (done.ok) router.push("/production/queue");
    }
  }

  return (
    <div>
      <PageHeader
        title={ticket.scheduleNo}
        desc={ticket.note || "配件生产单"}
        extra={
          <>
            <span className={scheduleStageClass(stage)}>{SCHEDULE_STAGE_LABEL[stage]}</span>
            {stage === "pending" && role && can(role, ["packaging"]) ? (
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => act("schedule.release", { id: ticket.id }, "已交给一楼生产")}>
                交给一楼
              </button>
            ) : null}
            {canMutate && !editing ? (
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(true);
                }}
              >
                编辑
              </button>
            ) : null}
            {canMutate ? (
              <button className="btn" type="button" disabled={busy} onClick={removeDoc}>
                {packCanMutate ? "删除生产单" : "删除一楼生产"}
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
        <div className="card-hd">
          <span>排单配件</span>
          {editing && canMutate ? (
            <span className="links">
              <button
                className="btn btn-sm"
                type="button"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                取消
              </button>
              <button className="btn btn-sm btn-primary" type="button" disabled={busy} onClick={saveEdits}>
                保存修改
              </button>
            </span>
          ) : null}
        </div>
        {editing && canMutate ? (
          <div className="card-bd">
            <label className="field">
              <span>备注</span>
              <input value={editNote} onChange={(event) => setEditNote(event.target.value)} placeholder="选填" />
            </label>
          </div>
        ) : null}
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>配件</th>
                <th>规格</th>
                <th className="num">排单数量</th>
                <th className="num">已入库</th>
                <th className="num">可用库存</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {ticket.lines.map((line) => {
                const received = got[line.partId] || 0;
                const qty = editing && canMutate ? Number(editQty[line.partId] || 0) : line.qty;
                const finished = received >= qty;
                const avail = partAvailOf(state, line.partId);
                return (
                  <tr key={line.id}>
                    <td>
                      {line.sku} {line.name}
                    </td>
                    <td>{line.spec || "—"}</td>
                    <td className="num">
                      {editing && canMutate ? (
                        <input
                          className="qty-input"
                          style={{ width: 96, marginLeft: "auto" }}
                          inputMode="numeric"
                          value={editQty[line.partId] ?? ""}
                          onChange={(event) =>
                            setEditQty((current) => ({
                              ...current,
                              [line.partId]: event.target.value.replace(/[^\d]/g, ""),
                            }))
                          }
                        />
                      ) : (
                        <>
                          {line.qty}
                          {line.unit}
                        </>
                      )}
                    </td>
                    <td className="num">
                      {received}
                      {line.unit}
                    </td>
                    <td className="num">
                      {avail}
                      {line.unit}
                    </td>
                    <td className={finished ? "mz-ok" : "mz-bad"}>{finished ? "已入库" : `还差 ${Math.max(0, qty - received)}${line.unit}`}</td>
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
