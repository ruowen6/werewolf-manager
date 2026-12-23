import type {
  DualBoardConfiguration,
  RoleCatalogEntry,
  RoleLibraryGroup,
} from '../rooms/board';
import { buildDeck, shuffle, type RandomSource } from '../rooms/dealing';
import { RoomError } from '../rooms/errors';
import {
  EXTRA_DUAL_ROLES,
  FIRST_DUAL_BOARD,
  GOLD_BABY_LIMIT_FIELD,
  IDIOT_GROUP_FIELD,
} from './first-board';

export type HandIndex = 0 | 1;

export interface DualHandState {
  /** In dealt order. `upperIndex` says which one the player put on top. */
  cardIds: readonly [string, string];
  upperIndex: HandIndex;
  isConfirmed: boolean;
  hasAcknowledgedGoldBaby: boolean;
}

export interface DualDeal {
  hostCardId: string;
  hands: Readonly<Record<string, DualHandState>>;
}

/** Far beyond what any valid setting needs; it only guards against a loop. */
const MAX_DEAL_ATTEMPTS = 10_000;

export function getDualCard(cardId: string): RoleCatalogEntry {
  const card = [...FIRST_DUAL_BOARD.roles, ...EXTRA_DUAL_ROLES].find(
    (role) => role.id === cardId,
  );
  if (!card) throw new RoomError('INVALID_BOARD');
  return card;
}

/** The category decides gold babies. The host may count the idiot as a god. */
export function getDualCardGroup(
  cardId: string,
  board: DualBoardConfiguration,
): RoleLibraryGroup {
  if (cardId === 'idiot') {
    return board.ruleSelections[IDIOT_GROUP_FIELD] === 'god'
      ? 'god'
      : 'villager';
  }
  return getDualCard(cardId).group;
}

/** Always derived from both cards, never stored or set by hand. */
export function isGoldBaby(
  cardIds: readonly [string, string],
  board: DualBoardConfiguration,
): boolean {
  return cardIds.every(
    (cardId) => getDualCardGroup(cardId, board) === 'villager',
  );
}

/** One werewolf card is enough, whether it lies on top or below. */
export function belongsToWerewolves(cardIds: readonly string[]): boolean {
  return cardIds.some((cardId) => getDualCard(cardId).group === 'werewolf');
}

/**
 * Reshuffles the whole deck until the number of gold babies fits. Discarding
 * complete deals keeps every remaining deal equally likely, which swapping
 * single cards would not. Nobody has seen a card at this point.
 */
export function dealDualHands(
  playerIds: readonly string[],
  board: DualBoardConfiguration,
  random: RandomSource,
): DualDeal {
  const limit = Number(board.ruleSelections[GOLD_BABY_LIMIT_FIELD]);
  const cards = buildDeck(
    Object.fromEntries(
      FIRST_DUAL_BOARD.roles.map((role) => [role.id, role.defaultCount]),
    ),
  );
  if (cards.length !== playerIds.length * 2 + 1) {
    throw new RoomError('INVALID_BOARD');
  }

  for (let attempt = 0; attempt < MAX_DEAL_ATTEMPTS; attempt += 1) {
    const [hostCardId, ...deck] = shuffle(cards, random) as [
      string,
      ...string[],
    ];
    const pairs = playerIds.map(
      (_, index) => [deck[index * 2], deck[index * 2 + 1]] as [string, string],
    );
    const goldBabies = pairs.filter((pair) => isGoldBaby(pair, board)).length;
    if (goldBabies < 1 || goldBabies > limit) continue;

    return {
      hostCardId,
      hands: Object.fromEntries(
        playerIds.map((playerId, index) => [
          playerId,
          {
            cardIds: pairs[index] as [string, string],
            upperIndex: 0,
            isConfirmed: false,
            hasAcknowledgedGoldBaby: false,
          },
        ]),
      ),
    };
  }
  throw new RoomError('INVALID_BOARD');
}
