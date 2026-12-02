export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= pageSize) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  return (
    <nav className="pager" aria-label="עימוד">
      <button className="btn btn-ghost" type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        הקודם
      </button>
      <span>
        מציג {start}–{end} מתוך {total}
      </span>
      <button className="btn btn-ghost" type="button" disabled={end >= total} onClick={() => onPage(page + 1)}>
        הבא
      </button>
    </nav>
  );
}
