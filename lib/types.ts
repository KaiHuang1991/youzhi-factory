export type Role = "sales" | "packaging" | "machine" | "warehouse" | "admin";

export type OrderStatus =
  | "draft"
  | "pending_schedule"
  | "schedule_rejected"
  | "ready_to_deliver"
  | "in_production"
  | "production_done"
  | "partial_delivered"
  | "fully_delivered"
  | "closed"
  | "cancelled";

export type WoStatus = "pending" | "in_progress" | "done_pending_inbound" | "completed" | "cancelled";
export type InboundStatus = "pending" | "confirmed" | "partial" | "rejected";
export type OutboundStatus = "requested" | "shipped" | "rejected" | "cancelled";
export type ItemType = "variant" | "part";
export type WarehouseKind = "finished" | "parts";

export interface User {
  id: string;
  username: string;
  password: string;
  name: string;
  roles: Role[];
  /** 停用后不能登录 */
  disabled?: boolean;
}

/** 管理员可见的账号（不含密码） */
export interface PublicUser {
  id: string;
  username: string;
  name: string;
  roles: Role[];
  disabled?: boolean;
}

export interface Customer {
  id: string;
  name: string;
  address: string;
  contact: string;
}

export interface Warehouse {
  id: string;
  name: string;
  kind: WarehouseKind;
}

export interface Variant {
  id: string;
  color: string;
  weight: number;
  packQty: number;
  outerSize: string;
  stockLower: number;
  salePrice: number;
  costPrice: number;
  image?: string;
}

export interface ProductPart {
  partId: string;
  qty: number;
}

/** make=自制需配件；buy=外购整件，跳过配件关联与分配 */
export type ProductSource = "make" | "buy";

export interface Product {
  id: string;
  name: string;
  sku: string;
  category: string;
  warehouseId: string;
  remark: string;
  tags: string[];
  /** 缺省或旧数据按自制 */
  source?: ProductSource;
  variants: Variant[];
  bom?: ProductPart[];
  image?: string;
  subImages?: string[];
  updatedAt: string;
}

export interface Part {
  id: string;
  name: string;
  sku: string;
  spec: string;
  unit: string;
  warehouseId: string;
  stockLower: number;
  remark: string;
  image?: string;
}

export interface PartIssue {
  id: string;
  partId: string;
  sku: string;
  name: string;
  unit: string;
  warehouseId: string;
  qty: number;
}

export interface StockRow {
  id: string;
  itemType: ItemType;
  itemId: string;
  productId?: string;
  warehouseId: string;
  onHand: number;
  reserved: number;
}

export interface OrderLine {
  id: string;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  color: string;
  /** 混装/混色时业务员勾选的组成色名称（至少 2 个，可每单不同） */
  mixColors?: string[];
  /** @deprecated 旧版按规格 id；读取时会折算为 mixColors */
  mixVariantIds?: string[];
  packQty: number;
  boxCount: number;
  unitPrice: number;
  weight: number;
  outerSize: string;
  warehouseId: string;
  remark: string;
  qtyFromStock: number;
  qtyToProduce: number;
  reservedRemaining: number;
  orderPool: number;
  deliveredQty: number;
  /** 累计退回箱数（客户退货入仓） */
  returnedQty?: number;
  producedQty: number;
  receivedForOrder: number;
  receivedExcess: number;
}

export interface OrderEvent {
  at: string;
  actor: string;
  action: string;
  detail: string;
}

export interface SalesOrder {
  id: string;
  orderNo: string;
  customerId: string;
  customerName: string;
  contact: string;
  address: string;
  orderDate: string;
  planDate: string;
  status: OrderStatus;
  awaitingInbound: boolean;
  shortageNote: string;
  remark: string;
  /** 已收款金额，未登记时按 0 */
  paidAmount?: number;
  creatorId: string;
  creatorName: string;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  lines: OrderLine[];
  partIssues?: PartIssue[];
  partMakes?: PartIssue[];
  /** 列表印章：由服务端按完整配件数据计算，各部门显示一致 */
  listStamp?: { key: string; label: string };
  events: OrderEvent[];
  rejectedReason?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  scheduleBy?: string;
  scheduleAt?: string;
  scheduleNote?: string;
  reschedule?: boolean;
  cancelledBy?: string;
  cancelledAt?: string;
  cancelReason?: string;
}

export interface WoLine {
  id: string;
  orderLineId: string;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  color: string;
  packQty: number;
  qtyToProduce: number;
  qtyForOrder: number;
  qtyExcess: number;
  qtyCompleted: number;
  warehouseId: string;
}

export interface WorkOrder {
  id: string;
  woNo: string;
  orderId: string;
  orderNo: string;
  scheduleId?: string;
  status: WoStatus;
  stocking: boolean;
  lines: WoLine[];
  createdAt: string;
  startedAt?: string;
  startedBy?: string;
  completedAt?: string;
  completedBy?: string;
  completeNote?: string;
  cancelledAt?: string;
}

export interface InboundLine {
  id: string;
  itemType: ItemType;
  itemId: string;
  productId?: string;
  name: string;
  spec: string;
  unit: string;
  warehouseId: string;
  forOrderQty: number;
  excessQty: number;
  actualForOrder?: number;
  actualExcess?: number;
  orderLineId?: string;
  woLineId?: string;
}

export interface ScheduleLine {
  id: string;
  partId: string;
  sku: string;
  name: string;
  spec: string;
  unit: string;
  warehouseId: string;
  qty: number;
}

export interface ScheduleAllocation {
  id: string;
  orderId: string;
  orderNo: string;
  partId: string;
  qty: number;
  at: string;
  by: string;
}

export interface PartSchedule {
  id: string;
  scheduleNo: string;
  scheduleDate: string;
  status: "draft" | "released";
  lines: ScheduleLine[];
  note: string;
  sourceOrderId?: string;
  allocations?: ScheduleAllocation[];
  creatorId: string;
  creatorName: string;
  createdAt: string;
  releasedAt?: string;
  releasedBy?: string;
}

export interface InboundTicket {
  id: string;
  ticketNo: string;
  source: "production" | "part" | "pack";
  status: InboundStatus;
  woId?: string;
  woNo?: string;
  orderId?: string;
  orderNo?: string;
  scheduleId?: string;
  lines: InboundLine[];
  createdAt: string;
  createdBy: string;
  confirmedAt?: string;
  confirmedBy?: string;
  reason?: string;
}

export interface OutboundLine {
  id: string;
  orderLineId: string;
  name: string;
  color: string;
  unit: string;
  qty: number;
  fromReserved?: number;
  fromPool?: number;
}

export interface OutboundTicket {
  id: string;
  ticketNo: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  address: string;
  status: OutboundStatus;
  lines: OutboundLine[];
  note: string;
  requestedAt: string;
  requestedBy: string;
  requestedByName: string;
  confirmedAt?: string;
  confirmedBy?: string;
  confirmedByName?: string;
}

export interface LedgerEntry {
  id: string;
  at: string;
  type: "inbound" | "outbound" | "adjust" | "reserve" | "release";
  itemType: ItemType;
  itemId: string;
  warehouseId: string;
  deltaOnHand: number;
  deltaReserved: number;
  refType: string;
  refId: string;
  actor: string;
  note: string;
}

export interface Notification {
  id: string;
  roles: Role[];
  title: string;
  body: string;
  href: string;
  createdAt: string;
  readBy: string[];
}

/** 销售单收款记录（秒账式：一单可多笔） */
export interface Receipt {
  id: string;
  receiptNo: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  payDate: string;
  amount: number;
  account: string;
  remark: string;
  creatorId: string;
  creatorName: string;
  createdAt: string;
}

/** 客户退货：继续占用本单，或归入自由成品库存 */
export type ReturnDisposition = "hold" | "free";

export interface GoodsReturnLine {
  orderLineId: string;
  name: string;
  color: string;
  qty: number;
  disposition: ReturnDisposition;
}

export interface GoodsReturn {
  id: string;
  returnNo: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  note: string;
  lines: GoodsReturnLine[];
  creatorId: string;
  creatorName: string;
  createdAt: string;
}

export interface DB {
  version: number;
  users: User[];
  customers: Customer[];
  warehouses: Warehouse[];
  products: Product[];
  parts: Part[];
  stocks: StockRow[];
  orders: SalesOrder[];
  schedules: PartSchedule[];
  workOrders: WorkOrder[];
  inbounds: InboundTicket[];
  outbounds: OutboundTicket[];
  receipts: Receipt[];
  returns: GoodsReturn[];
  ledger: LedgerEntry[];
  notifications: Notification[];
  seq: Record<string, Record<string, number>>;
  /** 节日主题：auto 跟随当天，plain 平时界面，或指定节日 */
  themeChoice?: string;
}

export interface SessionUser {
  id: string;
  username: string;
  name: string;
  roles: Role[];
  activeRole: Role;
}

export interface PublicNotification extends Notification {
  read: boolean;
}

export interface PublicState {
  me: SessionUser;
  customers: Customer[];
  warehouses: Warehouse[];
  products: Product[];
  parts: Part[];
  stocks: StockRow[];
  orders: SalesOrder[];
  schedules: PartSchedule[];
  workOrders: WorkOrder[];
  inbounds: InboundTicket[];
  outbounds: OutboundTicket[];
  receipts: Receipt[];
  returns: GoodsReturn[];
  /** 仅管理员可见账号列表 */
  users: PublicUser[];
  ledger: LedgerEntry[];
  notifications: PublicNotification[];
  unread: number;
  nextOrderNo: string;
}
