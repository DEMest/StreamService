import { Injectable } from '@nestjs/common';
import { Gauge, Registry } from 'prom-client';
import { LADDER } from './ladder';
import type { QoeSnapshot } from './qoe.service';

export const qoeMetricName = {
  players: 'stream_qoe_players',
  online: 'stream_qoe_players_online',
  rendition: 'stream_qoe_players_by_rendition',
  stallingShare: 'stream_qoe_stalling_share',
  fragLoadP95: 'stream_qoe_frag_load_p95_milliseconds',
} as const;

const help: Record<keyof typeof qoeMetricName, string> = {
  players: 'Зрители, которые прямо сейчас тянут сегменты этого стрима.',
  online: 'Зрители на всех стримах сразу. Ноль остаётся в ряду, когда зрителей нет.',
  rendition: 'Зрители на ступени лесенки.',
  stallingShare: 'Доля зрителей с подвисанием в последнем отчёте, от 0 до 1.',
  fragLoadP95: '95-й перцентиль загрузки фрагмента, мс.',
};

const ladderKeys = new Set(LADDER.map((step) => step.key));

function gauge(registry: Registry, name: string, text: string, labelNames: string[]): Gauge<string> {
  const found = registry.getSingleMetric(name);
  if (found) return found as Gauge<string>;
  return new Gauge({
    name,
    help: text,
    registers: [registry],
    ...(labelNames.length > 0 ? { labelNames } : {}),
  });
}

/**
 * Снимок QoE в реестре Prometheus.
 *
 * Идентификатор вкладки сюда не попадает: он живёт только в памяти сервиса,
 * а лейбл с ним заводил бы ряд на каждого зрителя. Ряд стрима снимается,
 * когда зрителей на нём не осталось — закончившийся эфир не копится в реестре.
 * Пик онлайна считается в Prometheus по `stream_qoe_players_online`, а не
 * вторым счётчиком в процессе: процесс обнуляется на каждой выкатке.
 */
@Injectable()
export class QoeMetrics {
  private readonly players: Gauge<string>;
  private readonly online: Gauge<string>;
  private readonly rendition: Gauge<string>;
  private readonly stallingShare: Gauge<string>;
  private readonly fragLoadP95: Gauge<string>;
  private readonly seenStreams = new Set<string>();
  private readonly seenRenditions = new Set<string>();

  constructor(registry: Registry) {
    this.players = gauge(registry, qoeMetricName.players, help.players, ['stream']);
    this.online = gauge(registry, qoeMetricName.online, help.online, []);
    this.rendition = gauge(registry, qoeMetricName.rendition, help.rendition, ['rendition']);
    this.stallingShare = gauge(registry, qoeMetricName.stallingShare, help.stallingShare, []);
    this.fragLoadP95 = gauge(registry, qoeMetricName.fragLoadP95, help.fragLoadP95, []);
    this.fragLoadP95.remove();
  }

  publish(snapshot: QoeSnapshot): void {
    this.publishLabeled(this.players, 'stream', this.seenStreams, snapshot.byStream);
    this.online.set(snapshot.players);

    const byLadder = new Map<string, number>();
    for (const [rendition, count] of snapshot.byRendition) {
      if (ladderKeys.has(rendition)) byLadder.set(rendition, count);
    }
    this.publishLabeled(this.rendition, 'rendition', this.seenRenditions, byLadder);

    this.stallingShare.set(snapshot.stallingShare);
    if (snapshot.fragLoadP95 === null) this.fragLoadP95.remove();
    else this.fragLoadP95.set(snapshot.fragLoadP95);
  }

  /** Ноль не оставляем рядом: отсутствие ряда и значит, что зрителей на этом стриме нет. */
  private publishLabeled(
    metric: Gauge<string>,
    label: string,
    seen: Set<string>,
    next: ReadonlyMap<string, number>,
  ): void {
    const live = new Set<string>();
    for (const [value, count] of next) {
      if (count <= 0) continue;
      metric.set({ [label]: value }, count);
      live.add(value);
    }
    for (const value of seen) {
      if (!live.has(value)) metric.remove({ [label]: value });
    }
    seen.clear();
    for (const value of live) seen.add(value);
  }
}
