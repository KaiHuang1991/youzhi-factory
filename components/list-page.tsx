"use client";

export const PAGE_SIZE = 100;

export function pageOf<T>(rows: T[], page: number, pageSize = PAGE_SIZE) {
  const size = pageSize > 0 ? pageSize : PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * size;
  return { current, pages, slice: rows.slice(start, start + size), total: rows.length };
}

export function ListFoot({ total, page, pages, onPage, pageSize = PAGE_SIZE }: { total: number; page: number; pages: number; onPage: (page: number) => void; pageSize?: number }) {
  return (
    <div className="list-foot">
      <span>共 {total} 条</span>
      <button className="btn btn-sm" type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        上一页
      </button>
      <b>{page}</b>
      <span>/ {pages}</span>
      <button className="btn btn-sm" type="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        下一页
      </button>
      <span>{pageSize}条/页</span>
    </div>
  );
}
