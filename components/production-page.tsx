"use client";

import Link from "next/link";
import { useState } from "react";
import { INBOUND_STATUS_LABEL, WO_STATUS_LABEL, can, fmtTime, partAvailOf, seesPartQty } from "@/lib/format";
import { dateHit, filtering, queryOf, textHit, unique } from "@/lib/list-filter";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { collectPartNeeds } from "./part-balance";
import { useStore } from "./shell";
import { PageHeader, Tag } from "./ui";

export function ProductionList() {
  const { state } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  if (!state) return null;
  const showParts = seesPartQty(state.me.activeRole);
  const rows = state.workOrders.filter((wo) => {
    const order = state.orders.find((item) => item.id === wo.orderId);
    if (!textHit(wo.woNo, queryOf(values, "woNo"))) return false;
    if (!textHit(wo.orderNo, queryOf(values, "orderNo"))) return false;
    if (!textHit(order?.customerName, queryOf(values, "customer"))) return false;
    if (!textHit(order?.creatorName, queryOf(values, "sales"))) return false;
    if (values.status && wo.status !== values.status) return false;
    if (!dateHit(wo.createdAt, values.from || "", values.to || "")) return false;
    const product = queryOf(values, "product");
    if (product && !wo.lines.some((line) => `${line.sku} ${line.productName}`.toLowerCase().includes(product))) return false;
    const color = queryOf(values, "color");
    if (color && !wo.lines.some((line) => line.color.toLowerCase().includes(color))) return false;
    return true;
  });
  const view = pageOf(rows, page);
  return (
    <div>
      <PageHeader title="生产单" desc="打开后直接填写配件数量入库。" />
      <FilterPanel
        idPrefix="production"
        fields={[
          { type: "text", key: "woNo", label: "生产单", placeholder: "请输入生产单号" },
          { type: "text", key: "orderNo", label: "销售单", placeholder: "请输入销售单号" },
          { type: "text", key: "customer", label: "客户", placeholder: "请输入客户名", options: unique(state.orders.map((order) => order.customerName)) },
          { type: "text", key: "product", label: "产品", placeholder: "请选择或输入", options: unique(state.products.map((product) => `${product.sku} ${product.name}`)) },
          { type: "text", key: "color", label: "颜色", placeholder: "请选择或输入", options: unique(state.products.flatMap((product) => product.variants.map((variant) => variant.color))) },
          { type: "select", key: "status", label: "状态", options: Object.entries(WO_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
          { type: "dates", from: "from", to: "to", label: "开单日期" },
          { type: "text", key: "sales", label: "业务员", placeholder: "请选择或输入", options: unique(state.orders.map((order) => order.creatorName)) },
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
                <th>生产单</th>
                <th>销售单</th>
                <th>产品</th>
                {showParts ? <th>配件</th> : null}
                <th>状态</th>
                <th>类型</th>
                <th className="num">应产</th>
                <th>时间</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((wo) => (
                <tr key={wo.id}>
                  <td className="strong">{wo.woNo}</td>
                  <td>
                    <Link href={`/orders/${wo.orderId}`}>{wo.orderNo}</Link>
                  </td>
                  <td>
                    {wo.lines.map((line) => (
                      <div key={line.id} title={`${line.sku} ${line.productName}`}>
                        {line.sku} {line.color}
                        <span className="muted"> · {line.qtyToProduce}箱/{line.qtyToProduce * line.packQty}件</span>
                      </div>
                    ))}
                  </td>
                  {showParts ? (
                    <td>
                      {(() => {
                        const order = state.orders.find((item) => item.id === wo.orderId);
                        const parts = order ? collectPartNeeds(state, order) : [];
                        if (!parts.length) return "—";
                        return (
                          <div className="inline-stock">
                            {parts.map((row) => (
                              <span key={row.partId} className={row.make > 0 ? "low" : undefined}>
                                {row.name} {row.make > 0 ? `待产 ${row.make}` : `库存 ${row.avail}`}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </td>
                  ) : null}
                  <td>
                    <Tag value={wo.status} label={WO_STATUS_LABEL[wo.status]} />
                  </td>
                  <td>{wo.stocking ? "备货" : "补产"}</td>
                  <td className="num">{wo.lines.reduce((sum, line) => sum + line.qtyToProduce, 0)}箱</td>
                  <td>{fmtTime(wo.createdAt)}</td>
                  <td>
                    <Link href={`/production/${wo.id}`}>打开</Link>
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={showParts ? 9 : 8}>
                    <div className="empty">{filtering(values) ? "没有符合条件的生产单" : "还没有生产单。包装确认有生产数量后会生成。"}</div>
                  </td>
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

export function ProductionDetail({ id }: { id: string }) {
  const { state, act, busy, notify } = useStore();
  const [makeQty, setMakeQty] = useState<Record<string, string>>({});
  const [recordFilter, setRecordFilter] = useState<Record<string, string>>({});
  const [recordPage, setRecordPage] = useState(1);
  const wo = state?.workOrders.find((item) => item.id === id);

  if (!state) return null;
  if (!wo) return <PageHeader title="没有这张生产单" />;
  const showParts = seesPartQty(state.me.activeRole);
  const canProduce = showParts && can(state.me.activeRole, ["machine"]) && wo.status !== "completed";
  const machineCanMutate =
    can(state.me.activeRole, ["machine"]) && wo.status !== "completed" && wo.status !== "cancelled";
  const inbound = state.inbounds.find((item) => item.woId === wo.id && item.status === "pending");
  const allRecords = state.inbounds.filter((item) => item.woId === wo.id || item.orderId === wo.orderId);
  const records = allRecords.filter((item) => textHit(item.ticketNo, queryOf(recordFilter, "ticketNo")) && dateHit(item.createdAt, recordFilter.from || "", recordFilter.to || ""));
  const recordView = pageOf(records, recordPage);
  const order = state.orders.find((item) => item.id === wo.orderId);
  const schedule = wo.scheduleId ? state.schedules.find((item) => item.id === wo.scheduleId) : undefined;
  const partRows = order ? collectPartNeeds(state, order) : [];

  return (
    <div>
      <PageHeader
        title={wo.woNo}
        desc={`${wo.orderNo}${wo.stocking ? " · 短差为 0，这是备货生产" : ""}`}
        extra={
          <>
            <Tag value={wo.status} label={WO_STATUS_LABEL[wo.status]} />
            {wo.orderId ? (
              <Link className="btn" href={`/orders/${wo.orderId}`}>
                销售单
              </Link>
            ) : null}
            {schedule ? (
              <Link className="btn" href={`/schedule/${schedule.id}`}>
                排单
              </Link>
            ) : null}
            {machineCanMutate && schedule ? (
              <Link className="btn" href={`/schedule/${schedule.id}?edit=1`}>
                编辑
              </Link>
            ) : null}
            {machineCanMutate ? (
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`确定删除生产单 ${wo.woNo}？已入库配件将冲回库存。`)) return;
                  act("wo.delete", { id: wo.id }, "已删除生产单");
                }}
              >
                删除
              </button>
            ) : null}
          </>
        }
      />
      <div className="hint">
        {wo.status === "completed"
          ? "这张单已入库完成，不能再填写数量。"
          : "填写生产数量后点入库完成。多于待产的，以及库存已经够的配件，多出来的都进入配件库存。"}
      </div>
      <div className="card">
        <div className="card-bd meta">
          <div>
            <span>开工</span>
            <b>{wo.startedBy ? `${wo.startedBy} ${fmtTime(wo.startedAt)}` : "未开工"}</b>
          </div>
          <div>
            <span>完成</span>
            <b>{wo.completedBy ? `${wo.completedBy} ${fmtTime(wo.completedAt)}` : "—"}</b>
          </div>
          <div className="wide">
            <span>备注</span>
            <b>{wo.completeNote || "—"}</b>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-hd">生产明细</div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>产品</th>
                <th>颜色</th>
                <th className="num">每箱件数</th>
                <th className="num">排单(箱)</th>
                <th className="num">排单(件)</th>
                <th className="num">其中本单</th>
                <th className="num">其中超额</th>
              </tr>
            </thead>
            <tbody>
              {wo.lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    {line.sku} {line.productName}
                  </td>
                  <td>{line.color}</td>
                  <td className="num">{line.packQty}</td>
                  <td className="num">{line.qtyToProduce}</td>
                  <td className="num">{line.qtyToProduce * line.packQty}</td>
                  <td className="num">{line.qtyForOrder}</td>
                  <td className="num">{line.qtyExcess}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {showParts ? <div className="card">
        <div className="card-hd">配件生产</div>
        <div className="card-bd">
          <p className="muted" style={{ marginTop: 0 }}>
            {wo.status === "completed" ? "已入库完成，数量不能再改。" : "待产是还缺的数量。填多少就入库多少，多出来的进入配件库存。"}
          </p>
          {partRows.length === 0 ? (
            <p className="muted">这张单的成品还没有关联配件。</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>配件</th>
                    <th className="num">排单需要</th>
                    <th className="num">待产</th>
                    <th className="num">可用库存</th>
                    <th className="num">生产数量</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {partRows.map((row) => (
                    <tr key={row.partId} className={row.make > 0 ? "need-make" : undefined}>
                      <td>
                        <span className={row.make > 0 ? "low" : undefined}>
                          {row.sku} {row.name}
                        </span>
                        <div className="muted">{row.spec || "—"}</div>
                      </td>
                      <td className="num">
                        {row.planned}
                        {row.unit}
                      </td>
                      <td className={row.make > 0 ? "num low" : "num"}>{row.make ? `${row.make}${row.unit}` : "—"}</td>
                      <td className="num">
                        {row.avail}
                        {row.unit}
                      </td>
                      <td className="num">
                        {canProduce ? (
                          <input
                            className="qty-input"
                            inputMode="numeric"
                            placeholder="数量"
                            value={makeQty[row.partId] ?? ""}
                            aria-label={`${row.name}生产数量`}
                            onChange={(event) => setMakeQty({ ...makeQty, [row.partId]: event.target.value.replace(/\D/g, "") })}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {canProduce ? (
                          <button
                            className="btn btn-sm btn-primary"
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              const amount = Number(makeQty[row.partId]);
                              if (!Number.isInteger(amount) || amount <= 0) return notify("生产数量必须是大于 0 的整数");
                              const extra = Math.max(0, amount - row.make);
                              const message = extra > 0 ? `已入库 ${amount}${row.unit}，多出的 ${extra}${row.unit} 进入库存` : `已入库 ${amount}${row.unit}`;
                              const done = await act("part.report", { partId: row.partId, qty: amount, orderId: order?.id, woId: wo.id }, message);
                              if (done.ok) setMakeQty({ ...makeQty, [row.partId]: "" });
                            }}
                          >
                            入库完成
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div> : null}
      {showParts || allRecords.length > 0 ? <div className="card">
        <div className="card-hd">入库记录</div>
        <FilterPanel
          plain
          idPrefix="wo-in"
          fields={[
            { type: "text", key: "ticketNo", label: "入库单", placeholder: "请输入入库单号" },
            { type: "dates", from: "from", to: "to", label: "入库日期" },
          ]}
          values={recordFilter}
          onChange={(key, value) => {
            setRecordFilter((current) => ({ ...current, [key]: value }));
            setRecordPage(1);
          }}
          onClear={() => {
            setRecordFilter({});
            setRecordPage(1);
          }}
        />
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>入库单</th>
                <th>配件</th>
                <th className="num">数量</th>
                <th className="num">可用库存</th>
                <th>状态</th>
                <th>操作人</th>
                <th>时间</th>
              </tr>
            </thead>
            <tbody>
              {recordView.slice.map((ticket) => {
                const qty = ticket.lines.reduce((sum, line) => sum + (line.actualForOrder ?? line.forOrderQty) + (line.actualExcess ?? line.excessQty), 0);
                const unit = ticket.lines[0]?.unit || "";
                const stockText = ticket.lines
                  .map((line) => {
                    const part = state.parts.find((item) => item.id === line.itemId);
                    return `${partAvailOf(state, line.itemId)}${part?.unit || line.unit || ""}`;
                  })
                  .join("，");
                return (
                  <tr key={ticket.id}>
                    <td className="strong">
                      <Link href={`/warehouse/inbound/${ticket.id}`}>{ticket.ticketNo}</Link>
                    </td>
                    <td>{ticket.lines.map((line) => line.name).join("，")}</td>
                    <td className="num">
                      {qty}
                      {unit}
                    </td>
                    <td className="num">{stockText || "—"}</td>
                    <td>
                      <Tag value={ticket.status} label={INBOUND_STATUS_LABEL[ticket.status]} />
                    </td>
                    <td>{ticket.confirmedBy || ticket.createdBy}</td>
                    <td>{fmtTime(ticket.confirmedAt || ticket.createdAt)}</td>
                  </tr>
                );
              })}
              {recordView.total === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty">{filtering(recordFilter) ? "没有符合条件的入库单" : "还没有入库记录"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={recordView.total} page={recordView.current} pages={recordView.pages} onPage={setRecordPage} />
      </div> : null}
      {inbound && !allRecords.some((ticket) => ticket.id === inbound.id) ? (
        <div className="card">
          <div className="card-bd">
            待入库单 <Link href={`/warehouse/inbound/${inbound.id}`}>{inbound.ticketNo}</Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
