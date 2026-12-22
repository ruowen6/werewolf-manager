import { describe, expect, it } from 'vitest';

import { TEST_DUAL_BOARD } from '../../test/room-backend';
import { DRAFT_BOARD_SETUP } from '../rules/draft-board-setup';
import { findBoardProblem, type DualBoardConfiguration } from '../rooms/board';
import type { RandomSource } from '../rooms/dealing';
import {
  FIRST_DUAL_BOARD,
  GOLD_BABY_LIMIT_FIELD,
  IDIOT_GROUP_FIELD,
} from './first-board';
import { belongsToWerewolves, dealDualHands, isGoldBaby } from './hands';

const PLAYERS = ['p2', 'p3', 'p4', 'p5', 'p6', 'p7'];

function seededRandom(seed: number): RandomSource {
  let state = seed;
  return {
    integer(maxExclusive) {
      state = (state * 48271) % 2147483647;
      return state % maxExclusive;
    },
  };
}

function board(selections: Record<string, string>): DualBoardConfiguration {
  return {
    ...TEST_DUAL_BOARD,
    ruleSelections: { ...TEST_DUAL_BOARD.ruleSelections, ...selections },
  };
}

function countGoldBabies(rules: DualBoardConfiguration, seed: number): number {
  const { hands } = dealDualHands(PLAYERS, rules, seededRandom(seed));
  return Object.values(hands).filter((hand) => isGoldBaby(hand.cardIds, rules))
    .length;
}

describe('双身份第一套固定板', () => {
  it('由 3 神、3 狼和 7 张平民牌组成，共 13 张', () => {
    const count = (group: string) =>
      FIRST_DUAL_BOARD.roles.filter((role) => role.group === group).length;
    expect([count('god'), count('werewolf'), count('villager')]).toEqual([
      3, 3, 7,
    ]);
    expect(FIRST_DUAL_BOARD.participantCount * 2 - 1).toBe(13);
  });

  it('只接受已有的规则选项', () => {
    expect(findBoardProblem(TEST_DUAL_BOARD, DRAFT_BOARD_SETUP)).toBeNull();
    for (const selections of [
      { [GOLD_BABY_LIMIT_FIELD]: '0' },
      { [IDIOT_GROUP_FIELD]: 'werewolf' },
      { unknown: 'x' },
    ] as Record<string, string>[]) {
      expect(findBoardProblem(board(selections), DRAFT_BOARD_SETUP)).toBe(
        'INVALID_RULE_SELECTION',
      );
    }
  });
});

describe('金宝宝与阵营', () => {
  it('只有两张平民牌才是金宝宝', () => {
    expect(isGoldBaby(['elder', 'crow'], TEST_DUAL_BOARD)).toBe(true);
    expect(isGoldBaby(['elder', 'seer'], TEST_DUAL_BOARD)).toBe(false);
    expect(isGoldBaby(['wolf', 'crow'], TEST_DUAL_BOARD)).toBe(false);
  });

  it('白痴算神职时不能组成金宝宝', () => {
    const idiotIsGod = board({ [IDIOT_GROUP_FIELD]: 'god' });
    expect(isGoldBaby(['idiot', 'crow'], TEST_DUAL_BOARD)).toBe(true);
    expect(isGoldBaby(['idiot', 'crow'], idiotIsGod)).toBe(false);
  });

  it('任意一张是狼人牌，就属于狼人阵营', () => {
    expect(belongsToWerewolves(['elder', 'hidden_wolf'])).toBe(true);
    expect(belongsToWerewolves(['seer', 'crow'])).toBe(false);
  });
});

describe('双身份发牌', () => {
  it.each(['1', '2', '3'])('金宝宝至少 1 名，且不超过上限 %s', (limit) => {
    const rules = board({ [GOLD_BABY_LIMIT_FIELD]: limit });
    const seen = new Set<number>();
    for (let seed = 1; seed <= 400; seed += 1) {
      seen.add(countGoldBabies(rules, seed));
    }
    // Every allowed number occurs, so the redraw does not favour one.
    expect([...seen].sort()).toEqual(
      Array.from({ length: Number(limit) }, (_, index) => index + 1),
    );
  });

  it('不会多发或漏发任何一张牌', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const deal = dealDualHands(PLAYERS, TEST_DUAL_BOARD, seededRandom(seed));
      const cards = [
        deal.hostCardId,
        ...Object.values(deal.hands).flatMap((hand) => hand.cardIds),
      ];
      expect(cards.sort()).toEqual(
        FIRST_DUAL_BOARD.roles.map((role) => role.id).sort(),
      );
    }
  });

  it('上帝可能拿到任何一张牌', () => {
    const hostCards = new Set<string>();
    for (let seed = 1; seed <= 600; seed += 1) {
      hostCards.add(
        dealDualHands(PLAYERS, TEST_DUAL_BOARD, seededRandom(seed)).hostCardId,
      );
    }
    expect(hostCards.size).toBe(13);
  });

  it('随机源始终给不出合格结果时会报错，而不是一直重抽', () => {
    // Swapping each card with itself keeps the catalogue order, in which the
    // last three pairs are all civilians: one too many for either limit.
    const unshuffled: RandomSource = { integer: (max) => max - 1 };
    expect(() =>
      dealDualHands(PLAYERS, TEST_DUAL_BOARD, unshuffled),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_BOARD' }));
    const unlimited = board({ [GOLD_BABY_LIMIT_FIELD]: '3' });
    expect(dealDualHands(PLAYERS, unlimited, unshuffled).hostCardId).toBe(
      'wolf_king',
    );
  });
});
