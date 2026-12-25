"use client";

import { useEffect, useState } from "react";
import { holidayCatalog, shanghaiHoliday } from "@/lib/holiday";
import { PageHeader } from "./ui";
import { useStore } from "./shell";

const SWATCH: Record<string, string> = {
  laba: "#9a5b2e",
  chuxi: "#c62828",
  spring: "#c62828",
  yuanxiao: "#d9480f",
  qingming: "#2f7d4a",
  duanwu: "#1f7a4d",
  qixi: "#b5446e",
  midautumn: "#c9842a",
  chongyang: "#c46b2c",
  dongzhi: "#3d6f8f",
  newyear: "#c62828",
  valentine: "#d6336c",
  easter: "#7c5cbf",
  halloween: "#d9480f",
  thanksgiving: "#b86a2b",
  christmas: "#1b5e3b",
};

const GROUPS = [
  { title: "中国传统节日", ids: ["laba", "chuxi", "spring", "yuanxiao", "qingming", "duanwu", "qixi", "midautumn", "chongyang", "dongzhi"] },
  { title: "西方主要节日", ids: ["newyear", "valentine", "easter", "halloween", "thanksgiving", "christmas"] },
];

export function ThemeGallery() {
  const { state, act, busy } = useStore();
  const catalog = holidayCatalog();
  const today = shanghaiHoliday();
  const [choice, setChoice] = useState("auto");

  useEffect(() => {
    let alive = true;
    async function load() {
      const res = await fetch("/api/theme", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { choice?: string };
      if (alive) setChoice(data.choice || "auto");
    }
    load().catch(() => undefined);
    window.addEventListener("yz-holiday", load);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      window.removeEventListener("yz-holiday", load);
      window.removeEventListener("focus", load);
    };
  }, []);

  if (state && state.me.activeRole !== "admin") {
    return (
      <div className="screen-only">
        <PageHeader title="节日主题" desc="节日主题由管理员统一设置，全员共用同一套界面。" />
        <div className="empty">只有管理员可以设置节日主题</div>
      </div>
    );
  }

  async function pick(next: string) {
    const saved = await act("theme.save", { choice: next }, "节日主题已更新");
    if (!saved.ok) return;
    setChoice(next);
    window.dispatchEvent(new Event("yz-holiday"));
  }

  const current =
    choice === "auto"
      ? today
        ? `跟随当天节日，今天是${today.title}`
        : "跟随当天节日，今天没有节日主题"
      : choice === "plain"
        ? "平时界面"
        : catalog.find((item) => item.id === choice)?.title || "平时界面";

  return (
    <div className="screen-only">
      <PageHeader title="节日主题" desc="管理员可以切换当前界面。选定后全员看到同一套主题。" />
      <div className="card">
        <div className="card-bd theme-current">
          <div>
            <b>当前主题</b>
            <p className="muted">{current}</p>
          </div>
          <div className="theme-actions">
            <button className={choice === "auto" ? "btn btn-primary" : "btn"} type="button" disabled={busy} onClick={() => pick("auto")}>
              跟随当天节日
            </button>
            <button className={choice === "plain" ? "btn btn-primary" : "btn"} type="button" disabled={busy} onClick={() => pick("plain")}>
              平时界面
            </button>
          </div>
        </div>
      </div>
      {GROUPS.map((group) => (
        <section key={group.title} className="theme-group">
          <h2>{group.title}</h2>
          <div className="theme-grid">
            {group.ids.map((id) => {
              const theme = catalog.find((item) => item.id === id)!;
              const on = choice === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  disabled={busy}
                  className={on ? "theme-card on" : "theme-card"}
                  style={{ borderTopColor: SWATCH[theme.id] }}
                  onClick={() => pick(theme.id)}
                >
                  <span className="theme-card-mark" aria-hidden>
                    {theme.mark}
                  </span>
                  <b>{theme.title}</b>
                  <span>{theme.greeting}</span>
                  <em>{on ? "正在使用" : "切换到这个主题"}</em>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
