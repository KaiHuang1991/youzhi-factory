"use client";

import { useEffect, useState } from "react";
import { COMPANY } from "@/lib/format";

const DEMO_ACCOUNTS = [
  { username: "sales", name: "黄佳萍", role: "销售" },
  { username: "pack", name: "林包装", role: "产品包装" },
  { username: "machine", name: "周机修", role: "机器房" },
  { username: "warehouse", name: "陈仓管", role: "仓库" },
  { username: "admin", name: "系统管理员", role: "管理员" },
  { username: "lead", name: "李主管", role: "多角色" },
];

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    document.title = `登录 · ${COMPANY}`;
    // 退出后清掉上一账号残留的功能页签，避免换人登录仍能点开
    try {
      const keys: string[] = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const key = sessionStorage.key(i);
        if (key && (key === "yz-tabs" || key.startsWith("yz-tabs:"))) keys.push(key);
      }
      for (const key of keys) sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }, []);

  async function enter(nextUser = username, nextPassword = password) {
    const user = nextUser.trim();
    if (!user) {
      setError("请输入账号");
      return;
    }
    if (!nextPassword) {
      setError("请输入密码");
      return;
    }
    setError("");
    setPending(true);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: user, password: nextPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "账号或密码不正确");
      setPending(false);
      return;
    }
    try {
      sessionStorage.setItem("yz-holiday-welcome", String(Date.now()));
    } catch {
      /* ignore */
    }
    location.href = "/";
  }

  return (
    <div className="login-page">
      <div className="login-shell">
        <aside className="login-brand" aria-label="品牌">
          <div className="login-brand-media" role="img" aria-label="佑智母婴奶瓶产品">
            <img src="/product-images/f3b5585182ca.jpg" alt="" className="login-brand-photo" />
          </div>
          <div className="login-brand-veil" />
          <div className="login-brand-content">
            <div className="login-logo-plate">
              <img src="/logo.png" alt="佑智母婴" className="login-logo" />
            </div>
            <p className="login-brand-mark">佑智母婴</p>
            <h1>{COMPANY}</h1>
            <p className="login-brand-tag">奶瓶工厂内部系统 · 订单 · 排产 · 仓储</p>
          </div>
        </aside>

        <section className="login-panel">
          <header className="login-panel-head">
            <img src="/logo.png" alt="" className="login-panel-logo" />
            <div>
              <h2>欢迎登录</h2>
              <p>使用管理员分配的账号进入佑智生产管理系统</p>
            </div>
          </header>

          {error ? <div className="banner banner-err">{error}</div> : null}

          <form
            className="login-form"
            onSubmit={(event) => {
              event.preventDefault();
              void enter();
            }}
          >
            <label className="field">
              <span>账号</span>
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                placeholder="请输入登录名"
                autoFocus
              />
            </label>
            <label className="field">
              <span>密码</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="请输入密码"
              />
            </label>
            <button className="btn btn-primary login-submit" type="submit" disabled={pending}>
              {pending ? "正在进入…" : "登录"}
            </button>
          </form>

          {process.env.NEXT_PUBLIC_ALLOW_DEMO_LOGIN === "1" ? (
            <details className="login-demo">
              <summary>演示账号（仅开发环境，密码均为 123456）</summary>
              <div className="login-demo-list">
                {DEMO_ACCOUNTS.map((account) => (
                  <button
                    key={account.username}
                    type="button"
                    className="login-demo-chip"
                    disabled={pending}
                    onClick={() => {
                      setUsername(account.username);
                      setPassword("123456");
                      void enter(account.username, "123456");
                    }}
                  >
                    <b>{account.name}</b>
                    <span>
                      {account.role} · {account.username}
                    </span>
                  </button>
                ))}
              </div>
            </details>
          ) : null}
        </section>
      </div>
    </div>
  );
}
