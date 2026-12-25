"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { HolidayId, HolidayTheme } from "@/lib/holiday";

const DOCK_KEY = "yz-holiday-mascot-dock";
const SIZE = 128;
const HEIGHT = 220;
const PEEK = 34;

type DockSide = "left" | "right";

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function readDock() {
  try {
    const raw = localStorage.getItem(DOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { side?: string; y?: number };
    if ((parsed.side !== "left" && parsed.side !== "right") || typeof parsed.y !== "number") return null;
    return { side: parsed.side as DockSide, y: parsed.y };
  } catch {
    return null;
  }
}

function writeDock(dock: { side: DockSide; y: number }) {
  try {
    localStorage.setItem(DOCK_KEY, JSON.stringify(dock));
  } catch {
    /* ignore */
  }
}

function defaultDock() {
  return {
    side: "right" as DockSide,
    y: Math.max(48, window.innerHeight - HEIGHT - 16),
  };
}

function dockX(side: DockSide, width: number, tucked: boolean) {
  if (side === "left") return tucked ? PEEK - width : 6;
  return tucked ? window.innerWidth - PEEK : window.innerWidth - width - 6;
}

function Bow({ x, y, color = "#e53935" }: { x: number; y: number; color?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M0 0c-10-8-16 2-8 8 4 2 8 0 8-4 0 4 4 6 8 4 8-6 2-16-8-8z" fill={color} />
      <circle cx="0" cy="2" r="3" fill="#c62828" />
      <path d="M-2 6l-4 12M2 6l4 12" stroke={color} strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function HolidayFigure({ id }: { id: HolidayId }) {
  if (id === "newyear") {
    return (
      <g>
        <circle cx="80" cy="78" r="46" fill="#fff4de" />
        <path d="M80 28v28M80 100v28M30 78h28M102 78h28M46 44l18 18M96 94l18 18M114 44L96 62M64 94L46 112" stroke="#d4a017" strokeWidth="5" strokeLinecap="round" />
        <circle cx="80" cy="78" r="12" fill="#c62828" />
        <circle cx="80" cy="22" r="6" fill="#f0c14a" />
        <circle cx="136" cy="78" r="6" fill="#c62828" />
        <circle cx="24" cy="78" r="6" fill="#f0c14a" />
        <circle cx="80" cy="134" r="6" fill="#c62828" />
        <path d="M48 148h64" stroke="#d4a017" strokeWidth="4" strokeLinecap="round" />
      </g>
    );
  }
  if (id === "laba") {
    return (
      <g>
        <ellipse cx="80" cy="118" rx="46" ry="16" fill="#8a5a32" />
        <path d="M36 78h88l-8 40H44z" fill="#c4843a" />
        <ellipse cx="80" cy="78" rx="44" ry="14" fill="#f3e0c4" />
        <circle cx="62" cy="76" r="5" fill="#9b1c1c" />
        <circle cx="80" cy="72" r="5" fill="#d4a017" />
        <circle cx="96" cy="78" r="5" fill="#2f7d4a" />
        <circle cx="70" cy="84" r="4" fill="#fff8f0" />
        <circle cx="90" cy="84" r="4" fill="#c46b2c" />
        <path d="M58 58c4-16 12-24 22-24s18 8 22 24" fill="none" stroke="#d7c4a8" strokeWidth="3" />
      </g>
    );
  }
  if (id === "chuxi") {
    return (
      <g>
        <rect x="28" y="36" width="44" height="108" rx="8" fill="#c62828" />
        <rect x="88" y="44" width="44" height="100" rx="8" fill="#9b1c1c" />
        <path d="M28 58h44M28 78h44M28 98h44M28 118h44M88 66h44M88 86h44M88 106h44M88 126h44" stroke="#f0c14a" strokeWidth="4" />
        <path d="M50 36c0-16 8-24 8-24M110 44c0-14 8-22 8-22" stroke="#d4a017" strokeWidth="3" />
        <circle cx="58" cy="12" r="5" fill="#f0c14a" />
        <circle cx="118" cy="20" r="5" fill="#f0c14a" />
      </g>
    );
  }
  if (id === "spring") {
    return (
      <g>
        <rect x="62" y="18" width="36" height="10" rx="3" fill="#d4a017" />
        <path d="M80 28v10" stroke="#d4a017" strokeWidth="3" />
        <ellipse cx="80" cy="78" rx="40" ry="46" fill="#c62828" />
        <path d="M42 78h76M80 32v92" stroke="#f6d98a" strokeWidth="3" />
        <ellipse cx="80" cy="78" rx="18" ry="46" fill="none" stroke="#f6d98a" strokeWidth="2" />
        <rect x="66" y="124" width="28" height="10" rx="2" fill="#d4a017" />
        <path d="M80 134v18" stroke="#c62828" strokeWidth="4" />
        <path d="M80 152c-8 8-8 16 0 16s8-8 0-16z" fill="#e0a106" />
      </g>
    );
  }
  if (id === "yuanxiao") {
    return (
      <g>
        <circle cx="80" cy="70" r="42" fill="#f0a202" />
        <circle cx="80" cy="70" r="28" fill="#ffcc66" />
        <path d="M80 28v-12M80 112v16" stroke="#b9380c" strokeWidth="4" />
        <path d="M48 128c8 16 56 16 64 0" fill="#fff4de" />
        <ellipse cx="64" cy="142" rx="10" ry="8" fill="#fff" stroke="#e0c8a8" />
        <ellipse cx="80" cy="148" rx="10" ry="8" fill="#fff" stroke="#e0c8a8" />
        <ellipse cx="96" cy="142" rx="10" ry="8" fill="#fff" stroke="#e0c8a8" />
      </g>
    );
  }
  if (id === "valentine") {
    return (
      <g>
        <path d="M80 132c-36-28-44-56-22-70 12-8 22 0 22 12 0-12 10-20 22-12 22 14 14 42-22 70z" fill="#d6336c" />
        <path d="M80 78c-14-12-16-24-8-30 5-4 8 0 8 5 0-5 3-9 8-5 8 6 6 18-8 30z" fill="#f8bbd0" />
        <circle cx="118" cy="46" r="14" fill="#e53935" />
        <circle cx="118" cy="46" r="7" fill="#f06595" />
        <path d="M118 60v36" stroke="#2f7d4a" strokeWidth="4" />
        <path d="M118 78c-14 0-18 10-18 10" fill="#2f7d4a" />
      </g>
    );
  }
  if (id === "qingming") {
    return (
      <g>
        <path d="M80 28c-8 28-36 48-36 84" fill="none" stroke="#2f7d4a" strokeWidth="5" />
        <path d="M80 28c8 32 38 50 36 88" fill="none" stroke="#3d8b5a" strokeWidth="5" />
        <path d="M80 32c0 36-6 64-2 96" fill="none" stroke="#24653b" strokeWidth="5" />
        <ellipse cx="46" cy="78" rx="12" ry="22" fill="#7aa36a" transform="rotate(-24 46 78)" />
        <ellipse cx="114" cy="86" rx="12" ry="22" fill="#8fbc8f" transform="rotate(22 114 86)" />
        <ellipse cx="70" cy="108" rx="10" ry="18" fill="#6f9b62" transform="rotate(-10 70 108)" />
        <ellipse cx="92" cy="116" rx="10" ry="18" fill="#7aa36a" transform="rotate(12 92 116)" />
      </g>
    );
  }
  if (id === "easter") {
    return (
      <g>
        <ellipse cx="58" cy="96" rx="28" ry="38" fill="#d0bdf4" />
        <path d="M34 88c10 8 38 8 48 0" fill="none" stroke="#8fbc8f" strokeWidth="5" />
        <circle cx="48" cy="84" r="4" fill="#7c5cbf" />
        <circle cx="66" cy="104" r="4" fill="#f0c14a" />
        <ellipse cx="108" cy="108" rx="24" ry="32" fill="#ffe08a" />
        <path d="M88 102c8 6 32 6 40 0" fill="none" stroke="#e07a9a" strokeWidth="5" />
        <ellipse cx="96" cy="36" rx="8" ry="22" fill="#f7efe6" />
        <ellipse cx="120" cy="36" rx="8" ry="22" fill="#f7efe6" />
        <circle cx="108" cy="62" r="22" fill="#fff8f2" />
        <circle cx="101" cy="60" r="2.4" fill="#3a2a22" />
        <circle cx="115" cy="60" r="2.4" fill="#3a2a22" />
        <ellipse cx="108" cy="68" rx="4" ry="2.6" fill="#e8a0a0" />
      </g>
    );
  }
  if (id === "duanwu") {
    return (
      <g>
        <path d="M48 36v92" stroke="#3d6b3a" strokeWidth="5" />
        <path d="M48 56c-22 6-28 22-18 32M48 76c22 6 28 22 18 32M48 96c-18 6-22 18-14 26" fill="#2f7d4a" />
        <path d="M34 128h28" stroke="#c62828" strokeWidth="5" />
        <path d="M108 48l36 84H72z" fill="#2f7d4a" />
        <path d="M108 68l22 52H86z" fill="#3d8b5a" />
        <path d="M86 104h44" stroke="#f6d98a" strokeWidth="4" />
      </g>
    );
  }
  if (id === "qixi") {
    return (
      <g>
        <ellipse cx="58" cy="78" rx="28" ry="18" fill="#2c3a4a" />
        <circle cx="82" cy="68" r="12" fill="#2c3a4a" />
        <path d="M90 68h16" stroke="#d4a017" strokeWidth="3" />
        <path d="M32 80c-12 6-16 18-8 22" fill="#1a242e" />
        <circle cx="84" cy="66" r="2.4" fill="#fff" />
        <path d="M96 108c12 16-6 28 6 48" stroke="#d46a8c" strokeWidth="5" fill="none" />
        <path d="M112 104c-10 16 8 26-4 50" stroke="#f0c14a" strokeWidth="5" fill="none" />
        <path d="M128 108c-12 16 6 26-4 46" stroke="#6e2a48" strokeWidth="5" fill="none" />
        <path d="M108 48c0-12 18-14 18 0 0 12-18 20-18 20s-18-8-18-20c0-14 18-12 18 0z" fill="#d46a8c" />
      </g>
    );
  }
  if (id === "midautumn") {
    return (
      <g>
        <circle cx="80" cy="72" r="48" fill="#f0c14a" />
        <circle cx="96" cy="60" r="36" fill="#fff4de" />
        <ellipse cx="52" cy="118" rx="12" ry="28" fill="#f4e4d4" />
        <ellipse cx="84" cy="118" rx="12" ry="28" fill="#f4e4d4" />
        <circle cx="68" cy="138" r="22" fill="#f7efe6" />
        <circle cx="61" cy="136" r="2.6" fill="#3a2a22" />
        <circle cx="75" cy="136" r="2.6" fill="#3a2a22" />
        <ellipse cx="68" cy="144" rx="4" ry="2.6" fill="#e8a0a0" />
        <circle cx="118" cy="132" r="20" fill="#d4a017" />
        <circle cx="118" cy="132" r="10" fill="#fff4de" />
        <path d="M118 122v20M108 132h20" stroke="#a56a1c" strokeWidth="2" />
      </g>
    );
  }
  if (id === "chongyang") {
    return (
      <g>
        <circle cx="80" cy="78" r="16" fill="#e0a15a" />
        <circle cx="80" cy="42" r="18" fill="#f0c48a" />
        <circle cx="80" cy="114" r="18" fill="#f0c48a" />
        <circle cx="44" cy="78" r="18" fill="#f0c48a" />
        <circle cx="116" cy="78" r="18" fill="#f0c48a" />
        <circle cx="54" cy="52" r="16" fill="#f6d7a8" />
        <circle cx="106" cy="52" r="16" fill="#f6d7a8" />
        <circle cx="54" cy="104" r="16" fill="#f6d7a8" />
        <circle cx="106" cy="104" r="16" fill="#f6d7a8" />
        <circle cx="80" cy="78" r="10" fill="#a45520" />
        <path d="M80 124v36" stroke="#2f7d4a" strokeWidth="5" />
      </g>
    );
  }
  if (id === "halloween") {
    return (
      <g>
        <ellipse cx="80" cy="96" rx="52" ry="46" fill="#d9480f" />
        <path d="M80 50v92M40 68c16 16 16 48 0 64M120 68c-16 16-16 48 0 64" fill="none" stroke="#9a3412" strokeWidth="3" />
        <rect x="72" y="34" width="16" height="20" rx="3" fill="#3b2418" />
        <path d="M58 88l10 8-10 8M102 88l-10 8 10 8" fill="#3b2418" />
        <path d="M58 122c10 12 34 12 44 0" fill="#3b2418" />
        <path d="M68 128h6M86 128h6" stroke="#d9480f" strokeWidth="3" />
      </g>
    );
  }
  if (id === "thanksgiving") {
    return (
      <g>
        <path d="M36 108c0-36 56-52 78-20 8 12 4 28-8 36-20 12-70 8-70-16z" fill="#b86a2b" />
        <circle cx="118" cy="78" r="18" fill="#d0893c" />
        <path d="M132 78h14" stroke="#c62828" strokeWidth="4" />
        <circle cx="122" cy="74" r="2.4" fill="#3b2418" />
        <path d="M48 86c-8-22 16-30 22-12M70 70c0-24 24-24 24 0M92 78c4-22 26-18 22 4" fill="#c46b2c" />
        <path d="M70 124c8 16 28 16 36 0" fill="#8f501c" />
        <path d="M40 148c16-18 36-10 40 0 6-14 28-18 44 0" fill="#c46b2c" />
      </g>
    );
  }
  if (id === "dongzhi") {
    return (
      <g>
        <ellipse cx="58" cy="88" rx="34" ry="24" fill="#fff8f0" stroke="#d9c4a8" strokeWidth="3" />
        <path d="M30 84c12-16 44-16 56 0" fill="none" stroke="#c4a484" strokeWidth="3" />
        <path d="M40 92c10-8 28-8 36 0" fill="none" stroke="#c4a484" strokeWidth="3" />
        <ellipse cx="104" cy="112" rx="34" ry="24" fill="#fff8f0" stroke="#d9c4a8" strokeWidth="3" />
        <path d="M76 108c12-16 44-16 56 0" fill="none" stroke="#c4a484" strokeWidth="3" />
        <path d="M86 116c10-8 28-8 36 0" fill="none" stroke="#c4a484" strokeWidth="3" />
        <path d="M118 36v48" stroke="#3d5a3a" strokeWidth="4" />
        <path d="M118 48l-16 16M118 48l16 16M118 64l-18 18M118 64l18 18" stroke="#2f7d4a" strokeWidth="4" />
      </g>
    );
  }
  return (
    <g>
      <Bow x={80} y={40} />
    </g>
  );
}

function HolidayArt({ holiday }: { holiday: HolidayTheme }) {
  if (holiday.id === "christmas") {
    return <img src="/holiday/christmas-tree.png" alt="" width={128} height={167} draggable={false} />;
  }
  if (holiday.id === "laba") {
    return <img src="/holiday/laba.png?v=3" alt="" width={128} height={163} draggable={false} />;
  }
  if (holiday.id === "chuxi") {
    return <img src="/holiday/chuxi.png" alt="" width={128} height={201} draggable={false} />;
  }
  if (holiday.id === "spring") {
    return <img src="/holiday/spring.png?v=1" alt="" width={128} height={125} draggable={false} />;
  }
  return (
    <svg viewBox="0 0 160 170" width="128" height="136" aria-hidden>
      <ellipse cx="80" cy="160" rx="42" ry="7" fill="rgba(20, 30, 40, 0.14)" />
      <HolidayFigure id={holiday.id} />
    </svg>
  );
}

export function HolidayMascot({ holiday }: { holiday: HolidayTheme }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [side, setSide] = useState<DockSide>("right");
  const [y, setY] = useState(80);
  const [pos, setPos] = useState({ x: 24, y: 80 });
  const [width, setWidth] = useState(SIZE);
  const [ready, setReady] = useState(false);
  const [talking, setTalking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const drag = useRef<{ dx: number; dy: number; startX: number; startY: number; moved: boolean } | null>(null);
  const talkTimer = useRef<number>();
  const hideTimer = useRef<number>();
  const stopDragListen = useRef<(() => void) | null>(null);
  const dockRef = useRef({ side: "right" as DockSide, y: 80, expanded: false });
  const posRef = useRef(pos);
  dockRef.current = { side, y, expanded };
  posRef.current = pos;

  function measureWidth() {
    return buttonRef.current?.offsetWidth || (window.innerWidth <= 860 ? 104 : SIZE);
  }

  function place(nextSide: DockSide, nextY: number, tucked: boolean, nextWidth = measureWidth()) {
    const top = clamp(nextY, 44, window.innerHeight - Math.max(HEIGHT, buttonRef.current?.offsetHeight || HEIGHT) - 8);
    setSide(nextSide);
    setY(top);
    setWidth(nextWidth);
    setPos({ x: dockX(nextSide, nextWidth, tucked), y: top });
    return top;
  }

  useEffect(() => {
    const saved = readDock() || defaultDock();
    const nextWidth = window.innerWidth <= 860 ? 104 : SIZE;
    const top = place(saved.side, saved.y, true, nextWidth);
    writeDock({ side: saved.side, y: top });
    setReady(true);
    const onResize = () => {
      const currentWidth = measureWidth();
      const current = dockRef.current;
      const topY = clamp(current.y, 44, window.innerHeight - HEIGHT - 8);
      setY(topY);
      setWidth(currentWidth);
      setPos({ x: dockX(current.side, currentWidth, !current.expanded), y: topY });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.clearTimeout(talkTimer.current);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  function speak() {
    setTalking(true);
    window.clearTimeout(talkTimer.current);
    talkTimer.current = window.setTimeout(() => setTalking(false), 2600);
  }

  function moveTo(clientX: number, clientY: number) {
    if (!drag.current) return;
    const nextWidth = measureWidth();
    const next = {
      x: clamp(clientX - drag.current.dx, PEEK - nextWidth, window.innerWidth - PEEK),
      y: clamp(clientY - drag.current.dy, 44, window.innerHeight - HEIGHT - 8),
    };
    if (Math.abs(clientX - drag.current.startX) > 3 || Math.abs(clientY - drag.current.startY) > 3) drag.current.moved = true;
    posRef.current = next;
    setPos(next);
  }

  function cancelHide() {
    window.clearTimeout(hideTimer.current);
  }

  function tuckAway() {
    if (drag.current) return;
    cancelHide();
    const current = dockRef.current;
    const nextWidth = measureWidth();
    setDragging(false);
    setExpanded(false);
    setTalking(false);
    setPos({ x: dockX(current.side, nextWidth, true), y: current.y });
  }

  function scheduleTuck(delay = 180) {
    cancelHide();
    hideTimer.current = window.setTimeout(() => {
      if (drag.current) return;
      if (buttonRef.current?.matches(":hover")) return;
      tuckAway();
    }, delay);
  }

  function reveal() {
    if (drag.current) return;
    cancelHide();
    const current = dockRef.current;
    const nextWidth = measureWidth();
    setExpanded(true);
    setPos({ x: dockX(current.side, nextWidth, false), y: current.y });
  }

  function finishDrag() {
    if (!drag.current) return;
    const moved = drag.current.moved;
    drag.current = null;
    stopDragListen.current?.();
    stopDragListen.current = null;
    setDragging(false);
    if (!moved) {
      reveal();
      speak();
      scheduleTuck(1600);
      return;
    }
    const nextWidth = measureWidth();
    const current = posRef.current;
    const nextSide: DockSide = current.x + nextWidth / 2 < window.innerWidth / 2 ? "left" : "right";
    const top = place(nextSide, current.y, true, nextWidth);
    writeDock({ side: nextSide, y: top });
    setExpanded(false);
    setTalking(false);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    cancelHide();
    const nextWidth = measureWidth();
    const openX = dockX(side, nextWidth, false);
    setExpanded(true);
    setPos({ x: openX, y });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* 部分环境没有指针捕获，窗口级移动事件仍可拖动 */
    }
    drag.current = { dx: event.clientX - openX, dy: event.clientY - y, startX: event.clientX, startY: event.clientY, moved: false };
    setDragging(true);
    stopDragListen.current?.();
    const onMove = (moveEvent: PointerEvent) => moveTo(moveEvent.clientX, moveEvent.clientY);
    const onMouseMove = (moveEvent: MouseEvent) => moveTo(moveEvent.clientX, moveEvent.clientY);
    const onUp = () => finishDrag();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("mouseup", onUp);
    stopDragListen.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("mouseup", onUp);
    };
  }

  useEffect(() => {
    return () => stopDragListen.current?.();
  }, []);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      if (drag.current || !dockRef.current.expanded) return;
      const el = buttonRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) scheduleTuck(80);
    };
    window.addEventListener("pointermove", onPointerMove);
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, []);

  if (!ready) return null;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`holiday-mascot no-print${dragging ? " dragging" : ""}${expanded ? " expanded" : " tucked"} side-${side}`}
      style={{ left: pos.x, top: pos.y, width }}
      aria-label={`${holiday.title}形象，贴边隐藏，可拖动`}
      title="贴在边缘，移上去展开，拖动后自动贴边"
      onPointerDown={onPointerDown}
      onPointerUp={() => finishDrag()}
      onLostPointerCapture={() => finishDrag()}
      onMouseEnter={reveal}
      onMouseLeave={() => scheduleTuck(120)}
      onPointerLeave={() => scheduleTuck(120)}
      onDoubleClick={() => {
        const next = defaultDock();
        const top = place(next.side, next.y, true);
        writeDock({ side: next.side, y: top });
        setExpanded(false);
      }}
    >
      {talking ? <span className="holiday-mascot-bubble">{holiday.greeting}</span> : null}
      <HolidayArt holiday={holiday} />
    </button>
  );
}
