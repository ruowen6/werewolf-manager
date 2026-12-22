import {
  findBoardProblem,
  type BoardConfiguration,
  type HostConfigurationSetup,
} from '../domain/rooms/board';
import type { RandomSource } from '../domain/rooms/dealing';
import { RoomError, type RoomErrorCode } from '../domain/rooms/errors';
import type {
  HostCommand,
  HostIdentities,
  HostRoomView,
  JoinRoomInput,
  PlayerCommand,
  PlayerRoomView,
  PrivateHand,
  PrivateIdentity,
} from '../domain/rooms/gateway';
import {
  acknowledgeGoldBaby,
  addPlayer,
  closeRoom,
  confirmHand,
  dealRoles,
  getPlayerSeats,
  lockRoster,
  markIdentityViewed,
  openRoom,
  relocatePlayer,
  removePlayer,
  reopenHand,
  takeSeat,
  unlockRoster,
  type RoomState,
} from '../domain/rooms/room';
import {
  toHostIdentities,
  toHostRoomView,
  toPlayerRoomView,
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

interface Session {
  roomId: string;
  playerId: string | null;
  endedReason?: RoomErrorCode;
}

interface CommandRecord {
  fingerprint: string;
  credential?: string;
}

interface RoomRecord {
  state: RoomState;
  commands: Map<string, CommandRecord>;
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
    this.#rooms.set(state.id, { state, commands: new Map() });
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
    if (options.expectedVersion !== record.state.version) {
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
    return { credential, room: toPlayerRoomView(record.state, playerId) };
  }

  getPlayerRoom(credential: string): PlayerRoomView {
    const { record, playerId } = this.#requirePlayer(credential);
    return toPlayerRoomView(record.state, playerId);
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
    return toPlayerRoomView(record.state, playerId);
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
