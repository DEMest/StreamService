import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';

// Только WebP, подготовленные API стенда. Не нужны рабочие ключи S3 и отдельный MinIO.
export async function graphicsStore() {
  const bucket = 'demo-' + randomBytes(16).toString('hex');
  const path = new RegExp(`^/${bucket}/images/overlay/[a-zA-Z0-9_-]+/[a-f0-9-]+\\.webp$`);
  const images = new Map();
  const server = createServer(async (req, res) => {
    const key = req.url.split('?')[0];
    if (!path.test(key)) return res.writeHead(404).end();
    if (req.method === 'PUT') {
      if (images.size >= 24) return res.writeHead(507).end();
      const chunks = [];
      let bytes = 0;
      try {
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) return res.writeHead(413).end();
          chunks.push(chunk);
        }
      } catch { return res.writeHead(400).end(); }
      images.set(key, Buffer.concat(chunks));
      return res.writeHead(200).end();
    }
    if (req.method === 'DELETE') {
      images.delete(key);
      return res.writeHead(204).end();
    }
    if (req.method !== 'GET' || !images.has(key)) return res.writeHead(404).end();
    const bytes = images.get(key);
    res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': bytes.length }).end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  Object.assign(process.env, {
    S3_BUCKET: bucket, S3_ENDPOINT: 'http://127.0.0.1:' + server.address().port, S3_FORCE_PATH_STYLE: 'true',
    S3_ACCESS_KEY_ID: randomBytes(16).toString('hex'), S3_SECRET_ACCESS_KEY: randomBytes(32).toString('hex'),
  });
  return server;
}
