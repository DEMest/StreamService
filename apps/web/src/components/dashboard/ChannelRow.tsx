import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { LockSimple, VideoCamera } from '@phosphor-icons/react';
import { Icon } from '../afisha/Icon';
import { channelName, recordingPaused } from './channel';

interface Channel {
  id: string;
  name: string;
  slug: string;
  isLive: boolean;
  isPublic: boolean;
  recordingEnabled: boolean;
  recordingMode?: string;
  currentBroadcastId?: string | null;
  orgName?: string;
}

export function ChannelRow({ stream, orgSlug, children }: { stream: Channel; orgSlug?: string; children?: ReactNode }) {
  const stateId = useId();
  const name = channelName(stream);
  const title = stream.isLive ? 'В эфире' : 'Нет эфира';
  const paused = recordingPaused(stream);
  const recording = stream.isLive && stream.recordingEnabled;
  const watch = stream.isPublic && stream.isLive && orgSlug
    ? '/watch/' + encodeURIComponent(orgSlug) + (stream.slug ? '/' + encodeURIComponent(stream.slug) : '') : null;

  return <li className="studio-channel" data-live={stream.isLive}>
    <Link prefetch={false} href={'/dashboard/streams/' + encodeURIComponent(stream.id)}
      aria-label={'Открыть · ' + name} aria-describedby={stateId} className="studio-channel-open">
      <span className="studio-channel-icon" aria-hidden><VideoCamera size={24} weight={stream.isLive ? 'fill' : 'regular'} /></span>
      <span className="studio-channel-heading">
        <b data-long={name.length > 24}>{name}</b>
        <small>{[!children && stream.orgName, stream.slug && '/' + stream.slug].filter(Boolean).join(' · ')}</small>
      </span>
      <span id={stateId} className="studio-channel-state">
        <span className="studio-air" data-live={stream.isLive}>{title}</span>
        <span data-recording={recording ? 'active' : paused ? 'paused' : undefined}>
          {recording ? 'Идёт запись' : paused ? 'Запись на паузе' : stream.recordingEnabled ? 'Запись включена' : 'Запись выкл.'}
        </span>
        {!stream.isPublic && <span><LockSimple size={14} weight="bold" aria-hidden />Приватная</span>}
      </span>
      <Icon name="next" size={18} />
    </Link>
    {watch && <Link prefetch={false} href={watch} className="studio-channel-watch" title="Смотреть эфир"
      aria-label={'Смотреть эфир · ' + name}><Icon name="play" size={17} /></Link>}
    {children}
  </li>;
}
