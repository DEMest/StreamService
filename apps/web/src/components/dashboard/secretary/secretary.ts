import type { ApiSchemas } from '@/lib/api';
export { VICTORY_METHOD_LABELS as methods } from '@/lib/scoreboard';

export type Board = ApiSchemas['SecretaryBoardDto'];
export type Venue = Board['venues'][number];
export type Bout = ApiSchemas['SecretaryBoutDto'];
export type Access = ApiSchemas['SecretaryAccessDto'];
export type Action = ApiSchemas['SecretaryActionDto'];
export type Decision = Omit<Action, 'commandId' | 'assignmentVersion' | 'revision'>;
export type Corner = 'red' | 'blue';
export type Method = NonNullable<Action['method']>;
export type Send = (venue: Venue, bout: Bout, decision: Decision) => void;

export const corners: Corner[] = ['red', 'blue'];
export const cornerLabel = { red: 'Красный', blue: 'Синий' };

export const boardUrl = (eventId: string) => `/v1/secretary/events/${encodeURIComponent(eventId)}`;
export const actionsUrl = (eventId: string, venueId: string, boutId: string) =>
  `${boardUrl(eventId)}/venues/${encodeURIComponent(venueId)}/bouts/${encodeURIComponent(boutId)}/actions`;
export const organizerUrl = (eventId: string) => `/dashboard/events/${encodeURIComponent(eventId)}`;
export const basicDeskUrl = (eventId: string) => `/dashboard/scoreboard?eventId=${encodeURIComponent(eventId)}`;
// В админке указывают последний оплаченный день, а API хранит исключающую границу.
export const subscriptionEnd = (value: string) =>
  `${new Date(Date.parse(value) - 1).toLocaleDateString('ru-RU', { timeZone: 'UTC' })} включительно (UTC)`;

export const venueLabel = ({ number, name }: Pick<Venue, 'number' | 'name'>) =>
  `Ковёр № ${number}${name ? ` · ${name}` : ''}`;
export const athlete = (bout: Bout, corner: Corner) => bout[`${corner}LastName`] || cornerLabel[corner];
export const pair = (bout: Bout) => `${athlete(bout, 'red')} — ${athlete(bout, 'blue')}`;
export const score = (bout: Bout) => `${bout.redScore}:${bout.blueScore}`;
export const nextBout = (venue: Venue) => venue.bouts.find(bout => bout.status === 'live')
  ?? venue.bouts.find(bout => bout.status === 'waiting');
export const boutNumber = (venue: Venue, bout: Bout) =>
  `№ ${bout.sequence ?? venue.bouts.findIndex(item => item.id === bout.id) + 1}`;
