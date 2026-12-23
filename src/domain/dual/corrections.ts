import type { DualBoardConfiguration } from '../rooms/board';
import { RoomError } from '../rooms/errors';
import {
  createCard,
  getActiveCard,
  getCard,
  getStepActors,
  getStepPanel,
  GUN_ROLES,
  hasSheriffRule,
  HOST_SEAT,
  openWindow,
  wakeLowerCards,
  type CardStatus,
  type DualGame,
  type GameCard,
} from './game';
import { needsBadgeDecision } from './day';
import { getDualCard } from './hands';
import { getNightStepIds, type NightStepId } from './night-steps';

/**
 * The host's administrator right: repairs one card. During a night the game
 * returns to the first step whose information this changes.
 */
export function correctCard(
  game: DualGame,
  board: DualBoardConfiguration,
  key: string,
  after: {
    roleId: string;
    status: CardStatus;
    /** For a gun card that is declared dead. */
    allowsSkill?: boolean;
  },
): DualGame {
  if (!['night', 'election', 'day'].includes(game.stage)) {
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
  const corrected = changed.find((other) => other.key === key) as GameCard;
  const mayShoot =
    after.allowsSkill === true &&
    before.status !== 'dead' &&
    after.status === 'dead' &&
    GUN_ROLES.includes(corrected.roleId) &&
    (corrected.resources.shot ?? 0) > 0;
  const pendingShotKeys = [
    ...game.pendingShotKeys.filter((other) => other !== key),
    ...(mayShoot ? [key] : []),
  ];
  const next: DualGame = {
    ...game,
    cards: wakeLowerCards(changed, pendingShotKeys),
    pendingShotKeys,
    delayedDeaths: game.delayedDeaths.filter((death) => death.key !== key),
    log: [
      ...game.log,
      {
        type: 'corrected',
        round: game.round,
        key,
        before,
        after: { roleId: after.roleId, status: after.status },
      },
    ],
  };
  // The first night is not over before the election: a shot waits for the dawn.
  if (game.stage === 'election') return next;
  if (game.stage === 'day') {
    // The shot comes first and then the badge, before the day goes on.
    const resumed = { ...next, resumeDayStep: game.dayStep };
    if (mayShoot) return openWindow(resumed, board, 'shots', []);
    return needsBadgeDecision(next) ? { ...resumed, stage: 'badge' } : next;
  }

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

/** The host's administrator right over the badge, once the election is over. */
export function correctSheriff(
  game: DualGame,
  board: DualBoardConfiguration,
  seat: number | null,
): DualGame {
  if (!['night', 'day'].includes(game.stage) || game.election) {
    throw new RoomError('INVALID_PHASE');
  }
  const card = seat === null ? null : getActiveCard(game, seat);
  if (
    !hasSheriffRule(board) ||
    seat === HOST_SEAT ||
    (seat !== null && !card) ||
    // The first night has not been settled, so nobody has been elected yet.
    (game.stage === 'night' && game.round === 1)
  ) {
    throw new RoomError('INVALID_ACTION');
  }
  return {
    ...game,
    sheriffKey: card?.key ?? null,
    log: [...game.log, { type: 'sheriff-corrected', round: game.round, seat }],
  };
}
