import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Registry } from 'prom-client';

/** Имена рядов. Help рядом, чтобы модуль не регистрировал каждый метрикой отдельно. */
export const metricName = {
  speed: 'stream_transcode_speed',
  dropped: 'stream_transcode_dropped_frames_total',
  bytes: 'stream_ingest_bytes_total',
  errors: 'stream_ingest_frames_in_error_total',
  srtRx: 'stream_srt_packets_received_total',
  srtLost: 'stream_srt_packets_lost_total',
  srtDrop: 'stream_srt_packets_dropped_total',
  rtt: 'stream_srt_rtt_milliseconds',
  worst: 'stream_transcode_speed_worst',
} as const;

const help: Record<keyof typeof metricName, string> = {
  speed: 'Скорость кодирования, 1 — реальное время.',
  dropped: 'Кадры, выброшенные энкодером.',
  bytes: 'Байты, принятые от пушера.',
  errors: 'Битые кадры на входе.',
  srtRx: 'Принятые пакеты SRT.',
  srtLost: 'Потерянные пакеты SRT.',
  srtDrop: 'Отброшенные пакеты SRT.',
  rtt: 'RTT публикации SRT, мс.',
  worst: 'Худшая скорость кодирования среди эфиров.',
};

export interface SrtObservation {
  packetsReceived: number;
  packetsLost: number;
  packetsDropped: number;
  rttMs: number | null;
}

export interface StreamObservation {
  path: string;
  bytesReceived: number;
  framesInError: number;
  speed: number | null;
  /** Накопительно, как пишет FFmpeg. null — progress ещё нет. */
  dropFrames: number | null;
  /** `keep` — коннект не пришёл. `none` — это не SRT, серии и базу снимаем. */
  srt: SrtObservation | 'keep' | 'none';
}

interface Baseline {
  bytes: number | null;
  errors: number | null;
  dropped: number | null;
  srtRx: number | null;
  srtLost: number | null;
  srtDrop: number | null;
}

function empty(): Baseline {
  return { bytes: null, errors: null, dropped: null, srtRx: null, srtLost: null, srtDrop: null };
}

function series(registry: Registry, name: string, text: string, kind: 'gauge' | 'counter', pathLabel: boolean) {
  const found = registry.getSingleMetric(name);
  if (found) return found;
  const options = {
    name,
    help: text,
    registers: [registry],
    ...(pathLabel ? { labelNames: ['path'] } : {}),
  };
  return kind === 'gauge' ? new Gauge(options) : new Counter(options);
}

@Injectable()
export class StatsMetrics {
  private readonly baselines = new Map<string, Baseline>();
  private readonly speed: Gauge<string>;
  private readonly dropped: Counter<string>;
  private readonly bytes: Counter<string>;
  private readonly errors: Counter<string>;
  private readonly srtRx: Counter<string>;
  private readonly srtLost: Counter<string>;
  private readonly srtDrop: Counter<string>;
  private readonly rtt: Gauge<string>;
  private readonly worst: Gauge<string>;

  constructor(registry: Registry) {
    const gauge = (key: keyof typeof metricName, pathLabel = true) =>
      series(registry, metricName[key], help[key], 'gauge', pathLabel) as Gauge<string>;
    const counter = (key: keyof typeof metricName) =>
      series(registry, metricName[key], help[key], 'counter', true) as Counter<string>;
    this.speed = gauge('speed');
    this.dropped = counter('dropped');
    this.bytes = counter('bytes');
    this.errors = counter('errors');
    this.srtRx = counter('srtRx');
    this.srtLost = counter('srtLost');
    this.srtDrop = counter('srtDrop');
    this.rtt = gauge('rtt');
    this.worst = gauge('worst', false);
  }

  observe(sample: StreamObservation): void {
    const base = this.baselines.get(sample.path) ?? empty();
    const path = sample.path;
    if (sample.speed === null) this.speed.remove({ path });
    else this.speed.set({ path }, sample.speed);
    base.bytes = bump(this.bytes, path, base.bytes, sample.bytesReceived);
    base.errors = bump(this.errors, path, base.errors, sample.framesInError);
    if (sample.dropFrames !== null) base.dropped = bump(this.dropped, path, base.dropped, sample.dropFrames);
    if (sample.srt === 'none') {
      this.clearSrt(path);
      base.srtRx = base.srtLost = base.srtDrop = null;
    } else if (sample.srt !== 'keep') {
      base.srtRx = bump(this.srtRx, path, base.srtRx, sample.srt.packetsReceived);
      base.srtLost = bump(this.srtLost, path, base.srtLost, sample.srt.packetsLost);
      base.srtDrop = bump(this.srtDrop, path, base.srtDrop, sample.srt.packetsDropped);
      if (sample.srt.rttMs === null) this.rtt.remove({ path });
      else this.rtt.set({ path }, sample.srt.rttMs);
    }
    this.baselines.set(path, base);
  }

  /** Путь ушёл из списка MediaMTX — ряд с его лейблом не должен остаться. */
  forget(path: string): void {
    this.speed.remove({ path });
    this.dropped.remove({ path });
    this.bytes.remove({ path });
    this.errors.remove({ path });
    this.clearSrt(path);
    this.baselines.delete(path);
  }

  forgetAbsent(livePaths: Iterable<string>): void {
    const live = new Set(livePaths);
    for (const path of [...this.baselines.keys()]) {
      if (!live.has(path)) this.forget(path);
    }
  }

  setWorstEncodeSpeed(speed: number | null): void {
    if (speed === null) this.worst.remove();
    else this.worst.set(speed);
  }

  private clearSrt(path: string): void {
    this.srtRx.remove({ path });
    this.srtLost.remove({ path });
    this.srtDrop.remove({ path });
    this.rtt.remove({ path });
  }
}

/** Первая точка — база. Отрицательная дельта значит, что MediaMTX обнулил счётчик. */
function bump(counter: Counter<string>, path: string, previous: number | null, current: number): number {
  if (previous !== null && current > previous) counter.inc({ path }, current - previous);
  return current;
}
