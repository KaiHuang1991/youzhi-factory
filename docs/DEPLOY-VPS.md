# 云端 VPS 部署（SQLite 本地库）

数据库是服务器上的免费文件 `data/factory.db`，**不买**云 RDS。Next 只跑 **1 个进程**（SQLite 单写）。

## 1. 服务器准备（Ubuntu 22.04 示例）

```bash
sudo apt update
sudo apt install -y nginx curl build-essential python3
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm i -g pm2
```

放行 80/443，域名 A 记录指向 VPS IP。

## 2. 部署代码

```bash
sudo mkdir -p /var/www/youzhi-factory
sudo chown "$USER":"$USER" /var/www/youzhi-factory
cd /var/www/youzhi-factory
git clone <你的仓库地址> .
# 或上传发布包后解压

# 必须在 VPS 上安装依赖（better-sqlite3 要本机编译）
npm ci
# 或：npm install

npm run build
```

**不要**从 Windows 拷贝 `node_modules`。

## 3. 数据与环境变量

```bash
mkdir -p /var/www/youzhi-factory/data /var/lib/youzhi/backups
```

任选其一：

- 把本机已生成的 `factory.db` 拷到服务器，例如 `/var/www/youzhi-factory/data/factory.db`
- 或拷 `factory.json`，首次启动会自动迁入 SQLite，并尝试改名为 `factory.json.bak`

创建环境文件 `/var/www/youzhi-factory/.env`（或 pm2 ecosystem）：

```bash
SQLITE_PATH=/var/www/youzhi-factory/data/factory.db
# 紧急回退 JSON（一般不要开）：
# USE_JSON_DB=1
# DB_PATH=/var/www/youzhi-factory/data/factory.json
```

图片等上传目录若在项目内，确保运行用户可写。

## 4. PM2 单进程

```bash
cd /var/www/youzhi-factory
pm2 start npm --name youzhi -- start
pm2 save
pm2 startup
```

确认只有一个实例：`pm2 list`（instances = 1）。

默认 `npm start` 监听 `0.0.0.0:3000`；前面用 Nginx 反代即可。

## 5. Nginx + HTTPS

`/etc/nginx/sites-available/youzhi`：

```nginx
server {
    listen 80;
    server_name your.domain.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 20m;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/youzhi /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d your.domain.com
```

## 6. 备份

本机或 VPS：

```bash
npx tsx scripts/backup-db.ts
# 或指定路径：
npx tsx scripts/backup-db.ts /var/lib/youzhi/backups/factory-$(date +%F).db
```

建议 cron 每天执行一次，并把备份拷到另一台机器或对象存储。

还原：停 PM2 → 用备份覆盖 `SQLITE_PATH` 指向的文件 → 再 `pm2 start`。

## 7. 本机 → VPS 迁数据

仓库里带有发布用快照 **`data/factory-release.db`**（业务数据；不含 `-wal`）。部署时可：

```bash
mkdir -p data
cp data/factory-release.db data/factory.db
# 或：SQLITE_PATH 直接指向 factory-release.db
pm2 restart youzhi
```

本机再更新快照并推 GitHub：

```bash
npm run backup:db -- data/factory-release.db
git add data/factory-release.db
git commit -m "更新业务库快照"
git push
```

也可手动：本机停写入 → 复制干净备份到 VPS 的 `SQLITE_PATH` → `pm2 restart youzhi`。

## 8. 安全检查

- 修改默认登录密码
- SSH 用密钥、禁密码登录
- 仅 80/443 对公网开放
- 定期 `apt upgrade`
