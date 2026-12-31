import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Registry } from 'prom-client';
import { EdgeMetrics } from './edge.metrics';

describe('EdgeMetrics', () => {
  let dir: string;
  let file: string;
  let registry: Registry;
  let metrics: EdgeMetrics;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-'));
    file = path.join(dir, 'edge-events.log');
    registry = new Registry();
    metrics = new EdgeMetrics(registry, file);
  });

  afterEach(() => {
    metrics.onModuleDestroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('показывает доступность отдельно и заводит нулевые ряды до первого события', async () => {
    metrics.onModuleInit();
    const before = await registry.metrics();
    expect(before).toContain('edge_nginx_log_readable 0');
    expect(before).toContain('edge_nginx_responses_total{route="hls",status="429",source="limit_req"} 0');
    expect(before).toContain('edge_nginx_limits_total{route="hls",limiter="limit_req",action="rejected"} 0');

    expect(before).toContain('edge_nginx_responses_total{route="cdn_origin",status="502",source="upstream"} 0');
    expect(before).toContain('edge_nginx_responses_total{route="vod_origin",status="502",source="upstream"} 0');
    fs.writeFileSync(file, '1797000001.123|429|hls|local|REJECTED|-\n');
    metrics.tick();
    const after = await registry.metrics();
    expect(after).toContain('edge_nginx_log_readable 1');
    expect(after).toContain('edge_nginx_responses_total{route="hls",status="429",source="limit_req"} 1');
    expect(after).toContain('edge_nginx_limits_total{route="hls",limiter="limit_req",action="rejected"} 1');
    fs.unlinkSync(file);
    metrics.tick();
    expect(await registry.metrics()).toContain('edge_nginx_log_readable 0');
  });

  it('различает upstream, локальные отказы и задержки с любым итоговым кодом', async () => {
    fs.writeFileSync(file, '');
    metrics.tick();
    fs.appendFileSync(file, [
      '1797000001.123|429|api|upstream|PASSED|PASSED',
      '1797000001.124|502|site|upstream|DELAYED|PASSED',
      '1797000001.125|429|hls|local|-|REJECTED',
      '1797000001.126|503|qoe|local|REJECTED|-',
      '1797000001.127|200|static|upstream|DELAYED|PASSED',
      '1797000001.128|502|site|local|-|-',
      '1797000001.129|200|site|upstream|REJECTED_DRY_RUN|-',
      '1797000001.130|429|/private/secret|local|REJECTED|-',
      '1797000001.131|429|site|secret|REJECTED|-',
      '1797000001.132|502|cdn_origin|upstream|-|-',
      '1797000001.133|502|vod_origin|upstream|-|-',
      '1797000001.133|502|hls-origin.liga-live.ru|upstream|-|-',
      'bad line',
      '',
    ].join('\n'));
    metrics.tick();
    metrics.tick();
    const text = await registry.metrics();
    expect(text).not.toContain('secret');
    expect(text).not.toContain('hls-origin.liga-live.ru');
    expect(text).toContain('edge_nginx_responses_total{route="cdn_origin",status="502",source="upstream"} 1');
    expect(text).toContain('edge_nginx_responses_total{route="vod_origin",status="502",source="upstream"} 1');
    expect(text).toContain('edge_nginx_responses_total{route="api",status="429",source="upstream"} 1');
    expect(text).toContain('edge_nginx_responses_total{route="site",status="502",source="upstream"} 1');
    expect(text).toContain('edge_nginx_responses_total{route="site",status="502",source="local"} 1');
    expect(text).toContain('edge_nginx_responses_total{route="hls",status="429",source="limit_conn"} 1');
    expect(text).toContain('edge_nginx_limits_total{route="hls",limiter="limit_conn",action="rejected"} 1');
    expect(text).toContain('edge_nginx_limits_total{route="qoe",limiter="limit_req",action="rejected"} 1');
    expect(text).toContain('edge_nginx_limits_total{route="static",limiter="limit_req",action="delayed"} 1');
    expect(text).toContain('edge_nginx_limits_total{route="site",limiter="limit_req",action="delayed"} 1');
    expect(text.match(/^edge_nginx_\w+_total.+ [1-9]/gm)).toHaveLength(10);
  });

  it('пропускает историю при старте и читает новый журнал после ротации с начала', async () => {
    fs.writeFileSync(file, '1797000001.123|502|site|upstream|-|-\n');
    metrics.tick();
    fs.writeFileSync(file, '1797000002.123|502|site|upstream|-|-\n'.repeat(2));
    metrics.tick();
    const text = await registry.metrics();
    expect(text).toContain('edge_nginx_responses_total{route="site",status="502",source="upstream"} 2');
  });
});
