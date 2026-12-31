export function FormLoading({ children, rows = 2 }: { children: string; rows?: number }) {
  return <div role="status" className="form-loading grid gap-3">
    <span className="sr-only">{children}</span>
    <div aria-hidden className="catalog-skeleton h-6 w-1/2" />
    {Array.from({ length: rows }, (_, i) => <div key={i} aria-hidden className="catalog-skeleton h-11" />)}
  </div>;
}
