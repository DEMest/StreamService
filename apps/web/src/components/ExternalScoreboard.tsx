'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { clockText, periodText, STALE_MS, type Timing } from '@/lib/timing';
import styles from './TimingOverlay.module.css';

export const sampleTemplate = '/overlays/score.html';

export function templateAllowed(value: string) {
  if (value === sampleTemplate) return true;
  try {
    const url = new URL(value);
    return value.startsWith('https://') && !url.username && !url.password && !url.port && !url.search && !url.hash &&
      /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(url.hostname) &&
      !/\.(local|internal|localhost|home|lan)$/.test(url.hostname);
  } catch { return false; }
}

// Передаём только публичные данные уже выбранного кадра. Ни адреса потока,
// ни ключи трансляции, ни следующее состояние судейского табло сюда не попадают.
export function templateFrame(point: Timing, time: number, venue: string, caption: string) {
  const corner = (side: 'red' | 'blue') => ({
    name: point[`${side}LastName`], country: point[`${side}Country`], score: point[`${side}Score`],
    warnings: point[`${side}Warnings`], activity: point[`${side}Activity`], injury: point[`${side}Injury`],
    challenge: point[`${side}Challenge`],
  });
  return {
    type: 'liga-live:score', version: 1, venue, caption, number: point.number, discipline: point.discipline,
    weightClass: point.weightClass, stage: point.stage, red: corner('red'), blue: corner('blue'),
    winner: point.winner, victoryMethod: point.victoryMethod, advantage: point.advantage,
    period: periodText(point), clock: clockText(point, time), stopped: !point.clock?.running,
    stale: !point.winner && time - point.at >= STALE_MS,
  };
}

export function ExternalScoreboard({ url, frame, children, onStatus }: {
  url: string; frame: ReturnType<typeof templateFrame>; children: ReactNode;
  onStatus?: (state: 'ready' | 'fallback') => void;
}) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const serial = useRef(0);
  const latest = useRef(frame);
  latest.current = frame;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const fallback = () => { setReady(false); onStatus?.('fallback'); };
    function receive(event: MessageEvent) {
      if (!iframe.current?.contentWindow || event.source !== iframe.current.contentWindow ||
          event.data?.type !== 'liga-live:rendered' || event.data.serial !== serial.current) return;
      clearTimeout(timer);
      setReady(true);
      onStatus?.('ready');
      timer = setTimeout(fallback, 2500);
    }
    timer = setTimeout(fallback, 3000);
    window.addEventListener('message', receive);
    return () => { window.removeEventListener('message', receive); clearTimeout(timer); };
  }, [onStatus]);

  function send() {
    // Документ без allow-same-origin имеет непрозрачный origin. Получатель — только данное окно.
    iframe.current?.contentWindow?.postMessage({ ...latest.current, serial: ++serial.current }, '*');
  }
  useEffect(() => {
    send();
    const timer = setInterval(send, 1000);
    return () => clearInterval(timer);
  }, []);
  const state = JSON.stringify(frame);
  useEffect(() => { send(); }, [state]);

  return <>
    <div style={{ visibility: ready ? 'hidden' : 'visible' }}>{children}</div>
    <iframe ref={iframe} className={styles.external} src={url} title="Оформление табло" tabIndex={-1}
      aria-hidden="true" sandbox="allow-scripts" referrerPolicy="no-referrer"
      allow="autoplay 'none'; camera 'none'; microphone 'none'; geolocation 'none'; fullscreen 'none'"
      style={{ visibility: ready ? 'visible' : 'hidden' }} onLoad={() => { setReady(false); send(); }} />
  </>;
}
