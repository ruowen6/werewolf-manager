import type { RoomGateway } from '../domain/rooms/gateway';
import { createHttpRoomGateway } from '../infrastructure/rooms/http-room-gateway';
import { createBrowserSessionStore } from '../infrastructure/rooms/session-store';

/** The room service answers under `api/` next to the page itself. */
export function createBrowserRoomGateway(): RoomGateway {
  return createHttpRoomGateway({
    baseUrl: new URL('api/', document.baseURI).href,
    sessions: createBrowserSessionStore(() => window.localStorage),
  });
}
