import { describe, expect, it } from 'vitest';

import { TEST_DUAL_BOARD, TEST_SHERIFF_BOARD } from '../../test/room-backend';
import type { DualBoardConfiguration } from '../rooms/board';
import type { RoomErrorCode } from '../rooms/errors';
import { correctCard, correctSheriff } from './corrections';
import {
  castBallot,
  closeSettlement,
  continueDay,
  decideBadge,
  decideShot,
  getBadgeOptions,
  getPublicStage,
  getVoters,
} from './day';
import {
  answerSignUp,
  canAnybodyVote,
  castElectionBallot,
  continueElection,
  getCandidates,
  getElectionSeats,
  getElectionVoters,
  getPointOptions,
  maySelfDestruct,
  selfDestruct,
  setCandidacy,
  withdraw,
} from './election';
import {
  FULL_SIGN_UP_FIELD,
  HELD_POISON_GUN_FIELD,
  HELD_SILENCE_FIELD,
} from './first-board';
import {
  advanceNight,
  createGame,
  getActiveCard,
  getCard,
  getCurrentStepId,
  getSheriffSeat,
  getStepActors,
  getStepPanel,
  setHostAction,
  settleNight,
  type DualGame,
  type GameCard,
  type NightAction,
} from './game';
import type { NightStepId } from './night-steps';

/** The wolf on seat 2 may blow up; its lower card is the seer. */
const TABLE: Record<number, [string, string]> = {
  2: ['wolf', 'seer'],
  3: ['wolf_king', 'bomb'],
  4: ['witch', 'hidden_wolf'],
  5: ['hunter', 'crow'],
  6: ['old_rogue', 'elder'],
  7: ['idiot', 'gravedigger'],
};
const RULES = TEST_SHERIFF_BOARD;

function newGame(): DualGame {
  const seats = Object.keys(TABLE).map(Number);
  return createGame(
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
}

type Choices = Partial<Record<NightStepId, NightAction>>;
const attack = (seat: number): Choices => ({
  'wolf-team': { kind: 'target', seat },
});
const poison = (seat: number): Choices => ({
  witch: { kind: 'witch', save: false, poisonSeat: seat },
});

/** Plays the night with these choices and ends it. */
function endNight(game: DualGame, choices: Choices = {}, rules = RULES) {
  let current = game;
  for (;;) {
    const stepId = getCurrentStepId(current, rules);
    if (!stepId) return settleNight(current, rules);
    const choice = choices[stepId];
    if (choice) current = setHostAction(current, rules, stepId, choice);
    current = advanceNight(current, rules, stepId, true);
  }
}

const go = (game: DualGame, pass = true) =>
  continueElection(game, RULES, game.election?.step ?? 'sign-up', pass);
const close = (game: DualGame) => closeSettlement(game, RULES);
const next = (game: DualGame) => continueDay(game, RULES, game.dayStep, true);
const blast = (game: DualGame, seat = 2, pointed: number | null = null) =>
  selfDestruct(game, RULES, seat, pointed);
const giveBadge = (game: DualGame, seat: number | null) =>
  decideBadge(game, RULES, seat);

/** Up to the speeches of the given candidates. */
function standing(seats: readonly number[], choices: Choices = {}): DualGame {
  return go(
    seats.reduce(
      (game, seat) => answerSignUp(game, seat, true),
      endNight(newGame(), choices),
    ),
  );
}

/** Everybody without a ballot abstains. Then counts. */
function elect(game: DualGame, ballots: Record<number, number>): DualGame {
  return go(
    Object.entries(ballots).reduce(
      (current, [voter, target]) =>
        castElectionBallot(current, Number(voter), target),
      game.election?.step === 'vote' ? game : go(game),
    ),
  );
}

/** One candidate is elected at once, which ends the election. */
const withSheriff = (seat: number, choices: Choices = {}) =>
  go(standing([seat], choices));

/** Skips to a quiet day with this sheriff. */
function dayWithSheriff(
  seat: number,
  dayStep: DualGame['dayStep'],
  patch: Partial<DualGame> = {},
): DualGame {
  const day: DualGame = { ...close(withSheriff(seat)), ...patch };
  if (dayStep === 'dawn') return day;
  const speeches = next(day);
  return dayStep === 'speeches' ? speeches : next(speeches);
}

/** Casts the given ballots, counts, and lets the result take effect. */
function exile(game: DualGame, ballots: Record<number, number>): DualGame {
  const cast = Object.entries(ballots).reduce(
    (current, [voter, target]) => castBallot(current, Number(voter), target),
    game,
  );
  return next(next(cast));
}

const statusOf = (game: DualGame, key: string) => getCard(game, key).status;
const deadKeys = (game: DualGame) =>
  game.window?.deaths.map((death) => death.key) ?? [];
const openSeats = (game: DualGame) =>
  getBadgeOptions(game, RULES)
    .filter((option) => option.blockedBy === null)
    .map((option) => option.seat);
const changeStatuses = (
  game: DualGame,
  statuses: Record<string, GameCard['status']>,
): DualGame => ({
  ...game,
  cards: game.cards.map((card) => ({
    ...card,
    status: statuses[card.key] ?? card.status,
  })),
});

function expectCode(action: () => unknown, code: RoomErrorCode) {
  expect(action).toThrowError(expect.objectContaining({ code }));
}

describe('警长竞选', () => {
  it('第一夜结束后先竞选：夜里的结果只记录，不结算也不公开', () => {
    const election = endNight(newGame(), attack(6));
    expect(election).toMatchObject({
      stage: 'election',
      window: null,
      news: [],
      election: { step: 'sign-up', stage: 'first' },
      heldNights: [{ round: 1 }],
    });
    expect(statusOf(election, '6:upper')).toBe('active');
    expect(getPublicStage(election)).toBe('election-sign-up');
  });

  it('开局配置没有警长时，直接结算第一夜', () => {
    const settled = endNight(newGame(), attack(6), TEST_DUAL_BOARD);
    expect(settled).toMatchObject({ stage: 'settling', election: null });
    expect(deadKeys(settled)).toEqual(['6:upper']);
  });

  it('上帝不能上警；没选完不能继续，除非记为不上警', () => {
    const election = endNight(newGame());
    expect(getElectionSeats(election)).toEqual([2, 3, 4, 5, 6, 7]);
    expectCode(() => answerSignUp(election, 1, true), 'NOT_YOUR_TURN');
    expectCode(() => setCandidacy(election, 1, 'standing'), 'INVALID_ACTION');
    const answered = answerSignUp(election, 3, true);
    expectCode(() => go(answered, false), 'ACTION_MISSING');
    expect(getCandidates(go(answered))).toEqual([3]);
  });

  it('夜里将要死亡的人照常上警、投票，也能当选', () => {
    const elected = withSheriff(6, attack(6));
    expect(elected.sheriffKey).toBe('6:upper');
    expect(deadKeys(elected)).toEqual(['6:upper']);
    expect(getElectionVoters(standing([3], attack(6)))).toContain(6);
  });

  it('投票前可以退水；首轮只有没上过警的人能投票', () => {
    const quit = withdraw(standing([3, 4, 5]), 5);
    expect(getCandidates(quit)).toEqual([3, 4]);
    expectCode(() => withdraw(quit, 5), 'NOT_YOUR_TURN');
    const voting = go(quit);
    expect(getElectionVoters(voting)).toEqual([2, 6, 7]);
    expectCode(() => withdraw(voting, 4), 'STEP_CHANGED');
    expectCode(() => castElectionBallot(voting, 3, 4), 'NOT_YOUR_TURN');
    expectCode(() => castElectionBallot(voting, 5, 4), 'NOT_YOUR_TURN');
    expectCode(() => castElectionBallot(voting, 6, 5), 'INVALID_ACTION');
  });

  it('得票最多的人当选，乌鸦的加票不算', () => {
    const game = {
      ...standing([3, 4], attack(7)),
      cursedSeat: 4,
    };
    const counted = elect(game, { 2: 3, 6: 3, 7: 4 });
    expect(counted.election?.record).toMatchObject({
      outcome: 'single',
      totals: [
        { seat: 3, votes: 2 },
        { seat: 4, votes: 1, crowBonus: 0 },
      ],
    });
    const settled = go(counted);
    expect(settled).toMatchObject({
      stage: 'settling',
      sheriffKey: '3:upper',
      election: null,
    });
    expect(settled.news.at(-1)).toEqual({ type: 'sheriff', seat: 3 });
  });

  it('平票进 PK 再发言一轮：台下的人都能投，退水的人也恢复', () => {
    const quit = withdraw(standing([3, 4, 5]), 5);
    const pk = go(elect(quit, { 2: 3, 6: 4 }));
    expect(pk.election).toMatchObject({
      step: 'speeches',
      stage: 'pk',
      pkSeats: [3, 4],
    });
    expectCode(() => withdraw(pk, 3), 'STEP_CHANGED');
    expect(getElectionVoters(go(pk))).toEqual([2, 5, 6, 7]);
    expect(go(elect(pk, { 5: 4 })).sheriffKey).toBe('4:upper');

    const lost = go(elect(pk, { 2: 3, 5: 4 }));
    expect(lost).toMatchObject({ stage: 'settling', sheriffKey: null });
    expect(lost.news.at(-1)).toEqual({ type: 'sheriff', seat: null });
  });

  it('只剩一人自动当选；没有人竞选或全员弃票则没有警长', () => {
    expect(withSheriff(5).sheriffKey).toBe('5:upper');
    const last = go(withdraw(standing([3, 5]), 3));
    expect(last).toMatchObject({ sheriffKey: '5:upper', election: null });

    const empty = [
      go(standing([])),
      go(elect(standing([3, 5]), {})),
      go(elect(go(elect(standing([3, 5]), { 2: 3, 6: 5 })), {})),
    ];
    for (const game of empty) {
      expect(game).toMatchObject({ sheriffKey: null, stage: 'settling' });
      expect(game.news.at(-1)).toEqual({ type: 'sheriff', seat: null });
    }
  });

  it('上帝没有警长票，PK 也没有', () => {
    const voting = go(standing([3, 4]));
    expect(getElectionVoters(voting)).not.toContain(1);
    expectCode(() => castElectionBallot(voting, 1, 3), 'NOT_YOUR_TURN');
    const pk = go(go(elect(standing([3, 4]), { 2: 3, 5: 4 })));
    expect(pk.election).toMatchObject({ step: 'vote', stage: 'pk' });
    expectCode(() => castElectionBallot(pk, 1, 3), 'NOT_YOUR_TURN');
  });

  describe('2 到 7 号全部上警', () => {
    const everybody = [2, 3, 4, 5, 6, 7];
    const skip: DualBoardConfiguration = {
      ...RULES,
      ruleSelections: { ...RULES.ruleSelections, [FULL_SIGN_UP_FIELD]: 'skip' },
    };
    const closeSignUp = (
      seats: readonly number[],
      rules: DualBoardConfiguration,
    ) =>
      continueElection(
        seats.reduce(
          (game, seat) => answerSignUp(game, seat, true),
          endNight(newGame(), attack(6), rules),
        ),
        rules,
        'sign-up',
        true,
      );

    /** Announced without a vote, then the first night is settled. */
    function expectNoSheriff(announced: DualGame) {
      expect(announced.election).toMatchObject({
        step: 'vote-result',
        record: { outcome: 'no-votes', totals: [], abstainedSeats: [] },
      });
      expect(announced.voteNumber).toBe(0);
      const settled = go(announced);
      expect(settled).toMatchObject({ stage: 'settling', sheriffKey: null });
      expect(settled.news.at(-1)).toEqual({ type: 'sheriff', seat: null });
      expect(deadKeys(settled)).toEqual(['6:upper']);
    }

    it('默认保留发言：发言后宣布没有警长，不进入投票', () => {
      const speeches = closeSignUp(everybody, RULES);
      expect(speeches.election?.step).toBe('speeches');
      expect(canAnybodyVote(speeches)).toBe(false);
      expectNoSheriff(go(speeches));
      // Whoever withdraws gets no vote either.
      expectNoSheriff(go(withdraw(speeches, 4)));
    });

    it('保留发言时，退水到只剩一人自动当选', () => {
      const last = [2, 3, 4, 5, 6].reduce(
        withdraw,
        closeSignUp(everybody, RULES),
      );
      expect(go(last)).toMatchObject({
        stage: 'settling',
        sheriffKey: '7:upper',
      });
    });

    it('保留发言时可以自爆，天亮后继续，仍然没有人能投票', () => {
      const night = close(blast(closeSignUp(everybody, RULES)));
      const resumed = endNight(night);
      expect(resumed.election).toMatchObject({
        step: 'speeches',
        isResumed: true,
      });
      expect(getCandidates(resumed)).toEqual([3, 4, 5, 6, 7]);
      expectNoSheriff(go(resumed));
    });

    it('配置为不保留：上警结束就宣布，不能再退水或自爆', () => {
      const announced = closeSignUp(everybody, skip);
      expectCode(() => withdraw(announced, 4), 'STEP_CHANGED');
      expectCode(() => blast(announced), 'NOT_YOUR_TURN');
      expectNoSheriff(announced);
    });

    it('有一个人没上警时，两种配置都照常发言和投票', () => {
      for (const rules of [RULES, skip]) {
        const speeches = closeSignUp([2, 3, 4, 5, 6], rules);
        expect(speeches.election?.step).toBe('speeches');
        const voting = go(speeches);
        expect(voting.election?.step).toBe('vote');
        expect(getElectionVoters(voting)).toEqual([7]);
      }
    });
  });

  it('上帝可以代为上警、退水，也可以改回来', () => {
    const quit = setCandidacy(standing([3, 4]), 4, 'withdrawn');
    expect(getCandidates(quit)).toEqual([3]);
    expect(getCandidates(setCandidacy(quit, 4, 'standing'))).toEqual([3, 4]);
    const late = setCandidacy(quit, 6, 'standing');
    expect(getCandidates(late)).toEqual([3, 6]);
    expect(getElectionVoters(setCandidacy(late, 6, 'none'))).toContain(6);
  });
});

describe('警长的票', () => {
  it('放逐投票和 PK 重投中都算 1.5 票，并单独标出', () => {
    const voting = dayWithSheriff(3, 'vote');
    const counted = next(castBallot(castBallot(voting, 3, 4), 5, 6));
    expect(counted.vote?.record).toMatchObject({
      outcome: 'single',
      totals: [
        { seat: 4, votes: 1.5, voterSeats: [3], sheriffSeat: 3 },
        { seat: 6, votes: 1, sheriffSeat: null },
      ],
    });

    const tie = next(next(castBallot(castBallot(voting, 5, 4), 7, 6)));
    expect(tie.vote?.stage).toBe('pk');
    const again = next(castBallot(castBallot(tie, 3, 4), 5, 6));
    expect(again.vote?.record?.leadingSeats).toEqual([4]);
  });

  it('翻牌的白痴保留警徽，也可以接收警徽，但没有投票权', () => {
    const shown = dayWithSheriff(7, 'vote', { revealedIdiotKeys: ['7:upper'] });
    expect(getSheriffSeat(shown)).toBe(7);
    expect(getVoters(shown)).not.toContain(7);

    const voting = dayWithSheriff(4, 'vote', {
      revealedIdiotKeys: ['7:upper'],
    });
    const waiting = close(exile(voting, { 2: 4, 3: 4 }));
    expect(openSeats(waiting)).toContain(7);
    const passed = giveBadge(waiting, 7);
    expect(getSheriffSeat(passed)).toBe(7);
    expect(getVoters(passed)).not.toContain(7);
  });
});

describe('移交警徽', () => {
  it('夜里死亡：别人先死并换上下牌，警长最后才死；不能给自己和上帝', () => {
    const waiting = close(withSheriff(6, { ...attack(6), ...poison(4) }));
    expect(waiting.stage).toBe('badge');
    expect(getPublicStage(waiting)).toBe('settling');
    // Until the badge is settled, nobody can see who has died.
    expect(statusOf(waiting, '4:upper')).toBe('active');
    expect(waiting.news.some((item) => item.type === 'night')).toBe(false);
    expect(openSeats(waiting)).toEqual([2, 3, 4, 5, 7]);
    expectCode(() => giveBadge(waiting, 6), 'INVALID_ACTION');
    expectCode(() => giveBadge(waiting, 1), 'INVALID_ACTION');

    const dawn = giveBadge(waiting, 4);
    expect(dawn).toMatchObject({ stage: 'day', dayStep: 'dawn' });
    expect(dawn.sheriffKey).toBe('4:lower');
    expect(statusOf(dawn, '6:lower')).toBe('active');
    expect(dawn.news.slice(-2)).toEqual([
      { type: 'night', round: 1, deadSeats: [4, 6], silencedSeat: null },
      { type: 'badge', bySeat: 6, toSeat: 4 },
    ]);
  });

  it('可以撕毁，本局不再有警长', () => {
    const dawn = giveBadge(close(withSheriff(6, attack(6))), null);
    expect(dawn.sheriffKey).toBeNull();
    expect(dawn.news.at(-1)).toEqual({
      type: 'badge',
      bySeat: 6,
      toSeat: null,
    });
  });

  it('还没开枪的枪牌，它的下牌不能接收警徽', () => {
    // Poison would take the gun, so the hunter is attacked instead.
    const waiting = close(withSheriff(7, { ...attack(5), ...poison(7) }));
    expect(openSeats(waiting)).toEqual([2, 3, 4, 6]);
    expectCode(() => giveBadge(waiting, 5), 'INVALID_ACTION');
    const dawn = giveBadge(waiting, 2);
    expect(dawn.pendingShotKeys).toEqual(['5:upper']);
    expect(next(dawn).stage).toBe('shooting');
  });

  it('白天死亡：先开枪，再处理警徽，最后启用下牌', () => {
    const voting = dayWithSheriff(5, 'vote');
    const shooting = exile(voting, { 2: 5, 3: 5 });
    expect(shooting.stage).toBe('shooting');
    const waiting = close(decideShot(shooting, RULES, 4));
    expect(waiting.stage).toBe('badge');
    expect(getPublicStage(waiting)).toBe('vote-result');
    expect(statusOf(waiting, '5:lower')).toBe('dormant');
    // Seat 4 is dying in the same window, so nobody there can take it.
    expect(openSeats(waiting)).toEqual([2, 3, 6, 7]);

    const evening = giveBadge(waiting, 3);
    expect(evening).toMatchObject({
      dayStep: 'evening',
      sheriffKey: '3:upper',
    });
    expect(statusOf(evening, '5:lower')).toBe('active');
    expect(evening.news.slice(-3)).toEqual([
      { type: 'shot', bySeat: 5, targetSeat: 4 },
      { type: 'deaths', kind: 'exile', seats: [4, 5] },
      { type: 'badge', bySeat: 5, toSeat: 3 },
    ]);
  });

  it('发言结束后死亡的老流氓是警长时，先移交，再由新警长投 1.5 票', () => {
    const speeches = dayWithSheriff(6, 'speeches', {
      delayedDeaths: [{ key: '6:upper', cause: 'poison', round: 1 }],
    });
    const waiting = close(next(speeches));
    expect(waiting.stage).toBe('badge');
    const voting = giveBadge(waiting, 3);
    expect(voting.dayStep).toBe('vote');
    expect(getSheriffSeat(voting)).toBe(3);
  });

  it('炸弹炸死警长时，也要先处理警徽', () => {
    const dawn = dayWithSheriff(4, 'dawn', {
      armedBomb: { key: '3:lower', seats: [4, 7], round: 1 },
    });
    const waiting = close(next(dawn));
    expect(waiting.stage).toBe('badge');
    expect(openSeats(waiting)).toEqual([2, 3, 5, 6]);
    expect(giveBadge(waiting, 2).dayStep).toBe('speeches');
  });

  it('上帝白天把警长的牌判死：先开枪，再处理警徽，然后回到原来的环节', () => {
    const declareDead = (game: DualGame, key: string, allowsSkill: boolean) =>
      correctCard(game, RULES, key, {
        roleId: getCard(game, key).roleId,
        status: 'dead',
        allowsSkill,
      });
    const plain = declareDead(dayWithSheriff(4, 'vote'), '4:upper', false);
    expect(plain.stage).toBe('badge');
    expect(getPublicStage(plain)).toBe('vote');
    expect(openSeats(plain)).not.toContain(4);
    expect(giveBadge(plain, 3)).toMatchObject({
      stage: 'day',
      dayStep: 'vote',
      sheriffKey: '3:upper',
      resumeDayStep: null,
    });

    const gun = declareDead(dayWithSheriff(5, 'speeches'), '5:upper', true);
    const waiting = close(decideShot(gun, RULES, null));
    expect(waiting.stage).toBe('badge');
    expect(giveBadge(waiting, null).dayStep).toBe('speeches');
  });

  it('上帝夜里把警长的牌判死：夜间结束前处理警徽', () => {
    const night = next(exile(dayWithSheriff(4, 'vote'), {}));
    expect(night).toMatchObject({ stage: 'night', round: 2 });
    const corrected = correctCard(night, RULES, '4:upper', {
      roleId: 'witch',
      status: 'dead',
      allowsSkill: false,
    });
    expect(corrected.stage).toBe('night');
    const waiting = close(endNight(corrected));
    expect(waiting.stage).toBe('badge');
    expect(openSeats(waiting)).not.toContain(4);
    expect(giveBadge(waiting, 7)).toMatchObject({
      dayStep: 'dawn',
      sheriffKey: '7:upper',
    });
  });

  it('上帝可以直接更正警长，但不能是自己，也不能在竞选时', () => {
    const day = dayWithSheriff(4, 'speeches');
    expect(correctSheriff(day, RULES, 3).sheriffKey).toBe('3:upper');
    expect(correctSheriff(day, RULES, null).sheriffKey).toBeNull();
    expectCode(() => correctSheriff(day, RULES, 1), 'INVALID_ACTION');
    expectCode(() => correctSheriff(day, TEST_DUAL_BOARD, 3), 'INVALID_ACTION');
    expectCode(() => correctSheriff(standing([3]), RULES, 3), 'INVALID_PHASE');
  });
});

describe('自爆', () => {
  it('只有普狼可以；举手报名时还没有入口，投票开始后不行；拒绝的理由都一样', () => {
    const speeches = dayWithSheriff(4, 'speeches');
    expect(
      [1, 2, 3, 4, 5, 6, 7].filter((seat) => maySelfDestruct(speeches, seat)),
    ).toEqual([2]);
    expectCode(() => blast(speeches, 3), 'NOT_YOUR_TURN');
    expectCode(() => blast(next(speeches)), 'NOT_YOUR_TURN');
    expectCode(() => blast(endNight(newGame())), 'NOT_YOUR_TURN');
    expect(maySelfDestruct(standing([3, 4]), 2)).toBe(true);
    expectCode(() => blast(go(standing([3, 4]))), 'NOT_YOUR_TURN');
    expectCode(() => blast(newGame()), 'NOT_YOUR_TURN');
    const hidden = changeStatuses(speeches, {
      '4:upper': 'dead',
      '4:lower': 'active',
    });
    expect(maySelfDestruct(hidden, 4)).toBe(false);
  });

  it('白天自爆只死当前这张，立刻入夜，下牌参与这一夜', () => {
    const settled = blast(dayWithSheriff(4, 'speeches'));
    expect(settled.window).toMatchObject({
      kind: 'blast',
      deaths: [{ key: '2:upper', causes: ['blast'] }],
    });
    expect(getPublicStage(settled)).toBe('blast');
    expect(settled.news.at(-1)).toEqual({ type: 'blast', seat: 2 });
    const night = close(settled);
    expect(night).toMatchObject({ stage: 'night', round: 2 });
    expect(getStepActors(night, 'seer').map((card) => card.key)).toEqual([
      '2:lower',
    ]);
    // Nobody was voted out on this day.
    expect(getStepPanel(night, RULES, 'gravedigger')).toMatchObject({
      camp: null,
    });
  });

  it('警长自爆时，入夜前先处理警徽', () => {
    const waiting = close(blast(dayWithSheriff(2, 'speeches')));
    expect(waiting.stage).toBe('badge');
    expect(giveBadge(waiting, 5)).toMatchObject({
      stage: 'night',
      sheriffKey: '5:upper',
    });
  });

  it('竞选时自爆：死讯不公布，下一夜照常，天亮后从中断处继续', () => {
    const interrupted = blast(standing([2, 3, 4], attack(6)));
    const night = close(interrupted);
    expect(night).toMatchObject({ stage: 'night', round: 2 });
    expect(statusOf(night, '6:upper')).toBe('active');
    expect(statusOf(night, '2:upper')).toBe('dead');
    expect(night.news.some((item) => item.type === 'night')).toBe(false);

    const resumed = endNight(night);
    expect(resumed).toMatchObject({
      stage: 'election',
      election: { step: 'speeches', isResumed: true },
    });
    // The one who blew up is out of it, although another card is awake.
    expect(getCandidates(resumed)).toEqual([3, 4]);
    expect(getElectionVoters(go(resumed))).toEqual([5, 6, 7]);
    const pk = go(elect(resumed, { 5: 4, 6: 3 }));
    expect(getElectionVoters(go(pk))).toEqual([5, 6, 7]);
  });

  it('PK 台上的人自爆后只剩一人，继续竞选时自动当选', () => {
    const pk = go(elect(standing([2, 3]), { 5: 3, 6: 2 }));
    const resumed = endNight(close(blast(pk)));
    expect(getCandidates(resumed)).toEqual([3]);
    expect(go(resumed).sheriffKey).toBe('3:upper');
  });

  it('三人 PK 时一人自爆，剩下的人继续 PK，台下的人继续投票', () => {
    const pk = go(elect(standing([2, 3, 4]), { 5: 2, 6: 3, 7: 4 }));
    expect(getCandidates(pk)).toEqual([2, 3, 4]);
    // Nobody may withdraw any more, but a wolf may still blow up.
    expectCode(() => withdraw(pk, 2), 'STEP_CHANGED');
    const resumed = endNight(close(blast(pk)));
    expect(resumed.election).toMatchObject({
      step: 'speeches',
      stage: 'pk',
      isResumed: true,
    });
    expect(getCandidates(resumed)).toEqual([3, 4]);

    const voting = go(resumed);
    expect(voting.election?.step).toBe('vote');
    expect(getElectionVoters(voting)).toEqual([5, 6, 7]);
    expectCode(() => castElectionBallot(voting, 2, 3), 'NOT_YOUR_TURN');
    expectCode(() => castElectionBallot(voting, 5, 2), 'INVALID_ACTION');
    expect(go(elect(voting, { 5: 3, 6: 3, 7: 4 })).sheriffKey).toBe('3:upper');
    expect(go(elect(voting, { 5: 3, 7: 4 })).sheriffKey).toBeNull();
  });

  it('四人 PK 时也一样', () => {
    const { election, ...game } = go(
      elect(standing([2, 3, 4, 5]), { 6: 2, 7: 3 }),
    );
    // Two voters cannot tie four candidates, so the run-off is set up here.
    const pk: DualGame = {
      ...game,
      election: election && { ...election, pkSeats: [2, 3, 4, 5] },
    };
    const resumed = endNight(close(blast(pk)));
    expect(getCandidates(resumed)).toEqual([3, 4, 5]);
    expect(getElectionVoters(go(resumed))).toEqual([6, 7]);
  });

  describe('竞选中自爆的人，回到竞选后', () => {
    /** Seat 2 blew up without standing, and its lower card is a wolf too. */
    const resumed = () =>
      endNight(
        close(
          blast({
            ...standing([3, 4, 5]),
            cards: standing([]).cards.map((card) =>
              card.key === '2:lower' ? { ...card, roleId: 'wolf' } : card,
            ),
          }),
        ),
      );

    it('没有上过警，首轮和 PK 也都不能投票；退水的人 PK 时照常恢复', () => {
      const speeches = withdraw(resumed(), 5);
      expect(getElectionVoters(go(speeches))).toEqual([6, 7]);
      const pk = go(go(elect(speeches, { 6: 3, 7: 4 })));
      expect(getElectionVoters(pk)).toEqual([5, 6, 7]);
      expectCode(() => castElectionBallot(pk, 2, 3), 'NOT_YOUR_TURN');
    });

    it('不能再上警，也不能第二次自爆', () => {
      const speeches = resumed();
      expect(getActiveCard(speeches, 2)?.roleId).toBe('wolf');
      expect(getElectionSeats(speeches)).toEqual([3, 4, 5, 6, 7]);
      expectCode(() => setCandidacy(speeches, 2, 'standing'), 'INVALID_ACTION');
      expect(maySelfDestruct(speeches, 2)).toBe(false);
      expectCode(() => blast(speeches), 'NOT_YOUR_TURN');
    });

    it('夜里下牌照常行动；竞选结束后可以投放逐票，也可以在白天自爆', () => {
      const night = close(blast(standing([3])));
      expect(getStepActors(night, 'seer').map((card) => card.key)).toEqual([
        '2:lower',
      ]);

      const wolfBelow = go(withdraw(withdraw(resumed(), 4), 5));
      const speeches = next(close(next(close(wolfBelow))));
      expect(speeches).toMatchObject({
        dayStep: 'speeches',
        sheriffKey: '3:upper',
      });
      expect(maySelfDestruct(speeches, 2)).toBe(true);
      expect(getVoters(next(speeches))).toContain(2);
    });

    it('除了她以外没有人能投票时，没有警长', () => {
      const night = close(blast(standing([3, 4, 5, 6, 7])));
      const speeches = endNight(night);
      expect(canAnybodyVote(speeches)).toBe(false);
      const announced = go(speeches);
      expect(announced.election?.step).toBe('vote-result');
      expect(go(announced).sheriffKey).toBeNull();
    });
  });

  it('首夜和次夜的死讯分开公布', () => {
    const night = close(blast(standing([3, 4], attack(6))));
    const first = go(withdraw(endNight(night, attack(7)), 3));
    expect(deadKeys(first)).toEqual(['6:upper']);
    const announced = close(first);
    expect(announced.news.at(-1)).toMatchObject({
      type: 'night',
      round: 1,
      deadSeats: [6],
    });
    expect(statusOf(announced, '7:upper')).toBe('active');

    const second = next(announced);
    expect(deadKeys(second)).toEqual(['7:upper']);
    const dawn = close(second);
    expect(dawn.news.at(-1)).toMatchObject({ round: 2, deadSeats: [7] });
    expect(next(dawn).dayStep).toBe('speeches');
  });

  it('首夜该死的牌次夜又被刀，只死这一张，下牌不受伤', () => {
    const night = close(blast(standing([3], attack(6))));
    const second = next(close(go(endNight(night, attack(6)))));
    expect(deadKeys(second)).toEqual([]);
    const dawn = close(second);
    expect(statusOf(dawn, '6:upper')).toBe('dead');
    expect(statusOf(dawn, '6:lower')).toBe('active');
    expect(dawn.news.at(-1)).toMatchObject({ round: 2, deadSeats: [] });
  });

  it('首夜被刀的猎人次夜又中毒，就不能再开枪', () => {
    const night = close(blast(standing([3], attack(5))));
    const second = next(close(go(endNight(night, poison(5)))));
    expect(second.pendingShotKeys).toEqual([]);
    expect(next(close(second)).stage).toBe('day');
  });

  describe('首夜被刀、次夜中毒的枪牌', () => {
    const kept: DualBoardConfiguration = {
      ...RULES,
      ruleSelections: {
        ...RULES.ruleSelections,
        [HELD_POISON_GUN_FIELD]: 'kept',
      },
    };
    const both = { ...attack(5), ...poison(5) };

    /** Up to the end of the second night, after both have been announced. */
    function playBoth(
      first: Choices,
      second: Choices,
      rules: DualBoardConfiguration,
    ) {
      const night = closeSettlement(
        selfDestruct(standing([3], first), rules, 2, null),
        rules,
      );
      // The hunter looks after the witch has used the poison.
      let looking = night;
      while (getCurrentStepId(looking, rules) !== 'hunter-status') {
        const stepId = getCurrentStepId(looking, rules) as NightStepId;
        const choice = second[stepId];
        if (choice) looking = setHostAction(looking, rules, stepId, choice);
        looking = advanceNight(looking, rules, stepId, true);
      }
      const status = getStepPanel(looking, rules, 'hunter-status');
      let current = continueElection(
        endNight(night, second, rules),
        rules,
        'speeches',
        true,
      );
      while (current.stage === 'settling' || current.dayStep === 'dawn') {
        if (current.stage === 'shooting') break;
        current =
          current.stage === 'settling'
            ? closeSettlement(current, rules)
            : continueDay(current, rules, 'dawn', true);
      }
      return {
        canShoot: status.kind === 'shot-status' && status.canShoot,
        isShooting: current.stage === 'shooting',
      };
    }

    it('默认不能开枪；配置为可以时能开枪，夜里看到的状态与之一致', () => {
      expect(playBoth(attack(5), poison(5), RULES)).toEqual({
        canShoot: false,
        isShooting: false,
      });
      expect(playBoth(attack(5), poison(5), kept)).toEqual({
        canShoot: true,
        isShooting: true,
      });
    });

    it('只管跨夜：同一夜又刀又毒、先毒后刀、首夜被救，都不能开枪', () => {
      const saved: Choices = {
        ...attack(5),
        witch: { kind: 'witch', save: true, poisonSeat: null },
      };
      for (const [first, second] of [
        [both, {}],
        [{}, both],
        [poison(5), attack(5)],
        [saved, poison(5)],
      ] as const) {
        expect(playBoth(first, second, kept)).toEqual({
          canShoot: false,
          isShooting: false,
        });
      }
    });
  });

  it('首夜中毒的枪牌，次夜看到的仍是不能开枪', () => {
    const night = close(blast(standing([3], poison(5))));
    expect(getStepPanel(night, RULES, 'hunter-status')).toEqual({
      kind: 'shot-status',
      canShoot: false,
    });
  });

  it('自爆吞毒：中毒的狼只死这一张，毒不会落到下牌上', () => {
    const night = close(blast(standing([3], poison(2))));
    expect(statusOf(night, '2:lower')).toBe('active');
    const first = go(endNight(night));
    expect(deadKeys(first)).toEqual([]);
    expect(statusOf(close(next(close(first))), '2:lower')).toBe('active');
  });

  it('自爆的狼次夜又被刀，死的是已经生效的下牌，算次夜死亡', () => {
    const night = close(blast(standing([3], poison(2))));
    const first = close(go(endNight(night, attack(2))));
    expect(first.news.at(-1)).toMatchObject({ round: 1, deadSeats: [] });
    const second = next(first);
    expect(deadKeys(second)).toEqual(['2:lower']);
    expect(close(second).news.at(-1)).toMatchObject({
      round: 2,
      deadSeats: [2],
    });
  });

  it('自爆时可以指刀，只留到当夜结束；也可以不指', () => {
    const hint = { bySeat: 2, targetSeat: 5 };
    for (const speeches of [standing([3, 4]), dayWithSheriff(4, 'speeches')]) {
      const settled = blast(speeches, 2, 5);
      expect(settled.pointedAttack).toEqual(hint);
      expect(settled.log).toContainEqual({
        type: 'pointed',
        round: 1,
        seat: 2,
        targetSeat: 5,
      });
      expect(JSON.stringify(settled.news)).not.toContain('5');
      const night = close(settled);
      expect(night).toMatchObject({ stage: 'night', pointedAttack: hint });
      // It decides nothing: the wolves may attack somebody else.
      expect(night.actions).toEqual({});
      expect(night.wolfProposal).toBeNull();
      expect(endNight(night, attack(6)).pointedAttack).toBeNull();
      expect(blast(speeches).pointedAttack).toBeNull();
    }
  });

  it('指刀的范围和夜里能刀的人一样，自己有下牌时也包括自己', () => {
    const speeches = changeStatuses(dayWithSheriff(4, 'speeches'), {
      '7:upper': 'dead',
      '7:lower': 'dead',
    });
    const open = (game: DualGame) =>
      getPointOptions(game, 2)
        .filter((option) => option.blockedBy === null)
        .map((option) => option.seat);
    expect(open(speeches)).toEqual([1, 2, 3, 4, 5, 6]);
    expectCode(() => blast(speeches, 2, 7), 'INVALID_ACTION');
    const last = changeStatuses(speeches, { '2:lower': 'dead' });
    expect(open(last)).toEqual([1, 3, 4, 5, 6]);
  });

  describe('首夜的禁言', () => {
    const silence = (seat: number): Choices => ({
      elder: { kind: 'target', seat },
    });
    const withElder = correctCard(newGame(), RULES, '7:upper', {
      roleId: 'elder',
      status: 'active',
    });

    function playSilence(rules: DualBoardConfiguration) {
      const election = endNight(withElder, silence(3), rules);
      const speeches = continueElection(
        answerSignUp(answerSignUp(election, 4, true), 5, true),
        rules,
        'sign-up',
        true,
      );
      const night = closeSettlement(
        selfDestruct(speeches, rules, 2, null),
        rules,
      );
      let current = endNight(night, silence(6), rules);
      while (current.dayStep !== 'speeches' || current.stage !== 'day') {
        current =
          current.stage === 'election'
            ? continueElection(
                current,
                rules,
                current.election?.step ?? 'speeches',
                true,
              )
            : current.stage === 'settling'
              ? closeSettlement(current, rules)
              : continueDay(current, rules, current.dayStep, true);
      }
      return current.news.flatMap((item) =>
        item.type === 'night' ? [[item.round, item.silencedSeat]] : [],
      );
    }

    it('默认顺延：第二天两个人都禁言；可以配置为作废', () => {
      expect(playSilence(RULES)).toEqual([
        [1, 3],
        [2, 6],
      ]);
      expect(
        playSilence({
          ...RULES,
          ruleSelections: {
            ...RULES.ruleSelections,
            [HELD_SILENCE_FIELD]: 'void',
          },
        }),
      ).toEqual([
        [1, null],
        [2, 6],
      ]);
    });

    it('白天发言时自爆，禁言当天已经生效，不再顺延', () => {
      const speeches = next(close(go(go(endNight(withElder, silence(3))))));
      expect(speeches.news.at(-1)).toMatchObject({ round: 1, silencedSeat: 3 });
      const dawn = close(endNight(close(blast(speeches)), silence(6)));
      expect(dawn.news).toEqual([
        { type: 'night', round: 2, deadSeats: [], silencedSeat: 6 },
      ]);
    });
  });

  it('发言被打断时，中毒的老流氓顺延到下一天发言之后', () => {
    const untilSpeeches = (game: DualGame): DualGame => {
      let current = game;
      while (current.stage !== 'day' || current.dayStep !== 'speeches') {
        if (current.stage === 'election') current = go(current);
        else if (current.stage === 'settling') current = close(current);
        else if (current.stage === 'day') current = next(current);
        else current = endNight(current);
      }
      return current;
    };
    const byDay = close(blast(untilSpeeches(standing([], poison(6)))));
    const inElection = close(blast(standing([3, 4], poison(6))));
    for (const night of [byDay, inElection]) {
      expect(statusOf(night, '6:upper')).toBe('active');
      const speeches = untilSpeeches(night);
      expect(speeches.round).toBe(2);
      expect(statusOf(speeches, '6:upper')).toBe('active');
      expect(deadKeys(next(speeches))).toEqual(['6:upper']);
    }
  });

  describe('同一次竞选里两个不同的人自爆', () => {
    const silence = (seat: number): Choices => ({
      elder: { kind: 'target', seat },
    });

    /** Three nights with a blast after each of the first two. */
    function playThreeNights(
      nights: readonly [Choices, Choices, Choices],
      rules = RULES,
    ) {
      // The host holds the elder, who lives through all of it.
      const start = correctCard(newGame(), rules, '1:god', {
        roleId: 'elder',
        status: 'active',
      });
      const signUp = [3, 4].reduce(
        (game, seat) => answerSignUp(game, seat, true),
        endNight(start, nights[0], rules),
      );
      const speeches = continueElection(signUp, rules, 'sign-up', true);
      const secondNight = closeSettlement(
        selfDestruct(speeches, rules, 2, null),
        rules,
      );
      const resumed = correctCard(
        endNight(secondNight, nights[1], rules),
        rules,
        '7:upper',
        { roleId: 'wolf', status: 'active' },
      );
      const lost = selfDestruct(resumed, rules, 7, null);
      const thirdNight = closeSettlement(lost, rules);

      let current = endNight(thirdNight, nights[2], rules);
      const announced: {
        round: number;
        deadSeats: readonly number[];
        silencedSeat: number | null;
      }[] = [];
      while (current.stage === 'settling') {
        current = closeSettlement(current, rules);
        const last = current.news.at(-1);
        if (last?.type === 'night') {
          const { round, deadSeats, silencedSeat } = last;
          announced.push({ round, deadSeats, silencedSeat });
        }
        current = continueDay(current, rules, 'dawn', true);
      }
      return { lost, thirdNight, announced, speeches: current };
    }

    it('警徽流失，直接入夜；前两夜的死讯到第三天早上才依次公布', () => {
      const { lost, thirdNight, announced, speeches } = playThreeNights([
        attack(4),
        attack(5),
        attack(3),
      ]);
      expect(lost).toMatchObject({ election: null, sheriffKey: null });
      expect(lost.news).toEqual([
        { type: 'blast', seat: 7 },
        { type: 'sheriff', seat: null },
      ]);
      expect(thirdNight).toMatchObject({
        stage: 'night',
        round: 3,
        news: lost.news,
        heldNights: [{ round: 1 }, { round: 2 }],
      });
      // Whoever is due to die is still awake in the third night.
      expect(statusOf(thirdNight, '4:upper')).toBe('active');
      expect(statusOf(thirdNight, '5:upper')).toBe('active');

      expect(announced).toMatchObject([
        { round: 1, deadSeats: [4] },
        { round: 2, deadSeats: [5] },
        { round: 3, deadSeats: [3] },
      ]);
      // The hunter of the second night shoots only after all three.
      expect(speeches).toMatchObject({
        stage: 'shooting',
        shooterKey: '5:upper',
      });
    });

    it('同一张牌三夜都被命中，只死一次，算最早的那一夜', () => {
      const { announced, speeches } = playThreeNights([
        attack(4),
        attack(4),
        attack(4),
      ]);
      expect(announced).toMatchObject([
        { round: 1, deadSeats: [4] },
        { round: 2, deadSeats: [] },
        { round: 3, deadSeats: [] },
      ]);
      expect(statusOf(speeches, '4:upper')).toBe('dead');
      expect(statusOf(speeches, '4:lower')).toBe('active');
    });

    it('默认三夜被禁言的人第三天一起禁言；作废时只有第三夜的', () => {
      const nights = [silence(3), silence(4), silence(5)] as const;
      const silencedBy = (rules?: DualBoardConfiguration) =>
        playThreeNights(nights, rules).announced.map(
          (night) => night.silencedSeat,
        );
      expect(silencedBy()).toEqual([3, 4, 5]);
      expect(
        silencedBy({
          ...RULES,
          ruleSelections: {
            ...RULES.ruleSelections,
            [HELD_SILENCE_FIELD]: 'void',
          },
        }),
      ).toEqual([null, null, 5]);
    });

    it('首夜中毒的老流氓，到第三天发言结束后才死', () => {
      const { announced, speeches } = playThreeNights([poison(6), {}, {}]);
      expect(announced.map((night) => night.deadSeats)).toEqual([[], [], []]);
      expect(speeches).toMatchObject({ round: 3, dayStep: 'speeches' });
      expect(statusOf(speeches, '6:upper')).toBe('active');
      expect(deadKeys(next(speeches))).toEqual(['6:upper']);
    });
  });

  it('竞选时上帝判定枪牌死亡，开枪也要等到天亮', () => {
    const corrected = correctCard(standing([3, 4]), RULES, '5:upper', {
      roleId: 'hunter',
      status: 'dead',
      allowsSkill: true,
    });
    expect(corrected.stage).toBe('election');
    expect(corrected.pendingShotKeys).toEqual(['5:upper']);
    const night = close(blast(corrected));
    expect(statusOf(night, '5:lower')).toBe('dormant');
    expect(night.pendingShotKeys).toEqual(['5:upper']);
  });
});
