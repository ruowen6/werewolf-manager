import type { DualBoardConfiguration } from '../rooms/board';
import { RoomError } from '../rooms/errors';
import {
  SEER_RESULT_FIELD,
  WITCH_BOTH_POTIONS_FIELD,
  WITCH_FIRST_NIGHT_SELF_SAVE_FIELD,
  WITCH_LATER_SELF_SAVE_FIELD,
} from './first-board';
import {
  getDualCard,
  getDualCardGroup,
  isGoldBaby,
  type DualDeal,
} from './hands';
import { getNightStep, getNightStepIds, type NightStepId } from './night-steps';
import {
  continueSettlement,
  openSettlement,
  type Effect,
  type Outcome,
  type SettlementWindow,
  type VictoryDetector,
  type Winner,
} from './settlement';

export const HOST_SEAT = 1;

export type CardSlot = 'god' | 'upper' | 'lower';
export type CardStatus = 'dormant' | 'active' | 'dead';
export type ResourceId = 'antidote' | 'poison' | 'shot';

/** The card, not its holder, acts, owns resources, is targeted and dies. */
export interface GameCard {
  key: string;
  seat: number;
  slot: CardSlot;
  roleId: string;
  status: CardStatus;
  resources: Readonly<Partial<Record<ResourceId, number>>>;
  /** What an inspected hidden wolf is shown as. Never changes the card. */
  learnedRoleId: string | null;
}

export type NightAction =
  | { kind: 'target'; seat: number | null }
  | { kind: 'witch'; save: boolean; poisonSeat: number | null }
  | { kind: 'seen' };

export interface RecordedAction {
  action: NightAction;
  by: 'player' | 'host';
  /** The information it was based on; a correction may make it outdated. */
  basis: string;
}

export interface WolfProposal {
  target: number | null;
  bySeat: number;
}

export interface DelayedDeath {
  key: string;
  round: number;
}

export type GameLogEntry =
  | {
      type: 'action';
      round: number;
      stepId: NightStepId;
      actorKeys: readonly string[];
      action: NightAction | null;
      by: 'player' | 'host' | null;
      attackedSeat?: number | null;
      inspection?: Inspection | null;
    }
  | { type: 'effect'; round: number; effect: Effect }
  | { type: 'delayed'; round: number; key: string }
  | { type: 'candidate'; round: number; winner: Winner | 'draw' }
  | {
      type: 'announced';
      round: number;
      phase: 'night' | 'day';
      deadKeys: readonly string[];
    }
  | {
      type: 'corrected';
      round: number;
      key: string;
      before: { roleId: string; status: CardStatus };
      after: { roleId: string; status: CardStatus };
    }
  | { type: 'ended'; round: number; outcome: Outcome };

export interface Announcement {
  round: number;
  phase: 'night' | 'day';
  deadSeats: readonly number[];
  silencedSeat: number | null;
}

export interface DualGame {
  round: number;
  stage: 'night' | 'settling' | 'day' | 'over';
  /** Index into this night's steps. */
  stepIndex: number;
  cards: readonly GameCard[];
  actions: Readonly<Partial<Record<NightStepId, RecordedAction>>>;
  /** What the wolves have decided, until the host has checked it with them. */
  wolfProposal: WolfProposal | null;
  lastTargets: Readonly<Partial<Record<'elder' | 'crow', number | null>>>;
  cursedSeat: number | null;
  delayedDeaths: readonly DelayedDeath[];
  /** Cards that died by day vote. Set once voting exists. */
  lastExiledKey: string | null;
  /** Gun cards that may still shoot; their lower card waits. */
  pendingShotKeys: readonly string[];
  window: SettlementWindow | null;
  announcement: Announcement | null;
  /** The first victory condition reached. Later ones never replace it. */
  decisiveWinner: Winner | 'draw' | null;
  outcome: Outcome | null;
  log: readonly GameLogEntry[];
}

export interface SeatOption {
  seat: number;
  blockedBy: 'out' | 'last-night' | null;
}

export type StepPanel =
  | {
      kind: 'target';
      purpose: 'silence' | 'attack' | 'curse' | 'learn' | 'inspect';
      seats: readonly SeatOption[];
    }
  | {
      kind: 'witch';
      attackedSeat: number | null;
      hasPoison: boolean;
      saveBlockedBy: 'no-antidote' | 'no-attack' | 'self-save' | null;
      canUseBoth: boolean;
      seats: readonly SeatOption[];
    }
  | { kind: 'shot-status'; canShoot: boolean }
  | { kind: 'teammates'; seats: readonly number[] }
  | { kind: 'exile-result'; camp: Winner | null };

export type Inspection =
  | { kind: 'camp'; camp: Winner }
  | { kind: 'role'; roleId: string }
  | { kind: 'unknown-role'; camp: 'good' };

const RESOURCES: Record<string, GameCard['resources']> = {
  witch: { antidote: 1, poison: 1 },
  hunter: { shot: 1 },
  wolf_king: { shot: 1 },
};

const GUN_ROLES = ['hunter', 'wolf_king'];

export function cardKey(seat: number, slot: CardSlot): string {
  return `${seat}:${slot}`;
}

function createCard(
  seat: number,
  slot: CardSlot,
  roleId: string,
  status: CardStatus,
): GameCard {
  return {
    key: cardKey(seat, slot),
    seat,
    slot,
    roleId,
    status,
    resources: RESOURCES[roleId] ?? {},
    learnedRoleId: null,
  };
}

export function createGame(
  deal: DualDeal,
  seats: ReadonlyMap<string, number>,
): DualGame {
  return {
    round: 1,
    stage: 'night',
    stepIndex: 0,
    cards: [
      createCard(HOST_SEAT, 'god', deal.hostCardId, 'active'),
      ...Object.entries(deal.hands)
        .map(([playerId, hand]) => ({
          seat: seats.get(playerId) as number,
          hand,
        }))
        .sort((first, second) => first.seat - second.seat)
        .flatMap(({ seat, hand }) => [
          createCard(seat, 'upper', hand.cardIds[hand.upperIndex], 'active'),
          createCard(
            seat,
            'lower',
            hand.cardIds[hand.upperIndex === 0 ? 1 : 0],
            'dormant',
          ),
        ]),
    ],
    actions: {},
    wolfProposal: null,
    lastTargets: {},
    cursedSeat: null,
    delayedDeaths: [],
    lastExiledKey: null,
    pendingShotKeys: [],
    window: null,
    announcement: null,
    decisiveWinner: null,
    outcome: null,
    log: [],
  };
}

export function getCard(game: DualGame, key: string): GameCard {
  const card = game.cards.find((candidate) => candidate.key === key);
  if (!card) throw new RoomError('INVALID_REQUEST');
  return card;
}

export function getActiveCard(game: DualGame, seat: number): GameCard | null {
  return (
    game.cards.find((card) => card.seat === seat && card.status === 'active') ??
    null
  );
}

export function getSeats(game: DualGame): number[] {
  return [...new Set(game.cards.map((card) => card.seat))];
}

/** Out for good: every card of this seat is dead. */
export function isSeatOut(game: DualGame, seat: number): boolean {
  return game.cards
    .filter((card) => card.seat === seat)
    .every((card) => card.status === 'dead');
}

function isWolfCard(card: GameCard): boolean {
  return getDualCard(card.roleId).group === 'werewolf';
}

/** A wolf card that is still dormant counts as alive. */
function canHiddenWolfAttack(game: DualGame): boolean {
  return !game.cards.some(
    (card) =>
      isWolfCard(card) &&
      card.roleId !== 'hidden_wolf' &&
      card.status !== 'dead',
  );
}

export function getStepActors(game: DualGame, stepId: NightStepId): GameCard[] {
  const { roleIds } = getNightStep(stepId);
  return game.cards.filter(
    (card) => card.status === 'active' && roleIds.includes(card.roleId),
  );
}

export function getCurrentStepId(
  game: DualGame,
  board: DualBoardConfiguration,
): NightStepId | null {
  if (game.stage !== 'night') return null;
  return getNightStepIds(game.round, board)[game.stepIndex] ?? null;
}

export function getAttackedSeat(game: DualGame): number | null {
  for (const stepId of ['wolf-team', 'hidden-wolf'] as const) {
    const action = game.actions[stepId]?.action;
    if (action?.kind === 'target' && action.seat !== null) return action.seat;
  }
  return null;
}

function getPoisonedSeat(game: DualGame): number | null {
  const action = game.actions.witch?.action;
  return action?.kind === 'witch' ? action.poisonSeat : null;
}

function getSeatOptions(
  game: DualGame,
  lastTarget: number | null = null,
): SeatOption[] {
  return getSeats(game).map((seat) => ({
    seat,
    blockedBy: !getActiveCard(game, seat)
      ? 'out'
      : seat === lastTarget
        ? 'last-night'
        : null,
  }));
}

function canShoot(game: DualGame, roleId: string): boolean {
  const card = game.cards.find(
    (candidate) => candidate.status === 'active' && candidate.roleId === roleId,
  );
  return (
    card !== undefined &&
    (card.resources.shot ?? 0) > 0 &&
    card.seat !== getPoisonedSeat(game)
  );
}

/** Everything the actor of a step may know and choose from. */
export function getStepPanel(
  game: DualGame,
  board: DualBoardConfiguration,
  stepId: NightStepId,
): StepPanel {
  switch (stepId) {
    case 'elder':
      return {
        kind: 'target',
        purpose: 'silence',
        seats: getSeatOptions(game, game.lastTargets.elder),
      };
    case 'wolf-team':
      return { kind: 'target', purpose: 'attack', seats: getSeatOptions(game) };
    case 'hidden-wolf':
      return canHiddenWolfAttack(game)
        ? { kind: 'target', purpose: 'attack', seats: getSeatOptions(game) }
        : {
            kind: 'teammates',
            seats: getStepActors(game, 'wolf-team').map((card) => card.seat),
          };
    case 'witch': {
      const witch = getStepActors(game, 'witch')[0];
      const attackedSeat = getAttackedSeat(game);
      const selfSaveField =
        game.round === 1
          ? WITCH_FIRST_NIGHT_SELF_SAVE_FIELD
          : WITCH_LATER_SELF_SAVE_FIELD;
      return {
        kind: 'witch',
        attackedSeat,
        hasPoison: (witch?.resources.poison ?? 0) > 0,
        saveBlockedBy:
          (witch?.resources.antidote ?? 0) === 0
            ? 'no-antidote'
            : attackedSeat === null
              ? 'no-attack'
              : attackedSeat === witch?.seat &&
                  board.ruleSelections[selfSaveField] !== 'allowed'
                ? 'self-save'
                : null,
        canUseBoth:
          board.ruleSelections[WITCH_BOTH_POTIONS_FIELD] === 'allowed',
        seats: getSeatOptions(game),
      };
    }
    case 'hunter-status':
      return { kind: 'shot-status', canShoot: canShoot(game, 'hunter') };
    case 'wolf-king-status':
      return { kind: 'shot-status', canShoot: canShoot(game, 'wolf_king') };
    case 'crow':
      return {
        kind: 'target',
        purpose: 'curse',
        seats: getSeatOptions(game, game.lastTargets.crow),
      };
    case 'gravedigger': {
      const exiled = game.cards.find((card) => card.key === game.lastExiledKey);
      return {
        kind: 'exile-result',
        camp: exiled ? (isWolfCard(exiled) ? 'wolf' : 'good') : null,
      };
    }
    case 'hidden-wolf-learn':
      return { kind: 'target', purpose: 'learn', seats: getSeatOptions(game) };
    case 'seer':
      return {
        kind: 'target',
        purpose: 'inspect',
        seats: getSeatOptions(game),
      };
  }
}

function getLearnedRoleId(game: DualGame, card: GameCard): string | null {
  const action = game.actions['hidden-wolf-learn']?.action;
  if (action?.kind === 'target' && action.seat !== null) {
    return getActiveCard(game, action.seat)?.roleId ?? null;
  }
  return card.learnedRoleId;
}

/** A hidden wolf always looks good, and like the role it has learned. */
export function inspect(
  game: DualGame,
  board: DualBoardConfiguration,
  seat: number,
): Inspection | null {
  const card = getActiveCard(game, seat);
  if (!card) return null;
  const showsRole = board.ruleSelections[SEER_RESULT_FIELD] === 'role';

  if (card.roleId === 'hidden_wolf') {
    if (!showsRole) return { kind: 'camp', camp: 'good' };
    const learned = getLearnedRoleId(game, card);
    return learned
      ? { kind: 'role', roleId: learned }
      : { kind: 'unknown-role', camp: 'good' };
  }
  return showsRole
    ? { kind: 'role', roleId: card.roleId }
    : { kind: 'camp', camp: isWolfCard(card) ? 'wolf' : 'good' };
}

function requireValidAction(
  game: DualGame,
  panel: StepPanel,
  action: NightAction,
) {
  const isOpenSeat = (seats: readonly SeatOption[], seat: number) =>
    seats.some((option) => option.seat === seat && option.blockedBy === null);
  let isValid: boolean;

  if (panel.kind === 'target') {
    isValid =
      action.kind === 'target' &&
      (action.seat === null || isOpenSeat(panel.seats, action.seat));
  } else if (panel.kind === 'witch') {
    isValid =
      action.kind === 'witch' &&
      (!action.save || panel.saveBlockedBy === null) &&
      (action.poisonSeat === null ||
        (panel.hasPoison && isOpenSeat(panel.seats, action.poisonSeat))) &&
      (!action.save || action.poisonSeat === null || panel.canUseBoth);
  } else {
    isValid = action.kind === 'seen';
  }
  if (!isValid) throw new RoomError('INVALID_ACTION');
}

function requireStage(game: DualGame, stage: DualGame['stage']) {
  if (game.stage !== stage) throw new RoomError('INVALID_PHASE');
}

function recordAction(
  game: DualGame,
  board: DualBoardConfiguration,
  stepId: NightStepId,
  action: NightAction,
  by: RecordedAction['by'],
): DualGame {
  if (getStepActors(game, stepId).length === 0) {
    throw new RoomError('INVALID_ACTION');
  }
  const panel = getStepPanel(game, board, stepId);
  requireValidAction(game, panel, action);
  return {
    ...game,
    actions: {
      ...game.actions,
      [stepId]: { action, by, basis: JSON.stringify(panel) },
    },
  };
}

/**
 * A player acts with the card that is active on their seat, on their turn. The
 * wolves decide as one team: any of them names the target, and it stands until
 * another one changes it or the host confirms it.
 */
export function submitPlayerAction(
  game: DualGame,
  board: DualBoardConfiguration,
  input: { seat: number; stepId: NightStepId; action: NightAction },
): DualGame {
  const { seat, stepId, action } = input;
  if (getCurrentStepId(game, board) !== stepId) {
    throw new RoomError('STEP_CHANGED');
  }
  if (!getStepActors(game, stepId).some((card) => card.seat === seat)) {
    throw new RoomError('NOT_YOUR_TURN');
  }
  if (game.actions[stepId]) throw new RoomError('ACTION_DONE');
  if (stepId !== 'wolf-team') {
    return recordAction(game, board, stepId, action, 'player');
  }

  requireValidAction(game, getStepPanel(game, board, stepId), action);
  return {
    ...game,
    wolfProposal: {
      target: action.kind === 'target' ? action.seat : null,
      bySeat: seat,
    },
  };
}

/** The host has checked the target with the wolves, and it is right. */
export function confirmWolfProposal(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  if (getCurrentStepId(game, board) !== 'wolf-team') {
    throw new RoomError('STEP_CHANGED');
  }
  if (game.actions['wolf-team']) throw new RoomError('ACTION_DONE');
  if (!game.wolfProposal) throw new RoomError('ACTION_MISSING');
  return recordAction(
    game,
    board,
    'wolf-team',
    { kind: 'target', seat: game.wolfProposal.target },
    'player',
  );
}

/**
 * The host acts for somebody or corrects an earlier choice. Later actions that
 * were based on different information are dropped, and the night goes back to
 * the first of them so that it can be decided again.
 */
export function setHostAction(
  game: DualGame,
  board: DualBoardConfiguration,
  stepId: NightStepId,
  action: NightAction,
): DualGame {
  requireStage(game, 'night');
  const stepIds = getNightStepIds(game.round, board);
  const index = stepIds.indexOf(stepId);
  if (index < 0 || index > game.stepIndex) throw new RoomError('STEP_CHANGED');

  const corrected = recordAction(game, board, stepId, action, 'host');
  const outdated = stepIds.slice(index + 1).filter((laterId) => {
    const recorded = corrected.actions[laterId];
    return (
      recorded !== undefined &&
      recorded.basis !== JSON.stringify(getStepPanel(corrected, board, laterId))
    );
  });
  if (outdated.length === 0) return corrected;

  const actions = { ...corrected.actions };
  outdated.forEach((laterId) => delete actions[laterId]);
  return {
    ...corrected,
    actions,
    stepIndex: stepIds.indexOf(outdated[0] as NightStepId),
  };
}

function getPassAction(panel: StepPanel): NightAction {
  if (panel.kind === 'target') return { kind: 'target', seat: null };
  if (panel.kind === 'witch') {
    return { kind: 'witch', save: false, poisonSeat: null };
  }
  return { kind: 'seen' };
}

/**
 * Moves on once the step is decided, or at once when nobody can act in it. With
 * `passIfMissing` the host declares that whoever has not chosen gives up.
 */
export function advanceNight(
  game: DualGame,
  board: DualBoardConfiguration,
  stepId: NightStepId,
  passIfMissing = false,
): DualGame {
  requireStage(game, 'night');
  if (getCurrentStepId(game, board) !== stepId) {
    throw new RoomError('STEP_CHANGED');
  }
  if (getStepActors(game, stepId).length === 0 || game.actions[stepId]) {
    return { ...game, stepIndex: game.stepIndex + 1 };
  }
  // A decision of the wolves is waiting; passing would silently drop it.
  const isWaiting = stepId === 'wolf-team' && game.wolfProposal !== null;
  if (!passIfMissing || isWaiting) throw new RoomError('ACTION_MISSING');
  const passed = recordAction(
    game,
    board,
    stepId,
    getPassAction(getStepPanel(game, board, stepId)),
    'host',
  );
  return { ...passed, stepIndex: game.stepIndex + 1 };
}

/** Goes back one step and clears it, so that it is chosen again. */
export function returnToPreviousStep(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  requireStage(game, 'night');
  const stepIds = getNightStepIds(game.round, board);
  const previousId = stepIds[game.stepIndex - 1];
  if (!previousId) throw new RoomError('INVALID_PHASE');

  const actions = { ...game.actions };
  stepIds.slice(game.stepIndex - 1).forEach((id) => delete actions[id]);
  return {
    ...game,
    actions,
    wolfProposal: previousId === 'wolf-team' ? null : game.wolfProposal,
    stepIndex: game.stepIndex - 1,
  };
}

export function getVictory(
  game: DualGame,
  board: DualBoardConfiguration,
  dyingKeys: readonly string[] = [],
): { good: boolean; wolf: boolean } {
  const isDead = (card: GameCard) =>
    card.status === 'dead' || dyingKeys.includes(card.key);
  const goldBabies = getGoldBabySeats(game, board);
  return {
    good: game.cards.filter(isWolfCard).every(isDead),
    wolf: goldBabies.every((seat) =>
      game.cards.filter((card) => card.seat === seat).every(isDead),
    ),
  };
}

export function getGoldBabySeats(
  game: DualGame,
  board: DualBoardConfiguration,
): number[] {
  return getSeats(game).filter((seat) => {
    const [upper, lower] = game.cards.filter((card) => card.seat === seat);
    return (
      upper !== undefined &&
      lower !== undefined &&
      isGoldBaby([upper.roleId, lower.roleId], board)
    );
  });
}

function createDetector(
  game: DualGame,
  board: DualBoardConfiguration,
): VictoryDetector {
  return (dyingBefore, dyingAfter) => {
    const before = getVictory(game, board, dyingBefore);
    const after = getVictory(game, board, dyingAfter);
    const isGoodNew = after.good && !before.good;
    const isWolfNew = after.wolf && !before.wolf;
    if (isGoodNew && isWolfNew) return 'draw';
    return isGoodNew ? 'good' : isWolfNew ? 'wolf' : null;
  };
}

/** Adds what the latest resolution brought to the log. */
function withWindow(
  game: DualGame,
  window: SettlementWindow,
  settledBefore: number,
): DualGame {
  const settled = window.effects.filter((effect) => effect.status !== 'queued');
  return {
    ...game,
    stage: 'settling',
    window,
    decisiveWinner: game.decisiveWinner ?? window.candidate?.winner ?? null,
    log: [
      ...game.log,
      ...settled.slice(settledBefore).map((effect) => ({
        type: 'effect' as const,
        round: game.round,
        effect,
      })),
      ...(window.candidate
        ? [
            {
              type: 'candidate' as const,
              round: game.round,
              winner: window.candidate.winner,
            },
          ]
        : []),
    ],
  };
}

function spend(
  cards: readonly GameCard[],
  key: string,
  resource: ResourceId,
): GameCard[] {
  return cards.map((card) =>
    card.key === key
      ? {
          ...card,
          resources: {
            ...card.resources,
            [resource]: (card.resources[resource] ?? 0) - 1,
          },
        }
      : card,
  );
}

/**
 * Turns the night's choices into effects: the attack first, then the poison.
 * Nobody dies yet; the result stays with the host until it is announced.
 */
export function settleNight(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  requireStage(game, 'night');
  const stepIds = getNightStepIds(game.round, board);
  if (game.stepIndex !== stepIds.length) throw new RoomError('ACTION_MISSING');

  const witchAction = game.actions.witch?.action;
  const isSaved = witchAction?.kind === 'witch' && witchAction.save;
  const attackedSeat = getAttackedSeat(game);
  const poisonedSeat = getPoisonedSeat(game);
  const attacked =
    attackedSeat === null ? null : getActiveCard(game, attackedSeat);
  const poisoned =
    poisonedSeat === null ? null : getActiveCard(game, poisonedSeat);
  const effects: Omit<Effect, 'status'>[] = [];
  let { cards } = game;
  let { delayedDeaths } = game;
  const log: GameLogEntry[] = stepIds.map((stepId) => {
    const recorded = game.actions[stepId];
    const action = recorded?.action ?? null;
    return {
      type: 'action',
      round: game.round,
      stepId,
      actorKeys: getStepActors(game, stepId).map((card) => card.key),
      action,
      by: recorded?.by ?? null,
      ...(stepId === 'witch' ? { attackedSeat } : {}),
      ...(stepId === 'seer' && action?.kind === 'target' && action.seat !== null
        ? { inspection: inspect(game, board, action.seat) }
        : {}),
    };
  });

  if (attacked) {
    effects.push({
      type: 'wolf-attack',
      targetKeys: [attacked.key],
      isPrevented: isSaved,
    });
  }
  const witch = getStepActors(game, 'witch')[0];
  if (witch && isSaved) cards = spend(cards, witch.key, 'antidote');
  if (witch && poisoned) {
    cards = spend(cards, witch.key, 'poison');
    // Poison alone only takes the old rogue after the next day's speeches.
    const isDelayed =
      poisoned.roleId === 'old_rogue' &&
      (isSaved || attacked?.key !== poisoned.key);
    if (isDelayed) {
      delayedDeaths = [
        ...delayedDeaths,
        { key: poisoned.key, round: game.round },
      ];
      log.push({ type: 'delayed', round: game.round, key: poisoned.key });
    } else {
      effects.push({
        type: 'poison',
        targetKeys: [poisoned.key],
        isPrevented: false,
      });
    }
  }

  const learnAction = game.actions['hidden-wolf-learn']?.action;
  if (learnAction?.kind === 'target' && learnAction.seat !== null) {
    const learnedRoleId = getActiveCard(game, learnAction.seat)?.roleId ?? null;
    cards = cards.map((card) =>
      card.status === 'active' && card.roleId === 'hidden_wolf'
        ? { ...card, learnedRoleId }
        : card,
    );
  }

  const targetOf = (stepId: 'elder' | 'crow') => {
    const action = game.actions[stepId]?.action;
    return action?.kind === 'target' ? action.seat : null;
  };
  const next: DualGame = {
    ...game,
    cards,
    delayedDeaths,
    lastTargets: { elder: targetOf('elder'), crow: targetOf('crow') },
    cursedSeat: targetOf('crow'),
    log: [...game.log, ...log],
  };
  return withWindow(
    next,
    openSettlement('night', effects, createDetector(next, board)),
    0,
  );
}

export function continueAfterCandidate(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  requireStage(game, 'settling');
  if (game.window?.status !== 'candidate') throw new RoomError('INVALID_PHASE');
  const settledBefore = game.window.effects.filter(
    (effect) => effect.status !== 'queued',
  ).length;
  return withWindow(
    game,
    continueSettlement(game.window, createDetector(game, board)),
    settledBefore,
  );
}

/** Wakes the lower card wherever the upper one is gone. */
function wakeLowerCards(
  cards: readonly GameCard[],
  waitingKeys: readonly string[],
): GameCard[] {
  return cards.map((card) => {
    if (card.slot !== 'lower' || card.status !== 'dormant') return card;
    const upper = cards.find(
      (other) => other.seat === card.seat && other.slot === 'upper',
    );
    return upper?.status === 'dead' && !waitingKeys.includes(upper.key)
      ? { ...card, status: 'active' }
      : card;
  });
}

function startNight(game: DualGame): DualGame {
  return {
    ...game,
    round: game.round + 1,
    stage: 'night',
    stepIndex: 0,
    cards: wakeLowerCards(game.cards, []),
    actions: {},
    wolfProposal: null,
    cursedSeat: null,
    pendingShotKeys: [],
    window: null,
  };
}

/**
 * Makes the settled deaths real and public. A night leads into the day; deaths
 * at the end of a day lead into the next night.
 */
export function announceSettlement(game: DualGame): DualGame {
  requireStage(game, 'settling');
  const { window } = game;
  if (window?.status !== 'ready') throw new RoomError('INVALID_PHASE');

  const deadKeys = window.deaths.map((death) => death.key);
  const cards = game.cards.map((card) =>
    deadKeys.includes(card.key) ? { ...card, status: 'dead' as const } : card,
  );
  const pendingShotKeys = window.deaths
    .filter((death) => {
      const card = getCard(game, death.key);
      return (
        window.phase === 'night' &&
        GUN_ROLES.includes(card.roleId) &&
        (card.resources.shot ?? 0) > 0 &&
        !death.causes.includes('poison')
      );
    })
    .map((death) => death.key);
  const elderAction = game.actions.elder?.action;
  const announced: DualGame = {
    ...game,
    stage: 'day',
    cards: wakeLowerCards(cards, pendingShotKeys),
    pendingShotKeys,
    window: null,
    announcement: {
      round: game.round,
      phase: window.phase,
      // Sorted, because the order of deaths must not become public.
      deadSeats: [
        ...new Set(deadKeys.map((key) => getCard(game, key).seat)),
      ].sort((first, second) => first - second),
      silencedSeat:
        window.phase === 'night' && elderAction?.kind === 'target'
          ? elderAction.seat
          : null,
    },
    log: [
      ...game.log,
      { type: 'announced', round: game.round, phase: window.phase, deadKeys },
    ],
  };
  return window.phase === 'day' ? startNight(announced) : announced;
}

/** Ends the day. Deaths that were waiting for the speeches happen first. */
export function endDay(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  requireStage(game, 'day');
  const due = game.delayedDeaths.filter(
    (death) =>
      death.round <= game.round && getCard(game, death.key).status !== 'dead',
  );
  const next = { ...game, delayedDeaths: [] };
  if (due.length === 0) return startNight(next);

  return withWindow(
    next,
    openSettlement(
      'day',
      due.map((death) => ({
        type: 'poison',
        targetKeys: [death.key],
        isPrevented: false,
      })),
      createDetector(next, board),
    ),
    0,
  );
}

/**
 * The host's administrator right: repairs one card. During a night the game
 * returns to the first step whose information this changes.
 */
export function correctCard(
  game: DualGame,
  board: DualBoardConfiguration,
  key: string,
  after: { roleId: string; status: CardStatus },
): DualGame {
  if (game.stage !== 'night' && game.stage !== 'day') {
    throw new RoomError('INVALID_PHASE');
  }
  const card = getCard(game, key);
  getDualCard(after.roleId);
  const before = { roleId: card.roleId, status: card.status };
  if (before.roleId === after.roleId && before.status === after.status) {
    return game;
  }
  const isUpperAlive = game.cards.some(
    (other) =>
      other.seat === card.seat &&
      other.slot === 'upper' &&
      other.status !== 'dead',
  );
  const allowed: readonly CardStatus[] =
    card.slot === 'lower' && isUpperAlive
      ? ['dormant', 'dead']
      : ['active', 'dead'];
  if (!allowed.includes(after.status)) throw new RoomError('INVALID_ACTION');

  const changed = game.cards.map((other) => {
    if (other.key === key) {
      return after.roleId === card.roleId
        ? { ...other, status: after.status }
        : createCard(card.seat, card.slot, after.roleId, after.status);
    }
    // Bringing an upper card back puts the lower one to sleep again.
    return card.slot === 'upper' &&
      after.status === 'active' &&
      other.seat === card.seat &&
      other.status === 'active'
      ? { ...other, status: 'dormant' as const }
      : other;
  });
  const next: DualGame = {
    ...game,
    cards: wakeLowerCards(changed, game.pendingShotKeys),
    pendingShotKeys: game.pendingShotKeys.filter((other) => other !== key),
    delayedDeaths: game.delayedDeaths.filter((death) => death.key !== key),
    log: [
      ...game.log,
      { type: 'corrected', round: game.round, key, before, after },
    ],
  };
  if (game.stage !== 'night') return next;

  const stepIds = getNightStepIds(game.round, board);
  const actorsOf = (state: DualGame, stepId: NightStepId) =>
    getStepActors(state, stepId)
      .map((actor) => actor.key)
      .join();
  const changedIndex = stepIds
    .slice(0, game.stepIndex)
    .findIndex(
      (stepId) =>
        actorsOf(game, stepId) !== actorsOf(next, stepId) ||
        (game.actions[stepId] !== undefined &&
          game.actions[stepId].basis !==
            JSON.stringify(getStepPanel(next, board, stepId))),
    );
  const actions = { ...next.actions };
  const restartIndex = changedIndex < 0 ? game.stepIndex : changedIndex;
  stepIds.slice(restartIndex).forEach((stepId) => delete actions[stepId]);
  return {
    ...next,
    actions,
    wolfProposal: actions['wolf-team'] ? next.wolfProposal : null,
    stepIndex: restartIndex,
  };
}

/** The host may end the game at any time, with any outcome. */
export function endGame(game: DualGame, outcome: Outcome): DualGame {
  if (game.stage === 'over') throw new RoomError('INVALID_PHASE');
  return {
    ...game,
    stage: 'over',
    outcome,
    log: [...game.log, { type: 'ended', round: game.round, outcome }],
  };
}

export function getCardGroup(card: GameCard, board: DualBoardConfiguration) {
  return getDualCardGroup(card.roleId, board);
}
