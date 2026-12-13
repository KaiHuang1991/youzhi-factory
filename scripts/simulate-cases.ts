/**
 * 按业务场景模拟完整操作，输出案例 JSON（不改动正式库、不改用户手册）
 * 用法：npx tsx scripts/simulate-cases.ts
 */
import fs from "fs";
import os from "os";
import path from "path";
import {
  ORDER_STATUS_LABEL,
  OUTBOUND_STATUS_LABEL,
  shanghaiDay,
  shipProgressText,
  orderAmount,
  paidAmountOf,
} from "../lib/format";

const file = path.join(os.tmpdir(), `yz-cases-${process.pid}.db`);
process.env.SQLITE_PATH = file;
process.env.USE_JSON_DB = "";
process.env.DB_PATH = path.join(os.tmpdir(), `yz-cases-${process.pid}-unused.json`);
for (const suffix of ["", "-wal", "-shm"]) {
  fs.rmSync(file + suffix, { force: true });
}

type Step = {
  no: number;
  actor: string;
  role: string;
  action: string;
  detail: string;
  result: string;
  ok: boolean;
};

type CaseDoc = {
  id: string;
  title: string;
  goal: string;
  precondition: string;
  steps: Step[];
  conclusion: string;
  orderNo?: string;
  finalStatus?: string;
  shipProgress?: string;
  passed: boolean;
};

function statusLabel(status: string) {
  return (ORDER_STATUS_LABEL as Record<string, string>)[status] || status;
}

function outLabel(status: string) {
  return (OUTBOUND_STATUS_LABEL as Record<string, string>)[status] || status;
}

async function main() {
  const { closeSqlite } = await import("../lib/db-sqlite");
  const { perform, authenticate, getState, BizError } = await import("../lib/store");

  const sales = authenticate("sales", "123456")!;
  const pack = authenticate("pack", "123456")!;
  const machine = authenticate("machine", "123456")!;
  const wh = authenticate("warehouse", "123456")!;
  const admin = authenticate("admin", "123456")!;
  const today = shanghaiDay();
  const cases: CaseDoc[] = [];

  function orderOf(state: { orders: any[] }, id: string) {
    const order = state.orders.find((item) => item.id === id);
    if (!order) throw new Error(`missing order ${id}`);
    return order;
  }
  function stockOf(state: { stocks: any[] }, itemId: string, warehouseId = "wh_fg") {
    return state.stocks.find((item) => item.itemId === itemId && item.warehouseId === warehouseId);
  }

  function beginCase(id: string, title: string, goal: string, precondition: string): CaseDoc {
    return { id, title, goal, precondition, steps: [], conclusion: "", passed: true };
  }

  function step(
    c: CaseDoc,
    actor: string,
    role: string,
    action: string,
    detail: string,
    result: string,
    ok = true,
  ) {
    c.steps.push({ no: c.steps.length + 1, actor, role, action, detail, result, ok });
    if (!ok) c.passed = false;
  }

  function run(c: CaseDoc, actor: string, role: string, action: string, detail: string, fn: () => any) {
    try {
      const res = fn();
      step(c, actor, role, action, detail, "成功", true);
      return res;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      step(c, actor, role, action, detail, `失败：${message}`, false);
      throw error;
    }
  }

  /** 仅测试环境补库存，不写入案例步骤（正式业务由三楼先确认配件） */
  function silent(fn: () => any) {
    return fn();
  }

  function ensureParts(nipple: number, cap: number) {
    silent(() => {
      perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: nipple });
      perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: cap });
    });
  }

  function expectFail(
    c: CaseDoc,
    actor: string,
    role: string,
    action: string,
    detail: string,
    fn: () => void,
    includes: string,
  ) {
    try {
      fn();
      step(c, actor, role, action, detail, `未拦截（期望含「${includes}」）`, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const ok = message.includes(includes);
      step(c, actor, role, action, detail, ok ? `已拦截：${message}` : `拦截文案不符：${message}`, ok);
    }
  }

  function finish(c: CaseDoc, conclusion: string, order?: any) {
    c.conclusion = conclusion;
    if (order) {
      c.orderNo = order.orderNo;
      c.finalStatus = statusLabel(order.status);
      c.shipProgress = shipProgressText(order);
    }
    cases.push(c);
  }

  // ========== 场景 A：成品有库存 → 直接占用，不管配件 ==========
  {
    const c = beginCase(
      "A",
      "成品有库存直接占用发货",
      "业务提交到三楼后，包装见成品库存够则直接占用安排，无需分配配件、无需一楼排单，再发货。",
      "成品仓粉色有库存；本场景故意不补配件，证明占用不依赖配件齐套。",
    );
    // 故意不 ensureParts：有成品库存时不应卡配件
    let res = run(c, sales.name, "业务", "提交销售单到三楼", "客户「案例A贸易」，粉色 4 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例A贸易",
        contact: "案例A 13800000001",
        address: "义乌案例路 A 号",
        orderDate: today,
        remark: "案例A：有库存直接占用",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 4, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    step(c, "系统", "—", "订单到达三楼", order.orderNo, `状态=${statusLabel(order.status)}`, order.status === "pending_schedule");
    step(c, pack.name, "包装", "查看成品库存", "粉色可用足够", "有库存，无需分配配件", true);
    res = run(c, pack.name, "包装", "直接占用成品库存", "占用 4，生产 0；不分配配件", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 4, qtyToProduce: 0 }],
      }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "安排完成", order.orderNo, `状态=${statusLabel(order.status)}，可发货`, order.status === "ready_to_deliver");
    step(c, "系统", "—", "未分配配件", "partIssues", `条数=${(order.partIssues || []).length}`, !(order.partIssues || []).length);
    res = run(c, sales.name, "业务", "申请发货", "粉色 4 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 4 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, `有成品库存则直接占用发货，不看配件。进度 ${shipProgressText(order)}。`, order);
  }

  // ========== 场景 A2：部分成品库存 → 默认按短差；实产高于短差按实产 ==========
  {
    const c = beginCase(
      "A2",
      "部分成品库存：短差不计整单；实产高于短差按实产扣配件",
      "要货 20、成品可用 12 → 默认短差 8；若实产填 12，配件按 12 箱计（多做 4 箱也扣配件），不是 20 箱全额。",
      "粉色成品可用凑出 12；配件够。",
    );
    ensureParts(5000, 5000);
    silent(() => {
      const st = getState(wh.id, "warehouse")!;
      const row = stockOf(st, "v_ab_pink", "wh_fg");
      const avail = (row?.onHand || 0) - (row?.reserved || 0);
      const delta = 12 - avail;
      if (delta !== 0) {
        perform(wh.id, "warehouse", "stock.adjust", {
          itemType: "variant",
          itemId: "v_ab_pink",
          warehouseId: "wh_fg",
          delta,
          reason: "案例A2备 12 箱成品",
        });
      }
    });
    let res = run(c, sales.name, "业务", "开单提交", "粉色 20 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例A2短差与实产",
        contact: "案例A2 13800000022",
        address: "义乌案例路 A2 号",
        orderDate: today,
        remark: "案例A2：20 要货 / 12 库存 / 实产 12",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 20, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    const lineId = order.lines[0].id;
    const beforeNipple = stockOf(getState(machine.id, "machine")!, "part_nipple", "wh_pt")?.onHand ?? 0;
    res = run(c, pack.name, "包装", "先按短差分配", "未填实产 → 8 箱份", () =>
      perform(pack.id, "packaging", "schedule.allocate", { orderId }),
    );
    order = orderOf(res.state, orderId);
    const issuedOf = (o: any, partId: string) =>
      (o.partIssues || []).filter((item: any) => item.partId === partId).reduce((sum: number, item: any) => sum + item.qty, 0);
    let issued = issuedOf(order, "part_nipple");
    step(c, "系统", "—", "短差配件", "奶嘴", `已分配=${issued}（期望 ${8 * 120}）`, issued === 8 * 120);
    res = run(c, pack.name, "包装", "按实产12再分配", "短差8要做12，补多做4箱配件", () =>
      perform(pack.id, "packaging", "schedule.allocate", {
        orderId,
        lines: [{ lineId, qtyToProduce: 12 }],
      }),
    );
    order = orderOf(res.state, orderId);
    issued = issuedOf(order, "part_nipple");
    const expectPieces = 12 * 120;
    step(c, "系统", "—", "实产配件合计", "奶嘴", `已分配=${issued}（期望 ${expectPieces}）`, issued === expectPieces);
    const afterNipple = stockOf(getState(machine.id, "machine")!, "part_nipple", "wh_pt")?.onHand ?? 0;
    step(
      c,
      "系统",
      "—",
      "配件库存扣减",
      "奶嘴",
      `扣减=${beforeNipple - afterNipple}`,
      beforeNipple - afterNipple === expectPieces,
    );
    // 撤回分配，避免占住后续案例的成品/配件库存
    silent(() => perform(pack.id, "packaging", "schedule.deallocate", { orderId }));
    finish(c, `短差先扣 8 箱份；实产 12 时再补 4 箱份，合计曾达 ${issued}，不是整单 20。`, order);
  }

  // ========== 场景 B：配件齐，但成品不够 → 仍不用一楼排单，三楼直接安排包装 ==========
  {
    const c = beginCase(
      "B",
      "配件齐全但成品不足，三楼直接安排包装",
      "业务提交到三楼；包装确认配件已齐（不排一楼），直接安排包装生产；仓库入库后再发货。",
      "蓝色成品库存为 0；配件库存已够。",
    );
    ensureParts(600, 600);
    let res = run(c, sales.name, "业务", "提交销售单到三楼", "客户「案例B工厂」，蓝色 3 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例B工厂",
        contact: "案例B 13800000002",
        address: "义乌案例路 B 号",
        orderDate: today,
        remark: "案例B：配件齐，成品需包装",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 3, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    step(c, "系统", "—", "订单到达三楼", order.orderNo, `状态=${statusLabel(order.status)}`, order.status === "pending_schedule");
    step(c, pack.name, "包装", "确认配件是否齐全", "蓝色 3 箱所需配件", "配件已齐，无需一楼排单", true);
    run(c, pack.name, "包装", "分配配件", order.orderNo, () =>
      perform(pack.id, "packaging", "schedule.allocate", { orderId }),
    );
    res = run(c, pack.name, "包装", "直接安排包装生产", "占用 0，生产 3", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 0, qtyToProduce: 3 }],
      }),
    );
    order = orderOf(res.state, orderId);
    const inbound = res.state.inbounds.find((i: any) => i.orderId === orderId && i.status === "pending" && i.source === "pack")!;
    step(c, "系统", "—", "生成包装待入库", inbound?.ticketNo || "无", `本单份额=${inbound?.lines?.[0]?.forOrderQty ?? 0}`, !!inbound && inbound.lines[0].forOrderQty === 3);
    res = run(c, wh.name, "仓库", "确认包装入库", inbound.ticketNo, () =>
      perform(wh.id, "warehouse", "inbound.confirm", { id: inbound.id }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "进入本单池", "蓝色", `本单池=${order.lines[0].orderPool}`, order.lines[0].orderPool === 3);
    res = run(c, sales.name, "业务", "申请发货", "蓝色 3 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 3 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, `配件齐则不排一楼；三楼直接安排包装，入库后发货。进度 ${shipProgressText(order)}。`, order);
  }

  // ========== 场景 C：配件不齐 → 三楼先排一楼，补齐后安排包装入库再发货（与浏览器实测一致） ==========
  {
    const c = beginCase(
      "C",
      "配件不齐，三楼排一楼补料后再安排",
      "业务提交后三楼确认配件不足，先排一楼生产入库；配件齐后再分配、安排包装；仓库确认成品入库后发货。",
      "蓝色成品库存为 0；配件库存不足，需一楼补料。",
    );
    // 造缺：把奶嘴/瓶盖清零，模拟「排单页·还需一楼」
    silent(() => {
      const st = getState(machine.id, "machine")!;
      for (const partId of ["part_nipple", "part_cap"] as const) {
        const row = stockOf(st, partId, "wh_pt");
        const onHand = row?.onHand ?? 0;
        if (onHand > 0) {
          perform(machine.id, "machine", "stock.adjust", {
            itemType: "part",
            itemId: partId,
            warehouseId: "wh_pt",
            delta: -onHand,
            reason: "案例C造缺",
          });
        }
      }
    });

    let res = run(c, sales.name, "业务", "提交销售单到三楼", "客户「案例C商行」，蓝色 2 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例C商行",
        contact: "案例C 13800000003",
        address: "义乌案例路 C 号",
        orderDate: today,
        remark: "案例C：配件不足需一楼",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    step(c, "系统", "—", "订单到达三楼", order.orderNo, `状态=${statusLabel(order.status)}`, order.status === "pending_schedule");
    step(c, pack.name, "包装", "确认配件是否齐全", "排单页·还需一楼", "配件不足，需一楼排单补料", true);

    // 2 箱×120 件 = 240，按缺口交给一楼
    const need = 240;
    res = run(c, pack.name, "包装", "安排一楼生产", `奶嘴/瓶盖各 ${need}，确认交给一楼`, () =>
      perform(pack.id, "packaging", "schedule.save", {
        note: `案例C补料 ${order.orderNo}`,
        release: true,
        lines: [
          { partId: "part_nipple", qty: need },
          { partId: "part_cap", qty: need },
        ],
      }),
    );
    const scheduleId = res.result!.id as string;
    const scheduleNo = res.state.schedules.find((s: any) => s.id === scheduleId)?.scheduleNo;

    res = run(c, machine.name, "生产部", "待生产确认", scheduleNo || scheduleId, () =>
      perform(machine.id, "machine", "partwo.confirm", { scheduleId }),
    );
    const woId = res.result!.woId as string;
    const wo = res.state.workOrders.find((w: any) => w.id === woId)!;

    run(c, machine.name, "生产部", "配件入库", `奶嘴/瓶盖各 ${need}`, () => {
      perform(machine.id, "machine", "part.report", { partId: "part_nipple", qty: need, scheduleId, woId });
      return perform(machine.id, "machine", "part.report", { partId: "part_cap", qty: need, scheduleId, woId });
    });

    step(c, pack.name, "包装", "再次确认配件", "一楼入库后·销售单页可分配", "配件已齐，可以分配", true);
    run(c, pack.name, "包装", "分配配件", order.orderNo, () =>
      perform(pack.id, "packaging", "schedule.allocate", { orderId }),
    );
    res = run(c, pack.name, "包装", "安排包装", "占用 0，生产 2", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 0, qtyToProduce: 2 }],
      }),
    );
    order = orderOf(res.state, orderId);
    const inbound = res.state.inbounds.find((i: any) => i.orderId === orderId && i.status === "pending" && i.source === "pack")!;
    step(c, "系统", "—", "生成包装待入库", inbound?.ticketNo || "无", `本单份额=${inbound?.lines?.[0]?.forOrderQty ?? 0}`, !!inbound && inbound.lines[0].forOrderQty === 2);
    res = run(c, wh.name, "仓库", "确认包装入库", inbound.ticketNo, () =>
      perform(wh.id, "warehouse", "inbound.confirm", { id: inbound.id }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "进入本单池", "蓝色", `本单池=${order.lines[0].orderPool}`, order.lines[0].orderPool === 2);
    res = run(c, sales.name, "业务", "申请发货", "蓝色 2 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 2 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(
      c,
      `配件不齐才排一楼；补齐后三楼分配并安排包装，仓库入库后再发货。生产单 ${wo.woNo}，销售单 ${order.orderNo}。进度 ${shipProgressText(order)}。`,
      order,
    );
  }

  // ========== 场景 D：部分发货 ==========
  {
    const c = beginCase(
      "D",
      "部分发货（先发已占用，后发本单池）",
      "业务提交到三楼；包装确认配件齐后直接安排（粉占用、蓝包装）；先发已就绪部分，入库后再发其余。",
      "粉色有库存；蓝色需包装；配件已齐。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "粉 3 + 蓝 2", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例D客户",
        contact: "案例D 13800000004",
        address: "义乌案例路 D 号",
        orderDate: today,
        remark: "案例D：部分发货",
        lines: [
          { productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 3, unitPrice: 2.8, warehouseId: "wh_fg" },
          { productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" },
        ],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    const linePink = order.lines.find((l: any) => l.variantId === "v_ab_pink")!;
    const lineBlue = order.lines.find((l: any) => l.variantId === "v_ab_blue")!;
    ensureParts(800, 800);
    step(c, pack.name, "包装", "确认配件是否齐全", "粉+蓝合计需求", "配件已齐，无需一楼排单", true);
    run(c, pack.name, "包装", "分配配件", order.orderNo, () =>
      perform(pack.id, "packaging", "schedule.allocate", { orderId }),
    );
    res = run(c, pack.name, "包装", "直接安排包装", "粉占用3；蓝生产2", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [
          { lineId: linePink.id, qtyFromStock: 3, qtyToProduce: 0 },
          { lineId: lineBlue.id, qtyFromStock: 0, qtyToProduce: 2 },
        ],
      }),
    );
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "先申请粉色发货", "3 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: linePink.id, qty: 3 }] }),
    );
    let ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认粉色出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "部分发货检查", shipProgressText(order), `状态=${statusLabel(order.status)}`, order.status === "partial_delivered" && shipProgressText(order) === "已送 3/5 箱");

    const inbound = res.state.inbounds.find((i: any) => i.orderId === orderId && i.status === "pending" && i.source === "pack")!;
    res = run(c, wh.name, "仓库", "确认蓝色入库", inbound.ticketNo, () =>
      perform(wh.id, "warehouse", "inbound.confirm", { id: inbound.id }),
    );
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "再申请蓝色发货", "2 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: lineBlue.id, qty: 2 }] }),
    );
    ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认蓝色出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, `分两次发货完成。中间进度为「已送 3/5 箱」，最终 ${shipProgressText(order)}。`, order);
  }

  // ========== 场景 E：包装驳回 + 仓库驳回 ==========
  {
    const c = beginCase(
      "E",
      "包装驳回改单 / 仓库驳回发货",
      "包装可驳回待排单；仓库可驳回发货申请，业务可改后重提。",
      "新建待排单后执行驳回链路。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "粉色 1 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例E客户",
        contact: "案例E 13800000005",
        address: "义乌案例路 E 号",
        orderDate: today,
        remark: "案例E：驳回",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    res = run(c, pack.name, "包装", "驳回排单", "原因：颜色请改为绿色", () =>
      perform(pack.id, "packaging", "schedule.reject", { orderId, reason: "颜色请改为绿色" }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "驳回后状态", order.orderNo, statusLabel(order.status), order.status === "schedule_rejected");

    res = run(c, sales.name, "业务", "改单再提交", "改为绿色 1 箱", () =>
      perform(sales.id, "sales", "order.save", {
        id: orderId,
        submit: true,
        customerName: "案例E客户",
        contact: "案例E 13800000005",
        address: "义乌案例路 E 号",
        orderDate: today,
        remark: "案例E：已改色",
        lines: [{ id: order.lines[0].id, productId: "p_ab8005", variantId: "v_ab_green", boxCount: 1, unitPrice: 2.6, warehouseId: "wh_fg" }],
      }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "再提交状态", order.orderNo, statusLabel(order.status), order.status === "pending_schedule");

    ensureParts(300, 300);
    step(c, pack.name, "包装", "确认配件齐全并直接安排", "占用绿色 1 箱", "配件已齐，无需一楼排单", true);
    run(c, pack.name, "包装", "分配并占用", "占用 1", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 1, qtyToProduce: 0 }],
      });
    });
    order = orderOf(getState(sales.id, "sales")!, orderId);
    res = run(c, sales.name, "业务", "申请发货", "1 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 1 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "驳回发货", "原因：地址不详", () =>
      perform(wh.id, "warehouse", "outbound.reject", { id: ck.id, reason: "地址不详" }),
    );
    step(c, "系统", "—", "发货申请状态", ck.ticketNo, outLabel(res.state.outbounds.find((o: any) => o.id === ck.id)!.status), res.state.outbounds.find((o: any) => o.id === ck.id)!.status === "rejected");

    res = run(c, sales.name, "业务", "再次申请发货", "1 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 1 }] }),
    );
    const ck2 = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck2.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck2.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, "包装驳回→改单；仓库驳回→再申请，均可走通并最终发货。", order);
  }

  // ========== 场景 F：取消未发货订单 ==========
  {
    const c = beginCase(
      "F",
      "取消未发货订单并释放占用",
      "已占用但未送货的订单删除后，占用减少，订单从列表移除。",
      "先占用库存再取消。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "粉色 1 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例F客户",
        contact: "案例F 13800000006",
        address: "义乌案例路 F 号",
        orderDate: today,
        lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    ensureParts(300, 300);
    step(c, pack.name, "包装", "确认配件齐全并直接安排", "粉色 1 箱", "配件已齐，无需一楼排单", true);
    res = run(c, pack.name, "包装", "分配并占用", "占用 1", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 1, qtyToProduce: 0 }],
      });
    });
    const reservedBefore = stockOf(res.state, "v_ab_pink")!.reserved;
    step(c, "系统", "—", "取消前占用", "粉色", `reserved=${reservedBefore}`, reservedBefore >= 1);
    res = run(c, sales.name, "业务", "删除订单", "原因：客户取消", () =>
      perform(sales.id, "sales", "order.cancel", { id: orderId, reason: "客户取消" }),
    );
    const gone = !res.state.orders.find((o: any) => o.id === orderId);
    const reservedAfter = stockOf(getState(wh.id, "warehouse")!, "v_ab_pink")!.reserved;
    step(c, "系统", "—", "删除后检查", order.orderNo, `订单已删除=${gone}，占用 ${reservedBefore}→${reservedAfter}`, gone && reservedAfter < reservedBefore);
    finish(c, gone ? `订单 ${order.orderNo} 已删除，占用已释放。` : "删除失败", undefined);
    c.orderNo = order.orderNo;
    c.finalStatus = "已删除";
  }

  // ========== 场景 G：超出发货拦截 ==========
  {
    const c = beginCase(
      "G",
      "超出发货数量拦截",
      "申请箱数超过还可送时系统拒绝创建申请。",
      "先备齐 2 箱可出数量。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "蓝色 2 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例G客户",
        contact: "案例G 13800000007",
        address: "义乌案例路 G 号",
        orderDate: today,
        lines: [{ productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    ensureParts(400, 400);
    step(c, pack.name, "包装", "确认配件齐全并直接安排", "蓝色 2 箱", "配件已齐，无需一楼排单", true);
    res = run(c, pack.name, "包装", "分配并包装", "占用 0，生产 2", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 0, qtyToProduce: 2 }],
      });
    });
    const inboundG = res.state.inbounds.find((i: any) => i.orderId === orderId && i.status === "pending" && i.source === "pack")!;
    res = run(c, wh.name, "仓库", "确认入库", inboundG.ticketNo, () =>
      perform(wh.id, "warehouse", "inbound.confirm", { id: inboundG.id }),
    );
    order = orderOf(res.state, orderId);
    expectFail(
      c,
      sales.name,
      "业务",
      "申请超发",
      "申请 5 箱（需求仅 2）",
      () =>
        perform(sales.id, "sales", "outbound.request", {
          orderId,
          lines: [{ lineId: order.lines[0].id, qty: 5 }],
        }),
      "还可送",
    );
    res = run(c, sales.name, "业务", "按可送数量申请", "2 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 2 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, "超发被拦截；按还可送数量申请后可正常出库。", order);
  }

  // ========== 场景 H：收款关单 ==========
  {
    const c = beginCase(
      "H",
      "全部发货后收款并关闭",
      "发齐后登记收款（不超过未收），再关闭订单。",
      "使用场景 G 之后再建一单并走完发货，或独立完整小单。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "绿色 1 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例H客户",
        contact: "案例H 13800000008",
        address: "义乌案例路 H 号",
        orderDate: today,
        lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 1, unitPrice: 2.6, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    ensureParts(300, 300);
    step(c, pack.name, "包装", "确认配件齐全并直接安排", "绿色 1 箱", "配件已齐，无需一楼排单", true);
    res = run(c, pack.name, "包装", "分配并占用", "占用 1", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 1, qtyToProduce: 0 }],
      });
    });
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "申请发货", "1 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 1 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    const amount = orderAmount(order);
    res = run(c, sales.name, "业务", "登记收款", `金额 ${amount}，现金`, () =>
      perform(sales.id, "sales", "receipt.create", {
        orderId,
        amount,
        account: "现金",
        payDate: today,
        remark: "案例H结清",
      }),
    );
    const receiptNo = res.result?.receiptNo || "";
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "已收金额", receiptNo, `paid=${paidAmountOf(order)}`, Math.abs(paidAmountOf(order) - amount) < 0.01);
    res = run(c, sales.name, "业务", "关闭订单", order.orderNo, () =>
      perform(sales.id, "sales", "order.close", { id: orderId }),
    );
    order = orderOf(res.state, orderId);
    finish(c, `收款单 ${receiptNo}，订单已关闭。`, order);
  }

  // ========== 场景 I：外购纯库存 ==========
  {
    const c = beginCase(
      "I",
      "外购成品纯库存发货（无 BOM）",
      "产品标为外购后，可不关联配件，直接占用库存发货。",
      "将 ST-300 设为外购；黄色有库存。",
    );
    const st = getState(admin.id, "admin")!.products.find((p: any) => p.id === "p_st300")!;
    run(c, admin.name, "管理员", "产品改为外购", "ST-300 source=buy", () =>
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
      }),
    );
    let res = run(c, sales.name, "业务", "开单提交", "ST-300 黄色 5 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例I客户",
        contact: "案例I 13800000009",
        address: "义乌案例路 I 号",
        orderDate: today,
        lines: [{ productId: "p_st300", variantId: "v_st_yellow", boxCount: 5, unitPrice: 3, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    res = run(c, pack.name, "包装", "安排占用", "占用 5，无需分配配件", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 5, qtyToProduce: 0 }],
      }),
    );
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "申请发货", "5 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 5 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, "外购品无需 BOM/分配即可纯占用发货。", order);
  }

  // ========== 场景 J：撤回发货申请 ==========
  {
    const c = beginCase(
      "J",
      "销售撤回发货申请",
      "申请未确认前业务可撤回；撤回不扣库存，占用仍在。",
      "先占用 1 箱绿色。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "绿色 1 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例J客户",
        contact: "案例J 13800000010",
        address: "义乌案例路 J 号",
        orderDate: today,
        lines: [{ productId: "p_ab8005", variantId: "v_ab_green", boxCount: 1, unitPrice: 2.6, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    ensureParts(300, 300);
    step(c, pack.name, "包装", "确认配件齐全并直接安排", "绿色 1 箱", "配件已齐，无需一楼排单", true);
    res = run(c, pack.name, "包装", "分配并占用", "占用 1", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 1, qtyToProduce: 0 }],
      });
    });
    order = orderOf(res.state, orderId);
    const reservedBefore = stockOf(res.state, "v_ab_green")!.reserved;
    res = run(c, sales.name, "业务", "申请发货", "1 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 1 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, sales.name, "业务", "撤回申请", ck.ticketNo, () =>
      perform(sales.id, "sales", "outbound.cancel", { id: ck.id }),
    );
    const cancelled = res.state.outbounds.find((o: any) => o.id === ck.id)!;
    const reservedAfter = stockOf(res.state, "v_ab_green")!.reserved;
    step(
      c,
      "系统",
      "—",
      "撤回后检查",
      ck.ticketNo,
      `状态=${outLabel(cancelled.status)}，占用仍为 ${reservedAfter}（撤回前 ${reservedBefore}）`,
      cancelled.status === "cancelled" && reservedAfter === reservedBefore,
    );
    finish(c, "撤回成功且未扣库存；占用保持，可再次申请。", orderOf(res.state, orderId));
  }

  // ========== 场景 K：权限边界 ==========
  {
    const c = beginCase(
      "K",
      "跨部门权限拦截",
      "验证销售不能排单、一楼不能确认成品入库、仓库不能分配配件、包装不能确认出库。",
      "任意一张待排单即可触发拦截测试。",
    );
    const res = perform(sales.id, "sales", "order.save", {
      submit: true,
      customerName: "案例K客户",
      contact: "案例K",
      address: "义乌",
      orderDate: today,
      lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" }],
    });
    const orderId = res.result!.id;
    const order = orderOf(res.state, orderId);
    expectFail(c, sales.name, "业务", "尝试排单", order.orderNo, () => perform(sales.id, "sales", "schedule.confirm", { orderId, lines: [] }), "只有产品包装");
    expectFail(c, machine.name, "生产部", "尝试确认成品入库", "假入库单", () => perform(machine.id, "machine", "inbound.confirm", { id: "x" }), "仓库");
    expectFail(c, wh.name, "仓库", "尝试分配配件", order.orderNo, () => perform(wh.id, "warehouse", "schedule.allocate", { orderId }), "包装");
    expectFail(c, pack.name, "包装", "尝试确认出库", "假出库单", () => perform(pack.id, "packaging", "outbound.confirm", { id: "x" }), "仓库");
    expectFail(c, sales.name, "业务", "尝试再排单", order.orderNo, () => perform(sales.id, "sales", "schedule.request", { id: orderId }), "停用");
    finish(c, "跨岗与再排单均按设计拦截。", order);
  }

  // ========== 场景 L：退货（占用回仓 / 归自由） ==========
  {
    const c = beginCase(
      "L",
      "退货：继续占用本单 / 归入自由库存",
      "已送货后退货：hold 保持占用便于补发；free 冲减已送并回公共库存。",
      "先发齐 2 箱粉色，再登记两笔退货。",
    );
    let res = run(c, sales.name, "业务", "开单提交", "ST-300 黄色 2 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例L客户",
        contact: "案例L 13800000012",
        address: "义乌案例路 L 号",
        orderDate: today,
        lines: [{ productId: "p_st300", variantId: "v_st_yellow", boxCount: 2, unitPrice: 3, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    res = run(c, pack.name, "包装", "安排占用", "外购占用 2（场景I已标外购）", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: order.lines[0].id, qtyFromStock: 2, qtyToProduce: 0 }],
      }),
    );
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "申请发货", "2 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId: order.lines[0].id, qty: 2 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    const lineId = order.lines[0].id;
    res = run(c, wh.name, "仓库", "退货·继续占用", "1 箱 hold", () =>
      perform(wh.id, "warehouse", "outbound.return", {
        orderId,
        lines: [{ lineId, qty: 1, disposition: "hold" }],
        note: "案例L破损少发补",
      }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "hold 后退货检查", "黄色", `已送=${order.lines[0].deliveredQty}，占用剩余=${order.lines[0].reservedRemaining}`, order.lines[0].deliveredQty === 1 && order.lines[0].reservedRemaining >= 1);

    res = run(c, wh.name, "仓库", "退货·归自由库存", "1 箱 free", () =>
      perform(wh.id, "warehouse", "outbound.return", {
        orderId,
        lines: [{ lineId, qty: 1, disposition: "free" }],
        note: "案例L客户不要了",
      }),
    );
    order = orderOf(res.state, orderId);
    step(c, "系统", "—", "free 后检查", "黄色", `已送=${order.lines[0].deliveredQty}`, order.lines[0].deliveredQty === 0);
    expectFail(
      c,
      sales.name,
      "业务",
      "销售尝试登记退货",
      "应被拒",
      () =>
        perform(sales.id, "sales", "outbound.return", {
          orderId,
          lines: [{ lineId, qty: 1, disposition: "free" }],
          note: "越权",
        }),
      "仓库",
    );
    finish(c, "hold/free 退货规则正确；销售不能登记退货。", order);
  }

  // ========== 场景 M：已安排后业务新增产品行（加货） ==========
  {
    const c = beginCase(
      "M",
      "已安排后业务新增产品行加货",
      "订单已占用发货后，业务仍可新增产品行；包装对新行分配安排，再入库发货。",
      "粉色有库存；配件够；先安排原行再加蓝色行。",
    );
    ensureParts(500, 500);
    let res = run(c, sales.name, "业务", "开单提交", "粉色 1 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例M加货",
        contact: "案例M 13800000013",
        address: "义乌案例路 M 号",
        orderDate: today,
        remark: "案例M：加行",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    const pinkId = order.lines[0].id;
    run(c, pack.name, "包装", "分配并占用粉色", "占用 1", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId: pinkId, qtyFromStock: 1, qtyToProduce: 0 }],
      });
    });
    order = orderOf(getState(sales.id, "sales")!, orderId);
    const issuesBefore = (order.partIssues || []).map((item: any) => ({ partId: item.partId, qty: item.qty }));

    res = run(c, sales.name, "业务", "加货：新增蓝色行", "原粉 1 + 蓝 2", () =>
      perform(sales.id, "sales", "order.save", {
        id: orderId,
        customerName: "案例M加货",
        contact: "案例M 13800000013",
        address: "义乌案例路 M 号",
        orderDate: today,
        remark: "案例M：已加蓝",
        lines: [
          { id: pinkId, productId: "p_ab8005", variantId: "v_ab_pink", boxCount: 1, unitPrice: 2.8, warehouseId: "wh_fg" },
          { productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" },
        ],
      }),
    );
    order = orderOf(res.state, orderId);
    const blue = order.lines.find((line: any) => line.variantId === "v_ab_blue");
    step(c, "系统", "—", "加行后检查", "行数与粉色分配保留", `行数=${order.lines.length}`, order.lines.length === 2 && !!blue);
    step(
      c,
      "系统",
      "—",
      "原配件分配未撤回",
      "partIssues",
      `条数=${(order.partIssues || []).length}`,
      JSON.stringify((order.partIssues || []).map((item: any) => ({ partId: item.partId, qty: item.qty }))) === JSON.stringify(issuesBefore),
    );

    run(c, pack.name, "包装", "分配并安排蓝色", "粉 0/0，蓝生产 2", () => {
      perform(pack.id, "packaging", "schedule.allocate", { orderId });
      return perform(pack.id, "packaging", "schedule.add", {
        orderId,
        lines: [
          { lineId: pinkId, qtyFromStock: 0, qtyToProduce: 0 },
          { lineId: blue!.id, qtyFromStock: 0, qtyToProduce: 2 },
        ],
      });
    });
    order = orderOf(getState(sales.id, "sales")!, orderId);
    const inboundTicket = getState(wh.id, "warehouse")!.inbounds.find(
      (i: any) => i.orderId === orderId && i.status === "pending" && i.source === "pack",
    )!;
    res = run(c, wh.name, "仓库", "确认蓝色入库", inboundTicket.ticketNo, () =>
      perform(wh.id, "warehouse", "inbound.confirm", { id: inboundTicket.id }),
    );
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "申请发货", "粉 1 + 蓝 2", () =>
      perform(sales.id, "sales", "outbound.request", {
        orderId,
        lines: [
          { lineId: pinkId, qty: 1 },
          { lineId: blue!.id, qty: 2 },
        ],
      }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, `加行后走通。最终 ${shipProgressText(order)}。`, order);
  }

  // ========== 场景 N：已分配后业务改小箱数（不重分配、不改入库） ==========
  {
    const c = beginCase(
      "N",
      "已分配后改小箱数不重分配",
      "配件已分配并安排后，业务可改小箱数；不触发重分配、不改待入库；仓库按新箱数申请出库。",
      "蓝色成品 0；配件够；先安排生产 3 箱再改成 2 箱。",
    );
    ensureParts(500, 500);
    let res = run(c, sales.name, "业务", "开单提交", "蓝色 3 箱", () =>
      perform(sales.id, "sales", "order.save", {
        submit: true,
        customerName: "案例N减货",
        contact: "案例N 13800000014",
        address: "义乌案例路 N 号",
        orderDate: today,
        remark: "案例N：减箱",
        lines: [{ productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 3, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    const orderId = res.result!.id;
    let order = orderOf(res.state, orderId);
    const lineId = order.lines[0].id;

    run(c, pack.name, "包装", "分配配件", "齐套", () =>
      perform(pack.id, "packaging", "schedule.allocate", { orderId }),
    );
    expectFail(
      c,
      pack.name,
      "包装",
      "已分配后尝试驳回",
      "应被拒",
      () => perform(pack.id, "packaging", "schedule.reject", { orderId, reason: "想减货" }),
      "已分配配件",
    );
    run(c, pack.name, "包装", "安排包装", "生产 3", () =>
      perform(pack.id, "packaging", "schedule.confirm", {
        orderId,
        lines: [{ lineId, qtyFromStock: 0, qtyToProduce: 3 }],
      }),
    );
    order = orderOf(getState(sales.id, "sales")!, orderId);

    const inboundBefore = getState(wh.id, "warehouse")!.inbounds.find(
      (i: any) => i.orderId === orderId && i.status === "pending" && i.source === "pack",
    )!;
    const forOrderBefore = inboundBefore.lines[0].forOrderQty;
    const issuesBefore = JSON.stringify(order.partIssues || []);

    res = run(c, sales.name, "业务", "改小箱数为 2", "不重分配", () =>
      perform(sales.id, "sales", "order.save", {
        id: orderId,
        customerName: "案例N减货",
        contact: "案例N 13800000014",
        address: "义乌案例路 N 号",
        orderDate: today,
        remark: "案例N：已减为 2",
        lines: [{ id: lineId, productId: "p_ab8005", variantId: "v_ab_blue", boxCount: 2, unitPrice: 2.8, warehouseId: "wh_fg" }],
      }),
    );
    order = orderOf(res.state, orderId);
    const inboundAfter = getState(wh.id, "warehouse")!.inbounds.find((i: any) => i.id === inboundBefore.id)!;
    step(c, "系统", "—", "箱数已改", "蓝色", `箱数=${order.lines[0].boxCount}`, order.lines[0].boxCount === 2);
    step(
      c,
      "系统",
      "—",
      "待入库未改",
      inboundBefore.ticketNo,
      `本单份额=${inboundAfter.lines[0].forOrderQty}`,
      inboundAfter.status === "pending" && inboundAfter.lines[0].forOrderQty === forOrderBefore,
    );
    step(c, "系统", "—", "配件分配未撤回", "partIssues", "仍保留", JSON.stringify(order.partIssues || []) === issuesBefore);

    res = run(c, wh.name, "仓库", "确认包装入库", inboundAfter.ticketNo, () =>
      perform(wh.id, "warehouse", "inbound.confirm", { id: inboundAfter.id }),
    );
    order = orderOf(res.state, orderId);
    res = run(c, sales.name, "业务", "按新箱数申请发货", "2 箱", () =>
      perform(sales.id, "sales", "outbound.request", { orderId, lines: [{ lineId, qty: 2 }] }),
    );
    const ck = res.state.outbounds.find((o: any) => o.orderId === orderId && o.status === "requested")!;
    res = run(c, wh.name, "仓库", "按申请确认出库", ck.ticketNo, () =>
      perform(wh.id, "warehouse", "outbound.confirm", { id: ck.id }),
    );
    order = orderOf(res.state, orderId);
    finish(c, `已分配后改小箱数不 unwind；按申请出库。进度 ${shipProgressText(order)}。`, order);
  }

  const outDir = path.join(process.cwd(), "docs", "cases");
  fs.mkdirSync(outDir, { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    note: "临时库模拟，未改动 data/factory.db；未修改用户手册。主流程已用浏览器实账号（黄佳驿/杨家勇/李玉龙/张文彬）走通校验。",
    summary: {
      total: cases.length,
      passed: cases.filter((item) => item.passed).length,
      failed: cases.filter((item) => !item.passed).length,
    },
    cases,
  };
  const jsonPath = path.join(outDir, "scenario-cases.json");
  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), "utf8");

  console.log(`\n=== 案例模拟汇总 ===`);
  for (const item of cases) {
    const mark = item.passed ? "PASS" : "FAIL";
    console.log(`${mark}  ${item.id}. ${item.title}  (${item.steps.length} 步)  ${item.orderNo || ""}`);
  }
  console.log(`\n写入 ${jsonPath}`);
  console.log(`通过 ${payload.summary.passed} / ${payload.summary.total}`);

  closeSqlite();
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
  if (payload.summary.failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
