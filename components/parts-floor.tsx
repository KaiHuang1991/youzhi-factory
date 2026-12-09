"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { INBOUND_STATUS_LABEL, LEDGER_LABEL, can, fmtTime, partAvailOf, seesPartQty } from "@/lib/format";
import { dateHit, filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import { rowClick } from "@/lib/row-click";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { PartSearch } from "./part-picker";
import { PartDeleteDialog } from "./parts-page";
import { useStore } from "./shell";
import { Modal, PageHeader, Tag } from "./ui";

const PART_PAGE = 50;

function PartStockCard() {
  const { state, act, busy, notify } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [adjust, setAdjust] = useState<{ id: string; warehouseId: string; name: string; onHand: number; unit: string; delta: string } | null>(null);
  const [remove, setRemove] = useState<{ id: string; label: string; onHand: number; unit: string } | null>(null);
  if (!state) return null;
  const partsWh = state.warehouses.filter((item) => item.kind === "parts");
  const shown = state.parts.filter((part) => {
    if (!textHit(part.sku, queryOf(values, "sku"))) return false;
    if (!textHit(part.name, queryOf(values, "name"))) return false;
    if (!textHit(part.spec, queryOf(values, "spec"))) return false;
    if (values.warehouseId && part.warehouseId !== values.warehouseId) return false;
    const stock = state.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
    const onHand = stock?.onHand || 0;
    const avail = onHand - (stock?.reserved || 0);
    if (values.stock === "low" && !(avail < part.stockLower)) return false;
    if (values.stock === "has" && onHand <= 0) return false;
    if (values.stock === "empty" && onHand !== 0) return false;
    return true;
  });
  const stockView = pageOf(shown, page, PART_PAGE);
  return (
    <div className="card">
      <div className="card-hd">配件库存</div>
      <FilterPanel
        idPrefix="part-stock"
        fields={[
          { type: "text", key: "sku", label: "编码", placeholder: "请输入编码" },
          { type: "text", key: "name", label: "名称", placeholder: "请选择或输入", options: unique(state.parts.map((part) => part.name)) },
          { type: "text", key: "spec", label: "规格", placeholder: "请选择或输入", options: unique(state.parts.map((part) => part.spec)) },
          { type: "select", key: "warehouseId", label: "仓库", options: partsWh.map((item) => ({ value: item.id, label: item.name })) },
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
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>编码</th>
              <th>名称</th>
              <th>规格</th>
              <th>单位</th>
              <th>仓库</th>
              <th className="num">现存</th>
              <th className="num">占用</th>
              <th className="num">可用</th>
              <th className="num">下限</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {stockView.slice.map((part) => {
              const stock = state.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
              const onHand = stock?.onHand || 0;
              const reserved = stock?.reserved || 0;
              const avail = onHand - reserved;
              return (
                <tr key={part.id}>
                  <td className="strong">{part.sku}</td>
                  <td>{part.name}</td>
                  <td>{part.spec || "—"}</td>
                  <td>{part.unit}</td>
                  <td>{state.warehouses.find((item) => item.id === part.warehouseId)?.name}</td>
                  <td className="num">{onHand}</td>
                  <td className="num">{reserved}</td>
                  <td className={avail < part.stockLower ? "num low" : "num"}>{avail}</td>
                  <td className="num">{part.stockLower}</td>
                  <td className="links">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() =>
                        setAdjust({
                          id: part.id,
                          warehouseId: part.warehouseId,
                          name: `${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}`,
                          onHand,
                          unit: part.unit,
                          delta: "",
                        })
                      }
                    >
                      调整
                    </button>
                    <button
                      className="btn btn-sm btn-danger"
                      type="button"
                      onClick={() => setRemove({ id: part.id, label: `${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}`, onHand, unit: part.unit })}
                    >
                      删除
                    </button>
                  </td>
                </tr>
              );
            })}
            {stockView.total === 0 ? (
              <tr>
                <td colSpan={10}>
                  <div className="empty">{filtering(values) ? "没有符合条件的配件" : "还没有配件"}</div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <ListFoot total={stockView.total} page={stockView.current} pages={stockView.pages} onPage={setPage} pageSize={PART_PAGE} />
      {adjust ? (
        <div className="modal-mask">
          <div className="modal">
            <div className="modal-title">
              <span>调整库存 · {adjust.name}</span>
              <button type="button" aria-label="关闭" onClick={() => setAdjust(null)}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="muted" style={{ marginBottom: 10 }}>
                当前现存 {adjust.onHand}
                {adjust.unit}。正数增加，负数减少。
              </p>
              <label className="field">
                <span>增减数量</span>
                <input value={adjust.delta} autoFocus onChange={(event) => setAdjust({ ...adjust, delta: event.target.value })} />
              </label>
              <div className="modal-actions">
                <button className="btn" type="button" onClick={() => setAdjust(null)}>
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const delta = Number(adjust.delta);
                    if (!Number.isInteger(delta) || delta === 0) return notify("调整数量须为非 0 整数");
                    const done = await act(
                      "stock.adjust",
                      { itemType: "part", itemId: adjust.id, warehouseId: adjust.warehouseId, delta, reason: "库存调整" },
                      "库存已调整",
                    );
                    if (done.ok) setAdjust(null);
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {remove ? (
        <PartDeleteDialog
          label={remove.label}
          onHand={remove.onHand}
          unit={remove.unit}
          busy={busy}
          onClose={() => setRemove(null)}
          onConfirm={async () => {
            const done = await act("part.delete", { id: remove.id }, "配件已删除");
            if (done.ok) setRemove(null);
          }}
        />
      ) : null}
    </div>
  );
}

function PartInboundRecords() {
  const { state, act, busy, notify } = useStore();
  const [page, setPage] = useState(1);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fix, setFix] = useState<{ id: string; ticketNo: string; name: string; current: number; qty: string; reason: string } | null>(null);
  const [remove, setRemove] = useState<{ id: string; ticketNo: string; name: string; qty: number; unit: string; gone: boolean } | null>(null);
  if (!state) return null;
  const canIn = can(state.me.activeRole, ["machine"]);
  const unreadNos = new Set(
    state.notifications
      .filter((note) => !note.read && (note.title === "配件入库" || note.href === "/parts/stock"))
      .flatMap((note) => {
        const found = note.body.match(/单号\s*([A-Za-z0-9]+)/);
        return found ? [found[1]] : [];
      }),
  );
  const tickets = state.inbounds.filter((ticket) => {
    if (ticket.source !== "part") return false;
    if (!textHit(ticket.ticketNo, queryOf(values, "ticketNo"))) return false;
    if (values.status && ticket.status !== values.status) return false;
    if (!dateHit(ticket.createdAt, values.from || "", values.to || "")) return false;
    const part = queryOf(values, "part");
    if (part && !ticket.lines.some((line) => `${line.name} ${line.spec}`.toLowerCase().includes(part))) return false;
    return true;
  });
  const view = pageOf(tickets, page, PART_PAGE);

  async function openTicket(ticketNo: string) {
    if (!unreadNos.has(ticketNo)) return;
    await act("notify.readPartsInbound", { ticketNo });
  }

  return (
    <div className="card">
      <div className="card-hd">入库记录{unreadNos.size > 0 ? ` · ${unreadNos.size} 条未读` : ""}</div>
      <FilterPanel
        idPrefix="part-in"
        fields={[
          { type: "text", key: "ticketNo", label: "入库单", placeholder: "请输入入库单号" },
          { type: "text", key: "part", label: "配件", placeholder: "请选择或输入", options: unique(state.parts.map((part) => `${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}`)) },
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
      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>入库单</th>
              <th>配件</th>
              <th className="num">数量</th>
              <th className="num">可用库存</th>
              <th>状态</th>
              <th>操作人</th>
              <th>时间</th>
              <th>备注</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {view.slice.map((ticket) => {
              const qty = ticket.lines.reduce((sum, line) => sum + (line.actualForOrder ?? line.forOrderQty), 0);
              const editable = canIn && (ticket.status === "confirmed" || ticket.status === "partial") && ticket.lines.length === 1;
              const partGone = editable && !state.parts.some((part) => part.id === ticket.lines[0].itemId);
              const unread = unreadNos.has(ticket.ticketNo);
              const stockText = ticket.lines
                .map((line) => {
                  const part = state.parts.find((item) => item.id === line.itemId);
                  const avail = partAvailOf(state, line.itemId);
                  return `${avail}${part?.unit || line.unit || ""}`;
                })
                .join("，");
              return (
                <tr
                  key={ticket.id}
                  className={unread ? "click row-ready" : "click"}
                  title={unread ? "点击查看并清除提醒" : undefined}
                  {...rowClick(() => openTicket(ticket.ticketNo))}
                >
                  <td className="strong">
                    {ticket.ticketNo}
                    {unread ? <span className="ready-mark"> · 新入库</span> : null}
                  </td>
                  <td>{ticket.lines.map((line) => line.name).join("，")}</td>
                  <td className="num">{qty}</td>
                  <td className="num">{stockText || "—"}</td>
                  <td>
                    <Tag value={ticket.status} label={INBOUND_STATUS_LABEL[ticket.status]} />
                  </td>
                  <td>{ticket.confirmedBy || ticket.createdBy}</td>
                  <td>{fmtTime(ticket.confirmedAt || ticket.createdAt)}</td>
                  <td className="muted">{ticket.reason || "—"}</td>
                  <td>
                    {editable ? (
                      <span className="links" onClick={(event) => event.stopPropagation()}>
                        {partGone ? null : (
                          <button
                            className="btn btn-sm"
                            type="button"
                            onClick={() =>
                              setFix({
                                id: ticket.id,
                                ticketNo: ticket.ticketNo,
                                name: ticket.lines[0].name,
                                current: qty,
                                qty: String(qty),
                                reason: "",
                              })
                            }
                          >
                            更正
                          </button>
                        )}
                        <button
                          className="btn btn-sm btn-danger"
                          type="button"
                          onClick={() =>
                            setRemove({
                              id: ticket.id,
                              ticketNo: ticket.ticketNo,
                              name: ticket.lines[0].name,
                              qty,
                              unit: ticket.lines[0].unit,
                              gone: partGone,
                            })
                          }
                        >
                          删除
                        </button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {view.total === 0 ? (
              <tr>
                <td colSpan={9}>
                  <div className="empty">{filtering(values) ? "没有符合条件的入库单" : "还没有配件入库"}</div>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} pageSize={PART_PAGE} />
      {fix ? (
        <Modal title={`更正 ${fix.ticketNo}`} onClose={() => setFix(null)}>
          <p className="muted" style={{ marginBottom: 10 }}>
            {fix.name} 现在是 {fix.current}。填正确数量后，库存按差额增减。改成 0 等于把这张入库退回。
          </p>
          <label className="field">
            <span>正确数量</span>
            <input value={fix.qty} onChange={(event) => setFix({ ...fix, qty: event.target.value })} autoFocus />
          </label>
          <label className="field" style={{ marginTop: 8 }}>
            <span>原因</span>
            <input value={fix.reason} onChange={(event) => setFix({ ...fix, reason: event.target.value })} placeholder="例如数量写多了" />
          </label>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setFix(null)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={async () => {
                const amount = Number(fix.qty);
                if (!Number.isInteger(amount) || amount < 0) return notify("正确数量须为非负整数");
                if (!fix.reason.trim()) return notify("请填写更正原因");
                const done = await act("part.correct", { id: fix.id, qty: amount, reason: fix.reason.trim() }, `已把 ${fix.ticketNo} 改为 ${amount}`);
                if (done.ok) setFix(null);
              }}
            >
              保存更正
            </button>
          </div>
        </Modal>
      ) : null}
      {remove ? (
        <Modal title="删除入库记录" onClose={() => setRemove(null)}>
          <p>
            确定删除 {remove.ticketNo} 吗？
            {remove.gone
              ? `${remove.name} 已经从配件档案删除，这张记录只删单据，不再改库存。`
              : `${remove.name} ${remove.qty}${remove.unit} 会从库存里退回。`}
          </p>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setRemove(null)}>
              取消
            </button>
            <button
              className="btn btn-danger"
              type="button"
              disabled={busy}
              onClick={async () => {
                const done = await act("part.inboundDelete", { id: remove.id }, `已删除 ${remove.ticketNo}`);
                if (done.ok) setRemove(null);
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function PartsInboundPage() {
  const params = useSearchParams();
  const requested = params.get("part") || "";
  const { state, act, busy, notify } = useStore();
  const [partId, setPartId] = useState(requested);
  useEffect(() => {
    if (requested) setPartId(requested);
  }, [requested]);
  const [qty, setQty] = useState("10");
  const [note, setNote] = useState("");
  const [recordsKey, setRecordsKey] = useState(0);
  if (!state) return null;
  const role = state.me.activeRole;
  if (!seesPartQty(role)) return <PageHeader title="配件入库" desc="配件数量只对一楼和三楼开放。" />;
  const canIn = can(role, ["machine"]);
  const chosen = state.parts.some((part) => part.id === partId) ? partId : "";

  return (
    <div>
      <PageHeader title="配件入库" desc="一楼生产的配件在这里入库，库存马上增加。数量写错时，在入库记录里点「更正」，库存按差额调整。" />
      {canIn ? (
        <div className="card" style={{ position: "relative", zIndex: 2 }}>
          <div className="card-hd">入库</div>
          <div className="card-bd">
            <div className="grid-3">
              <label className="field">
                <span>配件</span>
                <PartSearch parts={state.parts} partId={chosen} onChange={setPartId} />
              </label>
              <label className="field">
                <span>可用库存</span>
                <input
                  readOnly
                  value={
                    chosen
                      ? `${partAvailOf(state, chosen)}${state.parts.find((item) => item.id === chosen)?.unit || ""}`
                      : "先选择配件"
                  }
                />
              </label>
              <label className="field">
                <span>数量</span>
                <input value={qty} onChange={(event) => setQty(event.target.value)} />
              </label>
              <label className="field">
                <span>备注</span>
                <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="例如一楼当班完工" />
              </label>
            </div>
            <div className="action-bar" style={{ marginTop: 12 }}>
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy || !chosen}
                onClick={async () => {
                  if (!chosen) return notify("请先输入并选择配件");
                  const amount = Number(qty);
                  if (!Number.isInteger(amount) || amount <= 0) return notify("数量必须是大于 0 的整数");
                  const done = await act("part.report", { partId: chosen, qty: amount, note }, "配件已入库");
                  if (done.ok) {
                    setNote("");
                    setRecordsKey((current) => current + 1);
                  }
                }}
              >
                确认入库
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="hint">配件入库由一楼完成。三楼可以在配件库存里查看数量。</div>
      )}
      <div className="grid-2">
        <PartStockCard />
        <PartInboundRecords key={recordsKey} />
      </div>
    </div>
  );
}

export function PartsStockPage() {
  const { state } = useStore();
  const [moveFilter, setMoveFilter] = useState<Record<string, string>>({});
  const [movePage, setMovePage] = useState(1);
  if (!state) return null;
  if (!seesPartQty(state.me.activeRole)) return <PageHeader title="配件库存" desc="配件数量只对一楼和三楼开放。" />;
  const moves = state.ledger.filter((entry) => {
    if (entry.itemType !== "part") return false;
    if (!textHit(entry.note, queryOf(moveFilter, "note"))) return false;
    if (!dateHit(entry.at, moveFilter.from || "", moveFilter.to || "")) return false;
    if (moveFilter.type === "inbound" && entry.type !== "inbound") return false;
    if (moveFilter.type === "outbound" && entry.type !== "outbound") return false;
    return true;
  });
  const moveView = pageOf(moves, movePage, PART_PAGE);
  const unreadInbound = state.notifications.filter((note) => !note.read && (note.title === "配件入库" || note.href === "/parts/stock")).length;

  return (
    <div>
      <PageHeader title="配件库存" desc="一楼入库后在这里增加。点「入库记录」里的单号查看后，侧栏数字才会消失。" />
      {unreadInbound > 0 ? <div className="hint">有 {unreadInbound} 条新入库提醒，请点击右侧入库记录查看。</div> : null}
      <div className="grid-2">
        <PartStockCard />
        <PartInboundRecords />
      </div>
      <div className="card">
        <div className="card-hd">出入库</div>
        <FilterPanel
          plain
          idPrefix="part-move"
          fields={[
            {
              type: "select",
              key: "type",
              label: "类型",
              options: [
                { value: "inbound", label: "入库" },
                { value: "outbound", label: "出库" },
              ],
            },
            { type: "text", key: "note", label: "单号", placeholder: "请输入单号" },
            { type: "dates", from: "from", to: "to", label: "日期" },
          ]}
          values={moveFilter}
          onChange={(key, value) => {
            setMoveFilter((current) => ({ ...current, [key]: value }));
            setMovePage(1);
          }}
          onClear={() => {
            setMoveFilter({});
            setMovePage(1);
          }}
        />
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>配件</th>
                <th className="num">数量</th>
                <th className="num">可用库存</th>
                <th>操作人</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {moveView.slice.map((entry) => {
                const part = state.parts.find((item) => item.id === entry.itemId);
                const avail = partAvailOf(state, entry.itemId);
                return (
                  <tr key={entry.id}>
                    <td>{fmtTime(entry.at)}</td>
                    <td>{LEDGER_LABEL[entry.type] || entry.type}</td>
                    <td>{part ? `${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}` : entry.itemId}</td>
                    <td className="num">{entry.deltaOnHand > 0 ? `+${entry.deltaOnHand}` : entry.deltaOnHand}</td>
                    <td className="num">
                      {avail}
                      {part?.unit || ""}
                    </td>
                    <td>{entry.actor}</td>
                    <td className="muted">{entry.note}</td>
                  </tr>
                );
              })}
              {moveView.total === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">{filtering(moveFilter) ? "没有符合条件的流水" : "还没有配件出入库"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={moveView.total} page={moveView.current} pages={moveView.pages} onPage={setMovePage} pageSize={PART_PAGE} />
      </div>
    </div>
  );
}
