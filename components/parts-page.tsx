"use client";

import { useState } from "react";
import { can, seesPartQty } from "@/lib/format";
import { filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { Modal, PageHeader } from "./ui";
import { shrinkImage } from "./part-picker";

interface Draft {
  id?: string;
  name: string;
  sku: string;
  spec: string;
  unit: string;
  warehouseId: string;
  stockLower: string;
  remark: string;
  initialOnHand: string;
}

export function PartDeleteDialog({
  label,
  onHand,
  unit,
  busy,
  onClose,
  onConfirm,
}: {
  label: string;
  onHand: number;
  unit: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title="删除配件" onClose={onClose}>
      <p>
        确定删除 {label} 吗？
        {onHand > 0 ? `当前现存 ${onHand}${unit}，删除后这些库存会一起清掉。` : "当前没有库存。"}
        删除后不能恢复。
      </p>
      <div className="modal-actions">
        <button className="btn" type="button" onClick={onClose}>
          取消
        </button>
        <button className="btn btn-danger" type="button" disabled={busy} onClick={onConfirm}>
          确认删除
        </button>
      </div>
    </Modal>
  );
}

export function PartsPage() {
  const { state, act, busy, notify } = useStore();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [report, setReport] = useState<{ partId: string; qty: string; note: string } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const role = state.me.activeRole;
  if (!seesPartQty(role)) return <PageHeader title="配件" desc="配件数量只对一楼和三楼开放。" />;
  const editable = can(role, ["packaging", "machine"]);
  const canReport = can(role, ["machine"]);
  const partsWh = state.warehouses.filter((item) => item.kind === "parts");
  const shown = state.parts.filter((part) => {
    if (!textHit(part.sku, queryOf(values, "sku"))) return false;
    if (!textHit(part.name, queryOf(values, "name"))) return false;
    if (!textHit(part.spec, queryOf(values, "spec"))) return false;
    if (!textHit(part.remark, queryOf(values, "remark"))) return false;
    if (values.warehouseId && part.warehouseId !== values.warehouseId) return false;
    return true;
  });
  const view = pageOf(shown, page);

  function stockOf(partId: string, warehouseId: string) {
    return state!.stocks.find((item) => item.itemType === "part" && item.itemId === partId && item.warehouseId === warehouseId);
  }

  return (
    <div>
      <PageHeader
        title="配件"
        desc="配件档案和成品分开。一楼生产后在「配件入库」增加库存，三楼排单时从「配件库存」出库。"
        extra={
          editable ? (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() =>
                setDraft({
                  name: "",
                  sku: "",
                  spec: "",
                  unit: "个",
                  warehouseId: partsWh[0]?.id || "",
                  stockLower: "0",
                  remark: "",
                  initialOnHand: "0",
                })
              }
            >
              新配件
            </button>
          ) : null
        }
      />
      <FilterPanel
        idPrefix="part-file"
        fields={[
          { type: "text", key: "sku", label: "编码", placeholder: "请输入编码" },
          { type: "text", key: "name", label: "名称", placeholder: "请选择或输入", options: unique(state.parts.map((part) => part.name)) },
          { type: "text", key: "spec", label: "规格", placeholder: "请选择或输入", options: unique(state.parts.map((part) => part.spec)) },
          { type: "select", key: "warehouseId", label: "仓库", options: partsWh.map((item) => ({ value: item.id, label: item.name })) },
          { type: "text", key: "remark", label: "备注", placeholder: "请输入备注" },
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
                <th>编码</th>
                <th>名称</th>
                <th>规格</th>
                <th>单位</th>
                <th>仓库</th>
                <th className="num">现存</th>
                <th className="num">可用</th>
                <th className="num">下限</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((part) => {
                const stock = stockOf(part.id, part.warehouseId);
                const onHand = stock?.onHand || 0;
                const avail = onHand - (stock?.reserved || 0);
                return (
                  <tr key={part.id}>
                    <td className="strong">{part.sku}</td>
                    <td>
                      <span className="part-name-cell">
                        {part.image ? <img src={part.image} alt="" /> : null}
                        {part.name}
                      </span>
                    </td>
                    <td>{part.spec || "—"}</td>
                    <td>{part.unit}</td>
                    <td>{state.warehouses.find((item) => item.id === part.warehouseId)?.name}</td>
                    <td className="num">{onHand}</td>
                    <td className={avail < part.stockLower ? "num low" : "num"}>{avail}</td>
                    <td className="num">{part.stockLower}</td>
                    <td className="links">
                      {editable ? (
                        <button
                          className="btn btn-sm"
                          type="button"
                          onClick={() =>
                            setDraft({
                              id: part.id,
                              name: part.name,
                              sku: part.sku,
                              spec: part.spec,
                              unit: part.unit,
                              warehouseId: part.warehouseId,
                              stockLower: String(part.stockLower),
                              remark: part.remark,
                              initialOnHand: "",
                            })
                          }
                        >
                          编辑
                        </button>
                      ) : null}
                      {canReport ? (
                        <button className="btn btn-sm" type="button" onClick={() => setReport({ partId: part.id, qty: "10", note: "" })}>
                          入库
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <div className="empty">{filtering(values) ? "没有符合条件的配件" : "还没有配件"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>
      {draft ? (
        <Modal title={draft.id ? "编辑配件" : "新配件"} onClose={() => setDraft(null)}>
          <div className="grid-2">
            <label className="field">
              <span>名称</span>
              <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label className="field">
              <span>编码</span>
              <input value={draft.sku} onChange={(event) => setDraft({ ...draft, sku: event.target.value })} />
            </label>
            <label className="field">
              <span>规格</span>
              <input value={draft.spec} onChange={(event) => setDraft({ ...draft, spec: event.target.value })} />
            </label>
            <label className="field">
              <span>单位</span>
              <input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} />
            </label>
            <label className="field">
              <span>仓库</span>
              <select value={draft.warehouseId} onChange={(event) => setDraft({ ...draft, warehouseId: event.target.value })}>
                {partsWh.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>库存下限</span>
              <input value={draft.stockLower} onChange={(event) => setDraft({ ...draft, stockLower: event.target.value })} />
            </label>
            {draft.id ? null : (
              <label className="field">
                <span>期初库存</span>
                <input value={draft.initialOnHand} onChange={(event) => setDraft({ ...draft, initialOnHand: event.target.value })} />
              </label>
            )}
            <label className="field wide">
              <span>备注</span>
              <input value={draft.remark} onChange={(event) => setDraft({ ...draft, remark: event.target.value })} />
            </label>
            {draft.id ? (
              <label className="field wide">
                <span>图片</span>
                {state.parts.find((item) => item.id === draft.id)?.image ? (
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                    <img src={state.parts.find((item) => item.id === draft.id)?.image} alt="" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} />
                    <button
                      className="btn btn-sm"
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await act("part.image", { partId: draft.id, image: "" }, "配件图片已清除");
                      }}
                    >
                      清除图片
                    </button>
                  </div>
                ) : (
                  <span className="muted">还没有图片</span>
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file || !draft.id) return;
                    try {
                      const image = await shrinkImage(file);
                      await act("part.image", { partId: draft.id, image }, "配件图片已保存");
                    } catch (error) {
                      notify(error instanceof Error ? error.message : "图片上传失败");
                    }
                  }}
                />
              </label>
            ) : null}
          </div>
          <div className="modal-actions">
            {draft.id ? (
              <button className="btn btn-danger" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>
                删除
              </button>
            ) : null}
            <button className="btn" type="button" onClick={() => setDraft(null)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!draft.name.trim() || !draft.sku.trim()) return notify("请填写名称和编码");
                const done = await act(
                  "part.save",
                  {
                    ...draft,
                    stockLower: Number(draft.stockLower || 0),
                    initialOnHand: draft.id ? undefined : Number(draft.initialOnHand || 0),
                  },
                  "配件已保存",
                );
                if (done.ok) setDraft(null);
              }}
            >
              保存
            </button>
          </div>
        </Modal>
      ) : null}
      {draft?.id && confirmDelete ? (
        <PartDeleteDialog
          label={`${draft.sku} ${draft.name}${draft.spec ? ` ${draft.spec}` : ""}`}
          onHand={stockOf(draft.id, draft.warehouseId)?.onHand || 0}
          unit={draft.unit || "个"}
          busy={busy}
          onClose={() => setConfirmDelete(false)}
          onConfirm={async () => {
            const done = await act("part.delete", { id: draft.id }, "配件已删除");
            if (done.ok) {
              setConfirmDelete(false);
              setDraft(null);
            }
          }}
        />
      ) : null}
      {report ? (
        <Modal title="配件入库" onClose={() => setReport(null)}>
          <p className="muted" style={{ marginBottom: 10 }}>
            确认后立刻增加配件库存。配件入库由一楼完成，不用等仓库点收。
          </p>
          <label className="field">
            <span>数量</span>
            <input value={report.qty} onChange={(event) => setReport({ ...report, qty: event.target.value })} />
          </label>
          <label className="field" style={{ marginTop: 8 }}>
            <span>备注</span>
            <input value={report.note} onChange={(event) => setReport({ ...report, note: event.target.value })} />
          </label>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setReport(null)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={async () => {
                const done = await act("part.report", { partId: report.partId, qty: Number(report.qty), note: report.note }, "配件已入库");
                if (done.ok) setReport(null);
              }}
            >
              提交
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
