import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useIsFetching, useIsMutating } from '@tanstack/react-query';

export const BrandLogo: React.FC<{ variant?: 'sidebar' | 'login' | 'mark'; className?: string }> = ({
  variant = 'sidebar',
  className = '',
}) => {
  if (variant === 'mark') {
    return <img src="/brand/navionix-mark.png" alt="Navionix" className={className} style={{ width: 32, height: 32, objectFit: 'contain' }} />;
  }
  if (variant === 'login') {
    return <img src="/brand/navionix-logo-light.png" alt="Navionix Technological Solutions" className={className} style={{ maxHeight: 54, width: 'auto', maxWidth: '100%', objectFit: 'contain' }} />;
  }
  return (
    <div className={`bg-white rounded-3 px-2 py-1 d-inline-flex align-items-center shadow-sm ${className}`}>
      <img src="/brand/navionix-logo-light.png" alt="Navionix Technological Solutions" style={{ height: 32, width: 'auto', maxWidth: '100%', objectFit: 'contain' }} />
    </div>
  );
};

export const TopProgressBar: React.FC = () => {
  const fetching = useIsFetching();
  const mutating = useIsMutating();
  const active = fetching > 0 || mutating > 0;
  if (!active) return null;
  return <div className="top-progress-bar" role="progressbar" aria-label="Loading data" />;
};

export const FullScreenLoader: React.FC<{ text?: string }> = ({ text = 'Loading Navionix IoT Manager...' }) => (
  <div className="min-vh-100 d-flex flex-column align-items-center justify-content-center gap-3 p-4" style={{ background: 'var(--iot-bg)' }}>
    <BrandLogo variant="login" />
    <div className="d-flex align-items-center gap-2 text-muted small">
      <div className="spinner-border spinner-border-sm" style={{ color: 'var(--iot-accent)' }} role="status" />
      <span>{text}</span>
    </div>
  </div>
);

export const SkeletonBlock: React.FC<{ width?: string | number; height?: string | number; className?: string; rounded?: boolean }> = ({
  width = '100%',
  height = 14,
  className = '',
  rounded = true,
}) => (
  <span
    className={`skeleton-shimmer d-inline-block ${rounded ? 'rounded-2' : ''} ${className}`}
    style={{ width, height }}
    aria-hidden="true"
  />
);

export const SkeletonKpiRow: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div className="row g-3 mb-3">
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} className="col-6 col-md-4 col-xl-2">
        <div className="kpi-card">
          <SkeletonBlock width="65%" height={10} className="mb-2" />
          <SkeletonBlock width="45%" height={26} className="mb-2" />
          <SkeletonBlock width="55%" height={10} />
        </div>
      </div>
    ))}
  </div>
);

export const SkeletonTable: React.FC<{ rows?: number; cols?: number }> = ({ rows = 6, cols = 5 }) => (
  <div className="table-responsive">
    <table className="table table-iot mb-0">
      <thead>
        <tr>
          {Array.from({ length: cols }).map((_, c) => (
            <th key={c}><SkeletonBlock width="60%" height={10} /></th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: rows }).map((_, r) => (
          <tr key={r}>
            {Array.from({ length: cols }).map((_, c) => (
              <td key={c}><SkeletonBlock width={c === 0 ? '80%' : '55%'} height={14} /></td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const SkeletonForm: React.FC<{ fields?: number }> = ({ fields = 6 }) => (
  <div className="panel">
    <div className="panel-header"><SkeletonBlock width={200} height={16} /></div>
    <div className="panel-body">
      <div className="row g-3">
        {Array.from({ length: fields }).map((_, i) => (
          <div key={i} className="col-md-6">
            <SkeletonBlock width="35%" height={10} className="mb-2" />
            <SkeletonBlock width="100%" height={36} />
          </div>
        ))}
      </div>
    </div>
  </div>
);

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumbs?: { label: string; to?: string }[];
  backTo?: string;
  backLabel?: string;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  breadcrumbs,
  backTo,
  backLabel = 'Back',
  actions,
}) => (
  <div className="page-header mb-3">
    {breadcrumbs && breadcrumbs.length > 0 && (
      <nav aria-label="breadcrumb" className="mb-1">
        <ol className="breadcrumb small mb-0">
          {breadcrumbs.map((b, i) => (
            <li key={`${b.label}-${i}`} className={`breadcrumb-item ${i === breadcrumbs.length - 1 ? 'active' : ''}`}>
              {b.to && i < breadcrumbs.length - 1 ? (
                <Link to={b.to} className="text-decoration-none">{b.label}</Link>
              ) : b.label}
            </li>
          ))}
        </ol>
      </nav>
    )}
    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
      <div className="d-flex align-items-start gap-3 flex-wrap">
        {backTo && (
          <Link to={backTo} className="btn btn-sm btn-outline-secondary mt-1" aria-label={backLabel}>
            <i className="bi bi-arrow-left me-1" />{backLabel}
          </Link>
        )}
        <div>
          <h1 className="h4 fw-bold mb-0 page-title">{title}</h1>
          {subtitle && <div className="small text-muted mt-1">{subtitle}</div>}
        </div>
      </div>
      {actions && <div className="d-flex align-items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  </div>
);

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  pageSizeOptions?: number[];
}

export const Pagination: React.FC<PaginationProps> = ({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
}) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);

  const pageNumbers = useMemo(() => {
    const nums: number[] = [];
    const from = Math.max(1, safePage - 2);
    const to = Math.min(totalPages, safePage + 2);
    for (let i = from; i <= to; i++) nums.push(i);
    return nums;
  }, [safePage, totalPages]);

  return (
    <div className="pagination-bar d-flex justify-content-between align-items-center flex-wrap gap-2 px-3 py-2 border-top">
      <div className="d-flex align-items-center gap-2 small text-muted">
        <span>
          Showing <strong>{start}–{end}</strong> of <strong>{total}</strong>
        </span>
        {onPageSizeChange && (
          <select
            className="form-select form-select-sm"
            style={{ width: 'auto' }}
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
          >
            {pageSizeOptions.map((n) => (
              <option key={n} value={n}>{n} / page</option>
            ))}
          </select>
        )}
      </div>
      <nav aria-label="Pagination">
        <ul className="pagination pagination-sm mb-0">
          <li className={`page-item ${safePage <= 1 ? 'disabled' : ''}`}>
            <button type="button" className="page-link" onClick={() => onPageChange(1)} aria-label="First page">&laquo;</button>
          </li>
          <li className={`page-item ${safePage <= 1 ? 'disabled' : ''}`}>
            <button type="button" className="page-link" onClick={() => onPageChange(safePage - 1)} aria-label="Previous page">&lsaquo;</button>
          </li>
          {pageNumbers.map((n) => (
            <li key={n} className={`page-item ${n === safePage ? 'active' : ''}`}>
              <button type="button" className="page-link" onClick={() => onPageChange(n)}>{n}</button>
            </li>
          ))}
          <li className={`page-item ${safePage >= totalPages ? 'disabled' : ''}`}>
            <button type="button" className="page-link" onClick={() => onPageChange(safePage + 1)} aria-label="Next page">&rsaquo;</button>
          </li>
          <li className={`page-item ${safePage >= totalPages ? 'disabled' : ''}`}>
            <button type="button" className="page-link" onClick={() => onPageChange(totalPages)} aria-label="Last page">&raquo;</button>
          </li>
        </ul>
      </nav>
    </div>
  );
};

export function useClientPagination<T>(items: T[], initialPageSize = 10) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const pageItems = useMemo(
    () => items.slice((safePage - 1) * pageSize, safePage * pageSize),
    [items, safePage, pageSize],
  );

  const handlePageSizeChange = (size: number) => {
    setPageSize(size);
    setPage(1);
  };

  return {
    page: safePage,
    pageSize,
    total: items.length,
    pageItems,
    setPage,
    setPageSize: handlePageSizeChange,
  };
}
