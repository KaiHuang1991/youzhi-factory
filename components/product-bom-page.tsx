"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { can, productLabel } from "@/lib/format";
import { filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import { isMixColor } from "@/lib/mix-color";
import type { Part, Product, ProductPart } from "@/lib/types";
import { uid } from "@/lib/uid";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { PartSearch } from "./part-picker";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

function BomEditor({
  product,
  initial,
  parts,
  busy,
  onClose,
  onSave,
  onInvalid,
}: {
  product?: Product;
  initial: ProductPart[];
  parts: Part[];
  busy: boolean;
  onClose: () => void;
  onSave: (items: { partId: string; qty: number }[]) => Promise<void>;
  onInvalid: (message: string) => void;
}) {
  const hasMix = Boolean(product?.variants.some((item) => isMixColor(item.color)));
  const [rows, setRows] = useState<{ key: string; partId: string; qty: string }[]>(
    initial.length ? initial.map((item) => ({ key: item.partId, partId: item.partId, qty: String(item.qty) })) : [{ key: "new", partId: "", qty: "1" }],
  );

  function pickPart(key: string, partId: string) {
    if (!partId) {
      setRows((current) => current.map((item) => (item.key === key ? { ...item, partId: "" } : item)));
      return;
    }
    const picked = parts.find((item) => item.id === partId);
    if (
      picked &&
      rows.some((item) => {
        if (item.key === key || !item.partId) return false;
        const other = parts.find((part) => part.id === item.partId);
        return other?.name === picked.name;
      })
    ) {
      onInvalid("同名配件只需关联一次（颜色开单时自动匹配）");
      return;
    }
    setRows((current) => {
      const next = current.map((item) => (item.key === key ? { ...item, partId } : item));
      if (partId && next.every((item) => item.partId)) next.push({ key: uid(), partId: "", qty: "1" });
      return next;
    });
  }

  return (
    <div className="card" style={{ marginTop: 8, marginBottom: 0 }}>
      <div className="card-bd">
        {rows.map((row) => (
          <div className="inline-inputs" key={row.key} style={{ marginBottom: 8, alignItems: "flex-start" }}>
            <PartSearch mode="family" parts={parts} partId={row.partId} onChange={(partId) => pickPart(row.key, partId)} />
            <input
              style={{ marginTop: 0, width: 72 }}
              value={row.qty}
              onChange={(event) => setRows((current) => current.map((item) => (item.key === row.key ? { ...item, qty: event.target.value } : item)))}
              aria-label="每个成品用量"
            />
            <span className="muted" style={{ marginTop: 6 }}>
              个 / 每个成品
            </span>
            <button
              className="btn btn-sm"
              style={{ marginTop: 3 }}
              type="button"
              onClick={() => {
                setRows((current) => {
                  const next = current.filter((item) => item.key !== row.key);
                  return next.length ? next : [{ key: "new", partId: "", qty: "1" }];
                });
              }}
            >
              去掉
            </button>
          </div>
        ))}
        <div className="links">
          <button
            className="btn btn-sm btn-primary"
            type="button"
            disabled={busy}
            onClick={() => {
              const items = rows.filter((row) => row.partId).map((row) => ({ partId: row.partId, qty: Number(row.qty) }));
              if (items.length === 0) {
                if (initial.length > 0 && !window.confirm("确定清空该成品的全部配件关联？")) return;
                void onSave([]);
                return;
              }
              if (items.some((item) => !Number.isInteger(item.qty) || item.qty <= 0)) {
                onInvalid("每个成品用量必须是大于 0 的整数");
                return;
              }
              const names = items
                .map((item) => parts.find((part) => part.id === item.partId)?.name || item.partId)
                .filter(Boolean);
              if (new Set(names).size !== names.length) {
                onInvalid("同一成品里同名配件只能关联一次");
                return;
              }
              void onSave(items);
            }}
          >
            保存关联
          </button>
          <button className="btn btn-sm" type="button" onClick={onClose}>
            取消
          </button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          搜索配件名称或编码后点选种类即可，无需选颜色。每种配件只关联一次，选完自动多出一行。点「去掉」后保存即可取消关联。
        </p>
        {hasMix ? (
          <p className="mix-bom-hint">
            混装成品：这里只挂配件种类和每个成品用量。业务开单可自选组成色；档案缺色时由包装在销售单上「补齐到配件档案」。
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ProductBomPage() {
  const { state, act, busy, notify } = useStore();
  const params = useSearchParams();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [editingId, setEditingId] = useState("");
  const paramProduct = (params.get("product") || "").trim();
  const paramEdit = (params.get("edit") || "").trim();

  useEffect(() => {
    if (!paramProduct && !paramEdit) return;
    setValues((current) => {
      const next = { ...current };
      if (paramProduct) next.product = paramProduct;
      return next;
    });
    setPage(1);
    if (paramEdit) setEditingId(paramEdit);
  }, [paramProduct, paramEdit]);

  if (!state) return null;
  if (!can(state.me.activeRole, ["packaging"])) {
    return <PageHeader title="产品物料管理" desc="只有产品包装可以维护成品与配件的关联。" />;
  }

  const rows = state.products.filter((product) => {
    if (!textHit(productLabel(product.sku, product.name), queryOf(values, "product"))) return false;
    const bom = product.bom || [];
    if (values.link === "yes" && bom.length === 0) return false;
    if (values.link === "no" && bom.length > 0) return false;
    if (values.part) {
      const partQuery = queryOf(values, "part");
      const hit = bom.some((link) => {
        const part = state.parts.find((item) => item.id === link.partId);
        return part && textHit(`${part.sku} ${part.name} ${part.spec}`, partQuery);
      });
      if (!hit) return false;
    }
    return true;
  });
  const view = pageOf(rows, page);
  const editing = state.products.find((item) => item.id === editingId);

  const unlinked = state.products.filter((item) => !(item.bom || []).length).length;

  return (
    <div>
      <PageHeader
        title="产品物料管理"
        desc="包装部可新建成品，并在这里为成品关联配件用量。关联好后，排单和备货排单都会按这套用量计算。"
        extra={
          <div className="links">
            <Link className="btn" href="/products/new">
              + 新建成品
            </Link>
            {unlinked > 0 ? (
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => {
                  setValues({ link: "no" });
                  setPage(1);
                  setEditingId("");
                }}
              >
                新建关联（未关联 {unlinked}）
              </button>
            ) : null}
          </div>
        }
      />
      <div className="card">
        <div className="card-hd">成品列表</div>
        <FilterPanel
          plain
          defaultOpen
          idPrefix="bom"
          fields={[
            {
              type: "text",
              key: "product",
              label: "成品",
              placeholder: "货号或名称",
              options: unique(state.products.map((item) => productLabel(item.sku, item.name))),
            },
            { type: "text", key: "part", label: "配件", placeholder: "已关联的配件" },
            {
              type: "select",
              key: "link",
              label: "关联状态",
              options: [
                { value: "yes", label: "已关联" },
                { value: "no", label: "未关联" },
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
                <th>货号</th>
                <th>名称</th>
                <th>关联配件</th>
                <th className="num">种类</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((product) => {
                const bom = product.bom || [];
                const labels = bom
                  .map((link) => {
                    const part = state.parts.find((item) => item.id === link.partId);
                    if (!part) return null;
                    return `${part.name} ×${link.qty}`;
                  })
                  .filter(Boolean);
                const open = editingId === product.id;
                return (
                  <tr key={product.id}>
                    <td>{product.sku}</td>
                    <td>{product.name}</td>
                    <td>{labels.length ? labels.join("；") : <span className="low">未关联</span>}</td>
                    <td className="num">{bom.length}</td>
                    <td>
                      <button className="btn btn-sm" type="button" onClick={() => setEditingId(open ? "" : product.id)}>
                        {open ? "收起" : bom.length ? "调整关联" : "关联配件"}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty">{filtering(values) ? "没有符合条件的成品" : "还没有成品"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {editing ? (
          <div className="card-bd">
            <div style={{ marginBottom: 8 }}>
              <b>
                {productLabel(editing.sku, editing.name)}
              </b>
              <span className="muted"> · 当前已关联 {(editing.bom || []).length} 种配件</span>
            </div>
            <BomEditor
              key={editing.id}
              product={editing}
              initial={editing.bom || []}
              parts={state.parts}
              busy={busy}
              onClose={() => setEditingId("")}
              onInvalid={(message) => notify(message)}
              onSave={async (items) => {
                const done = await act("product.bom", { productId: editing.id, items }, "配件关联已保存");
                if (done.ok) setEditingId("");
              }}
            />
          </div>
        ) : null}
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>
    </div>
  );
}
