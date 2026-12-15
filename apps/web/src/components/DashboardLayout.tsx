import { Header } from './Header';
import { Footer } from './Footer';

export function DashboardLayout({ children, containerClassName }: {
  children: React.ReactNode;
  containerClassName?: string;
}) {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-surface-primary text-zinc-200">
      <Header />
      <main className={containerClassName ? `mx-auto w-full flex-1 ${containerClassName}` : 'flex-1'}>{children}</main>
      <Footer variant="compact" containerClassName={containerClassName} />
    </div>
  );
}
