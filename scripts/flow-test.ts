import fs from "fs";
import os from "os";
import path from "path";
import { shanghaiStamp } from "../lib/format";
import { rollupWaitingParts } from "../lib/part-demand";

const file = path.join(os.tmpdir(), `yz-flow-${process.pid}.db`);
process.env.SQLITE_PATH = file;
process.env.USE_JSON_DB = "";
process.env.DB_PATH = path.join(os.tmpdir(), `yz-flow-${process.pid}-unused.json`);
for (const suffix of ["", "-wal", "-shm"]) {
  fs.rmSync(file + suffix, { force: true });
}

async function main() {
  const { closeSqlite } = await import("../lib/db-sqlite");
  const { perform, authenticate, getState, BizError } = await import("../lib/store");

  function assert(cond: unknown, msg: string): asserts cond {
    if (!cond) throw new Error(msg);
  }

  function stock(state: { stocks: { itemId: string; warehouseId: string; onHand: number; reserved: number }[] }, itemId: string, warehouseId = "wh_fg") {
    const row = state.stocks.find((item) => item.itemId === itemId && item.warehouseId === warehouseId);
    if (!row) throw new Error(`missing stock ${itemId}`);
    return row;
  }

  function orderOf(state: { orders: { id: string; status: string; lines: any[]; orderNo: string; awaitingInbound: boolean; shortageNote: string; reschedule?: boolean; partIssues?: { qty: number }[]; partMakes?: { qty: number }[] }[] }, id: string) {
    const order = state.orders.find((item) => item.id === id);
    if (!order) throw new Error(`missing order ${id}`);
    return order;
  }

  async function fails(fn: () => void, includes: string) {
    try {
      fn();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      assert(message.includes(includes), `expected "${includes}" in "${message}"`);
      return;
    }
    throw new Error(`expected failure containing ${includes}`);
  }

  const sales = authenticate("sales", "123456");
  const pack = authenticate("pack", "123456");
  const machine = authenticate("machine", "123456");
  const wh = authenticate("warehouse", "123456");
  const admin = authenticate("admin", "123456");
  assert(sales && pack && machine && wh && admin, "seed users");
  assert(authenticate("sales", "wrong") === null, "bad password");

  const demo = getState(sales.id, "sales");
  assert(demo, "state");
  const demoOrder = orderOf(demo, "o_demo");
  const packedView = getState(pack.id, "packaging");
  assert(packedView, "pack state");
  const rolled = rollupWaitingParts(packedView);
  const nippleRow = rolled.rows.find((row) => row.partId === "part_nipple");
  const capRow = rolled.rows.find((row) => row.partId === "part_cap");
  assert(nippleRow && nippleRow.need === 600 && nippleRow.short === 100 && nippleRow.orders.length === 1, "waiting parts summed");
  assert(capRow && capRow.need === 600 && capRow.short === 0, "cap already covered");
  assert(rolled.ready.o_demo === false, "demo waits for parts");
  assert(/^YZ\d{8}0001$/.test(demoOrder.orderNo), demoOrder.orderNo);
  assert(demoOrder.orderNo.startsWith(`YZ${shanghaiStamp()}`), "order date");

  await fails(
    () => perform(sales.id, "sales", "schedule.confirm", { orderId: "o_demo", lines: [{ lineId: "l_demo", qtyFromStock: 2, qtyToProduce: 10 }] }),
    "只有产品包装",
  );
  await fails(
    () => perform(pack.id, "packaging", "schedule.confirm", { orderId: "o_demo", lines: [{ lineId: "l_demo", qtyFromStock: 2, qtyToProduce: 2 }] }),
    "不能小于短差",
  );

  await fails(
    () => perform(pack.id, "packaging", "schedule.confirm", { orderId: "o_demo", lines: [{ lineId: "l_demo", qtyFromStock: 2, qtyToProduce: 10 }] }),
    "分配齐",
  );
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 700 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 400 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: "o_demo" });
  let res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: "o_demo",
    lines: [{ lineId: "l_demo", qtyFromStock: 2, qtyToProduce: 10 }],
  });
  assert((orderOf(res.state, "o_demo").partIssues || []).some((item) => item.qty === 600), "parts allocated before packaging");
  assert((orderOf(res.state, "o_demo").partMakes || []).length === 0, "no part make when stock covers");
  let order = orderOf(res.state, "o_demo");
  assert(order.status === "in_production", order.status);
  assert(order.lines[0].qtyFromStock + (order.lines[0].boxCount - order.lines[0].qtyFromStock) === 5, "identity demand");
  assert(order.lines[0].qtyToProduce === 10, "produce 10");
  let mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 2 && mix.reserved === 2, `reserved stock ${mix.onHand}/${mix.reserved}`);
  assert(!res.state.workOrders.some((item) => item.orderId === "o_demo"), "packaging does not send work to floor 1");
  const inbound = res.state.inbounds.find((item) => item.orderId === "o_demo" && item.status === "pending" && item.source === "pack");
  assert(inbound, "pack inbound pending");
  assert(inbound.lines[0].forOrderQty === 3 && inbound.lines[0].excessQty === 7, "inbound split");
  assert(/^RK\d{12}$/.test(inbound.ticketNo), inbound.ticketNo);
  assert(orderOf(res.state, "o_demo").awaitingInbound, "awaiting badge");
  assert(orderOf(res.state, "o_demo").status === "in_production", "order still in production");

  const pendingId = inbound.id;
  const lineId = inbound.lines[0].id;
  await fails(
    () => perform(wh.id, "warehouse", "inbound.confirm", { id: pendingId, lines: [{ lineId, actualForOrder: 2, actualExcess: 7 }] }),
    "原因",
  );
  const unchanged = getState(wh.id, "warehouse");
  assert(unchanged && stock(unchanged, "v_ab_mix").onHand === 2, "failed inbound not saved");
  assert(unchanged.inbounds.find((item) => item.id === pendingId)?.status === "pending", "still pending");

  res = perform(wh.id, "warehouse", "inbound.confirm", { id: pendingId });
  order = orderOf(res.state, "o_demo");
  assert(order.status === "production_done", order.status);
  assert(order.lines[0].orderPool === 3 && order.lines[0].receivedExcess === 7, "pool and excess");
  mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 9 && mix.reserved === 2, `public stock ${mix.onHand}/${mix.reserved}`);
  assert(!order.awaitingInbound, "badge cleared");

  await fails(
    () => perform(sales.id, "sales", "outbound.ship", { orderId: "o_demo", lines: [{ lineId: "l_demo", qty: 5 }] }),
    "先由销售提交发货申请",
  );

  res = perform(sales.id, "sales", "outbound.request", { orderId: "o_demo", lines: [{ lineId: "l_demo", qty: 5 }] });
  mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 9 && mix.reserved === 2, "request does not ship");
  let request = res.state.outbounds.find((item) => item.orderId === "o_demo" && item.status === "requested");
  assert(request && /^CK\d{12}$/.test(request.ticketNo), "ck no");
  res = perform(sales.id, "sales", "outbound.cancel", { id: request.id });
  assert(res.state.outbounds.find((item) => item.id === request!.id)?.status === "cancelled", "sales can withdraw request");
  mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 9 && mix.reserved === 2, "cancel does not touch stock");
  res = perform(sales.id, "sales", "outbound.request", { orderId: "o_demo", lines: [{ lineId: "l_demo", qty: 5 }] });
  request = res.state.outbounds.find((item) => item.orderId === "o_demo" && item.status === "requested");
  assert(request, "can request again after cancel");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: request!.id });
  order = orderOf(res.state, "o_demo");
  assert(order.status === "fully_delivered", order.status);
  assert(order.lines[0].deliveredQty === 5 && order.lines[0].orderPool === 0 && order.lines[0].reservedRemaining === 0, "delivered exactly demand");
  mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 7 && mix.reserved === 0, `surplus remains ${mix.onHand}`);
  await fails(() => perform(wh.id, "warehouse", "outbound.ship", { orderId: "o_demo", lines: [{ lineId: "l_demo", qty: 1 }] }), "先由销售提交发货申请");
  const edited = {
    id: "o_demo",
    customerName: "乐嘉",
    contact: "韩先生 13800001111",
    address: "浙江省金华市义乌市稠江街道某某路 88 号。收货时间：上午 9:00–下午 17:00。联系人：韩先生。",
    orderDate: demoOrder.orderNo.slice(2, 6) + "-" + demoOrder.orderNo.slice(6, 8) + "-" + demoOrder.orderNo.slice(8, 10),
    planDate: "",
  };
  res = perform(sales.id, "sales", "order.save", {
    ...edited,
    remark: "改多一箱",
    lines: [{ id: "l_demo", productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 6, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  order = orderOf(res.state, "o_demo");
  assert(order.status === "partial_delivered" && order.lines[0].boxCount === 6 && order.lines[0].deliveredQty === 5, "more boxes reopens");
  res = perform(sales.id, "sales", "order.save", {
    ...edited,
    remark: "改少箱数",
    lines: [{ id: "l_demo", productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 4, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  order = orderOf(res.state, "o_demo");
  assert(order.status === "fully_delivered" && order.lines[0].boxCount === 4 && order.lines[0].deliveredQty === 5, "over shipped");
  res = perform(sales.id, "sales", "order.save", {
    ...edited,
    remark: "改单价",
    lines: [{ id: "l_demo", productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 5, unitPrice: 3.1, warehouseId: "wh_fg" }],
  });
  order = orderOf(res.state, "o_demo");
  assert(order.status === "fully_delivered" && order.lines[0].deliveredQty === 5 && order.lines[0].qtyFromStock === 2 && order.lines[0].qtyToProduce === 10 && order.lines[0].unitPrice === 3.1, "edit keeps progress");
  await fails(() => perform(sales.id, "sales", "schedule.request", { id: "o_demo" }), "没有还要排的箱数");
  res = perform(sales.id, "sales", "order.save", {
    ...edited,
    remark: "再加一箱给三楼",
    lines: [{ id: "l_demo", productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 6, unitPrice: 3.1, warehouseId: "wh_fg" }],
  });
  order = orderOf(res.state, "o_demo");
  assert(order.status === "partial_delivered" && order.lines[0].deliveredQty === 5, "sixth box waits");
  await fails(
    () =>
      perform(pack.id, "packaging", "schedule.add", {
        orderId: "o_demo",
        lines: [{ lineId: "l_demo", qtyFromStock: 0, qtyToProduce: 1 }],
      }),
    "还没有提交再排单",
  );
  res = perform(sales.id, "sales", "schedule.request", { id: "o_demo" });
  assert(orderOf(res.state, "o_demo").reschedule, "asked packaging");
  res = perform(pack.id, "packaging", "schedule.decline", { orderId: "o_demo", reason: "先不排" });
  assert(!orderOf(res.state, "o_demo").reschedule && orderOf(res.state, "o_demo").status === "partial_delivered", "declined keeps delivery");
  res = perform(sales.id, "sales", "schedule.request", { id: "o_demo" });
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 120 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 120 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: "o_demo" });
  res = perform(pack.id, "packaging", "schedule.add", {
    orderId: "o_demo",
    lines: [{ lineId: "l_demo", qtyFromStock: 0, qtyToProduce: 1 }],
  });
  order = orderOf(res.state, "o_demo");
  const extraIn = res.state.inbounds.find((item) => item.orderId === "o_demo" && item.status === "pending" && item.source === "pack" && item.lines.some((line) => line.forOrderQty === 1));
  assert(extraIn, "extra pack inbound");
  assert(!order.reschedule && order.status === "partial_delivered" && order.lines[0].qtyToProduce === 11 && order.lines[0].deliveredQty === 5 && order.lines[0].qtyFromStock === 2, "added packaging");
  res = perform(wh.id, "warehouse", "inbound.confirm", { id: extraIn.id });
  assert(orderOf(res.state, "o_demo").lines[0].orderPool === 1, "extra inbound confirmed");

  const pinkBefore = stock(res.state, "v_ab_pink").onHand;
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "蔡合成",
    contact: "蔡先生",
    address: "义乌市福田街道商贸城 B 区 12 栋",
    orderDate: demoOrder.orderNo.slice(2, 6) + "-" + demoOrder.orderNo.slice(6, 8) + "-" + demoOrder.orderNo.slice(8, 10),
    planDate: "",
    remark: "纯库存",
    lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 4, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const pinkOrder = orderOf(res.state, res.result!.id);
  assert(/0002$/.test(pinkOrder.orderNo), pinkOrder.orderNo);
  assert(pinkOrder.status === "pending_schedule", "submitted");
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 480 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 480 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: pinkOrder.id });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: pinkOrder.id,
    lines: [{ lineId: pinkOrder.lines[0].id, qtyFromStock: 4, qtyToProduce: 0 }],
  });
  assert(orderOf(res.state, pinkOrder.id).status === "ready_to_deliver", "pure stock ready");
  assert(res.state.workOrders.every((item) => item.orderId !== pinkOrder.id), "no wo");
  assert(stock(res.state, "v_ab_pink").onHand === pinkBefore && stock(res.state, "v_ab_pink").reserved === 4, "reserve only");
  res = perform(sales.id, "sales", "outbound.request", {
    orderId: pinkOrder.id,
    lines: [{ lineId: pinkOrder.lines[0].id, qty: 4 }],
  });
  const pinkRequest = res.state.outbounds.find((item) => item.orderId === pinkOrder.id && item.status === "requested");
  assert(pinkRequest, "pink request");
  await fails(
    () => perform(wh.id, "warehouse", "outbound.ship", { orderId: pinkOrder.id, lines: [{ lineId: pinkOrder.lines[0].id, qty: 4 }] }),
    "先由销售提交发货申请",
  );
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: pinkRequest.id });
  assert(orderOf(res.state, pinkOrder.id).status === "fully_delivered", "pink delivered");
  assert(stock(res.state, "v_ab_pink").onHand === pinkBefore - 4 && stock(res.state, "v_ab_pink").reserved === 0, "pink consumed");

  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "闻莺贸易",
    address: "金华市婺城区双龙南街 18 号",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 5, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const blueId = res.result!.id;
  const blueLine = orderOf(res.state, blueId).lines[0].id;
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 600 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 600 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: blueId });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: blueId,
    lines: [{ lineId: blueLine, qtyFromStock: 0, qtyToProduce: 8 }],
  });
  assert(!res.state.workOrders.some((item) => item.orderId === blueId), "blue not sent to floor 1");
  const blueIn = res.state.inbounds.find((item) => item.orderId === blueId && item.status === "pending" && item.source === "pack")!;
  assert(blueIn.lines[0].forOrderQty === 5 && blueIn.lines[0].excessQty === 3, "pack above order need");
  res = perform(wh.id, "warehouse", "inbound.confirm", {
    id: blueIn.id,
    reason: "实收短少",
    lines: [{ lineId: blueIn.lines[0].id, actualForOrder: 3, actualExcess: 0 }],
  });
  let blue = orderOf(res.state, blueId);
  assert(blue.status === "in_production", blue.status);
  assert(blue.lines[0].orderPool === 3, "short pool");
  assert(blue.shortageNote.includes("还差 2"), blue.shortageNote);
  assert(stock(res.state, "v_ab_blue").onHand === 0, "no public stock");
  res = perform(sales.id, "sales", "outbound.request", { orderId: blueId, lines: [{ lineId: blueLine, qty: 3 }] });
  const blueRequest = res.state.outbounds.find((item) => item.orderId === blueId && item.status === "requested");
  assert(blueRequest, "blue request");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: blueRequest.id });
  assert(orderOf(res.state, blueId).status === "partial_delivered", "partial");
  await fails(() => perform(wh.id, "warehouse", "outbound.ship", { orderId: blueId, lines: [{ lineId: blueLine, qty: 1 }] }), "先由销售提交发货申请");
  await fails(() => perform(sales.id, "sales", "outbound.request", { orderId: blueId, lines: [{ lineId: blueLine, qty: 1 }] }), "可出只有");

  const onHand = stock(res.state, "v_ab_pink").onHand;
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "乐嘉",
    address: "测试地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const cancelId = res.result!.id;
  const cancelLine = orderOf(res.state, cancelId).lines[0].id;
  await fails(
    () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId: cancelId,
        lines: [{ lineId: cancelLine, qtyFromStock: 2, qtyToProduce: 0 }],
      }),
    "分配齐",
  );
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 240 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 240 });
  const nippleHeld = stock(getState(pack.id, "packaging")!, "part_nipple", "wh_pt").onHand;
  const capHeld = stock(getState(pack.id, "packaging")!, "part_cap", "wh_pt").onHand;
  res = perform(pack.id, "packaging", "schedule.allocate", { orderId: cancelId });
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nippleHeld - 240, "parts issued on allocate");
  assert(stock(res.state, "part_cap", "wh_pt").onHand === capHeld - 240, "caps issued on allocate");
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: cancelId,
    lines: [{ lineId: cancelLine, qtyFromStock: 2, qtyToProduce: 0 }],
  });
  assert(stock(res.state, "v_ab_pink").reserved === 2, "held");
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nippleHeld - 240, "parts stay issued after packaging");
  assert(stock(res.state, "part_cap", "wh_pt").onHand === capHeld - 240, "caps stay issued after packaging");
  assert((orderOf(res.state, cancelId).partMakes || []).length === 0, "packed without a make order");
  await fails(
    () => perform(wh.id, "warehouse", "stock.adjust", { itemType: "variant", itemId: "v_ab_pink", warehouseId: "wh_fg", delta: -(onHand - 1), reason: "盘亏" }),
    "不能小于已占用",
  );
  const cancelNo = orderOf(res.state, cancelId).orderNo;
  res = perform(sales.id, "sales", "order.cancel", { id: cancelId, reason: "客户取消" });
  assert(!res.state.orders.some((order) => order.id === cancelId), "cancelled order removed");
  assert(!res.state.workOrders.some((wo) => wo.orderId === cancelId), "cancelled work orders removed");
  assert(stock(res.state, "v_ab_pink").reserved === 0 && stock(res.state, "v_ab_pink").onHand === onHand, "released");
  const packed = getState(pack.id, "packaging")!;
  assert(stock(packed, "part_nipple", "wh_pt").onHand === nippleHeld && stock(packed, "part_cap", "wh_pt").onHand === capHeld, "parts returned");
  assert(
    packed.notifications.some((note) => note.title === "订单取消" && note.body.includes(cancelNo)),
    "packaging notified",
  );

  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "蔡合成",
    orderDate: demo.orders[0].orderDate,
    lines: [
      { productId: "p_st300", variantId: "v_st_yellow", boxCount: 15, unitPrice: 4.2, warehouseId: "wh_fg" },
      { productId: "p_st300", variantId: "v_st_yellow", boxCount: 10, unitPrice: 4.2, warehouseId: "wh_fg" },
    ],
  });
  const dual = orderOf(res.state, res.result!.id);
  perform(pack.id, "packaging", "product.bom", {
    productId: "p_st300",
    items: [
      { partId: "part_handle", qty: 1 },
      { partId: "part_straw", qty: 1 },
    ],
  });
  perform(machine.id, "machine", "part.report", { partId: "part_handle", qty: 2000 });
  perform(machine.id, "machine", "part.report", { partId: "part_straw", qty: 2000 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: dual.id });
  await fails(
    () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId: dual.id,
        lines: dual.lines.map((line) => ({ lineId: line.id, qtyFromStock: line.boxCount, qtyToProduce: 0 })),
      }),
    "可用库存只有",
  );

  const nippleBefore = stock(getState(machine.id, "machine")!, "part_nipple", "wh_pt").onHand;
  await fails(() => perform(sales.id, "sales", "part.report", { partId: "part_nipple", qty: 20 }), "只有机器房");
  await fails(() => perform(pack.id, "packaging", "part.report", { partId: "part_nipple", qty: 20 }), "只有机器房");
  res = perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 20 });
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nippleBefore + 20, "floor inbound is stock");
  const partIn = res.state.inbounds.find((item) => item.id === res.result!.inboundId)!;
  assert(partIn.status === "confirmed" && partIn.source === "part", "part inbound confirmed");
  await fails(() => perform(wh.id, "warehouse", "inbound.confirm", { id: partIn.id }), "已经处理过");
  const capBefore = stock(res.state, "part_cap", "wh_pt").onHand;
  await fails(() => perform(pack.id, "packaging", "part.report", { partId: "part_cap", qty: 5 }), "只有机器房");
  res = perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 5 });
  assert(stock(res.state, "part_cap", "wh_pt").onHand === capBefore + 5, "machine inbound");

  const nippleInId = partIn.id;
  await fails(() => perform(sales.id, "sales", "part.correct", { id: nippleInId, qty: 8, reason: "写多了" }), "只有机器房");
  await fails(() => perform(pack.id, "packaging", "part.correct", { id: nippleInId, qty: 8, reason: "写多了" }), "只有机器房");
  await fails(() => perform(machine.id, "machine", "part.correct", { id: nippleInId, qty: 8, reason: "" }), "请填写更正原因");
  res = perform(machine.id, "machine", "part.correct", { id: nippleInId, qty: 8, reason: "写多了" });
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nippleBefore + 8, "correct lowers stock");
  const fixed = res.state.inbounds.find((item) => item.id === nippleInId)!;
  assert((fixed.lines[0].actualForOrder ?? 0) === 8 && (fixed.reason || "").includes("为 8"), fixed.reason || "");
  const left = stock(res.state, "part_nipple", "wh_pt").onHand;
  res = perform(admin.id, "admin", "stock.adjust", {
    itemType: "part",
    itemId: "part_nipple",
    warehouseId: "wh_pt",
    delta: -(left - 2),
    reason: "盘点只剩 2",
  });
  await fails(() => perform(machine.id, "machine", "part.correct", { id: nippleInId, qty: 0, reason: "作废" }), "最多改成");
  await fails(() => perform(sales.id, "sales", "part.inboundDelete", { id: nippleInId }), "只有机器房");
  await fails(() => perform(pack.id, "packaging", "part.inboundDelete", { id: nippleInId }), "只有机器房");
  await fails(() => perform(machine.id, "machine", "part.inboundDelete", { id: nippleInId }), "不能删除");

  await fails(() => perform(wh.id, "warehouse", "product.bom", { productId: "p_ab8005", items: [{ partId: "part_nipple", qty: 1 }] }), "只有三楼");
  res = perform(pack.id, "packaging", "product.bom", {
    productId: "p_ab8005",
    items: [
      { partId: "part_nipple", qty: 1 },
      { partId: "part_cap", qty: 1 },
    ],
  });
  assert(res.state.products.find((item) => item.id === "p_ab8005")?.bom?.length === 2, "bom saved");

  const tiny = `data:image/jpeg;base64,${Buffer.alloc(40, 7).toString("base64")}`;
  await fails(() => perform(wh.id, "warehouse", "part.image", { partId: "part_nipple", image: tiny }), "只有包装");
  res = perform(pack.id, "packaging", "part.image", { partId: "part_nipple", image: tiny });
  assert(String(res.state.parts.find((item) => item.id === "part_nipple")?.image || "").startsWith("/part-images/"), "part image");
  res = perform(pack.id, "packaging", "part.image", { partId: "part_nipple", image: "" });
  assert(!res.state.parts.find((item) => item.id === "part_nipple")?.image, "part image cleared");

  const handleBefore = stock(res.state, "part_handle", "wh_pt").onHand;
  await fails(() => perform(pack.id, "packaging", "part.report", { partId: "part_handle", qty: 4 }), "只有机器房");
  res = perform(machine.id, "machine", "part.report", { partId: "part_handle", qty: 4 });
  const handleInId = res.result!.inboundId;
  assert(stock(res.state, "part_handle", "wh_pt").onHand === handleBefore + 4, "handle inbound");
  res = perform(machine.id, "machine", "part.inboundDelete", { id: handleInId });
  assert(stock(res.state, "part_handle", "wh_pt").onHand === handleBefore, "delete returns stock");
  assert(!res.state.inbounds.some((item) => item.id === handleInId), "inbound removed");

  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "乐嘉",
    address: "测试地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const readyId = res.result!.id;
  const readyLine = orderOf(res.state, readyId).lines[0].id;
  await fails(
    () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId: readyId,
        lines: [{ lineId: readyLine, qtyFromStock: 0, qtyToProduce: 1 }],
      }),
    "分配齐",
  );
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 120 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 120 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: readyId });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: readyId,
    lines: [{ lineId: readyLine, qtyFromStock: 0, qtyToProduce: 1 }],
  });
  assert(!res.state.workOrders.some((item) => item.orderId === readyId), "ready order not sent to floor 1");
  const readyIn = res.state.inbounds.find((item) => item.orderId === readyId && item.status === "pending" && item.source === "pack")!;
  assert(readyIn.lines[0].forOrderQty === 1, "ready pack inbound");
  assert(orderOf(res.state, readyId).awaitingInbound, "ready awaits warehouse");

  await fails(() => perform(wh.id, "warehouse", "inbound.pack", { lines: [{ variantId: "v_ab_mix", qty: 2 }] }), "仓库不能自行");

  await fails(
    () =>
      perform(machine.id, "machine", "product.save", {
        name: "测试杯",
        sku: "T-1",
        warehouseId: "wh_fg",
        variants: [{ color: "白色", packQty: 24, weight: 1.2, outerSize: "30×20×20cm", salePrice: 3, costPrice: 1 }],
      }),
    "只有销售",
  );
  res = perform(wh.id, "warehouse", "product.save", {
    name: "测试杯",
    sku: "T-1",
    warehouseId: "wh_fg",
    variants: [{ color: "白色", packQty: 24, weight: 1.2, outerSize: "30×20×20cm", salePrice: 3, costPrice: 1 }],
  });
  const created = res.state.products.find((item) => item.id === res.result!.id)!;
  assert(created.variants[0].packQty === 24 && created.variants[0].weight === 1.2 && created.variants[0].outerSize === "30×20×20cm" && created.variants[0].salePrice === 3, "warehouse product specs");
  const tinyProduct = `data:image/jpeg;base64,${Buffer.alloc(40, 7).toString("base64")}`;
  res = perform(wh.id, "warehouse", "product.image", { productId: created.id, image: tinyProduct });
  assert(String(res.state.products.find((item) => item.id === created.id)?.image || "").startsWith("/product-images/"), "product image");
  res = perform(wh.id, "warehouse", "product.image", { productId: created.id, slot: "sub1", image: tinyProduct });
  assert(String(res.state.products.find((item) => item.id === created.id)?.subImages?.[0] || "").startsWith("/product-images/"), "product sub image");
  res = perform(wh.id, "warehouse", "product.image", { productId: created.id, slot: "color", variantId: created.variants[0].id, image: tinyProduct });
  assert(String(res.state.products.find((item) => item.id === created.id)?.variants[0].image || "").startsWith("/product-images/"), "color image");
  res = perform(wh.id, "warehouse", "product.delete", { id: created.id });
  assert(!res.state.products.some((item) => item.id === created.id), "warehouse product removed");

  res = perform(machine.id, "machine", "part.save", {
    name: "待删测试",
    sku: "PJ-DEL-TEST",
    spec: "粉色",
    unit: "个",
    warehouseId: "wh_pt",
    stockLower: 0,
    initialOnHand: 6,
  });
  const delId = res.result!.id;
  assert(stock(res.state, delId, "wh_pt").onHand === 6, "new part stock");
  await fails(() => perform(wh.id, "warehouse", "stock.adjust", { itemType: "part", itemId: delId, warehouseId: "wh_pt", delta: 1 }), "只有机器房");
  res = perform(machine.id, "machine", "stock.adjust", { itemType: "part", itemId: delId, warehouseId: "wh_pt", delta: -2, reason: "盘亏" });
  assert(stock(res.state, delId, "wh_pt").onHand === 4, "machine can adjust part stock");
  res = perform(machine.id, "machine", "part.report", { partId: delId, qty: 3 });
  const orphanIn = res.result!.inboundId;
  res = perform(machine.id, "machine", "part.delete", { id: delId });
  assert(!res.state.parts.some((item) => item.id === delId), "part with stock deleted");
  assert(!res.state.stocks.some((item) => item.itemType === "part" && item.itemId === delId), "deleted part stock cleared");
  res = perform(machine.id, "machine", "part.inboundDelete", { id: orphanIn });
  assert(!res.state.inbounds.some((item) => item.id === orphanIn), "inbound removed after part deleted");
  assert(!res.state.stocks.some((item) => item.itemType === "part" && item.itemId === delId), "deleted part stock stays gone");

  const nippleLeftNow = stock(getState(machine.id, "machine")!, "part_nipple", "wh_pt").onHand;
  const capLeftNow = stock(getState(machine.id, "machine")!, "part_cap", "wh_pt").onHand;
  if (nippleLeftNow) perform(machine.id, "machine", "stock.adjust", { itemType: "part", itemId: "part_nipple", warehouseId: "wh_pt", delta: -nippleLeftNow, reason: "清空再测" });
  if (capLeftNow) perform(machine.id, "machine", "stock.adjust", { itemType: "part", itemId: "part_cap", warehouseId: "wh_pt", delta: -capLeftNow, reason: "清空再测" });
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "配件排单",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" }],
  });
  const jobId = res.result!.id;
  const jobLine = orderOf(res.state, jobId).lines[0].id;
  await fails(() => perform(pack.id, "packaging", "schedule.allocate", { orderId: jobId }), "没有单款产品的配件齐全");
  await fails(
    () => perform(pack.id, "packaging", "schedule.confirm", { orderId: jobId, lines: [{ lineId: jobLine, qtyFromStock: 0, qtyToProduce: 1 }] }),
    "分配齐",
  );
  res = perform(pack.id, "packaging", "schedule.arrangeParts", {
    orderId: jobId,
    parts: [
      { partId: "part_nipple", qty: 120 },
      { partId: "part_cap", qty: 120 },
    ],
  });
  assert((orderOf(res.state, jobId).partMakes || []).length === 2, "parts sent to floor 1");
  assert(!res.state.workOrders.some((wo) => wo.orderId === jobId), "no production order before confirm");
  res = perform(machine.id, "machine", "partwo.confirm", { orderId: jobId });
  const jobWo = res.state.workOrders.find((wo) => wo.id === res.result!.woId)!;
  assert(jobWo.status === "done_pending_inbound", "confirmed into inbound");
  res = perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 40, orderId: jobId, woId: jobWo.id });
  assert(res.state.workOrders.find((wo) => wo.id === jobWo.id)?.status === "done_pending_inbound", "partial stays inbound");
  res = perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 80, orderId: jobId, woId: jobWo.id });
  assert(res.state.workOrders.find((wo) => wo.id === jobWo.id)?.status === "done_pending_inbound", "cap still open");
  res = perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 120, orderId: jobId, woId: jobWo.id });
  assert(res.state.workOrders.find((wo) => wo.id === jobWo.id)?.status === "completed", "all parts finish the order");
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === 120 && stock(res.state, "part_cap", "wh_pt").onHand === 120, "parts stocked");

  res = perform(pack.id, "packaging", "schedule.save", {
    note: "测排单",
    lines: [
      { partId: "part_nipple", qty: 10 },
      { partId: "part_cap", qty: 8 },
    ],
  });
  const scheduleId = res.result!.id;
  const scheduleNo = res.state.schedules.find((item) => item.id === scheduleId)?.scheduleNo || "";
  assert(res.state.schedules.find((item) => item.id === scheduleId)?.status === "draft", "schedule draft");
  res = perform(pack.id, "packaging", "schedule.release", { id: scheduleId });
  assert(res.state.schedules.find((item) => item.id === scheduleId)?.status === "released", "schedule released");
  await fails(() => perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 1, scheduleId }), "请先由一楼确认");
  res = perform(machine.id, "machine", "partwo.confirm", { scheduleId });
  const schedWo = res.state.workOrders.find((wo) => wo.id === res.result!.woId)!;
  assert(schedWo.status === "done_pending_inbound" && schedWo.orderNo === scheduleNo, "schedule waits inbound");
  res = perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 10, scheduleId, woId: schedWo.id });
  assert(res.state.workOrders.find((wo) => wo.id === schedWo.id)?.status === "done_pending_inbound", "one part done stays open");
  res = perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 3, scheduleId, woId: schedWo.id });
  assert(res.state.workOrders.find((wo) => wo.id === schedWo.id)?.status === "done_pending_inbound", "partial cap stays open");
  res = perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 5, scheduleId, woId: schedWo.id });
  assert(res.state.workOrders.find((wo) => wo.id === schedWo.id)?.status === "completed", "schedule parts finish");
  res = perform(pack.id, "packaging", "schedule.allocate", { orderId: jobId });
  const given = orderOf(res.state, jobId).partIssues || [];
  assert(given.some((item) => item.qty === 120), "allocated the whole order");
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === 10 && stock(res.state, "part_cap", "wh_pt").onHand === 8, "stock left after allocation");
  await fails(() => perform(pack.id, "packaging", "schedule.allocate", { orderId: jobId }), "已经分配完");

  // —— 两款订单：只齐一款配件时可先包装该款 ——
  perform(pack.id, "packaging", "product.bom", {
    productId: "p_bl240",
    items: [
      { partId: "part_nipple", qty: 1 },
      { partId: "part_handle", qty: 1 },
    ],
  });
  {
    const nip = stock(getState(machine.id, "machine")!, "part_nipple", "wh_pt").onHand;
    const cap = stock(getState(machine.id, "machine")!, "part_cap", "wh_pt").onHand;
    const handle = stock(getState(machine.id, "machine")!, "part_handle", "wh_pt").onHand;
    if (nip) perform(machine.id, "machine", "stock.adjust", { itemType: "part", itemId: "part_nipple", warehouseId: "wh_pt", delta: -nip, reason: "清空" });
    if (cap) perform(machine.id, "machine", "stock.adjust", { itemType: "part", itemId: "part_cap", warehouseId: "wh_pt", delta: -cap, reason: "清空" });
    if (handle) perform(machine.id, "machine", "stock.adjust", { itemType: "part", itemId: "part_handle", warehouseId: "wh_pt", delta: -handle, reason: "清空" });
  }
  // AB-8005 一箱 120：奶嘴+盖；玻璃瓶一箱 40：奶嘴+手柄。只备齐 AB 的量。
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 120 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 120 });
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "分款包装",
    orderDate: demo.orders[0].orderDate,
    lines: [
      { productId: "p_ab8005", variantId: "v_ab_mix", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" },
      { productId: "p_bl240", variantId: "v_bl_clear", boxCount: 1, unitPrice: 8.5, warehouseId: "wh_fg" },
    ],
  });
  const dualId = res.result!.id;
  const dualAb = orderOf(res.state, dualId).lines.find((line) => line.productId === "p_ab8005")!;
  const dualBl = orderOf(res.state, dualId).lines.find((line) => line.productId === "p_bl240")!;
  res = perform(pack.id, "packaging", "schedule.allocate", { orderId: dualId, partId: "part_nipple", qty: 120 });
  assert(
    (orderOf(res.state, dualId).partIssues || []).reduce((sum, item) => sum + (item.partId === "part_nipple" ? item.qty : 0), 0) === 120,
    "nipple allocated from detail",
  );
  res = perform(pack.id, "packaging", "schedule.allocate", { orderId: dualId, partId: "part_cap", qty: 120 });
  assert(
    (orderOf(res.state, dualId).partIssues || []).reduce((sum, item) => sum + (item.partId === "part_cap" ? item.qty : 0), 0) === 120,
    "cap allocated from detail",
  );
  await fails(() => perform(pack.id, "packaging", "schedule.allocate", { orderId: dualId, partId: "part_cap", qty: 1 }), "已分配够");
  await fails(
    () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId: dualId,
        lines: [
          { lineId: dualAb.id, qtyFromStock: 0, qtyToProduce: 1 },
          { lineId: dualBl.id, qtyFromStock: 0, qtyToProduce: 1 },
        ],
      }),
    "配件还没分配齐",
  );
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: dualId,
    lines: [
      { lineId: dualAb.id, qtyFromStock: 0, qtyToProduce: 1 },
      { lineId: dualBl.id, qtyFromStock: 0, qtyToProduce: 0 },
    ],
  });
  assert(orderOf(res.state, dualId).status === "in_production" || orderOf(res.state, dualId).awaitingInbound, "AB packed first");
  assert(orderOf(res.state, dualId).lines.find((line) => line.id === dualAb.id)?.qtyToProduce === 1, "AB produce");
  assert(orderOf(res.state, dualId).lines.find((line) => line.id === dualBl.id)?.qtyToProduce === 0, "BL deferred");
  const nipBeforeUndo = stock(res.state, "part_nipple", "wh_pt").onHand;
  res = perform(pack.id, "packaging", "schedule.deallocate", { orderId: dualId });
  assert(!(orderOf(res.state, dualId).partIssues || []).some((item) => item.qty > 0), "parts cleared");
  assert(orderOf(res.state, dualId).status === "pending_schedule", "back to pending after deallocate");
  assert(orderOf(res.state, dualId).lines.every((line) => line.qtyToProduce === 0 && line.qtyFromStock === 0), "pack plan cleared");
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nipBeforeUndo + 120, "nipple returned");
  assert(!res.state.inbounds.some((item) => item.orderId === dualId && item.source === "pack" && item.status === "pending"), "pending pack voided");
  res = perform(pack.id, "packaging", "schedule.allocate", { orderId: dualId, productId: "p_ab8005" });
  assert((orderOf(res.state, dualId).partIssues || []).some((item) => item.partId === "part_nipple" && item.qty === 120), "re-allocated AB");

  // —— 占用跨单调度 + 公共库存回补 ——
  const greenOnHand = stock(res.state, "v_ab_green").onHand;
  assert(greenOnHand >= 6, "green stock for transfer");
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "调度源单",
    address: "源地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 4, unitPrice: 2.6, warehouseId: "wh_fg" }],
  });
  const holdA = res.result!.id;
  const holdALine = orderOf(res.state, holdA).lines[0].id;
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "调度目标单",
    address: "目标地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 3, unitPrice: 2.6, warehouseId: "wh_fg" }],
  });
  const holdB = res.result!.id;
  const holdBLine = orderOf(res.state, holdB).lines[0].id;
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 144 * 7 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 144 * 7 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: holdA });
  perform(pack.id, "packaging", "schedule.confirm", {
    orderId: holdA,
    lines: [{ lineId: holdALine, qtyFromStock: 4, qtyToProduce: 0 }],
  });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: holdB });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: holdB,
    lines: [{ lineId: holdBLine, qtyFromStock: 0, qtyToProduce: 3 }],
  });
  assert(orderOf(res.state, holdA).lines[0].reservedRemaining === 4, "A held 4");
  assert(stock(res.state, "v_ab_green").reserved === 4, "green reserved 4");
  const reservedBefore = stock(res.state, "v_ab_green").reserved;
  await fails(
    () =>
      perform(wh.id, "warehouse", "reservation.transfer", {
        sourceOrderId: holdA,
        sourceLineId: holdALine,
        targetOrderId: holdB,
        targetLineId: holdBLine,
        qty: 9,
      }),
    "可调度只有",
  );
  res = perform(wh.id, "warehouse", "reservation.transfer", {
    sourceOrderId: holdA,
    sourceLineId: holdALine,
    targetOrderId: holdB,
    targetLineId: holdBLine,
    qty: 2,
  });
  assert(orderOf(res.state, holdA).lines[0].reservedRemaining === 2, "A after transfer");
  assert(orderOf(res.state, holdB).lines[0].reservedRemaining === 2, "B received hold");
  assert(stock(res.state, "v_ab_green").reserved === reservedBefore, "aggregate reserved unchanged");
  const aUncovered = 4 - 0 - 2 - 0; // boxCount - delivered - reserved - pool
  assert(aUncovered === 2, "A short 2");

  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "公共回补单",
    address: "回补地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 2, unitPrice: 2.6, warehouseId: "wh_fg" }],
  });
  const holdC = res.result!.id;
  const holdCLine = orderOf(res.state, holdC).lines[0].id;
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 144 * 2 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 144 * 2 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: holdC });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: holdC,
    lines: [{ lineId: holdCLine, qtyFromStock: 0, qtyToProduce: 2 }],
  });
  // 公共可用：onHand - reserved；补货进公共
  const green = stock(res.state, "v_ab_green");
  const availBefore = green.onHand - green.reserved;
  res = perform(wh.id, "warehouse", "stock.setFinished", {
    variantId: "v_ab_green",
    warehouseId: "wh_fg",
    onHand: green.onHand + 5,
  });
  const availAfter = stock(res.state, "v_ab_green").onHand - stock(res.state, "v_ab_green").reserved;
  assert(availAfter === availBefore + 5, "public avail up");
  await fails(
    () => perform(wh.id, "warehouse", "reservation.fromStock", { orderId: holdC, lineId: holdCLine, qty: 99 }),
    "最多还能占用",
  );
  // 可占用到任意缺货单（C，而非必须 A）
  const reservedMid = stock(res.state, "v_ab_green").reserved;
  res = perform(wh.id, "warehouse", "reservation.fromStock", { orderId: holdC, lineId: holdCLine, qty: 2 });
  assert(orderOf(res.state, holdC).lines[0].reservedRemaining === 2, "C from public");
  assert(stock(res.state, "v_ab_green").reserved === reservedMid + 2, "reserved grew");
  // 也可回补被挪用后缺货的 A
  res = perform(wh.id, "warehouse", "reservation.fromStock", { orderId: holdA, lineId: holdALine, qty: 2 });
  assert(orderOf(res.state, holdA).lines[0].reservedRemaining === 4, "A restocked from public");

  // —— 本单池跨单调度：已包装入库的货可改挂到其他客户，两边状态同步 ——
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "本单池源",
    address: "池源地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 3, unitPrice: 2.6, warehouseId: "wh_fg" }],
  });
  const poolSrc = res.result!.id;
  const poolSrcLine = orderOf(res.state, poolSrc).lines[0].id;
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "本单池目标",
    address: "池目标地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 3, unitPrice: 2.6, warehouseId: "wh_fg" }],
  });
  const poolDst = res.result!.id;
  const poolDstLine = orderOf(res.state, poolDst).lines[0].id;
  perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 144 * 6 });
  perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 144 * 6 });
  perform(pack.id, "packaging", "schedule.allocate", { orderId: poolSrc });
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: poolSrc,
    lines: [{ lineId: poolSrcLine, qtyFromStock: 0, qtyToProduce: 3 }],
  });
  const poolInbound = res.state.inbounds.find((item) => item.orderId === poolSrc && item.source === "pack" && item.status === "pending");
  assert(!!poolInbound, "pool inbound");
  res = perform(wh.id, "warehouse", "inbound.confirm", { id: poolInbound!.id });
  assert(orderOf(res.state, poolSrc).lines[0].orderPool === 3, "source pool 3");
  assert(["production_done", "ready_to_deliver"].includes(orderOf(res.state, poolSrc).status), "source ready before move");
  res = perform(wh.id, "warehouse", "reservation.transfer", {
    sourceOrderId: poolSrc,
    sourceLineId: poolSrcLine,
    targetOrderId: poolDst,
    targetLineId: poolDstLine,
    qty: 3,
  });
  assert(orderOf(res.state, poolSrc).lines[0].orderPool === 0, "source pool cleared");
  assert(orderOf(res.state, poolDst).lines[0].orderPool === 3, "target got pool");
  assert(orderOf(res.state, poolSrc).status === "pending_schedule", "source back to pending after pool moved");
  assert(orderOf(res.state, poolDst).status === "ready_to_deliver", "target ready to ship");
  assert(!(orderOf(res.state, poolSrc).partIssues || []).some((item) => item.qty > 0), "source parts unallocated after pool moved");

  // —— 客户退货：继续占用 / 归入自由库存 ——
  res = perform(sales.id, "sales", "order.save", {
    submit: true,
    customerName: "退货客户",
    address: "退货地址",
    orderDate: demo.orders[0].orderDate,
    lines: [{ productId: "p_st300", variantId: "v_st_yellow", boxCount: 4, unitPrice: 3.2, warehouseId: "wh_fg" }],
  });
  const retId = res.result!.id;
  const retLine = orderOf(res.state, retId).lines[0].id;
  const yellowBefore = stock(res.state, "v_st_yellow");
  res = perform(wh.id, "warehouse", "reservation.fromStock", { orderId: retId, lineId: retLine, qty: 4 });
  assert(stock(res.state, "v_st_yellow").reserved === yellowBefore.reserved + 4, "return-case reserved");
  res = perform(sales.id, "sales", "outbound.request", { orderId: retId, lines: [{ lineId: retLine, qty: 4 }] });
  const retReq = res.state.outbounds.find((item) => item.orderId === retId && item.status === "requested");
  assert(retReq, "return-case request");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: retReq!.id });
  assert(orderOf(res.state, retId).lines[0].deliveredQty === 4, "return-case shipped");
  const yellowShipped = stock(res.state, "v_st_yellow");

  res = perform(wh.id, "warehouse", "outbound.return", {
    orderId: retId,
    lines: [{ lineId: retLine, qty: 2, disposition: "hold" }],
    note: "退2箱继续占用",
  });
  order = orderOf(res.state, retId);
  assert(order.status === "partial_delivered", "return hold reopens");
  assert(order.lines[0].deliveredQty === 2 && order.lines[0].reservedRemaining === 2 && (order.lines[0].returnedQty || 0) === 2, "return hold qty");
  assert(stock(res.state, "v_st_yellow").onHand === yellowShipped.onHand + 2 && stock(res.state, "v_st_yellow").reserved === yellowShipped.reserved + 2, "return hold stock");
  const th = res.state.returns.find((item) => item.orderId === retId);
  assert(th && /^TH\d{12}$/.test(th.returnNo), "return no");

  res = perform(wh.id, "warehouse", "outbound.return", {
    orderId: retId,
    lines: [{ lineId: retLine, qty: 1, disposition: "free" }],
  });
  order = orderOf(res.state, retId);
  assert(order.lines[0].deliveredQty === 1 && order.lines[0].reservedRemaining === 2 && (order.lines[0].returnedQty || 0) === 3, "return free qty");
  assert(stock(res.state, "v_st_yellow").onHand === yellowShipped.onHand + 3 && stock(res.state, "v_st_yellow").reserved === yellowShipped.reserved + 2, "return free stock");
  await fails(
    () => perform(wh.id, "warehouse", "outbound.return", { orderId: retId, lines: [{ lineId: retLine, qty: 9, disposition: "free" }] }),
    "不能超过已送",
  );

  res = perform(admin.id, "admin", "system.reset", {});
  assert(orderOf(res.state, "o_demo").status === "pending_schedule", "reset");
  assert(stock(res.state, "v_ab_mix").onHand === 2 && stock(res.state, "v_ab_mix").reserved === 0, "reset stock");

  assert(res.state.notifications.some((item) => item.title === "待排单"), "seed notice");
  console.log("flow ok", demoOrder.orderNo);
  closeSqlite();
}

main().catch((error) => {
  console.error(error);
  import("../lib/db-sqlite")
    .then((m) => m.closeSqlite())
    .finally(() => process.exit(1));
});
