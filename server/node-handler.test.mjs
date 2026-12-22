// @vitest-environment node
/* global URL, fetch */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MAX_FAILED_LOOKUPS } from '../src/application/room-service';
import { createRoomApi } from '../src/server/room-api';
import { createRequestHandler } from './node-handler.mjs';

const servers = [];
let directory;

async function start(options = {}) {
  const server = createServer(
    createRequestHandler({
      api: createRoomApi(),
      root: path.join(directory, 'dist'),
      ...options,
    }),
  );
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

function join(origin, headers = {}) {
  return fetch(`${origin}/api/players`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      roomCode: '000000',
      nickname: '甲',
      idempotencyKey: 'test-key-1',
    }),
  });
}

/** fetch() normalises dots away, so the raw path needs node:http. */
function rawStatus(origin, rawPath) {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    request({ hostname, port, path: rawPath }, (response) => {
      response.resume();
      resolve(response.statusCode);
    })
      .on('error', reject)
      .end();
  });
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'werewolf-server-'));
  await mkdir(path.join(directory, 'dist'));
  await writeFile(path.join(directory, 'dist', 'index.html'), '<h1>ok</h1>');
  await writeFile(path.join(directory, 'secret.txt'), 'secret');
});

afterAll(async () => {
  await Promise.all(
    servers.map((server) => new Promise((resolve) => server.close(resolve))),
  );
  await rm(directory, { recursive: true });
});

describe('Node 房间服务', () => {
  it('提供页面和接口', async () => {
    const origin = await start();
    expect(await (await fetch(origin)).text()).toBe('<h1>ok</h1>');
    const health = await fetch(`${origin}/api/health`);
    expect(await health.json()).toEqual({ ok: true });
    expect(health.headers.get('cache-control')).toBe('no-store');
  });

  it('不能读取页面目录之外的文件', async () => {
    const origin = await start();
    for (const rawPath of [
      '/../secret.txt',
      '/..%2fsecret.txt',
      '/%2e%2e/secret.txt',
      '/%zz',
    ]) {
      expect(await rawStatus(origin, rawPath)).toBe(404);
    }
  });

  it('拒绝过大的请求', async () => {
    const origin = await start();
    const response = await fetch(`${origin}/api/rooms`, {
      method: 'POST',
      body: 'x'.repeat(17 * 1024),
    });
    expect(response.status).toBe(413);
  });

  it('没有凭证时不能读取房间', async () => {
    const origin = await start();
    expect((await fetch(`${origin}/api/host/room`)).status).toBe(401);
    expect((await fetch(`${origin}/api/host/identities`)).status).toBe(401);
  });

  it('只有经过通道时才按来访者地址限制猜房间号', async () => {
    for (const [trustTunnel, expected] of [
      [true, 404],
      [false, 429],
    ]) {
      const origin = await start({ trustTunnel });
      for (let index = 0; index < MAX_FAILED_LOOKUPS; index += 1) {
        await join(origin, { 'cf-connecting-ip': '203.0.113.1' });
      }
      const other = await join(origin, { 'cf-connecting-ip': '203.0.113.2' });
      expect(other.status).toBe(expected);
    }
  });
});
