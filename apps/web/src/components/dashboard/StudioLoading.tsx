export function StudioLoading({ children }: { children: string }) {
  return <div role="status" className="studio-loading">
    <span className="sr-only">{children}</span>
    <div aria-hidden className="catalog-skeleton h-6 w-1/2" />
    <div aria-hidden className="catalog-skeleton h-16" />
    <div aria-hidden className="catalog-skeleton h-16" />
  </div>;
}
