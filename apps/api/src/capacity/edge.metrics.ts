import { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Counter, Gauge, Registry } from 'prom-client';
import { LogTailer } from './log-tailer';

// Только фиксированные метки из edge-events.inc. Путь, IP и query в журнал не попадают.
const routes = ['site', 'static', 'api', 'qoe', 'hls', 'cdn_origin', 'vod_origin'];
const sources = ['local', 'upstream', 'limit_req', 'limit_conn'];
const actions = [
  { limiter: 'limit_req', action: 'rejected' },
  { limiter: 'limit_conn', action: 'rejected' },
  { limiter: 'limit_req', action: 'delayed' },
];

export class EdgeMetrics implements OnModuleInit, OnModuleDestroy {
  private readonly responses: Counter<'route' | 'status' | 'source'>;
  private readonly limits: Counter<'route' | 'limiter' | 'action'>;
  private readonly readable: Gauge;
  private readonly tailer: LogTailer;
  private timer?: NodeJS.Timeout;

  constructor(registry: Registry, file: string) {
    this.tailer = new LogTailer(file, 256 * 1024);
    this.readable = new Gauge({
      name: 'edge_nginx_log_readable',
      help: 'API может прочитать журнал событий nginx.',
      registers: [registry],
    });
    this.responses = new Counter({
      name: 'edge_nginx_responses_total',
      help: 'Ответы nginx со статусом 429 или 502.',
      labelNames: ['route', 'status', 'source'],
      registers: [registry],
    });
    this.limits = new Counter({
      name: 'edge_nginx_limits_total',
      help: 'Отказы и задержки nginx независимо от итогового HTTP-статуса.',
      labelNames: ['route', 'limiter', 'action'],
      registers: [registry],
    });
    // Для rate() нужна нулевая точка ещё до первого отказа в каждой серии.
    for (const route of routes) {
      for (const status of ['429', '502']) {
        for (const source of sources) this.responses.inc({ route, status, source }, 0);
      }
      for (const action of actions) this.limits.inc({ route, ...action }, 0);
    }
  }

  onModuleInit(): void {
    this.tick();
    this.timer = setInterval(() => this.tick(), 5000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  tick(): void {
    const lines = this.tailer.read();
    this.readable.set(this.tailer.readable ? 1 : 0);
    for (const line of lines) {
      const [time, status, route, origin, req, conn, extra] = line.split('|');
      if (extra !== undefined || !/^\d+\.\d{3}$/.test(time) || !/^\d{3}$/.test(status)) continue;
      if (!routes.includes(route) || (origin !== 'local' && origin !== 'upstream')) continue;
      if (!/^(?:-|PASSED|DELAYED|REJECTED|DELAYED_DRY_RUN|REJECTED_DRY_RUN)$/.test(req)) continue;
      if (!/^(?:-|PASSED|REJECTED|REJECTED_DRY_RUN)$/.test(conn)) continue;

      let source = origin;
      if (req === 'REJECTED') source = 'limit_req';
      if (conn === 'REJECTED') source = 'limit_conn';
      if (status === '429' || status === '502') this.responses.inc({ route, status, source });
      if (source !== origin) this.limits.inc({ route, limiter: source, action: 'rejected' });
      if (req === 'DELAYED') this.limits.inc({ route, limiter: 'limit_req', action: 'delayed' });
    }
  }
}
