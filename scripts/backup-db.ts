/**
 * 备份 SQLite 库到 backups/ 目录（服务可继续运行）。
 * 用法：npx tsx scripts/backup-db.ts [目标路径]
 */
import fs from "fs";
import path from "path";
import { backupSqliteTo, closeSqlite, sqlitePath } from "../lib/db-sqlite";

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest =
    process.argv[2] ||
    path.join(process.cwd(), "backups", `factory-${stamp}.db`);
  const src = sqlitePath();
  if (!fs.existsSync(src) && !fs.existsSync(src + "-wal")) {
    // 触发建库/迁入：读一次 store
    await import("../lib/store").then((m) => m.readDb());
  }
  await backupSqliteTo(dest);
  closeSqlite();
  console.log(`backup ok: ${dest}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
