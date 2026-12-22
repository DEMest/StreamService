'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, Users, Gauge, WarningCircle, CheckCircle, Lightning, Flask, Clock,
  Cpu, Memory, HardDrives, ArrowsDownUp,
} from '@phosphor-icons/react';
import { api } from '@/lib/api';
import { PublicLayout } from '@/components/PublicLayout';
import { AdminStatus } from '../AdminStatus';
import { CapacityChart } from './CapacityChart';

interface RenditionShare {
  key: string;
  label: string;
  bitrateMbps: number;
  viewers: number;
  share: number;
}

interface Incident {
  id: string;
  kind: 'uplink' | 'encode' | 'errors' | 'stalls' | 'offline' | 'disk';
  severity: 'warn' | 'crit';
  title: string;
  startedAt: number;
  endedAt: number | null;
  peak: string;
}

interface HostDisk {
  path: string;
  label: string;
  totalBytes: number;
  freeBytes: number;
  usage: number;
}

interface HostMetrics {
  cpu: { cores: number; usage: number | null; loadAvg1: number | null };
  memory: { totalBytes: number; usedBytes: number; usage: number };
  disks: HostDisk[];
  net: { rxMbps: number; txMbps: number; errors: number; dropped: number } | null;
  uptimeSeconds: number;
}

type Period = 'hour' | 'day' | 'week';

interface StreamLoadRow {
  streamKey: string;
  viewers: number;
  egressMbps: number;
}

interface Snapshot {
  period: Period;
  streamKey: string | null;
  streams: StreamLoadRow[];
  uplinkMbps: number;
  headroomRatio: number;
  viewers: number;
  egressMbps: number;
  utilization: number;
  avgPerViewerMbps: number | null;
  ceilingViewers: number | null;
  ceilingBasis: 'measured' | 'assumed';
  renditions: RenditionShare[];
  health: {
    cacheHitRatio: number;
    errorRate: number;
    encodeSpeed: number | null;
    stallRatio: number;
  };
  host: HostMetrics;
  history: Array<{ t: number; viewers: number; egressMbps: number }>;
  incidents: Incident[];
  demo: boolean;
}

const nf = new Intl.NumberFormat('ru-RU');
const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;

/** Цвет заполнения канала. Порог тревоги совпадает с границей резерва. */
function loadTone(utilization: number, headroom: number) {
  if (utilization >= 1 - headroom) return { bar: 'bg-studio-danger', text: 'text-studio-danger' };
  if (utilization >= (1 - headroom) * 0.75) return { bar: 'bg-amber-600', text: 'text-studio-warning' };
  return { bar: 'bg-studio-success', text: 'text-studio-success' };
}

function since(ts: number) {
  const min = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  return min < 60 ? `${min} мин назад` : `${Math.round(min / 60)} ч назад`;
}

const PERIODS: Array<{ key: Period; label: string }> = [
  { key: 'hour', label: 'Час' },
  { key: 'day', label: 'Сутки' },
  { key: 'week', label: 'Неделя' },
];

export default function CapacityPage() {
  const [period, setPeriod] = useState<Period>('hour');
  const [streamKey, setStreamKey] = useState<string | null>(null);

  const { data, isPending, error, refetch } = useQuery({
    // Период и стрим — часть ключа: иначе React Query отдал бы данные
    // предыдущего среза и график молча соврал бы про выбранный.
    queryKey: ['admin-capacity', period, streamKey],
    queryFn: () =>
      api.get<Snapshot>(
        `/v1/admin/capacity?period=${period}` + (streamKey ? `&streamKey=${encodeURIComponent(streamKey)}` : ''),
      ),
    // Долгие срезы обновлять каждые 10 секунд незачем — они меняются раз в минуту.
    refetchInterval: period === 'hour' ? 10_000 : 60_000,
  });

  return (
    <PublicLayout>
      <div>
        <Link prefetch={false} href="/admin" className="studio-back" aria-label="Назад в админку">
          <ArrowLeft size={17} /> К организациям
        </Link>
        <div className="studio-heading">
          <div>
            <h1>Ёмкость сервера</h1>
            <p className="admin-info mt-2">
              Сколько зрителей выдержит канал при том качестве, которое они выбирают сами
            </p>
          </div>
          {data?.demo && (
            <span className="admin-tag warning">
              <Flask size={17} /> Данные стенда, не реальные
            </span>
          )}
        </div>

        <AdminStatus pending={isPending} error={error} retry={refetch} />
        {data && (
          <div className="admin-list">
            <HeadlineCard data={data} />

            <section className="studio-panel">
              <div className="admin-row mb-5">
                <h2>
                  {PERIODS.find(p => p.key === period)!.label}
                  {streamKey !== null && (
                    <span className="text-studio-muted font-normal"> · {streamLabel(streamKey)}</span>
                  )}
                </h2>
                <div className="studio-segment admin-period">
                  {PERIODS.map(p => (
                    <button key={p.key} onClick={() => setPeriod(p.key)} aria-pressed={period === p.key}>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <CapacityChart
                period={period}
                points={data.history}
                uplinkMbps={data.uplinkMbps}
                headroomRatio={data.headroomRatio}
              />
            </section>

            <div className="grid lg:grid-cols-2 gap-4">
              <RenditionCard renditions={data.renditions} total={data.viewers} />
              <HealthCard health={data.health} />
            </div>

            <StreamsCard
              streams={data.streams}
              selected={streamKey}
              onSelect={(key) => setStreamKey((prev) => (prev === key ? null : key))}
            />

            <HostCard host={data.host} demo={data.demo} />

            <IncidentsCard incidents={data.incidents} />
          </div>
        )}
      </div>
    </PublicLayout>
  );
}

/**
 * Главный блок. Ради этой цифры всё и делалось, поэтому она набрана крупнее
 * всего остального, а рядом сразу стоит оговорка, из чего она получена —
 * потолок, снятый с трёх зрителей, и потолок, снятый с трёхсот, стоят разного.
 */
function HeadlineCard({ data }: { data: Snapshot }) {
  const tone = loadTone(data.utilization, data.headroomRatio);
  const reserveAt = 1 - data.headroomRatio;

  return (
    <section className="studio-panel bg-studio-inset">
      <div className="grid md:grid-cols-2 gap-6 md:gap-12 items-center">
        <div>
          <div className="text-xs text-studio-muted mb-1.5">Потолок при текущем миксе качеств</div>
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span className="admin-ceiling">
              {data.ceilingViewers != null ? nf.format(data.ceilingViewers) : '—'}
            </span>
            <span className="text-lg text-studio-muted">зрителей</span>
          </div>
          <p className="text-xs text-studio-muted mt-2 leading-relaxed">
            {data.avgPerViewerMbps != null ? (
              <>
                Средний зритель весит{' '}
                <span className="text-studio-body tabular-nums">{data.avgPerViewerMbps} Мбит/с</span>
                {data.ceilingBasis === 'measured'
                  ? ' — посчитано по фактической отдаче.'
                  : ' — оценка по лесенке качеств: зрителей пока мало для замера.'}
              </>
            ) : (
              'Зрителей нет — считать вес зрителя не из чего.'
            )}
          </p>
        </div>

        <div>
          <div className="flex items-baseline justify-between mb-2">
            <span className="text-xs text-studio-muted">Занято канала</span>
            <span className={`text-2xl font-semibold tabular-nums ${tone.text}`}>
              {pct(data.utilization)}
            </span>
          </div>

          <div className="relative h-3 bg-studio-line rounded-full overflow-hidden">
            <div
              className={`absolute inset-y-0 left-0 ${tone.bar} rounded-full transition-[width] duration-500`}
              style={{ width: `${Math.min(100, data.utilization * 100)}%` }}
            />
            {/* Отметка резерва: за ней канал ещё есть, но запаса на всплеск уже нет. */}
            <div
              className="absolute -inset-y-1 w-0.5 bg-studio-primary rounded-full"
              style={{ left: `${reserveAt * 100}%` }}
            />
          </div>

          <div className="flex justify-between text-xs text-studio-muted mt-1.5 tabular-nums">
            <span>0</span>
            <span>резерв с {pct(reserveAt)}</span>
            <span>{data.uplinkMbps} Мбит/с</span>
          </div>

          <div className="flex flex-wrap gap-6 mt-5">
            <Metric icon={<Users size={14} weight="bold" />} label="Зрителей сейчас" value={nf.format(data.viewers)} />
            <Metric icon={<Gauge size={14} weight="bold" />} label="Отдача" value={`${nf.format(data.egressMbps)} Мбит/с`} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-studio-muted text-xs mb-1">
        {icon}
        {label}
      </div>
      <div className="admin-metric">{value}</div>
    </div>
  );
}

/**
 * Микс качеств. Это не справка, а множитель в формуле потолка: сдвиг зрителей
 * на ступень вниз меняет вместимость сервера в разы.
 */
function RenditionCard({ renditions, total }: { renditions: RenditionShare[]; total: number }) {
  return (
    <section className="studio-panel">
      <h2>Кто на каком качестве</h2>
      <p className="text-xs text-studio-muted mt-1 mb-4">Определяет потолок сильнее, чем что-либо ещё</p>

      <div className="flex flex-col gap-3">
        {renditions.map((r, i) => (
          <div key={r.key}>
            <div className="flex items-baseline justify-between text-xs mb-1.5">
              <span className="text-studio-body">
                {r.label}
                <span className="text-studio-muted ml-2 tabular-nums">{r.bitrateMbps} Мбит/с</span>
              </span>
              <span className="text-studio-muted tabular-nums">
                {nf.format(r.viewers)}
                <span className="text-studio-muted ml-2">{pct(r.share)}</span>
              </span>
            </div>
            <div className="h-1.5 bg-studio-line rounded-full overflow-hidden">
              {/*
                Яркость полосы падает вместе с весом ступени: тяжёлые качества
                должны бросаться в глаза, потому что именно они съедают канал.
              */}
              <div
                className={`h-full rounded-full transition-[width] duration-500 ${
                  ['bg-studio-primary', 'bg-slate-600', 'bg-slate-500', 'bg-slate-400'][i] ?? 'bg-slate-400'
                }`}
                style={{ width: `${r.share * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {total > 0 && (
        <p className="text-xs text-studio-muted mt-4 leading-relaxed">
          Если сдвинуть всех на 480p, тот же канал вместит примерно в{' '}
          {(renditions.reduce((a, r) => a + r.bitrateMbps * r.share, 0) / 1.4).toFixed(1)} раза больше зрителей.
        </p>
      )}
    </section>
  );
}

function HealthCard({ health }: { health: Snapshot['health'] }) {
  const items = [
    {
      label: 'Попадания в кэш',
      value: pct(health.cacheHitRatio),
      ok: health.cacheHitRatio >= 0.85,
      hint: 'Промахи бьют по API напрямую',
    },
    {
      label: 'Ошибки ответов',
      value: pct(health.errorRate, 1),
      ok: health.errorRate < 0.01,
      hint: '429 и 5xx — отказы зрителям',
    },
    {
      label: 'Скорость кодирования',
      value: health.encodeSpeed != null ? health.encodeSpeed.toFixed(2) : '—',
      ok: health.encodeSpeed == null || health.encodeSpeed >= 0.95,
      hint: 'Ниже 1.0 — процессор не успевает',
    },
    {
      label: 'Зрители с подвисаниями',
      value: pct(health.stallRatio),
      ok: health.stallRatio < 0.05,
      hint: 'Единственный честный признак «плохо»',
    },
  ];

  return (
    <section className="studio-panel">
      <h2>Самочувствие</h2>
      <p className="text-xs text-studio-muted mt-1 mb-4">Что упрётся первым, если давить дальше</p>

      <div className="grid sm:grid-cols-2 gap-3">
        {items.map((it) => (
          <div key={it.label} className="bg-studio-inset rounded-2xl p-4">
            <div className="flex items-center gap-1.5 mb-1">
              {it.ok ? (
                <CheckCircle size={13} weight="fill" className="text-studio-success shrink-0" />
              ) : (
                <WarningCircle size={13} weight="fill" className="text-studio-warning shrink-0" />
              )}
              <span className="text-xs text-studio-muted leading-tight">{it.label}</span>
            </div>
            <div className="admin-metric">{it.value}</div>
            <div className="text-xs text-studio-muted mt-0.5 leading-tight">{it.hint}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes > 100 * 1024 ** 3 ? 0 : 1)} ГБ`;

/** Тон полосы заполнения: одинаковые пороги для процессора, памяти и диска. */
function useTone(usage: number) {
  if (usage >= 0.9) return 'bg-studio-danger';
  if (usage >= 0.75) return 'bg-amber-600';
  return 'bg-studio-success';
}

function Bar({ usage }: { usage: number }) {
  return (
    <div className="h-1.5 bg-studio-line rounded-full overflow-hidden mt-2">
      <div
        className={`h-full rounded-full transition-[width] duration-500 ${useTone(usage)}`}
        style={{ width: `${Math.min(100, usage * 100)}%` }}
      />
    </div>
  );
}

/**
 * Железо сервера.
 *
 * Эти цифры настоящие всегда — их отдаёт сама машина, а не источник трафика.
 * Поэтому на стенде блок специально не помечен как выдуманный: рядом с
 * синтетической нагрузкой это единственное, чему можно верить.
 */
function HostCard({ host, demo }: { host: HostMetrics; demo: boolean }) {
  const days = Math.floor(host.uptimeSeconds / 86_400);
  const hours = Math.floor((host.uptimeSeconds % 86_400) / 3600);

  return (
    <section className="studio-panel">
      <div className="flex items-baseline justify-between flex-wrap gap-2 mb-1">
        <h2>Железо сервера</h2>
        <span className="text-xs text-studio-muted tabular-nums">
          без перезагрузки {days > 0 ? `${days} д ` : ''}
          {hours} ч
        </span>
      </div>
      <p className="text-xs text-studio-muted mb-4">
        {demo ? 'Единственные настоящие цифры на этом экране — их отдаёт сама машина' : 'Счётчики хоста, снятые напрямую'}
      </p>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-studio-inset rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-xs text-studio-muted mb-1">
            <Cpu size={13} weight="bold" />
            Процессор
          </div>
          <div className="admin-metric">
            {host.cpu.usage != null ? pct(host.cpu.usage) : '—'}
          </div>
          <div className="text-xs text-studio-muted mt-0.5">
            {host.cpu.cores} ядер
            {host.cpu.loadAvg1 != null && ` · нагрузка ${host.cpu.loadAvg1}`}
          </div>
          <Bar usage={host.cpu.usage ?? 0} />
        </div>

        <div className="bg-studio-inset rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-xs text-studio-muted mb-1">
            <Memory size={13} weight="bold" />
            Память
          </div>
          <div className="admin-metric">{pct(host.memory.usage)}</div>
          <div className="text-xs text-studio-muted mt-0.5 tabular-nums">
            {gb(host.memory.usedBytes)} из {gb(host.memory.totalBytes)}
          </div>
          <Bar usage={host.memory.usage} />
        </div>

        {host.disks.map((d) => (
          <div key={d.path} className="bg-studio-inset rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs text-studio-muted mb-1">
              <HardDrives size={13} weight="bold" />
              {d.label}
            </div>
            <div className="admin-metric">{pct(d.usage)}</div>
            <div className="text-xs text-studio-muted mt-0.5 tabular-nums">
              свободно {gb(d.freeBytes)}
            </div>
            <Bar usage={d.usage} />
          </div>
        ))}

        <div className="bg-studio-inset rounded-2xl p-4">
          <div className="flex items-center gap-1.5 text-xs text-studio-muted mb-1">
            <ArrowsDownUp size={13} weight="bold" />
            Сетевая карта
          </div>
          {host.net ? (
            <>
              <div className="admin-metric">
                {nf.format(host.net.txMbps)}
                <span className="text-xs text-studio-muted ml-1">Мбит/с</span>
              </div>
              <div className="text-xs text-studio-muted mt-0.5 tabular-nums">
                входящий {nf.format(host.net.rxMbps)} Мбит/с
              </div>
              {/*
                Потери и ошибки показываем, только когда они есть: нули в этой
                строке приучили бы не читать её вовсе, а появление ненулевого
                значения должно бросаться в глаза.
              */}
              {(host.net.dropped > 0 || host.net.errors > 0) && (
                <div className="text-xs text-studio-warning mt-1 tabular-nums leading-tight">
                  потери {nf.format(host.net.dropped)} · ошибки {nf.format(host.net.errors)}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="text-lg font-medium text-studio-muted">—</div>
              <div className="text-xs text-studio-muted mt-0.5">счётчики только на Linux</div>
            </>
          )}
        </div>
      </div>

      {host.disks.length === 0 && (
        <p className="text-xs text-studio-muted mt-3">
          Разделы для записей и живого HLS не смонтированы — на сервере они появятся.
        </p>
      )}
    </section>
  );
}

/**
 * Человеческое имя стрима из ключа `<orgSlug>/<streamSlug>`.
 * Пустой slug — дефолтный стрим организации, у него нет собственного имени.
 */
function streamLabel(streamKey: string): string {
  const [org, slug] = streamKey.split('/');
  return slug ? `${org} · ${slug}` : `${org} · основной`;
}

/**
 * Нагрузка по стримам.
 *
 * Пока эфир один, разрез бесполезен, но как только их становится несколько,
 * это единственный способ понять, какой именно съел канал. Строка кликабельна:
 * весь экран пересчитывается по выбранному стриму.
 */
function StreamsCard({
  streams,
  selected,
  onSelect,
}: {
  streams: StreamLoadRow[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <section className="studio-panel">
      <div className="flex items-baseline justify-between flex-wrap gap-2">
        <h2>По стримам</h2>
        {selected !== null && (
          <button
            onClick={() => onSelect(selected)}
            className="studio-button"
          >
            Показать все
          </button>
        )}
      </div>
      <p className="text-xs text-studio-muted mt-1 mb-4">Какой эфир занимает канал прямо сейчас</p>

      {streams.length === 0 ? (
        <div className="text-sm text-studio-muted py-5 text-center">Отдачи нет — сейчас никто не смотрит</div>
      ) : (
        <div className="flex flex-col divide-y divide-studio-line">
          {streams.map((s) => {
            const active = selected === s.streamKey;
            return (
              <button
                key={s.streamKey}
                onClick={() => onSelect(s.streamKey)}
                aria-pressed={active}
                className={`admin-stream ${
                  active ? 'text-studio-body' : 'text-studio-muted hover:text-studio-body'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${active ? 'bg-studio-danger' : 'bg-studio-control'}`} />
                <span className="text-sm flex-1">{streamLabel(s.streamKey)}</span>
                <span className="text-xs tabular-nums text-studio-muted shrink-0">
                  {nf.format(s.viewers)} зр.
                </span>
                <span className="text-xs tabular-nums shrink-0 w-24 text-right">
                  {nf.format(s.egressMbps)} Мбит/с
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function IncidentsCard({ incidents }: { incidents: Incident[] }) {
  return (
    <section className="studio-panel">
      <h2>Моменты падения</h2>
      <p className="text-xs text-studio-muted mt-1 mb-4">
        Открываются и закрываются автоматически, дублируются письмом
      </p>

      {incidents.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-studio-muted py-6 justify-center">
          <CheckCircle size={16} weight="fill" className="text-studio-success" />
          Инцидентов не было
        </div>
      ) : (
        <div className="flex flex-col divide-y divide-studio-line">
          {incidents.map((it) => (
            <div key={it.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  it.severity === 'crit' ? 'bg-red-50 text-studio-danger' : 'bg-amber-50 text-studio-warning'
                }`}
              >
                <Lightning size={15} weight="fill" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="text-sm text-studio-body">{it.title}</div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-studio-muted mt-0.5">
                  <Clock size={11} />
                  {since(it.startedAt)}
                  <span className="text-studio-muted">·</span>
                  {it.endedAt
                    ? `длился ${Math.max(1, Math.round((it.endedAt - it.startedAt) / 60_000))} мин`
                    : 'идёт сейчас'}
                </div>
              </div>

              <div className="text-xs text-studio-muted tabular-nums shrink-0">{it.peak}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
