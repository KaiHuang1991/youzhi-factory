"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { COMPANY, DEPT_LABEL, NAV_EMOJI, ROLE_LABEL, groupNav, navFor, pathAllowed, unfinishedOrders } from "@/lib/format";
import { boardCounts } from "@/lib/machine-board";
import { partsInboundBadge, packagingOrdersBadge, schedulePackagingBadge } from "@/lib/schedule-doc";
import type { PublicState, Role } from "@/lib/types";
import { watchTableResize } from "./table-resize";
import { Loading, Modal, ToastStack } from "./ui";
import { WorkspaceView, tabTitle } from "./workspace";

type ToastItem = { id: number; kind: "ok" | "err"; text: string };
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
  /** 用新地址替换页签（新建单保存后打开详情并关掉新建页） */
  replaceTab: (href: string, fromHref?: string) => void;
  /** 打开页签（与侧栏一致，避免裸 Link 打乱页签） */
  openTab: (href: string) => void;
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
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [tabs, setTabs] = useState<string[]>([pathname]);
  const [leaveGuard, setLeaveGuardState] = useState<LeaveGuard | null>(null);
  const [leavePrompt, setLeavePrompt] = useState<null | { message: string; next: () => void }>(null);
  const [idleWarn, setIdleWarn] = useState(false);
  const leaveGuardRef = useRef<LeaveGuard | null>(null);
  const lock = useRef(false);
  const skipPath = useRef(true);
  /** 保存后替换页签时，避免路由变更 effect 又把旧页签加回来 */
  const tabReplaceRef = useRef<null | { from: string; to: string }>(null);
  const lastActiveRef = useRef(Date.now());
  const toastId = useRef(1);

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

  const replaceTab = useCallback(
    (href: string, fromHref?: string) => {
      if (!href) return;
      const from = fromHref || pathname;
      if (href === from) return;
      setLeaveGuard(null);
      tabReplaceRef.current = { from, to: href };
      setTabs((current) => {
        let next = applyTabReplace(current, from, href);
        // 新建销售单保存后强制去掉空白新建页签（避免仍留在页签栏）
        if (isNewOrderTab(from)) {
          next = next.filter((item) => !isNewOrderTab(item));
        }
        if (!next.includes(href)) next.push(href);
        return next;
      });
      router.replace(href);
    },
    [pathname, router, setLeaveGuard],
  );

  const refresh = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.status === 401) {
      clearAllTabs();
      await fetch("/api/auth/logout", { method: "POST" });
      location.href = "/login";
      return;
    }
    setState(await res.json());
  }, []);

  const pushToast = useCallback((text: string, kind: "ok" | "err" = "err") => {
    const id = toastId.current++;
    setToasts((current) => [...current.slice(-4), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, kind === "ok" ? 2800 : 4200);
  }, []);

  useEffect(() => {
    refresh().catch(() => pushToast("数据加载失败", "err"));
    const onFocus = () => refresh().catch(() => undefined);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh, pushToast]);

  // 登录态 1 小时：空闲约 50 分钟提示先保存，避免编辑中途被踢
  useEffect(() => {
    const bump = () => {
      lastActiveRef.current = Date.now();
      setIdleWarn(false);
    };
    const onPointer = () => bump();
    const onKey = () => bump();
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    const timer = window.setInterval(() => {
      if (Date.now() - lastActiveRef.current > 50 * 60 * 1000) setIdleWarn(true);
    }, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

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

  // 按当前登录人 + 身份过滤标签；换账号/换身份不再带上别人的页签
  useEffect(() => {
    if (!state?.me) return;
    clearLegacyTabs();
    const role = state.me.activeRole;
    const userKey = `${state.me.id}:${role}`;
    const saved = readTabs(userKey).filter((href) => pathAllowed(role, href));
    const next = saved.length ? saved : ["/"];
    if (!pathAllowed(role, pathname)) {
      setTabs(["/"]);
      writeTabs(userKey, ["/"]);
      if (pathname !== "/") router.replace("/");
      return;
    }
    if (!next.includes(pathname)) next.push(pathname);
    setTabs(next);
    writeTabs(userKey, next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.me.id, state?.me.activeRole]);

  useEffect(() => {
    if (skipPath.current) {
      skipPath.current = false;
      return;
    }
    if (!state?.me) return;
    if (!pathAllowed(state.me.activeRole, pathname)) {
      router.replace("/");
      return;
    }
    setTabs((current) => {
      const pending = tabReplaceRef.current;
      let next: string[];
      if (pending && pathname === pending.to) {
        tabReplaceRef.current = null;
        next = applyTabReplace(current, pending.from, pending.to);
        // 与 replaceTab 一致：从新建页进来时清掉新建页签
        if (isNewOrderTab(pending.from)) {
          next = next.filter((item) => !isNewOrderTab(item));
        }
        if (!next.includes(pathname)) next.push(pathname);
      } else if (pending && (pathname === pending.from || (isNewOrderTab(pathname) && isNewOrderTab(pending.from)))) {
        // 路由尚未切走：不要把「新建销售单」页签加回来
        next = current;
      } else {
        next = current.includes(pathname) ? current : [...current, pathname];
        // 已打开订单详情后，清掉残留的新建页签
        if (pathname.startsWith("/orders/") && !isNewOrderTab(pathname)) {
          next = next.filter((item) => !isNewOrderTab(item));
        }
      }
      writeTabs(`${state.me.id}:${state.me.activeRole}`, next);
      return next;
    });
  }, [pathname, router, state?.me]);

  useEffect(() => {
    if (!state?.me) return;
    writeTabs(`${state.me.id}:${state.me.activeRole}`, tabs);
  }, [tabs, state?.me]);

  useEffect(() => watchTableResize(document.body), []);

  const act = useCallback(async (type: string, payload?: Record<string, unknown>, okMessage?: string): Promise<ActResult> => {
    if (lock.current) return { ok: false };
    lock.current = true;
    setBusy(true);
    try {
      const res = await fetch("/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, payload: payload || {} }),
      });
      if (res.status === 401) {
        clearAllTabs();
        location.href = "/login";
        return { ok: false };
      }
      const data = await res.json();
      if (!res.ok) {
        pushToast(data.error || "操作失败", "err");
        return { ok: false };
      }
      setState(data.state);
      if (okMessage) pushToast(okMessage, "ok");
      return { ok: true, result: data.result };
    } catch {
      pushToast("网络异常，请重试", "err");
      return { ok: false };
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [pushToast]);

  const notify = useCallback(
    (text: string, kind: "ok" | "err" = "err") => {
      pushToast(text, kind);
    },
    [pushToast],
  );

  useEffect(() => {
    if (!leaveGuard) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = leaveGuard.message;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [leaveGuard]);

  const openTab = useCallback(
    (href: string) => {
      if (!href || href === pathname) return;
      requestLeave(() => router.push(href));
    },
    [pathname, requestLeave, router],
  );

  const value = useMemo(
    () => ({ state, busy, refresh, act, notify, setLeaveGuard, requestLeave, replaceTab, openTab }),
    [state, busy, refresh, act, notify, setLeaveGuard, requestLeave, replaceTab, openTab],
  );
  const role = state?.me.activeRole;
  const nav = role ? groupNav(navFor(role)) : [];
  const visibleTabs = role ? tabs.filter((href) => pathAllowed(role, href)) : tabs;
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
      pushToast("切换身份失败", "err");
      return;
    }
    const nextState = await res.json();
    setState(nextState);
    const key = `${nextState.me.id}:${next}`;
    clearLegacyTabs();
    setTabs(["/"]);
    writeTabs(key, ["/"]);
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
    if (state?.me && !pathAllowed(state.me.activeRole, href)) {
      pushToast("当前身份不能打开这个功能", "err");
      return;
    }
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
              {busy ? (
                <span className="busy-chip" aria-live="polite">
                  <span className="spinner spinner-sm" aria-hidden />
                  处理中…
                </span>
              ) : null}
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
              {state?.me.activeRole === "admin" ? (
                <button className="btn btn-sm" type="button" onClick={() => openTab("/themes")}>
                  主题
                </button>
              ) : null}
              <button
                className="btn btn-sm"
                type="button"
                onClick={async () => {
                  clearAllTabs();
                  await fetch("/api/auth/logout", { method: "POST" });
                  location.href = "/login";
                }}
              >
                退出
              </button>
            </div>
          </header>
          {visibleTabs.length > 0 ? (
            <div className="tabbar" role="tablist" aria-label="已打开的页面">
              {visibleTabs.map((href) => {
                const title = tabTitle(href, state);
                const on = href === pathname;
                return (
                  <div
                    key={href}
                    className={on ? "tab on" : "tab"}
                    role="tab"
                    aria-selected={on}
                    ref={
                      on
                        ? (node) => {
                            node?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
                          }
                        : undefined
                    }
                  >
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
            {idleWarn ? (
              <div className="banner banner-err">
                <span>已较久未操作，登录即将过期。请先保存正在编辑的内容，点任意处可继续（操作会自动续期）。</span>
                <button type="button" onClick={() => setIdleWarn(false)} aria-label="关闭提示">
                  ×
                </button>
              </div>
            ) : null}
            {state ? (
              visibleTabs.map((href) => (
                <div key={href} className={href === pathname ? "tab-pane" : "tab-pane off"} hidden={href !== pathname}>
                  <Suspense fallback={<Loading text="正在打开…" />}>
                    <WorkspaceView href={href} />
                  </Suspense>
                </div>
              ))
            ) : (
              <Loading text="正在加载业务数据…" />
            )}
          </div>
        </div>
      </div>
      <ToastStack items={toasts} onClose={(id) => setToasts((current) => current.filter((item) => item.id !== id))} />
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
const TAB_KEY_PREFIX = "yz-tabs:";

function isNewOrderTab(href: string) {
  return href === "/orders/new" || href.startsWith("/orders/new?");
}

/** 用 to 替换 from，保持原页签位置，并去掉重复 */
function applyTabReplace(current: string[], from: string, to: string) {
  const index = current.findIndex((item) => item === from || (isNewOrderTab(from) && isNewOrderTab(item)));
  const next = current.filter((item) => item !== from && item !== to && !(isNewOrderTab(from) && isNewOrderTab(item)));
  if (index >= 0) next.splice(Math.min(index, next.length), 0, to);
  else next.push(to);
  return next;
}

function tabStorageKey(userKey: string) {
  return `${TAB_KEY_PREFIX}${userKey}`;
}

function readTabs(userKey: string) {
  try {
    const raw = sessionStorage.getItem(tabStorageKey(userKey));
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.startsWith("/"));
  } catch {
    return [];
  }
}

function writeTabs(userKey: string, tabs: string[]) {
  try {
    sessionStorage.setItem(tabStorageKey(userKey), JSON.stringify(tabs));
  } catch {
    /* ignore quota */
  }
}

function clearLegacyTabs() {
  try {
    sessionStorage.removeItem(TAB_KEY);
  } catch {
    /* ignore */
  }
}

function clearAllTabs() {
  try {
    clearLegacyTabs();
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key && (key === TAB_KEY || key.startsWith(TAB_KEY_PREFIX))) keys.push(key);
    }
    for (const key of keys) sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
