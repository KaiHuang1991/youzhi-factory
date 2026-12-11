/**
 * 清空全部销售单及相关业务单据，保留账号/客户/产品/配件/实物库存。
 * 用法：npx tsx scripts/clear-orders.ts
 */
import path from "path";
import { backupSqliteTo, closeSqlite, loadSnapshot, saveSnapshot } from "../lib/db-sqlite";
import { SCHEMA } from "../lib/store";

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(process.cwd(), "backups", `factory-before-clear-orders-${stamp}.db`);
  await backupSqliteTo(dest);
  console.log(`backup: ${dest}`);

  const db = loadSnapshot(SCHEMA);
  if (!db) throw new Error("找不到数据库快照");

  console.log("before", {
    orders: db.orders.length,
    schedules: db.schedules.length,
    workOrders: db.workOrders.length,
    inbounds: db.inbounds.length,
    outbounds: db.outbounds.length,
    receipts: (db.receipts || []).length,
    returns: (db.returns || []).length,
    ledger: db.ledger.length,
    notifications: db.notifications.length,
  });

  db.orders = [];
  db.schedules = [];
  db.workOrders = [];
  db.inbounds = [];
  db.outbounds = [];
  db.receipts = [];
  db.returns = [];
  db.ledger = [];
  db.notifications = [];
  db.seq = {};
  for (const stock of db.stocks) stock.reserved = 0;

  saveSnapshot(db);
  closeSqlite();

  console.log("cleared: orders + schedules/WOs/inbounds/outbounds/receipts/returns/ledger/notifications");
  console.log("reset: stock.reserved=0, seq");
  console.log("kept: users / customers / warehouses / products / parts / stock.onHand");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
