"use client";

import { lazy, type ReactNode } from "react";
import type { PublicState } from "@/lib/types";

const HomePage = lazy(() => import("./home-page").then((m) => ({ default: m.HomePage })));
const OrdersPage = lazy(() => import("./orders-page").then((m) => ({ default: m.OrdersPage })));
const ShippedPage = lazy(() => import("./orders-page").then((m) => ({ default: m.ShippedPage })));
const CustomersPage = lazy(() => import("./customers-page").then((m) => ({ default: m.CustomersPage })));
const ReceiptsPage = lazy(() => import("./receipts-page").then((m) => ({ default: m.ReceiptsPage })));
const UsersPage = lazy(() => import("./users-page").then((m) => ({ default: m.UsersPage })));
const OrderDetail = lazy(() => import("./order-detail").then((m) => ({ default: m.OrderDetail })));
const OrderForm = lazy(() => import("./order-form").then((m) => ({ default: m.OrderForm })));
const ProductsPage = lazy(() => import("./product-form").then((m) => ({ default: m.ProductsPage })));
const ProductForm = lazy(() => import("./product-form").then((m) => ({ default: m.ProductForm })));
const SchedulePage = lazy(() => import("./schedule-page").then((m) => ({ default: m.SchedulePage })));
const ScheduleForm = lazy(() => import("./schedule-page").then((m) => ({ default: m.ScheduleForm })));
const ScheduleDetail = lazy(() => import("./schedule-page").then((m) => ({ default: m.ScheduleDetail })));
const ProductionList = lazy(() => import("./production-page").then((m) => ({ default: m.ProductionList })));
const ProductionDetail = lazy(() => import("./production-page").then((m) => ({ default: m.ProductionDetail })));
const MachineQueue = lazy(() => import("./machine-board").then((m) => ({ default: m.MachineQueue })));
const MachineList = lazy(() => import("./machine-board").then((m) => ({ default: m.MachineList })));
const MachinePartInbound = lazy(() => import("./machine-board").then((m) => ({ default: m.MachinePartInbound })));
const PartsPage = lazy(() => import("./parts-page").then((m) => ({ default: m.PartsPage })));
const PartsInboundPage = lazy(() => import("./parts-floor").then((m) => ({ default: m.PartsInboundPage })));
const PartsStockPage = lazy(() => import("./parts-floor").then((m) => ({ default: m.PartsStockPage })));
const InboundList = lazy(() => import("./warehouse-pages").then((m) => ({ default: m.InboundList })));
const InboundDetail = lazy(() => import("./warehouse-pages").then((m) => ({ default: m.InboundDetail })));
const OutboundPage = lazy(() => import("./warehouse-pages").then((m) => ({ default: m.OutboundPage })));
const OutboundDetail = lazy(() => import("./warehouse-pages").then((m) => ({ default: m.OutboundDetail })));
const StockPage = lazy(() => import("./warehouse-pages").then((m) => ({ default: m.StockPage })));
const ReservationsPage = lazy(() => import("./warehouse-pages").then((m) => ({ default: m.ReservationsPage })));
const NotificationsPage = lazy(() => import("./notifications-page").then((m) => ({ default: m.NotificationsPage })));
const ProductBomPage = lazy(() => import("./product-bom-page").then((m) => ({ default: m.ProductBomPage })));
const ThemeGallery = lazy(() => import("./theme-gallery").then((m) => ({ default: m.ThemeGallery })));

const STATIC: Record<string, string> = {
  "/": "工作台",
  "/orders": "销售单",
  "/orders/new": "新建销售单",
  "/orders/shipped": "已出库",
  "/customers": "客户档案",
  "/receipts": "收款",
  "/users": "账号管理",
  "/products": "产品",
  "/products/new": "新建产品",
  "/products/bom": "产品物料管理",
  "/schedule": "配件生产",
  "/schedule/new": "备货配件生产",
  "/production": "生产单",
  "/production/queue": "待生产",
  "/production/doing": "生产中",
  "/production/inbound": "待入库",
  "/production/finished": "入库完成",
  "/parts": "配件档案",
  "/parts/inbound": "配件入库",
  "/parts/stock": "配件库存",
  "/warehouse/inbound": "包装入库",
  "/warehouse/outbound": "出库送货",
  "/warehouse/stock": "库存查询",
  "/warehouse/reservations": "占用中",
  "/notifications": "消息",
  "/themes": "节日主题",
};

export function tabTitle(href: string, state: PublicState | null) {
  if (href === "/warehouse/inbound") {
    return state?.me.activeRole === "warehouse" || state?.me.activeRole === "admin" ? "待入库" : "包装入库";
  }
  if (STATIC[href]) return STATIC[href];
  const orderEdit = href.match(/^\/orders\/([^/]+)\/edit$/);
  if (orderEdit) {
    const order = state?.orders.find((item) => item.id === orderEdit[1]);
    return order?.orderNo || "销售单";
  }
  const order = href.match(/^\/orders\/([^/]+)$/);
  if (order) return state?.orders.find((item) => item.id === order[1])?.orderNo || "销售单";
  const product = href.match(/^\/products\/([^/]+)$/);
  if (product) {
    const found = state?.products.find((item) => item.id === product[1]);
    return found ? `${found.sku} ${found.name}` : "产品";
  }
  const wo = href.match(/^\/production\/([^/]+)$/);
  if (wo) return state?.workOrders.find((item) => item.id === wo[1])?.woNo || "生产单";
  const inbound = href.match(/^\/warehouse\/inbound\/([^/]+)$/);
  if (inbound) return state?.inbounds.find((item) => item.id === inbound[1])?.ticketNo || "入库单";
  const schedule = href.match(/^\/schedule\/([^/]+)$/);
  if (schedule) {
    const found = state?.schedules.find((item) => item.id === schedule[1]);
    if (found) return found.scheduleNo;
    const linked = state?.orders.find((item) => item.id === schedule[1]);
    return linked ? linked.orderNo : "排单";
  }
  const outbound = href.match(/^\/warehouse\/outbound\/([^/]+)$/);
  if (outbound) return state?.outbounds.find((item) => item.id === outbound[1])?.ticketNo || "出库单";
  return "工作台";
}

export function WorkspaceView({ href }: { href: string }): ReactNode {
  if (href === "/") return <HomePage />;
  if (href === "/orders") return <OrdersPage />;
  if (href === "/orders/new") return <OrderForm />;
  if (href === "/orders/shipped") return <ShippedPage />;
  if (href === "/customers") return <CustomersPage />;
  if (href === "/receipts") return <ReceiptsPage />;
  if (href === "/users") return <UsersPage />;
  if (href === "/products") return <ProductsPage />;
  if (href === "/products/new") return <ProductForm />;
  if (href === "/products/bom") return <ProductBomPage />;
  if (href === "/schedule") return <SchedulePage />;
  if (href === "/schedule/new") return <ScheduleForm />;
  const schedule = href.match(/^\/schedule\/([^/]+)$/);
  if (schedule) return <ScheduleDetail id={schedule[1]} />;
  if (href === "/production") return <ProductionList />;
  if (href === "/production/queue") return <MachineQueue />;
  if (href === "/production/doing") return <MachineList board="doing" />;
  if (href === "/production/inbound") return <MachinePartInbound />;
  if (href === "/production/finished") return <MachineList board="finished" />;
  if (href === "/parts") return <PartsPage />;
  if (href === "/parts/inbound") return <PartsInboundPage />;
  if (href === "/parts/stock") return <PartsStockPage />;
  if (href === "/warehouse/inbound") return <InboundList />;
  if (href === "/warehouse/outbound") return <OutboundPage />;
  const outbound = href.match(/^\/warehouse\/outbound\/([^/]+)$/);
  if (outbound) return <OutboundDetail id={outbound[1]} />;
  if (href === "/warehouse/stock") return <StockPage />;
  if (href === "/warehouse/reservations") return <ReservationsPage />;
  if (href === "/notifications") return <NotificationsPage />;
  if (href === "/themes") return <ThemeGallery />;
  const orderEdit = href.match(/^\/orders\/([^/]+)\/edit$/);
  if (orderEdit) return <OrderDetail id={orderEdit[1]} startEditing />;
  const order = href.match(/^\/orders\/([^/]+)$/);
  if (order) return <OrderDetail id={order[1]} />;
  const product = href.match(/^\/products\/([^/]+)$/);
  if (product) return <ProductForm id={product[1]} />;
  const wo = href.match(/^\/production\/([^/]+)$/);
  if (wo) return <ProductionDetail id={wo[1]} />;
  const inbound = href.match(/^\/warehouse\/inbound\/([^/]+)$/);
  if (inbound) return <InboundDetail id={inbound[1]} />;
  return <div className="empty">没有这个页面</div>;
}
