import type { KeyboardEvent } from "react";

const ARROW: Record<string, "left" | "right" | "up" | "down"> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

const FOCUSABLE = "input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled])";

function isVisible(el: HTMLElement) {
  return Boolean(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
}

function cellFocusables(cell: HTMLElement) {
  return [...cell.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => isVisible(el) && el.tabIndex !== -1);
}

function focusEl(el: HTMLElement | undefined) {
  if (!el) return;
  el.focus();
  if (el instanceof HTMLInputElement && el.type !== "checkbox" && el.type !== "date" && el.type !== "button") {
    try {
      el.select();
    } catch {
      /* date/number may not support select */
    }
  } else if (el instanceof HTMLTextAreaElement) {
    el.select();
  }
}

function caretJumpAllowed(target: HTMLElement, dir: "left" | "right") {
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return true;
  if (target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "date")) return true;
  try {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    const len = target.value.length;
    // 刚落到单元格时全选，方向键直接跳格
    if (start === 0 && end === len) return true;
    if (start !== end) return false;
    if (dir === "left") return start === 0;
    return end === len;
  } catch {
    return true;
  }
}

function textareaAtEdge(target: HTMLTextAreaElement, dir: "up" | "down") {
  const start = target.selectionStart ?? 0;
  const end = target.selectionEnd ?? 0;
  if (start !== end && !(start === 0 && end === target.value.length)) return false;
  if (dir === "up") return target.value.slice(0, start).indexOf("\n") === -1;
  return target.value.slice(end).indexOf("\n") === -1;
}

type CellPos = { row: number; col: number; el: HTMLElement };

function listCells(root: HTMLElement): CellPos[] {
  const seen = new Set<string>();
  const cells: CellPos[] = [];
  for (const el of root.querySelectorAll<HTMLElement>("[data-grid-row][data-grid-col]")) {
    const row = Number(el.dataset.gridRow);
    const col = Number(el.dataset.gridCol);
    if (!Number.isFinite(row) || !Number.isFinite(col)) continue;
    const key = `${row}:${col}`;
    if (seen.has(key)) continue;
    if (cellFocusables(el).length === 0) continue;
    seen.add(key);
    cells.push({ row, col, el });
  }
  return cells;
}

function nearestCol(cells: CellPos[], row: number, col: number) {
  const rowCells = cells.filter((item) => item.row === row).sort((a, b) => a.col - b.col);
  if (!rowCells.length) return null;
  return rowCells.reduce((best, item) => (Math.abs(item.col - col) < Math.abs(best.col - col) ? item : best));
}

function findNeighbor(root: HTMLElement, row: number, col: number, dir: "left" | "right" | "up" | "down") {
  const cells = listCells(root);
  const rows = [...new Set(cells.map((item) => item.row))].sort((a, b) => a - b);
  const rowIndex = rows.indexOf(row);
  if (rowIndex < 0) return null;

  if (dir === "left" || dir === "right") {
    const same = cells.filter((item) => item.row === row).sort((a, b) => a.col - b.col);
    if (dir === "left") {
      const prev = [...same].reverse().find((item) => item.col < col);
      if (prev) return prev;
      const prevRow = rows[rowIndex - 1];
      if (prevRow === undefined) return null;
      return cells.filter((item) => item.row === prevRow).sort((a, b) => b.col - a.col)[0] || null;
    }
    const next = same.find((item) => item.col > col);
    if (next) return next;
    const nextRow = rows[rowIndex + 1];
    if (nextRow === undefined) return null;
    return cells.filter((item) => item.row === nextRow).sort((a, b) => a.col - b.col)[0] || null;
  }

  const nextRow = dir === "up" ? rows[rowIndex - 1] : rows[rowIndex + 1];
  if (nextRow === undefined) return null;
  return nearestCol(cells, nextRow, col);
}

/** 销售单表格：方向键在可编辑单元格之间跳转 */
export function onOrderGridKeyDown(event: KeyboardEvent<HTMLElement>) {
  const dir = ARROW[event.key];
  if (!dir) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.nativeEvent.isComposing) return;

  const root = event.currentTarget;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !root.contains(target)) return;

  const locked = target.closest("[data-grid-lock='menu']");
  if (locked) return;

  const cell = target.closest<HTMLElement>("[data-grid-row][data-grid-col]");
  if (!cell || !root.contains(cell)) return;

  const inners = cellFocusables(cell);
  const innerIndex = inners.indexOf(document.activeElement as HTMLElement);

  if (dir === "left" || dir === "right") {
    if (!caretJumpAllowed(target, dir)) return;
    if (inners.length > 1 && innerIndex >= 0) {
      const nextInner = dir === "left" ? innerIndex - 1 : innerIndex + 1;
      if (nextInner >= 0 && nextInner < inners.length) {
        event.preventDefault();
        focusEl(inners[nextInner]);
        return;
      }
    }
  } else if (target instanceof HTMLTextAreaElement && !textareaAtEdge(target, dir)) {
    return;
  }

  const row = Number(cell.dataset.gridRow);
  const col = Number(cell.dataset.gridCol);
  const dest = findNeighbor(root, row, col, dir);
  if (!dest) return;
  event.preventDefault();
  const destInners = cellFocusables(dest.el);
  const pick = dir === "left" || dir === "up" ? destInners[destInners.length - 1] : destInners[0];
  focusEl(pick);
}
