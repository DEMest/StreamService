import { Art } from '@/components/afisha/Art';
import { Letters } from '@/components/afisha/Letters';
import { colors, discipline, shortHeadline, splitTitle, styleFor } from '@/components/afisha/design';

type ArtworkProps = {
  title: string;
  sport?: string;
  discipline?: string;
  posterUrl?: string | null;
};

export function TournamentArtwork({ title, sport, discipline: kind, posterUrl }: ArtworkProps) {
  const { art, color } = styleFor(discipline([kind, sport, title].join(' ')));
  const [backgroundColor, ink] = colors[color];
  const lines = splitTitle(shortHeadline(title) || 'ЛИГА LIVE');
  return <span aria-hidden className="studio-artwork af">
    <span className="af-event-art" style={{ backgroundColor, color: ink }}>
      <span className="studio-art-title">
        {lines.map((text, i) => <Letters key={i} text={text} />)}
      </span>
      <Art art={art} photo={posterUrl} />
    </span>
  </span>;
}
