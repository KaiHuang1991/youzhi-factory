"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { can, isOrderUnfinished } from "@/lib/format";
import { filtering, queryOf, textHit } from "@/lib/list-filter";
import type { Customer } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { Modal, PageHeader } from "./ui";

type Draft = { id?: string; name: string; contact: string; address: string };

export function CustomersPage() {
  const { state, act, busy, notify, openTab } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Customer | null>(null);
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    if (!state || synced) return;
    if (!can(state.me.activeRole, ["sales"])) return;
    setSynced(true);
    void act("customer.sync", {});
  }, [state, synced, act]);

  if (!state) return null;
  const role = state.me.activeRole;
  if (!can(role, ["sales"])) {
    return <PageHeader title="客户档案" desc="客户档案仅业务部可维护。" />;
  }

  const rows = state.customers
    .map((customer) => {
      const orders = state.orders.filter(
        (order) => order.customerId === customer.id || order.customerName === customer.name,
      );
      const open = orders.filter((order) => isOrderUnfinished(order)).length;
      return { customer, orderCount: orders.length, openCount: open };
    })
    .filter(({ customer }) => {
      if (!textHit(customer.name, queryOf(values, "name"))) return false;
      if (!textHit(customer.contact, queryOf(values, "contact"))) return false;
      if (!textHit(customer.address, queryOf(values, "address"))) return false;
      return true;
    })
    .sort((a, b) => a.customer.name.localeCompare(b.customer.name, "zh"));
  const view = pageOf(rows, page);

  async function saveDraft() {
    if (!draft) return;
    if (!draft.name.trim()) return notify("请填写客户名称");
    const done = await act(
      "customer.save",
      {
        id: draft.id,
        name: draft.name.trim(),
        contact: draft.contact.trim(),
        address: draft.address.trim(),
      },
      draft.id ? "客户档案已保存" : "已新建客户",
    );
    if (done.ok) setDraft(null);
  }

  return (
    <div>
      <PageHeader
        title="客户档案"
        desc="记录下单时的客户名称、联系人、送货地址。制作销售单时可直接选用，也可边下单边新建。"
        extra={
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => setDraft({ name: "", contact: "", address: "" })}
          >
            新建客户
          </button>
        }
      />
      <FilterPanel
        idPrefix="cust"
        fields={[
          { type: "text", key: "name", label: "客户名称", placeholder: "请输入客户名" },
          { type: "text", key: "contact", label: "联系人", placeholder: "联系人或电话" },
          { type: "text", key: "address", label: "送货地址", placeholder: "请输入地址" },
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
                <th>客户名称</th>
                <th>联系人</th>
                <th>送货地址</th>
                <th className="num">订单数</th>
                <th className="num">未完结</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map(({ customer, orderCount, openCount }) => (
                <tr key={customer.id}>
                  <td className="strong">{customer.name}</td>
                  <td>{customer.contact || "—"}</td>
                  <td>{customer.address || "—"}</td>
                  <td className="num">{orderCount}</td>
                  <td className={openCount > 0 ? "num mz-bad" : "num"}>{openCount}</td>
                  <td>
                    <span className="links">
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() =>
                          setDraft({
                            id: customer.id,
                            name: customer.name,
                            contact: customer.contact,
                            address: customer.address,
                          })
                        }
                      >
                        编辑
                      </button>
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() => openTab(`/orders/new?customer=${encodeURIComponent(customer.name)}`)}
                      >
                        开单
                      </button>
                      <button className="btn btn-sm" type="button" onClick={() => setRemoving(customer)}>
                        删除
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="empty">{filtering(values) ? "没有符合条件的客户" : "还没有客户，可新建或在销售单里填写后自动建档"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>

      {draft ? (
        <Modal title={draft.id ? "编辑客户" : "新建客户"} onClose={() => setDraft(null)}>
          <label className="field">
            <span>客户名称</span>
            <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="与销售单客户名称一致" />
          </label>
          <label className="field">
            <span>联系人</span>
            <input value={draft.contact} onChange={(event) => setDraft({ ...draft, contact: event.target.value })} placeholder="联系人 / 电话" />
          </label>
          <label className="field">
            <span>送货地址</span>
            <textarea rows={3} value={draft.address} onChange={(event) => setDraft({ ...draft, address: event.target.value })} placeholder="收货地址" />
          </label>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setDraft(null)}>
              取消
            </button>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void saveDraft()}>
              保存
            </button>
          </div>
        </Modal>
      ) : null}

      {removing ? (
        <Modal title="删除客户" onClose={() => setRemoving(null)}>
          <p>
            确定删除客户「{removing.name}」吗？已完结订单仍保留客户名记录；有未完结订单时不能删。
          </p>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setRemoving(null)}>
              取消
            </button>
            <button
              className="btn btn-danger"
              type="button"
              disabled={busy}
              onClick={async () => {
                const done = await act("customer.delete", { id: removing.id }, "客户已删除");
                if (done.ok) setRemoving(null);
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
