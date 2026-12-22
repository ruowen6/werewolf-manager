import { createApiHandler } from './node-handler.mjs';

/** Gives `npm run dev` the same room API as the real server, in memory. */
export function roomApi() {
  return {
    name: 'werewolf-room-api',
    apply: 'serve',
    configureServer(server) {
      let handler;
      server.middlewares.use('/api', (req, res) => {
        // Loaded once and on demand, so edits elsewhere do not drop the rooms.
        handler ??= server
          .ssrLoadModule('/src/server/room-api.ts')
          .then(({ createRoomApi }) =>
            createApiHandler(createRoomApi({ enableDemoPlayers: true })),
          );
        handler.then((handle) => handle(req, res));
      });
    },
  };
}
