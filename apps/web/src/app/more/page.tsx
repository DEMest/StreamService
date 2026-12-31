import type { Metadata } from 'next';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { More } from './More';

export const metadata: Metadata = { title: 'Ещё', robots: { index: false, follow: true } };

export default function MorePage({ searchParams }: { searchParams: { tab?: string } }) {
  const tab = searchParams.tab === 'saved' || searchParams.tab === 'covers' ? searchParams.tab : 'menu';
  return (
    <div className="viewer-page min-h-dvh flex flex-col">
      <Header />
      <main className="af af-page flex-1">
        <More key={tab} tab={tab} />
      </main>
      <Footer />
    </div>
  );
}
