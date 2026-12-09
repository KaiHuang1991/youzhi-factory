"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { COMPANY, DEPT_LABEL, NAV_EMOJI, ROLE_LABEL, groupNav, navFor, unfinishedOrders } from "@/lib/format";
import { boardCounts } from "@/lib/machine-board";
import { partsInboundBadge, packagingOrdersBadge, schedulePackagingBadge } from "@/lib/schedule-doc";
import type { PublicState, Role } from "@/lib/types";
import { watchTableResize } from "./table-resize";
import { Modal } from "./ui";
import { WorkspaceView, tabTitle } from "./workspace";

type Flash = { kind: "ok" | "err"; text: string } | null;
type ActResult = { ok: true; result?: Record<string, string> } | { ok: false };
type LeaveGuard = { href: string; message: string };

interface StoreContext {
  state: PublicState | null;
  busy: boolean;
  refresh: () => Promise<void>;
  act: (type: string, payload?: Record<string, unknown>, okMessage?: string) => Promise<ActResult>;
  notify: (text: string, kind?: "ok" | "err") => void;
  setLeaveGuard: (guard: LeaveGuard | null) => void;
  requestLeave: (next: () => void) => void;
}

const Ctx = createContext<StoreContext | null>(null);

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("页面还没有准备好");
  return ctx;
}

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<PublicState | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [busy, setBusy] = useState(false);
  const [tabs, setTabs] = useState<string[]>([pathname]);
  const [leaveGuard, setLeaveGuardState] = useState<LeaveGuard | null>(null);
  const [leavePrompt, setLeavePrompt] = useState<null | { message: string; next: () => void }>(null);
  const leaveGuardRef = useRef<LeaveGuard | null>(null);
  const lock = useRef(false);
  const skipPath = useRef(true);

  const setLeaveGuard = useCallback((guard: LeaveGuard | null) => {
    leaveGuardRef.current = guard;
    setLeaveGuardState(guard);
  }, []);

  const requestLeave = useCallback((next: () => void) => {
    const guard = leaveGuardRef.current;
    if (guard && pathname === guard.href) {
      setLeavePrompt({
        message: guard.message,
        next: () => {
          setLeaveGuard(null);
          next();
        },
      });
      return;
    }
    next();
  }, [pathname, setLeaveGuard]);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.status === 401) {
      await fetch("/api/auth/logout", { method: "POST" });
      location.href = "/login";
      return;
    }
    setState(await res.json());
  }, []);

  useEffect(() => {
    refresh().catch(() => setFlash({ kind: "err", text: "数据加载失败" }));
    const onFocus = () => refresh().catch(() => undefined);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  useEffect(() => {
    refresh().catch(() => undefined);
  }, [pathname, refresh]);

  // 路由切换时 Next 会清空 title，必须在每次换页后重新写成部门名
  useLayoutEffect(() => {
    const wanted = state ? `${DEPT_LABEL[state.me.activeRole]} · 佑智母婴` : "佑智母婴";
    const apply = () => {
      if (document.title !== wanted) document.title = wanted;
    };
    apply();
    const head = document.querySelector("head");
    if (!head) return;
    const observer = new MutationObserver(apply);
    observer.observe(head, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [pathname, state?.me.activeRole]);

  useEffect(() => {
    const saved = readTabs();
    if (!saved.includes(pathname)) saved.push(pathname);
    setTabs(saved);
    // Restore once. Later navigations only append the current page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (skipPath.current) {
      skipPath.current = false;
      return;
    }
    setTabs((current) => (current.includes(pathname) ? current : [...current, pathname]));
  }, [pathname]);

  useEffect(() => {
    sessionStorage.setItem(TAB_KEY, JSON.stringify(tabs));
  }, [tabs]);

  useEffect(() => watchTableResize(document.body), []);

  const act = useCallback(async (type: string, payload?: Record<string, unknown>, okMessage?: string): Promise<ActResult> => {
    if (lock.current) return { ok: false };
    lock.current = true;
    setBusy(true);
    setFlash(null);
    try {
      const res = await fetch("/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, payload: payload || {} }),
      });
      if (res.status === 401) {
        location.href = "/login";
        return { ok: false };
      }
      const data = await res.json();
      if (!res.ok) {
        setFlash({ kind: "err", text: data.error || "操作失败" });
        return { ok: false };
      }
      setState(data.state);
      if (okMessage) setFlash({ kind: "ok", text: okMessage });
      return { ok: true, result: data.result };
    } catch {
      setFlash({ kind: "err", text: "网络异常，请重试" });
      return { ok: false };
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);

  const notify = useCallback((text: string, kind: "ok" | "err" = "err") => {
    setFlash({ kind, text });
  }, []);

  useEffect(() => {
    if (!leaveGuard) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = leaveGuard.message;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [leaveGuard]);

  const value = useMemo(
    () => ({ state, busy, refresh, act, notify, setLeaveGuard, requestLeave }),
    [state, busy, refresh, act, notify, setLeaveGuard, requestLeave],
  );
  const role = state?.me.activeRole;
  const nav = role ? groupNav(navFor(role)) : [];
  const lowPartCount = state
    ? state.parts.filter((part) => {
        const stock = state.stocks.find((row) => row.itemType === "part" && row.itemId === part.id && row.warehouseId === part.warehouseId);
        const avail = (stock?.onHand || 0) - (stock?.reserved || 0);
        return avail < part.stockLower;
      }).length
    : 0;
  const lowFinishedCount = state
    ? state.products.reduce((sum, product) => {
        const n = product.variants.filter((variant) => {
          const stock = state.stocks.find((row) => row.itemType === "variant" && row.itemId === variant.id && row.warehouseId === product.warehouseId);
          return (stock?.onHand || 0) < variant.stockLower;
        }).length;
        return sum + n;
      }, 0)
    : 0;
  const partInboundUnread = state ? partsInboundBadge(state.notifications) : 0;
  const partsStockWaiting = partInboundUnread + lowPartCount;

  async function switchRole(next: Role) {
    const res = await fetch("/api/auth/role", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: next }),
    });
    if (!res.ok) {
      setFlash({ kind: "err", text: "切换身份失败" });
      return;
    }
    setState(await res.json());
    setTabs(["/"]);
    router.push("/");
  }

  function closeTab(href: string) {
    const run = () => {
      if (leaveGuardRef.current?.href === href) setLeaveGuard(null);
      setTabs((current) => {
        const next = current.filter((item) => item !== href);
        const list = next.length > 0 ? next : ["/"];
        if (href === pathname) {
          const index = current.indexOf(href);
          router.push(list[Math.min(index, list.length - 1)] || "/");
        }
        return list;
      });
    };
    const guard = leaveGuardRef.current;
    if (guard && guard.href === href) {
      setLeavePrompt({ message: guard.message, next: run });
      return;
    }
    run();
  }

  function goTo(href: string) {
    if (href === pathname) return;
    requestLeave(() => router.push(href));
  }

  function active(href: string) {
    if (href === "/") return pathname === "/";
    const hrefs = nav.flatMap((group) => group.items.map((item) => item.href));
    const matches = hrefs.filter((item) => item !== "/" && (pathname === item || pathname.startsWith(`${item}/`)));
    if (!matches.includes(href)) return false;
    return matches.sort((a, b) => b.length - a.length)[0] === href;
  }

  const counts = state ? boardCounts(state) : null;
  const boardBadge: Record<string, number> = counts
    ? {
        "/production/queue": counts.queue,
        "/production/inbound": counts.inbound,
      }
    : {};
  const outboundRequests = state ? state.outbounds.filter((ticket) => ticket.status === "requested").length : 0;
  const packInboundWaiting = state
    ? state.inbounds.filter((ticket) => ticket.status === "pending" && ticket.source !== "part" && (ticket.source === "pack" || ticket.source === "production")).length
    : 0;
  const scheduleWaiting = state ? schedulePackagingBadge(state) : 0;
  const packOrdersWaiting = state ? packagingOrdersBadge(state) : 0;
  const openOrderCount = state ? unfinishedOrders(state.orders).length : 0;
  // 销售单角标：业务/仓库看「未完成订单」；包装看「可分配/可包装」；管理员两者合计
  const ordersBadge =
    role === "sales" || role === "warehouse"
      ? openOrderCount
      : role === "packaging"
        ? packOrdersWaiting
        : role === "admin"
          ? openOrderCount + packOrdersWaiting
          : 0;

  return (
    <Ctx.Provider value={value}>
      <div className="app">
        <aside className="sidebar">
          <Link href="/" className="brand">
            <img src="/logo.png" alt="" className="brand-logo" />
            <div>
              <strong>{state ? ROLE_LABEL[state.me.activeRole] : "佑智母婴"}</strong>
              <em>{state ? "佑智母婴" : "订单 · 排产 · 仓储"}</em>
            </div>
          </Link>
          <nav className="nav">
            {nav.map((group) => (
              <div key={group.name}>
                <div className="nav-label">{group.name}</div>
                {group.items.map((item) => {
                  const badge =
                    item.href === "/notifications" && state && state.unread > 0
                      ? state.unread
                      : item.href === "/schedule" && scheduleWaiting > 0
                        ? scheduleWaiting
                        : item.href === "/orders" && ordersBadge > 0
                          ? ordersBadge
                            : item.href === "/parts/stock" && partsStockWaiting > 0
                            ? partsStockWaiting
                            : item.href === "/warehouse/stock" && lowFinishedCount > 0
                              ? lowFinishedCount
                              : item.href === "/warehouse/outbound" && outboundRequests > 0
                                ? outboundRequests
                                : item.href === "/warehouse/inbound" && packInboundWaiting > 0
                                  ? packInboundWaiting
                                  : boardBadge[item.href] > 0
                                    ? boardBadge[item.href]
                                    : 0;
                  const classes = ["nav-item", active(item.href) ? "active" : "", badge > 0 ? "has-alert" : ""]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <a
                      key={item.href}
                      href={item.href}
                      className={classes}
                      onClick={(event) => {
                        event.preventDefault();
                        goTo(item.href);
                      }}
                    >
                      <span className="nav-item-main">
                        <span className="nav-emoji" aria-hidden>
                          {NAV_EMOJI[item.href] || "•"}
                        </span>
                        <span>{item.label}</span>
                      </span>
                      {badge > 0 ? <i className="nav-badge">{badge}</i> : null}
                    </a>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="crumb">
              {state ? (
                <>
                  <b>{state.me.name}</b>
                  <span className="muted"> （{ROLE_LABEL[state.me.activeRole]}） / {COMPANY}</span>
                </>
              ) : (
                COMPANY
              )}
            </div>
            <div className="top-actions">
              {state && state.me.roles.length > 1 ? (
                <label className="muted" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  当前身份
                  <select value={state.me.activeRole} onChange={(event) => switchRole(event.target.value as Role)}>
                    {state.me.roles.map((item) => (
                      <option key={item} value={item}>
                        {ROLE_LABEL[item]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <button
                className="btn btn-sm"
                type="button"
                onClick={async () => {
                  await fetch("/api/auth/logout", { method: "POST" });
                  location.href = "/login";
                }}
              >
                退出
              </button>
            </div>
          </header>
          {tabs.length > 0 ? (
            <div className="tabbar" role="tablist" aria-label="已打开的页面">
              {tabs.map((href) => {
                const title = tabTitle(href, state);
                const on = href === pathname;
                return (
                  <div key={href} className={on ? "tab on" : "tab"} role="tab" aria-selected={on}>
                    <button type="button" className="tab-name" onClick={() => goTo(href)}>
                      {title}
                    </button>
                    <button type="button" className="tab-x" aria-label={`关闭${title}`} onClick={() => closeTab(href)}>
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          <div className="content">
            {flash ? (
              <div className={`banner banner-${flash.kind}`}>
                <span>{flash.text}</span>
                <button type="button" onClick={() => setFlash(null)} aria-label="关闭提示">
                  ×
                </button>
              </div>
            ) : null}
            {state ? (
              tabs.map((href) => (
                <div key={href} className={href === pathname ? "tab-pane" : "tab-pane off"} hidden={href !== pathname}>
                  <Suspense fallback={<div className="loading">正在打开…</div>}>
                    <WorkspaceView href={href} />
                  </Suspense>
                </div>
              ))
            ) : (
              <div className="loading">正在加载业务数据…</div>
            )}
          </div>
        </div>
      </div>
      {leavePrompt ? (
        <Modal title="尚未保存" onClose={() => setLeavePrompt(null)}>
          <p style={{ margin: "0 0 16px", lineHeight: 1.6 }}>{leavePrompt.message}</p>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setLeavePrompt(null)}>
              继续编辑
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                const next = leavePrompt.next;
                setLeavePrompt(null);
                next();
              }}
            >
              放弃修改
            </button>
          </div>
        </Modal>
      ) : null}
    </Ctx.Provider>
  );
}

const TAB_KEY = "yz-tabs";

function readTabs() {
  try {
    const raw = sessionStorage.getItem(TAB_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.startsWith("/"));
  } catch {
    return [];
  }
}
