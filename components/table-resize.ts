const MIN_WIDTH = 48;

function headers(table: HTMLTableElement) {
  const row = table.tHead?.rows[0];
  if (!row) return [];
  return [...row.cells];
}

function arm(table: HTMLTableElement) {
  const cells = headers(table);
  if (cells.length === 0) return;
  for (const cell of cells) {
    if (cell.querySelector(":scope > .col-resize")) continue;
    const handle = document.createElement("span");
    handle.className = "col-resize";
    handle.title = "拖动调整列宽";
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "vertical");
    handle.setAttribute("aria-label", `调整第${cells.indexOf(cell) + 1}列宽度`);
    handle.addEventListener("mousedown", (event) => startResize(table, cell, event));
    handle.addEventListener("click", (event) => event.stopPropagation());
    cell.appendChild(handle);
  }
}

function startResize(table: HTMLTableElement, cell: HTMLTableCellElement, event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
  const cells = headers(table);
  if (!table.dataset.sized) {
    for (const item of cells) item.style.width = `${Math.round(item.getBoundingClientRect().width)}px`;
    table.style.tableLayout = "fixed";
    table.style.width = `${Math.round(table.getBoundingClientRect().width)}px`;
    table.dataset.sized = "1";
  }
  const startX = event.clientX;
  const startWidth = cell.getBoundingClientRect().width;
  const startTable = table.getBoundingClientRect().width;
  document.body.classList.add("col-resizing");
  const move = (ev: MouseEvent) => {
    const next = Math.max(MIN_WIDTH, startWidth + ev.clientX - startX);
    cell.style.width = `${Math.round(next)}px`;
    table.style.width = `${Math.round(startTable + next - startWidth)}px`;
  };
  const up = () => {
    document.body.classList.remove("col-resizing");
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

export function watchTableResize(root: ParentNode) {
  const scan = () => {
    root.querySelectorAll("table").forEach((table) => arm(table));
  };
  scan();
  const observer = new MutationObserver(scan);
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
