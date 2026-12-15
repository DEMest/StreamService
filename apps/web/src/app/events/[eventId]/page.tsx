import type { Metadata } from 'next';
import { cache } from 'react';
import { BoutFeed } from '@/components/BoutFeed';
import type { ApiSchemas } from '@/lib/api';
import { fetchPublicPageData } from '@/lib/server-api';
import { ogImages } from '@/lib/seo';
import { tournamentDates } from '@/lib/tournament';

// Метаданные и заголовок делят один гостевой ответ в пределах запроса.
// Подписку читает сам клиент, в том числе при возврате после смены аккаунта.
const readEvent = cache(async (id: string) => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return;
  return fetchPublicPageData<ApiSchemas['EventDetailDto']>(`events/${id}`);
});

export async function generateMetadata({ params }: { params: { eventId: string } }): Promise<Metadata> {
  const event = await readEvent(params.eventId);
  if (!event) return { title: 'Схватки турнира', robots: { index: false, follow: true } };

  const url = `/events/${encodeURIComponent(event.id)}`;
  const description = [event.sport, event.city, tournamentDates(event)].filter(Boolean).join(' · ');
  const images = ogImages(event.posterUrl);
  return {
    title: event.title,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'website', title: event.title, description, url, images },
    twitter: { card: 'summary_large_image', title: event.title, description, images },
  };
}

export default async function EventPage({ params, searchParams }: {
  params: { eventId: string };
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const incoming = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams)) {
    if (typeof value === 'string') incoming.set(name, value);
  }
  const query = incoming.toString();
  return <BoutFeed key={`${params.eventId}:${query}`} eventId={params.eventId} incomingQuery={query}
    initialTitle={(await readEvent(params.eventId))?.title} />;
}
