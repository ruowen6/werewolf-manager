import { describe, expect, it } from 'vitest';

import { TEST_DUAL_BOARD } from '../../test/room-backend';
import type { DualBoardConfiguration } from '../rooms/board';
import type { RoomErrorCode } from '../rooms/errors';
import {
  SEER_RESULT_FIELD,
  WITCH_BOTH_POTIONS_FIELD,
  WITCH_FIRST_NIGHT_SELF_SAVE_FIELD,
} from './first-board';
import {
  advanceNight,
  confirmWolfProposal,
  continueAfterCandidate,
  createGame,
  endGame,
  getCard,
  getCurrentStepId,
  getStepActors,
  getStepPanel,
  getVictory,
  inspect,
  returnToPreviousStep,
  setHostAction,
  settleNight,
  submitPlayerAction,
  type DualGame,
  type GameCard,
  type NightAction,
} from './game';
import { correctCard } from './corrections';
import { closeSettlement, continueDay, decideShot } from './day';
import { getNightStepIds, type NightStepId } from './night-steps';

/** Seats 5 and 6 are gold babies. Seer, hidden wolf and crow start below. */
const TABLE: Record<number, [string, string]> = {
  2: ['wolf', 'seer'],
  3: ['wolf_king', 'bomb'],
  4: ['witch', 'hidden_wolf'],
  5: ['elder', 'crow'],
  6: ['old_rogue', 'idiot'],
  7: ['hunter', 'sequence_prince'],
};

function newGame(): DualGame {
  const seats = Object.keys(TABLE).map(Number);
  return createGame(
    {
      hostCardId: 'gravedigger',
      hands: Object.fromEntries(
        seats.map((seat) => [
          `p${seat}`,
          {
            cardIds: TABLE[seat] as [string, string],
            upperIndex: 0 as const,
            isConfirmed: true,
            hasAcknowledgedGoldBaby: false,
          },
        ]),
      ),
    },
    new Map(seats.map((seat) => [`p${seat}`, seat])),
  );
}

function board(selections: Record<string, string>): DualBoardConfiguration {
  return {
    ...TEST_DUAL_BOARD,
    ruleSelections: { ...TEST_DUAL_BOARD.ruleSelections, ...selections },
  };
}

/** Puts the table into a later state without playing up to it. */
function withStatuses(
  game: DualGame,
  statuses: Record<string, GameCard['status']>,
): DualGame {
  return {
    ...game,
    cards: game.cards.map((card) => ({
      ...card,
      status: statuses[card.key] ?? card.status,
    })),
  };
}

const target = (seat: number | null): NightAction => ({ kind: 'target', seat });
const witch = (save: boolean, poisonSeat: number | null): NightAction => ({
  kind: 'witch',
  save,
  poisonSeat,
});

/** Plays the rest of the night; steps without a choice are passed. */
function playNight(
  game: DualGame,
  choices: Partial<Record<NightStepId, NightAction>>,
  rules = TEST_DUAL_BOARD,
): DualGame {
  let current = game;
  for (;;) {
    const stepId = getCurrentStepId(current, rules);
    if (!stepId) return current;
    const choice = choices[stepId];
    if (choice) current = setHostAction(current, rules, stepId, choice);
    current = advanceNight(current, rules, stepId, true);
  }
}

function settle(
  game: DualGame,
  choices: Partial<Record<NightStepId, NightAction>>,
  rules = TEST_DUAL_BOARD,
): DualGame {
  return settleNight(playNight(game, choices, rules), rules);
}

function goTo(
  game: DualGame,
  stepId: NightStepId,
  choices: Partial<Record<NightStepId, NightAction>> = {},
  rules = TEST_DUAL_BOARD,
): DualGame {
  let current = game;
  while (getCurrentStepId(current, rules) !== stepId) {
    const id = getCurrentStepId(current, rules) as NightStepId;
    const choice = choices[id];
    if (choice) current = setHostAction(current, rules, id, choice);
    current = advanceNight(current, rules, id, true);
  }
  return current;
}

const announce = (game: DualGame) => closeSettlement(game, TEST_DUAL_BOARD);

/** A day on which nobody votes, shoots or uses a skill. */
function toNextNight(game: DualGame): DualGame {
  let current = game;
  while (current.stage !== 'night') {
    if (current.stage === 'shooting') {
      current = decideShot(current, TEST_DUAL_BOARD, null);
    } else if (current.stage === 'settling') {
      current = announce(current);
    } else {
      current = continueDay(current, TEST_DUAL_BOARD, current.dayStep, true);
    }
  }
  return current;
}

function statusOf(game: DualGame, key: string) {
  return getCard(game, key).status;
}

function expectCode(action: () => unknown, code: RoomErrorCode) {
  expect(action).toThrowError(expect.objectContaining({ code }));
}

describe('夜间环节', () => {
  it('首夜没有守墓人，之后每晚都有；与谁存活无关', () => {
    const first = getNightStepIds(1, TEST_DUAL_BOARD);
    expect(first).toEqual([
      'elder',
      'wolf-team',
      'hidden-wolf',
      'witch',
      'hunter-status',
      'wolf-king-status',
      'crow',
      'seer',
    ]);
    expect(getNightStepIds(2, TEST_DUAL_BOARD)).toEqual([
      ...first.slice(0, 7),
      'gravedigger',
      'seer',
    ]);
  });

  it('角色全部出局后，仍然逐个经过所有环节', () => {
    const everyoneDead = withStatuses(
      newGame(),
      Object.fromEntries(newGame().cards.map((card) => [card.key, 'dead'])),
    );
    const visited: string[] = [];
    let game = everyoneDead;
    for (;;) {
      const stepId = getCurrentStepId(game, TEST_DUAL_BOARD);
      if (!stepId) break;
      visited.push(stepId);
      game = advanceNight(game, TEST_DUAL_BOARD, stepId);
    }
    expect(visited).toEqual(getNightStepIds(1, TEST_DUAL_BOARD));
  });

  it('下牌没有生效，不能行动', () => {
    const game = goTo(newGame(), 'seer');
    expect(getStepActors(game, 'seer')).toEqual([]);
    expectCode(
      () =>
        submitPlayerAction(game, TEST_DUAL_BOARD, {
          seat: 2,
          stepId: 'seer',
          action: target(3),
        }),
      'NOT_YOUR_TURN',
    );
  });

  it('还没有选择时不能继续，除非上帝记为放弃', () => {
    expectCode(
      () => advanceNight(newGame(), TEST_DUAL_BOARD, 'elder'),
      'ACTION_MISSING',
    );
    const passed = advanceNight(newGame(), TEST_DUAL_BOARD, 'elder', true);
    expect(passed.actions.elder).toMatchObject({
      action: target(null),
      by: 'host',
    });
  });
});

describe('狼队', () => {
  const choose = (game: DualGame, seat: number, choice: number | null) =>
    submitPlayerAction(game, TEST_DUAL_BOARD, {
      seat,
      stepId: 'wolf-team',
      action: target(choice),
    });

  it('任何一名狼人选定后，等上帝确认才算数', () => {
    const start = goTo(newGame(), 'wolf-team');
    const decided = choose(start, 2, 5);
    expect(decided.wolfProposal).toEqual({ target: 5, bySeat: 2 });
    expect(decided.actions['wolf-team']).toBeUndefined();

    const confirmed = confirmWolfProposal(decided, TEST_DUAL_BOARD);
    expect(confirmed.actions['wolf-team']).toMatchObject({
      action: target(5),
      by: 'player',
    });
    expectCode(() => choose(confirmed, 3, 6), 'ACTION_DONE');
  });

  it('确认之前队友可以改，以最后的选择为准', () => {
    const start = goTo(newGame(), 'wolf-team');
    const changed = choose(choose(start, 2, 5), 3, 6);
    expect(changed.wolfProposal).toEqual({ target: 6, bySeat: 3 });
  });

  it('和狼人核对后不对时，上帝可以直接更改', () => {
    const decided = choose(goTo(newGame(), 'wolf-team'), 2, 5);
    const changed = setHostAction(
      decided,
      TEST_DUAL_BOARD,
      'wolf-team',
      target(7),
    );
    expect(changed.actions['wolf-team']).toMatchObject({
      action: target(7),
      by: 'host',
    });
  });

  it('已经选定但还没确认时，不能当作放弃跳过', () => {
    const decided = choose(goTo(newGame(), 'wolf-team'), 2, 5);
    expectCode(
      () => advanceNight(decided, TEST_DUAL_BOARD, 'wolf-team', true),
      'ACTION_MISSING',
    );
    expectCode(
      () => confirmWolfProposal(goTo(newGame(), 'wolf-team'), TEST_DUAL_BOARD),
      'ACTION_MISSING',
    );
  });

  it('可以决定空刀，也可以刀自己和队友', () => {
    const start = goTo(newGame(), 'wolf-team');
    for (const choice of [null, 2, 3]) {
      const confirmed = confirmWolfProposal(
        choose(start, 2, choice),
        TEST_DUAL_BOARD,
      );
      expect(confirmed.actions['wolf-team']?.action).toEqual(target(choice));
    }
  });

  it('没有生效的狼人时是空刀，环节照常经过', () => {
    const asleep = withStatuses(newGame(), {
      '2:upper': 'dead',
      '3:upper': 'dead',
    });
    const settled = settle(asleep, {});
    expect(settled.window).toMatchObject({ status: 'ready', deaths: [] });
  });
});

describe('隐狼', () => {
  const awake = { '4:upper': 'dead', '4:lower': 'active' } as const;

  it('还有其他狼牌活着时只能看队友，下牌的狼也算活着', () => {
    const game = withStatuses(newGame(), awake);
    expect(getStepPanel(game, TEST_DUAL_BOARD, 'hidden-wolf')).toEqual({
      kind: 'teammates',
      seats: [2, 3],
    });
    const oneAsleep = withStatuses(game, {
      '2:upper': 'dormant',
      '3:upper': 'dead',
    });
    expect(
      getStepPanel(oneAsleep, TEST_DUAL_BOARD, 'hidden-wolf'),
    ).toMatchObject({ kind: 'teammates' });
  });

  it('其他狼牌全部死亡后可以带刀', () => {
    const alone = withStatuses(newGame(), {
      ...awake,
      '2:upper': 'dead',
      '3:upper': 'dead',
    });
    const settled = settle(alone, { 'hidden-wolf': target(7) });
    expect(settled.window?.deaths).toEqual([
      { key: '7:upper', causes: ['wolf-attack'] },
    ]);
  });

  it('查验永远是好人；查具体角色时显示学到的身份', () => {
    const game = withStatuses(newGame(), {
      ...awake,
      '2:upper': 'dead',
      '2:lower': 'active',
    });
    expect(inspect(game, TEST_DUAL_BOARD, 4)).toEqual({
      kind: 'camp',
      camp: 'good',
    });
    expect(inspect(game, TEST_DUAL_BOARD, 3)).toEqual({
      kind: 'camp',
      camp: 'wolf',
    });

    const precise = board({ [SEER_RESULT_FIELD]: 'role' });
    expect(inspect(game, precise, 4)).toEqual({
      kind: 'unknown-role',
      camp: 'good',
    });
    const learned = goTo(
      game,
      'seer',
      { 'hidden-wolf-learn': target(7) },
      precise,
    );
    expect(inspect(learned, precise, 4)).toEqual({
      kind: 'role',
      roleId: 'hunter',
    });
    expect(getCard(learned, '4:lower').roleId).toBe('hidden_wolf');
  });
});

describe('统一结算', () => {
  it('天亮前谁也没有死，下牌也不会提前生效', () => {
    const settled = settle(newGame(), { 'wolf-team': target(5) });
    expect(statusOf(settled, '5:upper')).toBe('active');
    expect(statusOf(settled, '5:lower')).toBe('dormant');

    const dawn = announce(settled);
    expect(statusOf(dawn, '5:upper')).toBe('dead');
    expect(statusOf(dawn, '5:lower')).toBe('active');
    expect(dawn.news[0]).toMatchObject({ type: 'night', deadSeats: [5] });
  });

  it('狼刀和毒药命中同一张牌：只死一次，两个死因都保留，下牌不受伤', () => {
    const settled = settle(newGame(), {
      'wolf-team': target(5),
      witch: witch(false, 5),
    });
    expect(settled.window?.deaths).toEqual([
      { key: '5:upper', causes: ['wolf-attack', 'poison'] },
    ]);
    const dawn = announce(settled);
    expect(statusOf(dawn, '5:lower')).toBe('active');
    expect(getCard(dawn, '4:upper').resources).toEqual({
      antidote: 1,
      poison: 0,
    });
  });

  it('公布死亡只给座位号，按号码排列，不透露先后', () => {
    const dawn = announce(
      settle(newGame(), {
        'wolf-team': target(7),
        witch: witch(false, 2),
        elder: target(6),
      }),
    );
    expect(dawn.news).toEqual([
      { type: 'night', round: 1, deadSeats: [2, 7], silencedSeat: 6 },
    ]);
  });

  it('老流氓只中毒时，活过这一夜；同时中刀则当夜就死', () => {
    const poisoned = announce(settle(newGame(), { witch: witch(false, 6) }));
    expect(poisoned.news[0]).toMatchObject({ deadSeats: [] });
    expect(statusOf(poisoned, '6:upper')).toBe('active');
    expect(poisoned.delayedDeaths).toEqual([
      { key: '6:upper', cause: 'poison', round: 1 },
    ]);

    const both = settle(newGame(), {
      'wolf-team': target(6),
      witch: witch(false, 6),
    });
    expect(both.window?.deaths).toHaveLength(1);
  });

  it('枪牌中毒不能开枪；被刀则可以，下牌要等开枪之后', () => {
    const check = goTo(newGame(), 'hunter-status', { witch: witch(false, 7) });
    expect(getStepPanel(check, TEST_DUAL_BOARD, 'hunter-status')).toEqual({
      kind: 'shot-status',
      canShoot: false,
    });
    const poisoned = announce(settle(newGame(), { witch: witch(false, 7) }));
    expect(poisoned.pendingShotKeys).toEqual([]);
    expect(statusOf(poisoned, '7:lower')).toBe('active');

    const attacked = announce(settle(newGame(), { 'wolf-team': target(7) }));
    expect(attacked.pendingShotKeys).toEqual(['7:upper']);
    expect(statusOf(attacked, '7:lower')).toBe('dormant');
    expect(statusOf(toNextNight(attacked), '7:lower')).toBe('active');
  });
});

describe('女巫', () => {
  it('解药抵消狼刀并消耗；默认同一夜不能再用毒药', () => {
    const settled = settle(newGame(), {
      'wolf-team': target(5),
      witch: witch(true, null),
    });
    expect(settled.window?.deaths).toEqual([]);
    expect(getCard(settled, '4:upper').resources.antidote).toBe(0);

    const start = goTo(newGame(), 'witch', { 'wolf-team': target(5) });
    expectCode(
      () => setHostAction(start, TEST_DUAL_BOARD, 'witch', witch(true, 2)),
      'INVALID_ACTION',
    );
    const both = board({ [WITCH_BOTH_POTIONS_FIELD]: 'allowed' });
    expect(() =>
      setHostAction(start, both, 'witch', witch(true, 2)),
    ).not.toThrow();
  });

  it('没有人被刀时不能用解药；药用完后仍能看到刀口', () => {
    const quiet = goTo(newGame(), 'witch');
    expect(getStepPanel(quiet, TEST_DUAL_BOARD, 'witch')).toMatchObject({
      attackedSeat: null,
      saveBlockedBy: 'no-attack',
    });

    const saved = toNextNight(
      announce(
        settle(newGame(), {
          'wolf-team': target(5),
          witch: witch(true, null),
        }),
      ),
    );
    const later = goTo(saved, 'witch', { 'wolf-team': target(6) });
    expect(getStepPanel(later, TEST_DUAL_BOARD, 'witch')).toMatchObject({
      attackedSeat: 6,
      saveBlockedBy: 'no-antidote',
    });
  });

  it('首夜和后续夜晚的自救分别设置', () => {
    const attacked = { 'wolf-team': target(4) };
    const blockedBy = (game: DualGame, rules = TEST_DUAL_BOARD) => {
      const panel = getStepPanel(
        goTo(game, 'witch', attacked, rules),
        rules,
        'witch',
      );
      return panel.kind === 'witch' ? panel.saveBlockedBy : undefined;
    };
    expect(blockedBy(newGame())).toBeNull();
    expect(
      blockedBy(
        newGame(),
        board({ [WITCH_FIRST_NIGHT_SELF_SAVE_FIELD]: 'not-allowed' }),
      ),
    ).toBe('self-save');
    expect(blockedBy({ ...newGame(), round: 2 })).toBe('self-save');
  });
});

describe('连续两夜的限制', () => {
  it('长老不能连续禁言同一人；空选一夜后可以', () => {
    const next = (game: DualGame) => toNextNight(announce(game));
    const second = next(settle(newGame(), { elder: target(7) }));
    expectCode(
      () => setHostAction(second, TEST_DUAL_BOARD, 'elder', target(7)),
      'INVALID_ACTION',
    );
    const third = next(settle(second, { elder: target(null) }));
    expect(() =>
      setHostAction(third, TEST_DUAL_BOARD, 'elder', target(7)),
    ).not.toThrow();
  });
});

describe('胜负', () => {
  /** One life left for the gold babies, one wolf card left. */
  const endgame = () =>
    withStatuses(newGame(), {
      '3:upper': 'dead',
      '3:lower': 'active',
      '4:lower': 'dead',
      '5:upper': 'dead',
      '5:lower': 'dead',
      '6:upper': 'dead',
      '6:lower': 'active',
    });

  it('狼先刀死最后的金宝宝，即使末狼随后被毒死，仍以狼人先达成为准', () => {
    const settled = settle(endgame(), {
      'wolf-team': target(6),
      witch: witch(false, 2),
    });
    expect(settled.window).toMatchObject({
      status: 'candidate',
      candidate: { winner: 'wolf' },
    });
    // Reaching the condition does not end the game by itself.
    expect(settled.stage).toBe('settling');

    const continued = continueAfterCandidate(settled, TEST_DUAL_BOARD);
    expect(continued.window?.deaths.map((death) => death.key)).toEqual([
      '6:lower',
      '2:upper',
    ]);
    expect(continued.window?.candidate?.winner).toBe('good');
    expect(continued.decisiveWinner).toBe('wolf');
  });

  it('只看狼牌：狼人阵营的玩家还活着，好人也能获胜', () => {
    const settled = settle(endgame(), { witch: witch(false, 2) });
    expect(settled.window?.candidate?.winner).toBe('good');
    const over = endGame(settled, 'good');
    expect(over).toMatchObject({ stage: 'over', outcome: 'good' });
    expect(statusOf(over, '2:lower')).toBe('dormant');
  });

  it('没有生效的狼牌仍算活着', () => {
    const game = withStatuses(newGame(), {
      '2:upper': 'dead',
      '3:upper': 'dead',
    });
    expect(getVictory(game, TEST_DUAL_BOARD)).toEqual({
      good: false,
      wolf: false,
    });
  });
});

describe('上帝更正', () => {
  it('更正狼刀后，女巫要重新决定；不受影响的环节保留', () => {
    const game = goTo(newGame(), 'crow', {
      elder: target(7),
      'wolf-team': target(5),
      witch: witch(true, null),
    });
    const corrected = setHostAction(
      game,
      TEST_DUAL_BOARD,
      'wolf-team',
      target(6),
    );
    expect(getCurrentStepId(corrected, TEST_DUAL_BOARD)).toBe('witch');
    expect(corrected.actions.witch).toBeUndefined();
    expect(corrected.actions.elder?.action).toEqual(target(7));
    // The hunter's status does not depend on who was attacked.
    expect(corrected.actions['hunter-status']).toBeDefined();
  });

  it('更正不影响别人的信息时，停在原来的环节', () => {
    const game = goTo(newGame(), 'crow', { elder: target(7) });
    const corrected = setHostAction(game, TEST_DUAL_BOARD, 'elder', target(6));
    expect(getCurrentStepId(corrected, TEST_DUAL_BOARD)).toBe('crow');
  });

  it('不能提前替还没到的环节做决定', () => {
    expectCode(
      () => setHostAction(newGame(), TEST_DUAL_BOARD, 'witch', witch(false, 2)),
      'STEP_CHANGED',
    );
  });

  it('上一步会清除那一步的选择，让玩家重选', () => {
    const game = goTo(newGame(), 'hidden-wolf', { 'wolf-team': target(5) });
    const back = returnToPreviousStep(game, TEST_DUAL_BOARD);
    expect(getCurrentStepId(back, TEST_DUAL_BOARD)).toBe('wolf-team');
    expect(back.actions['wolf-team']).toBeUndefined();
    expect(back.wolfProposal).toBeNull();
  });

  it('可以复活一张牌：上牌复活后，下牌重新休眠', () => {
    const dawn = announce(settle(newGame(), { 'wolf-team': target(5) }));
    const revived = correctCard(dawn, TEST_DUAL_BOARD, '5:upper', {
      roleId: 'elder',
      status: 'active',
    });
    expect(statusOf(revived, '5:upper')).toBe('active');
    expect(statusOf(revived, '5:lower')).toBe('dormant');
    expect(revived.log.at(-1)).toMatchObject({
      type: 'corrected',
      before: { status: 'dead' },
      after: { status: 'active' },
    });
  });

  it('可以判定一张牌死亡，下牌随即生效', () => {
    const dawn = announce(settle(newGame(), {}));
    const killed = correctCard(dawn, TEST_DUAL_BOARD, '2:upper', {
      roleId: 'wolf',
      status: 'dead',
    });
    expect(statusOf(killed, '2:lower')).toBe('active');
    expectCode(
      () =>
        correctCard(dawn, TEST_DUAL_BOARD, '2:lower', {
          roleId: 'seer',
          status: 'active',
        }),
      'INVALID_ACTION',
    );
  });

  it('改身份后重算金宝宝，并得到新角色自己的资源', () => {
    const dawn = announce(settle(newGame(), {}));
    const changed = correctCard(dawn, TEST_DUAL_BOARD, '5:lower', {
      roleId: 'witch',
      status: 'dormant',
    });
    expect(getCard(changed, '5:lower').resources).toEqual({
      antidote: 1,
      poison: 1,
    });
    const onlySix = withStatuses(changed, {
      '6:upper': 'dead',
      '6:lower': 'dead',
    });
    expect(getVictory(onlySix, TEST_DUAL_BOARD).wolf).toBe(true);
  });

  it('夜里改身份会回到第一个受影响的环节', () => {
    const game = goTo(newGame(), 'crow', { 'wolf-team': target(5) });
    const changed = correctCard(game, TEST_DUAL_BOARD, '7:upper', {
      roleId: 'witch',
      status: 'active',
    });
    expect(getCurrentStepId(changed, TEST_DUAL_BOARD)).toBe('witch');
    expect(changed.actions['wolf-team']).toBeDefined();
  });
});
