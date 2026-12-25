"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cartonVolumeM3, formatVolumeM3 } from "@/lib/carton-volume";
import { can } from "@/lib/format";
import { filtering, productMatch, unique } from "@/lib/list-filter";
import type { Product } from "@/lib/types";
import { uid } from "@/lib/uid";
import { FilterPanel, productFilterFields } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { shrinkImage } from "./part-picker";
import { useStore } from "./shell";
import { Modal, PageHeader } from "./ui";

const TAGS = ["爆款", "新品", "促销"];
const PRESETS = ["混色", "混装", "粉色", "紫色", "蓝色", "白色", "绿色", "透明", "黄色"];
const NAME_LIMIT = 98;

interface DraftVariant {
  key: string;
  id?: string;
  color: string;
  weight: string;
  packQty: string;
  outerSize: string;
  stockLower: string;
  salePrice: string;
  initialOnHand: string;
}

interface PendingPhotos {
  main: string;
  sub1: string;
  sub2: string;
  colors: Record<string, string>;
}

function emptyVariant(color = ""): DraftVariant {
  return { key: uid(), color, weight: "0", packQty: "120", outerSize: "", stockLower: "0", salePrice: "0", initialOnHand: "0" };
}

function emptyPhotos(): PendingPhotos {
  return { main: "", sub1: "", sub2: "", colors: {} };
}

function moneyText(product: Product, key: "salePrice") {
  const values = [...new Set(product.variants.map((variant) => variant[key]))];
  if (values.length === 0) return "¥0";
  if (values.length === 1) return `¥${values[0]}`;
  return `¥${Math.min(...values)}起`;
}

function PhotoPreview({ title, src, onClose }: { title: string; src: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="mz-photo-frame">
        <img src={src} alt="" />
      </div>
    </Modal>
  );
}

function PhotoSlot({
  label,
  src,
  disabled,
  onFile,
  onClear,
}: {
  label: string;
  src: string;
  disabled: boolean;
  onFile: (file: File | undefined) => void;
  onClear: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const title = label.replace(/^上传/, "") || "图片";

  return (
    <div className="mz-slot">
      {src ? (
        <button className="mz-slot-view" type="button" aria-label={`查看${title}`} onClick={() => setPreview(true)}>
          <img src={src} alt="" />
        </button>
      ) : (
        <label>
          <span className="mz-slot-plus">+<small>{label}</small></span>
          <input
            type="file"
            accept="image/*"
            aria-label={label}
            disabled={disabled}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              onFile(file);
            }}
          />
        </label>
      )}
      {src && !disabled ? (
        <button
          className="mz-slot-x"
          type="button"
          aria-label={`去掉${label}`}
          onClick={(event) => {
            event.stopPropagation();
            onClear();
          }}
        >
          ×
        </button>
      ) : null}
      {preview && src ? <PhotoPreview title={title} src={src} onClose={() => setPreview(false)} /> : null}
    </div>
  );
}

export function ProductForm({ id }: { id?: string }) {
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [name, setName] = useState("");
  const [sku, setSku] = useState("");
  const [category, setCategory] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [source, setSource] = useState<"make" | "buy">("make");
  const [remark, setRemark] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [variants, setVariants] = useState<DraftVariant[]>([]);
  const [pending, setPending] = useState<PendingPhotos>(emptyPhotos);
  const [dim, setDim] = useState<"color" | "spec">("color");
  const [shown, setShown] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!state || loaded) return;
    const finished = state.warehouses.find((item) => item.kind === "finished");
    if (!id) {
      setWarehouseId(finished?.id || "");
      setLoaded(true);
      return;
    }
    const product = state.products.find((item) => item.id === id);
    if (!product) {
      setLoaded(true);
      return;
    }
    setName(product.name);
    setSku(product.sku);
    setCategory(product.category);
    setWarehouseId(product.warehouseId);
    setSource(product.source === "buy" ? "buy" : "make");
    setRemark(product.remark);
    setTags(product.tags);
    setVariants(
      product.variants.map((variant) => ({
        key: variant.id,
        id: variant.id,
        color: variant.color,
        weight: String(variant.weight),
        packQty: String(variant.packQty),
        outerSize: variant.outerSize,
        stockLower: String(variant.stockLower),
        salePrice: String(variant.salePrice),
        initialOnHand: "",
      })),
    );
    setLoaded(true);
  }, [state, id, loaded]);

  if (!state || !loaded) return null;
  const product = id ? state.products.find((item) => item.id === id) : null;
  if (id && !product) return <PageHeader title="没有这个产品" />;
  const editable = can(state.me.activeRole, ["sales", "warehouse", "packaging"]);
  const finished = state.warehouses.filter((item) => item.kind === "finished");
  const categories = [...new Set(state.products.map((item) => item.category).filter(Boolean))];
  const dimLabel = dim === "color" ? "颜色" : "规格";
  const visible = variants.filter((variant) => !shown || variant.color === shown);

  function patch(key: string, partial: Partial<DraftVariant>) {
    setVariants((current) => current.map((item) => (item.key === key ? { ...item, ...partial } : item)));
  }

  function addColor(color = "") {
    if (color && variants.some((item) => item.color === color)) return;
    setVariants((current) => [...current, emptyVariant(color)]);
  }

  function stockOf(variantId?: string) {
    if (!variantId) return null;
    return state!.stocks.find((item) => item.itemType === "variant" && item.itemId === variantId && item.warehouseId === warehouseId);
  }

  function savedColorImage(variant: DraftVariant) {
    if (pending.colors[variant.key]) return pending.colors[variant.key];
    if (!variant.id || !product) return "";
    return product.variants.find((item) => item.id === variant.id)?.image || "";
  }

  async function readFile(file: File | undefined) {
    if (!file) return "";
    return shrinkImage(file);
  }

  async function putImage(slot: string, image: string, variantId?: string) {
    if (!product) return false;
    const done = await act("product.image", { productId: product.id, slot, variantId, image }, image ? "图片已保存" : "图片已去掉");
    return done.ok;
  }

  async function onMain(slot: "main" | "sub1" | "sub2", file: File | undefined) {
    try {
      const image = await readFile(file);
      if (!image) return;
      if (!product) {
        setPending((current) => ({ ...current, [slot]: image }));
        return;
      }
      await putImage(slot, image);
    } catch (error) {
      notify(error instanceof Error ? error.message : "图片上传失败");
    }
  }

  async function clearMain(slot: "main" | "sub1" | "sub2") {
    if (!product) {
      setPending((current) => ({ ...current, [slot]: "" }));
      return;
    }
    await putImage(slot, "");
  }

  async function onColorImage(variant: DraftVariant, file: File | undefined) {
    try {
      const image = await readFile(file);
      if (!image) return;
      if (!product || !variant.id) {
        setPending((current) => ({ ...current, colors: { ...current.colors, [variant.key]: image } }));
        return;
      }
      await putImage("color", image, variant.id);
    } catch (error) {
      notify(error instanceof Error ? error.message : "图片上传失败");
    }
  }

  async function clearColorImage(variant: DraftVariant) {
    if (!product || !variant.id) {
      setPending((current) => ({ ...current, colors: { ...current.colors, [variant.key]: "" } }));
      return;
    }
    await putImage("color", "", variant.id);
  }

  async function save() {
    if (!name.trim() || !sku.trim()) return notify("请填写产品名称和条形码");
    if (name.trim().length > NAME_LIMIT) return notify(`产品名称不能超过 ${NAME_LIMIT} 个字`);
    if (variants.length === 0) return notify(`请至少添加一个${dimLabel}`);
    if (variants.some((item) => !item.color.trim())) return notify(`${dimLabel}不能为空`);
    const done = await act(
      "product.save",
      {
        id,
        name: name.trim(),
        sku: sku.trim(),
        category,
        warehouseId,
        source,
        remark,
        tags,
        variants: variants.map((item) => ({
          id: item.id,
          color: item.color,
          weight: Number(item.weight || 0),
          packQty: Number(item.packQty),
          outerSize: item.outerSize,
          stockLower: Number(item.stockLower || 0),
          salePrice: Number(item.salePrice || 0),
          initialOnHand: item.id ? undefined : Number(item.initialOnHand || 0),
        })),
      },
      "产品已保存",
    );
    if (!done.ok || !done.result?.id) return;
    const productId = done.result.id;
    const variantIds = JSON.parse(done.result.variantIds || "{}") as Record<string, string>;
    const uploads: { slot: string; image: string; variantId?: string }[] = [];
    if (pending.main) uploads.push({ slot: "main", image: pending.main });
    if (pending.sub1) uploads.push({ slot: "sub1", image: pending.sub1 });
    if (pending.sub2) uploads.push({ slot: "sub2", image: pending.sub2 });
    for (const variant of variants) {
      const image = pending.colors[variant.key];
      const variantId = variant.id || variantIds[variant.color];
      if (image && variantId) uploads.push({ slot: "color", image, variantId });
    }
    for (const item of uploads) {
      const pictured = await act("product.image", { productId, slot: item.slot, variantId: item.variantId, image: item.image });
      if (!pictured.ok) return;
    }
    router.push("/products");
  }

  const mainSrc = pending.main || product?.image || "";
  const subSrc = [pending.sub1 || product?.subImages?.[0] || "", pending.sub2 || product?.subImages?.[1] || ""];

  return (
    <div>
      <div className="mz-form">
        <h2>产品信息</h2>
        <div className="mz-top">
          <div className="mz-fields">
            <label className="mz-line">
              <span>产品名称<span className="req">*</span></span>
              <input value={name} maxLength={NAME_LIMIT} disabled={!editable} onChange={(event) => setName(event.target.value)} />
              <em className="mz-count">{name.length}/{NAME_LIMIT}</em>
            </label>
            <label className="mz-line">
              <span>条形码</span>
              <input value={sku} disabled={!editable} onChange={(event) => setSku(event.target.value)} />
              <em />
            </label>
            <div className="mz-line">
              <span>产品分类</span>
              {addingCategory ? (
                <input value={category} disabled={!editable} placeholder="输入新分类" aria-label="新产品分类" onChange={(event) => setCategory(event.target.value)} />
              ) : (
                <select aria-label="产品分类" value={category} disabled={!editable} onChange={(event) => setCategory(event.target.value)}>
                  <option value="">请选择</option>
                  {categories.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                  {category && !categories.includes(category) ? <option value={category}>{category}</option> : null}
                </select>
              )}
              {editable ? (
                <button className="mz-plus" type="button" aria-label="添加分类" onClick={() => setAddingCategory((value) => !value)}>+</button>
              ) : <em />}
            </div>
            <label className="mz-line">
              <span>仓库</span>
              <select value={warehouseId} disabled={!editable} onChange={(event) => setWarehouseId(event.target.value)}>
                {finished.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
              <em />
            </label>
            <label className="mz-line">
              <span>生产类型</span>
              <select
                aria-label="生产类型"
                value={source}
                disabled={!editable}
                onChange={(event) => setSource(event.target.value === "buy" ? "buy" : "make")}
              >
                <option value="make">自制（需配件）</option>
                <option value="buy">外购（无需配件）</option>
              </select>
              <em />
            </label>
          </div>
          <div className="mz-photos">
            <PhotoSlot label="上传主图" src={mainSrc} disabled={!editable} onFile={(file) => void onMain("main", file)} onClear={() => void clearMain("main")} />
            <PhotoSlot label="上传副图1" src={subSrc[0]} disabled={!editable} onFile={(file) => void onMain("sub1", file)} onClear={() => void clearMain("sub1")} />
            <PhotoSlot label="上传副图2" src={subSrc[1]} disabled={!editable} onFile={(file) => void onMain("sub2", file)} onClear={() => void clearMain("sub2")} />
          </div>
        </div>

        <div className="mz-tabs">
          <button type="button" className={dim === "color" ? "on" : ""} onClick={() => setDim("color")}>颜色</button>
          <button type="button" className={dim === "spec" ? "on" : ""} onClick={() => setDim("spec")}>规格</button>
        </div>
        <div className="mz-color-row">
          {editable ? (
            <button className="mz-color-card add" type="button" onClick={() => addColor()}>
              <b>+</b>
              <small>添加{dimLabel}</small>
            </button>
          ) : null}
          {variants.map((variant) => {
            const src = savedColorImage(variant);
            const label = `${variant.color || dimLabel}图片`;
            return (
              <div className="mz-color-card" key={variant.key}>
                <PhotoSlot
                  label={src ? label : "点击添加图片"}
                  src={src}
                  disabled={!editable}
                  onFile={(file) => void onColorImage(variant, file)}
                  onClear={() => void clearColorImage(variant)}
                />
                <small>{variant.color || "未命名"}</small>
              </div>
            );
          })}
        </div>
        {editable ? (
          <div className="mz-presets">
            {PRESETS.filter((color) => !variants.some((item) => item.color === color)).map((color) => (
              <button key={color} type="button" onClick={() => addColor(color)}>{color}</button>
            ))}
          </div>
        ) : null}

        <div className="mz-table-bar">
          <select aria-label="筛选颜色" value={shown} onChange={(event) => setShown(event.target.value)}>
            <option value="">全部</option>
            {variants.filter((item) => item.color).map((item) => (
              <option key={item.key} value={item.color}>{item.color}</option>
            ))}
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{dimLabel}</th>
                <th>图片</th>
                <th className="num">重量</th>
                <th className="num">每箱数量</th>
                <th>外箱尺寸</th>
                <th className="num">{id ? "现存" : "期初库存"}</th>
                <th className="num">库存下限</th>
                <th className="num">售价</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((variant) => {
                const stock = stockOf(variant.id);
                const src = savedColorImage(variant);
                return (
                  <tr key={variant.key}>
                    <td><input aria-label={`${dimLabel}名称`} value={variant.color} disabled={!editable} onChange={(event) => patch(variant.key, { color: event.target.value })} /></td>
                    <td>{src ? <img className="product-photo" src={src} alt="" /> : <span className="muted">无图</span>}</td>
                    <td><input aria-label="重量" value={variant.weight} disabled={!editable} onChange={(event) => patch(variant.key, { weight: event.target.value })} /></td>
                    <td><input aria-label="每箱数量" value={variant.packQty} disabled={!editable} onChange={(event) => patch(variant.key, { packQty: event.target.value })} /></td>
                    <td>
                      <input aria-label="外箱尺寸" value={variant.outerSize} disabled={!editable} placeholder="长×宽×高cm" onChange={(event) => patch(variant.key, { outerSize: event.target.value })} />
                      {cartonVolumeM3(variant.outerSize) != null ? <div className="muted">单箱 {formatVolumeM3(cartonVolumeM3(variant.outerSize))}</div> : variant.outerSize ? <div className="muted">按长×宽×高填写</div> : null}
                    </td>
                    <td className="num">
                      {variant.id ? (
                        <span>{stock ? stock.onHand : 0}<span className="muted"> 占用 {stock?.reserved || 0}</span></span>
                      ) : (
                        <input aria-label="期初库存" value={variant.initialOnHand} disabled={!editable} onChange={(event) => patch(variant.key, { initialOnHand: event.target.value })} />
                      )}
                    </td>
                    <td><input aria-label="库存下限" value={variant.stockLower} disabled={!editable} onChange={(event) => patch(variant.key, { stockLower: event.target.value })} /></td>
                    <td><input aria-label="售价" value={variant.salePrice} disabled={!editable} onChange={(event) => patch(variant.key, { salePrice: event.target.value })} /></td>
                    <td>
                      {editable ? (
                        <button className="mz-icon" type="button" aria-label={`删除${variant.color || dimLabel}`} onClick={() => setVariants((current) => current.filter((item) => item.key !== variant.key))}>删除</button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={9}><div className="empty">还没有{dimLabel}，点上面的卡片添加</div></td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div className="mz-extra">
          <div className="field">
            <span>标签</span>
            <div className="filters">
              {TAGS.map((tag) => (
                <button key={tag} type="button" className={tags.includes(tag) ? "chip on" : "chip"} disabled={!editable} onClick={() => setTags((current) => (current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag]))}>{tag}</button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>备注</span>
            <textarea rows={2} value={remark} disabled={!editable} onChange={(event) => setRemark(event.target.value)} />
          </label>
        </div>
        {editable ? (
          <div className="mz-save">
            {product ? (
              <button
                className="btn btn-danger"
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm("删除这个产品？已有库存或被订单使用时会失败。")) return;
                  const done = await act("product.delete", { id: product.id }, "产品已删除");
                  if (done.ok) router.push("/products");
                }}
              >
                删除
              </button>
            ) : null}
            <button className="btn btn-primary" type="button" disabled={busy} onClick={save}>保存</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ProductsPage() {
  const { state, act, busy, notify } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [batch, setBatch] = useState("");
  const [page, setPage] = useState(1);
  if (!state) return null;
  const editable = can(state.me.activeRole, ["sales", "warehouse", "packaging"]);
  const finishedWh = state.warehouses.filter((item) => item.kind === "finished");
  const rows = state.products.filter((product) => productMatch(product, values));
  const view = pageOf(rows, page);
  const fields = productFilterFields({
    names: unique(state.products.map((item) => item.name)),
    categories: unique(state.products.map((item) => item.category)),
    colors: unique(state.products.flatMap((item) => item.variants.map((variant) => variant.color))),
    warehouses: finishedWh.map((item) => ({ value: item.id, label: item.name })),
  });

  function toggle(id: string) {
    setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function runBatch(action: string) {
    setBatch("");
    if (action !== "delete") return;
    if (picked.length === 0) return notify("请先勾选产品");
    if (!window.confirm(`删除选中的 ${picked.length} 个产品？已有库存或被订单使用的会留下来。`)) return;
    for (const id of picked) {
      const done = await act("product.delete", { id });
      if (!done.ok) return;
    }
    setPicked([]);
    notify("已删除选中的产品", "ok");
  }

  return (
    <div>
      <PageHeader
        title="产品"
        desc="产品档案。点「搜索」按货号、名称、分类、颜色、标签等筛选。"
        extra={
          <span className="mz-toolbar-inline">
            {editable ? (
              <select aria-label="批量操作" value={batch} onChange={(event) => void runBatch(event.target.value)}>
                <option value="">批量操作</option>
                <option value="delete">删除</option>
              </select>
            ) : null}
            {editable ? <Link className="btn btn-primary" href="/products/new">+ 新增产品</Link> : null}
          </span>
        }
      />
      <FilterPanel
        idPrefix="product"
        fields={fields}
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
                <th className="check">{editable ? <input type="checkbox" aria-label="全选" checked={rows.length > 0 && rows.every((item) => picked.includes(item.id))} onChange={(event) => setPicked(event.target.checked ? rows.map((item) => item.id) : [])} /> : null}</th>
                <th>图片</th>
                <th>产品分类</th>
                <th>产品名称</th>
                <th>售价</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((product) => (
                <tr key={product.id}>
                  <td className="check">{editable ? <input type="checkbox" aria-label={`选择${product.name}`} checked={picked.includes(product.id)} onChange={() => toggle(product.id)} /> : null}</td>
                  <td>{product.image ? <img className="product-photo" src={product.image} alt="" /> : <span className="product-photo empty">无图</span>}</td>
                  <td>{product.category || "—"}</td>
                  <td>
                    <Link className="mz-name" href={`/products/${product.id}`}>
                      {product.sku && product.sku !== product.name ? `${product.sku} ${product.name}` : product.name}
                    </Link>
                    {product.source === "buy" ? <span className="mz-mid" style={{ marginLeft: 6 }}>外购</span> : null}
                  </td>
                  <td>{moneyText(product, "salePrice")}</td>
                  <td>
                    <span className="mz-op">
                      <Link href={`/products/${product.id}`} aria-label={`编辑${product.name}`}>编辑</Link>
                      {editable ? (
                        <button
                          type="button"
                          aria-label={`删除${product.name}`}
                          disabled={busy}
                          onClick={async () => {
                            if (!window.confirm(`删除 ${product.sku} ${product.name}？已有库存或被订单使用时会失败。`)) return;
                            await act("product.delete", { id: product.id }, "产品已删除");
                          }}
                        >
                          删除
                        </button>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={6}><div className="empty">{filtering(values) ? "没有符合条件的产品" : "还没有产品"}</div></td>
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
