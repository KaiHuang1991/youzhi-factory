"use client";

import { useRouter } from "next/navigation";
import { fmtTime } from "@/lib/format";
import { useStore } from "./shell";
import { PageHeader } from "./ui";

export function NotificationsPage() {
  const { state, act, busy } = useStore();
  const router = useRouter();
  if (!state) return null;
  return (
    <div>
      <PageHeader
        title="消息"
        desc="订单提交、排单、生产、入库和出库都会通知相关角色。"
        extra={
          <button className="btn" type="button" disabled={busy || state.unread === 0} onClick={() => act("notify.readAll", {}, "已全部标为已读")}>
            全部已读
          </button>
        }
      />
      <div className="card">
        <div className="card-bd">
          {state.notifications.map((note) => (
            <button
              key={note.id}
              className={note.read ? "notice" : "notice unread"}
              style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", border: 0, borderBottom: "1px solid var(--line)" }}
              type="button"
              onClick={async () => {
                if (!note.read) await act("notify.read", { id: note.id });
                if (note.href) router.push(note.href);
              }}
            >
              <b>{note.title}</b>
              <span className="muted"> · {fmtTime(note.createdAt)}</span>
              <div>{note.body}</div>
            </button>
          ))}
          {state.notifications.length === 0 ? <div className="empty">没有消息</div> : null}
        </div>
      </div>
    </div>
  );
}
