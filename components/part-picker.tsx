"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Part } from "@/lib/types";

const COLOR_DOT: Record<string, string> = {
  粉色: "#f472b6",
  深粉色: "#db2777",
  深粉: "#db2777",
  尖盖粉色: "#f9a8d4",
  蓝色: "#3b82f6",
  实色蓝色: "#1d4ed8",
  深蓝: "#1e3a8a",
  大肚瓶新把蓝色: "#60a5fa",
  绿色: "#22c55e",
  实色绿色: "#15803d",
  深绿色: "#166534",
  深绿: "#166534",
  黄色: "#eab308",
  红色: "#ef4444",
  橙色: "#f97316",
  浅橙色: "#fdba74",
  浅橙: "#fdba74",
  白色: "#f8fafc",
  紫色: "#a855f7",
  半透明粉色: "#fbcfe8",
  半透明蓝色: "#bfdbfe",
  半透明绿色: "#bbf7d0",
  半透明黄色: "#fde68a",
};

export async function shrinkImage(file: File) {
  if (!file.type.startsWith("image/")) throw new Error("请上传图片");
  if (file.size > 8 * 1024 * 1024) throw new Error("图片太大");
  const bitmap = await createImageBitmap(file);
  const max = 480;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("图片无法读取");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}

function partLabel(part: Part) {
  return `${part.name}${part.spec ? ` ${part.spec}` : ""}`;
}

function normSku(value: string) {
  return value.toLowerCase().replace(/[\s\-_/]/g, "");
}

function partBlob(part: Part) {
  return `${part.name} ${part.sku} ${part.spec}`.toLowerCase();
}

function matchingParts(parts: Part[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const compact = normSku(q);
  const exact = parts.filter((part) => {
    const label = `${part.sku} ${part.name}${part.spec ? ` ${part.spec}` : ""}`.toLowerCase();
    return part.sku.toLowerCase() === q || normSku(part.sku) === compact || partLabel(part).toLowerCase() === q || label === q;
  });
  if (exact.length > 0) return exact;
  return parts.filter((part) => {
    const blob = partBlob(part);
    return blob.includes(q) || (compact.length >= 3 && normSku(`${part.sku} ${part.name}`).includes(compact));
  });
}

function families(parts: Part[], query: string) {
  const q = query.trim().toLowerCase();
  const compact = normSku(q);
  const names = new Set<string>();
  for (const part of parts) {
    const blob = partBlob(part);
    if (!q || blob.includes(q) || (compact.length >= 3 && normSku(`${part.sku} ${part.name}`).includes(compact))) names.add(part.name);
  }
  const groups: Part[][] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (!names.has(part.name) || seen.has(part.name)) continue;
    seen.add(part.name);
    groups.push(parts.filter((item) => item.name === part.name));
  }
  return groups;
}

export function PartSearch({
  parts,
  partId,
  onChange,
}: {
  parts: Part[];
  partId: string;
  onChange: (partId: string) => void;
}) {
  const selected = parts.find((item) => item.id === partId);
  const [query, setQuery] = useState(selected ? partLabel(selected) : "");
  const [open, setOpen] = useState(false);
  const [pendingId, setPendingId] = useState(partId || "");
  useEffect(() => {
    if (!selected) return;
    setQuery(partLabel(selected));
  }, [selected]);
  useEffect(() => {
    if (open) setPendingId(partId || "");
  }, [open, partId]);
  const rootRef = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => families(parts, query).slice(0, 8), [parts, query]);
  const more = useMemo(() => families(parts, query).length > 8, [parts, query]);
  const pending = parts.find((item) => item.id === pendingId);

  useEffect(() => {
    if (!open) return;
    function onDoc(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  function confirmPick(id: string) {
    const part = parts.find((item) => item.id === id);
    if (!part) return;
    onChange(part.id);
    setQuery(partLabel(part));
    setPendingId(part.id);
    setOpen(false);
  }

  const image = selected ? parts.find((item) => item.name === selected.name && item.image)?.image || selected.image : "";

  return (
    <div className="part-pick" ref={rootRef}>
      <div className="part-pick-row">
        <input
          value={query}
          placeholder="输入配件名称、编码或颜色"
          aria-label="搜索配件"
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const matches = matchingParts(parts, query);
            if (matches.length !== 1) return;
            event.preventDefault();
            confirmPick(matches[0].id);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setPendingId("");
            if (partId) onChange("");
          }}
        />
        {selected ? <div className="part-chosen">{image ? <img src={image} alt="" /> : "无图"}</div> : null}
      </div>
      {open ? (
        <div className="part-menu">
          {groups.length === 0 ? <div className="muted" style={{ padding: 8 }}>没有匹配的配件</div> : null}
          {groups.map((group) => {
            const thumb = group.find((item) => item.image)?.image;
            const sample = group[0];
            const groupPending = group.some((item) => item.id === pendingId);
            return (
              <div className="part-option" key={sample.name}>
                <div className="part-thumb">{thumb ? <img src={thumb} alt="" /> : "无图"}</div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="part-option-hd">
                    <div className="name">
                      {sample.name} <span className="muted">{sample.sku}</span>
                    </div>
                    {groupPending && pending ? (
                      <button
                        className="btn btn-sm btn-primary"
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => confirmPick(pending.id)}
                      >
                        保存
                      </button>
                    ) : null}
                  </div>
                  <div className="color-picks color-picks-check">
                    {group.map((item) => {
                      const checked = item.id === pendingId;
                      return (
                        <label key={item.id} className={checked ? "color-check-pick on" : "color-check-pick"}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              if (checked) {
                                setPendingId("");
                                return;
                              }
                              setPendingId(item.id);
                            }}
                          />
                          <i className="color-dot" style={{ background: COLOR_DOT[item.spec] || "#98a2b3" }} />
                          {item.spec || "选用"}
                          <span className="muted">{item.sku}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
          {more ? <div className="muted" style={{ padding: "4px 8px 8px" }}>继续输入，缩小范围</div> : null}
        </div>
      ) : null}
    </div>
  );
}
