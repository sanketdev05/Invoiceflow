export type PaginationInfo = {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
};

export function PaginationControls({
  pagination,
  label,
  onPageChange
}: {
  pagination: PaginationInfo;
  label: string;
  onPageChange: (page: number) => void;
}) {
  if (pagination.totalPages <= 1) return null;

  return (
    <nav className="row pagination-controls" aria-label={`${label} pagination`}>
      <span className="muted">
        Page {pagination.page} of {pagination.totalPages} · {pagination.totalItems} {label}
      </span>
      <div className="row">
        <button
          type="button"
          className="btn secondary"
          disabled={!pagination.hasPreviousPage}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={!pagination.hasNextPage}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Next
        </button>
      </div>
    </nav>
  );
}
