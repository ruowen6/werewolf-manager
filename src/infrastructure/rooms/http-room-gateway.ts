import {
  isRoomErrorCode,
  RoomError,
  type RoomErrorCode,
} from '../../domain/rooms/errors';
import type {
  HostGameView,
  HostIdentities,
  HostRoomView,
  PlayerRoomView,
  PlayerTurn,
  PrivateHand,
  PrivateIdentity,
  RoomGateway,
  RoomListener,
} from '../../domain/rooms/gateway';
import type { HostConfigurationSetup } from '../../domain/rooms/board';
import type { SessionRole, SessionStore } from './session-store';

export const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_RETRY_DELAYS_MS = [400, 1200] as const;

/** These end the session for good; anything else may recover. */
const ENDING_CODES: ReadonlySet<RoomErrorCode> = new Set<RoomErrorCode>([
  'SESSION_INVALID',
  'PLAYER_REMOVED',
  'ROOM_CLOSED',
]);

export interface HttpRoomGatewayOptions {
  /** Absolute URL that ends with a slash, e.g. `https://host/api/`. */
  baseUrl: string;
  sessions: SessionStore;
  send?: (request: Request) => Promise<Response>;
  pollIntervalMs?: number;
  retryDelaysMs?: readonly number[];
}

interface CallOptions {
  role?: SessionRole;
  body?: unknown;
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function createKey(): string {
  return crypto.randomUUID();
}

export function createHttpRoomGateway({
  baseUrl,
  sessions,
  send = (request) => fetch(request),
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
}: HttpRoomGatewayOptions): RoomGateway {
  async function attempt<T>(
    method: 'GET' | 'POST',
    path: string,
    { body, credential }: { body?: unknown; credential?: string },
  ): Promise<T> {
    const headers = new Headers();
    if (body !== undefined) headers.set('content-type', 'application/json');
    if (credential) headers.set('authorization', `Bearer ${credential}`);

    let response: Response;
    let payload: unknown;
    try {
      response = await send(
        new Request(new URL(path, baseUrl), {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          cache: 'no-store',
        }),
      );
      payload = await response.json();
    } catch {
      // Offline, or a proxy answered with a page instead of the API.
      throw new RoomError('UNAVAILABLE');
    }

    if (response.ok) return payload as T;
    const code = (payload as { error?: { code?: unknown } } | null)?.error
      ?.code;
    throw new RoomError(isRoomErrorCode(code) ? code : 'UNAVAILABLE');
  }

  /**
   * Commands carry an idempotency key in the body, so repeating one after a
   * lost response cannot apply it twice.
   */
  async function call<T>(
    method: 'GET' | 'POST',
    path: string,
    { role, body }: CallOptions = {},
  ): Promise<T> {
    const credential = role ? sessions.read(role) : undefined;
    if (role && !credential) throw new RoomError('SESSION_INVALID');

    for (let retry = 0; ; retry += 1) {
      try {
        return await attempt<T>(method, path, {
          body,
          credential: credential ?? undefined,
        });
      } catch (error) {
        const code = error instanceof RoomError ? error.code : null;
        const delayMs = retryDelaysMs[retry];
        if (code !== 'UNAVAILABLE' || delayMs === undefined) {
          if (role && code && ENDING_CODES.has(code)) {
            // A newer session may have replaced this one in the meantime.
            if (sessions.read(role) === credential) sessions.clear(role);
          }
          throw error;
        }
        await wait(delayMs);
      }
    }
  }

  async function resume<View>(role: SessionRole): Promise<View | null> {
    if (!sessions.read(role)) return null;
    try {
      const { room } = await call<{ room: View }>('GET', `${role}/room`, {
        role,
      });
      return room;
    } catch (error) {
      if (error instanceof RoomError && ENDING_CODES.has(error.code)) {
        return null;
      }
      throw error;
    }
  }

  function watch<View>(
    role: SessionRole,
    getRevision: (view: View) => number,
    listener: RoomListener<View>,
  ): () => void {
    let isActive = true;
    let isOffline = false;
    let lastRevision: number | null = null;

    async function poll() {
      while (isActive) {
        try {
          const { room } = await call<{ room: View }>('GET', `${role}/room`, {
            role,
          });
          if (!isActive) return;
          if (isOffline) {
            isOffline = false;
            listener({ type: 'connection', status: 'online' });
          }
          const revision = getRevision(room);
          if (revision !== lastRevision) {
            lastRevision = revision;
            listener({ type: 'view', view: room });
          }
        } catch (error) {
          if (!isActive) return;
          const code =
            error instanceof RoomError ? error.code : ('UNAVAILABLE' as const);
          if (ENDING_CODES.has(code)) {
            isActive = false;
            listener({ type: 'ended', reason: code });
            return;
          }
          if (!isOffline) {
            isOffline = true;
            listener({ type: 'connection', status: 'offline' });
          }
        }
        await wait(pollIntervalMs);
      }
    }

    void poll();
    return () => {
      isActive = false;
    };
  }

  return {
    getHostConfiguration() {
      return call<HostConfigurationSetup>('GET', 'configuration');
    },

    async createRoom(board, options = {}) {
      const { credential, room } = await call<{
        credential: string;
        room: HostRoomView;
      }>('POST', 'rooms', {
        body: { board, idempotencyKey: options.idempotencyKey ?? createKey() },
      });
      sessions.write('host', credential);
      return room;
    },

    resumeHostRoom() {
      return resume<HostRoomView>('host');
    },

    watchHostRoom(listener) {
      return watch<HostRoomView>('host', (room) => room.version, listener);
    },

    async runHostCommand(command, options) {
      const { room } = await call<{ room: HostRoomView }>(
        'POST',
        'host/commands',
        {
          role: 'host',
          body: {
            command,
            expectedVersion: options.expectedVersion,
            idempotencyKey: options.idempotencyKey ?? createKey(),
          },
        },
      );
      if (room.phase === 'closed') sessions.clear('host');
      return room;
    },

    async getAllIdentities() {
      const { identities } = await call<{ identities: HostIdentities }>(
        'GET',
        'host/identities',
        { role: 'host' },
      );
      return identities;
    },

    async getHostGame() {
      const { game } = await call<{ game: HostGameView }>('GET', 'host/game', {
        role: 'host',
      });
      return game;
    },

    async joinRoom(input, options = {}) {
      const { credential, room } = await call<{
        credential: string;
        room: PlayerRoomView;
      }>('POST', 'players', {
        body: {
          roomCode: input.roomCode,
          nickname: input.nickname,
          idempotencyKey: options.idempotencyKey ?? createKey(),
        },
      });
      sessions.write('player', credential);
      return room;
    },

    resumePlayerRoom() {
      return resume<PlayerRoomView>('player');
    },

    watchPlayerRoom(listener) {
      return watch<PlayerRoomView>('player', (room) => room.revision, listener);
    },

    async runPlayerCommand(command, options = {}) {
      const { room } = await call<{ room: PlayerRoomView | null }>(
        'POST',
        'player/commands',
        {
          role: 'player',
          body: {
            command,
            idempotencyKey: options.idempotencyKey ?? createKey(),
          },
        },
      );
      if (room === null) sessions.clear('player');
      return room;
    },

    async getMyTurn() {
      const { turn } = await call<{ turn: PlayerTurn | null }>(
        'GET',
        'player/turn',
        { role: 'player' },
      );
      return turn;
    },

    async getMyIdentity() {
      const { identity } = await call<{
        identity: PrivateIdentity | PrivateHand;
      }>('POST', 'player/identity', { role: 'player' });
      return identity;
    },
  };
}
