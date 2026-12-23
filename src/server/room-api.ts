import { z } from 'zod';

import { RoomService } from '../application/room-service';
import { RoomError, type RoomErrorCode } from '../domain/rooms/errors';
import { NIGHT_STEP_IDS } from '../domain/dual/night-steps';
import { DRAFT_BOARD_SETUP } from '../domain/rules/draft-board-setup';
import { secureRandom } from '../infrastructure/random/secure-random';
import { DEMO_NICKNAMES } from './demo-nicknames';

const idempotencyKey = z.string().min(8).max(128);
const seatNumber = z.number().int();
const playerId = z.string().min(1).max(128);

const ruleSelections = z.record(z.string().max(64), z.string().max(64));

const stepId = z.enum(NIGHT_STEP_IDS);
const targetSeat = z.number().int().nullable();
const voteId = z.number().int();
const electionStep = z.enum(['sign-up', 'speeches', 'vote', 'vote-result']);
const candidacy = z.enum(['none', 'standing', 'withdrawn']);
const nightAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('target'), seat: targetSeat }),
  z.strictObject({
    kind: z.literal('witch'),
    save: z.boolean(),
    poisonSeat: targetSeat,
  }),
  z.strictObject({ kind: z.literal('seen') }),
]);

const createRoomBody = z.strictObject({
  board: z.discriminatedUnion('mode', [
    z.strictObject({
      mode: z.literal('single'),
      playerCount: z.number().int(),
      roleCounts: z.record(z.string().max(64), z.number().int()),
      ruleSelections,
    }),
    z.strictObject({ mode: z.literal('dual'), ruleSelections }),
  ]),
  idempotencyKey,
});

const joinRoomBody = z.strictObject({
  roomCode: z.string().regex(/^\d{6}$/),
  nickname: z.string().max(64),
  idempotencyKey,
});

const hostCommandBody = z.strictObject({
  command: z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('relocatePlayer'),
      playerId,
      seatNumber,
    }),
    z.strictObject({ type: z.literal('removePlayer'), playerId }),
    z.strictObject({ type: z.literal('fillDemoPlayers') }),
    z.strictObject({ type: z.literal('lockRoster') }),
    z.strictObject({ type: z.literal('unlockRoster') }),
    z.strictObject({ type: z.literal('dealRoles') }),
    z.strictObject({ type: z.literal('closeRoom') }),
    z.strictObject({ type: z.literal('startGame') }),
    z.strictObject({
      type: z.literal('setNightAction'),
      stepId,
      action: nightAction,
    }),
    z.strictObject({
      type: z.literal('submitOwnAction'),
      stepId,
      action: nightAction,
    }),
    z.strictObject({
      type: z.literal('advanceNight'),
      stepId,
      passIfMissing: z.boolean(),
    }),
    z.strictObject({ type: z.literal('confirmWolfProposal') }),
    z.strictObject({ type: z.literal('previousNightStep') }),
    z.strictObject({ type: z.literal('settleNight') }),
    z.strictObject({ type: z.literal('continueAfterCandidate') }),
    z.strictObject({ type: z.literal('closeSettlement') }),
    z.strictObject({
      type: z.literal('continueDay'),
      step: z.enum([
        'dawn',
        'speeches',
        'vote',
        'vote-result',
        'idiot',
        'evening',
      ]),
      passIfMissing: z.boolean(),
    }),
    z.strictObject({
      type: z.literal('continueElection'),
      step: electionStep,
      passIfMissing: z.boolean(),
    }),
    z.strictObject({
      type: z.literal('setCandidacy'),
      step: electionStep,
      seat: seatNumber,
      candidacy,
      expected: candidacy.nullable(),
    }),
    z.strictObject({ type: z.literal('setBadge'), targetSeat }),
    z.strictObject({
      type: z.literal('setSelfDestruct'),
      seat: seatNumber,
      pointedSeat: targetSeat,
    }),
    z.strictObject({ type: z.literal('correctSheriff'), seat: targetSeat }),
    z.strictObject({ type: z.literal('setShot'), targetSeat }),
    z.strictObject({ type: z.literal('setPrince'), isUsed: z.boolean() }),
    z.strictObject({ type: z.literal('setIdiot'), isRevealed: z.boolean() }),
    z.strictObject({
      type: z.literal('setBallot'),
      voteId,
      seat: seatNumber,
      targetSeat,
      expected: z.strictObject({ targetSeat }).nullable(),
    }),
    z.strictObject({
      type: z.literal('correctCard'),
      cardKey: z.string().max(16),
      roleId: z.string().max(64),
      status: z.enum(['dormant', 'active', 'dead']),
      allowsSkill: z.boolean(),
    }),
    z.strictObject({ type: z.literal('undoGame') }),
    z.strictObject({
      type: z.literal('endGame'),
      outcome: z.enum(['good', 'wolf', 'draw', 'third-party']),
    }),
  ]),
  expectedVersion: z.number().int(),
  idempotencyKey,
});

const playerCommandBody = z.strictObject({
  command: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('takeSeat'), seatNumber }),
    z.strictObject({ type: z.literal('leaveRoom') }),
    z.strictObject({
      type: z.literal('confirmHand'),
      upperIndex: z.union([z.literal(0), z.literal(1)]),
    }),
    z.strictObject({ type: z.literal('reopenHand') }),
    z.strictObject({ type: z.literal('acknowledgeGoldBaby') }),
    z.strictObject({
      type: z.literal('submitNightAction'),
      stepId,
      action: nightAction,
    }),
    z.strictObject({ type: z.literal('submitShot'), targetSeat }),
    z.strictObject({ type: z.literal('submitPrince'), isUsed: z.boolean() }),
    z.strictObject({ type: z.literal('submitIdiot'), isRevealed: z.boolean() }),
    z.strictObject({ type: z.literal('castBallot'), voteId, targetSeat }),
    z.strictObject({
      type: z.literal('answerSignUp'),
      isStanding: z.boolean(),
    }),
    z.strictObject({ type: z.literal('withdrawFromElection') }),
    z.strictObject({ type: z.literal('submitBadge'), targetSeat }),
    z.strictObject({
      type: z.literal('selfDestruct'),
      pointedSeat: targetSeat,
    }),
  ]),
  idempotencyKey,
});

const STATUS_BY_CODE: Partial<Record<RoomErrorCode, number>> = {
  INVALID_REQUEST: 400,
  INVALID_BOARD: 400,
  INVALID_NICKNAME: 400,
  INVALID_SEAT: 400,
  SESSION_INVALID: 401,
  PLAYER_REMOVED: 401,
  DEMO_PLAYERS_DISABLED: 403,
  ROOM_NOT_FOUND: 404,
  PLAYER_NOT_FOUND: 404,
  ROOM_CLOSED: 410,
  TOO_MANY_ATTEMPTS: 429,
  TOO_MANY_ROOMS: 503,
  UNAVAILABLE: 503,
};

function respond(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const body: unknown = await request.json().catch(() => undefined);
  const result = schema.safeParse(body);
  if (!result.success) throw new RoomError('INVALID_REQUEST');
  return result.data;
}

function readCredential(request: Request): string {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([0-9a-f]{64})$/.exec(header);
  if (!match) throw new RoomError('SESSION_INVALID');
  return match[1] as string;
}

export interface RoomApiOptions {
  enableDemoPlayers?: boolean;
  service?: RoomService;
}

export type RoomApi = (
  request: Request,
  context: { clientId: string },
) => Promise<Response>;

/**
 * Uses web-standard Request and Response so the same handler runs behind Node,
 * the Vite dev server, tests and, later, an edge function.
 */
export function createRoomApi(options: RoomApiOptions = {}): RoomApi {
  const service =
    options.service ??
    new RoomService({
      random: secureRandom,
      clock: () => Date.now(),
      setup: DRAFT_BOARD_SETUP,
      demoNicknames: options.enableDemoPlayers ? DEMO_NICKNAMES : [],
    });

  async function route(
    request: Request,
    context: { clientId: string },
  ): Promise<Response> {
    const { pathname } = new URL(request.url);
    const endpoint = `${request.method} ${pathname.replace(/^.*\/api\//, '/')}`;

    switch (endpoint) {
      case 'GET /health':
        return respond(200, { ok: true });
      case 'GET /configuration':
        return respond(200, service.getSetup());
      case 'POST /rooms': {
        const body = await readBody(request, createRoomBody);
        return respond(
          201,
          service.createRoom(body.board, body.idempotencyKey),
        );
      }
      case 'GET /host/room':
        return respond(200, {
          room: service.getHostRoom(readCredential(request)),
        });
      case 'POST /host/commands': {
        const credential = readCredential(request);
        const body = await readBody(request, hostCommandBody);
        return respond(200, {
          room: service.runHostCommand(credential, body.command, body),
        });
      }
      case 'GET /host/identities':
        return respond(200, {
          identities: service.getAllIdentities(readCredential(request)),
        });
      case 'GET /host/game':
        return respond(200, {
          game: service.getHostGame(readCredential(request)),
        });
      case 'POST /players': {
        const { idempotencyKey: key, ...input } = await readBody(
          request,
          joinRoomBody,
        );
        return respond(
          201,
          service.joinRoom(input, {
            idempotencyKey: key,
            clientId: context.clientId,
          }),
        );
      }
      case 'GET /player/room':
        return respond(200, {
          room: service.getPlayerRoom(readCredential(request)),
        });
      case 'GET /player/turn':
        return respond(200, {
          turn: service.getMyTurn(readCredential(request)),
        });
      case 'POST /player/commands': {
        const credential = readCredential(request);
        const body = await readBody(request, playerCommandBody);
        return respond(200, {
          room: service.runPlayerCommand(credential, body.command, body),
        });
      }
      case 'POST /player/identity':
        return respond(200, {
          identity: service.revealMyIdentity(readCredential(request)),
        });
      default:
        return respond(404, { error: { code: 'INVALID_REQUEST' } });
    }
  }

  return async (request, context) => {
    try {
      return await route(request, context);
    } catch (error) {
      if (!(error instanceof RoomError)) throw error;
      return respond(STATUS_BY_CODE[error.code] ?? 409, {
        error: { code: error.code },
      });
    }
  };
}
