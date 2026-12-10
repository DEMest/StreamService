import type { Metadata } from 'next';
import { PublicScoreboard } from '@/components/PublicScoreboard';

export const metadata: Metadata = {
  title: 'Табло турнира',
  robots: { index: false, follow: true },
};

export default function ScoreboardPage({ params }: { params: { eventId: string } }) {
  return <PublicScoreboard key={params.eventId} eventId={params.eventId} />;
}
