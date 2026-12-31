import Link from 'next/link';
import type { ApiSchemas } from '@/lib/api';

type Athlete = ApiSchemas['EventAthleteDto'];

export function AthleteAvatar({ athlete, className, showPhoto = true }: {
  athlete: (Pick<Athlete, 'firstName' | 'lastName'> & Partial<Pick<Athlete, 'photoUrl'>>) | null; className: string; showPhoto?: boolean;
}) {
  return (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full font-bold ${className}`}>
      <span aria-hidden>{athlete ? `${athlete.firstName[0] ?? ''}${athlete.lastName[0] ?? ''}`.toUpperCase() : '—'}</span>
      {showPhoto && athlete?.photoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={athlete.photoUrl} alt="" src={athlete.photoUrl} className="absolute inset-0 size-full object-cover"
          onError={event => { event.currentTarget.hidden = true; }} />
      )}
    </span>
  );
}

export function AthleteFace({ eventId, athlete, label, red, showPhoto, fullName }: {
  eventId: string; athlete: Athlete | null; label?: string | null; red?: boolean;
  showPhoto?: boolean; fullName?: boolean;
}) {
  const name = athlete && fullName ? `${athlete.firstName} ${athlete.lastName}`.trim() : athlete?.lastName;
  const face = (
    <>
      <AthleteAvatar athlete={athlete} showPhoto={showPhoto} className={`size-12 border-2 text-sm sm:size-16 landscape:max-lg:size-9 ${red
        ? 'border-rose-400 bg-rose-950 text-rose-100' : 'border-sky-400 bg-sky-950 text-sky-100'}`} />
      <span className="w-full break-words text-center text-sm font-semibold sm:text-base">
        {name || label || (red ? 'Красный' : 'Синий')}
      </span>
    </>
  );
  const layout = 'flex min-w-0 flex-col items-center gap-1';
  return athlete ? (
    <Link href={`/events/${encodeURIComponent(eventId)}/athletes/${encodeURIComponent(athlete.id)}`}
      rel="nofollow" prefetch={false} scroll={false} className={`${layout} rounded-lg hover:bg-white/10`}
      aria-label={`Схватки спортсмена ${athlete.firstName} ${athlete.lastName}`}>
      {face}
    </Link>
  ) : <div className={layout}>{face}</div>;
}
