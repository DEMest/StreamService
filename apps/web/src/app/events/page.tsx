import type { Metadata } from 'next';
import { DEFAULT_OG_IMAGE } from '@/lib/seo';

const description = 'Афиши спортивных турниров, текущие схватки и архив турниров.';

export const metadata: Metadata = {
  title: 'Турниры',
  description,
  alternates: { canonical: '/events' },
  openGraph: { type: 'website', title: 'Турниры', description, url: '/events', images: [DEFAULT_OG_IMAGE] },
};

export const dynamic = 'force-dynamic';

export { renderTournamentFeed as default } from './renderTournamentFeed';
