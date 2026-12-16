"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { money } from "@/lib/format";
import { bomArchiveColors, isMixColor, lineMixColors, mixVariantOf, MIX_COLOR_PRESETS, normalizeMixColors, solidVariants } from "@/lib/mix-color";
import type { Customer, Product } from "@/lib/types";
import { uid } from "@/lib/uid";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

interface DraftLine {
  key: string;
  id?: string;
  productId: string;
  variantId: string;
  mixColors: string[];
  customColor: string;
  warehouseId: string;
  boxCount: string;
  unitPrice: string;
  remark: string;
}

function emptyLine(): DraftLine {
  return {
    key: uid(),
    productId: "",
    variantId: "",
    mixColors: [],
    customColor: "",
    warehouseId: "",
    boxCount: "",
    unitPrice: "",
    remark: "",
  };
}

function snapshotOf(input: {
  customerName: string;
  contact: string;
  address: string;
  orderDate: string;
  planDate: string;
  remark: string;
  lines: DraftLine[];
}) {
  return JSON.stringify({
    customerName: input.customerName.trim(),
    contact: input.contact.trim(),
    address: input.address.trim(),
    orderDate: input.orderDate,
    planDate: input.planDate,
    remark: input.remark.trim(),
    lines: input.lines.map((line) => ({
      id: line.id || "",
      productId: line.productId,
      variantId: line.variantId,
      mixColors: [...line.mixColors].sort(),
      warehouseId: line.warehouseId,
      boxCount: line.boxCount.trim(),
      unitPrice: line.unitPrice.trim(),
      remark: line.remark.trim(),
    })),
  });
}

function productLabel(product: { sku: string; name: string }) {
  return product.sku && product.sku !== product.name ? `${product.sku} ${product.name}` : product.name || product.sku;
}

/** 秒账式选客：搜索已有客户一键带出联系人/地址，也可直接输入新客户名 */
function CustomerSearch({
  customers,
  value,
  onChange,
  onPick,
}: {
  customers: Customer[];
  value: string;
  onChange: (name: string) => void;
  onPick: (customer: Customer) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const q = (open ? query : value).trim().toLowerCase();
  const matches = (
    q ? customers.filter((item) => `${item.name} ${item.contact} ${item.address}`.toLowerCase().includes(q)) : customers
  ).slice(0, 12);
  const exact = customers.find((item) => item.name === value.trim());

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
        <input
          value={open ? query : value}
          placeholder="搜索已有客户，或输入新客户名称"
          aria-label="客户名称"
          onFocus={() => {
            setQuery(value);
            setOpen(true);
          }}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            onChange(next);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            if (event.key === "Enter" && matches[0]) {
              event.preventDefault();
              onPick(matches[0]);
              onChange(matches[0].name);
              setOpen(false);
            }
          }}
        />
      </div>
      {open ? (
        <div className="goods-menu">
          {matches.length === 0 ? (
            <div className="muted">{value.trim() ? `将新建客户「${value.trim()}」` : "输入名称搜索，或新建客户"}</div>
          ) : null}
          {matches.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.name === value.trim() ? "on" : ""}
              onClick={() => {
                onPick(item);
                onChange(item.name);
                setOpen(false);
              }}
            >
              <span className="goods-label">
                <b>{item.name}</b>
                <span className="muted" style={{ display: "block", fontWeight: 400 }}>
                  {[item.contact, item.address].filter(Boolean).join(" · ") || "暂无联系人/地址"}
                </span>
              </span>
            </button>
          ))}
          {value.trim() && !exact ? (
            <button
              type="button"
              onClick={() => {
                onChange(value.trim());
                setOpen(false);
              }}
            >
              <span className="goods-label">新建客户「{value.trim()}」</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ProductSearch({
  products,
  productId,
  variantId,
  locked,
  onPick,
}: {
  products: Product[];
  productId: string;
  variantId: string;
  locked?: boolean;
  onPick: (productId: string, variantId: string) => void;
}) {
  const selected = products.find((item) => item.id === productId);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const matches = (q ? products.filter((item) => `${item.sku} ${item.name}`.toLowerCase().includes(q)) : products).slice(0, 12);

  function pick(product: Product) {
    const mix = mixVariantOf(product);
    const solids = solidVariants(product);
    const preferred =
      product.id === productId && variantId
        ? variantId
        : mix && !solids.length
          ? mix.id
          : solids[0]?.id || mix?.id || product.variants[0]?.id || "";
    if (!preferred) return;
    onPick(product.id, preferred);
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

  if (locked) {
    return (
      <span className="goods-picked">
        {selected?.image ? <img className="goods-thumb" src={selected.image} alt="" /> : <span className="goods-thumb empty">无图</span>}
        <span>{selected ? productLabel(selected) : "—"}</span>
      </span>
    );
  }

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
          placeholder="搜索货号或名称"
          aria-label="搜索产品"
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
          {matches.length === 0 ? <div className="muted">没有匹配的产品</div> : null}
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

export function OrderForm({
  id,
  embedded,
  onCancel,
  onSaved,
}: {
  id?: string;
  /** 嵌在销售单详情里编辑，不另开页面 */
  embedded?: boolean;
  onCancel?: () => void;
  onSaved?: (orderId: string) => void;
}) {
  const { state, act, busy, notify, setLeaveGuard, requestLeave, replaceTab } = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const [customerName, setCustomerName] = useState("");
  const [contact, setContact] = useState("");
  const [address, setAddress] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [planDate, setPlanDate] = useState("");
  const [remark, setRemark] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [baseline, setBaseline] = useState("");

  useEffect(() => {
    if (!state || loaded) return;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (!id) {
      const starter = [emptyLine()];
      const presetName =
        typeof window !== "undefined" ? (new URLSearchParams(window.location.search).get("customer") || "").trim() : "";
      const preset = presetName ? state.customers.find((item) => item.name === presetName) : undefined;
      const startName = preset?.name || presetName;
      const startContact = preset?.contact || "";
      const startAddress = preset?.address || "";
      setCustomerName(startName);
      setContact(startContact);
      setAddress(startAddress);
      setOrderDate(today);
      setLines(starter);
      setBaseline(
        snapshotOf({
          customerName: startName,
          contact: startContact,
          address: startAddress,
          orderDate: today,
          planDate: "",
          remark: "",
          lines: starter,
        }),
      );
      setLoaded(true);
      return;
    }
    const order = state.orders.find((item) => item.id === id);
    if (!order) {
      setLoaded(true);
      return;
    }
    const nextLines = order.lines.map((line) => {
      const product = state.products.find((item) => item.id === line.productId);
      return {
        key: line.id,
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        mixColors: lineMixColors(line, product),
        customColor: "",
        warehouseId: line.warehouseId,
        boxCount: String(line.boxCount),
        unitPrice: String(line.unitPrice),
        remark: line.remark,
      };
    });
    setCustomerName(order.customerName);
    setContact(order.contact);
    setAddress(order.address);
    setOrderDate(order.orderDate);
    setPlanDate(order.planDate);
    setRemark(order.remark);
    setLines(nextLines);
    setBaseline(
      snapshotOf({
        customerName: order.customerName,
        contact: order.contact,
        address: order.address,
        orderDate: order.orderDate,
        planDate: order.planDate,
        remark: order.remark,
        lines: nextLines,
      }),
    );
    setLoaded(true);
  }, [state, id, loaded]);

  const dirty = useMemo(() => {
    if (!loaded || !baseline) return false;
    return (
      snapshotOf({
        customerName,
        contact,
        address,
        orderDate,
        planDate,
        remark,
        lines,
      }) !== baseline
    );
  }, [loaded, baseline, customerName, contact, address, orderDate, planDate, remark, lines]);

  useEffect(() => {
    if (!dirty) {
      setLeaveGuard(null);
      return;
    }
    setLeaveGuard({
      href: pathname,
      message: id ? "订单已修改但还没保存，确定放弃这些修改吗？" : "新建销售单还没保存，确定离开吗？",
    });
    return () => setLeaveGuard(null);
  }, [dirty, pathname, id, setLeaveGuard]);

  if (!state || !loaded) return null;
  if (state.products.length === 0) return <PageHeader title="还没有产品" desc="请先由销售或管理员新建产品，再回来下单。" />;
  const order = id ? state.orders.find((item) => item.id === id) : null;
  if (id && !order) return <PageHeader title="没有这张销售单" />;
  const editableFlow = !order || order.status === "draft" || order.status === "schedule_rejected";

  const finished = state.warehouses.filter((item) => item.kind === "finished");

  function patch(key: string, partial: Partial<DraftLine>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...partial } : line)));
  }

  function onPick(key: string, productId: string, variantId: string) {
    const product = state!.products.find((item) => item.id === productId);
    const mix = mixVariantOf(product);
    const solids = solidVariants(product);
    const preferId = mix && !solids.length ? mix.id : variantId;
    const variant = product?.variants.find((item) => item.id === preferId);
    if (!product || !variant) return;
    setLines((current) =>
      current.map((line) =>
        line.key === key
          ? {
              ...line,
              productId,
              variantId: variant.id,
              mixColors: [],
              customColor: "",
              warehouseId: product.warehouseId,
              unitPrice: String(variant.salePrice),
              boxCount: line.boxCount || "1",
            }
          : line,
      ),
    );
  }

  function onVariant(key: string, variantId: string, productId: string) {
    const product = state!.products.find((item) => item.id === productId);
    const variant = product?.variants.find((item) => item.id === variantId);
    if (!variant) return;
    patch(key, { variantId, unitPrice: String(variant.salePrice), mixColors: [], customColor: "" });
  }

  function applyMixColors(key: string, mixColors: string[], locked: boolean) {
    if (locked) return;
    setLines((current) =>
      current.map((line) => {
        if (line.key !== key) return line;
        const product = state!.products.find((item) => item.id === line.productId);
        const mix = mixVariantOf(product);
        const solids = solidVariants(product);
        // 勾选 ≥2 种组成色 → 自动挂到混装规格；单色且有对应规格 → 用单色
        if (mixColors.length >= 2 && mix) {
          return {
            ...line,
            mixColors,
            variantId: mix.id,
            unitPrice: String(mix.salePrice ?? line.unitPrice),
          };
        }
        if (mixColors.length === 1 && solids.length) {
          const solid = solids.find((item) => item.color === mixColors[0]);
          if (solid) {
            return {
              ...line,
              mixColors: [],
              variantId: solid.id,
              unitPrice: String(solid.salePrice),
            };
          }
        }
        if (mix && !solids.length) {
          return { ...line, mixColors, variantId: mix.id, unitPrice: String(mix.salePrice ?? line.unitPrice) };
        }
        return { ...line, mixColors };
      }),
    );
  }

  function toggleMixColor(key: string, color: string, locked: boolean) {
    if (locked) return;
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    const on = line.mixColors.includes(color);
    const next = on ? line.mixColors.filter((item) => item !== color) : [...line.mixColors, color];
    applyMixColors(key, next, locked);
  }

  function addCustomMixColor(key: string, locked: boolean) {
    if (locked) return;
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    const color = line.customColor.trim();
    if (!color || isMixColor(color) || line.mixColors.includes(color)) {
      patch(key, { customColor: "" });
      return;
    }
    setLines((current) =>
      current.map((item) => {
        if (item.key !== key) return item;
        const mixColors = [...item.mixColors, color];
        const product = state!.products.find((entry) => entry.id === item.productId);
        const mix = mixVariantOf(product);
        const solids = solidVariants(product);
        if (mixColors.length >= 2 && mix) {
          return { ...item, mixColors, customColor: "", variantId: mix.id, unitPrice: String(mix.salePrice ?? item.unitPrice) };
        }
        if (mixColors.length === 1 && solids.length) {
          const solid = solids.find((entry) => entry.color === mixColors[0]);
          if (solid) return { ...item, mixColors: [], customColor: "", variantId: solid.id, unitPrice: String(solid.salePrice) };
        }
        if (mix && !solids.length) {
          return { ...item, mixColors, customColor: "", variantId: mix.id, unitPrice: String(mix.salePrice ?? item.unitPrice) };
        }
        return { ...item, mixColors, customColor: "" };
      }),
    );
  }

  function pickCustomer(customer: Customer) {
    setCustomerName(customer.name);
    setContact(customer.contact || "");
    setAddress(customer.address || "");
  }

  function payload() {
    return {
      id,
      customerName,
      contact,
      address,
      orderDate,
      planDate,
      remark,
      lines: lines.filter((line) => line.productId).map((line) => ({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        mixColors: line.mixColors,
        warehouseId: line.warehouseId,
        boxCount: Number(line.boxCount),
        unitPrice: Number(line.unitPrice),
        remark: line.remark,
      })),
    };
  }

  async function save(submit: boolean) {
    if (!customerName.trim()) return notify("请填写客户名称");
    const filled = lines.filter((line) => line.productId);
    if (filled.length === 0) return notify("请搜索并添加产品");
    if (filled.some((line) => !line.variantId || !Number(line.boxCount))) return notify("请把每一行的颜色和箱数填完整");
    for (const line of filled) {
      const product = state!.products.find((item) => item.id === line.productId);
      const variant = product?.variants.find((item) => item.id === line.variantId);
      if (!variant || !isMixColor(variant.color)) continue;
      if (normalizeMixColors(line.mixColors).length < 2) {
        return notify(`${product?.name || "产品"} 混装请至少勾选 2 种组成颜色（如粉蓝绿）`);
      }
    }
    const done = await act("order.save", { ...payload(), submit }, submit ? "订单已提交，等待三楼安排" : "订单已保存");
    if (!done.ok) return;
    const savedId = done.result?.id || id;
    if (!savedId) {
      notify("保存成功，请到销售单列表打开");
      router.push("/orders");
      return;
    }
    const nextSnap = snapshotOf({
      customerName,
      contact,
      address,
      orderDate,
      planDate,
      remark,
      lines,
    });
    setBaseline(nextSnap);
    setLeaveGuard(null);
    if (onSaved) {
      onSaved(String(savedId));
      return;
    }
    if (embedded) return;
    // 新建/提交后只打开该单详情，关掉「新建销售单」页签；需要再开请点「再来一单」
    replaceTab(`/orders/${savedId}`, id ? pathname : pathname || "/orders/new");
  }

  function cancelEdit() {
    const leave = () => {
      setLeaveGuard(null);
      if (onCancel) onCancel();
      else if (id) router.push(`/orders/${id}`);
      else router.push("/orders");
    };
    requestLeave(leave);
  }

  const preview = lines.map((line) => {
    const product = state.products.find((item) => item.id === line.productId);
    const variant = product?.variants.find((item) => item.id === line.variantId);
    const boxCount = Number(line.boxCount) || 0;
    const unitPrice = Number(line.unitPrice) || 0;
    const packQty = variant?.packQty || 0;
    return { packQty, pieces: boxCount * packQty, amount: boxCount * packQty * unitPrice };
  });
  const totalAmount = preview.reduce((sum, line) => sum + line.amount, 0);
  const totalBoxes = lines.reduce((sum, line) => sum + (Number(line.boxCount) || 0), 0);

  const orderNo = order?.orderNo || state.nextOrderNo;

  return (
    <div className="screen-only">
      <PageHeader
        title={embedded && order ? order.orderNo : order ? `编辑 ${order.orderNo}` : "新建销售单"}
        desc={
          editableFlow
            ? "在本单上直接改。改完点保存；未保存就离开会提示确认。"
            : "可改客户、日期、箱数，也可「添加产品」加货。已排单或送货的行不能改产品、颜色、仓库；箱数不能少于已送。已分配后改小箱数不会撤回配件或改入库，少发请按新箱数申请出库。"
        }
        extra={
          <>
            <div className="order-no-chip" title={order ? "本单号" : "保存后使用此单号"}>
              <span>销售单号</span>
              <b>{orderNo}</b>
              {dirty ? <em className="unsaved-dot" title="有未保存的修改">未保存</em> : null}
            </div>
            {embedded || onCancel ? (
              <button className="btn" type="button" onClick={cancelEdit}>
                取消
              </button>
            ) : null}
          </>
        }
      />
      <div className="card">
        <div className="card-bd grid-3">
          <label className="field">
            <span>客户名称</span>
            <CustomerSearch
              customers={state.customers}
              value={customerName}
              onChange={setCustomerName}
              onPick={pickCustomer}
            />
          </label>
          <label className="field">
            <span>销售日期</span>
            <input type="date" value={orderDate} onChange={(event) => setOrderDate(event.target.value)} />
          </label>
          <label className="field">
            <span>计划收货日期</span>
            <input type="date" value={planDate} onChange={(event) => setPlanDate(event.target.value)} />
          </label>
          <label className="field">
            <span>联系人</span>
            <input value={contact} onChange={(event) => setContact(event.target.value)} placeholder="可从客户档案带出，也可新建时填写" />
          </label>
          <label className="field wide" style={{ gridColumn: "span 2" }}>
            <span>送货地址</span>
            <input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="可从客户档案带出，保存订单时写入档案" />
          </label>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">
          <span>订单明细</span>
          <button className="btn btn-sm" type="button" onClick={() => setLines((current) => [...current, emptyLine()])} title="临时加货可新增产品行">
            添加产品
          </button>
        </div>
        {!editableFlow ? (
          <p className="muted" style={{ margin: "8px 16px 0" }}>
            已分配配件后改小箱数不会重分配、也不会改待入库；仓库按业务发货申请数量出库。
          </p>
        ) : null}
        <div className="table-wrap menu-wrap">
          <table>
            <thead>
              <tr>
                <th>编号</th>
                <th>产品</th>
                <th>颜色</th>
                <th>仓库</th>
                <th className="num">可用(箱)</th>
                <th className="num">总箱数</th>
                <th className="num">每箱数量</th>
                <th className="num">总数量</th>
                <th className="num">单价</th>
                <th className="num">金额</th>
                <th>备注</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = state.products.find((item) => item.id === line.productId);
                const variant = product?.variants.find((item) => item.id === line.variantId);
                const row = state.stocks.find((item) => item.itemType === "variant" && item.itemId === line.variantId && item.warehouseId === line.warehouseId);
                const avail = row ? row.onHand - row.reserved : null;
                const origin = line.id ? order?.lines.find((item) => item.id === line.id) : undefined;
                const locked = Boolean(
                  origin &&
                    (origin.qtyFromStock > 0 ||
                      origin.qtyToProduce > 0 ||
                      origin.reservedRemaining > 0 ||
                      origin.orderPool > 0 ||
                      origin.deliveredQty > 0 ||
                      origin.producedQty > 0 ||
                      origin.receivedForOrder > 0 ||
                      origin.receivedExcess > 0),
                );
                return (
                  <tr key={line.key}>
                    <td>{index + 1}</td>
                    <td style={{ minWidth: 220 }}>
                      <ProductSearch
                        products={state.products}
                        productId={line.productId}
                        variantId={line.variantId}
                        locked={locked}
                        onPick={(productId, variantId) => onPick(line.key, productId, variantId)}
                      />
                    </td>
                    <td className="mix-color-cell" style={{ minWidth: 160 }}>
                      {(() => {
                        const mixVar = mixVariantOf(product);
                        const solids = solidVariants(product);
                        const mixOnly = Boolean(product && mixVar && solids.length === 0);
                        const showMixPicks = Boolean(mixVar && (mixOnly || isMixColor(variant?.color || "") || line.mixColors.length > 0));
                        return (
                          <>
                            {!mixOnly ? (
                              <select
                                value={solids.some((item) => item.id === line.variantId) ? line.variantId : ""}
                                disabled={!product || locked}
                                onChange={(event) => onVariant(line.key, event.target.value, line.productId)}
                              >
                                <option value="">{product ? "请选择单色" : ""}</option>
                                {solids.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.color}
                                  </option>
                                ))}
                              </select>
                            ) : null}
                            {mixVar && (mixOnly || showMixPicks || solids.length > 0) ? (
                              <div className="mix-color-picks" title="业务按客户要求勾选/添加组成色；配件档案缺色由包装再补">
                                <div className="mix-color-label">{mixOnly ? "组成色（至少勾 2 种，可自定义）" : "或勾选多种开混装（至少 2 种，可自定义）"}</div>
                                {(() => {
                                  const archiveColors = bomArchiveColors(product, state.parts);
                                  const colorOptions = [
                                    ...archiveColors,
                                    ...MIX_COLOR_PRESETS.filter((color) => !archiveColors.includes(color)),
                                    ...line.mixColors.filter((color) => !archiveColors.includes(color) && !MIX_COLOR_PRESETS.includes(color)),
                                  ];
                                  return (
                                    <>
                                      <div className="mix-color-list">
                                        {colorOptions.map((color) => (
                                          <label key={color} className="mix-color-pick">
                                            <input
                                              type="checkbox"
                                              checked={line.mixColors.includes(color)}
                                              disabled={locked}
                                              onChange={() => toggleMixColor(line.key, color, locked)}
                                            />
                                            <span>
                                              {color}
                                              {archiveColors.includes(color) ? null : <em className="mix-color-new">客户色</em>}
                                            </span>
                                          </label>
                                        ))}
                                      </div>
                                      {!locked ? (
                                        <div className="mix-color-custom">
                                          <input
                                            value={line.customColor}
                                            placeholder="客户要求的其它颜色"
                                            onChange={(event) => patch(line.key, { customColor: event.target.value })}
                                            onKeyDown={(event) => {
                                              if (event.key === "Enter") {
                                                event.preventDefault();
                                                addCustomMixColor(line.key, locked);
                                              }
                                            }}
                                          />
                                          <button className="btn btn-sm" type="button" onClick={() => addCustomMixColor(line.key, locked)}>
                                            添加并勾选
                                          </button>
                                        </div>
                                      ) : null}
                                    </>
                                  );
                                })()}
                              </div>
                            ) : null}
                            {product && !mixVar && !solids.length ? <span className="muted">请先在产品档案添加颜色</span> : null}
                          </>
                        );
                      })()}
                    </td>
                    <td style={{ minWidth: 110 }}>
                      <select value={line.warehouseId} disabled={!product || locked} onChange={(event) => patch(line.key, { warehouseId: event.target.value })}>
                        {line.warehouseId ? null : <option value=""></option>}
                        {finished.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={avail !== null && avail <= 0 ? "num low" : "num"}>{avail ?? "—"}</td>
                    <td>
                      <input style={{ width: 72 }} value={line.boxCount} onChange={(event) => patch(line.key, { boxCount: event.target.value })} />
                    </td>
                    <td className="num">{variant?.packQty ?? "—"}</td>
                    <td className="num">{line.productId ? preview[index].pieces : "—"}</td>
                    <td>
                      <input style={{ width: 80 }} value={line.unitPrice} onChange={(event) => patch(line.key, { unitPrice: event.target.value })} />
                    </td>
                    <td className="num">{line.productId ? money(preview[index].amount) : "—"}</td>
                    <td>
                      <input value={line.remark} onChange={(event) => patch(line.key, { remark: event.target.value })} />
                    </td>
                    <td>
                      <button
                        className="btn btn-sm btn-danger"
                        type="button"
                        disabled={locked}
                        onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="strong">
                  合计
                </td>
                <td className="num strong">{totalBoxes}</td>
                <td />
                <td className="num strong">{preview.reduce((sum, line) => sum + line.pieces, 0)}</td>
                <td />
                <td className="num strong">{money(totalAmount)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="card-bd">
          <label className="field">
            <span>备注</span>
            <textarea rows={2} value={remark} onChange={(event) => setRemark(event.target.value)} />
          </label>
          <div className="action-bar" style={{ marginTop: 12 }}>
            <button className="btn" type="button" disabled={busy} onClick={() => save(false)}>
              {editableFlow ? "保存草稿" : "保存"}
            </button>
            {editableFlow ? (
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => save(true)}>
                提交给三楼
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
