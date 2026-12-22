/* global Buffer, Request, URL, console */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_BODY_BYTES = 16 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, code) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify({ error: { code } }));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Bridges Node's request and response to the web-standard room API. The client
 * address limits room code guessing, so the Cloudflare header only counts when
 * the server knows that the tunnel is its only way in.
 */
export function createApiHandler(api, { trustTunnel = false } = {}) {
  return async (req, res) => {
    try {
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const body = hasBody ? await readBody(req) : undefined;
      if (body === null) {
        res.setHeader('connection', 'close');
        sendJson(res, 413, 'INVALID_REQUEST');
        return;
      }

      const forwardedFor = trustTunnel && req.headers['cf-connecting-ip'];
      const response = await api(
        new Request(new URL(req.originalUrl ?? req.url, 'http://localhost'), {
          method: req.method,
          headers: {
            authorization: req.headers.authorization ?? '',
            'content-type': 'application/json',
          },
          body,
        }),
        { clientId: String(forwardedFor || req.socket.remoteAddress) },
      );
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch (error) {
      // The message alone: request bodies and credentials must stay out of logs.
      console.error('Room API failed:', error?.message);
      if (!res.headersSent) sendJson(res, 500, 'UNAVAILABLE');
      else res.end();
    }
  };
}

/** Serves the built page. Anything outside `root` is reported as missing. */
export function createStaticHandler(root) {
  return async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }

    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      const relative =
        pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1);
      const file = path.resolve(root, relative);
      if (!file.startsWith(root + path.sep)) throw new Error('outside root');

      const content = await readFile(file);
      res.writeHead(200, {
        'content-type':
          CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
        'cache-control': relative.startsWith('assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  };
}

export function createRequestHandler({ api, root, trustTunnel }) {
  const handleApi = createApiHandler(api, { trustTunnel });
  const handleStatic = createStaticHandler(path.resolve(root));
  return (req, res) =>
    req.url.startsWith('/api/') ? handleApi(req, res) : handleStatic(req, res);
}
