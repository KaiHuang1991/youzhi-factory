"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cartonVolumeM3, formatVolumeM3, lineVolumeM3, orderVolumeM3 } from "@/lib/carton-volume";
import { money, salesCanEditOrder } from "@/lib/format";
import { onOrderGridKeyDown } from "@/lib/grid-nav";
import { bomArchiveColors, isMixColor, lineMixColors, mixVariantOf, MIX_COLOR_PRESETS, normalizeMixColors, solidVariants } from "@/lib/mix-color";
import type { Customer, OrderLine, Product, SalesOrder } from "@/lib/types";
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
  packQty: string;
  unitPrice: string;
  outerSize: string;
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
    packQty: "",
    unitPrice: "",
    outerSize: "",
    remark: "",
  };
}

/** 记住该产品上次成交单价：先看同一客户，再看本人开过的单 */
function rememberedUnitPrice(
  orders: SalesOrder[],
  productId: string,
  variantId: string,
  customerName: string,
  userId: string,
  fallback: number,
  excludeOrderId?: string,
) {
  const name = customerName.trim();
  const rows = orders
    .filter((order) => order.status !== "cancelled" && order.id !== excludeOrderId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt));
  const hit = (pred: (order: SalesOrder, line: OrderLine) => boolean) => {
    for (const order of rows) {
      for (const line of order.lines) {
        if (pred(order, line) && Number(line.unitPrice) > 0) return line.unitPrice;
      }
    }
    return null;
  };
  return (
    hit((order, line) => order.customerName === name && line.productId === productId && line.variantId === variantId) ??
    hit((order, line) => order.customerName === name && line.productId === productId) ??
    hit((order, line) => order.creatorId === userId && line.productId === productId && line.variantId === variantId) ??
    hit((order, line) => order.creatorId === userId && line.productId === productId) ??
    hit((_order, line) => line.productId === productId && line.variantId === variantId) ??
    hit((_order, line) => line.productId === productId) ??
    fallback
  );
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
      packQty: line.packQty.trim(),
      unitPrice: line.unitPrice.trim(),
      outerSize: line.outerSize.trim(),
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
  disabled,
}: {
  customers: Customer[];
  value: string;
  onChange: (name: string) => void;
  onPick: (customer: Customer) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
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
    <div className="goods-pick" ref={rootRef} data-grid-lock={open ? "menu" : undefined}>
      <div className="goods-pick-row">
        <input
          value={open ? query : value}
          placeholder="搜索已有客户，或输入新客户名称"
          aria-label="客户名称"
          disabled={disabled}
          onFocus={() => {
            setQuery(value);
            setActive(0);
          }}
          onClick={() => {
            setQuery(value);
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => {
            window.setTimeout(() => setOpen(false), 120);
          }}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            onChange(next);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            if (!open) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((current) => Math.min(matches.length - 1, current + 1));
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((current) => Math.max(0, current - 1));
            }
            if (event.key === "Enter" && matches[active]) {
              event.preventDefault();
              onPick(matches[active]);
              onChange(matches[active].name);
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
          {matches.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`${item.name === value.trim() ? "on" : ""}${index === active ? " hi" : ""}`.trim()}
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
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const matches = (q ? products.filter((item) => `${item.sku} ${item.name}`.toLowerCase().includes(q)) : products).slice(0, 12);

  function pick(product: Product) {
    const mix = mixVariantOf(product);
    const solids = solidVariants(product);
    const preferred =
      product.id === productId && variantId
        ? variantId
        : mix
          ? mix.id
          : solids[0]?.id || product.variants[0]?.id || "";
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
    <div className="goods-pick" ref={rootRef} data-grid-lock={open ? "menu" : undefined}>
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
            setActive(0);
          }}
          onClick={() => {
            setQuery("");
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => {
            window.setTimeout(() => setOpen(false), 120);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            if (!open) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((current) => Math.min(Math.max(matches.length - 1, 0), current + 1));
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((current) => Math.max(0, current - 1));
            }
            if (event.key === "Enter" && matches[active]) {
              event.preventDefault();
              pick(matches[active]);
            }
          }}
        />
      </div>
      {open ? (
        <div className="goods-menu">
          {matches.length === 0 ? <div className="muted">没有匹配的产品</div> : null}
          {matches.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`${item.id === productId ? "on" : ""}${index === active ? " hi" : ""}`.trim()}
              onClick={() => pick(item)}
            >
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
        packQty: String(line.packQty),
        unitPrice: String(line.unitPrice),
        outerSize: line.outerSize || product?.variants.find((item) => item.id === line.variantId)?.outerSize || "",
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
  const frozen = Boolean(order && !salesCanEditOrder(order.status));

  const finished = state.warehouses.filter((item) => item.kind === "finished");

  function patch(key: string, partial: Partial<DraftLine>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...partial } : line)));
  }

  function onPick(key: string, productId: string, variantId: string) {
    const product = state!.products.find((item) => item.id === productId);
    const mix = mixVariantOf(product);
    const solids = solidVariants(product);
    const preferId = variantId || (mix ? mix.id : solids[0]?.id || "");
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
              packQty: String(variant.packQty),
              unitPrice: String(
                rememberedUnitPrice(state!.orders, product.id, variant.id, customerName, state!.me.id, variant.salePrice, id),
              ),
              boxCount: line.boxCount || "1",
              outerSize: variant.outerSize || "",
            }
          : line,
      ),
    );
  }

  function onVariant(key: string, variantId: string, productId: string) {
    const product = state!.products.find((item) => item.id === productId);
    const variant = product?.variants.find((item) => item.id === variantId);
    if (!variant) return;
    patch(key, {
      variantId,
      packQty: String(variant.packQty),
      unitPrice: String(rememberedUnitPrice(state!.orders, productId, variant.id, customerName, state!.me.id, variant.salePrice, id)),
      mixColors: [],
      customColor: "",
      outerSize: variant.outerSize || "",
    });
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
            unitPrice: line.unitPrice.trim() ? line.unitPrice : String(mix.salePrice ?? ""),
            outerSize: line.variantId === mix.id ? line.outerSize : mix.outerSize || "",
          };
        }
        if (mixColors.length === 1 && solids.length) {
          const solid = solids.find((item) => item.color === mixColors[0]);
          if (solid) {
            return {
              ...line,
              mixColors: [],
              variantId: solid.id,
              unitPrice: line.unitPrice.trim() ? line.unitPrice : String(solid.salePrice),
              outerSize: line.variantId === solid.id ? line.outerSize : solid.outerSize || "",
            };
          }
        }
        if (!mixColors.length && mix) {
          return { ...line, mixColors: [], variantId: mix.id, outerSize: line.variantId === mix.id ? line.outerSize : mix.outerSize || "" };
        }
        if (mix && !solids.length) {
          return { ...line, mixColors, variantId: mix.id, unitPrice: line.unitPrice.trim() ? line.unitPrice : String(mix.salePrice ?? ""), outerSize: line.variantId === mix.id ? line.outerSize : mix.outerSize || "" };
        }
        return { ...line, mixColors };
      }),
    );
  }

  function linePickedColors(line: DraftLine) {
    if (line.mixColors.length) return line.mixColors;
    const product = state!.products.find((item) => item.id === line.productId);
    const solid = solidVariants(product).find((item) => item.id === line.variantId);
    return solid ? [solid.color] : [];
  }

  function toggleMixColor(key: string, color: string, locked: boolean) {
    if (locked) return;
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    const current = linePickedColors(line);
    const on = current.includes(color);
    const next = on ? current.filter((item) => item !== color) : [...current, color];
    applyMixColors(key, next, locked);
  }

  function addCustomMixColor(key: string, locked: boolean) {
    if (locked) return;
    const line = lines.find((item) => item.key === key);
    if (!line) return;
    const color = line.customColor.trim();
    const currentColors = linePickedColors(line);
    if (!color || isMixColor(color) || currentColors.includes(color)) {
      patch(key, { customColor: "" });
      return;
    }
    setLines((current) =>
      current.map((item) => {
        if (item.key !== key) return item;
        const mixColors = [...linePickedColors(item), color];
        const product = state!.products.find((entry) => entry.id === item.productId);
        const mix = mixVariantOf(product);
        const solids = solidVariants(product);
        if (mixColors.length >= 2 && mix) {
          return { ...item, mixColors, customColor: "", variantId: mix.id, unitPrice: item.unitPrice.trim() ? item.unitPrice : String(mix.salePrice ?? ""), outerSize: item.variantId === mix.id ? item.outerSize : mix.outerSize || "" };
        }
        if (mixColors.length === 1 && solids.length) {
          const solid = solids.find((entry) => entry.color === mixColors[0]);
          if (solid) return { ...item, mixColors: [], customColor: "", variantId: solid.id, unitPrice: item.unitPrice.trim() ? item.unitPrice : String(solid.salePrice), outerSize: item.variantId === solid.id ? item.outerSize : solid.outerSize || "" };
        }
        if (mix && !solids.length) {
          return { ...item, mixColors, customColor: "", variantId: mix.id, unitPrice: item.unitPrice.trim() ? item.unitPrice : String(mix.salePrice ?? ""), outerSize: item.variantId === mix.id ? item.outerSize : mix.outerSize || "" };
        }
        return { ...item, mixColors, customColor: "" };
      }),
    );
  }

  function pickCustomer(customer: Customer) {
    setCustomerName(customer.name);
    setContact(customer.contact || "");
    setAddress(customer.address || "");
    setLines((current) =>
      current.map((line) => {
        if (!line.productId) return line;
        const product = state!.products.find((item) => item.id === line.productId);
        const variant = product?.variants.find((item) => item.id === line.variantId);
        if (!product || !variant) return line;
        const typed = Number(line.unitPrice);
        if (line.unitPrice.trim() && typed > 0 && typed !== variant.salePrice) return line;
        return {
          ...line,
          unitPrice: String(
            rememberedUnitPrice(state!.orders, product.id, variant.id, customer.name, state!.me.id, variant.salePrice, id),
          ),
        };
      }),
    );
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
        packQty: Number(line.packQty),
        unitPrice: Number(line.unitPrice),
        outerSize: line.outerSize.trim(),
        remark: line.remark,
      })),
    };
  }

  async function save(submit: boolean) {
    const current = id ? state?.orders.find((item) => item.id === id) : null;
    if (current && !salesCanEditOrder(current.status)) return notify("订单已进入包装阶段，不能再修改");
    if (!customerName.trim()) return notify("请填写客户名称");
    const filled = lines.filter((line) => line.productId);
    if (filled.length === 0) return notify("请搜索并添加产品");
    if (filled.some((line) => !line.variantId || !Number(line.boxCount) || !Number(line.packQty))) {
      return notify("请把每一行的颜色、箱数和每箱数量填完整");
    }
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
    const packQty = Number(line.packQty) || variant?.packQty || 0;
    const volume = line.productId ? lineVolumeM3(line.outerSize, boxCount) : null;
    return { packQty, pieces: boxCount * packQty, amount: boxCount * packQty * unitPrice, volume };
  });
  const totalAmount = preview.reduce((sum, line) => sum + line.amount, 0);
  const totalBoxes = lines.reduce((sum, line) => sum + (Number(line.boxCount) || 0), 0);
  const totalVolume = orderVolumeM3(lines.filter((line) => line.productId).map((line) => ({ outerSize: line.outerSize, boxCount: Number(line.boxCount) || 0 })));

  const orderNo = order?.orderNo || state.nextOrderNo;
  const lineRow = (index: number) => 2 + index;
  const remarkRow = 2 + lines.length;

  return (
    <div className="screen-only" onKeyDownCapture={onOrderGridKeyDown}>
      <PageHeader
        title={embedded && order ? order.orderNo : order ? `编辑 ${order.orderNo}` : "新建销售单"}
        desc={
          frozen
            ? "订单已进入包装阶段，不能再修改。"
            : editableFlow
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
          <label className="field" data-grid-row={0} data-grid-col={0}>
            <span>客户名称</span>
            <CustomerSearch
              customers={state.customers}
              value={customerName}
              onChange={setCustomerName}
              onPick={pickCustomer}
              disabled={frozen}
            />
          </label>
          <label className="field" data-grid-row={0} data-grid-col={1}>
            <span>销售日期</span>
            <input type="date" value={orderDate} disabled={frozen} onChange={(event) => setOrderDate(event.target.value)} />
          </label>
          <label className="field" data-grid-row={0} data-grid-col={2}>
            <span>计划收货日期</span>
            <input type="date" value={planDate} disabled={frozen} onChange={(event) => setPlanDate(event.target.value)} />
          </label>
          <label className="field" data-grid-row={1} data-grid-col={0}>
            <span>联系人</span>
            <input value={contact} disabled={frozen} onChange={(event) => setContact(event.target.value)} placeholder="可从客户档案带出，也可新建时填写" />
          </label>
          <label className="field wide" style={{ gridColumn: "span 2" }} data-grid-row={1} data-grid-col={1}>
            <span>送货地址</span>
            <input value={address} disabled={frozen} onChange={(event) => setAddress(event.target.value)} placeholder="可从客户档案带出，保存订单时写入档案" />
          </label>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">
          <span>订单明细</span>
          {frozen ? null : (
            <button className="btn btn-sm" type="button" onClick={() => setLines((current) => [...current, emptyLine()])} title="临时加货可新增产品行">
              添加产品
            </button>
          )}
        </div>
        {frozen ? (
          <p className="muted" style={{ margin: "8px 16px 0" }}>
            订单已进入包装阶段，不能再修改。
          </p>
        ) : !editableFlow ? (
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
                <th>外箱尺寸</th>
                <th className="num">体积</th>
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
                const locked =
                  frozen ||
                  Boolean(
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
                    <td style={{ minWidth: 220 }} data-grid-row={lineRow(index)} data-grid-col={0}>
                      <ProductSearch
                        products={state.products}
                        productId={line.productId}
                        variantId={line.variantId}
                        locked={locked}
                        onPick={(productId, variantId) => onPick(line.key, productId, variantId)}
                      />
                    </td>
                    <td className="mix-color-cell" style={{ minWidth: 160 }} data-grid-row={lineRow(index)} data-grid-col={1}>
                      {(() => {
                        if (!product) return null;
                        const mixVar = mixVariantOf(product);
                        const solids = solidVariants(product);
                        const mixOnly = Boolean(mixVar && solids.length === 0);
                        if (mixVar) {
                          return (
                            <div className="mix-color-picks" title="业务按客户要求勾选/添加组成色；配件档案缺色由包装再补">
                              <div className="mix-color-label">
                                {mixOnly
                                  ? "组成色（至少勾 2 种，可自定义）"
                                  : "选择颜色（单色勾 1 种，混装至少 2 种，可自定义）"}
                              </div>
                              {(() => {
                                const archiveColors = bomArchiveColors(product, state.parts);
                                const colorOptions = [
                                  ...archiveColors,
                                  ...MIX_COLOR_PRESETS.filter((color) => !archiveColors.includes(color)),
                                  ...line.mixColors.filter((color) => !archiveColors.includes(color) && !MIX_COLOR_PRESETS.includes(color)),
                                ];
                                const selectedSolid = solids.find((item) => item.id === line.variantId)?.color || "";
                                return (
                                  <>
                                    <div className="mix-color-list">
                                      {colorOptions.map((color) => (
                                        <label key={color} className="mix-color-pick">
                                          <input
                                            type="checkbox"
                                            checked={line.mixColors.includes(color) || selectedSolid === color}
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
                          );
                        }
                        if (solids.length) {
                          return (
                            <div className="mix-color-picks">
                              <div className="mix-color-label">选择颜色</div>
                              <div className="mix-color-list">
                                {solids.map((item) => (
                                  <label key={item.id} className="mix-color-pick">
                                    <input
                                      type="radio"
                                      name={`solid-${line.key}`}
                                      checked={line.variantId === item.id}
                                      disabled={locked}
                                      onChange={() => onVariant(line.key, item.id, line.productId)}
                                    />
                                    <span>{item.color}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          );
                        }
                        return <span className="muted">请先在产品档案添加颜色</span>;
                      })()}
                    </td>
                    <td style={{ minWidth: 110 }} data-grid-row={lineRow(index)} data-grid-col={2}>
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
                    <td data-grid-row={lineRow(index)} data-grid-col={3}>
                      <input style={{ width: 72 }} value={line.boxCount} disabled={frozen} onChange={(event) => patch(line.key, { boxCount: event.target.value })} />
                    </td>
                    <td data-grid-row={lineRow(index)} data-grid-col={4}>
                      <input
                        style={{ width: 72 }}
                        value={line.packQty}
                        disabled={!line.productId || frozen}
                        onChange={(event) => patch(line.key, { packQty: event.target.value })}
                      />
                    </td>
                    <td className="num">{line.productId ? preview[index].pieces : "—"}</td>
                    <td data-grid-row={lineRow(index)} data-grid-col={5}>
                      <input style={{ width: 80 }} value={line.unitPrice} disabled={frozen} onChange={(event) => patch(line.key, { unitPrice: event.target.value })} />
                    </td>
                    <td className="num">{line.productId ? money(preview[index].amount) : "—"}</td>
                    <td data-grid-row={lineRow(index)} data-grid-col={6}>
                      <input
                        style={{ width: 118 }}
                        value={line.outerSize}
                        disabled={!line.productId || frozen}
                        aria-label="外箱尺寸"
                        placeholder="长×宽×高cm"
                        title="长×宽×高，未写单位按厘米。体积 = 长×宽×高÷1,000,000×箱数"
                        onChange={(event) => patch(line.key, { outerSize: event.target.value })}
                      />
                    </td>
                    <td
                      className="num"
                      title={
                        preview[index].volume != null
                          ? `单箱 ${formatVolumeM3(cartonVolumeM3(line.outerSize))} × ${Number(line.boxCount) || 0} 箱`
                          : line.outerSize
                            ? "请按长×宽×高填写，如 52×38×42"
                            : "填写外箱尺寸后自动算体积"
                      }
                    >
                      {line.productId ? formatVolumeM3(preview[index].volume) : "—"}
                    </td>
                    <td data-grid-row={lineRow(index)} data-grid-col={7}>
                      <input value={line.remark} disabled={frozen} onChange={(event) => patch(line.key, { remark: event.target.value })} />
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
                <td />
                <td className="num strong">{formatVolumeM3(totalVolume)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="card-bd">
          <label className="field" data-grid-row={remarkRow} data-grid-col={0}>
            <span>备注</span>
            <textarea rows={2} value={remark} disabled={frozen} onChange={(event) => setRemark(event.target.value)} />
          </label>
          {frozen ? null : (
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
          )}
        </div>
      </div>
    </div>
  );
}
