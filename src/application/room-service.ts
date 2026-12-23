import {
  findBoardProblem,
  type BoardConfiguration,
  type HostConfigurationSetup,
} from '../domain/rooms/board';
import { correctCard, correctSheriff } from '../domain/dual/corrections';
import {
  closeSettlement,
  continueDay,
  decideBadge,
  decideIdiot,
  decidePrince,
  decideShot,
  getExiledIdiot,
  getPrinceCard,
} from '../domain/dual/day';
import {
  answerSignUp,
  continueElection,
  selfDestruct,
  withdraw,
} from '../domain/dual/election';
import {
  castVote,
  castVoteAsHost,
  setCandidacyAsHost,
} from '../domain/dual/seat-choices';
import {
  advanceNight,
  confirmWolfProposal,
  continueAfterCandidate,
  endGame,
  getCard,
  HOST_SEAT,
  returnToPreviousStep,
  setHostAction,
  settleNight,
  submitPlayerAction,
  type DualGame,
} from '../domain/dual/game';
import type { RandomSource } from '../domain/rooms/dealing';
import { RoomError, type RoomErrorCode } from '../domain/rooms/errors';
import type {
  HostCommand,
  HostGameView,
  HostIdentities,
  HostRoomView,
  JoinRoomInput,
  PlayerCommand,
  PlayerRoomView,
  PlayerTurn,
  PrivateHand,
  PrivateIdentity,
} from '../domain/rooms/gateway';
import {
  acknowledgeGoldBaby,
  addPlayer,
  changeGameAsHost,
  changeGameAsPlayer,
  closeRoom,
  confirmHand,
  dealRoles,
  getPlayer,
  getPlayerSeats,
  lockRoster,
  markIdentityViewed,
  openRoom,
  relocatePlayer,
  removePlayer,
  reopenHand,
  startGame,
  takeSeat,
  undoGame,
  unlockRoster,
  type RoomState,
} from '../domain/rooms/room';
import {
  toHostGameView,
  toHostIdentities,
  toHostRoomView,
  toPlayerRoomView,
  toPlayerTurn,
  toPrivateIdentity,
} from '../domain/rooms/views';

export const ROOM_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const MAX_ROOMS = 100;
export const MAX_FAILED_LOOKUPS = 20;
export const FAILED_LOOKUP_WINDOW_MS = 60_000;

const ROOM_CODE_SPACE = 1_000_000;

export interface SecureRandomSource extends RandomSource {
  /** Returns an unpredictable, URL-safe value suitable as a credential. */
  token(): string;
}

export interface RoomServiceDependencies {
  random: SecureRandomSource;
  clock: () => number;
  setup: HostConfigurationSetup;
  /** An empty list turns the demo player command off. */
  demoNicknames?: readonly string[];
}

/**
 * The host decides these for one seat while the players are choosing as well.
 * Every one of those choices changes the room's version, so comparing it would
 * refuse the host for no reason. They name the vote or step they belong to
 * instead, and that is what is checked.
 */
const COMMANDS_FOR_ONE_SEAT: ReadonlySet<HostCommand['type']> = new Set([
  'setBallot',
  'setCandidacy',
  'submitOwnAction',
]);

interface Session {
  roomId: string;
  playerId: string | null;
  endedReason?: RoomErrorCode;
}

interface CommandRecord {
  fingerprint: string;
  credential?: string;
}

interface SeenByPlayer {
  content: string;
  revision: number;
}

interface RoomRecord {
  state: RoomState;
  commands: Map<string, CommandRecord>;
  /** What each player was last shown, to number their own changes only. */
  seen: Map<string, SeenByPlayer>;
}

export interface IssuedSession<View> {
  credential: string;
  room: View;
}

/**
 * The trusted side of the room boundary. It owns every room in memory, checks
 * each credential and never relies on what a client claims about its role,
 * seat, permissions or version.
 */
export class RoomService {
  readonly #random: SecureRandomSource;
  readonly #clock: () => number;
  readonly #setup: HostConfigurationSetup;
  readonly #demoNicknames: readonly string[];
  readonly #rooms = new Map<string, RoomRecord>();
  readonly #sessions = new Map<string, Session>();
  readonly #createdRooms = new Map<string, CommandRecord>();
  readonly #failedLookups = new Map<
    string,
    { count: number; startedAt: number }
  >();

  constructor(dependencies: RoomServiceDependencies) {
    this.#random = dependencies.random;
    this.#clock = dependencies.clock;
    this.#setup = dependencies.setup;
    this.#demoNicknames = dependencies.demoNicknames ?? [];
  }

  getSetup(): HostConfigurationSetup {
    return this.#setup;
  }

  createRoom(
    board: BoardConfiguration,
    idempotencyKey: string,
  ): IssuedSession<HostRoomView> {
    this.#dropExpiredRooms();
    const fingerprint = JSON.stringify(board);
    const repeated = this.#createdRooms.get(idempotencyKey);
    if (repeated) {
      this.#requireSameCommand(repeated, fingerprint);
      const credential = repeated.credential as string;
      return { credential, room: this.getHostRoom(credential) };
    }

    if (findBoardProblem(board, this.#setup)) {
      throw new RoomError('INVALID_BOARD');
    }
    if (this.#rooms.size >= MAX_ROOMS) this.#dropClosedRooms();
    if (this.#rooms.size >= MAX_ROOMS) throw new RoomError('TOO_MANY_ROOMS');

    const state = openRoom({
      id: this.#random.token(),
      code: this.#createRoomCode(),
      board,
      expiresAt: this.#clock() + ROOM_LIFETIME_MS,
    });
    const credential = this.#random.token();
    this.#rooms.set(state.id, {
      state,
      commands: new Map(),
      seen: new Map(),
    });
    this.#sessions.set(credential, { roomId: state.id, playerId: null });
    this.#createdRooms.set(idempotencyKey, { fingerprint, credential });
    return { credential, room: this.#hostView(state) };
  }

  getHostRoom(credential: string): HostRoomView {
    return this.#hostView(this.#requireHost(credential).state);
  }

  runHostCommand(
    credential: string,
    command: HostCommand,
    options: { expectedVersion: number; idempotencyKey: string },
  ): HostRoomView {
    const record = this.#requireHost(credential);
    const key = `host:${options.idempotencyKey}`;
    const fingerprint = JSON.stringify(command);
    const repeated = record.commands.get(key);
    if (repeated) {
      this.#requireSameCommand(repeated, fingerprint);
      return this.#hostView(record.state);
    }
    if (
      !COMMANDS_FOR_ONE_SEAT.has(command.type) &&
      options.expectedVersion !== record.state.version
    ) {
      throw new RoomError('VERSION_CONFLICT');
    }

    record.state = this.#applyHostCommand(record.state, command);
    record.commands.set(key, { fingerprint });
    if (command.type === 'removePlayer') {
      this.#endPlayerSession(record.state.id, command.playerId);
    }
    return this.#hostView(record.state);
  }

  getAllIdentities(credential: string): HostIdentities {
    return toHostIdentities(this.#requireHost(credential).state, this.#setup);
  }

  getHostGame(credential: string): HostGameView {
    return toHostGameView(this.#requireHost(credential).state);
  }

  joinRoom(
    input: JoinRoomInput,
    options: { idempotencyKey: string; clientId: string },
  ): IssuedSession<PlayerRoomView> {
    const record = this.#findRoomByCode(input.roomCode, options.clientId);
    const key = `join:${options.idempotencyKey}`;
    const fingerprint = JSON.stringify([input.roomCode, input.nickname]);
    const repeated = record.commands.get(key);
    if (repeated) {
      this.#requireSameCommand(repeated, fingerprint);
      const credential = repeated.credential as string;
      return { credential, room: this.getPlayerRoom(credential) };
    }

    const playerId = this.#random.token();
    record.state = addPlayer(record.state, {
      id: playerId,
      nickname: input.nickname,
    });
    const credential = this.#random.token();
    this.#sessions.set(credential, { roomId: record.state.id, playerId });
    record.commands.set(key, { fingerprint, credential });
    return { credential, room: this.#playerView(record, playerId) };
  }

  getPlayerRoom(credential: string): PlayerRoomView {
    const { record, playerId } = this.#requirePlayer(credential);
    return this.#playerView(record, playerId);
  }

  getMyTurn(credential: string): PlayerTurn | null {
    const { record, playerId } = this.#requirePlayer(credential);
    return toPlayerTurn(record.state, playerId);
  }

  /** Resolves to null once the player has left. */
  runPlayerCommand(
    credential: string,
    command: PlayerCommand,
    options: { idempotencyKey: string },
  ): PlayerRoomView | null {
    const { record, playerId } = this.#requirePlayer(credential);

    if (command.type === 'leaveRoom') {
      record.state = removePlayer(record.state, playerId);
      this.#sessions.delete(credential);
      return null;
    }

    const key = `player:${playerId}:${options.idempotencyKey}`;
    const fingerprint = JSON.stringify(command);
    const repeated = record.commands.get(key);
    if (repeated) {
      this.#requireSameCommand(repeated, fingerprint);
    } else {
      record.state = this.#applyPlayerCommand(record.state, playerId, command);
      record.commands.set(key, { fingerprint });
    }
    return this.#playerView(record, playerId);
  }

  revealMyIdentity(credential: string): PrivateIdentity | PrivateHand {
    const { record, playerId } = this.#requirePlayer(credential);
    const identity = toPrivateIdentity(record.state, playerId, this.#setup);
    record.state = markIdentityViewed(record.state, playerId);
    return identity;
  }

  #applyPlayerCommand(
    state: RoomState,
    playerId: string,
    command: Exclude<PlayerCommand, { type: 'leaveRoom' }>,
  ): RoomState {
    switch (command.type) {
      case 'takeSeat':
        return takeSeat(state, playerId, command.seatNumber);
      case 'confirmHand':
        return confirmHand(state, playerId, command.upperIndex);
      case 'reopenHand':
        return reopenHand(state, playerId);
      case 'acknowledgeGoldBaby':
        return acknowledgeGoldBaby(state, playerId);
      case 'submitNightAction':
        return changeGameAsPlayer(state, (game, board) =>
          submitPlayerAction(game, board, {
            seat: getPlayer(state, playerId).seatNumber,
            stepId: command.stepId,
            action: command.action,
          }),
        );
      case 'castBallot':
        return changeGameAsPlayer(state, (game) =>
          castVote(game, {
            voteId: command.voteId,
            seat: getPlayer(state, playerId).seatNumber,
            targetSeat: command.targetSeat,
          }),
        );
      case 'answerSignUp':
        return changeGameAsPlayer(state, (game) =>
          answerSignUp(
            game,
            getPlayer(state, playerId).seatNumber,
            command.isStanding,
          ),
        );
      case 'withdrawFromElection':
        return changeGameAsPlayer(state, (game) =>
          withdraw(game, getPlayer(state, playerId).seatNumber),
        );
      case 'submitBadge':
        return changeGameAsPlayer(state, (game, board) => {
          this.#requireSeat(
            state,
            playerId,
            game.stage === 'badge' && game.sheriffKey
              ? getCard(game, game.sheriffKey).seat
              : null,
          );
          return decideBadge(game, board, command.targetSeat);
        });
      case 'selfDestruct':
        // It ends the day at once, so the host has to be able to undo it.
        return changeGameAsHost(state, (game, board) =>
          selfDestruct(
            game,
            board,
            getPlayer(state, playerId).seatNumber,
            command.pointedSeat,
          ),
        );
      case 'submitShot':
        return changeGameAsPlayer(state, (game, board) => {
          this.#requireSeat(
            state,
            playerId,
            game.stage === 'shooting' && game.shooterKey
              ? getCard(game, game.shooterKey).seat
              : null,
          );
          return decideShot(game, board, command.targetSeat);
        });
      case 'submitPrince':
        return changeGameAsPlayer(state, (game) => {
          this.#requireSeat(state, playerId, this.#getPrinceSeat(game));
          return decidePrince(game, command.isUsed);
        });
      case 'submitIdiot':
        return changeGameAsPlayer(state, (game, board) => {
          this.#requireSeat(
            state,
            playerId,
            getExiledIdiot(game)?.seat ?? null,
          );
          return decideIdiot(game, board, command.isRevealed);
        });
    }
  }

  #getPrinceSeat(game: DualGame): number | null {
    return game.prince.offer === 'open'
      ? (getPrinceCard(game)?.seat ?? null)
      : null;
  }

  /** Refuses alike whether somebody else may act or nobody can. */
  #requireSeat(state: RoomState, playerId: string, seat: number | null) {
    if (getPlayer(state, playerId).seatNumber !== seat) {
      throw new RoomError('NOT_YOUR_TURN');
    }
  }

  #applyHostCommand(state: RoomState, command: HostCommand): RoomState {
    switch (command.type) {
      case 'relocatePlayer':
        return relocatePlayer(state, command.playerId, command.seatNumber);
      case 'removePlayer':
        return removePlayer(state, command.playerId);
      case 'fillDemoPlayers':
        return this.#fillDemoPlayers(state);
      case 'lockRoster':
        return lockRoster(state);
      case 'unlockRoster':
        return unlockRoster(state);
      case 'dealRoles':
        return dealRoles(state, this.#random);
      case 'closeRoom':
        return closeRoom(state);
      case 'startGame':
        return startGame(state);
      case 'setNightAction':
        return changeGameAsHost(state, (game, board) =>
          setHostAction(game, board, command.stepId, command.action),
        );
      case 'submitOwnAction':
        return changeGameAsHost(state, (game, board) =>
          submitPlayerAction(game, board, {
            seat: HOST_SEAT,
            stepId: command.stepId,
            action: command.action,
          }),
        );
      case 'confirmWolfProposal':
        return changeGameAsHost(state, confirmWolfProposal);
      case 'advanceNight':
        return changeGameAsHost(state, (game, board) =>
          advanceNight(game, board, command.stepId, command.passIfMissing),
        );
      case 'previousNightStep':
        return changeGameAsHost(state, returnToPreviousStep);
      case 'settleNight':
        return changeGameAsHost(state, settleNight);
      case 'continueAfterCandidate':
        return changeGameAsHost(state, continueAfterCandidate);
      case 'closeSettlement':
        return changeGameAsHost(state, closeSettlement);
      case 'continueDay':
        return changeGameAsHost(state, (game, board) =>
          continueDay(game, board, command.step, command.passIfMissing),
        );
      case 'setShot':
        return changeGameAsHost(state, (game, board) =>
          decideShot(game, board, command.targetSeat),
        );
      case 'setPrince':
        return changeGameAsHost(state, (game) =>
          decidePrince(game, command.isUsed),
        );
      case 'setIdiot':
        return changeGameAsHost(state, (game, board) =>
          decideIdiot(game, board, command.isRevealed),
        );
      case 'setBallot':
        return changeGameAsHost(state, (game) => castVoteAsHost(game, command));
      case 'continueElection':
        return changeGameAsHost(state, (game, board) =>
          continueElection(game, board, command.step, command.passIfMissing),
        );
      case 'setCandidacy':
        return changeGameAsHost(state, (game) =>
          setCandidacyAsHost(game, command),
        );
      case 'setBadge':
        return changeGameAsHost(state, (game, board) =>
          decideBadge(game, board, command.targetSeat),
        );
      case 'setSelfDestruct':
        return changeGameAsHost(state, (game, board) =>
          selfDestruct(game, board, command.seat, command.pointedSeat),
        );
      case 'correctSheriff':
        return changeGameAsHost(state, (game, board) =>
          correctSheriff(game, board, command.seat),
        );
      case 'correctCard':
        return changeGameAsHost(state, (game, board) =>
          correctCard(game, board, command.cardKey, {
            roleId: command.roleId,
            status: command.status,
            allowsSkill: command.allowsSkill,
          }),
        );
      case 'undoGame':
        return undoGame(state);
      case 'endGame':
        return changeGameAsHost(state, (game) =>
          endGame(game, command.outcome),
        );
    }
  }

  #fillDemoPlayers(state: RoomState): RoomState {
    if (this.#demoNicknames.length === 0) {
      throw new RoomError('DEMO_PLAYERS_DISABLED');
    }

    const capacity = getPlayerSeats(state.board).length;
    let filled = state;
    do {
      const nickname =
        this.#demoNicknames[filled.players.length % this.#demoNicknames.length];
      filled = addPlayer(filled, {
        id: this.#random.token(),
        nickname: nickname as string,
        isDemo: true,
      });
    } while (filled.players.length < capacity);
    return filled;
  }

  /**
   * Includes the private turn in the comparison, so that a wolf hears about a
   * teammate's choice, but the number itself says nothing about anyone else.
   */
  #playerView(record: RoomRecord, playerId: string): PlayerRoomView {
    const view = toPlayerRoomView(record.state, playerId);
    const content = JSON.stringify([
      view,
      toPlayerTurn(record.state, playerId),
    ]);
    const previous = record.seen.get(playerId);
    const revision =
      previous === undefined
        ? 1
        : previous.revision + (previous.content === content ? 0 : 1);
    record.seen.set(playerId, { content, revision });
    return { ...view, revision };
  }

  #hostView(state: RoomState): HostRoomView {
    return toHostRoomView(state, this.#setup, {
      demoPlayersEnabled: this.#demoNicknames.length > 0,
    });
  }

  #requireSession(credential: string): Session & { record: RoomRecord } {
    const session = this.#sessions.get(credential);
    if (!session) throw new RoomError('SESSION_INVALID');
    if (session.endedReason) throw new RoomError(session.endedReason);

    const record = this.#rooms.get(session.roomId);
    if (!record || this.#isExpired(record.state)) {
      throw new RoomError('SESSION_INVALID');
    }
    if (record.state.phase === 'closed') throw new RoomError('ROOM_CLOSED');
    return { ...session, record };
  }

  #requireHost(credential: string): RoomRecord {
    const { record, playerId } = this.#requireSession(credential);
    if (playerId !== null) throw new RoomError('SESSION_INVALID');
    return record;
  }

  #requirePlayer(credential: string): { record: RoomRecord; playerId: string } {
    const { record, playerId } = this.#requireSession(credential);
    if (playerId === null) throw new RoomError('SESSION_INVALID');
    return { record, playerId };
  }

  #requireSameCommand(record: CommandRecord, fingerprint: string) {
    if (record.fingerprint !== fingerprint) {
      throw new RoomError('IDEMPOTENCY_KEY_REUSED');
    }
  }

  #endPlayerSession(roomId: string, playerId: string) {
    this.#sessions.forEach((session) => {
      if (session.roomId === roomId && session.playerId === playerId) {
        session.endedReason = 'PLAYER_REMOVED';
      }
    });
  }

  /** Six digits are easy to guess, so wrong codes are limited per client. */
  #findRoomByCode(code: string, clientId: string): RoomRecord {
    const now = this.#clock();
    const previous = this.#failedLookups.get(clientId);
    const attempts =
      previous && now - previous.startedAt < FAILED_LOOKUP_WINDOW_MS
        ? previous
        : { count: 0, startedAt: now };
    if (attempts.count >= MAX_FAILED_LOOKUPS) {
      throw new RoomError('TOO_MANY_ATTEMPTS');
    }

    const record = [...this.#rooms.values()].find(
      ({ state }) =>
        state.code === code &&
        state.phase !== 'closed' &&
        !this.#isExpired(state),
    );
    if (record) return record;

    this.#failedLookups.forEach((entry, id) => {
      if (now - entry.startedAt >= FAILED_LOOKUP_WINDOW_MS) {
        this.#failedLookups.delete(id);
      }
    });
    this.#failedLookups.set(clientId, {
      ...attempts,
      count: attempts.count + 1,
    });
    throw new RoomError('ROOM_NOT_FOUND');
  }

  #createRoomCode(): string {
    const used = new Set(
      [...this.#rooms.values()].map(({ state }) => state.code),
    );
    let code: string;
    do {
      code = String(this.#random.integer(ROOM_CODE_SPACE)).padStart(6, '0');
    } while (used.has(code));
    return code;
  }

  #isExpired(state: RoomState): boolean {
    return this.#clock() >= state.expiresAt;
  }

  #dropExpiredRooms() {
    this.#dropRooms((state) => this.#isExpired(state));
  }

  #dropClosedRooms() {
    this.#dropRooms((state) => state.phase === 'closed');
  }

  #dropRooms(shouldDrop: (state: RoomState) => boolean) {
    this.#rooms.forEach(({ state }, roomId) => {
      if (shouldDrop(state)) this.#rooms.delete(roomId);
    });
    this.#sessions.forEach((session, credential) => {
      if (!this.#rooms.has(session.roomId)) this.#sessions.delete(credential);
    });
    this.#createdRooms.forEach((record, key) => {
      if (!this.#sessions.has(record.credential as string)) {
        this.#createdRooms.delete(key);
      }
    });
  }
}
