"use client";

import type { ReactNode } from "react";
import { colorFill } from "@/lib/format";

export function Loading({ text = "正在加载…" }: { text?: string }) {
  return (
    <div className="loading">
      <span className="spinner" aria-hidden />
      <span>{text}</span>
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder = "搜索单号" }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <input className="search" value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />;
}

export function PageHeader({ title, desc, extra }: { title: string; desc?: string; extra?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {desc ? <p>{desc}</p> : null}
      </div>
      {extra ? <div className="links">{extra}</div> : null}
    </div>
  );
}

const KNOWN_TAGS = new Set([
  "draft",
  "pending_schedule",
  "pending",
  "requested",
  "schedule_rejected",
  "rejected",
  "cancelled",
  "ready_to_deliver",
  "in_progress",
  "in_production",
  "done_pending_inbound",
  "production_done",
  "partial",
  "partial_delivered",
  "fully_delivered",
  "completed",
  "confirmed",
  "shipped",
  "closed",
  "over",
  "await",
]);

export function Tag({ value, label }: { value: string; label: string }) {
  const tone = KNOWN_TAGS.has(value) ? value : "pending";
  return <span className={`tag tag-${tone}`}>{label}</span>;
}

export function ColorDot({ color, bare }: { color: string; bare?: boolean }) {
  const swatch = <i className="swatch" style={{ background: colorFill(color) }} />;
  if (bare) return swatch;
  return (
    <span className="color-name">
      {swatch}
      {color}
    </span>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-mask">
      <div className={wide ? "modal modal-wide" : "modal"}>
        <div className="modal-title">
          <span>{title}</span>
          <button type="button" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ReasonDialog({
  title,
  label,
  confirmText,
  danger,
  onClose,
  onConfirm,
}: {
  title: string;
  label: string;
  confirmText: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onConfirm(String(data.get("reason") || ""));
        }}
      >
        <label className="field">
          <span>{label}</span>
          <textarea name="reason" rows={3} autoFocus required />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className={danger ? "btn btn-danger" : "btn btn-primary"}>
            {confirmText}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-text">{children}</div>
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function ToastStack({
  items,
  onClose,
}: {
  items: { id: number; kind: "ok" | "err"; text: string }[];
  onClose: (id: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast-${item.kind}`}>
          <span>{item.text}</span>
          <button type="button" onClick={() => onClose(item.id)} aria-label="关闭">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
