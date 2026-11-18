"use client";

export const PAGE_SIZE = 100;

export function pageOf<T>(rows: T[], page: number) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * PAGE_SIZE;
  return { current, pages, slice: rows.slice(start, start + PAGE_SIZE), total: rows.length };
}

export function ListFoot({ total, page, pages, onPage }: { total: number; page: number; pages: number; onPage: (page: number) => void }) {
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
      <span>100条/页</span>
    </div>
  );
}
