"use client";

import { useState } from "react";
import { can, seesPartQty } from "@/lib/format";
import { filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { Modal, PageHeader } from "./ui";
import { shrinkImage } from "./part-picker";

interface SpecRow {
  key: string;
  sku: string;
  spec: string;
  initialOnHand: string;
}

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
  /** 新建时可一次添加多个规格（颜色），每个规格会存成一条配件 */
  specs?: SpecRow[];
}

const QUICK_SPECS = ["粉色", "蓝色", "绿色", "黄色", "红色", "橙色", "白色", "混装"];

function uid() {
  return `r_${Math.random().toString(36).slice(2, 9)}`;
}

/** 按现有 PJ-数字 编码取最大号 +1，例如 PJ-151 → PJ-152 */
function nextPartSku(parts: { sku: string }[], reserved: string[] = []) {
  let max = 0;
  for (const sku of [...parts.map((part) => part.sku), ...reserved]) {
    const match = String(sku || "")
      .trim()
      .match(/^PJ-(\d+)$/i);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `PJ-${max + 1}`;
}

function emptySpecRow(parts: { sku: string }[], reserved: string[] = []): SpecRow {
  return { key: uid(), sku: nextPartSku(parts, reserved), spec: "", initialOnHand: "0" };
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

  function openNew() {
    const first = emptySpecRow(state.parts);
    setDraft({
      name: "",
      sku: first.sku,
      spec: "",
      unit: "个",
      warehouseId: partsWh[0]?.id || "",
      stockLower: "0",
      remark: "",
      initialOnHand: "0",
      specs: [first],
    });
  }

  function updateSpecRow(key: string, patch: Partial<SpecRow>) {
    if (!draft?.specs) return;
    setDraft({
      ...draft,
      specs: draft.specs.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    });
  }

  function addSpecRow(spec = "") {
    if (!draft?.specs) return;
    if (spec && draft.specs.some((row) => row.spec.trim() === spec)) return;
    const reserved = draft.specs.map((row) => row.sku);
    const row = emptySpecRow(state.parts, reserved);
    row.spec = spec;
    setDraft({ ...draft, specs: [...draft.specs, row] });
  }

  function removeSpecRow(key: string) {
    if (!draft?.specs || draft.specs.length <= 1) return;
    setDraft({ ...draft, specs: draft.specs.filter((row) => row.key !== key) });
  }

  return (
    <div>
      <PageHeader
        title="配件"
        desc="配件档案和成品分开。同一名称可按规格（颜色）建多条。一楼生产后在「配件入库」增加库存，三楼排单时从「配件库存」出库。"
        extra={
          editable ? (
            <button className="btn btn-primary" type="button" onClick={openNew}>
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
            {draft.id ? (
              <label className="field">
                <span>编码</span>
                <input value={draft.sku} onChange={(event) => setDraft({ ...draft, sku: event.target.value })} />
              </label>
            ) : (
              <label className="field">
                <span>单位</span>
                <input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} />
              </label>
            )}
            {draft.id ? (
              <label className="field">
                <span>规格</span>
                <input value={draft.spec} onChange={(event) => setDraft({ ...draft, spec: event.target.value })} placeholder="如：粉色、蓝色" />
              </label>
            ) : null}
            {draft.id ? (
              <label className="field">
                <span>单位</span>
                <input value={draft.unit} onChange={(event) => setDraft({ ...draft, unit: event.target.value })} />
              </label>
            ) : null}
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
            <label className="field wide">
              <span>备注</span>
              <input value={draft.remark} onChange={(event) => setDraft({ ...draft, remark: event.target.value })} />
            </label>
            {!draft.id && draft.specs ? (
              <div className="field wide">
                <span>规格（颜色）</span>
                <p className="muted" style={{ margin: "4px 0 8px" }}>
                  同一名称可一次添加多个规格，每个规格会单独存成一条配件（和现有「组合把 / 粉色、蓝色…」一样）。
                </p>
                <div className="links" style={{ marginBottom: 8, flexWrap: "wrap" }}>
                  {QUICK_SPECS.map((spec) => (
                    <button
                      key={spec}
                      className="btn btn-sm"
                      type="button"
                      disabled={draft.specs.some((row) => row.spec.trim() === spec)}
                      onClick={() => addSpecRow(spec)}
                    >
                      +{spec}
                    </button>
                  ))}
                  <button className="btn btn-sm" type="button" onClick={() => addSpecRow()}>
                    +自定义规格
                  </button>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>编码</th>
                        <th>规格</th>
                        <th className="num">期初库存</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.specs.map((row) => (
                        <tr key={row.key}>
                          <td>
                            <input
                              value={row.sku}
                              aria-label="编码"
                              onChange={(event) => updateSpecRow(row.key, { sku: event.target.value })}
                            />
                          </td>
                          <td>
                            <input
                              value={row.spec}
                              placeholder="如：粉色"
                              aria-label="规格"
                              onChange={(event) => updateSpecRow(row.key, { spec: event.target.value })}
                            />
                          </td>
                          <td className="num">
                            <input
                              className="qty-input"
                              style={{ marginLeft: "auto" }}
                              inputMode="numeric"
                              value={row.initialOnHand}
                              aria-label="期初库存"
                              onChange={(event) =>
                                updateSpecRow(row.key, { initialOnHand: event.target.value.replace(/[^\d]/g, "") })
                              }
                            />
                          </td>
                          <td>
                            <button
                              className="btn btn-sm"
                              type="button"
                              disabled={draft.specs!.length <= 1}
                              onClick={() => removeSpecRow(row.key)}
                            >
                              删除
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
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
                if (!draft.name.trim()) return notify("请填写名称");
                if (draft.id) {
                  if (!draft.sku.trim()) return notify("请填写编码");
                  const done = await act(
                    "part.save",
                    {
                      ...draft,
                      stockLower: Number(draft.stockLower || 0),
                    },
                    "配件已保存",
                  );
                  if (done.ok) setDraft(null);
                  return;
                }
                const rows = draft.specs || [];
                if (!rows.length) return notify("请至少添加一个规格");
                if (rows.some((row) => !row.sku.trim())) return notify("请填写编码");
                if (rows.some((row) => !row.spec.trim())) return notify("请填写规格（颜色）");
                const specs = rows.map((row) => row.spec.trim());
                if (new Set(specs).size !== specs.length) return notify("同一配件里规格不能重复");
                const skus = rows.map((row) => row.sku.trim());
                if (new Set(skus).size !== skus.length) return notify("编码不能重复");
                for (const row of rows) {
                  if (state.parts.some((part) => part.sku === row.sku.trim())) {
                    return notify(`编码 ${row.sku.trim()} 已存在`);
                  }
                  if (state.parts.some((part) => part.name === draft.name.trim() && part.spec === row.spec.trim())) {
                    return notify(`${draft.name.trim()} 已有规格「${row.spec.trim()}」`);
                  }
                }
                let saved = 0;
                for (const row of rows) {
                  const done = await act("part.save", {
                    name: draft.name.trim(),
                    sku: row.sku.trim(),
                    spec: row.spec.trim(),
                    unit: draft.unit,
                    warehouseId: draft.warehouseId,
                    stockLower: Number(draft.stockLower || 0),
                    remark: draft.remark,
                    initialOnHand: Number(row.initialOnHand || 0),
                  });
                  if (!done.ok) return;
                  saved += 1;
                }
                notify(saved > 1 ? `已保存 ${saved} 个规格` : "配件已保存", "ok");
                setDraft(null);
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
