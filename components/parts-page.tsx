"use client";

import { useMemo, useState } from "react";
import { can, seesPartQty } from "@/lib/format";
import { filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import type { Part } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { Modal, PageHeader } from "./ui";
import { shrinkImage } from "./part-picker";

interface ColorRow {
  key: string;
  id?: string;
  sku: string;
  spec: string;
  initialOnHand: string;
  /** 勾选表示保留/启用该颜色 */
  on: boolean;
}

interface FamilyDraft {
  /** 编辑时的原名称，用于找同名兄弟 */
  originName: string;
  name: string;
  unit: string;
  warehouseId: string;
  stockLower: string;
  remark: string;
  colors: ColorRow[];
  /** 用于图片的代表配件 id */
  imagePartId?: string;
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

function emptyColor(parts: { sku: string }[], reserved: string[] = [], spec = ""): ColorRow {
  return { key: uid(), sku: nextPartSku(parts, reserved), spec, initialOnHand: "0", on: true };
}

function groupByName(parts: Part[]) {
  const map = new Map<string, Part[]>();
  for (const part of parts) {
    const list = map.get(part.name) || [];
    list.push(part);
    map.set(part.name, list);
  }
  return [...map.entries()].map(([name, items]) => ({
    name,
    parts: items.slice().sort((a, b) => a.sku.localeCompare(b.sku, "zh")),
  }));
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
  const [draft, setDraft] = useState<FamilyDraft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<"family" | ColorRow | null>(null);
  const [customSpec, setCustomSpec] = useState("");
  const [report, setReport] = useState<{ partId: string; qty: string; note: string } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);

  const families = useMemo(() => {
    if (!state) return [];
    const filtered = state.parts.filter((part) => {
      if (!textHit(part.sku, queryOf(values, "sku"))) return false;
      if (!textHit(part.name, queryOf(values, "name"))) return false;
      if (!textHit(part.spec, queryOf(values, "spec"))) return false;
      if (!textHit(part.remark, queryOf(values, "remark"))) return false;
      if (values.warehouseId && part.warehouseId !== values.warehouseId) return false;
      return true;
    });
    return groupByName(filtered);
  }, [state, values]);

  if (!state) return null;
  const role = state.me.activeRole;
  if (!seesPartQty(role)) return <PageHeader title="配件" desc="配件数量只对一楼和三楼开放。" />;
  const editable = can(role, ["packaging", "machine"]);
  const canReport = can(role, ["machine"]);
  const partsWh = state.warehouses.filter((item) => item.kind === "parts");
  const view = pageOf(families, page);

  function stockOf(partId: string, warehouseId: string) {
    return state!.stocks.find((item) => item.itemType === "part" && item.itemId === partId && item.warehouseId === warehouseId);
  }

  function familyStock(parts: Part[]) {
    let onHand = 0;
    let reserved = 0;
    for (const part of parts) {
      const stock = stockOf(part.id, part.warehouseId);
      onHand += stock?.onHand || 0;
      reserved += stock?.reserved || 0;
    }
    return { onHand, avail: onHand - reserved };
  }

  function openNew() {
    const first = emptyColor(state.parts, [], "粉色");
    setCustomSpec("");
    setDraft({
      originName: "",
      name: "",
      unit: "个",
      warehouseId: partsWh[0]?.id || "",
      stockLower: "0",
      remark: "",
      colors: [first],
    });
  }

  function openFamily(name: string) {
    const siblings = state.parts.filter((part) => part.name === name).sort((a, b) => a.sku.localeCompare(b.sku, "zh"));
    if (!siblings.length) return;
    const sample = siblings[0];
    setCustomSpec("");
    setDraft({
      originName: name,
      name,
      unit: sample.unit,
      warehouseId: sample.warehouseId,
      stockLower: String(sample.stockLower),
      remark: sample.remark,
      imagePartId: siblings.find((item) => item.image)?.id || sample.id,
      colors: siblings.map((part) => ({
        key: part.id,
        id: part.id,
        sku: part.sku,
        spec: part.spec || "",
        initialOnHand: String(stockOf(part.id, part.warehouseId)?.onHand || 0),
        on: true,
      })),
    });
  }

  function toggleColor(key: string, on: boolean) {
    if (!draft) return;
    setDraft({
      ...draft,
      colors: draft.colors.map((row) => (row.key === key ? { ...row, on } : row)),
    });
  }

  function updateColor(key: string, patch: Partial<ColorRow>) {
    if (!draft) return;
    setDraft({
      ...draft,
      colors: draft.colors.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    });
  }

  function addColor(spec: string) {
    if (!draft) return;
    const trimmed = spec.trim();
    if (!trimmed) return;
    if (draft.colors.some((row) => row.spec.trim() === trimmed && row.on)) {
      notify(`已有颜色「${trimmed}」`);
      return;
    }
    const existing = draft.colors.find((row) => row.spec.trim() === trimmed);
    if (existing) {
      toggleColor(existing.key, true);
      return;
    }
    const reserved = draft.colors.map((row) => row.sku);
    setDraft({
      ...draft,
      colors: [...draft.colors, emptyColor(state.parts, reserved, trimmed)],
    });
  }

  function removeColorRow(row: ColorRow) {
    if (!draft) return;
    if (row.id) {
      setConfirmDelete(row);
      return;
    }
    setDraft({ ...draft, colors: draft.colors.filter((item) => item.key !== row.key) });
  }

  async function saveFamily() {
    if (!draft) return;
    if (!draft.name.trim()) return notify("请填写名称");
    const active = draft.colors.filter((row) => row.on);
    if (!active.length) return notify("请至少勾选一个颜色");
    if (active.some((row) => !row.sku.trim())) return notify("请填写编码");
    if (active.some((row) => !row.spec.trim())) return notify("请填写颜色");
    const specs = active.map((row) => row.spec.trim());
    if (new Set(specs).size !== specs.length) return notify("同一配件里颜色不能重复");
    const skus = active.map((row) => row.sku.trim());
    if (new Set(skus).size !== skus.length) return notify("编码不能重复");

    for (const row of active) {
      const clash = state.parts.find((part) => part.sku === row.sku.trim() && part.id !== row.id);
      if (clash) return notify(`编码 ${row.sku.trim()} 已存在`);
      const sameSpec = state.parts.find(
        (part) => part.name === draft.name.trim() && part.spec === row.spec.trim() && part.id !== row.id && !active.some((item) => item.id === part.id),
      );
      if (sameSpec) return notify(`${draft.name.trim()} 已有颜色「${row.spec.trim()}」`);
    }

    // 先删去掉勾的旧颜色
    const keepIds = new Set(active.map((row) => row.id).filter(Boolean) as string[]);
    if (draft.originName) {
      const siblings = state.parts.filter((part) => part.name === draft.originName);
      for (const part of siblings) {
        if (keepIds.has(part.id)) continue;
        const done = await act("part.delete", { id: part.id });
        if (!done.ok) return;
      }
    }

      for (const row of active) {
      const payload: Record<string, unknown> = {
        id: row.id,
        name: draft.name.trim(),
        sku: row.sku.trim(),
        spec: row.spec.trim(),
        unit: draft.unit,
        warehouseId: draft.warehouseId,
        stockLower: Number(draft.stockLower || 0),
        remark: draft.remark,
      };
      if (!row.id) payload.initialOnHand = Number(row.initialOnHand || 0);
      else payload.onHand = Number(row.initialOnHand || 0);
      const done = await act("part.save", payload);
      if (!done.ok) return;
    }

    notify(active.length > 1 ? `已保存 ${active.length} 个颜色` : "配件已保存", "ok");
    setDraft(null);
  }

  async function deleteFamily() {
    if (!draft?.originName) return;
    const siblings = state.parts.filter((part) => part.name === draft.originName);
    for (const part of siblings) {
      const done = await act("part.delete", { id: part.id });
      if (!done.ok) return;
    }
    notify("配件已删除", "ok");
    setConfirmDelete(null);
    setDraft(null);
  }

  async function deleteOneColor(row: ColorRow) {
    if (!draft || !row.id) return;
    const done = await act("part.delete", { id: row.id }, "颜色已删除");
    if (!done.ok) return;
    const next = draft.colors.filter((item) => item.key !== row.key);
    if (!next.length) {
      setConfirmDelete(null);
      setDraft(null);
      return;
    }
    setDraft({ ...draft, colors: next });
    setConfirmDelete(null);
  }

  return (
    <div>
      <PageHeader
        title="配件"
        desc="同名配件合并为一档，颜色用复选管理。一楼生产后在「配件入库」增加库存，三楼排单时从「配件库存」出库。"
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
          { type: "text", key: "spec", label: "颜色", placeholder: "请选择或输入", options: unique(state.parts.map((part) => part.spec)) },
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
                <th>名称 / 颜色</th>
                <th>单位</th>
                <th>仓库</th>
                <th className="num">现存合计</th>
                <th className="num">可用合计</th>
                <th className="num">下限</th>
                <th className="part-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((family) => {
                const sample = family.parts[0];
                const stock = familyStock(family.parts);
                const image = family.parts.find((item) => item.image)?.image;
                const lower = Math.max(...family.parts.map((item) => item.stockLower));
                return (
                  <tr key={family.name}>
                    <td className="part-family-td">
                      <div className="part-family-cell">
                        <span className="part-name-cell">
                          {image ? <img src={image} alt="" /> : null}
                          <b>{family.name}</b>
                          <span className="muted">{family.parts.length} 色</span>
                        </span>
                        <div className="color-picks">
                          {family.parts.map((part) => (
                            <span className="color-chip" key={part.id} title={part.sku}>
                              <i className="color-dot" style={{ background: colorOf(part.spec) }} />
                              {part.spec || "默认"}
                              <span className="muted">{part.sku}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </td>
                    <td>{sample.unit}</td>
                    <td>{state.warehouses.find((item) => item.id === sample.warehouseId)?.name}</td>
                    <td className="num">{stock.onHand}</td>
                    <td className={stock.avail < lower ? "num low" : "num"}>{stock.avail}</td>
                    <td className="num">{lower}</td>
                    <td className="part-actions">
                      <div className="links part-action-btns">
                        {editable ? (
                          <button className="btn btn-sm" type="button" onClick={() => openFamily(family.name)}>
                            编辑
                          </button>
                        ) : null}
                        {canReport && family.parts[0] ? (
                          <button
                            className="btn btn-sm"
                            type="button"
                            onClick={() => setReport({ partId: family.parts[0].id, qty: "10", note: "" })}
                          >
                            入库
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={7}>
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
        <Modal wide title={draft.originName ? "编辑配件" : "新配件"} onClose={() => setDraft(null)}>
          <div className="grid-2">
            <label className="field">
              <span>名称</span>
              <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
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
            <label className="field wide">
              <span>备注</span>
              <input value={draft.remark} onChange={(event) => setDraft({ ...draft, remark: event.target.value })} />
            </label>
            <div className="field wide">
              <span>颜色（复选）</span>
              <p className="muted" style={{ margin: "4px 0 8px" }}>
                同名配件合并为一档。勾选要保留的颜色；可快速添加或删除颜色。每个颜色仍单独计库存与编码。
              </p>
              <div className="links" style={{ marginBottom: 8, flexWrap: "wrap" }}>
                {QUICK_SPECS.map((spec) => (
                  <button
                    key={spec}
                    className="btn btn-sm"
                    type="button"
                    disabled={draft.colors.some((row) => row.spec.trim() === spec && row.on)}
                    onClick={() => addColor(spec)}
                  >
                    +{spec}
                  </button>
                ))}
              </div>
              <div className="inline-inputs" style={{ marginBottom: 10, alignItems: "center" }}>
                <input
                  value={customSpec}
                  placeholder="自定义颜色，如：半透明粉色"
                  onChange={(event) => setCustomSpec(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    addColor(customSpec);
                    setCustomSpec("");
                  }}
                />
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => {
                    addColor(customSpec);
                    setCustomSpec("");
                  }}
                >
                  添加颜色
                </button>
              </div>
              <div className="color-check-list">
                <div className="color-check-row color-check-head muted">
                  <span>颜色</span>
                  <span>编码</span>
                  <span>现存</span>
                  <span>颜色名</span>
                  <span></span>
                </div>
                {draft.colors.map((row) => (
                  <div className="color-check-row" key={row.key}>
                    <label className="color-check">
                      <input type="checkbox" checked={row.on} onChange={(event) => toggleColor(row.key, event.target.checked)} />
                      <i className="color-dot" style={{ background: colorOf(row.spec) }} />
                      <span className="color-check-spec">{row.spec || "未填颜色"}</span>
                    </label>
                    <input
                      className="color-check-sku"
                      value={row.sku}
                      aria-label="编码"
                      onChange={(event) => updateColor(row.key, { sku: event.target.value })}
                    />
                    <input
                      className="qty-input color-check-stock"
                      inputMode="numeric"
                      value={row.initialOnHand}
                      aria-label="现存"
                      title={row.id ? "现存（可改，保存后生效）" : "期初库存"}
                      onChange={(event) => updateColor(row.key, { initialOnHand: event.target.value.replace(/[^\d]/g, "") })}
                    />
                    <input
                      className="color-check-edit-spec"
                      value={row.spec}
                      aria-label="颜色名"
                      placeholder="颜色"
                      onChange={(event) => updateColor(row.key, { spec: event.target.value })}
                    />
                    <button className="btn btn-sm" type="button" onClick={() => removeColorRow(row)}>
                      删除
                    </button>
                  </div>
                ))}
              </div>
            </div>
            {draft.imagePartId ? (
              <label className="field wide">
                <span>图片</span>
                {state.parts.find((item) => item.id === draft.imagePartId)?.image ? (
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                    <img
                      src={state.parts.find((item) => item.id === draft.imagePartId)?.image}
                      alt=""
                      style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }}
                    />
                    <button
                      className="btn btn-sm"
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await act("part.image", { partId: draft.imagePartId, image: "" }, "配件图片已清除");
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
                    if (!file || !draft.imagePartId) return;
                    try {
                      const image = await shrinkImage(file);
                      await act("part.image", { partId: draft.imagePartId, image }, "配件图片已保存");
                    } catch (error) {
                      notify(error instanceof Error ? error.message : "图片上传失败");
                    }
                  }}
                />
              </label>
            ) : null}
          </div>
          <div className="modal-actions">
            {draft.originName ? (
              <button className="btn btn-danger" type="button" disabled={busy} onClick={() => setConfirmDelete("family")}>
                删除整档
              </button>
            ) : null}
            <button className="btn" type="button" onClick={() => setDraft(null)}>
              取消
            </button>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void saveFamily()}>
              保存
            </button>
          </div>
        </Modal>
      ) : null}
      {draft && confirmDelete === "family" ? (
        <PartDeleteDialog
          label={`${draft.name}（全部 ${draft.colors.filter((row) => row.id).length} 个颜色）`}
          onHand={familyStock(state.parts.filter((part) => part.name === draft.originName)).onHand}
          unit={draft.unit || "个"}
          busy={busy}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => void deleteFamily()}
        />
      ) : null}
      {draft && confirmDelete && confirmDelete !== "family" ? (
        <PartDeleteDialog
          label={`${draft.name} ${confirmDelete.spec || ""}`.trim()}
          onHand={confirmDelete.id ? stockOf(confirmDelete.id, draft.warehouseId)?.onHand || 0 : 0}
          unit={draft.unit || "个"}
          busy={busy}
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => void deleteOneColor(confirmDelete)}
        />
      ) : null}
      {report ? (
        <Modal title="配件入库" onClose={() => setReport(null)}>
          <p className="muted" style={{ marginBottom: 10 }}>
            确认后立刻增加配件库存。同名多色请选准颜色后再入。
          </p>
          <label className="field">
            <span>颜色</span>
            <select
              value={report.partId}
              onChange={(event) => setReport({ ...report, partId: event.target.value })}
            >
              {(() => {
                const part = state.parts.find((item) => item.id === report.partId);
                const siblings = part ? state.parts.filter((item) => item.name === part.name) : state.parts.filter((item) => item.id === report.partId);
                return siblings.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.spec || "默认"} · {item.sku}
                  </option>
                ));
              })()}
            </select>
          </label>
          <label className="field" style={{ marginTop: 8 }}>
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

function colorOf(spec: string) {
  const map: Record<string, string> = {
    粉色: "#f472b6",
    深粉色: "#db2777",
    深粉: "#db2777",
    蓝色: "#3b82f6",
    绿色: "#22c55e",
    黄色: "#eab308",
    红色: "#ef4444",
    橙色: "#f97316",
    白色: "#f8fafc",
    紫色: "#a855f7",
    混装: "#94a3b8",
  };
  return map[spec] || "#98a2b3";
}
