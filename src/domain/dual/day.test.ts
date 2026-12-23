import { describe, expect, it } from 'vitest';

import { TEST_DUAL_BOARD } from '../../test/room-backend';
import type { DualBoardConfiguration } from '../rooms/board';
import type { RoomErrorCode } from '../rooms/errors';
import { correctCard } from './corrections';
import {
  castBallot,
  closeSettlement,
  continueDay,
  decideIdiot,
  decidePrince,
  decideShot,
  getPublicStage,
  getShotOptions,
  getVoteCandidates,
  getVoters,
} from './day';
import { BOMB_SKILLS_FIELD, DAWN_ORDER_FIELD } from './first-board';
import {
  continueAfterCandidate,
  createGame,
  getCard,
  getStepPanel,
  type DayStep,
  type DualGame,
  type GameCard,
} from './game';

/** Everyone's upper card is awake; seats 5 and 6 are gold babies. */
const TABLE: Record<number, [string, string]> = {
  2: ['wolf', 'seer'],
  3: ['wolf_king', 'gravedigger'],
  4: ['hunter', 'hidden_wolf'],
  5: ['bomb', 'crow'],
  6: ['old_rogue', 'elder'],
  7: ['idiot', 'witch'],
};

function board(selections: Record<string, string>): DualBoardConfiguration {
  return {
    ...TEST_DUAL_BOARD,
    ruleSelections: { ...TEST_DUAL_BOARD.ruleSelections, ...selections },
  };
}

function gameAt(dayStep: DayStep, patch: Partial<DualGame> = {}): DualGame {
  const seats = Object.keys(TABLE).map(Number);
  const game = createGame(
    {
      hostCardId: 'sequence_prince',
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
  const opened: DualGame = { ...game, stage: 'day', dayStep, ...patch };
  return dayStep === 'vote'
    ? {
        ...opened,
        vote: { stage: 'first', pkSeats: [], ballots: {}, record: null },
      }
    : opened;
}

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

const next = (game: DualGame, pass = false, rules = TEST_DUAL_BOARD) =>
  continueDay(game, rules, game.dayStep, pass);
const close = (game: DualGame, rules = TEST_DUAL_BOARD) =>
  closeSettlement(game, rules);
const shoot = (game: DualGame, seat: number | null, rules = TEST_DUAL_BOARD) =>
  decideShot(game, rules, seat);

/** Casts the given ballots; everyone else abstains. Then counts. */
function vote(game: DualGame, ballots: Record<number, number>): DualGame {
  const cast = Object.entries(ballots).reduce(
    (current, [voter, target]) => castBallot(current, Number(voter), target),
    game,
  );
  return next(cast, true);
}

const statusOf = (game: DualGame, key: string) => getCard(game, key).status;
const deadKeys = (game: DualGame) =>
  game.window?.deaths.map((death) => death.key) ?? [];

function expectCode(action: () => unknown, code: RoomErrorCode) {
  expect(action).toThrowError(expect.objectContaining({ code }));
}

describe('投票', () => {
  it('每人一票，可以投自己；票数最多的人被放逐，只死一张牌', () => {
    const counted = vote(gameAt('vote'), { 2: 2, 3: 5, 4: 2 });
    expect(counted.vote?.record).toMatchObject({
      outcome: 'single',
      leadingSeats: [2],
      abstainedSeats: [5, 6, 7],
      totals: [
        { seat: 2, votes: 2, voterSeats: [2, 4] },
        { seat: 5, votes: 1, voterSeats: [3] },
      ],
    });
    const settled = next(counted, true);
    expect(deadKeys(settled)).toEqual(['2:upper']);
    const evening = close(settled);
    expect(evening.dayStep).toBe('evening');
    expect(statusOf(evening, '2:lower')).toBe('active');
    expect(evening.lastExiledKey).toBe('2:upper');
  });

  it('计票前可以改票；没有投完时不能计票，除非记为弃票', () => {
    const changed = castBallot(castBallot(gameAt('vote'), 2, 3), 2, 4);
    expect(changed.vote?.ballots).toEqual({ 2: 4 });
    expectCode(() => next(changed), 'ACTION_MISSING');
    expect(next(changed, true).vote?.record?.abstainedSeats).toHaveLength(5);
  });

  it('乌鸦的诅咒多算一票，没有人投也算', () => {
    const cursed = gameAt('vote', { cursedSeat: 6 });
    const tie = vote(cursed, { 3: 2 });
    expect(tie.vote?.record).toMatchObject({
      outcome: 'tie',
      leadingSeats: [2, 6],
    });
    expect(vote(cursed, {}).vote?.record).toMatchObject({
      outcome: 'single',
      totals: [{ seat: 6, votes: 1, voterSeats: [], crowBonus: 1 }],
    });
  });

  it('全员弃票时没有人被放逐', () => {
    const evening = next(vote(gameAt('vote'), {}), true);
    expect(evening).toMatchObject({ dayStep: 'evening', window: null });
    expect(evening.news.at(-1)).toEqual({ type: 'no-exile' });
  });

  it('首次平票进入 PK：只能投 PK 台，台上的人不能投；再平票则无人放逐', () => {
    const pk = next(vote(gameAt('vote'), { 4: 3, 5: 2 }), true);
    expect(pk.vote).toMatchObject({ stage: 'pk', pkSeats: [2, 3] });
    expect(getVoteCandidates(pk)).toEqual([2, 3]);
    expect(getVoters(pk)).toEqual([4, 5, 6, 7]);
    expectCode(() => castBallot(pk, 2, 3), 'NOT_YOUR_TURN');
    expectCode(() => castBallot(pk, 5, 4), 'INVALID_ACTION');

    const evening = next(vote(pk, { 4: 3, 5: 2 }), true);
    expect(evening.dayStep).toBe('evening');
    expect(evening.news.at(-1)).toEqual({ type: 'no-exile' });
  });

  it('上帝不能投票，PK 也不能，但仍然可以被投票放逐', () => {
    const voting = gameAt('vote');
    expect(getVoters(voting)).toEqual([2, 3, 4, 5, 6, 7]);
    expectCode(() => castBallot(voting, 1, 2), 'NOT_YOUR_TURN');
    const pk = next(vote(voting, { 4: 3, 5: 2 }), true);
    expectCode(() => castBallot(pk, 1, 2), 'NOT_YOUR_TURN');

    const counted = vote(voting, { 4: 1, 5: 1 });
    expect(counted.vote?.record?.abstainedSeats).not.toContain(1);
    expect(deadKeys(next(counted, true))).toEqual(['1:god']);
  });

  it('完全出局的人不能投票，也不能被投', () => {
    const game = withStatuses(gameAt('vote'), {
      '2:upper': 'dead',
      '2:lower': 'dead',
    });
    expect(getVoters(game)).not.toContain(2);
    expectCode(() => castBallot(game, 3, 2), 'INVALID_ACTION');
  });
});

describe('定序王子', () => {
  it('首次投票后可以作废结果重新投票，每局一次', () => {
    const counted = vote(gameAt('vote'), { 2: 5, 3: 5 });
    expect(counted.prince.offer).toBe('open');
    expectCode(() => next(counted), 'ACTION_MISSING');

    const again = decidePrince(counted, true);
    expect(again).toMatchObject({
      dayStep: 'vote',
      vote: { stage: 'first', ballots: {}, record: null },
    });
    expect(again.news.at(-1)).toEqual({ type: 'prince', seat: 1 });
    expect(vote(again, { 2: 5 }).prince).toEqual({
      isUsed: true,
      offer: null,
    });
  });

  it('首次投票平票时也可以发动；PK 之后不再询问', () => {
    const tie = vote(gameAt('vote'), { 4: 3, 5: 2 });
    expect(tie.prince.offer).toBe('open');
    const pk = next(decidePrince(tie, false));
    expect(vote(pk, { 5: 2 }).prince.offer).toBeNull();
  });

  it('没有生效的定序王子时不询问', () => {
    const game = withStatuses(gameAt('vote'), { '1:god': 'dead' });
    const counted = vote(game, { 2: 5 });
    expect(counted.prince.offer).toBeNull();
    expectCode(() => decidePrince(counted, true), 'NOT_YOUR_TURN');
  });
});

describe('白痴', () => {
  const exiled = () => next(vote(gameAt('vote'), { 2: 7, 3: 7 }), true);

  it('翻牌后免疫放逐，之后不能投票，但仍可被投', () => {
    const waiting = exiled();
    expect(waiting.dayStep).toBe('idiot');
    const shown = decideIdiot(waiting, TEST_DUAL_BOARD, true);
    expect(shown.dayStep).toBe('evening');
    expect(statusOf(shown, '7:upper')).toBe('active');
    expect(shown.lastExiledKey).toBeNull();
    expect(getVoters(shown)).not.toContain(7);
    expect(getVoteCandidates(shown)).toContain(7);
  });

  it('不翻牌则正常死亡', () => {
    const settled = decideIdiot(exiled(), TEST_DUAL_BOARD, false);
    expect(deadKeys(settled)).toEqual(['7:upper']);
  });

  it('等待白痴决定时，公开画面仍是投票结果', () => {
    expect(getPublicStage(exiled())).toBe('vote-result');
  });
});

describe('开枪', () => {
  it('被放逐的猎人可以带走一名玩家，也可以放弃', () => {
    const shooting = next(vote(gameAt('vote'), { 2: 4 }), true);
    expect(shooting).toMatchObject({
      stage: 'shooting',
      shooterKey: '4:upper',
    });
    expect(getPublicStage(shooting)).toBe('vote-result');

    const fired = shoot(shooting, 2);
    expect(deadKeys(fired)).toEqual(['4:upper', '2:upper']);
    expect(getCard(fired, '4:upper').resources.shot).toBe(0);
    const evening = close(fired);
    expect(evening.news.slice(-2)).toEqual([
      { type: 'shot', bySeat: 4, targetSeat: 2 },
      { type: 'deaths', kind: 'exile', seats: [2, 4] },
    ]);

    const declined = shoot(shooting, null);
    expect(deadKeys(declined)).toEqual(['4:upper']);
    expect(getCard(declined, '4:upper').resources.shot).toBe(1);
    // Declining is not made public; it would show that there was a gun.
    expect(close(declined).news.at(-1)).toMatchObject({ type: 'deaths' });
  });

  it('被枪打死的狼王可以继续开枪，但不能选正在死亡的牌', () => {
    const shooting = next(vote(gameAt('vote'), { 2: 4 }), true);
    const chain = shoot(shooting, 3);
    expect(chain).toMatchObject({
      stage: 'shooting',
      shooterKey: '3:upper',
    });
    const blocked = getShotOptions(chain).filter((option) => option.blockedBy);
    expect(blocked.map((option) => option.seat)).toEqual([3, 4]);
    expectCode(() => shoot(chain, 4), 'INVALID_ACTION');
    expect(deadKeys(shoot(chain, 2))).toEqual([
      '4:upper',
      '3:upper',
      '2:upper',
    ]);
  });

  it('夜里死的枪牌天亮后才开枪；结束后下牌才生效', () => {
    const dawn = withStatuses(gameAt('dawn'), { '4:upper': 'dead' });
    const shooting = next({
      ...dawn,
      pendingShotKeys: ['4:upper'],
      dawnQueue: ['shots', 'bomb'],
    });
    expect(shooting.stage).toBe('shooting');
    expect(getPublicStage(shooting)).toBe('dawn');
    expectCode(() => shoot(shooting, 4), 'INVALID_ACTION');
    const speeches = close(shoot(shooting, 2));
    expect(speeches.dayStep).toBe('speeches');
    expect(statusOf(speeches, '4:lower')).toBe('active');
    expect(statusOf(speeches, '2:lower')).toBe('active');
  });

  it('打中老流氓不会立刻死；白天放逐后打中，要到第二天发言结束', () => {
    const shooting = next(vote(gameAt('vote'), { 2: 4 }), true);
    const evening = close(shoot(shooting, 6));
    expect(statusOf(evening, '6:upper')).toBe('active');
    expect(evening.delayedDeaths).toEqual([
      { key: '6:upper', cause: 'shot', round: 2 },
    ]);
    const sameDay = next({ ...evening, stage: 'day', dayStep: 'speeches' });
    expect(sameDay.dayStep).toBe('vote');
    const nextDay = next({
      ...evening,
      round: 2,
      stage: 'day',
      dayStep: 'speeches',
    });
    expect(deadKeys(nextDay)).toEqual(['6:upper']);
  });
});

describe('老流氓', () => {
  it('中毒后到发言结束、投票之前死亡，换上的下牌可以投票', () => {
    const speeches = gameAt('speeches', {
      delayedDeaths: [{ key: '6:upper', cause: 'poison', round: 1 }],
    });
    const settled = next(speeches);
    expect(settled.window).toMatchObject({
      kind: 'rogue',
      deaths: [{ key: '6:upper', causes: ['poison'] }],
    });
    expect(getPublicStage(settled)).toBe('speeches');
    const voting = close(settled);
    expect(voting.dayStep).toBe('vote');
    expect(getVoters(voting)).toContain(6);
    expect(statusOf(voting, '6:lower')).toBe('active');
  });
});

describe('炸弹人', () => {
  const queue = (order: string) =>
    order === 'bomb-first'
      ? (['bomb', 'shots'] as const)
      : (['shots', 'bomb'] as const);

  it('被放逐后，第二天炸死投票给她的人；乌鸦加票不算人', () => {
    const cursed = gameAt('vote', { cursedSeat: 5 });
    const evening = close(next(vote(cursed, { 2: 5, 7: 5 }), true));
    expect(evening.armedBomb).toEqual({
      key: '5:upper',
      seats: [2, 7],
      round: 2,
    });

    const exploding = next({
      ...evening,
      round: 2,
      stage: 'day',
      dayStep: 'dawn',
      dawnQueue: queue('shots-first'),
    });
    expect(exploding.window).toMatchObject({
      kind: 'bomb',
      deaths: [
        { key: '2:upper', causes: ['bomb'] },
        { key: '7:upper', causes: ['bomb'] },
      ],
    });
    // The lower cards wake at once and take part in this day.
    const speeches = close(exploding);
    expect(speeches.dayStep).toBe('speeches');
    expect(statusOf(speeches, '2:lower')).toBe('active');
  });

  it('炸中的是第二天生效的牌', () => {
    const swapped = withStatuses(gameAt('dawn'), {
      '2:upper': 'dead',
      '2:lower': 'active',
    });
    const exploding = next({
      ...swapped,
      dawnQueue: queue('shots-first'),
      armedBomb: { key: '5:upper', seats: [2], round: 1 },
    });
    expect(deadKeys(exploding)).toEqual(['2:lower']);
  });

  it('同时炸死最后的狼牌和最后的金宝宝时是平局', () => {
    const last = withStatuses(gameAt('dawn'), {
      '3:upper': 'dead',
      '4:lower': 'dead',
      '5:upper': 'dead',
      '5:lower': 'dead',
      '6:upper': 'dead',
      '6:lower': 'active',
    });
    const exploding = next({
      ...last,
      dawnQueue: queue('shots-first'),
      armedBomb: { key: '5:upper', seats: [2, 6], round: 1 },
    });
    expect(exploding.window?.candidate?.winner).toBe('draw');
  });

  describe('天亮时开枪和爆炸同时发生', () => {
    /** The hunter of seat 4 died at night and had voted for the bomb. */
    const morning = (order: string) =>
      withStatuses(
        gameAt('dawn', {
          pendingShotKeys: ['4:upper'],
          dawnQueue: queue(order),
          armedBomb: { key: '5:upper', seats: [4], round: 1 },
        }),
        { '4:upper': 'dead', '5:upper': 'dead', '5:lower': 'active' },
      );

    it('先开枪：开枪后换上的下牌会被炸到', () => {
      const shooting = next(morning('shots-first'));
      expect(shooting.window?.kind).toBe('shots');
      const exploding = close(shoot(shooting, null));
      expect(exploding.window?.kind).toBe('bomb');
      expect(deadKeys(exploding)).toEqual(['4:lower']);
    });

    it('先爆炸：等待开枪的人没有生效的牌，不会被炸到', () => {
      const shooting = next(morning('bomb-first'));
      expect(shooting.window?.kind).toBe('shots');
      expect(shooting.armedBomb).toBeNull();
      const speeches = close(shoot(shooting, null));
      expect(speeches.dayStep).toBe('speeches');
      expect(statusOf(speeches, '4:lower')).toBe('active');
    });

    it('天亮时的顺序来自上帝的配置', () => {
      const settledNight = (rules: DualBoardConfiguration) =>
        closeSettlement(
          {
            ...gameAt('dawn'),
            stage: 'settling',
            heldNights: [{ round: 1, effects: [], silencedSeat: null }],
            window: {
              kind: 'night',
              status: 'ready',
              effects: [],
              deaths: [],
              candidate: null,
              shots: [],
            },
          },
          rules,
        ).dawnQueue;
      expect(settledNight(TEST_DUAL_BOARD)).toEqual(['shots', 'bomb']);
      expect(settledNight(board({ [DAWN_ORDER_FIELD]: 'bomb-first' }))).toEqual(
        ['bomb', 'shots'],
      );
    });
  });

  it('被炸死的猎人能否开枪由配置决定，默认不能', () => {
    const morning = gameAt('dawn', {
      dawnQueue: queue('shots-first'),
      armedBomb: { key: '5:upper', seats: [4], round: 1 },
    });
    expect(next(morning).stage).toBe('settling');
    const kept = board({ [BOMB_SKILLS_FIELD]: 'kept' });
    expect(next(morning, false, kept)).toMatchObject({
      stage: 'shooting',
      shooterKey: '4:upper',
    });
  });
});

describe('守墓人', () => {
  it('夜里得知上一个白天被放逐的牌是好是坏', () => {
    const evening = close(next(vote(gameAt('vote'), { 3: 2 }), true));
    const night = next(evening);
    expect(night).toMatchObject({ stage: 'night', round: 2 });
    expect(getStepPanel(night, TEST_DUAL_BOARD, 'gravedigger')).toEqual({
      kind: 'exile-result',
      camp: 'wolf',
    });
  });
});

describe('白天的胜负与更正', () => {
  it('放逐最后一张狼牌后可以继续，猎人开枪仍会结算', () => {
    const last = withStatuses(gameAt('vote'), {
      '2:upper': 'dead',
      '2:lower': 'active',
      '4:upper': 'dead',
      '4:lower': 'dead',
    });
    const candidate = next(vote(last, { 5: 3 }), true);
    expect(candidate).toMatchObject({
      stage: 'settling',
      decisiveWinner: 'good',
    });
    // The wolf king still gets the shot once the host plays on.
    const shooting = continueAfterCandidate(candidate, TEST_DUAL_BOARD);
    expect(shooting.shooterKey).toBe('3:upper');
  });

  it('上帝判定猎人死亡时，可以允许开枪；之后回到原来的环节', () => {
    const speeches = gameAt('speeches');
    const allowed = correctCard(speeches, TEST_DUAL_BOARD, '4:upper', {
      roleId: 'hunter',
      status: 'dead',
      allowsSkill: true,
    });
    expect(allowed).toMatchObject({
      stage: 'shooting',
      shooterKey: '4:upper',
    });
    expect(getPublicStage(allowed)).toBe('speeches');
    expect(statusOf(allowed, '4:lower')).toBe('dormant');
    const resumed = close(shoot(allowed, 2));
    expect(resumed).toMatchObject({ stage: 'day', dayStep: 'speeches' });
    expect(statusOf(resumed, '4:lower')).toBe('active');

    const denied = correctCard(speeches, TEST_DUAL_BOARD, '4:upper', {
      roleId: 'hunter',
      status: 'dead',
      allowsSkill: false,
    });
    expect(denied.stage).toBe('day');
  });

  it('夜里判定死亡并允许开枪，要等到天亮', () => {
    const night: DualGame = { ...gameAt('dawn'), stage: 'night' };
    const corrected = correctCard(night, TEST_DUAL_BOARD, '4:upper', {
      roleId: 'hunter',
      status: 'dead',
      allowsSkill: true,
    });
    expect(corrected.stage).toBe('night');
    expect(corrected.pendingShotKeys).toEqual(['4:upper']);
    expect(statusOf(corrected, '4:lower')).toBe('dormant');
  });

  it('页面落后时，不能把别的环节往前推', () => {
    expectCode(
      () => continueDay(gameAt('vote'), TEST_DUAL_BOARD, 'dawn', true),
      'STEP_CHANGED',
    );
  });
});
