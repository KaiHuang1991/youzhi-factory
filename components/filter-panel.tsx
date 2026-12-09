"use client";

import { useState } from "react";

export type FilterField =
  | { type: "text"; key: string; label: string; placeholder?: string; options?: string[] }
  | { type: "select"; key: string; label: string; options: { value: string; label: string }[] }
  | { type: "dates"; from: string; to: string; label: string };

export const SHIP_OPTIONS = [
  { value: "none", label: "未送货" },
  { value: "partial", label: "部分送货" },
  { value: "full", label: "全部送货" },
  { value: "over", label: "超发货" },
];

export const PAY_OPTIONS = [
  { value: "none", label: "未收款" },
  { value: "partial", label: "部分收款" },
  { value: "full", label: "全部收款" },
];

export function salesFilterFields(hints: { customers: string[]; products: string[]; colors: string[]; sales: string[] }): FilterField[] {
  return [
    { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名或电话", options: hints.customers },
    { type: "text", key: "phone", label: "电话号码", placeholder: "请输入电话" },
    { type: "text", key: "orderNo", label: "单号", placeholder: "请输入单号" },
    { type: "text", key: "remark", label: "备注", placeholder: "请输入备注" },
    { type: "select", key: "ship", label: "送货状态", options: SHIP_OPTIONS },
    { type: "select", key: "pay", label: "收款状态", options: PAY_OPTIONS },
    { type: "dates", from: "from", to: "to", label: "销售日期" },
    { type: "text", key: "product", label: "产品", placeholder: "请选择或输入", options: hints.products },
    { type: "text", key: "color", label: "颜色", placeholder: "请选择或输入", options: hints.colors },
    { type: "text", key: "sales", label: "业务员", placeholder: "请选择或输入", options: hints.sales },
    { type: "text", key: "address", label: "送货地址", placeholder: "请输入送货地址" },
  ];
}

export function productFilterFields(hints: {
  names: string[];
  categories: string[];
  colors: string[];
  warehouses: { value: string; label: string }[];
}): FilterField[] {
  return [
    { type: "text", key: "sku", label: "货号", placeholder: "请输入货号或条码" },
    { type: "text", key: "name", label: "名称", placeholder: "请选择或输入", options: hints.names },
    {
      type: "select",
      key: "category",
      label: "分类",
      options: hints.categories.map((item) => ({ value: item, label: item })),
    },
    { type: "text", key: "color", label: "颜色", placeholder: "请选择或输入", options: hints.colors },
    {
      type: "select",
      key: "tag",
      label: "标签",
      options: [
        { value: "爆款", label: "爆款" },
        { value: "新品", label: "新品" },
        { value: "促销", label: "促销" },
      ],
    },
    { type: "select", key: "warehouseId", label: "仓库", options: hints.warehouses },
    { type: "text", key: "remark", label: "备注", placeholder: "请输入备注" },
  ];
}

export function FilterPanel({
  fields,
  values,
  onChange,
  onClear,
  plain,
  defaultOpen = false,
  idPrefix = "flt",
}: {
  fields: FilterField[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onClear: () => void;
  plain?: boolean;
  defaultOpen?: boolean;
  idPrefix?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const body = (
    <>
      <div className="filter-grid">
        {fields.map((field) => {
          if (field.type === "dates") {
            return (
              <div className="filter-field" key={field.label}>
                <span>{field.label}</span>
                <span className="filter-dates">
                  <input type="date" aria-label={`${field.label}开始`} value={values[field.from] || ""} onChange={(event) => onChange(field.from, event.target.value)} />
                  <em>至</em>
                  <input type="date" aria-label={`${field.label}结束`} value={values[field.to] || ""} onChange={(event) => onChange(field.to, event.target.value)} />
                </span>
              </div>
            );
          }
          if (field.type === "select") {
            return (
              <label className="filter-field" key={field.key}>
                <span>{field.label}</span>
                <select value={values[field.key] || ""} onChange={(event) => onChange(field.key, event.target.value)}>
                  <option value="">请选择</option>
                  {field.options.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            );
          }
          const listId = field.options?.length ? `${idPrefix}-${field.key}` : undefined;
          return (
            <div className="filter-field" key={field.key}>
              <span>{field.label}</span>
              <input
                value={values[field.key] || ""}
                placeholder={field.placeholder || "请输入"}
                list={listId}
                aria-label={field.label}
                onChange={(event) => onChange(field.key, event.target.value)}
              />
              {listId ? (
                <datalist id={listId}>
                  {field.options!.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="filter-actions">
        <button className="btn" type="button" onClick={onClear}>
          清空
        </button>
      </div>
    </>
  );
  return (
    <div className="filter-wrap">
      <button className="btn btn-primary" type="button" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        搜索
      </button>
      {open ? plain ? <div className="filter-plain">{body}</div> : <div className="card filter-card">{body}</div> : null}
    </div>
  );
}
