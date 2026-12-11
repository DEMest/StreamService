import type { Metadata } from 'next';
import { TournamentMultiview } from '@/components/TournamentMultiview';

export const metadata: Metadata = { title: 'Мультивью турнира' };

export default function MultiviewPage({ params }: { params: { eventId: string } }) {
  return <TournamentMultiview key={params.eventId} eventId={params.eventId} />;
}
