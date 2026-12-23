import {
  RoomService,
  type SecureRandomSource,
} from '../application/room-service';
import { SHERIFF_FIELD } from '../domain/dual/first-board';
import type {
  DualBoardConfiguration,
  SingleBoardConfiguration,
} from '../domain/rooms/board';
import type { RoomGateway } from '../domain/rooms/gateway';
import { DRAFT_BOARD_SETUP } from '../domain/rules/draft-board-setup';
import { secureRandom } from '../infrastructure/random/secure-random';
import { createHttpRoomGateway } from '../infrastructure/rooms/http-room-gateway';
import {
  createMemorySessionStore,
  type SessionStore,
} from '../infrastructure/rooms/session-store';
import { DEMO_NICKNAMES } from '../server/demo-nicknames';
import { createRoomApi } from '../server/room-api';

export const TEST_POLL_INTERVAL_MS = 10;

export const TEST_BOARD: SingleBoardConfiguration = {
  mode: 'single',
  playerCount: 9,
  roleCounts: {
    villager: 3,
    seer: 1,
    witch: 1,
    hunter: 1,
    wolf: 2,
    'wolf-king': 1,
  },
  ruleSelections: Object.fromEntries(
    DRAFT_BOARD_SETUP.ruleFields.map((field) => [field.id, field.defaultValue]),
  ),
};

/** The defaults, which include the sheriff's election. */
export const TEST_SHERIFF_BOARD: DualBoardConfiguration = {
  mode: 'dual',
  ruleSelections: Object.fromEntries(
    DRAFT_BOARD_SETUP.dual.ruleFields.map((field) => [
      field.id,
      field.defaultValue,
    ]),
  ),
};

/** Without a sheriff, so that a night leads straight to its announcement. */
export const TEST_DUAL_BOARD: DualBoardConfiguration = {
  ...TEST_SHERIFF_BOARD,
  ruleSelections: {
    ...TEST_SHERIFF_BOARD.ruleSelections,
    [SHERIFF_FIELD]: 'disabled',
  },
};

export interface TestBackend {
  /** Each call is a separate phone with its own credentials. */
  createDevice(options?: {
    sessions?: SessionStore;
    send?: (
      request: Request,
      deliver: (request: Request) => Promise<Response>,
    ) => Promise<Response>;
  }): RoomGateway;
  advanceClock(milliseconds: number): void;
}

/** The real service and API, reached without a network. */
export function createTestBackend(
  options: { random?: SecureRandomSource; demoPlayers?: boolean } = {},
): TestBackend {
  let now = Date.UTC(2026, 11, 22);
  const api = createRoomApi({
    service: new RoomService({
      random: options.random ?? secureRandom,
      clock: () => now,
      setup: DRAFT_BOARD_SETUP,
      demoNicknames: options.demoPlayers === false ? [] : DEMO_NICKNAMES,
    }),
  });
  const deliver = (request: Request) => api(request, { clientId: 'test' });

  return {
    createDevice({ sessions = createMemorySessionStore(), send } = {}) {
      return createHttpRoomGateway({
        baseUrl: 'http://rooms.test/api/',
        sessions,
        send: send ? (request) => send(request, deliver) : deliver,
        pollIntervalMs: TEST_POLL_INTERVAL_MS,
        retryDelaysMs: [1, 1],
      });
    },
    advanceClock(milliseconds) {
      now += milliseconds;
    },
  };
}
