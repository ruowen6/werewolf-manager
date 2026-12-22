import { countRoles, type BoardConfiguration } from './board';
import { buildDeck, shuffle, type RandomSource } from './dealing';
import { RoomError } from './errors';

export const MAX_NICKNAME_LENGTH = 12;

/**
 * `lobby` accepts joins and seat changes, `locked` freezes the roster but can be
 * undone, and `dealt` is final for this room.
 */
export type RoomPhase = 'lobby' | 'locked' | 'dealt' | 'closed';

export interface RoomPlayerState {
  id: string;
  nickname: string;
  seatNumber: number;
  isDemo: boolean;
  hasViewedIdentity: boolean;
}

export interface RoomState {
  id: string;
  code: string;
  phase: RoomPhase;
  version: number;
  board: BoardConfiguration;
  players: readonly RoomPlayerState[];
  /** Private: player ID to role ID. Must never be sent to a player as a whole. */
  assignments: Readonly<Record<string, string>> | null;
  expiresAt: number;
}

function next(room: RoomState, patch: Partial<RoomState>): RoomState {
  return { ...room, ...patch, version: room.version + 1 };
}

function requireLobby(room: RoomState) {
  if (room.phase === 'closed') throw new RoomError('ROOM_CLOSED');
  if (room.phase !== 'lobby') throw new RoomError('ROSTER_LOCKED');
}

function requirePhase(room: RoomState, phase: RoomPhase) {
  if (room.phase === 'closed') throw new RoomError('ROOM_CLOSED');
  if (room.phase !== phase) throw new RoomError('INVALID_PHASE');
}

function requireSeat(room: RoomState, seatNumber: number) {
  if (
    !Number.isInteger(seatNumber) ||
    seatNumber < 1 ||
    seatNumber > room.board.playerCount
  ) {
    throw new RoomError('INVALID_SEAT');
  }
}

export function getPlayer(room: RoomState, playerId: string): RoomPlayerState {
  const player = room.players.find((candidate) => candidate.id === playerId);
  if (!player) throw new RoomError('PLAYER_NOT_FOUND');
  return player;
}

export function normalizeNickname(nickname: string): string {
  const normalized = nickname.trim();
  if (
    !normalized ||
    normalized.length > MAX_NICKNAME_LENGTH ||
    /\p{Cc}/u.test(normalized)
  ) {
    throw new RoomError('INVALID_NICKNAME');
  }
  return normalized;
}

function findFreeSeat(room: RoomState): number | undefined {
  const taken = new Set(room.players.map((player) => player.seatNumber));
  return Array.from(
    { length: room.board.playerCount },
    (_, index) => index + 1,
  ).find((seatNumber) => !taken.has(seatNumber));
}

export function openRoom(input: {
  id: string;
  code: string;
  board: BoardConfiguration;
  expiresAt: number;
}): RoomState {
  return {
    ...input,
    phase: 'lobby',
    version: 1,
    players: [],
    assignments: null,
  };
}

/** New players receive the lowest free seat and may change it in the lobby. */
export function addPlayer(
  room: RoomState,
  input: { id: string; nickname: string; isDemo?: boolean },
): RoomState {
  requireLobby(room);
  const nickname = normalizeNickname(input.nickname);
  const seatNumber = findFreeSeat(room);
  if (seatNumber === undefined) throw new RoomError('ROOM_FULL');

  return next(room, {
    players: [
      ...room.players,
      {
        id: input.id,
        nickname,
        seatNumber,
        isDemo: input.isDemo ?? false,
        hasViewedIdentity: false,
      },
    ],
  });
}

function withSeat(
  room: RoomState,
  playerId: string,
  seatNumber: number,
): RoomState {
  return next(room, {
    players: room.players.map((player) =>
      player.id === playerId ? { ...player, seatNumber } : player,
    ),
  });
}

/** A player may only move to a free seat. */
export function takeSeat(
  room: RoomState,
  playerId: string,
  seatNumber: number,
): RoomState {
  requireLobby(room);
  requireSeat(room, seatNumber);
  const player = getPlayer(room, playerId);
  if (player.seatNumber === seatNumber) return room;
  if (room.players.some((other) => other.seatNumber === seatNumber)) {
    throw new RoomError('SEAT_TAKEN');
  }
  return withSeat(room, playerId, seatNumber);
}

/**
 * The host may move anyone. A free target changes only that player; an occupied
 * target reorders the seats in between, like dragging a row in the list.
 */
export function relocatePlayer(
  room: RoomState,
  playerId: string,
  seatNumber: number,
): RoomState {
  requireLobby(room);
  requireSeat(room, seatNumber);
  const player = getPlayer(room, playerId);
  if (player.seatNumber === seatNumber) return room;
  if (!room.players.some((other) => other.seatNumber === seatNumber)) {
    return withSeat(room, playerId, seatNumber);
  }

  const seats: (string | null)[] = Array.from(
    { length: room.board.playerCount },
    () => null,
  );
  room.players.forEach((other) => {
    seats[other.seatNumber - 1] = other.id;
  });
  seats.splice(player.seatNumber - 1, 1);
  seats.splice(seatNumber - 1, 0, playerId);

  return next(room, {
    players: room.players.map((other) => ({
      ...other,
      seatNumber: seats.indexOf(other.id) + 1,
    })),
  });
}

export function removePlayer(room: RoomState, playerId: string): RoomState {
  requireLobby(room);
  getPlayer(room, playerId);
  return next(room, {
    players: room.players.filter((player) => player.id !== playerId),
  });
}

export function lockRoster(room: RoomState): RoomState {
  requirePhase(room, 'lobby');
  if (room.players.length !== room.board.playerCount) {
    throw new RoomError('ROOM_NOT_FULL');
  }
  return next(room, { phase: 'locked' });
}

export function unlockRoster(room: RoomState): RoomState {
  requirePhase(room, 'locked');
  return next(room, { phase: 'lobby' });
}

export function dealRoles(room: RoomState, random: RandomSource): RoomState {
  requirePhase(room, 'locked');
  if (countRoles(room.board.roleCounts) !== room.players.length) {
    throw new RoomError('INVALID_BOARD');
  }

  const deck = shuffle(buildDeck(room.board.roleCounts), random);
  return next(room, {
    phase: 'dealt',
    assignments: Object.fromEntries(
      room.players.map((player, index) => [player.id, deck[index] as string]),
    ),
  });
}

export function markIdentityViewed(
  room: RoomState,
  playerId: string,
): RoomState {
  if (getPlayer(room, playerId).hasViewedIdentity) return room;
  return next(room, {
    players: room.players.map((player) =>
      player.id === playerId ? { ...player, hasViewedIdentity: true } : player,
    ),
  });
}

/** Closing also drops the identities so they do not outlive the game. */
export function closeRoom(room: RoomState): RoomState {
  if (room.phase === 'closed') throw new RoomError('ROOM_CLOSED');
  return next(room, { phase: 'closed', assignments: null });
}
