/* global console, process, URL */

import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

import { createRequestHandler } from './node-handler.mjs';

const root = fileURLToPath(new URL('../dist', import.meta.url));
const apiBundle = new URL('../dist-server/room-api.js', import.meta.url);

if (!existsSync(root) || !existsSync(apiBundle)) {
  console.error('Build first: npm run build');
  process.exit(1);
}

const { createRoomApi } = await import(apiBundle.href);
const port = Number(process.env.PORT ?? 4178);
const server = createServer(
  createRequestHandler({
    api: createRoomApi({ enableDemoPlayers: process.env.DEMO_PLAYERS === '1' }),
    root,
    trustTunnel: process.env.TRUST_TUNNEL === '1',
  }),
);

server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Port ${port} is already in use. Set PORT to another one.`
      : error.message,
  );
  process.exit(1);
});

// Loopback only. Other devices reach it through the tunnel.
server.listen(port, '127.0.0.1', () => {
  console.log(`Werewolf Manager: http://127.0.0.1:${port}`);
  console.log('Rooms live in memory and disappear when this process stops.');
});
