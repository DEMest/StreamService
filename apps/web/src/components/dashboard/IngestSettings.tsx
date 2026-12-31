'use client';

import { useEffect, useState } from 'react';
import { ArrowsClockwise, Eye, EyeSlash } from '@phosphor-icons/react';
import { CopyButton } from './CopyButton';
import { useStudioConfirm } from './StudioConfirm';

export interface IngestConfig {
  host: string | null;
  srtPort: number;
  rtmpPort: number;
}

interface Props {
  config?: IngestConfig;
  path: string;
  secret?: string;
  visible: boolean;
  onReveal: (show: boolean) => void;
  onRotate: () => void;
  rotating: boolean;
  failed: boolean;
}

function Parameter({ label, value, masked }: { label: string; value?: string; masked?: string }) {
  return <div className="studio-parameter">
    <dt>{label}</dt>
    <dd>{value || masked || 'Загрузка…'}</dd>
    {value && <CopyButton compact label={'Копировать · ' + label} value={value} />}
  </div>;
}

export function IngestSettings({ config, path, secret, visible, onReveal, onRotate, rotating, failed }: Props) {
  const [protocol, setProtocol] = useState<'srt' | 'rtmp'>('srt');
  const confirm = useStudioConfirm(rotating ? 'blocked' : 'ready');
  // При размещении энкодера и сайта на одном хосте API возвращает host: null.
  const [browserHost, setBrowserHost] = useState('');
  useEffect(() => setBrowserHost(window.location.hostname), []);
  const srt = protocol === 'srt';
  const host = config?.host ?? browserHost;
  const port = srt ? config?.srtPort : config?.rtmpPort;
  const ready = !!host && !!port;
  const server = srt ? host : `rtmp://${host}:${port}/live`;
  const streamId = 'publish:live/' + path;
  const streamKey = path + '?key=';
  const prefix = srt
    ? `srt://${host || 'сервер'}:${port || 'порт'}?streamid=${streamId}&passphrase=`
    : `${server}/${streamKey}`;
  const key = visible && !rotating ? secret : undefined;

  return <section className="studio-connection" id="connection">
    <header>
      <h2>Подключение</h2>
      <div role="group" aria-label="Протокол трансляции" className="studio-segment">
        {(['srt', 'rtmp'] as const).map(value => <button type="button" key={value}
          aria-pressed={protocol === value} onClick={() => setProtocol(value)}>{value.toUpperCase()}</button>)}
      </div>
    </header>
    <dl key={protocol} className="studio-ingest">
      <Parameter label="Сервер" value={ready ? server : undefined} />
      <Parameter label="Порт" value={port ? String(port) : undefined} />
      {srt ? <Parameter label="Stream ID" value={streamId} />
        : <Parameter label="Ключ потока" value={key && streamKey + key} masked={streamKey + '••••••••'} />}
      <Parameter label={srt ? 'Passphrase' : 'Пароль'} value={key} masked="••••••••••••••••" />
    </dl>
    <div className="studio-key-actions">
      <button type="button" aria-pressed={visible} disabled={rotating} onClick={() => onReveal(!visible)}>
        {visible ? <><EyeSlash size={18} /> Скрыть</> : <><Eye size={18} /> Показать</>}
      </button>
      <button type="button" disabled={rotating} onClick={async () => {
        if (await confirm('Сгенерировать новый ключ? Текущий эфир прервётся.', 'Сменить ключ')) onRotate();
      }}>
        <ArrowsClockwise size={18} /> Сменить ключ
      </button>
    </div>
    {failed && <p role="alert">Не удалось сменить ключ. Проверьте подключение и повторите.</p>}
    <div className="studio-full-url">
      <span className="studio-meta">Полная ссылка</span>
      <div>
        <code>{ready ? prefix + (key || '•••••••') : 'Загрузка…'}</code>
        {ready && key && <CopyButton compact label="Копировать полную ссылку" value={prefix + key} />}
      </div>
    </div>
    <p>{srt ? 'В OBS вставьте полную ссылку в поле «Сервер».' :
      'В vMix и OBS укажите сервер и ключ потока отдельно. Полная ссылка подходит для программ с одним полем адреса, например FFmpeg.'}
      {!key && ' Чтобы скопировать ссылку, покажите ключ.'}</p>
  </section>;
}
