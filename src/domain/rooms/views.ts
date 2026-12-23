import {
  belongsToWerewolves,
  getDualCard,
  getDualCardGroup,
  type DualHandState,
} from '../dual/hands';
import {
  getActiveCard,
  getCardGroup,
  getCurrentStepId,
  getGoldBabySeats,
  getSeats,
  getStepActors,
  getStepPanel,
  getVictory,
  HOST_SEAT,
  inspect,
  isSeatOut,
  type DualGame,
  type GameCard,
  type NightAction,
} from '../dual/game';
import { EXTRA_DUAL_ROLES, FIRST_DUAL_BOARD } from '../dual/first-board';
import { getNightStep, getNightStepIds } from '../dual/night-steps';
import type {
  DualBoardConfiguration,
  HostConfigurationSetup,
  RoleCatalogEntry,
} from './board';
import { RoomError } from './errors';
import type {
  HostCardEntry,
  HostGameStep,
  HostGameView,
  HostIdentities,
  HostRoomView,
  InspectionResult,
  PlayerGameView,
  PlayerRoomView,
  PlayerTurn,
  PrivateCard,
  PrivateHand,
  PrivateIdentity,
  WolfChoice,
} from './gateway';
import {
  getGame,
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
): Omit<PlayerRoomView, 'revision'> {
  const player = getPlayer(room, playerId);
  const playerSeats = getPlayerSeats(room.board);
  return {
    code: room.code,
    phase: room.phase,
    game: toPlayerGameView(room, player.seatNumber),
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

function toPrivateHand(
  room: RoomState,
  hand: DualHandState,
  seat: number,
): PrivateHand {
  // From the first night on the table decides: the host may repair a card.
  const cards = room.game?.cards.filter((card) => card.seat === seat);
  const [upper, lower] = cards ?? [];
  if (upper && lower) {
    const cardIds = [upper.roleId, lower.roleId] as const;
    const isGold = isGoldBabyHand(room, { ...hand, cardIds });
    return {
      mode: 'dual',
      cards: [
        toPrivateCard(room, upper.roleId),
        toPrivateCard(room, lower.roleId),
      ],
      upperIndex: 0,
      isConfirmed: true,
      statuses: [upper.status, lower.status],
      belongsToWerewolves: belongsToWerewolves(cardIds),
      goldBabyNotice: !isGold
        ? 'none'
        : hand.hasAcknowledgedGoldBaby
          ? 'acknowledged'
          : 'pending',
    };
  }

  return {
    mode: 'dual',
    statuses: null,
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
    return toPrivateHand(
      room,
      getHand(room, playerId),
      getPlayer(room, playerId).seatNumber,
    );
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

/** Never says who can act now, or whether anyone can. */
function toPlayerGameView(
  room: RoomState,
  seat: number,
): PlayerGameView | null {
  if (!room.game || room.board.mode !== 'dual') return null;
  const { game, board } = getGame(room);
  const stepId = getCurrentStepId(game, board);
  const stepIds = getNightStepIds(game.round, board);

  return {
    round: game.round,
    stage: game.stage,
    step: stepId
      ? {
          number: game.stepIndex + 1,
          total: stepIds.length,
          actorName: getNightStep(stepId).actorName,
        }
      : null,
    seats: getSeats(game).map((seatNumber) => ({
      seatNumber,
      nickname:
        seatNumber === HOST_SEAT
          ? '上帝'
          : (room.players.find((other) => other.seatNumber === seatNumber)
              ?.nickname ?? ''),
      isOut: isSeatOut(game, seatNumber),
    })),
    announcement: game.announcement,
    outcome: game.outcome,
    turn:
      !stepId || !getStepActors(game, stepId).some((card) => card.seat === seat)
        ? 'none'
        : game.actions[stepId]
          ? 'done'
          : 'open',
  };
}

function toWolfChoices(game: DualGame): WolfChoice[] {
  return getStepActors(game, 'wolf-team').map((card) => ({
    seat: card.seat,
    hasChosen: card.key in game.wolfChoices,
    target: game.wolfChoices[card.key] ?? null,
  }));
}

function toInspection(
  game: DualGame,
  board: DualBoardConfiguration,
  action: NightAction | null,
): InspectionResult | null {
  if (action?.kind !== 'target' || action.seat === null) return null;
  const result = inspect(game, board, action.seat);
  if (!result) return null;
  if (result.kind === 'role') {
    return {
      seat: action.seat,
      kind: 'role',
      roleName: getDualCard(result.roleId).name,
    };
  }
  return result.kind === 'camp'
    ? { seat: action.seat, kind: 'camp', camp: result.camp }
    : { seat: action.seat, kind: 'unknown-role' };
}

export function toPlayerTurn(
  room: RoomState,
  playerId: string,
): PlayerTurn | null {
  if (!room.game || room.board.mode !== 'dual') return null;
  const { game, board } = getGame(room);
  const seat = getPlayer(room, playerId).seatNumber;
  const stepId = getCurrentStepId(game, board);
  const card = getActiveCard(game, seat);
  if (
    !stepId ||
    !card ||
    !getStepActors(game, stepId).some((actor) => actor.key === card.key)
  ) {
    return null;
  }

  const action = game.actions[stepId]?.action ?? null;
  const wolves = stepId === 'wolf-team' ? toWolfChoices(game) : [];
  return {
    stepId,
    actorName: getNightStep(stepId).actorName,
    cardName: getDualCard(card.roleId).name,
    panel: getStepPanel(game, board, stepId),
    action,
    teammates: wolves.filter((wolf) => wolf.seat !== seat),
    ownChoice: wolves.find((wolf) => wolf.seat === seat) ?? null,
    inspection: stepId === 'seer' ? toInspection(game, board, action) : null,
  };
}

function getAbsence(
  game: DualGame,
  roleIds: readonly string[],
): HostGameStep['absence'] {
  const cards = game.cards.filter((card) => roleIds.includes(card.roleId));
  if (cards.some((card) => card.status === 'active')) return null;
  return cards.some((card) => card.status === 'dormant') ? 'dormant' : 'dead';
}

export function toHostGameView(room: RoomState): HostGameView {
  const { game, board } = getGame(room);
  const toCard = (card: GameCard) => ({
    key: card.key,
    seat: card.seat,
    slot: card.slot,
    roleId: card.roleId,
    name: getDualCard(card.roleId).name,
    group: getCardGroup(card, board),
    status: card.status,
    resources: card.resources,
    learnedRoleName: card.learnedRoleId
      ? getDualCard(card.learnedRoleId).name
      : null,
  });

  return {
    round: game.round,
    stage: game.stage,
    stepIndex: game.stepIndex,
    steps: getNightStepIds(game.round, board).map((stepId) => {
      const step = getNightStep(stepId);
      const recorded = game.actions[stepId];
      return {
        id: stepId,
        actorName: step.actorName,
        line: step.line,
        actors: getStepActors(game, stepId).map(({ key, seat }) => ({
          key,
          seat,
        })),
        absence: getAbsence(game, step.roleIds),
        panel: getStepPanel(game, board, stepId),
        action: recorded?.action ?? null,
        by: recorded?.by ?? null,
        wolfChoices: stepId === 'wolf-team' ? toWolfChoices(game) : [],
        inspection:
          stepId === 'seer'
            ? toInspection(game, board, recorded?.action ?? null)
            : null,
      };
    }),
    cards: game.cards.map(toCard),
    goldBabySeats: getGoldBabySeats(game, board),
    roleChoices: [...FIRST_DUAL_BOARD.roles, ...EXTRA_DUAL_ROLES].map(
      ({ id, name }) => ({ id, name }),
    ),
    settlement: game.window,
    announcement: game.announcement,
    cursedSeat: game.cursedSeat,
    delayedDeaths: game.delayedDeaths,
    pendingShotKeys: game.pendingShotKeys,
    victory: getVictory(game, board),
    decisiveWinner: game.decisiveWinner,
    outcome: game.outcome,
    canUndo: room.gameHistory.length > 0,
    log: game.log,
  };
}
