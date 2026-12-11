"use client";

import { useState } from "react";
import { ASSIGNABLE_ROLES, ROLE_LABEL, can } from "@/lib/format";
import { filtering, queryOf, textHit } from "@/lib/list-filter";
import type { PublicUser, Role } from "@/lib/types";
import { FilterPanel } from "./filter-panel";
import { ListFoot, pageOf } from "./list-page";
import { useStore } from "./shell";
import { Modal, PageHeader } from "./ui";

type Draft = {
  id?: string;
  username: string;
  name: string;
  password: string;
  roles: Role[];
};

function rolesText(roles: Role[]) {
  return roles.map((role) => ROLE_LABEL[role]).join("、") || "—";
}

export function UsersPage() {
  const { state, act, busy, notify } = useStore();
  const [values, setValues] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);

  if (!state) return null;
  if (!can(state.me.activeRole, ["admin"]) || state.me.activeRole !== "admin") {
    return <PageHeader title="账号管理" desc="账号与角色权限仅管理员可维护。" />;
  }

  const rows = [...(state.users || [])]
    .filter((user) => {
      if (!textHit(user.username, queryOf(values, "username"))) return false;
      if (!textHit(user.name, queryOf(values, "name"))) return false;
      if (values.role && !user.roles.includes(values.role as Role)) return false;
      if (values.status === "on" && user.disabled) return false;
      if (values.status === "off" && !user.disabled) return false;
      return true;
    })
    .sort((a, b) => a.username.localeCompare(b.username));
  const view = pageOf(rows, page);

  async function saveDraft() {
    if (!draft) return;
    if (!draft.username.trim()) return notify("请填写登录名");
    if (!draft.name.trim()) return notify("请填写姓名");
    if (!draft.id && !draft.password.trim()) return notify("新建账号请设置密码");
    if (draft.password.trim() && draft.password.trim().length < 6) return notify("密码至少 6 位");
    if (draft.roles.length === 0) return notify("请至少勾选一个角色");
    const done = await act(
      "user.save",
      {
        id: draft.id,
        username: draft.username.trim(),
        name: draft.name.trim(),
        password: draft.password,
        roles: draft.roles,
      },
      draft.id ? "账号已保存" : "已新建账号",
    );
    if (done.ok) setDraft(null);
  }

  function toggleRole(role: Role) {
    if (!draft) return;
    setDraft({
      ...draft,
      roles: draft.roles.includes(role) ? draft.roles.filter((item) => item !== role) : [...draft.roles, role],
    });
  }

  async function toggleDisabled(user: PublicUser) {
    const next = !user.disabled;
    await act("user.disable", { id: user.id, disabled: next }, next ? "账号已停用" : "账号已启用");
  }

  return (
    <div>
      <PageHeader
        title="账号管理"
        desc="管理员可新建登录账号、设置密码，并勾选角色权限（业务 / 包装 / 机器房 / 仓库 / 管理员）。停用后不能登录。"
        extra={
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => setDraft({ username: "", name: "", password: "", roles: ["sales"] })}
          >
            新建账号
          </button>
        }
      />
      <FilterPanel
        idPrefix="user"
        fields={[
          { type: "text", key: "username", label: "登录名", placeholder: "请输入登录名" },
          { type: "text", key: "name", label: "姓名", placeholder: "请输入姓名" },
          {
            type: "select",
            key: "role",
            label: "角色",
            options: ASSIGNABLE_ROLES.map((role) => ({ value: role, label: ROLE_LABEL[role] })),
          },
          {
            type: "select",
            key: "status",
            label: "状态",
            options: [
              { value: "on", label: "启用" },
              { value: "off", label: "停用" },
            ],
          },
        ]}
        values={values}
        onChange={(key, value) => {
          setValues((current) => ({ ...current, [key]: value }));
          setPage(1);
        }}
        onClear={() => {
          setValues({});
          setPage(1);
        }}
      />
      <div className="card">
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>登录名</th>
                <th>姓名</th>
                <th>角色权限</th>
                <th>状态</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {view.slice.map((user) => (
                <tr key={user.id}>
                  <td className="strong">{user.username}</td>
                  <td>{user.name}</td>
                  <td>{rolesText(user.roles)}</td>
                  <td className={user.disabled ? "mz-bad" : "mz-ok"}>{user.disabled ? "已停用" : "启用"}</td>
                  <td>
                    <span className="links">
                      <button
                        className="btn btn-sm"
                        type="button"
                        onClick={() =>
                          setDraft({
                            id: user.id,
                            username: user.username,
                            name: user.name,
                            password: "",
                            roles: [...user.roles],
                          })
                        }
                      >
                        编辑
                      </button>
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={busy || user.id === state.me.id}
                        onClick={() => void toggleDisabled(user)}
                      >
                        {user.disabled ? "启用" : "停用"}
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
              {view.total === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="empty">{filtering(values) ? "没有符合条件的账号" : "还没有账号"}</div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <ListFoot total={view.total} page={view.current} pages={view.pages} onPage={setPage} />
      </div>

      {draft ? (
        <Modal title={draft.id ? "编辑账号" : "新建账号"} onClose={() => setDraft(null)}>
          <label className="field">
            <span>登录名</span>
            <input
              value={draft.username}
              onChange={(event) => setDraft({ ...draft, username: event.target.value })}
              placeholder="字母数字，如 sales2"
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>姓名</span>
            <input
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              placeholder="显示在单据上的姓名"
            />
          </label>
          <label className="field">
            <span>{draft.id ? "新密码（留空则不改）" : "密码"}</span>
            <input
              type="password"
              value={draft.password}
              onChange={(event) => setDraft({ ...draft, password: event.target.value })}
              placeholder={draft.id ? "不修改请留空" : "至少 6 位"}
              autoComplete="new-password"
            />
          </label>
          <div className="field">
            <span>角色权限</span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 8 }}>
              {ASSIGNABLE_ROLES.map((role) => (
                <label key={role} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <input type="checkbox" checked={draft.roles.includes(role)} onChange={() => toggleRole(role)} />
                  {ROLE_LABEL[role]}
                </label>
              ))}
            </div>
            <p className="hint">可多选。登录后若有多个角色，可在右上角切换身份。</p>
          </div>
          <div className="modal-actions">
            <button className="btn" type="button" onClick={() => setDraft(null)}>
              取消
            </button>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void saveDraft()}>
              保存
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
