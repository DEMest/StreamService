import { Header } from './Header';
import { Footer } from './Footer';
import { StudioConfirmProvider } from './dashboard/StudioConfirm';

export function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="studio-workspace studio-page admin-page">
      <Header />
      <main className="studio-container">
        <StudioConfirmProvider>{children}</StudioConfirmProvider>
      </main>
      <Footer variant="compact" containerClassName="studio-container" />
    </div>
  );
}
