/**
 * 细测：业务开单 → 包装排单/分配 → 一楼配件 → 仓库入出库，及常见异常。
 * 使用临时 SQLite，不改动 data/factory.db
 * 用法：npx tsx scripts/deep-flow-test.ts
 */
import fs from "fs";
import os from "os";
import path from "path";
import { shanghaiDay, shipProgressText, shipBucket, orderAmount, paidAmountOf } from "../lib/format";

const file = path.join(os.tmpdir(), `yz-deep-${process.pid}.db`);
process.env.SQLITE_PATH = file;
process.env.USE_JSON_DB = "";
process.env.DB_PATH = path.join(os.tmpdir(), `yz-deep-${process.pid}-unused.json`);
for (const suffix of ["", "-wal", "-shm"]) {
  fs.rmSync(file + suffix, { force: true });
}

type Results = { ok: string[]; fail: string[] };

async function main() {
  const { closeSqlite } = await import("../lib/db-sqlite");
  const { perform, authenticate, getState } = await import("../lib/store");
  const results: Results = { ok: [], fail: [] };

  function pass(name: string) {
    results.ok.push(name);
  }
  function fail(name: string, detail: string) {
    results.fail.push(`${name}: ${detail}`);
  }
  function assert(cond: unknown, name: string, detail = "assert failed") {
    if (cond) pass(name);
    else fail(name, detail);
  }
  function expectThrow(fn: () => void, includes: string, name: string) {
    try {
      fn();
      fail(name, `expected throw containing "${includes}"`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes(includes)) pass(name);
      else fail(name, `got "${message}"`);
    }
  }
  function orderOf(state: { orders: any[] }, id: string) {
    const order = state.orders.find((item) => item.id === id);
    if (!order) throw new Error(`missing order ${id}`);
    return order;
  }
  function stockOf(state: { stocks: any[] }, itemId: string, warehouseId = "wh_fg") {
    return state.stocks.find((item) => item.itemId === itemId && item.warehouseId === warehouseId);
  }

  const sales = authenticate("sales", "123456")!;
  const pack = authenticate("pack", "123456")!;
  const machine = authenticate("machine", "123456")!;
  const wh = authenticate("warehouse", "123456")!;
  const admin = authenticate("admin", "123456")!;
  assert(!!sales && !!pack && !!machine && !!wh && !!admin, "各部门账号可登录");

  const today = shanghaiDay();

  // ========== 1. 业务：草稿 → 提交 ==========
  let res = perform(sales.id, "sales", "order.save", {
    customerName: "深测客户甲",
    contact: "张先生 13900001111",
    address: "义乌测试路 1 号",
    orderDate: today,
    remark: "草稿单",
    lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 3, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const draftId = res.result!.id;
  assert(orderOf(res.state, draftId).status === "draft", "1.1 保存草稿为 draft");
  expectThrow(
    () => perform(pack.id, "packaging", "schedule.confirm", { orderId: draftId, lines: [{ lineId: orderOf(res.state, draftId).lines[0].id, qtyFromStock: 0, qtyToProduce: 3 }] }),
    "待排单",
    "1.2 草稿不能被包装排单",
  );
  res = perform(sales.id, "sales", "order.save", {
    id: draftId,
    submit: true,
    customerName: "深测客户甲",
    contact: "张先生 13900001111",
    address: "义乌测试路 1 号",
    orderDate: today,
    remark: "提交排单",
    lines: [
      { id: orderOf(res.state, draftId).lines[0].id, productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 3, unitPrice: 2.8, warehouseId: "wh_fg" },
      { productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" },
    ],
  });
  const orderA = orderOf(res.state, draftId);
  assert(orderA.status === "pending_schedule", "1.3 提交后待排单");
  assert(orderA.lines.length === 2, "1.4 可加第二行产品");
  const linePink = orderA.lines.find((l: any) => l.variantId === "v_ab_pink")!;
  const lineBlue = orderA.lines.find((l: any) => l.variantId === "v_ab_blue")!;

  // ========== 2. 权限边界 ==========
  expectThrow(
    () => perform(sales.id, "sales", "schedule.confirm", { orderId: draftId, lines: [] }),
    "只有产品包装",
    "2.1 销售不能排单",
  );
  expectThrow(
    () => perform(machine.id, "machine", "inbound.confirm", { id: "x" }),
    "仓库",
    "2.2 一楼不能确认成品入库",
  );
  expectThrow(
    () => perform(wh.id, "warehouse", "schedule.allocate", { orderId: draftId }),
    "包装",
    "2.3 仓库不能分配配件",
  );
  expectThrow(
    () => perform(pack.id, "packaging", "outbound.confirm", { id: "x" }),
    "仓库",
    "2.4 包装不能确认出库",
  );

  // ========== 3. 包装：驳回 → 销售再提交 ==========
  res = perform(pack.id, "packaging", "schedule.reject", { orderId: draftId, reason: "颜色不对，请改单" });
  assert(orderOf(res.state, draftId).status === "schedule_rejected", "3.1 包装可驳回");
  res = perform(sales.id, "sales", "order.save", {
    id: draftId,
    submit: true,
    customerName: "深测客户甲",
    contact: "张先生 13900001111",
    address: "义乌测试路 1 号",
    orderDate: today,
    remark: "改后重提",
    lines: [
      { id: linePink.id, productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 3, unitPrice: 2.8, warehouseId: "wh_fg" },
      { id: lineBlue.id, productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" },
    ],
  });
  assert(orderOf(res.state, draftId).status === "pending_schedule", "3.2 驳回后可再提交");

  // ========== 4. 包装：配件不足时不能确认包装 ==========
  expectThrow(
    () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId: draftId,
        lines: [
          { lineId: linePink.id, qtyFromStock: 0, qtyToProduce: 3 },
          { lineId: lineBlue.id, qtyFromStock: 0, qtyToProduce: 2 },
        ],
      }),
    "分配",
    "4.1 未分配配件不能安排包装",
  );

  // 粉色有公共库存 8，先入库够配件；蓝色库存 0 需包装
  // 每箱 120 件，粉 3 箱=360，蓝 2 箱=240，合计奶嘴/瓶盖 600
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 800 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 800 });
  res = perform(pack.id, "packaging", "schedule.allocate", { orderId: draftId });
  assert((orderOf(res.state, draftId).partIssues || []).some((p: any) => p.qty > 0), "4.2 可分配配件");

  // ========== 5. 包装：粉占用库存 + 蓝安排包装 ==========
  const pinkStockBefore = stockOf(res.state, "v_ab_pink")!.onHand;
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: draftId,
    lines: [
      { lineId: linePink.id, qtyFromStock: 3, qtyToProduce: 0 },
      { lineId: lineBlue.id, qtyFromStock: 0, qtyToProduce: 2 },
    ],
  });
  let order = orderOf(res.state, draftId);
  assert(order.status === "in_production", "5.1 有包装入库时状态为包装中");
  assert(order.lines.find((l: any) => l.id === linePink.id).reservedRemaining === 3, "5.2 粉色占用 3 箱");
  assert(stockOf(res.state, "v_ab_pink")!.reserved === 3, "5.3 公共库存占用同步");
  assert(stockOf(res.state, "v_ab_pink")!.onHand === pinkStockBefore, "5.4 占用不减 onHand");
  const packIn = res.state.inbounds.find((i: any) => i.orderId === draftId && i.status === "pending" && i.source === "pack");
  assert(!!packIn, "5.5 生成包装待入库单");
  assert(packIn.lines.some((l: any) => l.forOrderQty === 2), "5.6 蓝色本单份额 2");

  // ========== 6. 销售不能直接出库；可先发已占用的粉色 ==========
  expectThrow(
    () => perform(wh.id, "warehouse", "outbound.ship", { orderId: draftId, lines: [{ lineId: linePink.id, qty: 3 }] }),
    "发货申请",
    "6.1 无申请不能出库",
  );
  res = perform(sales.id, "sales", "outbound.request", {
    orderId: draftId,
    lines: [{ lineId: linePink.id, qty: 3 }],
  });
  let ck = res.state.outbounds.find((o: any) => o.orderId === draftId && o.status === "requested");
  assert(!!ck, "6.2 可申请已占用部分发货");
  assert(shipBucket(orderOf(res.state, draftId)) === "none", "6.3 申请未确认前不算已送");

  // ========== 7. 仓库驳回发货 → 销售再申请 ==========
  res = perform(wh.id, "warehouse", "outbound.reject", { id: ck!.id, reason: "地址不详" });
  assert(res.state.outbounds.find((o: any) => o.id === ck!.id)?.status === "rejected", "7.1 仓库可驳回");
  res = perform(sales.id, "sales", "outbound.request", {
    orderId: draftId,
    lines: [{ lineId: linePink.id, qty: 3 }],
  });
  ck = res.state.outbounds.find((o: any) => o.orderId === draftId && o.status === "requested");
  assert(!!ck, "7.2 驳回后可再申请");

  // ========== 8. 仓库确认粉色出库（部分发货） ==========
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: ck!.id });
  order = orderOf(res.state, draftId);
  assert(order.status === "partial_delivered", "8.1 部分发货状态");
  assert(order.lines.find((l: any) => l.id === linePink.id).deliveredQty === 3, "8.2 粉色已送 3");
  assert(order.lines.find((l: any) => l.id === lineBlue.id).deliveredQty === 0, "8.3 蓝色未送");
  assert(shipProgressText(order) === "已送 3/5 箱", `8.4 进度文案 ${shipProgressText(order)}`);
  assert(stockOf(res.state, "v_ab_pink")!.reserved === 0, "8.5 出库后释放占用");

  // ========== 9. 仓库确认蓝色包装入库 ==========
  const blueIn = res.state.inbounds.find((i: any) => i.orderId === draftId && i.status === "pending" && i.source === "pack");
  assert(!!blueIn, "9.1 蓝色仍待入库");
  expectThrow(
    () => perform(sales.id, "sales", "inbound.confirm", { id: blueIn!.id }),
    "仓库",
    "9.2 销售不能确认入库",
  );
  res = perform(wh.id, "warehouse", "inbound.confirm", { id: blueIn!.id });
  order = orderOf(res.state, draftId);
  assert(order.lines.find((l: any) => l.id === lineBlue.id).orderPool === 2, "9.3 蓝色进本单池");
  assert(!order.awaitingInbound, "9.4 待入库标记清除");

  // ========== 10. 超发拦截 + 发完蓝色 ==========
  expectThrow(
    () =>
      perform(sales.id, "sales", "outbound.request", {
        orderId: draftId,
        lines: [{ lineId: lineBlue.id, qty: 5 }],
      }),
    "还可送",
    "10.1 不能超可出数量申请",
  );
  res = perform(sales.id, "sales", "outbound.request", {
    orderId: draftId,
    lines: [{ lineId: lineBlue.id, qty: 2 }],
  });
  ck = res.state.outbounds.find((o: any) => o.orderId === draftId && o.status === "requested");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: ck!.id });
  order = orderOf(res.state, draftId);
  assert(order.status === "fully_delivered", "10.2 全部发货");
  assert(shipProgressText(order) === "已送 5/5 箱", "10.3 进度 5/5");
  assert(shipBucket(order) === "full", "10.4 shipBucket=full");

  // ========== 11. 关闭订单 + 收款 ==========
  res = perform(sales.id, "sales", "receipt.create", {
    orderId: draftId,
    amount: orderAmount(order),
    account: "现金",
    payDate: today,
    remark: "结清",
  });
  assert(paidAmountOf(orderOf(res.state, draftId)) > 0, "11.1 收款成功");
  res = perform(sales.id, "sales", "order.close", { id: draftId });
  assert(orderOf(res.state, draftId).status === "closed", "11.2 全部发货后可关闭");

  // ========== 12. 删除未发货订单释放占用 ==========
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "深测客户乙",
    contact: "李",
    address: "测试",
    orderDate: today,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const orderB = orderOf(res.state, res.result!.id);
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 300 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 300 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: orderB.id });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: orderB.id,
    lines: [{ lineId: orderB.lines[0].id, qtyFromStock: 2, qtyToProduce: 0 }],
  });
  assert(stockOf(res.state, "v_ab_pink")!.reserved >= 2, "12.1 删除前有占用");
  const reservedBeforeCancel = stockOf(res.state, "v_ab_pink")!.reserved;
  res = perform(sales.id, "sales", "order.cancel", { id: orderB.id, reason: "客户取消" });
  assert(!res.state.orders.find((o: any) => o.id === orderB.id), "12.2 订单已删除");
  const afterCancel = getState(wh.id, "warehouse")!;
  const pinkAfter = stockOf(afterCancel, "v_ab_pink")!;
  assert(pinkAfter.reserved < reservedBeforeCancel, "12.3 取消后占用减少");

  // ========== 13. 纯库存外购品快速发货（ST-300 标为外购后可无 BOM 排单） ==========
  const st = getState(admin.id, "admin")!.products.find((p: any) => p.id === "p_st300")!;
  perform(admin.id, "admin", "product.save", {
    id: st.id,
    name: st.name,
    sku: st.sku,
    category: st.category,
    warehouseId: st.warehouseId,
    remark: st.remark || "",
    source: "buy",
    tags: st.tags || [],
    variants: st.variants.map((v: any) => ({
      id: v.id,
      color: v.color,
      weight: v.weight,
      packQty: v.packQty,
      outerSize: v.outerSize,
      stockLower: v.stockLower,
      salePrice: v.salePrice,
      costPrice: v.costPrice,
    })),
  });
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "深测库存单",
    contact: "王",
    address: "测试",
    orderDate: today,
    lines: [{ productId: "p_st300", variantId: "v_st_yellow", boxCount: 5, unitPrice: 3, warehouseId: "wh_fg" }],
  });
  const orderC = orderOf(res.state, res.result!.id);
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: orderC.id,
    lines: [{ lineId: orderC.lines[0].id, qtyFromStock: 5, qtyToProduce: 0 }],
  });
  assert(["ready_to_deliver", "production_done", "in_production"].includes(orderOf(res.state, orderC.id).status), "13.1 纯占用可就绪");
  res = perform(sales.id, "sales", "outbound.request", {
    orderId: orderC.id,
    lines: [{ lineId: orderC.lines[0].id, qty: 5 }],
  });
  ck = res.state.outbounds.find((o: any) => o.orderId === orderC.id && o.status === "requested");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: ck!.id });
  assert(orderOf(res.state, orderC.id).status === "fully_delivered", "13.2 库存单全部发货");

  // ========== 14. 销售撤回发货申请 ==========
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "深测撤回",
    contact: "赵",
    address: "测试",
    orderDate: today,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 1, unitPrice: 2.6, warehouseId: "wh_fg" }],
  });
  const orderD = orderOf(res.state, res.result!.id);
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 200 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 200 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: orderD.id });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: orderD.id,
    lines: [{ lineId: orderD.lines[0].id, qtyFromStock: 1, qtyToProduce: 0 }],
  });
  res = perform(sales.id, "sales", "outbound.request", {
    orderId: orderD.id,
    lines: [{ lineId: orderD.lines[0].id, qty: 1 }],
  });
  ck = res.state.outbounds.find((o: any) => o.orderId === orderD.id && o.status === "requested");
  res = perform(sales.id, "sales", "outbound.cancel", { id: ck!.id });
  assert(res.state.outbounds.find((o: any) => o.id === ck!.id)?.status === "cancelled", "14.1 销售可撤回申请");
  assert(stockOf(res.state, "v_ab_green")!.reserved >= 1, "14.2 撤回不扣库存");

  // ========== 15. 管理员可见全局 ==========
  const adminState = getState(admin.id, "admin")!;
  assert(adminState.orders.length >= 3, "15.1 管理员可见多张销售单");
  assert((adminState.users || []).length >= 4, "15.2 管理员可见账号列表");

  // ========== 16. 再排单已停用 ==========
  expectThrow(() => perform(sales.id, "sales", "schedule.request", { id: orderD.id }), "停用", "16.1 再排单接口停用");

  // ========== 汇总 ==========
  console.log("\n=== 深测结果 ===");
  for (const name of results.ok) console.log(`OK  ${name}`);
  for (const name of results.fail) console.log(`FAIL ${name}`);
  console.log(`\n通过 ${results.ok.length} · 失败 ${results.fail.length}`);
  closeSqlite();
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
  if (results.fail.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
