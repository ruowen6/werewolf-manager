import type { DualBoardConfiguration } from '../rooms/board';
import { RoomError } from '../rooms/errors';
import {
  BOMB_SKILLS_FIELD,
  HELD_POISON_GUN_FIELD,
  SEER_RESULT_FIELD,
  SHERIFF_FIELD,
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
  type DeathCause,
  type Effect,
  type NewEffect,
  type Outcome,
  type SettlementWindow,
  type VictoryDetector,
  type WindowKind,
  type Winner,
} from './settlement';
import type { VoteRecord } from './voting';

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

/** The old rogue outlives poison and shots until the speeches have ended. */
export interface DelayedDeath {
  key: string;
  cause: 'poison' | 'shot';
  round: number;
}

export type DayStep =
  'dawn' | 'speeches' | 'vote' | 'vote-result' | 'idiot' | 'evening';

export interface DayVote {
  stage: 'first' | 'pk';
  pkSeats: readonly number[];
  /** Voter seat to target seat; null is an abstention. */
  ballots: Readonly<Record<number, number | null>>;
  record: VoteRecord | null;
}

export type ElectionStep = 'sign-up' | 'speeches' | 'vote' | 'vote-result';

/**
 * The sheriff is elected after the first night, before anybody hears who died.
 * When a wolf blows up meanwhile, the election goes on after the next night.
 */
export interface Election {
  step: ElectionStep;
  stage: 'first' | 'pk';
  /** Seat to whether the player stands. Whoever stood has no first vote. */
  signUps: Readonly<Record<number, boolean>>;
  withdrawnSeats: readonly number[];
  pkSeats: readonly number[];
  ballots: Readonly<Record<number, number | null>>;
  record: VoteRecord | null;
  /**
   * Who blew up in this election. The next card of such a seat plays the nights
   * as usual, but for the election it does not count as awake.
   */
  blastedSeats: readonly number[];
  /** Goes on where a wolf has interrupted it, until the next step. */
  isResumed: boolean;
}

/**
 * A night whose choices are recorded but not settled. Its effects name cards,
 * so they never move on to a card that wakes up later.
 */
export interface HeldNight {
  round: number;
  effects: readonly NewEffect[];
  silencedSeat: number | null;
}

/**
 * Whom a wolf that blew up suggests for the coming night, in place of last
 * words. Only the wolves who choose the attack may see it, and it binds nobody.
 */
export interface PointedAttack {
  bySeat: number;
  targetSeat: number;
}

/** What everybody may know. Nothing here names a card or a cause. */
export type PublicNews =
  | {
      type: 'night';
      round: number;
      deadSeats: readonly number[];
      silencedSeat: number | null;
    }
  | { type: 'shot'; bySeat: number; targetSeat: number }
  | {
      type: 'deaths';
      kind: Exclude<WindowKind, 'night' | 'blast'>;
      seats: readonly number[];
    }
  | { type: 'vote'; record: VoteRecord }
  | { type: 'election-vote'; record: VoteRecord }
  /** Null: this game has no sheriff. */
  | { type: 'sheriff'; seat: number | null }
  /** Null: the badge was torn up. */
  | { type: 'badge'; bySeat: number; toSeat: number | null }
  | { type: 'blast'; seat: number }
  | { type: 'prince'; seat: number }
  | { type: 'idiot'; seat: number }
  | { type: 'no-exile' };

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
      kind: WindowKind;
      deadKeys: readonly string[];
    }
  | { type: 'shot'; round: number; key: string; targetKey: string | null }
  | { type: 'bomb-armed'; round: number; key: string; seats: readonly number[] }
  | { type: 'vote'; round: number; record: VoteRecord }
  | { type: 'prince'; round: number; key: string; isUsed: boolean }
  | { type: 'idiot'; round: number; key: string; isRevealed: boolean }
  | { type: 'no-exile'; round: number }
  | { type: 'candidates'; round: number; seats: readonly number[] }
  | { type: 'withdrawn'; round: number; seat: number }
  | { type: 'election-vote'; round: number; record: VoteRecord }
  | { type: 'sheriff'; round: number; seat: number | null }
  | { type: 'badge'; round: number; key: string; toKey: string | null }
  | {
      type: 'pointed';
      round: number;
      seat: number;
      targetSeat: number | null;
    }
  | { type: 'sheriff-corrected'; round: number; seat: number | null }
  | {
      type: 'corrected';
      round: number;
      key: string;
      before: { roleId: string; status: CardStatus };
      after: { roleId: string; status: CardStatus };
    }
  | { type: 'ended'; round: number; outcome: Outcome };

export interface DualGame {
  round: number;
  /**
   * `shooting` waits for a dead gun card, inside an open window. `badge` waits
   * for the sheriff whose card dies, before that death takes effect.
   */
  stage:
    'night' | 'election' | 'settling' | 'shooting' | 'badge' | 'day' | 'over';
  /** Index into this night's steps. */
  stepIndex: number;
  cards: readonly GameCard[];
  actions: Readonly<Partial<Record<NightStepId, RecordedAction>>>;
  /** What the wolves have decided, until the host has checked it with them. */
  wolfProposal: WolfProposal | null;
  lastTargets: Readonly<Partial<Record<'elder' | 'crow', number | null>>>;
  cursedSeat: number | null;
  /** The oldest first. Settled one by one once there is no election. */
  heldNights: readonly HeldNight[];
  /** Null before the first night has ended and once it is over. */
  election: Election | null;
  /** From a blast until the end of the night that it starts. */
  pointedAttack: PointedAttack | null;
  /** The badge belongs to a card, not to its holder. */
  sheriffKey: string | null;
  delayedDeaths: readonly DelayedDeath[];
  /** The card that the last day's vote killed, for the gravedigger. */
  lastExiledKey: string | null;
  /** Gun cards that may still shoot; their lower card waits. */
  pendingShotKeys: readonly string[];
  window: SettlementWindow | null;
  shooterKey: string | null;
  /** Cards that have decided about their shot in the open window. */
  decidedShotKeys: readonly string[];
  dayStep: DayStep;
  /** What remains to be settled this morning, in the configured order. */
  dawnQueue: readonly ('shots' | 'bomb')[];
  /** Where the day goes on after a shot that a correction has caused. */
  resumeDayStep: DayStep | null;
  vote: DayVote | null;
  /** Counts every vote that was opened, so that each can be named. */
  voteNumber: number;
  prince: { isUsed: boolean; offer: 'open' | 'declined' | null };
  revealedIdiotKeys: readonly string[];
  armedBomb: { key: string; seats: readonly number[]; round: number } | null;
  /** Since the last dawn. */
  news: readonly PublicNews[];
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

export const GUN_ROLES = ['hunter', 'wolf_king'];

export function cardKey(seat: number, slot: CardSlot): string {
  return `${seat}:${slot}`;
}

export function createCard(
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
    heldNights: [],
    election: null,
    pointedAttack: null,
    sheriffKey: null,
    delayedDeaths: [],
    lastExiledKey: null,
    pendingShotKeys: [],
    window: null,
    shooterKey: null,
    decidedShotKeys: [],
    dayStep: 'dawn',
    dawnQueue: [],
    resumeDayStep: null,
    vote: null,
    voteNumber: 0,
    prince: { isUsed: false, offer: null },
    revealedIdiotKeys: [],
    armedBomb: null,
    news: [],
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

/** The badge gives no vote and no weight while its card is not active. */
export function getSheriffSeat(game: DualGame): number | null {
  if (!game.sheriffKey) return null;
  const card = getCard(game, game.sheriffKey);
  return card.status === 'active' ? card.seat : null;
}

export function hasSheriffRule(board: DualBoardConfiguration): boolean {
  return board.ruleSelections[SHERIFF_FIELD] === 'enabled';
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

export function getSeatOptions(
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

/** Whether poison from a later night still takes the gun of a dying card. */
function doesLaterPoisonTakeGun(board: DualBoardConfiguration): boolean {
  return board.ruleSelections[HELD_POISON_GUN_FIELD] !== 'kept';
}

/** Looks at earlier nights too, which nobody has heard about yet. */
function hasLostGunToPoison(
  game: DualGame,
  board: DualBoardConfiguration,
  card: GameCard,
): boolean {
  const earlier = game.heldNights
    .flatMap((night) => night.effects)
    .filter(
      (effect) => !effect.isPrevented && effect.targetKeys.includes(card.key),
    );
  if (earlier.some((effect) => effect.type === 'poison')) return true;
  return (
    card.seat === getPoisonedSeat(game) &&
    (earlier.length === 0 || doesLaterPoisonTakeGun(board))
  );
}

function canShoot(
  game: DualGame,
  board: DualBoardConfiguration,
  roleId: string,
): boolean {
  const card = game.cards.find(
    (candidate) => candidate.status === 'active' && candidate.roleId === roleId,
  );
  return (
    card !== undefined &&
    (card.resources.shot ?? 0) > 0 &&
    !hasLostGunToPoison(game, board, card)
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
      return { kind: 'shot-status', canShoot: canShoot(game, board, 'hunter') };
    case 'wolf-king-status':
      return {
        kind: 'shot-status',
        canShoot: canShoot(game, board, 'wolf_king'),
      };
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

export function requireStage(game: DualGame, stage: DualGame['stage']) {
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

export function createDetector(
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

/** All causes of a death count: poison among them always takes the gun. */
export function mayShootAfter(
  card: GameCard,
  causes: readonly DeathCause[],
  board: DualBoardConfiguration,
): boolean {
  return (
    GUN_ROLES.includes(card.roleId) &&
    (card.resources.shot ?? 0) > 0 &&
    !causes.includes('poison') &&
    (!causes.includes('bomb') ||
      board.ruleSelections[BOMB_SKILLS_FIELD] === 'kept')
  );
}

function getNextShooterKey(
  game: DualGame,
  board: DualBoardConfiguration,
  window: SettlementWindow,
): string | null {
  // Whoever dies at night decides after the dawn, not before.
  if (window.status !== 'ready' || window.kind === 'night') return null;
  const waiting = window.kind === 'shots' ? game.pendingShotKeys : [];
  const dying = window.deaths
    .filter((death) =>
      mayShootAfter(getCard(game, death.key), death.causes, board),
    )
    .map((death) => death.key);
  return (
    [...waiting, ...dying].find((key) => !game.decidedShotKeys.includes(key)) ??
    null
  );
}

/** Takes over a resolved window, with the log entries that it brought. */
export function withWindow(
  game: DualGame,
  board: DualBoardConfiguration,
  window: SettlementWindow,
): DualGame {
  const isSettled = (effect: Effect) => effect.status !== 'queued';
  const settledBefore = game.window?.effects.filter(isSettled).length ?? 0;
  const round =
    window.kind === 'night'
      ? (game.heldNights[0]?.round ?? game.round)
      : game.round;
  const shooterKey = getNextShooterKey(game, board, window);
  return {
    ...game,
    stage: shooterKey ? 'shooting' : 'settling',
    shooterKey,
    window,
    decisiveWinner: game.decisiveWinner ?? window.candidate?.winner ?? null,
    log: [
      ...game.log,
      ...window.effects
        .filter(isSettled)
        .slice(settledBefore)
        .map((effect) => ({
          type: 'effect' as const,
          round,
          effect,
        })),
      ...(window.candidate
        ? [
            {
              type: 'candidate' as const,
              round,
              winner: window.candidate.winner,
            },
          ]
        : []),
    ],
  };
}

export function openWindow(
  game: DualGame,
  board: DualBoardConfiguration,
  kind: WindowKind,
  effects: readonly NewEffect[],
): DualGame {
  const fresh = { ...game, window: null, decidedShotKeys: [] };
  return withWindow(
    fresh,
    board,
    openSettlement(kind, effects, createDetector(fresh, board)),
  );
}

export function spend(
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

/** Turns the night's choices into effects: the attack first, then the poison. */
function recordNight(game: DualGame, board: DualBoardConfiguration): DualGame {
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
  const effects: NewEffect[] = [];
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
        { key: poisoned.key, cause: 'poison', round: game.round },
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
  return {
    ...game,
    cards,
    delayedDeaths,
    lastTargets: { elder: targetOf('elder'), crow: targetOf('crow') },
    cursedSeat: targetOf('crow'),
    heldNights: [
      ...game.heldNights,
      { round: game.round, effects, silencedSeat: targetOf('elder') },
    ],
    pointedAttack: null,
    news: [],
    log: [...game.log, ...log],
  };
}

/** Whether the election starts, or goes on, when this night has ended. */
export function isElectionNext(
  game: DualGame,
  board: DualBoardConfiguration,
): boolean {
  return game.election !== null || (game.round === 1 && hasSheriffRule(board));
}

const NEW_ELECTION: Election = {
  step: 'sign-up',
  stage: 'first',
  signUps: {},
  withdrawnSeats: [],
  pkSeats: [],
  ballots: {},
  record: null,
  blastedSeats: [],
  isResumed: false,
};

/**
 * Nobody dies yet: the result stays with the host until it is announced. While
 * there is an election it is not even settled, and nobody hears of it.
 */
export function settleNight(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  const recorded = recordNight(game, board);
  return isElectionNext(game, board)
    ? {
        ...recorded,
        stage: 'election',
        election: game.election
          ? { ...game.election, isResumed: true }
          : NEW_ELECTION,
      }
    : settleHeldNight(recorded, board);
}

export function settleHeldNight(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  const [night] = game.heldNights;
  if (!night) throw new RoomError('INVALID_PHASE');
  // Cards that have died since, by a blast or an earlier night, die only once.
  const effects = night.effects
    .map((effect) => ({
      ...effect,
      targetKeys: effect.targetKeys.filter(
        (key) => getCard(game, key).status !== 'dead',
      ),
    }))
    .filter((effect) => effect.targetKeys.length > 0);
  // The host has configured whether poison still takes the gun of a card that
  // had been killed in an earlier night.
  const poisonedKeys = doesLaterPoisonTakeGun(board)
    ? night.effects
        .filter((effect) => effect.type === 'poison')
        .flatMap((effect) => effect.targetKeys)
    : [];
  const pendingShotKeys = game.pendingShotKeys.filter(
    (key) => !poisonedKeys.includes(key),
  );
  return openWindow(
    {
      ...game,
      pendingShotKeys,
      cards: wakeLowerCards(game.cards, pendingShotKeys),
    },
    board,
    'night',
    effects,
  );
}

export function continueAfterCandidate(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  requireStage(game, 'settling');
  if (game.window?.status !== 'candidate') throw new RoomError('INVALID_PHASE');
  return withWindow(
    game,
    board,
    continueSettlement(game.window, createDetector(game, board)),
  );
}

/** Wakes the lower card wherever the upper one is gone. */
export function wakeLowerCards(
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

export function startNight(game: DualGame): DualGame {
  return {
    ...game,
    round: game.round + 1,
    stage: 'night',
    stepIndex: 0,
    cards: wakeLowerCards(game.cards, game.pendingShotKeys),
    actions: {},
    wolfProposal: null,
    cursedSeat: null,
    window: null,
    shooterKey: null,
    vote: null,
    prince: { ...game.prince, offer: null },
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
