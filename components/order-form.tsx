"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { money } from "@/lib/format";
import type { PublicState } from "@/lib/types";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

interface DraftLine {
  key: string;
  id?: string;
  productId: string;
  variantId: string;
  warehouseId: string;
  boxCount: string;
  unitPrice: string;
  remark: string;
}

function blankLine(state: PublicState): DraftLine {
  const product = state.products[0];
  const variant = product.variants[0];
  return {
    key: crypto.randomUUID(),
    productId: product.id,
    variantId: variant.id,
    warehouseId: product.warehouseId,
    boxCount: "1",
    unitPrice: String(variant.salePrice),
    remark: "",
  };
}

export function OrderForm({ id }: { id?: string }) {
  const { state, act, busy, notify } = useStore();
  const router = useRouter();
  const [customerName, setCustomerName] = useState("");
  const [contact, setContact] = useState("");
  const [address, setAddress] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [planDate, setPlanDate] = useState("");
  const [remark, setRemark] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!state || loaded) return;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (!id) {
      setOrderDate(today);
      setLines([blankLine(state)]);
      setLoaded(true);
      return;
    }
    const order = state.orders.find((item) => item.id === id);
    if (!order) {
      setLoaded(true);
      return;
    }
    setCustomerName(order.customerName);
    setContact(order.contact);
    setAddress(order.address);
    setOrderDate(order.orderDate);
    setPlanDate(order.planDate);
    setRemark(order.remark);
    setLines(
      order.lines.map((line) => ({
        key: line.id,
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        warehouseId: line.warehouseId,
        boxCount: String(line.boxCount),
        unitPrice: String(line.unitPrice),
        remark: line.remark,
      })),
    );
    setLoaded(true);
  }, [state, id, loaded]);

  if (!state || !loaded) return null;
  if (state.products.length === 0) return <PageHeader title="还没有产品" desc="请先由销售或管理员新建产品，再回来下单。" />;
  const order = id ? state.orders.find((item) => item.id === id) : null;
  if (id && !order) return <PageHeader title="没有这张销售单" />;
  const editableFlow = !order || order.status === "draft" || order.status === "schedule_rejected";

  const finished = state.warehouses.filter((item) => item.kind === "finished");

  function patch(key: string, partial: Partial<DraftLine>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...partial } : line)));
  }

  function onProduct(key: string, productId: string) {
    const product = state!.products.find((item) => item.id === productId);
    if (!product) return;
    const variant = product.variants[0];
    patch(key, { productId, variantId: variant.id, warehouseId: product.warehouseId, unitPrice: String(variant.salePrice) });
  }

  function onVariant(key: string, variantId: string, productId: string) {
    const product = state!.products.find((item) => item.id === productId);
    const variant = product?.variants.find((item) => item.id === variantId);
    if (!variant) return;
    patch(key, { variantId, unitPrice: String(variant.salePrice) });
  }

  function fillCustomer() {
    const found = state!.customers.find((item) => item.name === customerName.trim());
    if (!found) return;
    if (!address) setAddress(found.address);
    if (!contact) setContact(found.contact);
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
      lines: lines.map((line) => ({
        id: line.id,
        productId: line.productId,
        variantId: line.variantId,
        warehouseId: line.warehouseId,
        boxCount: Number(line.boxCount),
        unitPrice: Number(line.unitPrice),
        remark: line.remark,
      })),
    };
  }

  async function save(submit: boolean) {
    if (!customerName.trim()) return notify("请填写客户名称");
    if (lines.length === 0) return notify("请至少添加一行产品");
    if (lines.some((line) => !line.variantId || !Number(line.boxCount))) return notify("请把每一行的颜色和箱数填完整");
    const done = await act("order.save", { ...payload(), submit }, submit ? "订单已提交，等待包装排单" : "订单已保存");
    if (!done.ok) return;
    router.push(`/orders/${done.result?.id || id}`);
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

  return (
    <div className="screen-only">
      <PageHeader
        title={order ? `编辑 ${order.orderNo}` : "新建销售单"}
        desc={editableFlow ? "按颜色和箱数下单。单价按件，金额 = 箱数 × 每箱数量 × 单价。" : "可以改客户、日期、单价和箱数。箱数改多后，没送完的会回到部分交付；回到销售单点「请三楼再排单」，三楼只排多出来的箱数。已送数量超过箱数时显示超发货。已经排单或送货的行不能改产品、颜色、仓库。"}
      />
      <div className="card">
        <div className="card-bd grid-3">
          <label className="field">
            <span>客户名称</span>
            <input list="customer-list" value={customerName} onChange={(event) => setCustomerName(event.target.value)} onBlur={fillCustomer} placeholder="选择或输入新客户" />
            <datalist id="customer-list">
              {state.customers.map((item) => (
                <option key={item.id} value={item.name} />
              ))}
            </datalist>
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
            <input value={contact} onChange={(event) => setContact(event.target.value)} />
          </label>
          <label className="field wide" style={{ gridColumn: "span 2" }}>
            <span>送货地址</span>
            <input value={address} onChange={(event) => setAddress(event.target.value)} />
          </label>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">
          <span>订单明细</span>
          <button className="btn btn-sm" type="button" onClick={() => setLines((current) => [...current, blankLine(state)])}>
            添加产品
          </button>
        </div>
        <div className="table-wrap">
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
                const avail = row ? row.onHand - row.reserved : 0;
                return (
                  <tr key={line.key}>
                    <td>{index + 1}</td>
                    <td style={{ minWidth: 180 }}>
                      <select value={line.productId} onChange={(event) => onProduct(line.key, event.target.value)}>
                        {state.products.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.sku} {item.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ minWidth: 100 }}>
                      <select value={line.variantId} onChange={(event) => onVariant(line.key, event.target.value, line.productId)}>
                        {product?.variants.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.color}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ minWidth: 110 }}>
                      <select value={line.warehouseId} onChange={(event) => patch(line.key, { warehouseId: event.target.value })}>
                        {finished.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={avail <= 0 ? "num low" : "num"}>{avail}</td>
                    <td>
                      <input style={{ width: 72 }} value={line.boxCount} onChange={(event) => patch(line.key, { boxCount: event.target.value })} />
                    </td>
                    <td className="num">{variant?.packQty ?? "—"}</td>
                    <td className="num">{preview[index].pieces}</td>
                    <td>
                      <input style={{ width: 80 }} value={line.unitPrice} onChange={(event) => patch(line.key, { unitPrice: event.target.value })} />
                    </td>
                    <td className="num">{money(preview[index].amount)}</td>
                    <td>
                      <input value={line.remark} onChange={(event) => patch(line.key, { remark: event.target.value })} />
                    </td>
                    <td>
                      <button className="btn btn-sm btn-danger" type="button" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>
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
                提交排单
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
