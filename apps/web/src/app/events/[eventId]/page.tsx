import type { Metadata } from 'next';
import { BoutFeed } from '@/components/BoutFeed';

export const metadata: Metadata = {
  title: 'Схватки турнира',
};

export default function EventPage({ params }: { params: { eventId: string } }) {
  return <BoutFeed key={params.eventId} eventId={params.eventId} />;
}
