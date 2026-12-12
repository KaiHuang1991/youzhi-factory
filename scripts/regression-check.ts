/**
 * 补充回归：账号隔离、收款、发货撤回、退货、账号管理、权限边界
 * 使用临时 SQLite，不改动 data/factory.db
 */
import fs from "fs";
import os from "os";
import path from "path";

const file = path.join(os.tmpdir(), `yz-reg-${process.pid}.db`);
process.env.SQLITE_PATH = file;
process.env.USE_JSON_DB = "";
process.env.DB_PATH = path.join(os.tmpdir(), `yz-reg-${process.pid}-unused.json`);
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

  const sales = authenticate("sales", "123456");
  const pack = authenticate("pack", "123456");
  const machine = authenticate("machine", "123456");
  const wh = authenticate("warehouse", "123456");
  const admin = authenticate("admin", "123456");
  assert(!!sales && !!pack && !!machine && !!wh && !!admin, "种子账号可登录");
  assert(authenticate("sales", "bad") === null, "错误密码拒绝");

  // —— 账号管理 ——
  let res = perform(admin.id, "admin", "user.save", {
    username: "salesb",
    name: "业务乙",
    password: "abcdef",
    roles: ["sales"],
  });
  const salesBId = res.result!.id;
  const salesB = authenticate("salesb", "abcdef");
  assert(!!salesB && salesB.name === "业务乙", "新建业务账号可登录");
  expectThrow(
    () => perform(sales.id, "sales", "user.save", { username: "x", name: "x", password: "abcdef", roles: ["sales"] }),
    "管理员",
    "非管理员不能建账号",
  );
  res = perform(admin.id, "admin", "user.disable", { id: salesBId, disabled: true });
  assert(authenticate("salesb", "abcdef") === null, "停用后不能登录");
  perform(admin.id, "admin", "user.disable", { id: salesBId, disabled: false });
  assert(!!authenticate("salesb", "abcdef"), "重新启用可登录");

  // —— 业务订单隔离 ——
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "甲客户",
    address: "甲地址",
    orderDate: new Date().toISOString().slice(0, 10),
    lines: [{ productId: "p_st300", variantId: "v_st_yellow", boxCount: 2, unitPrice: 3, warehouseId: "wh_fg" }],
  });
  const orderA = res.result!.id;
  res = perform(salesB!.id, "sales", "order.save", {
    submit: true,
    customerName: "乙客户",
    address: "乙地址",
    orderDate: new Date().toISOString().slice(0, 10),
    lines: [{ productId: "p_st300", variantId: "v_st_yellow", boxCount: 2, unitPrice: 3, warehouseId: "wh_fg" }],
  });
  const orderB = res.result!.id;
  const stateA = getState(sales.id, "sales")!;
  const stateB = getState(salesB!.id, "sales")!;
  assert(stateA.orders.every((o) => o.creatorId === sales.id) && stateA.orders.some((o) => o.id === orderA), "甲只看自己的单");
  assert(!stateA.orders.some((o) => o.id === orderB), "甲看不到乙的单");
  assert(stateB.orders.every((o) => o.creatorId === salesB!.id) && stateB.orders.some((o) => o.id === orderB), "乙只看自己的单");
  assert(!stateB.orders.some((o) => o.id === orderA), "乙看不到甲的单");
  expectThrow(
    () =>
      perform(salesB!.id, "sales", "outbound.request", {
        orderId: orderA,
        lines: [{ lineId: stateA.orders.find((o) => o.id === orderA)!.lines[0].id, qty: 1 }],
      }),
    "自己的销售单",
    "乙不能操作甲的发货",
  );

  // —— 占用库存→发货撤回→再申请→出库 ——
  const lineA = getState(sales.id, "sales")!.orders.find((o) => o.id === orderA)!.lines[0].id;
  perform(wh.id, "warehouse", "reservation.fromStock", { orderId: orderA, lineId: lineA, qty: 2 });
  res = perform(sales.id, "sales", "outbound.request", { orderId: orderA, lines: [{ lineId: lineA, qty: 2 }] });
  let req = res.state.outbounds.find((t) => t.orderId === orderA && t.status === "requested");
  assert(!!req, "发货申请已创建");
  res = perform(sales.id, "sales", "outbound.cancel", { id: req!.id });
  assert(res.state.outbounds.find((t) => t.id === req!.id)?.status === "cancelled", "销售可撤回发货申请");
  res = perform(sales.id, "sales", "outbound.request", { orderId: orderA, lines: [{ lineId: lineA, qty: 2 }] });
  req = res.state.outbounds.find((t) => t.orderId === orderA && t.status === "requested");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: req!.id });
  let order = res.state.orders.find((o) => o.id === orderA)!;
  assert(order.lines[0].deliveredQty === 2, "确认出库后已送=2");

  // —— 收款 ——
  res = perform(sales.id, "sales", "receipt.create", {
    orderId: orderA,
    payDate: new Date().toISOString().slice(0, 10),
    amount: 3,
    account: "微信",
    remark: "测试收款",
  });
  assert(!!res.result?.receiptNo?.startsWith("SK"), "收款单号 SK");
  order = getState(sales.id, "sales")!.orders.find((o) => o.id === orderA)!;
  assert(Math.abs((order.paidAmount || 0) - 3) < 0.01, "已收款金额同步");
  expectThrow(
    () =>
      perform(salesB!.id, "sales", "receipt.create", {
        orderId: orderA,
        payDate: new Date().toISOString().slice(0, 10),
        amount: 1,
        account: "现金",
      }),
    "自己的销售单",
    "乙不能给甲单收款",
  );

  // —— 退货 hold / free ——
  const before = getState(wh.id, "warehouse")!;
  const yellowBefore = before.stocks.find((s) => s.itemId === "v_st_yellow")!;
  res = perform(wh.id, "warehouse", "outbound.return", {
    orderId: orderA,
    lines: [{ lineId: lineA, qty: 1, disposition: "hold" }],
    note: "退1占用",
  });
  order = res.state.orders.find((o) => o.id === orderA)!;
  assert(order.lines[0].deliveredQty === 1 && order.lines[0].reservedRemaining === 1, "退货继续占用");
  assert(!!res.result?.returnNo?.startsWith("TH"), "退货单号 TH");
  const yellowHold = res.state.stocks.find((s) => s.itemId === "v_st_yellow")!;
  assert(yellowHold.onHand === yellowBefore.onHand + 1 && yellowHold.reserved === yellowBefore.reserved + 1, "占用回仓库存");

  res = perform(wh.id, "warehouse", "outbound.return", {
    orderId: orderA,
    lines: [{ lineId: lineA, qty: 1, disposition: "free" }],
  });
  order = res.state.orders.find((o) => o.id === orderA)!;
  assert(order.lines[0].deliveredQty === 0 && (order.lines[0].returnedQty || 0) === 2, "退货归自由后已送清零");
  const yellowFree = res.state.stocks.find((s) => s.itemId === "v_st_yellow")!;
  assert(yellowFree.onHand === yellowBefore.onHand + 2 && yellowFree.reserved === yellowBefore.reserved + 1, "自由库存只加 onHand");
  expectThrow(
    () =>
      perform(wh.id, "warehouse", "outbound.return", {
        orderId: orderA,
        lines: [{ lineId: lineA, qty: 1, disposition: "free" }],
      }),
    "不能超过已送",
    "退货不能超已送",
  );
  expectThrow(
    () =>
      perform(sales.id, "sales", "outbound.return", {
        orderId: orderA,
        lines: [{ lineId: lineA, qty: 1, disposition: "hold" }],
      }),
    "仓库",
    "销售不能登记退货",
  );

  // —— 退货编辑 / 删除 ——
  const freeRetId = res.result?.id as string;
  res = perform(wh.id, "warehouse", "return.update", {
    id: freeRetId,
    lines: [{ lineId: lineA, qty: 1, disposition: "hold" }],
    note: "改成占用1箱",
  });
  order = res.state.orders.find((o) => o.id === orderA)!;
  assert(order.lines[0].deliveredQty === 0 && order.lines[0].reservedRemaining === 2, "自由改占用后本单占用加总");
  assert((order.lines[0].returnedQty || 0) === 2, "编辑后累计退货箱数不变");
  const yellowEdited = res.state.stocks.find((s) => s.itemId === "v_st_yellow")!;
  assert(
    yellowEdited.onHand === yellowBefore.onHand + 2 && yellowEdited.reserved === yellowBefore.reserved + 2,
    "编辑后两笔均为占用回仓",
  );
  const editedRow = res.state.returns.find((r) => r.id === freeRetId)!;
  assert(editedRow.lines.length === 1 && editedRow.lines[0].disposition === "hold", "编辑后退货明细");

  res = perform(wh.id, "warehouse", "return.delete", { id: freeRetId });
  order = res.state.orders.find((o) => o.id === orderA)!;
  assert(order.lines[0].deliveredQty === 1 && (order.lines[0].returnedQty || 0) === 1, "删除一笔后恢复对应已送");
  assert(!res.state.returns.some((r) => r.id === freeRetId), "退货单已删");
  const yellowDeleted = res.state.stocks.find((s) => s.itemId === "v_st_yellow")!;
  assert(
    yellowDeleted.onHand === yellowBefore.onHand + 1 && yellowDeleted.reserved === yellowBefore.reserved + 1,
    "删除后仅剩先前占用退货库存",
  );
  expectThrow(
    () => perform(sales.id, "sales", "return.delete", { id: "x" }),
    "仓库",
    "销售不能删除退货",
  );

  // —— 排单接单前改删；生产单未完成前改删 ——
  res = perform(pack.id, "packaging", "schedule.save", {
    note: "回归排单",
    release: true,
    lines: [
      { partId: "part_nipple", qty: 10 },
      { partId: "part_cap", qty: 8 },
    ],
  });
  const scheduleId = res.result!.id as string;
  assert(res.state.schedules.find((s) => s.id === scheduleId)?.status === "released", "排单已交给一楼");
  res = perform(pack.id, "packaging", "schedule.save", {
    id: scheduleId,
    note: "改数量",
    lines: [
      { partId: "part_nipple", qty: 12 },
      { partId: "part_cap", qty: 8 },
    ],
  });
  assert(res.state.schedules.find((s) => s.id === scheduleId)?.lines.find((l) => l.partId === "part_nipple")?.qty === 12, "接单前包装可改排单");
  expectThrow(
    () => perform(sales.id, "sales", "schedule.delete", { id: scheduleId }),
    "包装",
    "销售不能删排单",
  );
  res = perform(machine.id, "machine", "partwo.confirm", { scheduleId });
  const schedWoId = res.result!.woId as string;
  assert(res.state.workOrders.find((w) => w.id === schedWoId)?.status === "done_pending_inbound", "一楼接单后待入库");
  expectThrow(
    () =>
      perform(pack.id, "packaging", "schedule.save", {
        id: scheduleId,
        lines: [
          { partId: "part_nipple", qty: 20 },
          { partId: "part_cap", qty: 8 },
        ],
      }),
    "接单",
    "接单后包装不能改排单",
  );
  expectThrow(
    () => perform(pack.id, "packaging", "schedule.delete", { id: scheduleId }),
    "接单",
    "接单后包装不能删排单",
  );
  res = perform(machine.id, "machine", "wo.update", {
    id: schedWoId,
    lines: [
      { partId: "part_nipple", qty: 15 },
      { partId: "part_cap", qty: 8 },
    ],
  });
  assert(res.state.schedules.find((s) => s.id === scheduleId)?.lines.find((l) => l.partId === "part_nipple")?.qty === 15, "未完成前一楼可改数量");
  res = perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 5, scheduleId, woId: schedWoId });
  const nippleAfter = res.state.stocks.find((s) => s.itemId === "part_nipple")!;
  res = perform(machine.id, "machine", "wo.delete", { id: schedWoId });
  assert(res.state.workOrders.find((w) => w.id === schedWoId)?.status === "cancelled", "未完成生产单可删");
  assert(res.state.schedules.some((s) => s.id === scheduleId), "删生产单后排单仍在");
  const nippleBack = res.state.stocks.find((s) => s.itemId === "part_nipple")!;
  assert(nippleBack.onHand === nippleAfter.onHand - 5, "删生产单冲回已入库");
  res = perform(pack.id, "packaging", "schedule.delete", { id: scheduleId });
  assert(!res.state.schedules.some((s) => s.id === scheduleId), "生产单取消后包装可删排单");

  // 新排单：接单前可删
  res = perform(pack.id, "packaging", "schedule.save", {
    note: "待删排单",
    release: true,
    lines: [{ partId: "part_cap", qty: 3 }],
  });
  const delScheduleId = res.result!.id as string;
  res = perform(pack.id, "packaging", "schedule.delete", { id: delScheduleId });
  assert(!res.state.schedules.some((s) => s.id === delScheduleId), "接单前可删排单");

  // —— 驳回发货申请 ——
  const lineB = getState(salesB!.id, "sales")!.orders.find((o) => o.id === orderB)!.lines[0].id;
  perform(wh.id, "warehouse", "reservation.fromStock", { orderId: orderB, lineId: lineB, qty: 2 });
  res = perform(salesB!.id, "sales", "outbound.request", { orderId: orderB, lines: [{ lineId: lineB, qty: 1 }] });
  const reqB = res.state.outbounds.find((t) => t.orderId === orderB && t.status === "requested");
  res = perform(wh.id, "warehouse", "outbound.reject", { id: reqB!.id, reason: "地址不详" });
  assert(res.state.outbounds.find((t) => t.id === reqB!.id)?.status === "rejected", "仓库可驳回发货申请");

  // —— 管理员看全部订单 ——
  const adminState = getState(admin.id, "admin")!;
  assert(
    adminState.orders.some((o) => o.id === orderA) && adminState.orders.some((o) => o.id === orderB),
    "管理员可看全部销售单",
  );
  assert((adminState.users || []).length >= 7, "管理员可见账号列表");

  console.log("\n=== 回归结果 ===");
  for (const name of results.ok) console.log("OK ", name);
  for (const name of results.fail) console.log("FAIL", name);
  console.log(`\n通过 ${results.ok.length} · 失败 ${results.fail.length}`);
  closeSqlite();
  if (results.fail.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  import("../lib/db-sqlite")
    .then((m) => m.closeSqlite())
    .finally(() => process.exit(1));
});
