import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { foldFeedText } from '../event/feed-search-text';
import { latin, transliteration } from './catalog-text';

export function filterKey(query: object, accountId?: string) {
  const filters = Object.entries(query).filter(([k, v]) => k !== 'cursor' && k !== 'limit' && v !== undefined).sort();
  return createHash('sha256').update(JSON.stringify([filters, accountId])).digest('base64url');
}

export function nameMatchesSql(q: string, lastNameOnly = false) {
  const name = lastNameOnly ? Prisma.sql`a."lastName"` : Prisma.sql`a."lastName" || ' ' || a."firstName"`;
  const chars = [...transliteration].filter(([, latin]) => latin.length === 1);
  let normalized = Prisma.sql`translate(${foldFeedText(name)}, ${chars.map(([c]) => c).join('') + 'ъь'},
    ${chars.map(([, c]) => c).join('')})`;
  for (const [letter, replacement] of transliteration) {
    if (replacement.length > 1) normalized = Prisma.sql`replace(${normalized}, ${letter}, ${replacement})`;
  }
  const tokens = latin(q).split(' ').filter(Boolean);
  return tokens.length ? Prisma.sql`(${Prisma.join(tokens.map(t => Prisma.sql`strpos(${normalized}, ${t}) > 0`), ' AND ')})`
    : Prisma.sql`false`;
}
