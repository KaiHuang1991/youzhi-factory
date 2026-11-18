import fs from "fs";
import os from "os";
import path from "path";
import { shanghaiStamp } from "../lib/format";

const file = path.join(os.tmpdir(), `yz-flow-${process.pid}.json`);
process.env.DB_PATH = file;
fs.rmSync(file, { force: true });

async function main() {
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

  let res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: "o_demo",
    lines: [{ lineId: "l_demo", qtyFromStock: 2, qtyToProduce: 10 }],
  });
  let order = orderOf(res.state, "o_demo");
  assert(order.status === "in_production", order.status);
  assert(order.lines[0].qtyFromStock + (order.lines[0].boxCount - order.lines[0].qtyFromStock) === 5, "identity demand");
  assert(order.lines[0].qtyToProduce === 10, "produce 10");
  let mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 2 && mix.reserved === 2, `reserved stock ${mix.onHand}/${mix.reserved}`);
  const wo = res.state.workOrders.find((item) => item.orderId === "o_demo");
  assert(wo && wo.lines[0].qtyForOrder === 3 && wo.lines[0].qtyExcess === 7, "wo split");
  assert(wo.lines[0].qtyForOrder + wo.lines[0].qtyExcess === wo.lines[0].qtyToProduce, "identity produce");
  assert(/^SC\d{12}$/.test(wo.woNo), wo.woNo);

  res = perform(machine.id, "machine", "wo.start", { id: wo.id });
  assert(res.state.workOrders.find((item) => item.id === wo.id)?.status === "in_progress", "started");
  res = perform(machine.id, "machine", "wo.complete", {
    id: wo.id,
    lines: [{ lineId: wo.lines[0].id, qtyCompleted: 10 }],
  });
  mix = stock(res.state, "v_ab_mix");
  assert(mix.onHand === 2 && mix.reserved === 2, "complete does not change stock");
  const inbound = res.state.inbounds.find((item) => item.woId === wo.id);
  assert(inbound && inbound.status === "pending", "inbound pending");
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
  const request = res.state.outbounds.find((item) => item.orderId === "o_demo" && item.status === "requested");
  assert(request && /^CK\d{12}$/.test(request.ticketNo), "ck no");
  res = perform(wh.id, "warehouse", "outbound.confirm", { id: request.id });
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
  res = perform(pack.id, "packaging", "schedule.add", {
    orderId: "o_demo",
    lines: [{ lineId: "l_demo", qtyFromStock: 0, qtyToProduce: 1 }],
    partMakes: [{ partId: "part_nipple", qty: 1 }],
  });
  order = orderOf(res.state, "o_demo");
  const extraWo = res.state.workOrders.find((item) => item.orderId === "o_demo" && item.lines.some((line) => line.qtyForOrder === 1 && line.qtyToProduce === 1));
  assert(extraWo && (extraWo.status === "pending" || extraWo.status === "in_progress"), "extra wo");
  assert(!order.reschedule && order.status === "partial_delivered" && order.lines[0].qtyToProduce === 11 && order.lines[0].deliveredQty === 5 && order.lines[0].qtyFromStock === 2, "added production");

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
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: blueId,
    lines: [{ lineId: blueLine, qtyFromStock: 0, qtyToProduce: 5 }],
  });
  const blueWo = res.state.workOrders.find((item) => item.orderId === blueId)!;
  res = perform(machine.id, "machine", "wo.complete", { id: blueWo.id, lines: [{ lineId: blueWo.lines[0].id, qtyCompleted: 8 }] });
  const blueIn = res.state.inbounds.find((item) => item.orderId === blueId && item.status === "pending")!;
  assert(blueIn.lines[0].forOrderQty === 5 && blueIn.lines[0].excessQty === 3, "complete above plan");
  res = perform(wh.id, "warehouse", "inbound.confirm", {
    id: blueIn.id,
    reason: "车间实收短少",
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
  const nippleHeld = stock(getState(pack.id, "packaging")!, "part_nipple", "wh_pt").onHand;
  await fails(
    () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId: cancelId,
        lines: [{ lineId: cancelLine, qtyFromStock: 2, qtyToProduce: 0 }],
        parts: [{ partId: "part_nipple", qty: 999999 }],
      }),
    "可用只有",
  );
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: cancelId,
    lines: [{ lineId: cancelLine, qtyFromStock: 2, qtyToProduce: 0 }],
    parts: [{ partId: "part_nipple", qty: 12 }],
    partMakes: [{ partId: "part_handle", qty: 6 }],
  });
  assert(stock(res.state, "v_ab_pink").reserved === 2, "held");
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nippleHeld - 12, "parts issued on schedule");
  assert(orderOf(res.state, cancelId).partIssues?.[0]?.qty === 12, "issue recorded");
  assert(orderOf(res.state, cancelId).partMakes?.[0]?.qty === 6, "make recorded");
  const handleStock = stock(res.state, "part_handle", "wh_pt").onHand;
  const capStock = stock(res.state, "part_cap", "wh_pt").onHand;
  res = perform(machine.id, "machine", "part.report", { partId: "part_handle", qty: 10, orderId: cancelId });
  assert(stock(res.state, "part_handle", "wh_pt").onHand === handleStock + 10, "extra part stock");
  assert((orderOf(res.state, cancelId).partMakes || []).length === 0, "make consumed");
  res = perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: 4, orderId: cancelId });
  assert(stock(res.state, "part_cap", "wh_pt").onHand === capStock + 4, "enough part still stocks");
  await fails(
    () => perform(wh.id, "warehouse", "stock.adjust", { itemType: "variant", itemId: "v_ab_pink", warehouseId: "wh_fg", delta: -(onHand - 1), reason: "盘亏" }),
    "不能小于已占用",
  );
  res = perform(sales.id, "sales", "order.cancel", { id: cancelId, reason: "客户取消" });
  assert(orderOf(res.state, cancelId).status === "cancelled", "cancelled");
  assert(stock(res.state, "v_ab_pink").reserved === 0 && stock(res.state, "v_ab_pink").onHand === onHand, "released");
  const packed = getState(pack.id, "packaging")!;
  assert(stock(packed, "part_nipple", "wh_pt").onHand === nippleHeld, "parts returned");
  assert((orderOf(packed, cancelId).partMakes || []).length === 0, "makes cleared");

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
  res = perform(pack.id, "packaging", "schedule.confirm", {
    orderId: readyId,
    lines: [{ lineId: readyLine, qtyFromStock: 0, qtyToProduce: 1 }],
    partMakes: [{ partId: "part_nipple", qty: 2 }],
  });
  const readyWo = res.state.workOrders.find((item) => item.orderId === readyId)!;
  assert(readyWo.status === "pending", "still open while parts are short");
  res = perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 2, orderId: readyId, woId: readyWo.id });
  assert((orderOf(res.state, readyId).partMakes || []).length === 0, "ready make cleared");
  assert(res.state.inbounds.find((item) => item.id === res.result!.inboundId)?.woId === readyWo.id, "inbound linked to wo");
  assert(res.state.workOrders.find((item) => item.id === readyWo.id)?.status === "pending", "short stock stays open");
  const nippleLeft = stock(res.state, "part_nipple", "wh_pt").onHand;
  res = perform(admin.id, "admin", "stock.adjust", {
    itemType: "part",
    itemId: "part_nipple",
    warehouseId: "wh_pt",
    delta: 200,
    reason: "补齐测试",
  });
  assert(stock(res.state, "part_nipple", "wh_pt").onHand === nippleLeft + 200, "nipple topped up");
  const capLeft = stock(res.state, "part_cap", "wh_pt").onHand;
  if (capLeft < 120) {
    res = perform(admin.id, "admin", "stock.adjust", {
      itemType: "part",
      itemId: "part_cap",
      warehouseId: "wh_pt",
      delta: 120 - capLeft,
      reason: "补齐瓶盖",
    });
  }
  const seen = getState(machine.id, "machine");
  assert(seen?.workOrders.find((item) => item.id === readyWo.id)?.status === "completed", "wo completes when parts cover");
  await fails(
    () => perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: 1, orderId: readyId, woId: readyWo.id }),
    "已入库完成",
  );

  const mixBefore = stock(getState(wh.id, "warehouse")!, "v_ab_mix").onHand;
  await fails(() => perform(machine.id, "machine", "inbound.pack", { lines: [{ variantId: "v_ab_mix", qty: 2 }] }), "只有仓库");
  await fails(() => perform(wh.id, "warehouse", "inbound.pack", { lines: [{ variantId: "v_ab_mix", qty: 0 }] }), "必须大于 0");
  res = perform(wh.id, "warehouse", "inbound.pack", {
    lines: [
      { variantId: "v_ab_mix", qty: 2 },
      { variantId: "v_ab_mix", qty: 1 },
    ],
  });
  const packTicket = res.state.inbounds.find((item) => item.id === res.result!.id)!;
  assert(packTicket.source === "pack" && packTicket.status === "confirmed" && packTicket.lines.length === 1, "pack ticket");
  assert((packTicket.lines[0].actualExcess || 0) === 3, "pack qty merged");
  assert(stock(res.state, "v_ab_mix").onHand === mixBefore + 3, "pack inbound stock");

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

  res = perform(admin.id, "admin", "system.reset", {});
  assert(orderOf(res.state, "o_demo").status === "pending_schedule", "reset");
  assert(stock(res.state, "v_ab_mix").onHand === 2 && stock(res.state, "v_ab_mix").reserved === 0, "reset stock");

  assert(res.state.notifications.some((item) => item.title === "待排单"), "seed notice");
  console.log("flow ok", demoOrder.orderNo);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
