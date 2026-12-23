import { FIRST_DUAL_BOARD } from '../dual/first-board';
import { createGame, type DualGame } from '../dual/game';
import {
  dealDualHands,
  isGoldBaby,
  type DualDeal,
  type DualHandState,
  type HandIndex,
} from '../dual/hands';
import {
  countRoles,
  type BoardConfiguration,
  type DualBoardConfiguration,
} from './board';
import { buildDeck, shuffle, type RandomSource } from './dealing';
import { RoomError } from './errors';

export const MAX_NICKNAME_LENGTH = 12;

/**
 * `lobby` accepts joins and seat changes, `locked` freezes the roster but can be
 * undone, and `dealt` is final for this room. With two cards each, players put
 * theirs in order while `dealt`; once all have confirmed it becomes `arranged`,
 * and `playing` when the host starts the first night.
 */
export type RoomPhase =
  'lobby' | 'locked' | 'dealt' | 'arranged' | 'playing' | 'closed';

/** How many of the host's steps can be taken back. */
export const MAX_UNDO_STEPS = 60;

export type Deal =
  | { mode: 'single'; roles: Readonly<Record<string, string>> }
  | ({ mode: 'dual' } & DualDeal);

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
  /** Private: everyone's cards. Must never be sent to a player as a whole. */
  deal: Deal | null;
  game: DualGame | null;
  /** The game before each of the host's steps, oldest first. */
  gameHistory: readonly DualGame[];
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

/** Seats that joining players can take. In dual games the host has seat 1. */
export function getPlayerSeats(board: BoardConfiguration): number[] {
  const firstSeat = board.mode === 'dual' ? FIRST_DUAL_BOARD.hostSeat + 1 : 1;
  const seatCount =
    board.mode === 'dual'
      ? FIRST_DUAL_BOARD.participantCount - 1
      : board.playerCount;
  return Array.from({ length: seatCount }, (_, index) => firstSeat + index);
}

function requireSeat(room: RoomState, seatNumber: number) {
  if (!getPlayerSeats(room.board).includes(seatNumber)) {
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
  return getPlayerSeats(room.board).find(
    (seatNumber) => !taken.has(seatNumber),
  );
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
    deal: null,
    game: null,
    gameHistory: [],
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

  const seatNumbers = getPlayerSeats(room.board);
  const order = seatNumbers.map(
    (seat) => room.players.find((other) => other.seatNumber === seat)?.id,
  );
  order.splice(seatNumbers.indexOf(player.seatNumber), 1);
  order.splice(seatNumbers.indexOf(seatNumber), 0, playerId);

  return next(room, {
    players: room.players.map((other) => ({
      ...other,
      seatNumber: seatNumbers[order.indexOf(other.id)] as number,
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
  if (room.players.length !== getPlayerSeats(room.board).length) {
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
  if (room.board.mode === 'dual') {
    const deal = dealDualHands(
      room.players.map((player) => player.id),
      room.board,
      random,
    );
    // Demo players have nobody to choose for them; they keep the dealt order.
    const demoIds = room.players
      .filter((player) => player.isDemo)
      .map((player) => player.id);
    return withHands(room, {
      ...deal,
      hands: Object.fromEntries(
        Object.entries(deal.hands).map(([playerId, hand]) => [
          playerId,
          { ...hand, isConfirmed: demoIds.includes(playerId) },
        ]),
      ),
    });
  }

  if (countRoles(room.board.roleCounts) !== room.players.length) {
    throw new RoomError('INVALID_BOARD');
  }

  const deck = shuffle(buildDeck(room.board.roleCounts), random);
  return next(room, {
    phase: 'dealt',
    deal: {
      mode: 'single',
      roles: Object.fromEntries(
        room.players.map((player, index) => [player.id, deck[index] as string]),
      ),
    },
  });
}

function withHands(room: RoomState, deal: DualDeal): RoomState {
  const isEveryoneReady = Object.values(deal.hands).every(
    (hand) => hand.isConfirmed,
  );
  return next(room, {
    phase: isEveryoneReady ? 'arranged' : 'dealt',
    deal: { mode: 'dual', hostCardId: deal.hostCardId, hands: deal.hands },
  });
}

export function getHand(room: RoomState, playerId: string): DualHandState {
  const hand =
    room.deal?.mode === 'dual' ? room.deal.hands[playerId] : undefined;
  if (!hand) throw new RoomError('IDENTITY_NOT_READY');
  return hand;
}

function changeHand(
  room: RoomState,
  playerId: string,
  patch: Partial<DualHandState>,
): RoomState {
  requirePhase(room, 'dealt');
  const hand = getHand(room, playerId);
  const deal = room.deal as DualDeal;
  return withHands(room, {
    ...deal,
    hands: { ...deal.hands, [playerId]: { ...hand, ...patch } },
  });
}

/** Puts one of the two cards on top and confirms the order. */
export function confirmHand(
  room: RoomState,
  playerId: string,
  upperIndex: HandIndex,
): RoomState {
  return changeHand(room, playerId, { upperIndex, isConfirmed: true });
}

/** Possible until the last player has confirmed. */
export function reopenHand(room: RoomState, playerId: string): RoomState {
  return changeHand(room, playerId, { isConfirmed: false });
}

export function isGoldBabyHand(room: RoomState, hand: DualHandState): boolean {
  return room.board.mode === 'dual' && isGoldBaby(hand.cardIds, room.board);
}

/**
 * Deliberately keeps the version. Every player can see it change, so a change
 * without a visible reason would tell them that somebody is a gold baby.
 */
export function acknowledgeGoldBaby(
  room: RoomState,
  playerId: string,
): RoomState {
  const hand = getHand(room, playerId);
  if (!hand.isConfirmed || !isGoldBabyHand(room, hand)) {
    throw new RoomError('INVALID_PHASE');
  }
  const deal = room.deal as { mode: 'dual' } & DualDeal;
  return {
    ...room,
    deal: {
      ...deal,
      hands: {
        ...deal.hands,
        [playerId]: { ...hand, hasAcknowledgedGoldBaby: true },
      },
    },
  };
}

export function startGame(room: RoomState): RoomState {
  requirePhase(room, 'arranged');
  if (room.deal?.mode !== 'dual') throw new RoomError('INVALID_PHASE');
  return next(room, {
    phase: 'playing',
    game: createGame(
      room.deal,
      new Map(room.players.map((player) => [player.id, player.seatNumber])),
    ),
  });
}

export function getGame(room: RoomState): {
  game: DualGame;
  board: DualBoardConfiguration;
} {
  requirePhase(room, 'playing');
  if (!room.game || room.board.mode !== 'dual') {
    throw new RoomError('INVALID_PHASE');
  }
  return { game: room.game, board: room.board };
}

type GameChange = (game: DualGame, board: DualBoardConfiguration) => DualGame;

/** A step of the host. It can be taken back. */
export function changeGameAsHost(
  room: RoomState,
  change: GameChange,
): RoomState {
  const { game, board } = getGame(room);
  return next(room, {
    game: change(game, board),
    gameHistory: [...room.gameHistory, game].slice(-MAX_UNDO_STEPS),
  });
}

/** A player's choice belongs to the step it was made in, not to the history. */
export function changeGameAsPlayer(
  room: RoomState,
  change: GameChange,
): RoomState {
  const { game, board } = getGame(room);
  return next(room, { game: change(game, board) });
}

export function undoGame(room: RoomState): RoomState {
  getGame(room);
  const previous = room.gameHistory.at(-1);
  if (!previous) throw new RoomError('NOTHING_TO_UNDO');
  return next(room, {
    game: previous,
    gameHistory: room.gameHistory.slice(0, -1),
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
  return next(room, {
    phase: 'closed',
    deal: null,
    game: null,
    gameHistory: [],
  });
}
