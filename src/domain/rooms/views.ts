import {
  belongsToWerewolves,
  getDualCard,
  getDualCardGroup,
  type DualHandState,
} from '../dual/hands';
import {
  getBadgeOptions,
  getExiledIdiot,
  getPrinceCard,
  getPublicStage,
  getShotOptions,
  getVoteCandidates,
  getVoters,
  needsBadgeDecision,
} from '../dual/day';
import {
  canAnybodyVote,
  getCandidates,
  getElectionSeats,
  getElectionVoters,
  getPointOptions,
  maySelfDestruct,
} from '../dual/election';
import {
  getActiveCard,
  getCard,
  getCardGroup,
  getCurrentStepId,
  getGoldBabySeats,
  getSeats,
  getStepActors,
  getStepPanel,
  getVictory,
  hasSheriffRule,
  HOST_SEAT,
  inspect,
  isElectionNext,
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
  PlayerElectionView,
  PlayerGameView,
  PlayerRoomView,
  PlayerTurn,
  PlayerVoteView,
  PrivateCard,
  PrivateHand,
  PrivateIdentity,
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

function toPlayerVote(game: DualGame, seat: number): PlayerVoteView | null {
  const stage = getPublicStage(game);
  const purpose =
    stage === 'vote' ? 'exile' : stage === 'election-vote' ? 'sheriff' : null;
  const vote = purpose === 'sheriff' ? game.election : game.vote;
  if (!vote || !purpose) return null;
  const isExile = purpose === 'exile';
  const voters = isExile ? getVoters(game) : getElectionVoters(game);
  return {
    id: game.voteNumber,
    purpose,
    stage: vote.stage,
    candidates: isExile ? getVoteCandidates(game) : getCandidates(game),
    votedCount: voters.filter((voter) => voter in vote.ballots).length,
    voterCount: voters.length,
    canVote: voters.includes(seat),
    hasVoted: seat in vote.ballots,
    ownTarget: vote.ballots[seat] ?? null,
  };
}

function toPlayerElection(
  game: DualGame,
  seat: number,
): PlayerElectionView | null {
  const { election } = game;
  if (!election || game.stage !== 'election') return null;
  const seats = getElectionSeats(game);
  const candidates = getCandidates(game);
  const isSignUp = election.step === 'sign-up';
  return {
    step: election.step,
    stage: election.stage,
    candidates: isSignUp ? [] : candidates,
    withdrawnSeats: isSignUp ? [] : election.withdrawnSeats,
    answeredCount: seats.filter((other) => other in election.signUps).length,
    answerCount: seats.length,
    canSignUp:
      isSignUp &&
      seats.includes(seat) &&
      !election.withdrawnSeats.includes(seat),
    ownAnswer: election.signUps[seat] ?? null,
    canWithdraw:
      election.step === 'speeches' &&
      election.stage === 'first' &&
      candidates.includes(seat),
    // While people still answer, this would give their choices away.
    canAnybodyVote: isSignUp || canAnybodyVote(game),
  };
}

function getTurnState(
  game: DualGame,
  board: DualBoardConfiguration,
  seat: number,
): PlayerGameView['turn'] {
  const stepId = getCurrentStepId(game, board);
  if (stepId) {
    if (!getStepActors(game, stepId).some((card) => card.seat === seat)) {
      return 'none';
    }
    return game.actions[stepId] ? 'done' : 'open';
  }
  if (game.stage === 'shooting' && game.shooterKey) {
    return getCard(game, game.shooterKey).seat === seat ? 'open' : 'none';
  }
  if (game.stage === 'badge' && game.sheriffKey) {
    return getCard(game, game.sheriffKey).seat === seat ? 'open' : 'none';
  }
  if (getExiledIdiot(game)?.seat === seat) return 'open';
  if (
    game.stage === 'day' &&
    game.dayStep === 'vote-result' &&
    game.prince.offer &&
    getPrinceCard(game)?.seat === seat
  ) {
    return game.prince.offer === 'open' ? 'open' : 'done';
  }
  return 'none';
}

/** Never says who can act now, or whether anyone can. */
function toPlayerGameView(
  room: RoomState,
  seat: number,
): PlayerGameView | null {
  if (!room.game || room.board.mode !== 'dual') return null;
  const { game, board } = getGame(room);
  const stepId = getCurrentStepId(game, board);

  return {
    round: game.round,
    stage: getPublicStage(game),
    step: stepId
      ? {
          number: game.stepIndex + 1,
          total: getNightStepIds(game.round, board).length,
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
    news: game.news,
    vote: toPlayerVote(game, seat),
    election: toPlayerElection(game, seat),
    // Even if that card is dead by now: losing it here would announce it.
    sheriffSeat: game.sheriffKey ? getCard(game, game.sheriffKey).seat : null,
    outcome: game.outcome,
    turn: getTurnState(game, board, seat),
    selfDestruct: maySelfDestruct(game, seat)
      ? { seats: getPointOptions(game, seat) }
      : null,
  };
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
  if (getTurnState(game, board, seat) === 'none') return null;

  if (game.stage === 'shooting' && game.shooterKey) {
    return {
      kind: 'shot',
      cardName: getDualCard(getCard(game, game.shooterKey).roleId).name,
      seats: getShotOptions(game),
    };
  }
  if (game.stage === 'badge' && game.sheriffKey) {
    return {
      kind: 'badge',
      cardName: getDualCard(getCard(game, game.sheriffKey).roleId).name,
      seats: getBadgeOptions(game, board),
    };
  }
  const card = getActiveCard(game, seat);
  if (!card) return null;
  const cardName = getDualCard(card.roleId).name;
  if (game.stage === 'day') {
    return game.dayStep === 'idiot'
      ? { kind: 'idiot', cardName }
      : {
          kind: 'prince',
          cardName,
          isDeclined: game.prince.offer === 'declined',
        };
  }

  const stepId = getCurrentStepId(game, board);
  if (!stepId) return null;
  const action = game.actions[stepId]?.action ?? null;
  const isWolfTeam = stepId === 'wolf-team';
  const panel = getStepPanel(game, board, stepId);
  // A hidden wolf without the knife must not learn it.
  const choosesAttack = panel.kind === 'target' && panel.purpose === 'attack';
  return {
    kind: 'night',
    stepId,
    actorName: getNightStep(stepId).actorName,
    cardName,
    panel,
    action,
    teammates: isWolfTeam
      ? getStepActors(game, stepId)
          .map((actor) => actor.seat)
          .filter((other) => other !== seat)
      : [],
    wolfProposal: isWolfTeam ? game.wolfProposal : null,
    pointedAttack: choosesAttack ? game.pointedAttack : null,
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
  const princeCard = getPrinceCard(game);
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
    version: room.version,
    round: game.round,
    stage: game.stage,
    dayStep: game.dayStep,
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
        wolfProposal: stepId === 'wolf-team' ? game.wolfProposal : null,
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
    heldNightRounds: game.heldNights.map((night) => night.round),
    hasSheriffRule: hasSheriffRule(board),
    isElectionNext: isElectionNext(game, board),
    election: game.election
      ? {
          ...game.election,
          seats: getElectionSeats(game),
          candidates: getCandidates(game),
          voters: getElectionVoters(game),
        }
      : null,
    sheriff: game.sheriffKey
      ? {
          key: game.sheriffKey,
          seat: getCard(game, game.sheriffKey).seat,
          isDying: needsBadgeDecision(game),
        }
      : null,
    badge:
      game.stage === 'badge' && game.sheriffKey
        ? { key: game.sheriffKey, seats: getBadgeOptions(game, board) }
        : null,
    voteId: game.voteNumber,
    selfDestructs: getSeats(game)
      .filter((seat) => maySelfDestruct(game, seat))
      .map((seat) => ({ seat, seats: getPointOptions(game, seat) })),
    pointedAttack: game.pointedAttack,
    shooter:
      game.stage === 'shooting' && game.shooterKey
        ? { key: game.shooterKey, seats: getShotOptions(game) }
        : null,
    vote: game.vote
      ? {
          ...game.vote,
          voters: getVoters(game),
          candidates: getVoteCandidates(game),
        }
      : null,
    prince:
      princeCard && game.prince.offer && game.dayStep === 'vote-result'
        ? { key: princeCard.key, offer: game.prince.offer }
        : null,
    idiotKey: getExiledIdiot(game)?.key ?? null,
    armedBomb: game.armedBomb,
    news: game.news,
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
