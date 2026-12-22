import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// Обе панели доступны только с этого компьютера. Host + Origin защищают
// локальные настройки и симулятор от запросов с посторонних сайтов.
export async function panel(port, page, status, command, api) {
  const root = 'http://127.0.0.1:' + port;
  const files = new Map();
  await Promise.all(['.html', '.js', '.css'].map(async ext => {
    const name = ext === '.css' ? 'panel' : page;
    const body = await readFile(new URL('./ui/' + name + ext, import.meta.url));
    files.set(ext === '.html' ? '/' : '/' + name + ext, { body, type: ext === '.js' ? 'text/javascript' : 'text' + ext.replace('.', '/') });
  }));

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (data, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.host !== root.slice(7) || (req.headers.origin && req.headers.origin !== root)) return json({}, 403);
    try {
      if (req.method === 'GET') {
        const file = files.get(req.url);
        if (file) {
          res.writeHead(200, { 'Content-Type': file.type + '; charset=utf-8' });
          return res.end(file.body);
        }
        if (req.url === '/status') return json(status());
        const fixture = api?.(req.url);
        if (fixture) return json(fixture);
      }
      if (req.method !== 'POST' || req.url !== '/command' || req.headers.origin !== root
        || req.headers['content-type'] !== 'application/json') return json({}, 403);
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 32768) return json({}, 413);
      }
      await command(JSON.parse(body));
      json(status());
    } catch (error) {
      json({ error: error instanceof OperatorError ? error.message : 'Проверьте введённые данные' }, 400);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('Liga Live · ' + root);
    if (process.argv.includes('--open')) {
      const [cmd, ...args] = process.platform === 'win32' ? ['cmd', '/c', 'start', '', root] : ['open', root];
      const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
      child.on('error', () => console.log('Откройте адрес в браузере'));
      child.unref();
    }
  });
  return server;
}

export class OperatorError extends Error {}
