# 数据库说明（SQLite）

## 默认

- 库文件：`data/factory.db`（可用环境变量 `SQLITE_PATH` 改路径）
- 首次启动若存在 `data/factory.json` 且库为空，会自动迁入，并尽量改名为 `factory.json.bak`
- 紧急回退 JSON：设置 `USE_JSON_DB=1`，并用 `DB_PATH` 指向 JSON 文件

## 备份

```bash
npm run backup:db
# 或
npx tsx scripts/backup-db.ts /path/to/backup.db
```

使用 SQLite backup API，服务运行中也可备份。备份文件可直接作为新的 `SQLITE_PATH` 使用。

## 还原

1. 停止应用（本机停 `dev`/`start`，VPS 上 `pm2 stop youzhi`）
2. 用备份覆盖当前库文件（或改 `SQLITE_PATH` 指向备份）
3. 重新启动

## VPS

详见 [DEPLOY-VPS.md](./DEPLOY-VPS.md)。
