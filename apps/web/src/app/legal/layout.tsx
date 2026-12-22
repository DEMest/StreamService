import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="viewer-page min-h-dvh flex flex-col">
      <Header />
      <main className="viewer-document flex-1">{children}</main>
      <Footer />
    </div>
  );
}
