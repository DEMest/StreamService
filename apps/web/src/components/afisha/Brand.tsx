'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { Letters } from './Letters';

export function Brand() {
  return (
    <span className="identity" aria-hidden>
      <span className="logo-mark">
        <img src="/icon-192.png" width={192} height={192} alt="" draggable={false} />
      </span>
      <span className="logo-name">
        <Letters text="ЛИГА LIVE" />
      </span>
    </span>
  );
}

const seen = 'liga-afisha-intro';
export function repeatIntro() {
  try {
    sessionStorage.removeItem(seen);
  } catch {}
  window.dispatchEvent(new Event('afisha-intro'));
}

export function Intro() {
  const [run, setRun] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    function play() {
      if (reduce.matches) return;
      setRun(true);
      try {
        sessionStorage.setItem(seen, '1');
      } catch {}
    }
    try {
      if (!sessionStorage.getItem(seen) && !location.hash && window.scrollY === 0) play();
    } catch {}
    window.addEventListener('afisha-intro', play);
    return () => window.removeEventListener('afisha-intro', play);
  }, []);
  useEffect(() => {
    if (!run) return;
    const timer = window.setTimeout(() => setRun(false), 1500);
    return () => window.clearTimeout(timer);
  }, [run]);
  return run ? (
    <div className="af af-intro run" aria-hidden>
      {Array.from({ length: 7 }, (_, i) => (
        <i key={i} className="band" style={{ '--i': i } as CSSProperties} />
      ))}
      <Brand />
    </div>
  ) : null;
}
