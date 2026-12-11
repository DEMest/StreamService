import type { Metadata } from 'next';
import { BoutFeed } from '@/components/BoutFeed';

export const metadata: Metadata = {
  title: 'Схватки турнира',
};

export default function EventPage({ params, searchParams }: {
  params: { eventId: string };
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const incoming = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams)) {
    if (typeof value === 'string') incoming.set(name, value);
  }
  const query = incoming.toString();
  return <BoutFeed key={`${params.eventId}:${query}`} eventId={params.eventId} incomingQuery={query} />;
}
