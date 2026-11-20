"use client";

import { useEffect, useState } from "react";
import { COMPANY } from "@/lib/format";

const ACCOUNTS = [
  { username: "sales", name: "黄佳萍", role: "销售", desc: "建单、跟进度、申请发货，查看成品库存" },
  { username: "pack", name: "林包装", role: "三楼 · 产品包装", desc: "排单时领用配件，查看配件和成品库存" },
  { username: "machine", name: "周机修", role: "机器房 · 一楼", desc: "确认排单，入库配件，全部入库后完成" },
  { username: "warehouse", name: "陈仓管", role: "仓库", desc: "确认入库、出库送货、库存" },
  { username: "admin", name: "系统管理员", role: "管理员", desc: "主数据、全部业务、恢复演示数据" },
  { username: "lead", name: "李主管", role: "一人多岗", desc: "四个业务角色，登录后在右上角切换" },
];

export default function LoginPage() {
  const [username, setUsername] = useState("pack");
  const [password, setPassword] = useState("123456");
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");

  useEffect(() => {
    document.title = "登录 · 佑智母婴";
  }, []);

  async function enter(nextUser = username, nextPassword = password) {
    setError("");
    setPending(nextUser);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: nextUser, password: nextPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "登录失败");
      setPending("");
      return;
    }
    location.href = "/";
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <section className="login-side">
          <img src="/logo.png" alt="佑智母婴" className="login-logo" />
          <h1>{COMPANY}</h1>
          <p>奶瓶工厂内部系统：销售下单，包装排单并占用库存，机器房生产，仓库入库出库。订单送货不超过需求，多生产的数量入库后进入公共库存。</p>
          <ol>
            <li>销售提交订单</li>
            <li>三楼安排一楼做配件，入库后分配到订单</li>
            <li>三楼安排包装，二楼确认成品入库</li>
            <li>销售申请发货，仓库确认出库</li>
          </ol>
        </section>
        <section className="login-main">
          <h2 style={{ fontSize: 18, marginBottom: 4 }}>进入系统</h2>
          <p className="muted" style={{ marginBottom: 14 }}>
            演示密码都是 123456。点一个人即可登录。建议先用「林包装」处理待排单。
          </p>
          {error ? <div className="banner banner-err">{error}</div> : null}
          {ACCOUNTS.map((account) => (
            <button key={account.username} className="account" type="button" disabled={pending !== ""} onClick={() => enter(account.username, "123456")}>
              <span>
                <b>
                  {account.name} · {account.role}
                </b>
                <span>
                  {account.username} · {account.desc}
                </span>
              </span>
              <em>{pending === account.username ? "进入中…" : "登录"}</em>
            </button>
          ))}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              enter();
            }}
            className="grid-3"
            style={{ marginTop: 8, alignItems: "end" }}
          >
            <label className="field">
              <span>账号</span>
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
            </label>
            <label className="field">
              <span>密码</span>
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
            </label>
            <button className="btn btn-primary" type="submit" disabled={pending !== ""}>
              登录
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
