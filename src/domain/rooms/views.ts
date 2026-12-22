import {
  belongsToWerewolves,
  getDualCard,
  getDualCardGroup,
  type DualHandState,
} from '../dual/hands';
import type { HostConfigurationSetup, RoleCatalogEntry } from './board';
import { RoomError } from './errors';
import type {
  HostCardEntry,
  HostIdentities,
  HostRoomView,
  PlayerRoomView,
  PrivateCard,
  PrivateHand,
  PrivateIdentity,
} from './gateway';
import {
  getHand,
  getPlayer,
  getPlayerSeats,
  isGoldBabyHand,
  type RoomState,
} from './room';

const FACTION_LABELS = {
  villager: '好人阵营 · 村民',
  god: '好人阵营 · 神职',
  werewolf: '狼人阵营',
} as const;

const DUAL_GROUP_LABELS = {
  villager: '好人 · 平民牌',
  god: '好人 · 神职牌',
  werewolf: '狼人牌',
} as const;

function hasConfirmedHand(room: RoomState, playerId: string): boolean {
  return (
    room.deal?.mode === 'dual' &&
    room.deal.hands[playerId]?.isConfirmed === true
  );
}

/**
 * The host view is polled while the phone lies on the table, so it says whether
 * roles were dealt but never which ones. Those are fetched on request.
 */
export function toHostRoomView(
  room: RoomState,
  setup: HostConfigurationSetup,
  options: { demoPlayersEnabled: boolean },
): HostRoomView {
  const { board } = room;
  const playerSeats = getPlayerSeats(board);
  const catalog = board.mode === 'dual' ? setup.dual.roles : setup.roles;

  return {
    code: room.code,
    phase: room.phase,
    version: room.version,
    demoPlayersEnabled: options.demoPlayersEnabled,
    configuration: {
      mode: board.mode,
      playerCount: playerSeats.length,
      playerSeats,
      roles: catalog.flatMap((role) => {
        const count =
          board.mode === 'dual'
            ? role.defaultCount
            : (board.roleCounts[role.id] ?? 0);
        return count > 0
          ? [
              {
                roleId: role.id,
                name: role.name,
                group:
                  board.mode === 'dual'
                    ? getDualCardGroup(role.id, board)
                    : role.group,
                symbol: role.symbol,
                summary: role.summary,
                description: role.description,
                count,
              },
            ]
          : [];
      }),
    },
    players: [...room.players]
      .sort((first, second) => first.seatNumber - second.seatNumber)
      .map((player) => ({
        id: player.id,
        nickname: player.nickname,
        seatNumber: player.seatNumber,
        isDemo: player.isDemo,
        hasViewedIdentity: player.hasViewedIdentity,
        hasConfirmedHand: hasConfirmedHand(room, player.id),
      })),
  };
}

/**
 * Built field by field on purpose: a player learns which seats are taken, not
 * who sits there, and nothing about roles, not even their own.
 */
export function toPlayerRoomView(
  room: RoomState,
  playerId: string,
): PlayerRoomView {
  const player = getPlayer(room, playerId);
  const playerSeats = getPlayerSeats(room.board);
  return {
    code: room.code,
    phase: room.phase,
    version: room.version,
    mode: room.board.mode,
    playerCount: playerSeats.length,
    playerSeats,
    joinedCount: room.players.length,
    confirmedCount: room.players.filter((other) =>
      hasConfirmedHand(room, other.id),
    ).length,
    hasConfirmedHand: hasConfirmedHand(room, playerId),
    occupiedSeats: room.players
      .map((other) => other.seatNumber)
      .sort((first, second) => first - second),
    player: {
      id: player.id,
      nickname: player.nickname,
      seatNumber: player.seatNumber,
    },
  };
}

function getAssignedRole(
  room: RoomState,
  playerId: string,
  setup: HostConfigurationSetup,
): RoleCatalogEntry {
  const roleId =
    room.deal?.mode === 'single' ? room.deal.roles[playerId] : undefined;
  const role = setup.roles.find((candidate) => candidate.id === roleId);
  if (!role) throw new RoomError('IDENTITY_NOT_READY');
  return role;
}

function toPrivateCard(room: RoomState, cardId: string): PrivateCard {
  const card = getDualCard(cardId);
  const group =
    room.board.mode === 'dual'
      ? getDualCardGroup(cardId, room.board)
      : card.group;
  return {
    name: card.name,
    factionLabel: DUAL_GROUP_LABELS[group],
    summary: card.summary,
    description: card.description,
  };
}

function toPrivateHand(room: RoomState, hand: DualHandState): PrivateHand {
  return {
    mode: 'dual',
    cards: [
      toPrivateCard(room, hand.cardIds[0]),
      toPrivateCard(room, hand.cardIds[1]),
    ],
    upperIndex: hand.upperIndex,
    isConfirmed: hand.isConfirmed,
    belongsToWerewolves: belongsToWerewolves(hand.cardIds),
    goldBabyNotice:
      !hand.isConfirmed || !isGoldBabyHand(room, hand)
        ? 'none'
        : hand.hasAcknowledgedGoldBaby
          ? 'acknowledged'
          : 'pending',
  };
}

export function toPrivateIdentity(
  room: RoomState,
  playerId: string,
  setup: HostConfigurationSetup,
): PrivateIdentity | PrivateHand {
  if (room.board.mode === 'dual') {
    return toPrivateHand(room, getHand(room, playerId));
  }

  const role = getAssignedRole(room, playerId, setup);
  return {
    mode: 'single',
    name: role.name,
    factionLabel: FACTION_LABELS[role.group],
    skillSummary: role.summary,
    publicNotes: ['正式规则仍在定稿，技能细节以上帝现场说明为准。'],
  };
}

export function toHostIdentities(
  room: RoomState,
  setup: HostConfigurationSetup,
): HostIdentities {
  const players = [...room.players].sort(
    (first, second) => first.seatNumber - second.seatNumber,
  );
  const { board, deal } = room;

  if (board.mode === 'dual') {
    if (deal?.mode !== 'dual') throw new RoomError('IDENTITY_NOT_READY');
    const toCard = (cardId: string): HostCardEntry => ({
      name: getDualCard(cardId).name,
      group: getDualCardGroup(cardId, board),
    });
    return {
      mode: 'dual',
      hostSeat: setup.dual.hostSeat,
      hostCard: toCard(deal.hostCardId),
      entries: players.map((player) => {
        const hand = getHand(room, player.id);
        return {
          playerId: player.id,
          nickname: player.nickname,
          seatNumber: player.seatNumber,
          upper: toCard(hand.cardIds[hand.upperIndex]),
          lower: toCard(hand.cardIds[hand.upperIndex === 0 ? 1 : 0]),
          isConfirmed: hand.isConfirmed,
          isGoldBaby: isGoldBabyHand(room, hand),
        };
      }),
    };
  }

  return {
    mode: 'single',
    entries: players.map((player) => {
      const role = getAssignedRole(room, player.id, setup);
      return {
        playerId: player.id,
        nickname: player.nickname,
        seatNumber: player.seatNumber,
        roleName: role.name,
        group: role.group,
        factionLabel: FACTION_LABELS[role.group],
      };
    }),
  };
}
