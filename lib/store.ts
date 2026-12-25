import fs from "fs";
import path from "path";
import { createHash, randomBytes } from "crypto";
import {
  isOrderUnfinished,
  lineShippable,
  lineUncovered,
  openForOrderQty,
  ORDER_STATUS_LABEL,
  salesCanEditOrder,
  shanghaiDay,
  shanghaiStamp,
  shipProgressText,
} from "./format";
import { hashPassword, isHashedPassword, verifyPassword } from "./password";
import { cartonVolumeM3 } from "./carton-volume";
import { expandLineBomNeeds, isMixColor, normalizeMixColors } from "./mix-color";
import { salesOrderStamp } from "./order-list-stamp";
import { validThemeChoice } from "./holiday";

function nextPartSku(db: DB) {
  let max = 0;
  for (const part of db.parts) {
    const match = String(part.sku || "")
      .trim()
      .match(/^PJ-(\d+)$/i);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `PJ-${max + 1}`;
}

/** 开单混装新增颜色时，给物料关联的同名配件档案补齐分色（库存 0），避免排单看不到 */
function ensureBomPartColors(db: DB, user: Actor, product: Product, colors: string[]) {
  const wanted = normalizeMixColors(colors);
  if (!wanted.length || !product.bom?.length) return [] as string[];
  const familyNames = new Set<string>();
  for (const link of product.bom) {
    if (!(link.qty > 0)) continue;
    const template = db.parts.find((item) => item.id === link.partId);
    if (template?.name) familyNames.add(template.name);
  }
  if (!familyNames.size) return [] as string[];
  const partsWh = db.warehouses.find((item) => item.kind === "parts");
  if (!partsWh) throw new BizError("请先配置配件仓库");
  const created: string[] = [];
  for (const name of familyNames) {
    const siblings = db.parts.filter((item) => item.name === name);
    if (!siblings.length) continue;
    const sample = siblings[0];
    for (const color of wanted) {
      if (siblings.some((item) => item.spec === color)) continue;
      const sku = nextPartSku(db);
      const part = {
        id: uid("pt"),
        name,
        sku,
        spec: color,
        unit: sample.unit || "个",
        warehouseId: sample.warehouseId || partsWh.id,
        stockLower: sample.stockLower || 0,
        remark: `开单混装自动补色（${user.name}）`,
        image: sample.image || "",
      };
      db.parts.unshift(part);
      siblings.push(part);
      created.push(`${name} ${color}`);
    }
  }
  return created;
}
import { issuedCoveredForProduct, linePartsNeedBoxes, scheduleAccepted } from "./schedule-doc";
import {
  jsonFallbackPath,
  loadSnapshot,
  migrateFromJsonIfNeeded,
  saveSnapshot,
  useJsonFallback,
} from "./db-sqlite";
import type {
  DB,
  GoodsReturn,
  GoodsReturnLine,
  InboundLine,
  InboundTicket,
  LedgerEntry,
  OrderLine,
  OutboundTicket,
  Part,
  PartIssue,
  PartSchedule,
  Product,
  ProductPart,
  PublicState,
  ReturnDisposition,
  Role,
  SalesOrder,
  StockRow,
  User,
  Variant,
  Warehouse,
  WorkOrder,
} from "./types";

export const SCHEMA = 1;

export class BizError extends Error {}

type Actor = User & { activeRole: Role };

function jsonDbPath() {
  return jsonFallbackPath();
}

function uid(prefix: string) {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

function nowIso() {
  return new Date().toISOString();
}

function saveJsonFile(db: DB) {
  const file = jsonDbPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, file);
}

function save(db: DB) {
  if (useJsonFallback()) {
    saveJsonFile(db);
    return;
  }
  saveSnapshot(db);
}

export function readDb(): DB {
  return load();
}

function loadJsonFile(): DB | null {
  const file = jsonDbPath();
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as DB;
    if (parsed && parsed.version === SCHEMA) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

function migratePlainPasswords(db: DB) {
  let changed = false;
  for (const user of db.users) {
    if (!user.password || isHashedPassword(user.password)) continue;
    user.password = hashPassword(user.password);
    changed = true;
  }
  return changed;
}

/** 账号改名后，历史单据上的制单人/申请人姓名跟着当前账号走 */
function syncUserDisplayNames(db: DB, userId: string, name: string) {
  let changed = false;
  for (const order of db.orders) {
    if (order.creatorId !== userId || order.creatorName === name) continue;
    order.creatorName = name;
    changed = true;
  }
  for (const receipt of db.receipts || []) {
    if (receipt.creatorId !== userId || receipt.creatorName === name) continue;
    receipt.creatorName = name;
    changed = true;
  }
  for (const row of db.returns || []) {
    if (row.creatorId !== userId || row.creatorName === name) continue;
    row.creatorName = name;
    changed = true;
  }
  for (const ticket of db.outbounds) {
    if (ticket.requestedBy === userId && ticket.requestedByName !== name) {
      ticket.requestedByName = name;
      changed = true;
    }
    if (ticket.confirmedBy === userId && ticket.confirmedByName !== name) {
      ticket.confirmedByName = name;
      changed = true;
    }
  }
  return changed;
}

function refreshAllDisplayNames(db: DB) {
  let changed = false;
  for (const user of db.users) {
    if (syncUserDisplayNames(db, user.id, user.name)) changed = true;
  }
  return changed;
}

function normalizeDb(db: DB) {
  ensureReceipts(db);
  ensureReturns(db);
  let changed = migratePlainPasswords(db);
  // 已停用「再排单」：清掉历史待确认标记
  for (const order of db.orders) {
    if (!order.reschedule) continue;
    order.reschedule = false;
    changed = true;
  }
  // 关闭订单功能已停用：历史已关闭单回到全部发货
  for (const order of db.orders) {
    if (order.status !== "closed") continue;
    order.status = "fully_delivered";
    changed = true;
  }
  if (refreshAllDisplayNames(db)) changed = true;
  if (!db.themeChoice || !validThemeChoice(db.themeChoice)) {
    db.themeChoice = "auto";
    changed = true;
  }
  if (changed) save(db);
  return db;
}

export function readThemeChoice() {
  const choice = readDb().themeChoice || "auto";
  return validThemeChoice(choice) ? choice : "auto";
}

function saveThemeChoice(db: DB, user: Actor, payload: Record<string, any>) {
  if (user.activeRole !== "admin") throw new BizError("只有管理员可以设置节日主题");
  const choice = text(payload.choice) || "auto";
  if (!validThemeChoice(choice)) throw new BizError("没有这个节日主题");
  db.themeChoice = choice;
  return { choice };
}

function load(): DB {
  if (useJsonFallback()) {
    const fromJson = loadJsonFile();
    if (fromJson) return normalizeDb(fromJson);
    const db = seed();
    save(db);
    return db;
  }

  const fromSqlite = loadSnapshot(SCHEMA);
  if (fromSqlite) return normalizeDb(fromSqlite);

  const migrated = migrateFromJsonIfNeeded(SCHEMA);
  if (migrated) return normalizeDb(migrated);

  const fromJson = loadJsonFile();
  if (fromJson) {
    normalizeDb(fromJson);
    saveSnapshot(fromJson);
    return fromJson;
  }

  const db = seed();
  save(db);
  return db;
}

function int(value: unknown, label: string) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new BizError(`${label}须为整数`);
  return n;
}

function price(value: unknown, label: string) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n)) throw new BizError(`${label}不正确`);
  return Math.round(n * 100) / 100;
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function dayString(value: unknown, label: string, required: boolean) {
  const s = text(value);
  if (!s && !required) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BizError(`${label}格式应为 YYYY-MM-DD`);
  return s;
}

function allow(role: Role, roles: Role[]) {
  return role === "admin" || roles.includes(role);
}

function peekNextNo(db: DB, kind: "YZ" | "SC" | "RK" | "CK" | "PD" | "SK" | "TH") {
  const day = shanghaiStamp();
  const n = ((db.seq[kind] && db.seq[kind][day]) || 0) + 1;
  return `${kind}${day}${String(n).padStart(4, "0")}`;
}

function nextNo(db: DB, kind: "YZ" | "SC" | "RK" | "CK" | "PD" | "SK" | "TH") {
  const day = shanghaiStamp();
  if (!db.seq[kind]) db.seq[kind] = {};
  const n = (db.seq[kind][day] || 0) + 1;
  db.seq[kind][day] = n;
  return `${kind}${day}${String(n).padStart(4, "0")}`;
}

function ensureReceipts(db: DB) {
  if (!Array.isArray(db.receipts)) db.receipts = [];
}

function ensureReturns(db: DB) {
  if (!Array.isArray(db.returns)) db.returns = [];
}

function syncOrderPaidAmount(db: DB, orderId: string) {
  const order = db.orders.find((item) => item.id === orderId);
  if (!order) return;
  const sum = (db.receipts || [])
    .filter((item) => item.orderId === orderId)
    .reduce((total, item) => total + item.amount, 0);
  order.paidAmount = Math.round(sum * 100) / 100;
  order.updatedAt = nowIso();
}

function createReceipt(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有业务部可以登记收款");
  ensureReceipts(db);
  const order = mustOrder(db, String(payload.orderId || ""));
  assertSalesOwnsOrder(user, order);
  if (order.status === "cancelled") throw new BizError("已取消的订单不能收款");
  const amount = price(payload.amount, "收款金额");
  if (amount <= 0) throw new BizError("收款金额必须大于 0");
  const contract = Math.round(order.lines.reduce((sum, line) => sum + line.boxCount * line.packQty * line.unitPrice, 0) * 100) / 100;
  const paid = order.paidAmount || 0;
  const unpaid = Math.round((contract - paid) * 100) / 100;
  if (amount > unpaid + 0.001) throw new BizError(`收款不能超过未收金额 ${unpaid.toFixed(2)} 元`);
  const payDate = dayString(payload.payDate, "收款日期", true);
  const account = text(payload.account) || "现金";
  const remark = text(payload.remark);
  const receipt = {
    id: uid("rc"),
    receiptNo: nextNo(db, "SK"),
    orderId: order.id,
    orderNo: order.orderNo,
    customerName: order.customerName,
    payDate,
    amount,
    account,
    remark,
    creatorId: user.id,
    creatorName: user.name,
    createdAt: nowIso(),
  };
  db.receipts.unshift(receipt);
  syncOrderPaidAmount(db, order.id);
  pushEvent(order, user.name, "收款", `${receipt.receiptNo} 收款 ${amount} 元（${account}）`);
  notify(
    db,
    ["sales"],
    "收款登记",
    `${user.name}：${order.orderNo} ${order.customerName} 收款 ${amount} 元，单号 ${receipt.receiptNo}。`,
    `/orders/${order.id}`,
  );
  return { id: receipt.id, receiptNo: receipt.receiptNo };
}

function deleteReceipt(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有业务部可以删除收款");
  ensureReceipts(db);
  const idx = db.receipts.findIndex((item) => item.id === id);
  if (idx < 0) throw new BizError("收款单不存在");
  const receipt = db.receipts[idx];
  const order = db.orders.find((item) => item.id === receipt.orderId);
  if (order) assertSalesOwnsOrder(user, order);
  db.receipts.splice(idx, 1);
  syncOrderPaidAmount(db, receipt.orderId);
  if (order) {
    pushEvent(order, user.name, "删除收款", `删除 ${receipt.receiptNo}，金额 ${receipt.amount} 元`);
  }
  return { id };
}

function notify(db: DB, roles: Role[], title: string, body: string, href: string) {
  db.notifications.unshift({
    id: uid("n"),
    roles,
    title,
    body,
    href,
    createdAt: nowIso(),
    readBy: [],
  });
}

function pushEvent(order: SalesOrder, actor: string, action: string, detail: string) {
  order.events.unshift({ at: nowIso(), actor, action, detail });
  order.updatedAt = nowIso();
}

function mustOrder(db: DB, id: string) {
  const order = db.orders.find((item) => item.id === id);
  if (!order) throw new BizError("销售单不存在");
  return order;
}

/** 业务身份只能操作自己制单的销售单（管理员/其他部门不受限） */
function assertSalesOwnsOrder(user: Actor, order: SalesOrder) {
  if (user.activeRole === "sales" && order.creatorId !== user.id) {
    throw new BizError("只能操作自己的销售单");
  }
}

function mustWo(db: DB, id: string) {
  const wo = db.workOrders.find((item) => item.id === id);
  if (!wo) throw new BizError("生产单不存在");
  return wo;
}

function mustInbound(db: DB, id: string) {
  const ticket = db.inbounds.find((item) => item.id === id);
  if (!ticket) throw new BizError("入库单不存在");
  return ticket;
}

function mustOutbound(db: DB, id: string) {
  const ticket = db.outbounds.find((item) => item.id === id);
  if (!ticket) throw new BizError("出库单不存在");
  return ticket;
}

function getStock(db: DB, itemType: "variant" | "part", itemId: string, warehouseId: string, productId?: string) {
  let row = db.stocks.find((item) => item.itemType === itemType && item.itemId === itemId && item.warehouseId === warehouseId);
  if (!row) {
    row = { id: uid("s"), itemType, itemId, productId, warehouseId, onHand: 0, reserved: 0 };
    db.stocks.push(row);
  }
  return row;
}

function ledger(db: DB, entry: Omit<LedgerEntry, "id" | "at">) {
  db.ledger.unshift({ id: uid("g"), at: nowIso(), ...entry });
}

function warehouseOf(db: DB, id: string) {
  const wh = db.warehouses.find((item) => item.id === id);
  if (!wh) throw new BizError("仓库不存在");
  return wh;
}

function upsertCustomer(db: DB, name: string, address: string, contact: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new BizError("请填写客户名称");
  let customer = db.customers.find((item) => item.name === trimmed);
  if (!customer) {
    customer = { id: uid("c"), name: trimmed, address: address.trim(), contact: contact.trim() };
    db.customers.push(customer);
  } else {
    // 已有档案只补空字段，避免一名业务改写其他人共用客户资料
    if (!customer.address && address.trim()) customer.address = address.trim();
    if (!customer.contact && contact.trim()) customer.contact = contact.trim();
  }
  return customer;
}

/** 把历史订单里的客户补进档案，并回填 customerId */
function syncCustomersFromOrders(db: DB) {
  let created = 0;
  for (const order of db.orders) {
    const name = (order.customerName || "").trim();
    if (!name) continue;
    const before = db.customers.length;
    const customer = upsertCustomer(db, name, order.address || "", order.contact || "");
    if (db.customers.length > before) created += 1;
    if (!order.customerId) order.customerId = customer.id;
  }
  return { created, total: db.customers.length };
}

function saveCustomer(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有业务部可以维护客户档案");
  const name = text(payload.name);
  if (!name) throw new BizError("请填写客户名称");
  const address = text(payload.address);
  const contact = text(payload.contact);
  const id = String(payload.id || "");
  if (id) {
    const customer = db.customers.find((item) => item.id === id);
    if (!customer) throw new BizError("客户不存在");
    const clash = db.customers.find((item) => item.name === name && item.id !== id);
    if (clash) throw new BizError(`客户名称「${name}」已存在`);
    customer.name = name;
    customer.address = address;
    customer.contact = contact;
    for (const order of db.orders) {
      if (order.customerId !== id) continue;
      // 业务员改名只同步自己的单，避免牵连他人订单客户名
      if (user.activeRole === "sales" && order.creatorId !== user.id) continue;
      order.customerName = name;
    }
    return { id: customer.id };
  }
  if (db.customers.some((item) => item.name === name)) throw new BizError(`客户名称「${name}」已存在`);
  const customer = { id: uid("c"), name, address, contact };
  db.customers.push(customer);
  return { id: customer.id };
}

function deleteCustomer(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有业务部可以删除客户档案");
  const idx = db.customers.findIndex((item) => item.id === id);
  if (idx < 0) throw new BizError("客户不存在");
  const customer = db.customers[idx];
  const linked = db.orders.filter((order) => order.customerId === id || order.customerName === customer.name);
  if (linked.some((order) => isOrderUnfinished(order))) {
    throw new BizError("该客户还有未完结订单，不能删除档案");
  }
  db.customers.splice(idx, 1);
  return { id };
}

function syncDeliveryStatus(order: SalesOrder) {
  if (["draft", "pending_schedule", "schedule_rejected", "cancelled", "in_production"].includes(order.status)) return;
  const sent = order.lines.reduce((sum, line) => sum + line.deliveredQty, 0);
  if (sent <= 0) return;
  const short = order.lines.some((line) => line.deliveredQty < line.boxCount);
  if (short) {
    order.status = "partial_delivered";
    return;
  }
  // 箱数改小后已送已盖住需求，或原部分交付已送满：标全部发货（不自动撤回占用/本单池）
  if (!order.awaitingInbound) order.status = "fully_delivered";
}

/** 待仓库确认的包装入库（本单份额），算作已覆盖，避免再排单重复安排 */
function pendingPackForOrder(db: DB, orderId: string, lineId: string) {
  let qty = 0;
  for (const ticket of db.inbounds) {
    if (ticket.orderId !== orderId || ticket.source !== "pack") continue;
    if (ticket.status !== "pending" && ticket.status !== "partial") continue;
    for (const row of ticket.lines) {
      if (row.orderLineId !== lineId) continue;
      const planned = row.forOrderQty || 0;
      const got = row.actualForOrder ?? (ticket.status === "pending" ? 0 : planned);
      qty += Math.max(0, planned - got);
    }
  }
  return qty;
}

function lineGap(db: DB, order: SalesOrder, line: OrderLine) {
  const open = openForOrderQty(db.workOrders, order.id, line.id) + pendingPackForOrder(db, order.id, line.id);
  return lineUncovered(line, open);
}

function orderGap(db: DB, order: SalesOrder) {
  return order.lines.reduce((sum, line) => sum + lineGap(db, order, line), 0);
}

function lineMoved(line: OrderLine) {
  return line.qtyFromStock > 0 || line.qtyToProduce > 0 || line.reservedRemaining > 0 || line.orderPool > 0 || line.deliveredQty > 0 || line.producedQty > 0 || line.receivedForOrder > 0 || line.receivedExcess > 0;
}

function blankLine(partial: Partial<OrderLine> & Pick<OrderLine, "id" | "productId" | "variantId" | "productName" | "sku" | "color" | "packQty" | "boxCount" | "unitPrice" | "weight" | "outerSize" | "warehouseId">): OrderLine {
  return {
    remark: "",
    qtyFromStock: 0,
    qtyToProduce: 0,
    reservedRemaining: 0,
    orderPool: 0,
    deliveredQty: 0,
    producedQty: 0,
    receivedForOrder: 0,
    receivedExcess: 0,
    ...partial,
  };
}

function saveOrder(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以新建或编辑订单");
  const rawLines = payload.lines;
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw new BizError("请至少添加一行产品");

  let order: SalesOrder;
  const prior = new Map<string, OrderLine>();
  if (payload.id) {
    order = mustOrder(db, String(payload.id));
    assertSalesOwnsOrder(user, order);
    if (!salesCanEditOrder(order.status)) {
      throw new BizError("订单已进入包装阶段，不能再修改");
    }
    for (const line of order.lines) prior.set(line.id, line);
  } else {
    order = {
      id: uid("o"),
      orderNo: nextNo(db, "YZ"),
      customerId: "",
      customerName: "",
      contact: "",
      address: "",
      orderDate: shanghaiDay(),
      planDate: "",
      status: "draft",
      awaitingInbound: false,
      shortageNote: "",
      remark: "",
      creatorId: user.id,
      creatorName: user.name,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      lines: [],
      partIssues: [],
      events: [],
    };
    db.orders.unshift(order);
    pushEvent(order, user.name, "创建", "创建销售单");
  }

  const customer = upsertCustomer(db, text(payload.customerName), text(payload.address), text(payload.contact));
  order.customerId = customer.id;
  order.customerName = customer.name;
  order.contact = text(payload.contact);
  order.address = text(payload.address) || customer.address;
  order.orderDate = dayString(payload.orderDate, "销售日期", true);
  order.planDate = dayString(payload.planDate, "计划收货日期", false);
  order.remark = text(payload.remark);
  const kept = new Set<string>();
  order.lines = rawLines.map((raw: Record<string, any>) => {
    const product = db.products.find((item) => item.id === raw.productId);
    if (!product) throw new BizError("产品不存在");
    const variant = product.variants.find((item) => item.id === raw.variantId);
    if (!variant) throw new BizError(`请为 ${product.name} 选择颜色`);
    const boxCount = int(raw.boxCount, "总箱数");
    if (boxCount <= 0) throw new BizError("总箱数必须大于 0");
    const old = prior.get(text(raw.id));
    const packQty = int(raw.packQty ?? old?.packQty ?? variant.packQty, "每箱数量");
    if (packQty <= 0) throw new BizError("每箱数量必须大于 0");
    const unitPrice = price(raw.unitPrice ?? variant.salePrice, "单价");
    if (unitPrice < 0) throw new BizError("单价不能为负");
    const warehouseId = String(raw.warehouseId || product.warehouseId);
    const wh = warehouseOf(db, warehouseId);
    if (wh.kind !== "finished") throw new BizError("销售单请选择成品仓库");
    let mixColors: string[] | undefined;
    if (isMixColor(variant.color)) {
      const fromNames = normalizeMixColors(raw.mixColors);
      const fromLegacy = normalizeMixColors(
        Array.isArray(raw.mixVariantIds)
          ? raw.mixVariantIds.map((id: unknown) => product.variants.find((item) => item.id === String(id || ""))?.color || "")
          : [],
      );
      const unique = fromNames.length ? fromNames : fromLegacy;
      if (unique.length < 2) throw new BizError(`${product.name} 混装请至少勾选 2 种组成颜色`);
      mixColors = unique;
    }
    if (old && lineMoved(old)) {
      if (old.productId !== product.id || old.variantId !== variant.id || old.warehouseId !== warehouseId) {
        throw new BizError(`${old.color} 已经排单或送货，不能改产品、颜色或仓库`);
      }
      const oldNames = normalizeMixColors(
        old.mixColors?.length
          ? old.mixColors
          : (old.mixVariantIds || []).map((id) => product.variants.find((item) => item.id === id)?.color || ""),
      );
      const nextMix = [...(mixColors || [])].sort().join(",");
      if (oldNames.length && [...oldNames].sort().join(",") !== nextMix) {
        throw new BizError(`${old.color} 已经排单或送货，不能改混装组成色`);
      }
      // 已分配/入库后仍可改小箱数：下限只卡已送；不自动重分配、不改待入库/占用/本单池
      if (boxCount < old.deliveredQty) {
        throw new BizError(`${old.color} 箱数不能少于已送 ${old.deliveredQty} 箱`);
      }
      // 排单后仍允许业务改单价（开单时档案价可能为 0）；已收款不能把合同金额改到已收以下
      kept.add(old.id);
      const keptSize = text(raw.outerSize) || old.outerSize || variant.outerSize;
      if (!variant.outerSize && cartonVolumeM3(keptSize)) variant.outerSize = keptSize;
      return blankLine({
        ...old,
        boxCount,
        packQty,
        unitPrice,
        remark: text(raw.remark),
        outerSize: keptSize,
        mixColors: old.mixColors?.length ? old.mixColors : mixColors || oldNames,
      });
    }
    // 允许已排单后新增产品行（加货）；新行走后续分配/安排
    const outerSize = text(raw.outerSize) || variant.outerSize;
    if (!variant.outerSize && cartonVolumeM3(outerSize)) variant.outerSize = outerSize;
    return blankLine({
      id: text(raw.id) || uid("l"),
      productId: product.id,
      variantId: variant.id,
      productName: product.name,
      sku: product.sku,
      color: variant.color,
      mixColors,
      packQty,
      boxCount,
      unitPrice,
      weight: variant.weight,
      outerSize,
      warehouseId,
      remark: text(raw.remark),
    });
  });
  for (const old of prior.values()) {
    if (lineMoved(old) && !kept.has(old.id)) throw new BizError(`${old.color} 已经有占用或送货，不能删除`);
  }
  const contract = Math.round(order.lines.reduce((sum, line) => sum + line.boxCount * line.packQty * line.unitPrice, 0) * 100) / 100;
  const paid = Math.round((Number(order.paidAmount) || 0) * 100) / 100;
  if (contract + 0.001 < paid) {
    throw new BizError(`改价后合同金额 ${contract.toFixed(2)} 元不能低于已收款 ${paid.toFixed(2)} 元`);
  }
  const before = order.status;
  syncDeliveryStatus(order);
  if (order.reschedule && orderGap(db, order) <= 0) order.reschedule = false;
  pushEvent(order, user.name, "保存", before === order.status ? "保存订单明细" : `保存订单明细，状态改为${order.status === "partial_delivered" ? "部分交付" : "全部交付"}`);
  return order;
}

/** 包装：按销售单混装组成色，给物料关联的同名配件补齐档案分色 */
function ensureOrderMixPartColors(db: DB, user: Actor, orderId: string) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以补齐配件颜色");
  const order = mustOrder(db, orderId);
  const created: string[] = [];
  for (const line of order.lines) {
    const colors = normalizeMixColors(line.mixColors);
    if (colors.length < 2) continue;
    const product = db.products.find((item) => item.id === line.productId);
    if (!product) continue;
    if (!(product.bom || []).some((link) => link.qty > 0)) {
      throw new BizError(`${product.name || line.productName} 还没有关联物料，请先到产品物料管理关联配件`);
    }
    created.push(...ensureBomPartColors(db, user, product, colors));
  }
  const unique = [...new Set(created)];
  if (!unique.length) throw new BizError("配件档案已有这些组成色，无需再补");
  pushEvent(order, user.name, "补配件色", `按本单混装组成色写入配件档案：${unique.join("、")}`);
  return { created: unique };
}

function submitOrder(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以提交订单");
  const order = mustOrder(db, id);
  assertSalesOwnsOrder(user, order);
  if (order.status !== "draft" && order.status !== "schedule_rejected") throw new BizError("当前状态不能提交");
  if (order.lines.length === 0) throw new BizError("请至少添加一行产品");
  order.status = "pending_schedule";
  order.submittedAt = nowIso();
  order.rejectedReason = "";
  pushEvent(order, user.name, "提交", "提交给产品包装排单");
  notify(db, ["packaging", "sales"], "待三楼处理", `${order.orderNo} ${order.customerName} 已提交，请包装安排。`, `/orders/${order.id}`);
  return order;
}

function cancelOrder(db: DB, user: Actor, id: string, reason: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以取消订单");
  const why = text(reason);
  if (!why) throw new BizError("请填写取消原因");
  const order = mustOrder(db, id);
  assertSalesOwnsOrder(user, order);
  // 已入库可删；已送货、已结束不可删
  if (["partial_delivered", "fully_delivered", "closed", "cancelled"].includes(order.status)) {
    throw new BizError("已送货或已结束的订单不能删除");
  }
  if (order.lines.some((line) => line.deliveredQty > 0)) {
    throw new BizError("已送货的订单不能删除");
  }
  if (db.outbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "shipped")) {
    throw new BizError("已送货的订单不能删除");
  }

  for (const issue of order.partIssues || []) {
    if (issue.qty <= 0) continue;
    const stock = getStock(db, "part", issue.partId, issue.warehouseId);
    stock.onHand += issue.qty;
    ledger(db, {
      type: "inbound",
      itemType: "part",
      itemId: issue.partId,
      warehouseId: issue.warehouseId,
      deltaOnHand: issue.qty,
      deltaReserved: 0,
      refType: "order",
      refId: order.id,
      actor: user.name,
      note: `${order.orderNo} 删除，配件退回 ${issue.name} ${issue.qty}${issue.unit}`,
    });
  }
  order.partIssues = [];
  order.partMakes = [];

  for (const line of order.lines) {
    if (line.reservedRemaining > 0) {
      const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
      stock.reserved -= line.reservedRemaining;
      if (stock.reserved < 0) stock.reserved = 0;
      ledger(db, {
        type: "release",
        itemType: "variant",
        itemId: line.variantId,
        warehouseId: line.warehouseId,
        deltaOnHand: 0,
        deltaReserved: -line.reservedRemaining,
        refType: "order",
        refId: order.id,
        actor: user.name,
        note: `${order.orderNo} 删除，释放 ${line.color} 占用 ${line.reservedRemaining} 箱`,
      });
      line.reservedRemaining = 0;
    }
    // 本单池原先不在公共库存：删除时退回公共库存，避免成品凭空消失
    if (line.orderPool > 0) {
      const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
      stock.onHand += line.orderPool;
      ledger(db, {
        type: "inbound",
        itemType: "variant",
        itemId: line.variantId,
        warehouseId: line.warehouseId,
        deltaOnHand: line.orderPool,
        deltaReserved: 0,
        refType: "order",
        refId: order.id,
        actor: user.name,
        note: `${order.orderNo} 删除，本单池退回公共库存 ${line.color} ${line.orderPool} 箱`,
      });
      line.orderPool = 0;
    }
    // 超额入库进了公共库存，需扣回
    if (line.receivedExcess > 0) {
      const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
      const avail = stock.onHand - stock.reserved;
      if (avail < line.receivedExcess) {
        throw new BizError(`${line.sku} ${line.color} 公共库存可用只有 ${avail} 箱，无法扣回超额入库 ${line.receivedExcess} 箱，不能删除`);
      }
      stock.onHand -= line.receivedExcess;
      ledger(db, {
        type: "outbound",
        itemType: "variant",
        itemId: line.variantId,
        warehouseId: line.warehouseId,
        deltaOnHand: -line.receivedExcess,
        deltaReserved: 0,
        refType: "order",
        refId: order.id,
        actor: user.name,
        note: `${order.orderNo} 删除，扣回超额入库 ${line.color} ${line.receivedExcess} 箱`,
      });
      line.receivedExcess = 0;
    }
    line.receivedForOrder = 0;
    line.qtyFromStock = 0;
    line.qtyToProduce = 0;
    line.producedQty = 0;
  }

  db.workOrders = db.workOrders.filter((wo) => wo.orderId !== order.id);
  for (const ticket of db.inbounds) {
    if (ticket.orderId !== order.id) continue;
    if (ticket.status === "pending" || ticket.status === "confirmed" || ticket.status === "partial") {
      ticket.status = "rejected";
      ticket.reason = "订单删除";
      ticket.confirmedAt = nowIso();
      ticket.confirmedBy = user.name;
    }
  }
  for (const ticket of db.outbounds) {
    if (ticket.orderId === order.id && ticket.status === "requested") {
      ticket.status = "rejected";
      ticket.note = "订单删除";
      ticket.confirmedAt = nowIso();
      ticket.confirmedByName = user.name;
    }
  }
  db.orders = db.orders.filter((item) => item.id !== order.id);
  notify(db, ["packaging", "warehouse"], "订单取消", `${user.name}删除了 ${order.orderNo} ${order.customerName}：${why}。已入库记录已作废，配件/占用已退回。`, "/orders");
}

function issueScheduledParts(db: DB, user: Actor, order: SalesOrder, raw: unknown, append = false, actionNote = "排单出库") {
  const inputs = Array.isArray(raw) ? raw : [];
  const planned = new Map<string, number>();
  for (const input of inputs) {
    const partId = String(input?.partId || "");
    if (!partId) continue;
    const qty = int(input?.qty, "配件出库");
    if (qty === 0) continue;
    if (qty < 0) throw new BizError("配件出库数量不能为负");
    planned.set(partId, (planned.get(partId) || 0) + qty);
  }
  const issues: PartIssue[] = [];
  const names: string[] = [];
  for (const [partId, qty] of planned) {
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    const stock = getStock(db, "part", part.id, part.warehouseId);
    const avail = stock.onHand - stock.reserved;
    if (qty > avail) throw new BizError(`${part.name} 可用只有 ${avail}${part.unit}`);
    stock.onHand -= qty;
    ledger(db, {
      type: "outbound",
      itemType: "part",
      itemId: part.id,
      warehouseId: part.warehouseId,
      deltaOnHand: -qty,
      deltaReserved: 0,
      refType: "order",
      refId: order.id,
      actor: user.name,
      note: `${order.orderNo} ${actionNote} ${part.name} ${qty}${part.unit}`,
    });
    issues.push({
      id: uid("pi"),
      partId: part.id,
      sku: part.sku,
      name: part.name,
      unit: part.unit,
      warehouseId: part.warehouseId,
      qty,
    });
    names.push(`${part.name} ${qty}${part.unit}`);
  }
  order.partIssues = append ? [...(order.partIssues || []), ...issues] : issues;
  return names.join("，");
}

function savePartMakes(db: DB, order: SalesOrder, raw: unknown, append = false) {
  const inputs = Array.isArray(raw) ? raw : [];
  const makes: PartIssue[] = [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const partId = String(input?.partId || "");
    if (!partId) continue;
    const qty = int(input?.qty, "一楼待产");
    if (qty === 0) continue;
    if (qty < 0) throw new BizError("一楼待产数量不能为负");
    if (seen.has(partId)) throw new BizError("配件待产重复");
    seen.add(partId);
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    makes.push({
      id: uid("pm"),
      partId: part.id,
      sku: part.sku,
      name: part.name,
      unit: part.unit,
      warehouseId: part.warehouseId,
      qty,
    });
    names.push(`${part.name} ${qty}${part.unit}`);
  }
  if (!append) {
    order.partMakes = makes;
  } else {
    const merged = [...(order.partMakes || [])];
    for (const make of makes) {
      const found = merged.find((item) => item.partId === make.partId);
      if (found) found.qty += make.qty;
      else merged.push(make);
    }
    order.partMakes = merged;
  }
  return names.join("，");
}

function saveProductBom(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以关联配件");
  const product = db.products.find((item) => item.id === payload.productId);
  if (!product) throw new BizError("产品不存在");
  const items = Array.isArray(payload.items) ? payload.items : [];
  const bom: ProductPart[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const raw of items) {
    const partId = String(raw?.partId || "");
    if (!partId) continue;
    const qty = int(raw?.qty, "每个成品用量");
    if (qty <= 0) throw new BizError("每个成品用量必须大于 0");
    if (seenIds.has(partId)) throw new BizError("同一成品里配件不能重复");
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    if (seenNames.has(part.name)) throw new BizError(`同名配件「${part.name}」只需关联一次，颜色开单时自动匹配`);
    seenIds.add(partId);
    seenNames.add(part.name);
    bom.push({ partId, qty });
  }
  product.bom = bom;
  product.updatedAt = nowIso();
  return { id: product.id };
}

function schedulePieces(line: OrderLine, produce: number, _reschedule = false) {
  return Math.max(0, produce) * line.packQty;
}

function lineBomPiecesNeed(db: DB, line: OrderLine, pieces: number) {
  const product = db.products.find((item) => item.id === line.productId);
  return expandLineBomNeeds(line, product, db.parts, pieces);
}

function mergePartNeed(into: Map<string, number>, add: Map<string, number>) {
  for (const [partId, qty] of add) into.set(partId, (into.get(partId) || 0) + qty);
}

function issuedPartQty(order: SalesOrder, partId: string) {
  return (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
}

/** 解析分配/安排时传入的计划实产（按行） */
function plannedProduceMap(raw: unknown) {
  const map = new Map<string, number>();
  if (!Array.isArray(raw)) return map;
  for (const input of raw) {
    const lineId = String(input?.lineId || "");
    if (!lineId) continue;
    const qty = Number(input?.qtyToProduce);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    map.set(lineId, Math.floor(qty));
  }
  return map;
}

/** 按成品行计算还要分配的配件（只计包装实产箱，成品占用不计；实产可高于短差）；共用件按成品顺序归账 */
function allocatePlanForLines(db: DB, order: SalesOrder, lineIds: string[], plannedProduce?: Map<string, number>) {
  const selected = new Set(lineIds);
  const want = new Map<string, number>();
  const productIds: string[] = [];
  const seenProduct = new Set<string>();
  for (const line of order.lines) {
    if (!selected.has(line.id)) continue;
    const planned = plannedProduce?.get(line.id);
    const pieces = linePartsNeedBoxes(line, db.stocks, planned) * line.packQty;
    mergePartNeed(want, lineBomPiecesNeed(db, line, pieces));
    if (!seenProduct.has(line.productId)) {
      seenProduct.add(line.productId);
      productIds.push(line.productId);
    }
  }
  const toIssue = new Map<string, number>();
  for (const [partId, need] of want) {
    let covered = 0;
    for (const productId of productIds) {
      covered += issuedCoveredForProduct(order, productId, partId, { products: db.products, parts: db.parts, stocks: db.stocks });
    }
    const gap = Math.max(0, need - covered);
    if (gap > 0) toIssue.set(partId, gap);
  }
  return { want, toIssue };
}

/** 按当前实产补齐未分配配件（安排包装时短差之上的超额也要扣） */
function issuePartsForProduceGap(db: DB, user: Actor, order: SalesOrder, note: string) {
  const lineIds = order.lines.filter((line) => line.qtyToProduce > 0).map((line) => line.id);
  if (!lineIds.length) return "";
  const { toIssue } = allocatePlanForLines(db, order, lineIds);
  if (![...toIssue.values()].some((qty) => qty > 0)) return "";
  for (const [partId, qty] of toIssue) {
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    const avail = partAvail(db, part);
    if (avail < qty) {
      throw new BizError(
        `实产所需配件不足：${part.name} 还要 ${qty}${part.unit}，可用只有 ${avail}${part.unit}。请先备齐配件或减少实产箱数。`,
      );
    }
  }
  return issueScheduledParts(
    db,
    user,
    order,
    [...toIssue.entries()].map(([partId, qty]) => ({ partId, qty })),
    true,
    note,
  );
}

function productLinesReadyToAllocate(db: DB, order: SalesOrder, plannedProduce?: Map<string, number>) {
  const ready: { productId: string; lineIds: string[]; label: string }[] = [];
  const seen = new Set<string>();
  const availLeft = new Map<string, number>();
  for (const part of db.parts) availLeft.set(part.id, partAvail(db, part));

  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    const group = order.lines.filter((item) => item.productId === line.productId);
    const lineIds = group.map((item) => item.id);
    const { toIssue } = allocatePlanForLines(db, order, lineIds, plannedProduce);
    if (![...toIssue.values()].some((qty) => qty > 0)) continue;
    let ok = true;
    for (const [partId, qty] of toIssue) {
      if ((availLeft.get(partId) || 0) < qty) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const [partId, qty] of toIssue) availLeft.set(partId, (availLeft.get(partId) || 0) - qty);
    const product = db.products.find((item) => item.id === line.productId);
    ready.push({
      productId: line.productId,
      lineIds,
      label: product ? `${product.sku} ${product.name}` : line.sku,
    });
  }
  return ready;
}

function partAvail(db: DB, part: Part) {
  const stock = db.stocks.find((item) => item.itemType === "part" && item.itemId === part.id && item.warehouseId === part.warehouseId);
  return stock ? stock.onHand - stock.reserved : 0;
}

function rejectOverIssue(db: DB, raw: unknown) {
  const inputs = Array.isArray(raw) ? raw : [];
  for (const input of inputs) {
    const partId = String(input?.partId || "");
    const qty = Number(input?.qty || 0);
    if (!partId || qty <= 0) continue;
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    const avail = partAvail(db, part);
    if (qty > avail) throw new BizError(`${part.name} 可用只有 ${avail}${part.unit}`);
  }
}

function takePartsForPackaging(db: DB, _user: Actor, order: SalesOrder, _piecesByLine: Map<string, number>, _raw: unknown, _append: boolean) {
  // 仅「要生产包装」的箱数校验配件；纯占用成品库存不消耗配件，不要求分配齐
  const needs = new Map<string, number>();
  for (const line of order.lines) {
    if (line.qtyToProduce <= 0) continue;
    const product = db.products.find((item) => item.id === line.productId);
    if (product?.source === "buy") continue;
    mergePartNeed(needs, lineBomPiecesNeed(db, line, line.qtyToProduce * line.packQty));
  }
  if (!needs.size) return "";
  const shorts: string[] = [];
  const names: string[] = [];
  for (const [partId, need] of needs) {
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    const issued = issuedPartQty(order, partId);
    if (issued < need) shorts.push(`${part.name} 还差分配 ${need - issued}${part.unit}`);
    else names.push(`${part.name} ${need}${part.unit}`);
  }
  if (shorts.length) throw new BizError(`本轮要包装的成品配件还没分配齐。${shorts.join("，")}。单款齐了可先包装该款，其它行填 0；纯占用库存无需配件。`);
  return names.join("，");
}

function scheduleList(db: DB) {
  if (!db.schedules) db.schedules = [];
  return db.schedules;
}

function scheduleLines(db: DB, raw: unknown) {
  const inputs = Array.isArray(raw) ? raw : [];
  const lines: PartSchedule["lines"] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const partId = String(input?.partId || "");
    if (!partId) continue;
    const qty = int(input?.qty, "排单数量");
    if (qty <= 0) throw new BizError("排单数量必须大于 0");
    if (seen.has(partId)) throw new BizError("配件不能重复");
    seen.add(partId);
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    lines.push({
      id: uid("sl"),
      partId: part.id,
      sku: part.sku,
      name: part.name,
      spec: part.spec,
      unit: part.unit,
      warehouseId: part.warehouseId,
      qty,
    });
  }
  if (!lines.length) throw new BizError("请填写要排的配件数量");
  return lines;
}

function scheduleReceivedQty(db: DB, scheduleId: string, partId: string) {
  let sum = 0;
  for (const ticket of db.inbounds) {
    if (ticket.scheduleId !== scheduleId || ticket.source !== "part" || ticket.status === "rejected") continue;
    for (const line of ticket.lines) {
      if (line.itemId === partId) sum += line.actualForOrder ?? line.forOrderQty;
    }
  }
  return sum;
}

function scheduleAllIn(db: DB, schedule: PartSchedule) {
  return schedule.lines.length > 0 && schedule.lines.every((line) => scheduleReceivedQty(db, schedule.id, line.partId) >= line.qty);
}

function assertScheduleLinesCoverReceived(db: DB, scheduleId: string, lines: PartSchedule["lines"]) {
  for (const line of lines) {
    const got = scheduleReceivedQty(db, scheduleId, line.partId);
    if (line.qty < got) throw new BizError(`${line.name} 不能少于已入库 ${got}${line.unit}`);
  }
}

function savePartSchedule(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以排单");
  const lines = scheduleLines(db, payload.lines);
  const note = text(payload.note);
  let doc = payload.id ? scheduleList(db).find((item) => item.id === String(payload.id)) : undefined;
  if (payload.id && !doc) throw new BizError("排单不存在");
  if (doc && scheduleAccepted(db.workOrders, doc.id)) {
    throw new BizError("一楼已接单，不能再改排单");
  }
  if (!doc && payload.sourceOrderId && scheduleList(db).some((item) => item.sourceOrderId === String(payload.sourceOrderId))) {
    throw new BizError("这张订单已经排过单");
  }
  if (!doc) {
    doc = {
      id: uid("pd"),
      scheduleNo: nextNo(db, "PD"),
      scheduleDate: shanghaiStamp(),
      status: "draft",
      lines,
      note,
      sourceOrderId: String(payload.sourceOrderId || "") || undefined,
      creatorId: user.id,
      creatorName: user.name,
      createdAt: nowIso(),
    };
    scheduleList(db).unshift(doc);
  } else {
    assertScheduleLinesCoverReceived(db, doc.id, lines);
    doc.lines = lines;
    doc.note = note;
  }
  if (payload.release) releasePartSchedule(db, user, doc.id);
  return { id: doc.id, scheduleNo: doc.scheduleNo };
}

function releasePartSchedule(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以确认排单");
  const doc = scheduleList(db).find((item) => item.id === id);
  if (!doc) throw new BizError("排单不存在");
  if (doc.status === "released") throw new BizError("这张排单已经交给一楼");
  if (!doc.lines.length) throw new BizError("请填写要排的配件数量");
  doc.status = "released";
  doc.releasedAt = nowIso();
  doc.releasedBy = user.name;
  const brief = doc.lines.map((line) => `${line.name} ${line.qty}${line.unit}`).join("，");
  notify(db, ["machine"], "待生产", `${doc.scheduleNo} 已排单：${brief}。请一楼确认后入库。`, "/production/queue");
  return { id: doc.id };
}

/** 包装：一楼接单前可删除排单 */
function deletePartSchedule(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以删除排单");
  const idx = scheduleList(db).findIndex((item) => item.id === id);
  if (idx < 0) throw new BizError("排单不存在");
  const doc = scheduleList(db)[idx];
  if (scheduleAccepted(db.workOrders, doc.id)) throw new BizError("一楼已接单，不能删除排单");
  if (db.inbounds.some((ticket) => ticket.scheduleId === doc.id && ticket.source === "part" && ticket.status !== "rejected")) {
    throw new BizError("已有配件入库，不能删除排单");
  }
  for (const wo of db.workOrders) {
    if (wo.scheduleId !== doc.id || wo.status === "cancelled") continue;
    wo.status = "cancelled";
    wo.cancelledAt = nowIso();
  }
  scheduleList(db).splice(idx, 1);
  notify(db, ["machine", "packaging"], "排单已删除", `${user.name} 删除了 ${doc.scheduleNo}。`, "/schedule");
  return { id: doc.id, scheduleNo: doc.scheduleNo };
}

/** 冲回某生产单相关的配件入库（删除未完成生产单时用） */
function reversePartInboundsForWorkOrder(db: DB, user: Actor, wo: WorkOrder) {
  const tickets = db.inbounds.filter(
    (ticket) =>
      ticket.source === "part" &&
      ticket.status !== "rejected" &&
      (ticket.woId === wo.id || (!!wo.scheduleId && ticket.scheduleId === wo.scheduleId)),
  );
  for (const ticket of tickets) {
    for (const line of ticket.lines) {
      if (line.itemType !== "part") continue;
      const qty = line.actualForOrder ?? line.forOrderQty;
      if (qty <= 0) continue;
      const stock = getStock(db, "part", line.itemId, line.warehouseId);
      const avail = stock.onHand - stock.reserved;
      if (qty > avail) {
        throw new BizError(`${line.name} 可用库存不足，无法冲回入库后删除生产单`);
      }
      stock.onHand -= qty;
      ledger(db, {
        type: "adjust",
        itemType: "part",
        itemId: line.itemId,
        warehouseId: line.warehouseId,
        deltaOnHand: -qty,
        deltaReserved: 0,
        refType: "inbound",
        refId: ticket.id,
        actor: user.name,
        note: `${ticket.ticketNo} 删除生产单冲回 ${line.name} ${qty}${line.unit}`,
      });
      if (wo.orderId) {
        const order = db.orders.find((item) => item.id === wo.orderId);
        if (order) {
          const makes = order.partMakes || [];
          const existing = makes.find((item) => item.partId === line.itemId);
          if (existing) existing.qty += qty;
          else {
            const part = db.parts.find((item) => item.id === line.itemId);
            if (part) {
              makes.push({
                id: uid("pm"),
                partId: part.id,
                sku: part.sku,
                name: part.name,
                unit: part.unit,
                warehouseId: part.warehouseId,
                qty,
              });
            }
          }
          order.partMakes = makes;
        }
      }
    }
    ticket.status = "rejected";
    ticket.reason = `${user.name} 删除生产单 ${wo.woNo}，冲回入库`;
  }
}

/** 一楼：未完成前可改生产数量（改关联排单数量或订单待产） */
function updateWorkOrder(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以修改生产单");
  const wo = mustWo(db, String(payload.id || ""));
  if (wo.status === "completed") throw new BizError("已完成的生产单不能修改");
  if (wo.status === "cancelled") throw new BizError("已取消的生产单不能修改");
  const inputs = Array.isArray(payload.lines) ? payload.lines : [];
  if (!inputs.length) throw new BizError("请填写配件数量");
  if (wo.scheduleId) {
    const doc = scheduleList(db).find((item) => item.id === wo.scheduleId);
    if (!doc) throw new BizError("关联排单不存在");
    const byPart = new Map<string, number>();
    for (const input of inputs) {
      const partId = String(input?.partId || "");
      if (!partId) continue;
      const qty = int(input?.qty, "生产数量");
      if (qty <= 0) throw new BizError("生产数量必须大于 0");
      byPart.set(partId, qty);
    }
    if (!byPart.size) throw new BizError("请填写配件数量");
    const nextLines = doc.lines.map((line) => {
      const qty = byPart.has(line.partId) ? byPart.get(line.partId)! : line.qty;
      return { ...line, qty };
    });
    for (const [partId, qty] of byPart) {
      if (!doc.lines.some((line) => line.partId === partId)) {
        throw new BizError("只能改本单已有配件数量，不能新增配件");
      }
      void qty;
    }
    assertScheduleLinesCoverReceived(db, doc.id, nextLines);
    doc.lines = nextLines;
    if (payload.note !== undefined) doc.note = text(payload.note);
    notify(db, ["packaging", "machine"], "生产单已修改", `${user.name} 修改了 ${wo.woNo}（${doc.scheduleNo}）数量。`, `/schedule/${doc.id}`);
    return { id: wo.id, scheduleId: doc.id };
  }
  const order = mustOrder(db, wo.orderId);
  const makes = [...(order.partMakes || [])];
  for (const input of inputs) {
    const partId = String(input?.partId || "");
    if (!partId) continue;
    const qty = int(input?.qty, "生产数量");
    if (qty < 0) throw new BizError("生产数量不能为负");
    const row = makes.find((item) => item.partId === partId);
    if (!row) throw new BizError("只能改本单已有待产配件");
    row.qty = qty;
  }
  order.partMakes = makes.filter((item) => item.qty > 0);
  pushEvent(order, user.name, "修改生产", `${wo.woNo} 调整待产数量`);
  notify(db, ["packaging", "machine"], "生产单已修改", `${user.name} 修改了 ${wo.woNo} 待产数量。`, `/production/${wo.id}`);
  return { id: wo.id };
}

/** 一楼：未完成前可删除生产单（冲回已入配件库，排单回到待确认） */
function deleteWorkOrder(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以删除生产单");
  const wo = mustWo(db, id);
  if (wo.status === "completed") throw new BizError("已完成的生产单不能删除");
  if (wo.status === "cancelled") throw new BizError("生产单已取消");
  reversePartInboundsForWorkOrder(db, user, wo);
  wo.status = "cancelled";
  wo.cancelledAt = nowIso();
  const schedule = wo.scheduleId ? scheduleList(db).find((item) => item.id === wo.scheduleId) : undefined;
  if (schedule) {
    notify(
      db,
      ["packaging", "machine"],
      "生产单已删除",
      `${user.name} 删除了 ${wo.woNo}（${schedule.scheduleNo}），排单回到待生产。`,
      "/production/queue",
    );
  } else if (wo.orderId) {
    const order = db.orders.find((item) => item.id === wo.orderId);
    if (order) pushEvent(order, user.name, "删除生产", `删除 ${wo.woNo}`);
    notify(db, ["packaging", "machine"], "生产单已删除", `${user.name} 删除了 ${wo.woNo}。`, "/production/queue");
  }
  return { id: wo.id };
}

function allocateInboundParts(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以分配配件");
  const order = mustOrder(db, String(payload.orderId || ""));
  // 可带 lines:[{lineId,qtyToProduce}]：实产高于短差时按实产计配件
  const producePlan = plannedProduceMap(payload.lines);
  const planned = allocatePlanForLines(
    db,
    order,
    order.lines.map((line) => line.id),
    producePlan,
  ).want;
  const rawParts = Array.isArray(payload.parts) ? payload.parts : [];
  const singlePartId = String(payload.partId || "");

  // 配件明细里按行分配：parts:[{partId,qty}] 或 partId(+qty)
  if (rawParts.length || singlePartId) {
    const inputs = rawParts.length
      ? rawParts
      : [{ partId: singlePartId, qty: payload.qty }];
    const toIssue: { partId: string; qty: number }[] = [];
    for (const input of inputs) {
      const partId = String(input?.partId || "");
      if (!partId) continue;
      const part = db.parts.find((item) => item.id === partId);
      if (!part) throw new BizError("配件不存在");
      const need = planned.get(partId) || 0;
      if (need <= 0) throw new BizError(`${part.name} 不在本单配件需求里（成品可占用的箱不分配配件）`);
      const issued = issuedPartQty(order, partId);
      const left = Math.max(0, need - issued);
      if (left <= 0) throw new BizError(`${part.name} 已分配够本单需求`);
      const avail = partAvail(db, part);
      const rawQty = input?.qty;
      const qty =
        rawQty === undefined || rawQty === null || rawQty === ""
          ? Math.min(left, avail)
          : int(rawQty, "分配数量");
      if (qty <= 0) throw new BizError(`${part.name} 分配数量必须大于 0`);
      if (qty > left) throw new BizError(`${part.name} 本单还差 ${left}${part.unit}，不能分配 ${qty}${part.unit}`);
      if (qty > avail) throw new BizError(`${part.name} 可用只有 ${avail}${part.unit}`);
      toIssue.push({ partId, qty });
    }
    if (!toIssue.length) throw new BizError("请填写要分配的配件数量");
    const text = issueScheduledParts(db, user, order, toIssue, true, "分配出库");
    pushEvent(order, user.name, "分配配件", text);
    return { id: order.id, parts: toIssue.map((item) => item.partId).join(",") };
  }

  const productId = String(payload.productId || "");
  const rawLineIds = Array.isArray(payload.lineIds) ? payload.lineIds.map(String).filter(Boolean) : [];
  let lineIds = rawLineIds;
  let label = "";

  if (productId) {
    lineIds = order.lines.filter((line) => line.productId === productId).map((line) => line.id);
    const product = db.products.find((item) => item.id === productId);
    label = product ? `${product.sku} ${product.name}` : productId;
    if (!lineIds.length) throw new BizError("订单里没有这款产品");
  } else if (!lineIds.length) {
    const ready = productLinesReadyToAllocate(db, order, producePlan);
    if (!ready.length) {
      // 成品可全占用时无需配件：不算失败
      const none = allocatePlanForLines(
        db,
        order,
        order.lines.map((line) => line.id),
        producePlan,
      );
      if (![...none.toIssue.values()].some((qty) => qty > 0)) {
        pushEvent(order, user.name, "分配配件", "成品库存已够占用，无需分配配件");
        return { id: order.id, skipped: true };
      }
      const tip = [...none.toIssue.entries()]
        .slice(0, 3)
        .map(([partId, qty]) => {
          const part = db.parts.find((item) => item.id === partId);
          return part ? `${part.name}还要${qty}${part.unit}（可用${partAvail(db, part)}${part.unit}）` : "";
        })
        .filter(Boolean)
        .join("，");
      throw new BizError(`没有单款产品的配件齐全，无法分配。${tip}`);
    }
    lineIds = ready.flatMap((item) => item.lineIds);
    label = ready.map((item) => item.label).join("、");
  }

  const { toIssue } = allocatePlanForLines(db, order, lineIds, producePlan);
  if (![...toIssue.values()].some((qty) => qty > 0)) {
    pushEvent(order, user.name, "分配配件", label ? `${label}：成品可占用，无需分配配件` : "成品可占用，无需分配配件");
    return { id: order.id, skipped: true };
  }
  for (const [partId, qty] of toIssue) {
    const part = db.parts.find((item) => item.id === partId);
    if (!part) throw new BizError("配件不存在");
    const avail = partAvail(db, part);
    if (avail < qty) throw new BizError(`${label || "所选成品"}配件未齐：${part.name} 可用只有 ${avail}${part.unit}，还要 ${qty}${part.unit}`);
  }
  const text = issueScheduledParts(db, user, order, [...toIssue.entries()].map(([partId, qty]) => ({ partId, qty })), true, "分配出库");
  pushEvent(order, user.name, "分配配件", label ? `${label}：${text}` : text);
  return { id: order.id, ...(productId ? { productId } : {}), lineIds: lineIds.join(",") };
}

/** 已分配但包装入库尚未确认：退回配件，便于重新分配；若已点安排包装则一并撤回待确认入库 */
function deallocateInboundParts(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以撤回分配");
  const order = mustOrder(db, String(payload.orderId || ""));
  const issues = (order.partIssues || []).filter((item) => item.qty > 0);
  if (!issues.length) throw new BizError("还没有分配配件");
  if (["partial_delivered", "fully_delivered", "closed", "cancelled"].includes(order.status)) {
    throw new BizError("已送货或已结束的订单不能撤回分配");
  }
  if (order.lines.some((line) => line.receivedForOrder > 0 || line.receivedExcess > 0 || line.deliveredQty > 0)) {
    throw new BizError("已有包装入库或送货记录，不能撤回分配");
  }
  const confirmedPack = db.inbounds.some(
    (ticket) => ticket.orderId === order.id && ticket.source === "pack" && ticket.status === "confirmed",
  );
  if (confirmedPack) throw new BizError("包装入库已确认，不能撤回分配");

  let cancelledInbound = 0;
  for (const ticket of db.inbounds) {
    if (ticket.orderId !== order.id || ticket.source !== "pack" || ticket.status !== "pending") continue;
    ticket.status = "rejected";
    ticket.reason = "撤回配件分配";
    ticket.confirmedAt = nowIso();
    ticket.confirmedBy = user.name;
    cancelledInbound += 1;
  }

  for (const line of order.lines) {
    if (line.reservedRemaining > 0) {
      const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
      stock.reserved -= line.reservedRemaining;
      if (stock.reserved < 0) stock.reserved = 0;
      ledger(db, {
        type: "release",
        itemType: "variant",
        itemId: line.variantId,
        warehouseId: line.warehouseId,
        deltaOnHand: 0,
        deltaReserved: -line.reservedRemaining,
        refType: "order",
        refId: order.id,
        actor: user.name,
        note: `${order.orderNo} 撤回分配，释放 ${line.color} 占用 ${line.reservedRemaining} 箱`,
      });
    }
    line.qtyFromStock = 0;
    line.qtyToProduce = 0;
    line.reservedRemaining = 0;
  }

  const returned: string[] = [];
  const merged = new Map<string, { partId: string; warehouseId: string; name: string; unit: string; qty: number }>();
  for (const issue of issues) {
    const key = `${issue.partId}|${issue.warehouseId}`;
    const row = merged.get(key) || {
      partId: issue.partId,
      warehouseId: issue.warehouseId,
      name: issue.name,
      unit: issue.unit,
      qty: 0,
    };
    row.qty += issue.qty;
    merged.set(key, row);
  }
  for (const row of merged.values()) {
    const stock = getStock(db, "part", row.partId, row.warehouseId);
    stock.onHand += row.qty;
    ledger(db, {
      type: "inbound",
      itemType: "part",
      itemId: row.partId,
      warehouseId: row.warehouseId,
      deltaOnHand: row.qty,
      deltaReserved: 0,
      refType: "order",
      refId: order.id,
      actor: user.name,
      note: `${order.orderNo} 撤回分配，配件退回 ${row.name} ${row.qty}${row.unit}`,
    });
    returned.push(`${row.name} ${row.qty}${row.unit}`);
  }
  order.partIssues = [];
  order.awaitingInbound = db.inbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "pending");
  order.shortageNote = "";
  if (["in_production", "ready_to_deliver", "production_done"].includes(order.status)) {
    order.status = "pending_schedule";
    order.scheduleBy = "";
    order.scheduleAt = "";
  }
  const text = returned.join("，");
  const extra = cancelledInbound ? `；已作废待确认包装入库 ${cancelledInbound} 张` : "";
  pushEvent(order, user.name, "撤回分配", `配件退回：${text}${extra}`);
  notify(db, ["packaging", "warehouse"], "撤回分配", `${order.orderNo} 已撤回配件分配，可重新分配后再安排包装。`, `/orders/${order.id}`);
  return { id: order.id, returned: text };
}

function confirmScheduleJob(db: DB, user: Actor, scheduleId: string) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以确认生产");
  const doc = scheduleList(db).find((item) => item.id === scheduleId);
  if (!doc) throw new BizError("排单不存在");
  if (doc.status !== "released") throw new BizError("这张排单还没有确认");
  const open = db.workOrders.find((wo) => wo.scheduleId === doc.id && wo.status === "done_pending_inbound");
  if (open) throw new BizError("已经确认，请到待入库填写数量");
  let wo = db.workOrders.find((item) => item.scheduleId === doc.id && item.status === "pending");
  if (!wo) {
    wo = {
      id: uid("w"),
      woNo: nextNo(db, "SC"),
      orderId: "",
      orderNo: doc.scheduleNo,
      scheduleId: doc.id,
      status: "pending",
      stocking: false,
      lines: [],
      createdAt: nowIso(),
    };
    db.workOrders.unshift(wo);
  }
  wo.startedAt = nowIso();
  wo.startedBy = user.name;
  const brief = doc.lines.map((line) => `${line.name} ${line.qty}${line.unit}`).join("，");
  if (scheduleAllIn(db, doc)) {
    wo.status = "completed";
    wo.completedAt = nowIso();
    wo.completedBy = user.name;
    wo.completeNote = "配件已全部入库";
    notify(db, ["machine", "packaging"], "入库完成", `${wo.woNo}（${doc.scheduleNo}）配件已全部入库。`, "/production/finished");
    return { woId: wo.id };
  }
  wo.status = "done_pending_inbound";
  notify(db, ["machine", "packaging"], "待入库", `${wo.woNo}（${doc.scheduleNo}）一楼已确认，请填写配件入库：${brief}。`, "/production/inbound");
  return { woId: wo.id };
}

function arrangeParts(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以安排一楼生产");
  const order = mustOrder(db, String(payload.orderId || ""));
  if (order.status === "cancelled" || order.status === "closed") throw new BizError("这张单不能再安排生产");
  const makeText = savePartMakes(db, order, payload.parts);
  if (!makeText) throw new BizError("请填写要一楼生产的配件数量");
  pushEvent(order, user.name, "安排生产", `请一楼生产：${makeText}`);
  notify(db, ["machine"], "待生产", `${order.orderNo} ${order.customerName} 请生产：${makeText}。确认后到待入库填写数量。`, "/production/queue");
  return { id: order.id };
}

function confirmPartJob(db: DB, user: Actor, payload: Record<string, any>) {
  const scheduleId = String(payload.scheduleId || "");
  if (scheduleId) return confirmScheduleJob(db, user, scheduleId);
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以确认生产");
  const orderId = String(payload.orderId || "");
  const order = mustOrder(db, orderId);
  const already = db.workOrders.find((wo) => wo.orderId === order.id && wo.status === "done_pending_inbound");
  if (already) throw new BizError("已经确认，请到待入库填写数量");
  let wo = db.workOrders.find((item) => item.orderId === order.id && item.status === "pending");
  if (!wo && !(order.partMakes || []).some((item) => item.qty > 0)) throw new BizError("这张排单没有要确认的生产");
  if (!wo) {
    wo = {
      id: uid("w"),
      woNo: nextNo(db, "SC"),
      orderId: order.id,
      orderNo: order.orderNo,
      status: "pending",
      stocking: false,
      lines: [],
      createdAt: nowIso(),
    };
    db.workOrders.unshift(wo);
  }
  if (!(order.partMakes || []).some((item) => item.qty > 0)) {
    const shorts: PartIssue[] = [];
    for (const line of wo.lines.length ? wo.lines : order.lines) {
      const pieces = Math.max(0, line.qtyToProduce) * line.packQty;
      if (pieces <= 0) continue;
      const product = db.products.find((item) => item.id === line.productId);
      for (const link of product?.bom || []) {
        const part = db.parts.find((item) => item.id === link.partId);
        if (!part) continue;
        let got = 0;
        for (const ticket of db.inbounds) {
          if (ticket.source !== "part" || ticket.orderId !== order.id || ticket.status === "rejected") continue;
          for (const entry of ticket.lines) {
            if (entry.itemId === part.id) got += entry.actualForOrder ?? entry.forOrderQty;
          }
        }
        const short = Math.max(0, pieces * Math.max(0, link.qty) - got);
        if (short <= 0) continue;
        const found = shorts.find((item) => item.partId === part.id);
        if (found) found.qty += short;
        else shorts.push({ id: uid("pm"), partId: part.id, sku: part.sku, name: part.name, unit: part.unit, warehouseId: part.warehouseId, qty: short });
      }
    }
    order.partMakes = shorts;
  }
  wo.startedAt = nowIso();
  wo.startedBy = user.name;
  const left = (order.partMakes || []).filter((item) => item.qty > 0);
  if (!left.length) {
    wo.status = "completed";
    wo.completedAt = nowIso();
    wo.completedBy = user.name;
    wo.completeNote = "配件已全部入库";
    pushEvent(order, user.name, "确认生产", `${wo.woNo} 配件已经齐，生产单完成`);
    notify(db, ["machine", "packaging"], "入库完成", `${wo.woNo}（${order.orderNo}）配件已全部入库。`, "/production/finished");
    return { woId: wo.id };
  }
  wo.status = "done_pending_inbound";
  const brief = left.map((item) => `${item.name} ${item.qty}${item.unit}`).join("，");
  pushEvent(order, user.name, "确认生产", `${wo.woNo} 已生成，待入库：${brief}`);
  notify(db, ["machine", "packaging"], "待入库", `${wo.woNo}（${order.orderNo}）一楼已确认，请填写配件入库。`, "/production/inbound");
  return { woId: wo.id };
}

function openPackInbound(
  db: DB,
  user: Actor,
  order: SalesOrder,
  packLines: { line: OrderLine; qty: number; forOrder: number; excess: number }[],
) {
  const lines: InboundLine[] = packLines.map((item) => {
    item.line.producedQty = (item.line.producedQty || 0) + item.qty;
    return {
      id: uid("il"),
      itemType: "variant" as const,
      itemId: item.line.variantId,
      productId: item.line.productId,
      name: `${item.line.sku} ${item.line.productName}`,
      spec: item.line.color,
      unit: "箱",
      warehouseId: item.line.warehouseId,
      forOrderQty: item.forOrder,
      excessQty: item.excess,
      orderLineId: item.line.id,
    };
  });
  const ticket: InboundTicket = {
    id: uid("i"),
    ticketNo: nextNo(db, "RK"),
    source: "pack",
    status: "pending",
    orderId: order.id,
    orderNo: order.orderNo,
    lines,
    createdAt: nowIso(),
    createdBy: user.name,
  };
  db.inbounds.unshift(ticket);
  order.awaitingInbound = true;
  return ticket;
}

function confirmSchedule(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以确认排单");
  const order = mustOrder(db, String(payload.orderId || ""));
  if (order.status !== "pending_schedule") throw new BizError("只有待三楼处理的订单可以确认安排");
  const inputs = Array.isArray(payload.lines) ? payload.lines : [];
  const planned = new Map<string, number>();
  let anyProduce = false;
  let anyShortfall = false;
  const summaries: string[] = [];

  for (const line of order.lines) {
    const input = inputs.find((item: { lineId?: string }) => item.lineId === line.id);
    if (!input) throw new BizError("请填写每一行的占用和生产数量");
    const qtyFromStock = int(input.qtyFromStock, "占用");
    const qtyToProduce = int(input.qtyToProduce, "实际生产");
    if (qtyFromStock < 0 || qtyToProduce < 0) throw new BizError("数量不能为负");
    // 单款配件齐了可先包装：本轮不排的行填 0/0，其它行照常
    if (qtyFromStock === 0 && qtyToProduce === 0) {
      line.qtyFromStock = 0;
      line.qtyToProduce = 0;
      line.reservedRemaining = 0;
      if (line.boxCount > 0) summaries.push(`${line.color}：本轮暂不包装（可等配件齐后再排）`);
      continue;
    }
    const product = db.products.find((item) => item.id === line.productId);
    // 只有要生产包装才必须关联 BOM；纯占用成品库存不要求配件
    if (qtyToProduce > 0 && product?.source !== "buy" && !(product?.bom || []).some((link) => link.qty > 0)) {
      throw new BizError(`${line.sku || product?.name || "成品"} 还没关联配件，请先关联后再安排包装`);
    }
    if (qtyFromStock > line.boxCount) throw new BizError(`${line.color} 占用不能超过需求 ${line.boxCount} 箱`);
    const key = `${line.variantId}|${line.warehouseId}`;
    const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
    const avail = stock.onHand - stock.reserved - (planned.get(key) || 0);
    if (qtyFromStock > avail) {
      throw new BizError(`${line.sku} ${line.color} 可用库存只有 ${avail} 箱`);
    }
    const shortfall = line.boxCount - qtyFromStock;
    if (qtyToProduce < shortfall) {
      throw new BizError(`${line.color} 实际生产不能小于短差 ${shortfall} 箱`);
    }
    planned.set(key, (planned.get(key) || 0) + qtyFromStock);
    line.qtyFromStock = qtyFromStock;
    line.qtyToProduce = qtyToProduce;
    line.reservedRemaining = qtyFromStock;
    if (qtyToProduce > 0) anyProduce = true;
    if (shortfall > 0) anyShortfall = true;
    const excess = qtyToProduce - shortfall;
    summaries.push(`${line.color}：需求 ${line.boxCount}，占用 ${qtyFromStock}，建议 ${shortfall}，实产 ${qtyToProduce}，本单 ${shortfall}，超额 ${excess}`);
  }
  if (!order.lines.some((line) => line.qtyFromStock > 0 || line.qtyToProduce > 0)) {
    throw new BizError("请至少安排一款产品的包装或占用；配件未齐的行可填 0 暂缓");
  }

  for (const line of order.lines) {
    if (line.qtyFromStock <= 0) continue;
    const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
    stock.reserved += line.qtyFromStock;
    ledger(db, {
      type: "reserve",
      itemType: "variant",
      itemId: line.variantId,
      warehouseId: line.warehouseId,
      deltaOnHand: 0,
      deltaReserved: line.qtyFromStock,
      refType: "order",
      refId: order.id,
      actor: user.name,
      note: `${order.orderNo} 排单占用 ${line.color} ${line.qtyFromStock} 箱`,
    });
  }

  order.scheduleBy = user.name;
  order.scheduleAt = nowIso();
  order.scheduleNote = text(payload.note);
  order.shortageNote = "";
  // 按实产补齐配件（短差之上多做的箱也要扣配件）
  const topped = issuePartsForProduceGap(db, user, order, "安排包装分配出库");
  const pieces = new Map(order.lines.map((line) => [line.id, schedulePieces(line, line.qtyToProduce, false)]));
  const partText = takePartsForPackaging(db, user, order, pieces, payload.parts, false);
  order.partMakes = [];
  const summary = summaries.join("；");
  const withParts = [summary, topped ? `配件出库：${topped}` : "", partText && !topped ? `配件已分配：${partText}` : ""]
    .filter(Boolean)
    .join("。");

  if (!anyProduce) {
    order.status = "ready_to_deliver";
    pushEvent(order, user.name, "安排包装", `全部由库存满足。${withParts}`);
    notify(db, ["sales", "warehouse"], "待出库", `${order.orderNo} ${order.customerName} 已占用库存，无需包装入库，请仓库出库。`, `/orders/${order.id}`);
    return { inboundId: "" };
  }

  const packLines = order.lines
    .filter((line) => line.qtyToProduce > 0)
    .map((line) => {
      const shortfall = line.boxCount - line.qtyFromStock;
      return { line, qty: line.qtyToProduce, forOrder: shortfall, excess: line.qtyToProduce - shortfall };
    });
  const ticket = openPackInbound(db, user, order, packLines);
  order.status = anyShortfall ? "in_production" : "ready_to_deliver";
  const stockTag = anyShortfall ? "" : "短差为 0，本次为备货包装。";
  const brief = packLines.map((item) => `${item.line.color} 本单 ${item.forOrder} 箱 / 超额 ${item.excess} 箱`).join("；");
  pushEvent(order, user.name, "安排包装", `${stockTag}${withParts}。待入库 ${ticket.ticketNo}：${brief}`.trim());
  notify(db, ["warehouse", "packaging", "sales"], "待入库", `${order.orderNo} 三楼已安排包装，请仓库确认入库。${brief}`, `/warehouse/inbound/${ticket.id}`);
  if (!anyShortfall) {
    notify(db, ["warehouse"], "待出库", `${order.orderNo} 库存已占用，可以先出库。另有备货包装待入库 ${ticket.ticketNo}。`, `/orders/${order.id}`);
  }
  closeReadyWorkOrders(db, user.name, order);
  return { inboundId: ticket.id };
}

function rejectSchedule(_db: DB, _user: Actor, _orderId: string, _reason: string) {
  throw new BizError("包装不能驳回销售单；数量或颜色有误请联系业务改单后重新提交");
}

function requestReschedule(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以提交再排单");
  const order = mustOrder(db, id);
  assertSalesOwnsOrder(user, order);
  if (["draft", "pending_schedule", "schedule_rejected", "cancelled"].includes(order.status)) {
    throw new BizError("这张单还没排过，请直接提交排单");
  }
  if (order.reschedule) throw new BizError("已经提交给三楼，等排单确认");
  const openLines = order.lines.filter((line) => lineGap(db, order, line) > 0);
  const gap = openLines.reduce((sum, line) => sum + lineGap(db, order, line), 0);
  if (gap <= 0) throw new BizError("没有还要排的箱数");
  const labels = [
    ...new Set(
      openLines.map((line) => {
        const product = db.products.find((item) => item.id === line.productId);
        if (!product) return `${line.sku} ${line.color}`.trim();
        return product.sku && product.sku !== product.name ? `${product.sku} ${product.name}` : product.name || product.sku;
      }),
    ),
  ];
  order.reschedule = true;
  pushEvent(order, user.name, "再排单", `未齐全 ${labels.join("、")} 共 ${gap} 箱提交给产品包装排单`);
  notify(
    db,
    ["packaging", "sales"],
    "再排单",
    `${order.orderNo} ${order.customerName} 未齐全：${labels.join("、")}（${gap} 箱），请只排这些产品。`,
    `/orders/${order.id}#schedule`,
  );
}

function cancelReschedule(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以撤回再排单");
  const order = mustOrder(db, id);
  assertSalesOwnsOrder(user, order);
  if (!order.reschedule) throw new BizError("没有待确认的再排单");
  order.reschedule = false;
  pushEvent(order, user.name, "撤回再排单", "销售撤回了再排单");
  notify(db, ["packaging"], "再排单撤回", `${order.orderNo} 的再排单已撤回。`, `/orders/${order.id}`);
}

function declineReschedule(db: DB, user: Actor, orderId: string, reason: string) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以退回再排单");
  const why = text(reason);
  if (!why) throw new BizError("请填写退回原因");
  const order = mustOrder(db, orderId);
  if (!order.reschedule) throw new BizError("这张单没有待确认的再排单");
  order.reschedule = false;
  pushEvent(order, user.name, "再排单退回", why);
  notify(db, ["sales"], "再排单退回", `${order.orderNo} 再排单被退回：${why}`, `/orders/${order.id}`);
}

function addSchedule(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging"])) throw new BizError("只有产品包装可以继续安排包装");
  const order = mustOrder(db, String(payload.orderId || ""));
  if (["draft", "pending_schedule", "schedule_rejected", "cancelled", "closed"].includes(order.status)) {
    throw new BizError("当前状态请用首次「安排包装」，不能走继续包装");
  }
  if (!order.lines.some((line) => lineGap(db, order, line) > 0)) {
    throw new BizError("没有还要排的箱数");
  }
  order.reschedule = false;
  const inputs = Array.isArray(payload.lines) ? payload.lines : [];
  const planned = new Map<string, number>();
  const adds: { line: OrderLine; from: number; produce: number; gap: number }[] = [];
  let anyProduce = false;

  for (const line of order.lines) {
    const input = inputs.find((item: { lineId?: string }) => item.lineId === line.id);
    if (!input) throw new BizError("请填写每一行的占用和生产数量");
    const from = int(input.qtyFromStock, "占用");
    const produce = int(input.qtyToProduce, "实际生产");
    if (from < 0 || produce < 0) throw new BizError("数量不能为负");
    const gap = lineGap(db, order, line);
    // 本轮不排的行可填 0/0，留给以后配件齐了再包装
    if (from === 0 && produce === 0) {
      adds.push({ line, from: 0, produce: 0, gap });
      continue;
    }
    const product = db.products.find((item) => item.id === line.productId);
    if (produce > 0 && product?.source !== "buy" && !(product?.bom || []).some((link) => link.qty > 0)) {
      throw new BizError(`${line.sku || product?.name || "成品"} 还没关联配件，请先关联后再安排包装`);
    }
    if (from > gap) throw new BizError(`${line.color} 再占用不能超过还要排的 ${gap} 箱`);
    if (gap === 0 && produce > 0) throw new BizError(`${line.color} 没有还要排的箱数`);
    if (produce < gap - from) throw new BizError(`${line.color} 实际生产不能小于短差 ${gap - from} 箱`);
    const key = `${line.variantId}|${line.warehouseId}`;
    const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
    const avail = stock.onHand - stock.reserved - (planned.get(key) || 0);
    if (from > avail) throw new BizError(`${line.sku} ${line.color} 可用库存只有 ${avail} 箱`);
    planned.set(key, (planned.get(key) || 0) + from);
    if (produce > 0) anyProduce = true;
    adds.push({ line, from, produce, gap });
  }
  if (adds.every((item) => item.gap <= 0)) throw new BizError("没有还要排的箱数");
  if (adds.every((item) => item.from <= 0 && item.produce <= 0)) {
    throw new BizError("请至少安排一款还要排的产品；配件未齐的行可填 0 暂缓");
  }

  for (const item of adds) {
    if (item.from <= 0) continue;
    const line = item.line;
    const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
    stock.reserved += item.from;
    line.qtyFromStock += item.from;
    line.reservedRemaining += item.from;
    ledger(db, {
      type: "reserve",
      itemType: "variant",
      itemId: line.variantId,
      warehouseId: line.warehouseId,
      deltaOnHand: 0,
      deltaReserved: item.from,
      refType: "order",
      refId: order.id,
      actor: user.name,
      note: `${order.orderNo} 继续包装占用 ${line.color} ${item.from} 箱`,
    });
  }

  let inboundId = "";
  if (anyProduce) {
    for (const item of adds) {
      if (item.produce > 0) item.line.qtyToProduce += item.produce;
    }
    const packLines = adds
      .filter((item) => item.produce > 0)
      .map((item) => ({ line: item.line, qty: item.produce, forOrder: item.gap - item.from, excess: item.produce - (item.gap - item.from) }));
    const ticket = openPackInbound(db, user, order, packLines);
    inboundId = ticket.id;
  }

  const topped = issuePartsForProduceGap(db, user, order, "继续包装分配出库");
  const pieces = new Map(adds.map((item) => [item.line.id, schedulePieces(item.line, item.produce, true)]));
  const partText = takePartsForPackaging(db, user, order, pieces, payload.parts, true);
  order.reschedule = false;
  order.scheduleBy = user.name;
  order.scheduleAt = nowIso();
  if (text(payload.note)) order.scheduleNote = text(payload.note);
  const shortage: string[] = [];
  for (const line of order.lines) {
    const shortfall = line.boxCount - line.qtyFromStock;
    if (line.qtyToProduce > 0 && line.receivedForOrder < shortfall) shortage.push(`${line.color} 本单份额还差 ${shortfall - line.receivedForOrder} 箱`);
  }
  order.shortageNote = shortage.join("；");
  const sent = order.lines.reduce((sum, line) => sum + line.deliveredQty, 0);
  if (anyProduce && ["production_done", "ready_to_deliver", "fully_delivered", "closed"].includes(order.status)) {
    order.status = sent > 0 ? "partial_delivered" : "in_production";
  }
  syncDeliveryStatus(order);
  const summary = adds
    .filter((item) => item.from > 0 || item.produce > 0)
    .map((item) => `${item.line.color} 再占用 ${item.from}，再包装 ${item.produce}`)
    .join("；");
  const withParts = [summary, topped ? `配件出库：${topped}` : "", partText && !topped ? `配件已分配：${partText}` : ""]
    .filter(Boolean)
    .join("。");
  pushEvent(order, user.name, "继续包装", withParts || "继续安排包装");
  if (inboundId) {
    const ticket = db.inbounds.find((item) => item.id === inboundId);
    notify(db, ["warehouse", "packaging", "sales"], "待入库", `${order.orderNo} 已继续安排包装，请仓库确认入库 ${ticket?.ticketNo}。${withParts}`, `/warehouse/inbound/${inboundId}`);
  } else {
    notify(db, ["sales", "warehouse"], "待出库", `${order.orderNo} 已继续占用库存，可以继续出库。${withParts}`, `/orders/${order.id}`);
  }
  closeReadyWorkOrders(db, user.name, order);
  return { inboundId };
}

function startWo(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以开工");
  const wo = mustWo(db, id);
  if (wo.status !== "pending") throw new BizError("当前生产单不能开工");
  wo.status = "in_progress";
  wo.startedAt = nowIso();
  wo.startedBy = user.name;
  const order = mustOrder(db, wo.orderId);
  pushEvent(order, user.name, "开工", wo.woNo);
}

function completeWo(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以报完工");
  const wo = mustWo(db, String(payload.id || ""));
  if (wo.status !== "pending" && wo.status !== "in_progress") throw new BizError("当前生产单不能报完工");
  if (wo.status === "pending") {
    wo.startedAt = nowIso();
    wo.startedBy = user.name;
  }
  const inputs = Array.isArray(payload.lines) ? payload.lines : [];
  const note = text(payload.note);
  let short = false;
  const lines: InboundLine[] = [];
  const order = mustOrder(db, wo.orderId);

  for (const line of wo.lines) {
    const input = inputs.find((item: { lineId?: string }) => item.lineId === line.id);
    const qty = input ? int(input.qtyCompleted, "完工数量") : line.qtyToProduce;
    if (qty < 0) throw new BizError(`${line.color} 完工数量不能为负`);
    if (qty < line.qtyToProduce) short = true;
    line.qtyCompleted = qty;
    const forOrder = Math.min(qty, line.qtyForOrder);
    const excess = qty - forOrder;
    const orderLine = order.lines.find((item) => item.id === line.orderLineId);
    if (orderLine) orderLine.producedQty = qty;
    lines.push({
      id: uid("il"),
      itemType: "variant",
      itemId: line.variantId,
      productId: line.productId,
      name: `${line.sku} ${line.productName}`,
      spec: line.color,
      unit: "箱",
      warehouseId: line.warehouseId,
      forOrderQty: forOrder,
      excessQty: excess,
      orderLineId: line.orderLineId,
      woLineId: line.id,
    });
  }
  if (short && !note) throw new BizError("完工少于生产单数量，请填写欠产原因");

  wo.status = "done_pending_inbound";
  wo.completedAt = nowIso();
  wo.completedBy = user.name;
  wo.completeNote = note;
  const ticket: InboundTicket = {
    id: uid("i"),
    ticketNo: nextNo(db, "RK"),
    source: "production",
    status: "pending",
    woId: wo.id,
    woNo: wo.woNo,
    orderId: order.id,
    orderNo: order.orderNo,
    lines,
    createdAt: nowIso(),
    createdBy: user.name,
  };
  db.inbounds.unshift(ticket);
  order.awaitingInbound = true;
  const brief = wo.lines
    .map((line) => {
      const forOrder = Math.min(line.qtyCompleted, line.qtyForOrder);
      const excess = line.qtyCompleted - forOrder;
      return `${line.color} 本单 ${forOrder} 箱 / 超额 ${excess} 箱`;
    })
    .join("；");
  pushEvent(order, user.name, "报完工", `${wo.woNo} 待入库。${brief}${note ? `。${note}` : ""}`);
  notify(db, ["warehouse", "packaging"], "待入库", `${wo.woNo}（${order.orderNo}）已报完工，请确认入库。${brief}`, `/warehouse/inbound/${ticket.id}`);
  return { inboundId: ticket.id };
}

function createPackInbound(_db: DB, _user: Actor, _payload: Record<string, any>) {
  throw new BizError("入库单由排单按订单安排生成，仓库不能自行开单入库");
}

function confirmInbound(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以确认入库");
  const ticket = mustInbound(db, String(payload.id || ""));
  if (ticket.status !== "pending") throw new BizError("这张入库单已经处理过");
  const reason = text(payload.reason);
  const inputs = Array.isArray(payload.lines) ? payload.lines : [];
  let partial = false;

  for (const line of ticket.lines) {
    const input = inputs.find((item: { lineId?: string }) => item.lineId === line.id);
    const actualFor = input && input.actualForOrder !== undefined && input.actualForOrder !== "" ? int(input.actualForOrder, "本单实收") : line.forOrderQty;
    const actualEx = input && input.actualExcess !== undefined && input.actualExcess !== "" ? int(input.actualExcess, "超额实收") : line.excessQty;
    if (actualFor < 0 || actualEx < 0) throw new BizError("实收不能为负");
    if (actualFor > line.forOrderQty || actualEx > line.excessQty) throw new BizError("实收不能超过报完工数量");
    if (actualFor < line.forOrderQty || actualEx < line.excessQty) partial = true;
    const whId = String(input?.warehouseId || line.warehouseId);
    const wh = warehouseOf(db, whId);
    if (line.itemType === "variant" && wh.kind !== "finished") throw new BizError("成品请入成品仓库");
    if (line.itemType === "part" && wh.kind !== "parts") throw new BizError("配件请入配件仓库");
    line.actualForOrder = actualFor;
    line.actualExcess = actualEx;
    line.warehouseId = whId;

    if (line.itemType === "variant") {
      const order = ticket.orderId ? mustOrder(db, ticket.orderId) : null;
      const orderLine = order?.lines.find((item) => item.id === line.orderLineId);
      if (actualFor > 0) {
        if (!orderLine) throw new BizError("找不到对应的订单行");
        orderLine.orderPool += actualFor;
        orderLine.receivedForOrder += actualFor;
        ledger(db, {
          type: "inbound",
          itemType: "variant",
          itemId: line.itemId,
          warehouseId: whId,
          deltaOnHand: 0,
          deltaReserved: 0,
          refType: "inbound",
          refId: ticket.id,
          actor: user.name,
          note: `${ticket.ticketNo} 本单可出货池 +${actualFor} 箱（${line.spec}，不进公共库存）`,
        });
      }
      if (actualEx > 0) {
        const stock = getStock(db, "variant", line.itemId, whId, line.productId);
        stock.onHand += actualEx;
        if (orderLine) orderLine.receivedExcess += actualEx;
        ledger(db, {
          type: "inbound",
          itemType: "variant",
          itemId: line.itemId,
          warehouseId: whId,
          deltaOnHand: actualEx,
          deltaReserved: 0,
          refType: "inbound",
          refId: ticket.id,
          actor: user.name,
          note: `${ticket.ticketNo} 超额 ${line.spec} +${actualEx} 箱进入公共库存`,
        });
      }
    } else {
      const qty = actualFor + actualEx;
      if (qty > 0) {
        const stock = getStock(db, "part", line.itemId, whId);
        stock.onHand += qty;
        ledger(db, {
          type: "inbound",
          itemType: "part",
          itemId: line.itemId,
          warehouseId: whId,
          deltaOnHand: qty,
          deltaReserved: 0,
          refType: "inbound",
          refId: ticket.id,
          actor: user.name,
          note: `${ticket.ticketNo} 配件 ${line.name} +${qty}${line.unit}`,
        });
      }
    }
  }

  if (partial && !reason) throw new BizError("实收少于报完工，请填写原因");
  ticket.status = partial ? "partial" : "confirmed";
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.name;
  ticket.reason = reason;

  if (ticket.woId) {
    const wo = db.workOrders.find((item) => item.id === ticket.woId);
    if (wo && wo.status === "done_pending_inbound") wo.status = "completed";
  }

  if (ticket.orderId) {
    const order = mustOrder(db, ticket.orderId);
    order.awaitingInbound = db.inbounds.some((item) => item.orderId === order.id && item.status === "pending");
    const shortage: string[] = [];
    for (const line of order.lines) {
      const shortfall = line.boxCount - line.qtyFromStock;
      if (line.qtyToProduce > 0 && line.receivedForOrder < shortfall) {
        shortage.push(`${line.color} 本单份额还差 ${shortfall - line.receivedForOrder} 箱`);
      }
    }
    order.shortageNote = shortage.join("；");
    if (order.status === "in_production" && !order.awaitingInbound && shortage.length === 0) {
      order.status = "production_done";
    }
    const poolSum = ticket.lines.reduce((sum, line) => sum + (line.actualForOrder || 0), 0);
    const excessSum = ticket.lines.reduce((sum, line) => sum + (line.actualExcess || 0), 0);
    const demandLeft = order.lines.reduce((sum, line) => sum + Math.max(0, line.boxCount - line.deliveredQty), 0);
    const readyNow =
      !order.awaitingInbound &&
      shortage.length === 0 &&
      demandLeft > 0 &&
      order.lines.every((line) => line.boxCount - line.deliveredQty - line.reservedRemaining - line.orderPool <= 0);
    pushEvent(
      order,
      user.name,
      "入库确认",
      `${ticket.ticketNo}：本单池 +${poolSum} 箱，公共库存 +${excessSum} 箱${reason ? `。${reason}` : ""}${readyNow ? "。成品已全部备齐" : shortage.length ? `。仍欠：${order.shortageNote}` : ""}`,
    );
    notify(
      db,
      ["sales", "packaging", "machine"],
      readyNow ? "订单已备齐" : shortage.length ? "入库完成(未齐)" : "入库完成",
      readyNow
        ? `${order.orderNo} 仓库已确认 ${ticket.ticketNo}，成品全部备齐，可申请出库。本单可出货 ${poolSum} 箱。`
        : shortage.length
          ? `${order.orderNo} 已确认 ${ticket.ticketNo}，本单可出货 ${poolSum} 箱，但仍未全部备齐：${order.shortageNote}`
          : `${order.orderNo} 已确认 ${ticket.ticketNo}。本单可出货 ${poolSum} 箱，超额进入公共库存 ${excessSum} 箱。`,
      `/orders/${order.id}`,
    );
  } else {
    notify(db, ["packaging", "machine"], "配件入库", `${ticket.ticketNo} 已确认入库。`, `/warehouse/inbound/${ticket.id}`);
  }
}

function rejectInbound(db: DB, user: Actor, id: string, reason: string) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以拒收入库");
  const why = text(reason);
  if (!why) throw new BizError("请填写拒收原因");
  const ticket = mustInbound(db, id);
  if (ticket.status !== "pending") throw new BizError("这张入库单已经处理过");
  ticket.status = "rejected";
  ticket.reason = why;
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.name;
  if (ticket.woId) {
    const wo = db.workOrders.find((item) => item.id === ticket.woId);
    if (wo && wo.status === "done_pending_inbound") {
      wo.status = "in_progress";
      wo.completeNote = `入库被拒：${why}`;
      for (const line of wo.lines) line.qtyCompleted = 0;
    }
  }
  if (ticket.orderId) {
    const order = mustOrder(db, ticket.orderId);
    for (const line of ticket.lines) {
      const orderLine = order.lines.find((item) => item.id === line.orderLineId);
      if (orderLine) orderLine.producedQty = Math.max(0, (orderLine.producedQty || 0) - (line.forOrderQty + line.excessQty));
    }
    order.awaitingInbound = db.inbounds.some((item) => item.orderId === order.id && item.status === "pending");
    pushEvent(order, user.name, "入库拒收", `${ticket.ticketNo}：${why}`);
    const href = ticket.source === "pack" ? `/warehouse/inbound` : `/production/${ticket.woId || ""}`;
    const tip = ticket.source === "pack" ? "请三楼重新安排包装入库。" : "请机器房重新报完工。";
    notify(db, ticket.source === "pack" ? ["packaging"] : ["machine", "packaging"], "入库被拒", `${ticket.ticketNo}（${order.orderNo}）被拒收：${why}。${tip}`, href);
  }
}

function refreshOrderAfterInbound(db: DB, order: SalesOrder) {
  order.awaitingInbound = db.inbounds.some((item) => item.orderId === order.id && item.status === "pending");
  const shortage: string[] = [];
  for (const line of order.lines) {
    const shortfall = line.boxCount - line.qtyFromStock;
    if (line.qtyToProduce > 0 && line.receivedForOrder < shortfall) {
      shortage.push(`${line.color} 本单份额还差 ${shortfall - line.receivedForOrder} 箱`);
    }
  }
  order.shortageNote = shortage.join("；");
  if (order.status === "in_production" && !order.awaitingInbound && shortage.length === 0) {
    order.status = "production_done";
  }
  if (order.status === "production_done" && shortage.length > 0) {
    order.status = "in_production";
  }
}

/** 冲回已确认入库对库存/本单池的影响 */
function reverseInboundEffects(db: DB, user: Actor, ticket: InboundTicket) {
  for (const line of ticket.lines) {
    const actualFor = line.actualForOrder || 0;
    const actualEx = line.actualExcess || 0;
    const whId = line.warehouseId;
    if (line.itemType === "variant") {
      const order = ticket.orderId ? mustOrder(db, ticket.orderId) : null;
      const orderLine = order?.lines.find((item) => item.id === line.orderLineId);
      if (actualFor > 0) {
        if (!orderLine) throw new BizError("找不到对应的订单行，无法改入库");
        if (orderLine.orderPool < actualFor) {
          throw new BizError(`${line.spec || line.name} 本单池已被出库占用，请先调整出库单再改入库`);
        }
        orderLine.orderPool -= actualFor;
        orderLine.receivedForOrder = Math.max(0, orderLine.receivedForOrder - actualFor);
        ledger(db, {
          type: "adjust",
          itemType: "variant",
          itemId: line.itemId,
          warehouseId: whId,
          deltaOnHand: 0,
          deltaReserved: 0,
          refType: "inbound",
          refId: ticket.id,
          actor: user.name,
          note: `${ticket.ticketNo} 修改冲回本单池 -${actualFor} 箱（${line.spec}）`,
        });
      }
      if (actualEx > 0) {
        const stock = getStock(db, "variant", line.itemId, whId, line.productId);
        if (stock.onHand - stock.reserved < actualEx) {
          throw new BizError(`${line.spec || line.name} 公共库存不足，无法冲回超额入库`);
        }
        stock.onHand -= actualEx;
        if (orderLine) orderLine.receivedExcess = Math.max(0, orderLine.receivedExcess - actualEx);
        ledger(db, {
          type: "adjust",
          itemType: "variant",
          itemId: line.itemId,
          warehouseId: whId,
          deltaOnHand: -actualEx,
          deltaReserved: 0,
          refType: "inbound",
          refId: ticket.id,
          actor: user.name,
          note: `${ticket.ticketNo} 修改冲回超额 -${actualEx} 箱（${line.spec}）`,
        });
      }
    } else {
      const qty = actualFor + actualEx;
      if (qty > 0) {
        const stock = getStock(db, "part", line.itemId, whId);
        if (stock.onHand - stock.reserved < qty) throw new BizError(`${line.name} 配件库存不足，无法冲回`);
        stock.onHand -= qty;
        ledger(db, {
          type: "adjust",
          itemType: "part",
          itemId: line.itemId,
          warehouseId: whId,
          deltaOnHand: -qty,
          deltaReserved: 0,
          refType: "inbound",
          refId: ticket.id,
          actor: user.name,
          note: `${ticket.ticketNo} 修改冲回配件 ${line.name} -${qty}${line.unit}`,
        });
      }
    }
    line.actualForOrder = undefined;
    line.actualExcess = undefined;
  }
}

function applyInboundLineReceipt(
  db: DB,
  user: Actor,
  ticket: InboundTicket,
  line: InboundLine,
  actualFor: number,
  actualEx: number,
  whId: string,
) {
  const wh = warehouseOf(db, whId);
  if (line.itemType === "variant" && wh.kind !== "finished") throw new BizError("成品请入成品仓库");
  if (line.itemType === "part" && wh.kind !== "parts") throw new BizError("配件请入配件仓库");
  line.actualForOrder = actualFor;
  line.actualExcess = actualEx;
  line.warehouseId = whId;

  if (line.itemType === "variant") {
    const order = ticket.orderId ? mustOrder(db, ticket.orderId) : null;
    const orderLine = order?.lines.find((item) => item.id === line.orderLineId);
    if (actualFor > 0) {
      if (!orderLine) throw new BizError("找不到对应的订单行");
      orderLine.orderPool += actualFor;
      orderLine.receivedForOrder += actualFor;
      ledger(db, {
        type: "inbound",
        itemType: "variant",
        itemId: line.itemId,
        warehouseId: whId,
        deltaOnHand: 0,
        deltaReserved: 0,
        refType: "inbound",
        refId: ticket.id,
        actor: user.name,
        note: `${ticket.ticketNo} 本单可出货池 +${actualFor} 箱（${line.spec}，不进公共库存）`,
      });
    }
    if (actualEx > 0) {
      const stock = getStock(db, "variant", line.itemId, whId, line.productId);
      stock.onHand += actualEx;
      if (orderLine) orderLine.receivedExcess += actualEx;
      ledger(db, {
        type: "inbound",
        itemType: "variant",
        itemId: line.itemId,
        warehouseId: whId,
        deltaOnHand: actualEx,
        deltaReserved: 0,
        refType: "inbound",
        refId: ticket.id,
        actor: user.name,
        note: `${ticket.ticketNo} 超额 ${line.spec} +${actualEx} 箱进入公共库存`,
      });
    }
  } else {
    const qty = actualFor + actualEx;
    if (qty > 0) {
      const stock = getStock(db, "part", line.itemId, whId);
      stock.onHand += qty;
      ledger(db, {
        type: "inbound",
        itemType: "part",
        itemId: line.itemId,
        warehouseId: whId,
        deltaOnHand: qty,
        deltaReserved: 0,
        refType: "inbound",
        refId: ticket.id,
        actor: user.name,
        note: `${ticket.ticketNo} 配件 ${line.name} +${qty}${line.unit}`,
      });
    }
  }
}

/** 待确认改应收；已确认改实收（会冲回再入） */
function updateInbound(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以修改入库单");
  const ticket = mustInbound(db, String(payload.id || ""));
  if (ticket.status === "rejected") throw new BizError("已拒收的入库单不能修改");
  const inputs = Array.isArray(payload.lines) ? payload.lines : [];
  if (!inputs.length) throw new BizError("请填写明细");
  const reason = text(payload.reason);

  if (ticket.status === "pending") {
    for (const line of ticket.lines) {
      const input = inputs.find((item: { lineId?: string }) => item.lineId === line.id);
      if (!input) continue;
      // 包装入库的应收在安排包装时已定，确认前锁定数量（忽略前端改写）
      const forOrder =
        ticket.source === "pack" ? line.forOrderQty : int(input.forOrderQty ?? line.forOrderQty, "本单应收");
      const excess = ticket.source === "pack" ? line.excessQty : int(input.excessQty ?? line.excessQty, "超额应收");
      if (forOrder < 0 || excess < 0) throw new BizError("数量不能为负");
      const whId = String(input.warehouseId || line.warehouseId);
      const wh = warehouseOf(db, whId);
      if (line.itemType === "variant" && wh.kind !== "finished") throw new BizError("成品请入成品仓库");
      if (line.itemType === "part" && wh.kind !== "parts") throw new BizError("配件请入配件仓库");
      line.forOrderQty = forOrder;
      line.excessQty = excess;
      line.warehouseId = whId;
    }
    if (reason) ticket.reason = reason;
    return { id: ticket.id };
  }

  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以修改已确认的入库单");
  if (ticket.status !== "confirmed" && ticket.status !== "partial") throw new BizError("当前状态不能修改");

  reverseInboundEffects(db, user, ticket);
  let partial = false;
  for (const line of ticket.lines) {
    const input = inputs.find((item: { lineId?: string }) => item.lineId === line.id);
    const actualFor =
      input && input.actualForOrder !== undefined && input.actualForOrder !== ""
        ? int(input.actualForOrder, "本单实收")
        : line.forOrderQty;
    const actualEx =
      input && input.actualExcess !== undefined && input.actualExcess !== ""
        ? int(input.actualExcess, "超额实收")
        : line.excessQty;
    if (actualFor < 0 || actualEx < 0) throw new BizError("实收不能为负");
    if (actualFor > line.forOrderQty || actualEx > line.excessQty) throw new BizError("实收不能超过应收数量");
    if (actualFor < line.forOrderQty || actualEx < line.excessQty) partial = true;
    const whId = String(input?.warehouseId || line.warehouseId);
    applyInboundLineReceipt(db, user, ticket, line, actualFor, actualEx, whId);
  }
  if (partial && !reason && !ticket.reason) throw new BizError("实收少于应收，请填写原因");
  ticket.status = partial ? "partial" : "confirmed";
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.name;
  if (reason) ticket.reason = reason;

  if (ticket.orderId) {
    const order = mustOrder(db, ticket.orderId);
    refreshOrderAfterInbound(db, order);
    const poolSum = ticket.lines.reduce((sum, line) => sum + (line.actualForOrder || 0), 0);
    const excessSum = ticket.lines.reduce((sum, line) => sum + (line.actualExcess || 0), 0);
    pushEvent(order, user.name, "入库修改", `${ticket.ticketNo} 已改：本单池 ${poolSum} 箱，公共库存 ${excessSum} 箱${reason ? `。${reason}` : ""}`);
    notify(db, ["sales", "packaging"], "入库已修改", `${order.orderNo} 的 ${ticket.ticketNo} 已由仓库修改。`, `/warehouse/inbound/${ticket.id}`);
  }
  return { id: ticket.id };
}

const SHIPPABLE = new Set(["ready_to_deliver", "in_production", "production_done", "partial_delivered"]);

function assertShippable(order: SalesOrder) {
  if (!SHIPPABLE.has(order.status)) throw new BizError("当前订单还不能送货");
}

function planShip(order: SalesOrder, inputs: { lineId?: string; qty?: unknown }[]) {
  if (!Array.isArray(inputs) || inputs.length === 0) throw new BizError("请填写送货数量");
  const planned: { line: OrderLine; qty: number; fromReserved: number; fromPool: number }[] = [];
  for (const input of inputs) {
    const qty = int(input.qty, "送货数量");
    if (qty === 0) continue;
    if (qty < 0) throw new BizError("送货数量不能为负");
    const line = order.lines.find((item) => item.id === input.lineId);
    if (!line) throw new BizError("订单行不存在");
    const demandLeft = line.boxCount - line.deliveredQty;
    const ready = line.reservedRemaining + line.orderPool;
    if (qty > demandLeft) throw new BizError(`${line.color} 送货不能超过订单需求，还可送 ${demandLeft} 箱`);
    if (qty > ready) throw new BizError(`${line.color} 当前可出只有 ${ready} 箱（占用 ${line.reservedRemaining} + 本单池 ${line.orderPool}）`);
    const fromReserved = Math.min(line.reservedRemaining, qty);
    planned.push({ line, qty, fromReserved, fromPool: qty - fromReserved });
  }
  if (planned.length === 0) throw new BizError("送货数量要大于 0");
  return planned;
}

function applyShip(db: DB, user: Actor, order: SalesOrder, planned: ReturnType<typeof planShip>, ticketNo: string) {
  for (const item of planned) {
    if (item.fromReserved > 0) {
      const stock = getStock(db, "variant", item.line.variantId, item.line.warehouseId, item.line.productId);
      if (stock.reserved < item.fromReserved || stock.onHand < item.fromReserved) throw new BizError("占用库存不足，无法出库");
      stock.onHand -= item.fromReserved;
      stock.reserved -= item.fromReserved;
      item.line.reservedRemaining -= item.fromReserved;
      ledger(db, {
        type: "outbound",
        itemType: "variant",
        itemId: item.line.variantId,
        warehouseId: item.line.warehouseId,
        deltaOnHand: -item.fromReserved,
        deltaReserved: -item.fromReserved,
        refType: "outbound",
        refId: ticketNo,
        actor: user.name,
        note: `${ticketNo} 核销占用 ${item.line.color} ${item.fromReserved} 箱`,
      });
    }
    if (item.fromPool > 0) {
      item.line.orderPool -= item.fromPool;
      ledger(db, {
        type: "outbound",
        itemType: "variant",
        itemId: item.line.variantId,
        warehouseId: item.line.warehouseId,
        deltaOnHand: 0,
        deltaReserved: 0,
        refType: "outbound",
        refId: ticketNo,
        actor: user.name,
        note: `${ticketNo} 本单池出库 ${item.line.color} ${item.fromPool} 箱`,
      });
    }
    item.line.deliveredQty += item.qty;
  }
  const done = order.lines.every((line) => line.deliveredQty >= line.boxCount);
  const any = order.lines.some((line) => line.deliveredQty > 0);
  if (done) order.status = "fully_delivered";
  else if (any) order.status = "partial_delivered";
  order.awaitingInbound = db.inbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "pending");
}

function shipProgress(order: SalesOrder) {
  return shipProgressText(order);
}

function refreshOrderShipStatus(order: SalesOrder, db: DB) {
  const done = order.lines.every((line) => line.deliveredQty >= line.boxCount);
  const any = order.lines.some((line) => line.deliveredQty > 0);
  if (done) order.status = "fully_delivered";
  else if (any) order.status = "partial_delivered";
  else if (SHIPPABLE.has(order.status) || order.status === "fully_delivered" || order.status === "partial_delivered") {
    if (order.awaitingInbound || order.lines.some((line) => line.qtyToProduce > 0)) order.status = "in_production";
    else if (order.lines.every((line) => line.qtyFromStock >= line.boxCount)) order.status = "ready_to_deliver";
    else order.status = "production_done";
  }
  order.awaitingInbound = db.inbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "pending");
}

/** 冲回已确认出库 */
function reverseShip(db: DB, user: Actor, order: SalesOrder, ticket: OutboundTicket) {
  for (const line of ticket.lines) {
    const orderLine = order.lines.find((item) => item.id === line.orderLineId);
    if (!orderLine) throw new BizError("订单行不存在，无法改出库单");
    const fromReserved = line.fromReserved || 0;
    const fromPool = line.fromPool || 0;
    if (fromReserved + fromPool <= 0 && line.qty > 0) {
      throw new BizError("旧出库明细缺少占用/本单池拆分，无法自动冲回，请联系管理员");
    }
    if (orderLine.deliveredQty < line.qty) throw new BizError("订单已送数量异常，无法冲回出库");
    if (fromReserved > 0) {
      const stock = getStock(db, "variant", orderLine.variantId, orderLine.warehouseId, orderLine.productId);
      stock.onHand += fromReserved;
      stock.reserved += fromReserved;
      orderLine.reservedRemaining += fromReserved;
      ledger(db, {
        type: "adjust",
        itemType: "variant",
        itemId: orderLine.variantId,
        warehouseId: orderLine.warehouseId,
        deltaOnHand: fromReserved,
        deltaReserved: fromReserved,
        refType: "outbound",
        refId: ticket.ticketNo,
        actor: user.name,
        note: `${ticket.ticketNo} 修改冲回占用 ${orderLine.color} +${fromReserved} 箱`,
      });
    }
    if (fromPool > 0) {
      orderLine.orderPool += fromPool;
      ledger(db, {
        type: "adjust",
        itemType: "variant",
        itemId: orderLine.variantId,
        warehouseId: orderLine.warehouseId,
        deltaOnHand: 0,
        deltaReserved: 0,
        refType: "outbound",
        refId: ticket.ticketNo,
        actor: user.name,
        note: `${ticket.ticketNo} 修改冲回本单池 ${orderLine.color} +${fromPool} 箱`,
      });
    }
    orderLine.deliveredQty -= line.qty;
  }
  refreshOrderShipStatus(order, db);
}

function updateOutbound(db: DB, user: Actor, payload: Record<string, any>) {
  const ticket = mustOutbound(db, String(payload.id || ""));
  if (ticket.status === "rejected") throw new BizError("已驳回的出库单不能修改");
  const order = mustOrder(db, ticket.orderId);
  const note = payload.note !== undefined ? text(payload.note) : ticket.note;
  const address = payload.address !== undefined ? text(payload.address) : ticket.address;
  const inputs = Array.isArray(payload.lines) ? payload.lines : ticket.lines.map((line) => ({ lineId: line.orderLineId, qty: line.qty }));

  if (ticket.status === "requested") {
    if (!allow(user.activeRole, ["sales", "warehouse"])) throw new BizError("只有销售或仓库可以修改发货申请");
    if (user.activeRole === "sales" && order.creatorId !== user.id) {
      throw new BizError("只能修改自己的发货申请");
    }
    const planned = planShip(
      order,
      inputs.map((item: { lineId?: string; id?: string; qty?: unknown }) => ({
        lineId: item.lineId || ticket.lines.find((line) => line.id === item.id)?.orderLineId,
        qty: item.qty,
      })),
    );
    ticket.lines = planned.map((item) => {
      const old = ticket.lines.find((line) => line.orderLineId === item.line.id);
      return {
        id: old?.id || uid("cl"),
        orderLineId: item.line.id,
        name: `${item.line.sku} ${item.line.productName}`,
        color: item.line.color,
        unit: "箱",
        qty: item.qty,
      };
    });
    ticket.address = address;
    ticket.note = note;
    pushEvent(order, user.name, "改发出库", `${ticket.ticketNo} 已修改申请数量`);
    notify(db, ["warehouse", "sales"], "出库申请已改", `${order.orderNo} 的 ${ticket.ticketNo} 已修改。`, `/warehouse/outbound/${ticket.id}`);
    return { id: ticket.id };
  }

  if (ticket.status !== "shipped") throw new BizError("当前状态不能修改");
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以修改已确认的出库单");
  reverseShip(db, user, order, ticket);
  assertShippable(order);
  const planned = planShip(
    order,
    inputs.map((item: { lineId?: string; id?: string; qty?: unknown }) => ({
      lineId: item.lineId || ticket.lines.find((line) => line.id === item.id)?.orderLineId,
      qty: item.qty,
    })),
  );
  applyShip(db, user, order, planned, ticket.ticketNo);
  ticket.lines = planned.map((item) => {
    const old = ticket.lines.find((line) => line.orderLineId === item.line.id);
    return {
      id: old?.id || uid("cl"),
      orderLineId: item.line.id,
      name: `${item.line.sku} ${item.line.productName}`,
      color: item.line.color,
      unit: "箱",
      qty: item.qty,
      fromReserved: item.fromReserved,
      fromPool: item.fromPool,
    };
  });
  ticket.address = address;
  ticket.note = note;
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.id;
  ticket.confirmedByName = user.name;
  const qty = planned.reduce((sum, item) => sum + item.qty, 0);
  pushEvent(order, user.name, "出库修改", `${ticket.ticketNo} 已改确认 ${qty} 箱。${shipProgress(order)}`);
  notify(db, ["sales", "warehouse"], "出库已修改", `${order.orderNo} 的 ${ticket.ticketNo} 已由仓库修改。${shipProgress(order)}`, `/warehouse/outbound/${ticket.id}`);
  return { id: ticket.id };
}

function makeOutbound(db: DB, user: Actor, order: SalesOrder, planned: ReturnType<typeof planShip>, status: "requested" | "shipped", note: string): OutboundTicket {
  const ticket: OutboundTicket = {
    id: uid("ck"),
    ticketNo: nextNo(db, "CK"),
    orderId: order.id,
    orderNo: order.orderNo,
    customerName: order.customerName,
    address: order.address,
    status,
    note,
    lines: planned.map((item) => ({
      id: uid("cl"),
      orderLineId: item.line.id,
      name: `${item.line.sku} ${item.line.productName}`,
      color: item.line.color,
      unit: "箱",
      qty: item.qty,
      fromReserved: status === "shipped" ? item.fromReserved : undefined,
      fromPool: status === "shipped" ? item.fromPool : undefined,
    })),
    requestedAt: nowIso(),
    requestedBy: user.id,
    requestedByName: user.name,
  };
  if (status === "shipped") {
    ticket.confirmedAt = nowIso();
    ticket.confirmedBy = user.id;
    ticket.confirmedByName = user.name;
  }
  db.outbounds.unshift(ticket);
  return ticket;
}

function requestOutbound(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以申请发货");
  const order = mustOrder(db, String(payload.orderId || ""));
  assertSalesOwnsOrder(user, order);
  assertShippable(order);
  if (db.outbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "requested")) {
    throw new BizError("已有待仓库确认的发货申请");
  }
  const planned = planShip(order, payload.lines || []);
  const ticket = makeOutbound(db, user, order, planned, "requested", text(payload.note));
  const qty = planned.reduce((sum, item) => sum + item.qty, 0);
  pushEvent(order, user.name, "申请发货", `${ticket.ticketNo} 申请 ${qty} 箱`);
  notify(db, ["warehouse"], "发货申请", `${order.orderNo} ${order.customerName} 申请送货 ${qty} 箱，请仓库确认。`, `/warehouse/outbound`);
  return { outboundId: ticket.id };
}

function confirmOutbound(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以确认出库");
  const ticket = mustOutbound(db, id);
  if (ticket.status !== "requested") throw new BizError("这张出库单不是待确认状态");
  const order = mustOrder(db, ticket.orderId);
  assertShippable(order);
  const planned = planShip(order, ticket.lines.map((line) => ({ lineId: line.orderLineId, qty: line.qty })));
  applyShip(db, user, order, planned, ticket.ticketNo);
  ticket.lines = ticket.lines.map((line) => {
    const item = planned.find((plannedLine) => plannedLine.line.id === line.orderLineId);
    return item ? { ...line, qty: item.qty, fromReserved: item.fromReserved, fromPool: item.fromPool } : line;
  });
  ticket.status = "shipped";
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.id;
  ticket.confirmedByName = user.name;
  const qty = planned.reduce((sum, item) => sum + item.qty, 0);
  pushEvent(order, user.name, "出库送货", `${ticket.ticketNo} 确认 ${qty} 箱。${shipProgress(order)}`);
  notify(db, ["sales", "warehouse"], "已送货", `${order.orderNo} 仓库已出库 ${qty} 箱。${shipProgress(order)}。`, `/orders/${order.id}`);
}

function rejectOutbound(db: DB, user: Actor, id: string, reason: string) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以驳回发货申请");
  const why = text(reason);
  if (!why) throw new BizError("请填写驳回原因");
  const ticket = mustOutbound(db, id);
  if (ticket.status !== "requested") throw new BizError("这张出库单不是待确认状态");
  ticket.status = "rejected";
  ticket.note = why;
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.id;
  ticket.confirmedByName = user.name;
  const order = mustOrder(db, ticket.orderId);
  pushEvent(order, user.name, "驳回发货", `${ticket.ticketNo}：${why}`);
  notify(db, ["sales"], "发货申请被驳回", `${order.orderNo}：${why}`, `/orders/${order.id}`);
}

/** 销售撤回尚未确认的发货申请（库存未扣，可再申请） */
function cancelOutbound(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales"])) throw new BizError("只有销售可以撤回发货申请");
  const ticket = mustOutbound(db, id);
  if (ticket.status !== "requested") throw new BizError("只能撤回待仓库确认的发货申请");
  const order = mustOrder(db, ticket.orderId);
  if (user.activeRole === "sales" && order.creatorId !== user.id && ticket.requestedBy !== user.id) {
    throw new BizError("只能撤回自己的发货申请");
  }
  ticket.status = "cancelled";
  ticket.confirmedAt = nowIso();
  ticket.confirmedBy = user.id;
  ticket.confirmedByName = user.name;
  pushEvent(order, user.name, "撤回发货", `${ticket.ticketNo} 销售撤回申请`);
  notify(db, ["warehouse"], "发货申请已撤回", `${order.orderNo} 的 ${ticket.ticketNo} 已由销售撤回，无需再出库。`, `/warehouse/outbound`);
  return { id: ticket.id };
}

type ReturnApplyItem = { line: OrderLine; qty: number; disposition: ReturnDisposition };

function parseReturnInputs(
  order: SalesOrder,
  inputs: any[],
  allowExtraByLineId: Record<string, number> = {},
): ReturnApplyItem[] {
  if (!Array.isArray(inputs) || inputs.length === 0) throw new BizError("请填写退回数量");
  const applied: ReturnApplyItem[] = [];
  for (const input of inputs) {
    const qty = int(input.qty, "退回数量");
    if (qty === 0) continue;
    if (qty < 0) throw new BizError("退回数量不能为负");
    const line = order.lines.find((item) => item.id === String(input.lineId || ""));
    if (!line) throw new BizError("订单行不存在");
    const max = line.deliveredQty + (allowExtraByLineId[line.id] || 0);
    if (qty > max) throw new BizError(`${line.color} 退回不能超过已送 ${max} 箱`);
    const disposition: ReturnDisposition | "" =
      input.disposition === "free" ? "free" : input.disposition === "hold" ? "hold" : "";
    if (!disposition) throw new BizError(`${line.color} 请选择继续占用或归入自由库存`);
    applied.push({ line, qty, disposition });
  }
  if (applied.length === 0) throw new BizError("退回数量要大于 0");
  return applied;
}

/** 冲回某张退货单对订单行与库存的影响 */
function undoReturnEffects(db: DB, user: Actor, order: SalesOrder, record: GoodsReturn) {
  for (const retLine of record.lines) {
    const line = order.lines.find((item) => item.id === retLine.orderLineId);
    if (!line) throw new BizError(`订单行不存在，无法冲回退货 ${record.returnNo}`);
    const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
    if (stock.onHand < retLine.qty) {
      throw new BizError(`${line.color} 现存不足，无法冲回退货（可能已再发货），请先处理库存`);
    }
    if (retLine.disposition === "hold") {
      if (stock.reserved < retLine.qty || line.reservedRemaining < retLine.qty) {
        throw new BizError(`${line.color} 占用已被动用，无法冲回该退货单`);
      }
      stock.onHand -= retLine.qty;
      stock.reserved -= retLine.qty;
      line.reservedRemaining -= retLine.qty;
      ledger(db, {
        type: "adjust",
        itemType: "variant",
        itemId: line.variantId,
        warehouseId: line.warehouseId,
        deltaOnHand: -retLine.qty,
        deltaReserved: -retLine.qty,
        refType: "return",
        refId: record.returnNo,
        actor: user.name,
        note: `${record.returnNo} 冲回占用退货 ${line.color} ${retLine.qty} 箱`,
      });
    } else {
      const free = stock.onHand - stock.reserved;
      if (free < retLine.qty) {
        throw new BizError(`${line.color} 自由库存不足，无法冲回该退货单`);
      }
      stock.onHand -= retLine.qty;
      ledger(db, {
        type: "adjust",
        itemType: "variant",
        itemId: line.variantId,
        warehouseId: line.warehouseId,
        deltaOnHand: -retLine.qty,
        deltaReserved: 0,
        refType: "return",
        refId: record.returnNo,
        actor: user.name,
        note: `${record.returnNo} 冲回自由库存退货 ${line.color} ${retLine.qty} 箱`,
      });
    }
    line.deliveredQty += retLine.qty;
    line.returnedQty = Math.max(0, (line.returnedQty || 0) - retLine.qty);
  }
}

function applyReturnEffects(
  db: DB,
  user: Actor,
  returnNo: string,
  applied: ReturnApplyItem[],
): GoodsReturnLine[] {
  return applied.map((item) => {
    item.line.deliveredQty -= item.qty;
    item.line.returnedQty = (item.line.returnedQty || 0) + item.qty;
    const stock = getStock(db, "variant", item.line.variantId, item.line.warehouseId, item.line.productId);
    if (item.disposition === "hold") {
      stock.onHand += item.qty;
      stock.reserved += item.qty;
      item.line.reservedRemaining += item.qty;
      ledger(db, {
        type: "inbound",
        itemType: "variant",
        itemId: item.line.variantId,
        warehouseId: item.line.warehouseId,
        deltaOnHand: item.qty,
        deltaReserved: item.qty,
        refType: "return",
        refId: returnNo,
        actor: user.name,
        note: `${returnNo} 退货回仓并占用本单 ${item.line.color} ${item.qty} 箱`,
      });
    } else {
      stock.onHand += item.qty;
      ledger(db, {
        type: "inbound",
        itemType: "variant",
        itemId: item.line.variantId,
        warehouseId: item.line.warehouseId,
        deltaOnHand: item.qty,
        deltaReserved: 0,
        refType: "return",
        refId: returnNo,
        actor: user.name,
        note: `${returnNo} 退货归入自由库存 ${item.line.color} ${item.qty} 箱`,
      });
    }
    return {
      orderLineId: item.line.id,
      name: `${item.line.sku} ${item.line.productName}`,
      color: item.line.color,
      qty: item.qty,
      disposition: item.disposition,
    };
  });
}

function returnSummary(lines: GoodsReturnLine[]) {
  return lines
    .map((line) => `${line.color}${line.qty}箱(${line.disposition === "hold" ? "继续占用" : "自由库存"})`)
    .join("、");
}

/**
 * 仓管登记客户退货：减少已送数量，实物回仓。
 * hold = 继续占用给本单（可再发）；free = 归入自由成品库存。
 */
function returnOutbound(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以登记退货");
  ensureReturns(db);
  const order = mustOrder(db, String(payload.orderId || ""));
  if (order.status === "cancelled") throw new BizError("已取消的订单不能退货");
  const note = text(payload.note);
  const applied = parseReturnInputs(order, Array.isArray(payload.lines) ? payload.lines : []);
  const returnNo = nextNo(db, "TH");
  const returnLines = applyReturnEffects(db, user, returnNo, applied);

  const record: GoodsReturn = {
    id: uid("th"),
    returnNo,
    orderId: order.id,
    orderNo: order.orderNo,
    customerName: order.customerName,
    note,
    lines: returnLines,
    creatorId: user.id,
    creatorName: user.name,
    createdAt: nowIso(),
  };
  db.returns.unshift(record);
  refreshOrderShipStatus(order, db);
  order.updatedAt = nowIso();
  const summary = returnSummary(returnLines);
  pushEvent(order, user.name, "客户退货", `${returnNo} ${summary}${note ? `；${note}` : ""}`);
  notify(
    db,
    ["sales", "warehouse"],
    "客户退货",
    `${order.orderNo} ${order.customerName} 退回 ${returnLines.reduce((sum, line) => sum + line.qty, 0)} 箱：${summary}`,
    `/orders/${order.id}`,
  );
  return { id: record.id, returnNo };
}

/** 修改退货单：先冲回原记录，再按新明细重登 */
function updateReturn(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以修改退货");
  ensureReturns(db);
  const id = String(payload.id || "");
  const record = db.returns.find((item) => item.id === id);
  if (!record) throw new BizError("退货单不存在");
  const order = mustOrder(db, record.orderId);
  if (order.status === "cancelled") throw new BizError("已取消的订单不能改退货");
  const note = text(payload.note);
  const allowExtra: Record<string, number> = {};
  for (const line of record.lines) {
    allowExtra[line.orderLineId] = (allowExtra[line.orderLineId] || 0) + line.qty;
  }
  const applied = parseReturnInputs(order, Array.isArray(payload.lines) ? payload.lines : [], allowExtra);
  undoReturnEffects(db, user, order, record);
  const returnLines = applyReturnEffects(db, user, record.returnNo, applied);
  record.lines = returnLines;
  record.note = note;
  refreshOrderShipStatus(order, db);
  order.updatedAt = nowIso();
  const summary = returnSummary(returnLines);
  pushEvent(order, user.name, "修改退货", `${record.returnNo} ${summary}${note ? `；${note}` : ""}`);
  notify(
    db,
    ["sales", "warehouse"],
    "退货已修改",
    `${order.orderNo} ${record.returnNo} 已改为：${summary}`,
    `/orders/${order.id}`,
  );
  return { id: record.id, returnNo: record.returnNo };
}

/** 删除退货单：冲回库存与已送数量 */
function deleteReturn(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以删除退货");
  ensureReturns(db);
  const idx = db.returns.findIndex((item) => item.id === id);
  if (idx < 0) throw new BizError("退货单不存在");
  const record = db.returns[idx];
  const order = mustOrder(db, record.orderId);
  undoReturnEffects(db, user, order, record);
  db.returns.splice(idx, 1);
  refreshOrderShipStatus(order, db);
  order.updatedAt = nowIso();
  const summary = returnSummary(record.lines);
  pushEvent(order, user.name, "删除退货", `删除 ${record.returnNo}：${summary}`);
  notify(
    db,
    ["sales", "warehouse"],
    "退货已删除",
    `${order.orderNo} 已删除退货单 ${record.returnNo}`,
    `/orders/${order.id}`,
  );
  return { id };
}

function directShip(_db: DB, _user: Actor, _payload: Record<string, any>) {
  throw new BizError("出库必须先由销售提交发货申请，仓库再确认");
}

function adjustStock(db: DB, user: Actor, payload: Record<string, any>) {
  const reason = text(payload.reason) || "库存调整";
  const itemType = payload.itemType === "part" ? "part" : payload.itemType === "variant" ? "variant" : null;
  if (!itemType) throw new BizError("请选择成品或配件");
  if (itemType === "part") {
    if (!allow(user.activeRole, ["packaging", "machine"])) throw new BizError("只有机器房、三楼或管理员可以调整配件库存");
  } else if (!allow(user.activeRole, ["warehouse"])) {
    throw new BizError("只有仓库可以调整库存");
  }
  const delta = int(payload.delta, "调整数量");
  if (delta === 0) throw new BizError("调整数量不能为 0");
  const warehouseId = String(payload.warehouseId || "");
  const wh = warehouseOf(db, warehouseId);
  if (itemType === "variant" && wh.kind !== "finished") throw new BizError("成品库存在成品仓库");
  if (itemType === "part" && wh.kind !== "parts") throw new BizError("配件库存在配件仓库");
  const itemId = String(payload.itemId || "");
  let productId: string | undefined;
  if (itemType === "variant") {
    const product = db.products.find((item) => item.variants.some((variant) => variant.id === itemId));
    if (!product) throw new BizError("颜色规格不存在");
    productId = product.id;
  } else if (!db.parts.some((item) => item.id === itemId)) {
    throw new BizError("配件不存在");
  }
  const stock = getStock(db, itemType, itemId, warehouseId, productId);
  if (stock.onHand + delta < stock.reserved) throw new BizError("调整后现存不能小于已占用");
  if (stock.onHand + delta < 0) throw new BizError("调整后现存不能为负");
  stock.onHand += delta;
  ledger(db, {
    type: "adjust",
    itemType,
    itemId,
    warehouseId,
    deltaOnHand: delta,
    deltaReserved: 0,
    refType: "adjust",
    refId: stock.id,
    actor: user.name,
    note: reason,
  });
}

/** 库存查询页：直接改成品库存数量与下限；占用由订单占用决定，不可手改 */
function setFinishedStock(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["warehouse"])) throw new BizError("只有仓库可以修改成品库存");
  const variantId = String(payload.variantId || payload.itemId || "");
  if (!variantId) throw new BizError("请选择颜色规格");
  const product = db.products.find((item) => item.variants.some((variant) => variant.id === variantId));
  if (!product) throw new BizError("颜色规格不存在");
  const variant = product.variants.find((item) => item.id === variantId)!
  const warehouseId = String(payload.warehouseId || product.warehouseId);
  const wh = warehouseOf(db, warehouseId);
  if (wh.kind !== "finished") throw new BizError("成品库存在成品仓库");

  let changed = false;
  if (payload.stockLower !== undefined && payload.stockLower !== null && payload.stockLower !== "") {
    const lower = Math.max(0, int(payload.stockLower, "库存下限"));
    if (variant.stockLower !== lower) {
      variant.stockLower = lower;
      product.updatedAt = nowIso();
      changed = true;
    }
  }
  if (payload.onHand !== undefined && payload.onHand !== null && payload.onHand !== "") {
    const onHand = int(payload.onHand, "成品库存");
    if (onHand < 0) throw new BizError("成品库存不能为负");
    const stock = getStock(db, "variant", variantId, warehouseId, product.id);
    if (onHand < stock.reserved) throw new BizError(`成品库存不能小于占用库存 ${stock.reserved} 箱`);
    const delta = onHand - stock.onHand;
    if (delta !== 0) {
      stock.onHand = onHand;
      ledger(db, {
        type: "adjust",
        itemType: "variant",
        itemId: variantId,
        warehouseId,
        deltaOnHand: delta,
        deltaReserved: 0,
        refType: "adjust",
        refId: stock.id,
        actor: user.name,
        note: text(payload.reason) || `库存查询改为 ${onHand} 箱`,
      });
      changed = true;
    }
  }
  if (!changed) throw new BizError("没有需要保存的修改");
  return { variantId, warehouseId };
}

function saveProduct(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales", "warehouse", "packaging"])) throw new BizError("只有销售、仓库、包装或管理员可以维护产品");
  const name = text(payload.name);
  const sku = text(payload.sku);
  if (!name) throw new BizError("请填写产品名称");
  if (!sku) throw new BizError("请填写条形码");
  const warehouseId = String(payload.warehouseId || "");
  const wh = warehouseOf(db, warehouseId);
  if (wh.kind !== "finished") throw new BizError("成品默认仓库请选择成品仓");
  const rawVariants = Array.isArray(payload.variants) ? payload.variants : [];
  if (rawVariants.length === 0) throw new BizError("请至少添加一个颜色");
  const colors = new Set<string>();
  for (const raw of rawVariants) {
    const color = text(raw.color);
    if (!color) throw new BizError("颜色不能为空");
    if (colors.has(color)) throw new BizError(`颜色「${color}」重复`);
    colors.add(color);
    const packQty = int(raw.packQty, "每箱数量");
    if (packQty <= 0) throw new BizError("每箱数量必须大于 0");
  }
  if (db.products.some((item) => item.sku === sku && item.id !== payload.id)) throw new BizError("条形码已存在");

  let product = payload.id ? db.products.find((item) => item.id === payload.id) : undefined;
  if (payload.id && !product) throw new BizError("产品不存在");
  if (!product) {
    product = {
      id: uid("p"),
      name,
      sku,
      category: text(payload.category),
      warehouseId,
      remark: text(payload.remark),
      tags: [],
      source: payload.source === "buy" ? "buy" : "make",
      variants: [],
      updatedAt: nowIso(),
    };
    db.products.unshift(product);
  } else if (product.warehouseId !== warehouseId) {
    const ids = new Set(product.variants.map((variant) => variant.id));
    const busy = db.stocks.some((row) => row.itemType === "variant" && ids.has(row.itemId) && (row.onHand !== 0 || row.reserved !== 0));
    if (busy) throw new BizError("已有库存，不能更换默认仓库");
    product.warehouseId = warehouseId;
  }

  product.name = name;
  product.sku = sku;
  product.category = text(payload.category);
  product.remark = text(payload.remark);
  product.source = payload.source === "buy" ? "buy" : "make";
  product.tags = Array.isArray(payload.tags) ? payload.tags.map((tag: unknown) => text(tag)).filter((tag: string) => ["爆款", "新品", "促销"].includes(tag)) : [];
  product.updatedAt = nowIso();

  const kept = new Set<string>();
  const nextVariants: Variant[] = [];
  for (const raw of rawVariants) {
    const existing = raw.id ? product.variants.find((variant) => variant.id === raw.id) : undefined;
    const variant: Variant = {
      id: existing?.id || uid("v"),
      color: text(raw.color),
      weight: Math.max(0, price(raw.weight ?? 0, "重量")),
      packQty: int(raw.packQty, "每箱数量"),
      outerSize: text(raw.outerSize),
      stockLower: Math.max(0, int(raw.stockLower ?? 0, "库存下限")),
      salePrice: Math.max(0, price(raw.salePrice ?? 0, "售价")),
      costPrice: raw.costPrice === undefined || raw.costPrice === "" ? existing?.costPrice || 0 : Math.max(0, price(raw.costPrice, "进价")),
      ...(existing?.image ? { image: existing.image } : {}),
    };
    kept.add(variant.id);
    nextVariants.push(variant);
    if (!existing) {
      const initial = raw.initialOnHand === undefined || raw.initialOnHand === "" ? 0 : int(raw.initialOnHand, "期初库存");
      if (initial < 0) throw new BizError("期初库存不能为负");
      const stock = getStock(db, "variant", variant.id, product.warehouseId, product.id);
      if (initial > 0) {
        stock.onHand += initial;
        ledger(db, {
          type: "adjust",
          itemType: "variant",
          itemId: variant.id,
          warehouseId: product.warehouseId,
          deltaOnHand: initial,
          deltaReserved: 0,
          refType: "product",
          refId: product.id,
          actor: user.name,
          note: `${sku} ${variant.color} 期初库存`,
        });
      }
    }
  }
  for (const old of product.variants) {
    if (kept.has(old.id)) continue;
    if (db.orders.some((order) => order.lines.some((line) => line.variantId === old.id) && order.status !== "cancelled")) {
      throw new BizError(`${old.color} 已被订单使用，不能删除`);
    }
    const rows = db.stocks.filter((row) => row.itemType === "variant" && row.itemId === old.id);
    if (rows.some((row) => row.onHand !== 0 || row.reserved !== 0)) throw new BizError(`${old.color} 仍有库存或占用，不能删除`);
    db.stocks = db.stocks.filter((row) => !(row.itemType === "variant" && row.itemId === old.id));
    clearProductSlot(product.id, colorSlot(old.id));
  }
  product.variants = nextVariants;
  return { id: product.id, variantIds: JSON.stringify(Object.fromEntries(nextVariants.map((variant) => [variant.color, variant.id]))) };
}

function productFileId(productId: string, slot: string) {
  const base = createHash("sha1").update(productId).digest("hex").slice(0, 12);
  if (!slot || slot === "main") return base;
  const extra = createHash("sha1").update(slot).digest("hex").slice(0, 8);
  return `${base}-${extra}`;
}

function clearProductSlot(productId: string, slot: string) {
  const dir = path.join(process.cwd(), "public", "product-images");
  const fileId = productFileId(productId, slot);
  for (const ext of ["jpg", "png", "webp"]) {
    const file = path.join(dir, `${fileId}.${ext}`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}

function colorSlot(variantId: string) {
  return `color:${variantId}`;
}

function saveProductImage(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales", "warehouse", "packaging"])) throw new BizError("只有销售、仓库、包装或管理员可以维护产品图片");
  const product = db.products.find((item) => item.id === String(payload.productId || ""));
  if (!product) throw new BizError("产品不存在");
  const slot = String(payload.slot || "main");
  const variant = slot === "color" ? product.variants.find((item) => item.id === String(payload.variantId || "")) : undefined;
  if (slot === "color" && !variant) throw new BizError("颜色不存在");
  const fileSlot = slot === "color" ? colorSlot(variant!.id) : slot;
  const raw = String(payload.image || "");
  if (!raw) {
    clearProductSlot(product.id, fileSlot);
    assignProductImage(product, slot, variant, "");
    return { id: product.id };
  }
  const match = raw.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) throw new BizError("请上传图片");
  const buf = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (buf.length < 32 || buf.length > 500_000) throw new BizError("图片太大，请换一张小一点的");
  const ext = match[1] === "png" ? "png" : match[1] === "webp" ? "webp" : "jpg";
  const dir = path.join(process.cwd(), "public", "product-images");
  const fileId = productFileId(product.id, fileSlot);
  fs.mkdirSync(dir, { recursive: true });
  for (const old of ["jpg", "png", "webp"]) {
    if (old === ext) continue;
    const file = path.join(dir, `${fileId}.${old}`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  fs.writeFileSync(path.join(dir, `${fileId}.${ext}`), buf);
  assignProductImage(product, slot, variant, `/product-images/${fileId}.${ext}?v=${Date.now()}`);
  product.updatedAt = nowIso();
  return { id: product.id };
}

function assignProductImage(product: Product, slot: string, variant: Variant | undefined, url: string) {
  if (slot === "sub1" || slot === "sub2") {
    const next = [product.subImages?.[0] || "", product.subImages?.[1] || ""];
    next[slot === "sub1" ? 0 : 1] = url;
    product.subImages = next.some(Boolean) ? next : [];
    return;
  }
  if (slot === "color" && variant) {
    variant.image = url;
    return;
  }
  product.image = url;
}

function deleteProduct(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["sales", "warehouse"])) throw new BizError("只有销售、仓库或管理员可以删除产品");
  const product = db.products.find((item) => item.id === id);
  if (!product) throw new BizError("产品不存在");
  if (db.orders.some((order) => order.status !== "cancelled" && order.lines.some((line) => line.productId === id))) {
    throw new BizError("产品已被订单使用，不能删除");
  }
  const ids = new Set(product.variants.map((variant) => variant.id));
  if (db.stocks.some((row) => row.itemType === "variant" && ids.has(row.itemId) && (row.onHand !== 0 || row.reserved !== 0))) {
    throw new BizError("产品仍有库存或占用，不能删除");
  }
  db.products = db.products.filter((item) => item.id !== id);
  db.stocks = db.stocks.filter((row) => !(row.itemType === "variant" && ids.has(row.itemId)));
  clearProductSlot(product.id, "main");
  clearProductSlot(product.id, "sub1");
  clearProductSlot(product.id, "sub2");
  for (const variant of product.variants) clearProductSlot(product.id, colorSlot(variant.id));
}

function savePart(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging", "machine"])) throw new BizError("只有包装、机器房或管理员可以维护配件");
  const name = text(payload.name);
  const sku = text(payload.sku);
  if (!name || !sku) throw new BizError("请填写配件名称和编码");
  const warehouseId = String(payload.warehouseId || "");
  const wh = warehouseOf(db, warehouseId);
  if (wh.kind !== "parts") throw new BizError("配件请放在配件仓库");
  if (db.parts.some((item) => item.sku === sku && item.id !== payload.id)) throw new BizError("配件编码已存在");
  let part = payload.id ? db.parts.find((item) => item.id === payload.id) : undefined;
  if (payload.id && !part) throw new BizError("配件不存在");
  if (!part) {
    part = {
      id: uid("pt"),
      name,
      sku,
      spec: text(payload.spec),
      unit: text(payload.unit) || "个",
      warehouseId,
      stockLower: 0,
      remark: "",
    };
    db.parts.unshift(part);
    const initial = payload.initialOnHand === undefined || payload.initialOnHand === "" ? 0 : int(payload.initialOnHand, "期初库存");
    if (initial < 0) throw new BizError("期初库存不能为负");
    if (initial > 0) {
      const stock = getStock(db, "part", part.id, warehouseId);
      stock.onHand += initial;
      ledger(db, {
        type: "adjust",
        itemType: "part",
        itemId: part.id,
        warehouseId,
        deltaOnHand: initial,
        deltaReserved: 0,
        refType: "part",
        refId: part.id,
        actor: user.name,
        note: `${sku} 期初库存`,
      });
    }
  }
  part.name = name;
  part.sku = sku;
  part.spec = text(payload.spec);
  part.unit = text(payload.unit) || "个";
  part.warehouseId = warehouseId;
  part.stockLower = Math.max(0, int(payload.stockLower ?? 0, "库存下限"));
  part.remark = text(payload.remark);
  // 编辑时可直接改现存（与成品库存查询改数类似）
  if (payload.id && payload.onHand !== undefined && payload.onHand !== null && payload.onHand !== "") {
    const onHand = int(payload.onHand, "现存");
    if (onHand < 0) throw new BizError("现存不能为负");
    const stock = getStock(db, "part", part.id, warehouseId);
    if (onHand < stock.reserved) throw new BizError(`现存不能小于已占用 ${stock.reserved}`);
    const delta = onHand - stock.onHand;
    if (delta !== 0) {
      stock.onHand = onHand;
      ledger(db, {
        type: "adjust",
        itemType: "part",
        itemId: part.id,
        warehouseId,
        deltaOnHand: delta,
        deltaReserved: 0,
        refType: "part",
        refId: part.id,
        actor: user.name,
        note: text(payload.reason) || `${sku} 档案改为现存 ${onHand}`,
      });
    }
  }
  return { id: part.id };
}

function savePartImage(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["packaging", "machine"])) throw new BizError("只有包装、机器房或管理员可以维护配件");
  const part = db.parts.find((item) => item.id === String(payload.partId || ""));
  if (!part) throw new BizError("配件不存在");
  const raw = String(payload.image || "");
  const dir = path.join(process.cwd(), "public", "part-images");
  const fileId = createHash("sha1").update(part.name).digest("hex").slice(0, 12);
  const siblings = db.parts.filter((item) => item.name === part.name);
  if (!raw) {
    for (const ext of ["jpg", "png", "webp"]) {
      const file = path.join(dir, `${fileId}.${ext}`);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    for (const item of siblings) item.image = "";
    return { id: part.id };
  }
  const match = raw.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) throw new BizError("请上传图片");
  const buf = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (buf.length < 32 || buf.length > 500_000) throw new BizError("图片太大，请换一张小一点的");
  const ext = match[1] === "png" ? "png" : match[1] === "webp" ? "webp" : "jpg";
  fs.mkdirSync(dir, { recursive: true });
  for (const old of ["jpg", "png", "webp"]) {
    if (old === ext) continue;
    const file = path.join(dir, `${fileId}.${old}`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  fs.writeFileSync(path.join(dir, `${fileId}.${ext}`), buf);
  const url = `/part-images/${fileId}.${ext}?v=${Date.now()}`;
  for (const item of siblings) item.image = url;
  return { id: part.id };
}

function deletePart(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["packaging", "machine"])) throw new BizError("只有包装、机器房或管理员可以删除配件");
  const part = db.parts.find((item) => item.id === id);
  if (!part) throw new BizError("配件不存在");
  if (db.inbounds.some((ticket) => ticket.status === "pending" && ticket.lines.some((line) => line.itemId === id))) {
    throw new BizError("配件还有待入库单，不能删除");
  }
  const rows = db.stocks.filter((row) => row.itemType === "part" && row.itemId === id);
  for (const row of rows) {
    if (row.onHand === 0 && row.reserved === 0) continue;
    ledger(db, {
      type: "adjust",
      itemType: "part",
      itemId: id,
      warehouseId: row.warehouseId,
      deltaOnHand: -row.onHand,
      deltaReserved: -row.reserved,
      refType: "part",
      refId: id,
      actor: user.name,
      note: `删除配件 ${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}，清掉现存 ${row.onHand}${part.unit}`,
    });
  }
  for (const product of db.products) {
    if (!product.bom?.some((link) => link.partId === id)) continue;
    product.bom = product.bom.filter((link) => link.partId !== id);
  }
  for (const order of db.orders) {
    if (!order.partMakes?.some((item) => item.partId === id)) continue;
    order.partMakes = order.partMakes.filter((item) => item.partId !== id);
  }
  db.parts = db.parts.filter((item) => item.id !== id);
  db.stocks = db.stocks.filter((row) => !(row.itemType === "part" && row.itemId === id));
}

function linkPartInbounds(db: DB) {
  let changed = false;
  for (const order of db.orders) {
    const wo = db.workOrders.find((item) => item.orderId === order.id && item.status !== "cancelled");
    for (const event of order.events) {
      if (event.action !== "配件入库") continue;
      const partName = event.detail.split(" 入库 ")[0];
      if (!partName) continue;
      const ticket = db.inbounds.find(
        (item) =>
          item.source === "part" &&
          !item.orderId &&
          item.createdAt === event.at &&
          item.createdBy === event.actor &&
          item.lines.some((line) => line.name === partName || line.name.endsWith(` ${partName}`)),
      );
      if (!ticket) continue;
      ticket.orderId = order.id;
      ticket.orderNo = order.orderNo;
      if (wo) {
        ticket.woId = wo.id;
        ticket.woNo = wo.woNo;
      }
      changed = true;
    }
  }
  return changed;
}

function orderPartsReady(db: DB, order: SalesOrder) {
  if ((order.partMakes || []).some((item) => item.qty > 0)) return false;
  const planned = new Map<string, number>();
  for (const line of order.lines) {
    const product = db.products.find((item) => item.id === line.productId);
    const pieces = Math.max(0, line.qtyToProduce) * line.packQty;
    for (const link of product?.bom || []) {
      planned.set(link.partId, (planned.get(link.partId) || 0) + pieces * Math.max(0, link.qty));
    }
  }
  const partIds = new Set<string>([...planned.keys(), ...(order.partIssues || []).map((item) => item.partId)]);
  if (partIds.size === 0) return false;
  for (const partId of partIds) {
    const part = db.parts.find((item) => item.id === partId);
    if (!part) return false;
    const need = planned.get(partId) || 0;
    const issued = (order.partIssues || []).filter((item) => item.partId === partId).reduce((sum, item) => sum + item.qty, 0);
    const stock = db.stocks.find((item) => item.itemType === "part" && item.itemId === partId && item.warehouseId === part.warehouseId);
    const avail = stock ? stock.onHand - stock.reserved : 0;
    if (issued + Math.max(0, avail) < need) return false;
  }
  return true;
}

function closeReadyWorkOrders(db: DB, actorName: string, order: SalesOrder) {
  if (!orderPartsReady(db, order)) return false;
  let changed = false;
  for (const wo of db.workOrders) {
    if (wo.orderId !== order.id) continue;
    if (wo.status !== "pending" && wo.status !== "in_progress") continue;
    if (wo.lines.some((line) => line.qtyCompleted < line.qtyToProduce)) continue;
    wo.status = "completed";
    wo.completedAt = nowIso();
    wo.completedBy = actorName;
    wo.completeNote = "配件已齐，没有待产";
    pushEvent(order, actorName, "生产完成", `${wo.woNo} 配件已经够用，没有待产`);
    notify(db, ["machine", "packaging", "sales"], "生产完成", `${wo.woNo}（${order.orderNo}）配件已齐，生产单完成。`, `/production/${wo.id}`);
    changed = true;
  }
  return changed;
}

function reportPart(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以配件入库");
  const part = db.parts.find((item) => item.id === payload.partId);
  if (!part) throw new BizError("配件不存在");
  const qty = int(payload.qty, "数量");
  if (qty <= 0) throw new BizError("数量必须大于 0");
  const warehouseId = String(payload.warehouseId || part.warehouseId);
  const wh = warehouseOf(db, warehouseId);
  if (wh.kind !== "parts") throw new BizError("配件请入配件仓库");
  const orderId = String(payload.orderId || "");
  const order = orderId ? db.orders.find((item) => item.id === orderId) : undefined;
  if (orderId && !order) throw new BizError("订单不存在");
  const scheduleId = String(payload.scheduleId || "");
  const schedule = scheduleId ? scheduleList(db).find((item) => item.id === scheduleId) : undefined;
  if (scheduleId && !schedule) throw new BizError("排单不存在");
  if (schedule && schedule.status !== "released") throw new BizError("这张排单还没确认");
  const wo = schedule
    ? db.workOrders.find((item) => item.id === String(payload.woId || "") && item.scheduleId === schedule.id) ||
      db.workOrders.find((item) => item.scheduleId === schedule.id && item.status === "done_pending_inbound")
    : order
      ? db.workOrders.find((item) => item.id === String(payload.woId || "") && item.orderId === order.id) ||
        db.workOrders.find((item) => item.orderId === order.id && (item.status === "pending" || item.status === "in_progress")) ||
        db.workOrders.find((item) => item.orderId === order.id && item.status !== "cancelled")
      : undefined;
  if (schedule && !wo) throw new BizError("请先由一楼确认这张排单");
  if (wo?.status === "completed") throw new BizError("这张生产单已入库完成，不能再入库");
  const stock = getStock(db, "part", part.id, warehouseId);
  stock.onHand += qty;
  let covered = 0;
  if (order) {
    const makes = order.partMakes || [];
    const make = makes.find((item) => item.partId === part.id);
    if (make) {
      covered = Math.min(qty, make.qty);
      make.qty -= covered;
      order.partMakes = makes.filter((item) => item.qty > 0);
    }
    const extra = qty - covered;
    pushEvent(
      order,
      user.name,
      "配件入库",
      extra > 0 ? `${part.name} 入库 ${qty}${part.unit}，多于待产的 ${extra}${part.unit} 进入库存` : `${part.name} 入库 ${qty}${part.unit}`,
    );
  }
  const ticket: InboundTicket = {
    id: uid("i"),
    ticketNo: nextNo(db, "RK"),
    source: "part",
    status: "confirmed",
    orderId: order?.id,
    orderNo: order?.orderNo || schedule?.scheduleNo,
    scheduleId: schedule?.id,
    woId: wo?.id,
    woNo: wo?.woNo,
    lines: [
      {
        id: uid("il"),
        itemType: "part",
        itemId: part.id,
        name: `${part.sku} ${part.name}`,
        spec: part.spec,
        unit: part.unit,
        warehouseId,
        forOrderQty: qty,
        excessQty: 0,
        actualForOrder: qty,
        actualExcess: 0,
      },
    ],
    createdAt: nowIso(),
    createdBy: user.name,
    confirmedAt: nowIso(),
    confirmedBy: user.name,
    reason: text(payload.note),
  };
  db.inbounds.unshift(ticket);
  ledger(db, {
    type: "inbound",
    itemType: "part",
    itemId: part.id,
    warehouseId,
    deltaOnHand: qty,
    deltaReserved: 0,
    refType: "inbound",
    refId: ticket.id,
    actor: user.name,
    note: `${ticket.ticketNo} 配件入库 ${part.name} +${qty}${part.unit}`,
  });
  notify(db, ["machine", "packaging"], "配件入库", `${user.name} 入库 ${part.name} ${qty}${part.unit}，单号 ${ticket.ticketNo}。`, `/parts/stock`);
  if (order) closeReadyWorkOrders(db, user.name, order);
  if (schedule && wo && wo.status === "done_pending_inbound" && scheduleAllIn(db, schedule)) {
    wo.status = "completed";
    wo.completedAt = nowIso();
    wo.completedBy = user.name;
    wo.completeNote = "配件已全部入库";
    notify(db, ["machine", "packaging"], "入库完成", `${wo.woNo}（${schedule.scheduleNo}）配件已全部入库。`, "/production/finished");
  }
  if (order && wo && wo.status === "done_pending_inbound" && !(order.partMakes || []).some((item) => item.qty > 0)) {
    const waitingGoods = db.inbounds.some((item) => item.woId === wo.id && item.source === "production" && item.status === "pending");
    if (!waitingGoods) {
      wo.status = "completed";
      wo.completedAt = nowIso();
      wo.completedBy = user.name;
      wo.completeNote = "配件已全部入库";
      pushEvent(order, user.name, "入库完成", `${wo.woNo} 配件已全部入库`);
      notify(db, ["machine", "packaging"], "入库完成", `${wo.woNo}（${order.orderNo}）配件已全部入库。`, "/production/finished");
    }
  }
  return { inboundId: ticket.id };
}

function correctPartInbound(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以更正配件入库");
  const ticket = mustInbound(db, String(payload.id || ""));
  if (ticket.source !== "part") throw new BizError("只能更正配件入库");
  if (ticket.status !== "confirmed" && ticket.status !== "partial") throw new BizError("这张入库单不能更正");
  const line = ticket.lines[0];
  if (!line || ticket.lines.length !== 1 || line.itemType !== "part") throw new BizError("这张入库单不能更正");
  const current = line.actualForOrder ?? line.forOrderQty;
  const next = int(payload.qty, "正确数量");
  if (next < 0) throw new BizError("数量不能为负");
  if (next === current) throw new BizError("数量没有变化");
  const why = text(payload.reason);
  if (!why) throw new BizError("请填写更正原因");
  if (!db.parts.some((item) => item.id === line.itemId)) throw new BizError("配件已删除，不能更正这张入库，请直接删除记录");
  const delta = next - current;
  const stock = getStock(db, "part", line.itemId, line.warehouseId);
  const avail = stock.onHand - stock.reserved;
  if (delta < 0 && -delta > avail) {
    throw new BizError(`可用库存只有 ${avail}${line.unit}，这张单最多改成 ${current - avail}`);
  }
  stock.onHand += delta;
  line.forOrderQty = next;
  line.actualForOrder = next;
  line.excessQty = 0;
  line.actualExcess = 0;
  const previous = ticket.reason ? `原备注：${ticket.reason}` : "";
  ticket.reason = `${user.name} 更正 ${current} 为 ${next}：${why}${previous ? `。${previous}` : ""}`;
  ledger(db, {
    type: "adjust",
    itemType: "part",
    itemId: line.itemId,
    warehouseId: line.warehouseId,
    deltaOnHand: delta,
    deltaReserved: 0,
    refType: "inbound",
    refId: ticket.id,
    actor: user.name,
    note: `${ticket.ticketNo} 更正 ${line.name} ${current} 改为 ${next}。${why}`,
  });
  notify(db, ["machine", "packaging"], "配件入库更正", `${ticket.ticketNo} ${line.name} 由 ${current} 改为 ${next}。${why}`, `/parts/inbound`);
}

function deletePartInbound(db: DB, user: Actor, id: string) {
  if (!allow(user.activeRole, ["machine"])) throw new BizError("只有机器房可以删除配件入库");
  const ticket = mustInbound(db, id);
  if (ticket.source !== "part") throw new BizError("只能删除配件入库");
  if (ticket.status !== "confirmed" && ticket.status !== "partial") throw new BizError("这张入库单不能删除");
  const line = ticket.lines[0];
  if (!line || ticket.lines.length !== 1 || line.itemType !== "part") throw new BizError("这张入库单不能删除");
  const qty = line.actualForOrder ?? line.forOrderQty;
  const part = db.parts.find((item) => item.id === line.itemId);
  if (qty > 0 && part) {
    const stock = getStock(db, "part", line.itemId, line.warehouseId);
    const avail = stock.onHand - stock.reserved;
    if (qty > avail) throw new BizError(`可用库存只有 ${avail}${line.unit}，这张入库已经有部分被领用，不能删除`);
    stock.onHand -= qty;
    ledger(db, {
      type: "adjust",
      itemType: "part",
      itemId: line.itemId,
      warehouseId: line.warehouseId,
      deltaOnHand: -qty,
      deltaReserved: 0,
      refType: "inbound",
      refId: ticket.id,
      actor: user.name,
      note: `${ticket.ticketNo} 删除入库，退回 ${line.name} ${qty}${line.unit}`,
    });
  }
  db.inbounds = db.inbounds.filter((item) => item.id !== ticket.id);
  notify(db, ["machine", "packaging"], "配件入库删除", `${user.name} 删除了 ${ticket.ticketNo} ${line.name} ${qty}${line.unit}。`, `/parts/inbound`);
}

function pendingOutboundQty(db: DB, orderId: string, lineId: string) {
  let sum = 0;
  for (const ticket of db.outbounds) {
    if (ticket.orderId !== orderId || ticket.status !== "requested") continue;
    for (const line of ticket.lines) {
      if (line.orderLineId === lineId) sum += line.qty;
    }
  }
  return sum;
}

/**
 * 货被调度走后，超出「仍持有箱数」的配件分配退回库存。
 * 仍持有 = 已送 + 占用剩余 + 本单池 + 在制工单；缺货部分应显示未分配。
 */
function reconcilePartIssuesAfterHoldMove(db: DB, user: Actor, order: SalesOrder) {
  const keepByPart = new Map<string, number>();
  const seen = new Set<string>();
  for (const line of order.lines) {
    if (seen.has(line.productId)) continue;
    seen.add(line.productId);
    const product = db.products.find((item) => item.id === line.productId);
    if (!product || product.source === "buy") continue;
    for (const row of order.lines) {
      if (row.productId !== line.productId) continue;
      const pendingProduce = Math.max(0, row.qtyToProduce - row.receivedForOrder);
      const openWo = openForOrderQty(db.workOrders, order.id, row.id);
      const keepBoxes = Math.min(
        Math.max(0, row.boxCount - row.deliveredQty),
        row.reservedRemaining + row.orderPool + pendingProduce + Math.max(0, openWo),
      );
      if (keepBoxes <= 0) continue;
      for (const link of product.bom || []) {
        const qty = keepBoxes * row.packQty * Math.max(0, link.qty);
        if (qty <= 0) continue;
        keepByPart.set(link.partId, (keepByPart.get(link.partId) || 0) + qty);
      }
    }
  }

  const excessByPart = new Map<string, number>();
  const partIds = new Set<string>([...(order.partIssues || []).map((item) => item.partId), ...keepByPart.keys()]);
  for (const partId of partIds) {
    const issued = issuedPartQty(order, partId);
    const keep = keepByPart.get(partId) || 0;
    if (issued > keep) excessByPart.set(partId, issued - keep);
  }
  if (!excessByPart.size) return [] as string[];

  const returned: string[] = [];
  for (const [partId, excess] of excessByPart) {
    let left = excess;
    for (const issue of order.partIssues || []) {
      if (left <= 0) break;
      if (issue.partId !== partId || issue.qty <= 0) continue;
      const take = Math.min(issue.qty, left);
      issue.qty -= take;
      left -= take;
      const stock = getStock(db, "part", issue.partId, issue.warehouseId);
      stock.onHand += take;
      ledger(db, {
        type: "inbound",
        itemType: "part",
        itemId: issue.partId,
        warehouseId: issue.warehouseId,
        deltaOnHand: take,
        deltaReserved: 0,
        refType: "order",
        refId: order.id,
        actor: user.name,
        note: `${order.orderNo} 调度后配件退回 ${issue.name} ${take}${issue.unit}`,
      });
      returned.push(`${issue.name} ${take}${issue.unit}`);
    }
  }
  order.partIssues = (order.partIssues || []).filter((item) => item.qty > 0);
  return returned;
}

/** 调度后刷新两边订单状态：源单缺货回待排/包装中；目标齐了未送→可发货(待出库)，送完→全部发货 */
function refreshOrderAfterHoldMove(db: DB, order: SalesOrder) {
  order.awaitingInbound = db.inbounds.some((ticket) => ticket.orderId === order.id && ticket.status === "pending");
  const shortage: string[] = [];
  for (const line of order.lines) {
    const shortfall = line.boxCount - line.qtyFromStock;
    if (line.qtyToProduce > 0 && line.receivedForOrder < shortfall) {
      shortage.push(`${line.color} 本单份额还差 ${shortfall - line.receivedForOrder} 箱`);
    }
  }
  order.shortageNote = shortage.join("；");

  const allSent = order.lines.every((line) => line.deliveredQty >= line.boxCount);
  const anySent = order.lines.some((line) => line.deliveredQty > 0);
  if (allSent) {
    order.status = "fully_delivered";
    order.reschedule = false;
    return;
  }
  if (anySent) {
    order.status = "partial_delivered";
    return;
  }

  const gap = orderGap(db, order);
  if (gap <= 0 && !order.awaitingInbound && shortage.length === 0) {
    // 未送但已齐 → 可发货（业务上的待出库）
    order.status = "ready_to_deliver";
    order.reschedule = false;
    return;
  }

  if (order.awaitingInbound || shortage.length > 0) {
    order.status = "in_production";
    return;
  }
  if (order.lines.some((line) => line.reservedRemaining > 0 || line.orderPool > 0 || line.qtyToProduce > 0)) {
    order.status = "in_production";
    return;
  }
  // 货已调走、本单再无可出份额 → 回到待三楼处理，可重新安排包装
  order.status = "pending_schedule";
  order.reschedule = false;
}

/** 订单占用/本单池 → 另一订单（同品同仓；包装实物数量不变，只改归属订单） */
function transferReservation(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales", "warehouse"])) throw new BizError("只有销售或仓库可以调度占用");
  const qty = int(payload.qty, "调度数量");
  if (qty <= 0) throw new BizError("调度数量必须大于 0");
  const sourceOrder = mustOrder(db, String(payload.sourceOrderId || ""));
  const targetOrder = mustOrder(db, String(payload.targetOrderId || ""));
  assertSalesOwnsOrder(user, sourceOrder);
  assertSalesOwnsOrder(user, targetOrder);
  if (sourceOrder.id === targetOrder.id && String(payload.sourceLineId) === String(payload.targetLineId)) {
    throw new BizError("不能调度到同一行");
  }
  if (!isOrderUnfinished(sourceOrder) || !isOrderUnfinished(targetOrder)) throw new BizError("只能在未完结订单之间调度");
  const sourceLine = sourceOrder.lines.find((item) => item.id === String(payload.sourceLineId || ""));
  const targetLine = targetOrder.lines.find((item) => item.id === String(payload.targetLineId || ""));
  if (!sourceLine || !targetLine) throw new BizError("订单行不存在");
  if (sourceLine.variantId !== targetLine.variantId || sourceLine.warehouseId !== targetLine.warehouseId) {
    throw new BizError("只能调度到同产品同颜色同仓库的订单行");
  }
  const movable = sourceLine.reservedRemaining + sourceLine.orderPool;
  if (movable < qty) throw new BizError(`源单可调度只有 ${movable} 箱（占用 ${sourceLine.reservedRemaining} + 本单池 ${sourceLine.orderPool}）`);
  const need = lineGap(db, targetOrder, targetLine);
  if (need <= 0) throw new BizError("目标订单这一行不缺货");
  if (qty > need) throw new BizError(`目标订单最多还能接收 ${need} 箱`);

  const fromReserved = Math.min(qty, sourceLine.reservedRemaining);
  const fromPool = qty - fromReserved;

  const pending = pendingOutboundQty(db, sourceOrder.id, sourceLine.id);
  if (pending > 0) {
    const after = {
      ...sourceLine,
      reservedRemaining: sourceLine.reservedRemaining - fromReserved,
      orderPool: sourceLine.orderPool - fromPool,
    };
    if (lineShippable(after) < pending) {
      throw new BizError(`源单已有待确认发货 ${pending} 箱，调度后可出不足，请先处理出库申请`);
    }
  }

  if (fromReserved > 0) {
    sourceLine.reservedRemaining -= fromReserved;
    sourceLine.qtyFromStock = Math.max(0, sourceLine.qtyFromStock - fromReserved);
    targetLine.reservedRemaining += fromReserved;
    targetLine.qtyFromStock += fromReserved;
  }
  if (fromPool > 0) {
    sourceLine.orderPool -= fromPool;
    sourceLine.receivedForOrder = Math.max(0, sourceLine.receivedForOrder - fromPool);
    // 生产计划随货走：源单不再挂着已调走的包装份额，否则会卡在「待入库」；实物已生产数量 producedQty 保留作痕迹
    sourceLine.qtyToProduce = Math.max(0, sourceLine.qtyToProduce - fromPool);
    targetLine.orderPool += fromPool;
    targetLine.receivedForOrder += fromPool;
  }

  const parts: string[] = [];
  if (fromReserved > 0) parts.push(`占用 ${fromReserved}`);
  if (fromPool > 0) parts.push(`本单池 ${fromPool}`);
  const detail = parts.join(" + ");

  ledger(db, {
    type: "release",
    itemType: "variant",
    itemId: sourceLine.variantId,
    warehouseId: sourceLine.warehouseId,
    deltaOnHand: 0,
    deltaReserved: 0,
    refType: "order",
    refId: sourceOrder.id,
    actor: user.name,
    note: `${sourceOrder.orderNo} 调度 ${sourceLine.color} -${qty} 箱（${detail}）→ ${targetOrder.orderNo}`,
  });
  ledger(db, {
    type: "reserve",
    itemType: "variant",
    itemId: targetLine.variantId,
    warehouseId: targetLine.warehouseId,
    deltaOnHand: 0,
    deltaReserved: 0,
    refType: "order",
    refId: targetOrder.id,
    actor: user.name,
    note: `${targetOrder.orderNo} 接收 ${targetLine.color} +${qty} 箱（${detail}）← ${sourceOrder.orderNo}`,
  });

  const returnedParts = reconcilePartIssuesAfterHoldMove(db, user, sourceOrder);
  refreshOrderAfterHoldMove(db, sourceOrder);
  refreshOrderAfterHoldMove(db, targetOrder);

  const partsNote = returnedParts.length ? `；源单配件退回 ${returnedParts.join("，")}` : "";
  pushEvent(
    sourceOrder,
    user.name,
    "占用调度",
    `将 ${sourceLine.sku} ${sourceLine.color} ${qty} 箱（${detail}）调给 ${targetOrder.orderNo}；本单现为「${ORDER_STATUS_LABEL[sourceOrder.status]}」${partsNote}`,
  );
  pushEvent(
    targetOrder,
    user.name,
    "占用调度",
    `从 ${sourceOrder.orderNo} 接收 ${targetLine.sku} ${targetLine.color} ${qty} 箱（${detail}）；本单现为「${ORDER_STATUS_LABEL[targetOrder.status]}」`,
  );
  notify(
    db,
    ["sales", "warehouse", "packaging"],
    "占用已调度",
    `${user.name}：${sourceOrder.orderNo} → ${targetOrder.orderNo}，${sourceLine.sku} ${sourceLine.color} ${qty} 箱（${detail}）。源单「${ORDER_STATUS_LABEL[sourceOrder.status]}」，目标「${ORDER_STATUS_LABEL[targetOrder.status]}」${partsNote}`,
    `/warehouse/reservations`,
  );
  return { qty, fromReserved, fromPool, sourceOrderId: sourceOrder.id, targetOrderId: targetOrder.id, returnedParts };
}

/** 公共可用 → 任意缺货订单占用 */
function reserveFromStock(db: DB, user: Actor, payload: Record<string, any>) {
  if (!allow(user.activeRole, ["sales", "warehouse"])) throw new BizError("只有销售或仓库可以从公共库存占用");
  const qty = int(payload.qty, "占用数量");
  if (qty <= 0) throw new BizError("占用数量必须大于 0");
  const order = mustOrder(db, String(payload.orderId || ""));
  assertSalesOwnsOrder(user, order);
  if (!isOrderUnfinished(order)) throw new BizError("只能占用到未完结订单");
  const line = order.lines.find((item) => item.id === String(payload.lineId || ""));
  if (!line) throw new BizError("订单行不存在");
  const need = lineGap(db, order, line);
  if (need <= 0) throw new BizError("这一行不缺货，无需再占用");
  if (qty > need) throw new BizError(`最多还能占用 ${need} 箱`);

  const stock = getStock(db, "variant", line.variantId, line.warehouseId, line.productId);
  const avail = stock.onHand - stock.reserved;
  if (qty > avail) throw new BizError(`公共可用库存只有 ${avail} 箱`);

  stock.reserved += qty;
  line.reservedRemaining += qty;
  line.qtyFromStock += qty;

  ledger(db, {
    type: "reserve",
    itemType: "variant",
    itemId: line.variantId,
    warehouseId: line.warehouseId,
    deltaOnHand: 0,
    deltaReserved: qty,
    refType: "order",
    refId: order.id,
    actor: user.name,
    note: `${order.orderNo} 从公共库存占用 ${line.color} ${qty} 箱`,
  });
  refreshOrderAfterHoldMove(db, order);
  pushEvent(
    order,
    user.name,
    "公共库存占用",
    `${line.sku} ${line.color} 从公共库存占用 ${qty} 箱；本单现为「${ORDER_STATUS_LABEL[order.status]}」`,
  );
  notify(
    db,
    ["sales", "warehouse", "packaging"],
    "公共库存已占用",
    `${user.name}：${order.orderNo} ${line.sku} ${line.color} 占用公共库存 ${qty} 箱。状态「${ORDER_STATUS_LABEL[order.status]}」。`,
    `/orders/${order.id}`,
  );
  return { qty, orderId: order.id, lineId: line.id };
}

function markRead(db: DB, user: Actor, id: string) {
  const note = db.notifications.find((item) => item.id === id);
  if (!note) return;
  if (!noticeVisible(db, user, user.activeRole, note)) return;
  if (!note.readBy.includes(user.id)) note.readBy.push(user.id);
}

function markAll(db: DB, user: Actor) {
  for (const note of db.notifications) {
    if (noticeVisible(db, user, user.activeRole, note) && !note.readBy.includes(user.id)) note.readBy.push(user.id);
  }
}

function markPartsInboundTicket(db: DB, user: Actor, ticketNo: string) {
  const no = ticketNo.trim();
  if (!no) return;
  for (const note of db.notifications) {
    const match = (note.title === "配件入库" || note.href === "/parts/stock") && note.body.includes(no);
    if (match && noticeVisible(db, user, user.activeRole, note) && !note.readBy.includes(user.id)) note.readBy.push(user.id);
  }
}

/** 仓库出货类消息：只提醒业务部、仓库；包装部不看、不加角标 */
const SHIP_NOTICE_TITLES = new Set(["已送货", "发货申请", "发货申请被驳回", "发货申请已撤回", "待出库"]);

/** 从消息链接/正文反查关联销售单（兼容旧数据） */
function orderOfNotice(db: DB, note: { href: string; body: string }) {
  const orderHref = note.href.match(/^\/orders\/([^/?#]+)/);
  if (orderHref) return db.orders.find((item) => item.id === orderHref[1]) || null;
  const inboundHref = note.href.match(/^\/warehouse\/inbound\/([^/?#]+)/);
  if (inboundHref) {
    const ticket = db.inbounds.find((item) => item.id === inboundHref[1]);
    if (ticket?.orderId) return db.orders.find((item) => item.id === ticket.orderId) || null;
  }
  const prodHref = note.href.match(/^\/production\/([^/?#]+)/);
  if (prodHref) {
    const wo = db.workOrders.find((item) => item.id === prodHref[1]);
    if (wo?.orderId) return db.orders.find((item) => item.id === wo.orderId) || null;
  }
  return db.orders.find((item) => note.body.includes(item.orderNo)) || null;
}

function noticeVisible(db: DB, user: User, activeRole: Role, note: { title: string; roles: Role[]; href: string; body: string }) {
  if (activeRole === "packaging" && SHIP_NOTICE_TITLES.has(note.title)) return false;
  if (activeRole === "admin") return true;
  if (!note.roles.includes(activeRole)) return false;
  // 业务部只看自己单子的轨迹，不看别人的订单消息
  if (activeRole === "sales") {
    const order = orderOfNotice(db, note);
    return Boolean(order && order.creatorId === user.id);
  }
  return true;
}

function partQtyVisible(role: Role) {
  return role === "admin" || role === "packaging" || role === "machine";
}

function withoutPartQty(detail: string) {
  return detail
    .split("。")
    .map((part) => part.trim())
    .filter((part) => part && !part.includes("配件") && !part.includes("待产"))
    .join("。");
}

export function toPublic(db: DB, user: User, activeRole: Role): PublicState {
  const notifications = db.notifications
    .filter((note) => noticeVisible(db, user, activeRole, note))
    .map((note) => ({ ...note, read: note.readBy.includes(user.id) }));
  const showParts = partQtyVisible(activeRole);
  const salesScoped = activeRole === "sales";
  let orders = showParts
    ? db.orders
    : db.orders.map((order) => ({
        ...order,
        partIssues: [],
        partMakes: [],
        events: order.events
          .filter((event) => !event.action.includes("配件"))
          .map((event) => ({ ...event, detail: withoutPartQty(event.detail) }))
          .filter((event) => event.detail || !event.action.includes("配件")),
      }));
  // 业务账号只看自己制单的销售单，避免多业务员互相串单
  if (salesScoped) {
    orders = orders.filter((order) => order.creatorId === user.id);
  }
  // 印章用完整配件/库存计算，避免业务端看不到配件数量时把「待分配」误判成「等待配件」
  const stampState = {
    products: db.products,
    parts: db.parts,
    stocks: db.stocks,
    workOrders: db.workOrders,
    schedules: db.schedules || [],
    inbounds: db.inbounds,
    outbounds: db.outbounds,
  } as PublicState;
  orders = orders.map((order) => {
    const full = db.orders.find((item) => item.id === order.id) || order;
    return { ...order, listStamp: salesOrderStamp(full, stampState) };
  });
  const ownOrderIds = salesScoped ? new Set(orders.map((order) => order.id)) : null;
  const workOrders = showParts
    ? db.workOrders
    : db.workOrders.map((wo) => ({
        ...wo,
        completeNote: wo.completeNote && (wo.completeNote.includes("配件") || wo.completeNote.includes("待产")) ? "" : wo.completeNote,
      }));
  const users =
    activeRole === "admin"
      ? db.users.map((item) => ({
          id: item.id,
          username: item.username,
          name: item.name,
          roles: item.roles,
          disabled: !!item.disabled,
        }))
      : [];
  return {
    me: { id: user.id, username: user.username, name: user.name, roles: user.roles, activeRole },
    customers: db.customers,
    warehouses: db.warehouses,
    products: db.products,
    parts: showParts ? db.parts : [],
    stocks: showParts ? db.stocks : db.stocks.filter((row) => row.itemType !== "part"),
    orders,
    schedules: showParts ? db.schedules || [] : [],
    workOrders: ownOrderIds ? workOrders.filter((wo) => !wo.orderId || ownOrderIds.has(wo.orderId)) : workOrders,
    inbounds: (() => {
      const list = showParts ? db.inbounds : db.inbounds.filter((ticket) => ticket.source !== "part");
      return ownOrderIds ? list.filter((ticket) => !ticket.orderId || ownOrderIds.has(ticket.orderId)) : list;
    })(),
    outbounds: ownOrderIds ? db.outbounds.filter((ticket) => ownOrderIds.has(ticket.orderId)) : db.outbounds,
    receipts: ownOrderIds ? (db.receipts || []).filter((item) => ownOrderIds.has(item.orderId)) : db.receipts || [],
    returns: ownOrderIds ? (db.returns || []).filter((item) => ownOrderIds.has(item.orderId)) : db.returns || [],
    users,
    ledger: (showParts ? db.ledger : db.ledger.filter((entry) => entry.itemType !== "part")).slice(0, 300),
    notifications,
    unread: notifications.filter((note) => !note.read).length,
    nextOrderNo: peekNextNo(db, "YZ"),
  };
}

const ALL_ROLES: Role[] = ["sales", "packaging", "machine", "warehouse", "admin"];

function adminCount(db: DB) {
  return db.users.filter((item) => !item.disabled && item.roles.includes("admin")).length;
}

function saveUser(db: DB, user: Actor, payload: Record<string, any>) {
  if (user.activeRole !== "admin") throw new BizError("只有管理员可以管理账号");
  const id = text(payload.id);
  const username = text(payload.username).toLowerCase();
  const name = text(payload.name);
  const password = String(payload.password ?? "");
  if (!username) throw new BizError("请填写登录名");
  if (!/^[a-z0-9._-]{2,32}$/i.test(username)) throw new BizError("登录名限 2–32 位字母数字或 ._-");
  if (!name) throw new BizError("请填写姓名");
  const rolesRaw = Array.isArray(payload.roles) ? payload.roles : [];
  const roles = ALL_ROLES.filter((role) => rolesRaw.includes(role));
  if (roles.length === 0) throw new BizError("请至少勾选一个角色/权限");

  const dup = db.users.find((item) => item.username.toLowerCase() === username && item.id !== id);
  if (dup) throw new BizError("登录名已存在");

  if (id) {
    const target = db.users.find((item) => item.id === id);
    if (!target) throw new BizError("账号不存在");
    const wasAdmin = target.roles.includes("admin") && !target.disabled;
    const willAdmin = roles.includes("admin") && !target.disabled;
    if (wasAdmin && !willAdmin && adminCount(db) <= 1) {
      throw new BizError("至少保留一个可用的管理员账号");
    }
    target.username = username;
    target.name = name;
    target.roles = roles;
    if (password.trim()) {
      if (password.trim().length < 6) throw new BizError("密码至少 6 位");
      target.password = hashPassword(password.trim());
    }
    syncUserDisplayNames(db, target.id, name);
    return { id: target.id };
  }

  if (!password.trim()) throw new BizError("新建账号请设置密码");
  if (password.trim().length < 6) throw new BizError("密码至少 6 位");
  const created = {
    id: uid("u"),
    username,
    password: hashPassword(password.trim()),
    name,
    roles,
  };
  db.users.push(created);
  return { id: created.id };
}

function setUserDisabled(db: DB, user: Actor, payload: Record<string, any>) {
  if (user.activeRole !== "admin") throw new BizError("只有管理员可以停用账号");
  const id = text(payload.id);
  const disabled = !!payload.disabled;
  const target = db.users.find((item) => item.id === id);
  if (!target) throw new BizError("账号不存在");
  if (target.id === user.id && disabled) throw new BizError("不能停用当前登录账号");
  if (disabled && target.roles.includes("admin") && adminCount(db) <= 1) {
    throw new BizError("至少保留一个可用的管理员账号");
  }
  target.disabled = disabled;
  return { id: target.id };
}

export function authenticate(username: string, password: string) {
  const db = load();
  const login = String(username || "").trim().toLowerCase();
  const pass = String(password || "");
  const user = db.users.find((item) => item.username.toLowerCase() === login);
  if (!user || user.disabled) return null;
  if (!verifyPassword(pass, user.password)) return null;
  // 明文密码登录成功后升级为哈希
  if (!isHashedPassword(user.password)) {
    user.password = hashPassword(pass);
    save(db);
  }
  return { id: user.id, username: user.username, name: user.name, roles: user.roles };
}

export function userById(id: string) {
  const db = load();
  const user = db.users.find((item) => item.id === id);
  if (!user || user.disabled) return null;
  return { id: user.id, username: user.username, name: user.name, roles: user.roles };
}

export function getState(userId: string, activeRole: Role) {
  const db = load();
  ensureReceipts(db);
  ensureReturns(db);
  const user = db.users.find((item) => item.id === userId);
  if (!user || user.disabled || !user.roles.includes(activeRole)) return null;
  let changed = linkPartInbounds(db);
  for (const order of db.orders) {
    if (closeReadyWorkOrders(db, "系统", order)) changed = true;
  }
  if (changed) save(db);
  return toPublic(db, user, activeRole);
}

export function perform(userId: string, activeRole: Role, type: string, payload: Record<string, any> = {}) {
  const db = load();
  ensureReceipts(db);
  ensureReturns(db);
  const user = db.users.find((item) => item.id === userId);
  if (!user || user.disabled || !user.roles.includes(activeRole)) throw new BizError("请先登录");
  const actor: Actor = { ...user, activeRole };
  let result: Record<string, string> | undefined;

  switch (type) {
    case "theme.save":
      result = saveThemeChoice(db, actor, payload);
      break;
    case "user.save":
      result = saveUser(db, actor, payload);
      break;
    case "user.disable":
      result = setUserDisabled(db, actor, payload);
      break;
    case "order.save": {
      const order = saveOrder(db, actor, payload);
      if (payload.submit) submitOrder(db, actor, order.id);
      result = { id: order.id, orderNo: order.orderNo };
      break;
    }
    case "customer.save":
      result = saveCustomer(db, actor, payload);
      break;
    case "customer.delete":
      result = deleteCustomer(db, actor, String(payload.id || ""));
      break;
    case "receipt.create":
      result = createReceipt(db, actor, payload);
      break;
    case "receipt.delete":
      result = deleteReceipt(db, actor, String(payload.id || ""));
      break;
    case "customer.sync":
      if (!allow(actor.activeRole, ["sales"])) throw new BizError("只有业务部可以同步客户档案");
      result = syncCustomersFromOrders(db);
      break;
    case "order.submit":
      submitOrder(db, actor, String(payload.id || ""));
      break;
    case "order.ensureMixPartColors":
      result = ensureOrderMixPartColors(db, actor, String(payload.id || ""));
      break;
    case "order.cancel":
      cancelOrder(db, actor, String(payload.id || ""), String(payload.reason || ""));
      break;
    case "reservation.transfer":
      result = transferReservation(db, actor, payload);
      break;
    case "reservation.fromStock":
      result = reserveFromStock(db, actor, payload);
      break;
    case "reservation.reconcileParts": {
      if (!allow(actor.activeRole, ["sales", "warehouse", "packaging", "admin"])) {
        throw new BizError("无权校正配件分配");
      }
      const order = mustOrder(db, String(payload.orderId || ""));
      assertSalesOwnsOrder(actor, order);
      const returnedParts = reconcilePartIssuesAfterHoldMove(db, actor, order);
      refreshOrderAfterHoldMove(db, order);
      if (returnedParts.length) {
        pushEvent(order, actor.name, "配件校正", `调度后缺货部分配件退回：${returnedParts.join("，")}`);
      }
      result = { orderId: order.id, returnedParts, status: order.status };
      break;
    }
    case "schedule.confirm":
      result = confirmSchedule(db, actor, payload);
      break;
    case "schedule.request":
    case "schedule.cancelRequest":
    case "schedule.decline":
      throw new BizError("再排单功能已停用");
    case "schedule.add":
      result = addSchedule(db, actor, payload);
      break;
    case "schedule.reject":
      rejectSchedule(db, actor, String(payload.orderId || ""), String(payload.reason || ""));
      break;
    case "schedule.arrangeParts":
      result = arrangeParts(db, actor, payload);
      break;
    case "schedule.save":
      result = savePartSchedule(db, actor, payload);
      break;
    case "schedule.release":
      result = releasePartSchedule(db, actor, String(payload.id || ""));
      break;
    case "schedule.delete":
      result = deletePartSchedule(db, actor, String(payload.id || ""));
      break;
    case "schedule.allocate":
      result = allocateInboundParts(db, actor, payload);
      break;
    case "schedule.deallocate":
      result = deallocateInboundParts(db, actor, payload);
      break;
    case "partwo.confirm":
      result = confirmPartJob(db, actor, payload);
      break;
    case "wo.start":
      startWo(db, actor, String(payload.id || ""));
      break;
    case "wo.complete":
      result = completeWo(db, actor, payload);
      break;
    case "wo.update":
      result = updateWorkOrder(db, actor, payload);
      break;
    case "wo.delete":
      result = deleteWorkOrder(db, actor, String(payload.id || ""));
      break;
    case "inbound.pack":
      result = createPackInbound(db, actor, payload);
      break;
    case "inbound.confirm":
      confirmInbound(db, actor, payload);
      break;
    case "inbound.update":
      result = updateInbound(db, actor, payload);
      break;
    case "inbound.reject":
      rejectInbound(db, actor, String(payload.id || ""), String(payload.reason || ""));
      break;
    case "outbound.request":
      result = requestOutbound(db, actor, payload);
      break;
    case "outbound.update":
      result = updateOutbound(db, actor, payload);
      break;
    case "outbound.confirm":
      confirmOutbound(db, actor, String(payload.id || ""));
      break;
    case "outbound.reject":
      rejectOutbound(db, actor, String(payload.id || ""), String(payload.reason || ""));
      break;
    case "outbound.cancel":
      result = cancelOutbound(db, actor, String(payload.id || ""));
      break;
    case "outbound.return":
      result = returnOutbound(db, actor, payload);
      break;
    case "return.update":
      result = updateReturn(db, actor, payload);
      break;
    case "return.delete":
      result = deleteReturn(db, actor, String(payload.id || ""));
      break;
    case "outbound.ship":
      result = directShip(db, actor, payload);
      break;
    case "stock.adjust":
      adjustStock(db, actor, payload);
      break;
    case "stock.setFinished":
      result = setFinishedStock(db, actor, payload);
      break;
    case "product.save":
      result = saveProduct(db, actor, payload);
      break;
    case "product.image":
      result = saveProductImage(db, actor, payload);
      break;
    case "product.delete":
      deleteProduct(db, actor, String(payload.id || ""));
      break;
    case "part.save":
      result = savePart(db, actor, payload);
      break;
    case "part.image":
      result = savePartImage(db, actor, payload);
      break;
    case "part.delete":
      deletePart(db, actor, String(payload.id || ""));
      break;
    case "part.report":
      result = reportPart(db, actor, payload);
      break;
    case "part.correct":
      correctPartInbound(db, actor, payload);
      break;
    case "part.inboundDelete":
      deletePartInbound(db, actor, String(payload.id || ""));
      break;
    case "product.bom":
      result = saveProductBom(db, actor, payload);
      break;
    case "notify.read":
      markRead(db, actor, String(payload.id || ""));
      break;
    case "notify.readAll":
      markAll(db, actor);
      break;
    case "notify.readPartsInbound":
      markPartsInboundTicket(db, actor, String(payload.ticketNo || ""));
      break;
    case "system.reset": {
      if (actor.activeRole !== "admin") throw new BizError("只有管理员可以恢复演示数据");
      const fresh = seed();
      db.version = fresh.version;
      db.users = fresh.users;
      db.customers = fresh.customers;
      db.warehouses = fresh.warehouses;
      db.products = fresh.products;
      db.parts = fresh.parts;
      db.stocks = fresh.stocks;
      db.orders = fresh.orders;
      db.schedules = fresh.schedules;
      db.workOrders = fresh.workOrders;
      db.inbounds = fresh.inbounds;
      db.outbounds = fresh.outbounds;
      db.receipts = fresh.receipts;
      db.returns = fresh.returns;
      db.ledger = fresh.ledger;
      db.notifications = fresh.notifications;
      db.seq = fresh.seq;
      db.themeChoice = fresh.themeChoice || "auto";
      break;
    }
    default:
      throw new BizError("未知操作");
  }

  save(db);
  return { state: toPublic(db, user, activeRole), result };
}

function addDays(days: number) {
  return shanghaiDay(new Date(Date.now() + days * 86400000));
}

function stock(id: string, itemType: "variant" | "part", itemId: string, warehouseId: string, onHand: number, productId?: string): StockRow {
  return { id, itemType, itemId, productId, warehouseId, onHand, reserved: 0 };
}

export function seed(): DB {
  const day = shanghaiStamp();
  const today = shanghaiDay();
  const at = nowIso();
  const whFg: Warehouse = { id: "wh_fg", name: "成品仓库", kind: "finished" };
  const whPt: Warehouse = { id: "wh_pt", name: "配件仓库", kind: "parts" };

  const mix: Variant = { id: "v_ab_mix", color: "混装", weight: 8.6, packQty: 120, outerSize: "52×38×42cm", stockLower: 4, salePrice: 2.8, costPrice: 1.9 };
  const pink: Variant = { id: "v_ab_pink", color: "粉色", weight: 8.4, packQty: 120, outerSize: "52×38×42cm", stockLower: 3, salePrice: 2.8, costPrice: 1.9 };
  const blue: Variant = { id: "v_ab_blue", color: "蓝色", weight: 8.4, packQty: 120, outerSize: "52×38×42cm", stockLower: 3, salePrice: 2.8, costPrice: 1.9 };
  const green: Variant = { id: "v_ab_green", color: "绿色", weight: 9.2, packQty: 144, outerSize: "56×40×44cm", stockLower: 2, salePrice: 2.6, costPrice: 1.7 };

  const products: Product[] = [
    {
      id: "p_ab8005",
      name: "大扣宽口奶瓶3件套",
      sku: "AB-8005",
      category: "奶瓶套装",
      warehouseId: whFg.id,
      remark: "义乌常规出口款，含奶瓶、奶嘴、防尘盖。",
      tags: ["爆款"],
      bom: [
        { partId: "part_nipple", qty: 1 },
        { partId: "part_cap", qty: 1 },
      ],
      variants: [mix, pink, blue, green],
      updatedAt: at,
    },
    {
      id: "p_bl240",
      name: "宽口玻璃奶瓶 240ml",
      sku: "BL-240",
      category: "玻璃奶瓶",
      warehouseId: whFg.id,
      remark: "",
      tags: ["新品"],
      variants: [
        { id: "v_bl_clear", color: "透明", weight: 6.2, packQty: 40, outerSize: "48×32×28cm", stockLower: 4, salePrice: 8.5, costPrice: 5.4 },
        { id: "v_bl_pink", color: "粉色", weight: 6.2, packQty: 40, outerSize: "48×32×28cm", stockLower: 2, salePrice: 8.5, costPrice: 5.4 },
      ],
      updatedAt: at,
    },
    {
      id: "p_st300",
      name: "重力球吸管学饮杯",
      sku: "ST-300",
      category: "学饮杯",
      warehouseId: whFg.id,
      remark: "",
      tags: [],
      variants: [
        { id: "v_st_yellow", color: "黄色", weight: 7.1, packQty: 60, outerSize: "50×34×36cm", stockLower: 5, salePrice: 4.2, costPrice: 2.6 },
        { id: "v_st_green", color: "绿色", weight: 7.1, packQty: 60, outerSize: "50×34×36cm", stockLower: 2, salePrice: 4.2, costPrice: 2.6 },
      ],
      updatedAt: at,
    },
  ];

  const parts: Part[] = [
    { id: "part_nipple", name: "硅胶奶嘴", sku: "PJ-NZ-S", spec: "S 号，宽口", unit: "个", warehouseId: whPt.id, stockLower: 200, remark: "" },
    { id: "part_cap", name: "螺旋瓶盖", sku: "PJ-FG-01", spec: "宽口，PP", unit: "个", warehouseId: whPt.id, stockLower: 200, remark: "" },
    { id: "part_handle", name: "PP 手柄", sku: "PJ-SB-01", spec: "通用", unit: "个", warehouseId: whPt.id, stockLower: 100, remark: "" },
    { id: "part_straw", name: "重力球吸管", sku: "PJ-XG-01", spec: "300ml 杯用", unit: "套", warehouseId: whPt.id, stockLower: 80, remark: "" },
  ];

  const orderNo = `YZ${day}0001`;
  const demo: SalesOrder = {
    id: "o_demo",
    orderNo,
    customerId: "c_le",
    customerName: "乐嘉",
    contact: "韩先生 13800001111",
    address: "浙江省金华市义乌市稠江街道某某路 88 号。收货时间：上午 9:00–下午 17:00。联系人：韩先生。",
    orderDate: today,
    planDate: addDays(7),
    status: "pending_schedule",
    awaitingInbound: false,
    shortageNote: "",
    remark: "演示单：混装需求 5 箱，成品仓现有 2 箱。排单时可占用 2 箱，并把实际生产改为 10 箱。订单仍只交付 5 箱，多出的入库后进公共库存。",
    creatorId: "u_sales",
    creatorName: "黄佳驿",
    createdAt: at,
    updatedAt: at,
    submittedAt: at,
    partIssues: [],
    lines: [
      blankLine({
        id: "l_demo",
        productId: "p_ab8005",
        variantId: "v_ab_mix",
        productName: "大扣宽口奶瓶3件套",
        sku: "AB-8005",
        color: "混装",
        packQty: 120,
        boxCount: 5,
        unitPrice: 2.8,
        weight: 8.6,
        outerSize: "52×38×42cm",
        warehouseId: whFg.id,
        remark: "",
      }),
    ],
    events: [
      { at, actor: "黄佳驿", action: "提交", detail: "提交给产品包装排单" },
      { at, actor: "黄佳驿", action: "创建", detail: "创建销售单" },
    ],
  };

  const db: DB = {
    version: SCHEMA,
    users: [
      { id: "u_sales", username: "sales", password: hashPassword("123456"), name: "黄佳驿", roles: ["sales"] },
      { id: "u_pack", username: "pack", password: hashPassword("123456"), name: "杨家勇", roles: ["packaging"] },
      { id: "u_machine", username: "machine", password: hashPassword("123456"), name: "李玉龙", roles: ["machine"] },
      { id: "u_wh", username: "warehouse", password: hashPassword("123456"), name: "张文彬", roles: ["warehouse"] },
      { id: "u_admin", username: "admin", password: hashPassword("123456"), name: "系统管理员", roles: ["admin"] },
      { id: "u_lead", username: "lead", password: hashPassword("123456"), name: "温帅", roles: ["sales", "packaging", "machine", "warehouse"] },
    ],
    customers: [
      { id: "c_le", name: "乐嘉", address: demo.address, contact: demo.contact },
      { id: "c_cai", name: "蔡合成", address: "义乌市福田街道商贸城 B 区 12 栋", contact: "蔡先生 13900002222" },
      { id: "c_wen", name: "闻莺贸易", address: "金华市婺城区双龙南街 18 号", contact: "闻小姐 13700003333" },
    ],
    warehouses: [whFg, whPt],
    products,
    parts,
    stocks: [
      stock("s_mix", "variant", "v_ab_mix", whFg.id, 2, "p_ab8005"),
      stock("s_pink", "variant", "v_ab_pink", whFg.id, 8, "p_ab8005"),
      stock("s_blue", "variant", "v_ab_blue", whFg.id, 0, "p_ab8005"),
      stock("s_green", "variant", "v_ab_green", whFg.id, 6, "p_ab8005"),
      stock("s_clear", "variant", "v_bl_clear", whFg.id, 15, "p_bl240"),
      stock("s_bpink", "variant", "v_bl_pink", whFg.id, 4, "p_bl240"),
      stock("s_yellow", "variant", "v_st_yellow", whFg.id, 20, "p_st300"),
      stock("s_sgreen", "variant", "v_st_green", whFg.id, 3, "p_st300"),
      stock("s_nipple", "part", "part_nipple", whPt.id, 500),
      stock("s_cap", "part", "part_cap", whPt.id, 800),
      stock("s_handle", "part", "part_handle", whPt.id, 200),
      stock("s_straw", "part", "part_straw", whPt.id, 150),
    ],
    orders: [demo],
    schedules: [],
    workOrders: [],
    inbounds: [],
    outbounds: [],
    receipts: [],
    returns: [],
    ledger: [],
    notifications: [
      {
        id: "n_seed",
        roles: ["packaging", "sales"],
        title: "待三楼处理",
        body: `${orderNo} 乐嘉 已提交，请包装安排。`,
        href: "/orders/o_demo",
        createdAt: at,
        readBy: [],
      },
    ],
    seq: { YZ: { [day]: 1 }, SC: {}, RK: {}, CK: {}, SK: {}, PD: {}, TH: {} },
  };
  return db;
}
