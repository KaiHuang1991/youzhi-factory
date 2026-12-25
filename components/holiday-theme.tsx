"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { holidayLine, resolveTheme, type HolidayTheme } from "@/lib/holiday";
import { HolidayMascot } from "./holiday-mascot";
import { HolidayHanging, holidayCornerHangings, holidayHangingSet } from "./holiday-hangings";

const FLAKES = [4, 9, 14, 19, 24, 29, 34, 39, 44, 49, 54, 59, 64, 69, 74, 79, 84, 89, 94, 7, 17, 27, 37, 47, 57, 67, 77, 87];
const GARLAND = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const WELCOME_KEY = "yz-holiday-welcome";
const WELCOME_MS = 8000;

function applyHoliday(holiday: HolidayTheme | null) {
  if (holiday) document.documentElement.setAttribute("data-holiday", holiday.id);
  else document.documentElement.removeAttribute("data-holiday");
}

function welcomeLeft() {
  try {
    const started = Number(sessionStorage.getItem(WELCOME_KEY) || 0);
    if (!started) return 0;
    return Math.max(0, WELCOME_MS - (Date.now() - started));
  } catch {
    return 0;
  }
}

export function HolidayDecor({ holiday, line, raining }: { holiday: HolidayTheme; line?: string; raining: boolean }) {
  return (
    <>
      <div className="holiday-ribbon no-print" role="status">
        <span aria-hidden>{holiday.mark}</span>
        <b>{holiday.greeting}</b>
        <span>{line || holidayLine(holiday)}</span>
        <span aria-hidden>{holiday.mark}</span>
      </div>
      <div className="holiday-garland no-print" aria-hidden>
        {GARLAND.map((index) => {
          const set = holidayHangingSet(holiday.id);
          return (
            <i key={index}>
              <HolidayHanging kind={set[index % set.length]} size={26} />
            </i>
          );
        })}
      </div>
      <div className="holiday-corners no-print" aria-hidden>
        <b className="nw">
          <HolidayHanging kind={holidayCornerHangings(holiday.id)[0]} size={52} />
        </b>
        <b className="ne">
          <HolidayHanging kind={holidayCornerHangings(holiday.id)[1]} size={52} />
        </b>
        <b className="sw">
          <HolidayHanging kind={holidayCornerHangings(holiday.id)[2]} size={48} />
        </b>
      </div>
      {raining ? (
        <div className={`holiday-snow holiday-motif-${holiday.motif} no-print`} aria-hidden>
          {FLAKES.map((left, index) => {
            const set = holidayHangingSet(holiday.id);
            return (
              <i
                key={`${left}-${index}`}
                style={{
                  left: `${left}%`,
                  animationDelay: `${(index % 8) * 0.45}s`,
                  animationDuration: `${7 + (index % 6)}s`,
                }}
              >
                <HolidayHanging kind={set[index % set.length]} size={22} />
              </i>
            );
          })}
        </div>
      ) : null}
      <HolidayMascot holiday={holiday} />
    </>
  );
}

export function HolidayRuntime({ initial, initialChoice }: { initial: HolidayTheme | null; initialChoice: string }) {
  const pathname = usePathname();
  const [holiday, setHoliday] = useState<HolidayTheme | null>(initial);
  const [choice, setChoice] = useState(initialChoice || "auto");
  const [raining, setRaining] = useState(false);

  useEffect(() => {
    let alive = true;
    async function sync() {
      try {
        const res = await fetch("/api/theme", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { choice?: string };
        if (!alive) return;
        const nextChoice = data.choice || "auto";
        const next = resolveTheme(nextChoice);
        setChoice(nextChoice);
        setHoliday(next);
        applyHoliday(next);
      } catch {
        /* keep the server-rendered theme */
      }
    }
    applyHoliday(initial);
    sync();
    window.addEventListener("yz-holiday", sync);
    window.addEventListener("focus", sync);
    const timer = window.setInterval(sync, 20000);
    return () => {
      alive = false;
      window.removeEventListener("yz-holiday", sync);
      window.removeEventListener("focus", sync);
      window.clearInterval(timer);
    };
  }, [initial]);

  useEffect(() => {
    if (pathname === "/login") {
      setRaining(true);
      return;
    }
    const left = welcomeLeft();
    if (left <= 0) {
      setRaining(false);
      try {
        sessionStorage.removeItem(WELCOME_KEY);
      } catch {
        /* ignore */
      }
      return;
    }
    setRaining(true);
    const timer = window.setTimeout(() => {
      setRaining(false);
      try {
        sessionStorage.removeItem(WELCOME_KEY);
      } catch {
        /* ignore */
      }
    }, left);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  if (!holiday) return null;
  const line = choice === "auto" ? holidayLine(holiday) : `正在使用${holiday.title}主题`;
  return <HolidayDecor holiday={holiday} line={line} raining={raining} />;
}
