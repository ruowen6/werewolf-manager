import type { DualBoardConfiguration } from '../rooms/board';
import { RoomError } from '../rooms/errors';
import { DAWN_ORDER_FIELD } from './first-board';
import {
  createDetector,
  getActiveCard,
  getCard,
  getSeatOptions,
  getSeats,
  mayShootAfter,
  openWindow,
  requireStage,
  spend,
  startNight,
  wakeLowerCards,
  withWindow,
  type DayStep,
  type DelayedDeath,
  type DualGame,
  type GameCard,
  type PublicNews,
  type SeatOption,
} from './game';
import { addEffect } from './settlement';
import { tallyVotes } from './voting';

function toDay(
  game: DualGame,
  dayStep: DayStep,
  news: readonly PublicNews[] = [],
): DualGame {
  return {
    ...game,
    stage: 'day',
    dayStep,
    window: null,
    shooterKey: null,
    news: [...game.news, ...news],
  };
}

function requireDayStep(game: DualGame, step: DayStep) {
  requireStage(game, 'day');
  if (game.dayStep !== step) throw new RoomError('STEP_CHANGED');
}

function toSeats(game: DualGame, keys: readonly string[]): number[] {
  // Sorted, because the order of deaths must not become public.
  return [...new Set(keys.map((key) => getCard(game, key).seat))].sort(
    (first, second) => first - second,
  );
}

/** Works through the morning until something needs a decision. */
function runDawnQueue(game: DualGame, board: DualBoardConfiguration): DualGame {
  const [kind, ...dawnQueue] = game.dawnQueue;
  if (!kind) return toDay(game, 'speeches');
  const next = { ...game, dawnQueue };

  if (kind === 'shots') {
    return game.pendingShotKeys.length > 0
      ? openWindow(next, board, 'shots', [])
      : runDawnQueue(next, board);
  }

  const bomb = game.armedBomb;
  if (!bomb || bomb.round > game.round) return runDawnQueue(next, board);
  // It hits the card that is active now, not the one that voted yesterday.
  const targetKeys = bomb.seats.flatMap(
    (seat) => getActiveCard(game, seat)?.key ?? [],
  );
  const exploded = { ...next, armedBomb: null };
  return targetKeys.length > 0
    ? openWindow(exploded, board, 'bomb', [{ type: 'bomb', targetKeys }])
    : runDawnQueue(exploded, board);
}

function openVote(game: DualGame, pkSeats: readonly number[] = []): DualGame {
  return {
    ...toDay(game, 'vote'),
    vote: {
      stage: pkSeats.length > 0 ? 'pk' : 'first',
      pkSeats,
      ballots: {},
      record: null,
    },
  };
}

/**
 * Makes the settled deaths real and public, wakes the lower cards and goes on
 * with whatever follows this kind of window.
 */
export function closeSettlement(
  game: DualGame,
  board: DualBoardConfiguration,
): DualGame {
  requireStage(game, 'settling');
  const { window } = game;
  if (window?.status !== 'ready') throw new RoomError('INVALID_PHASE');

  const deadKeys = window.deaths.map((death) => death.key);
  const newShotKeys =
    window.kind === 'night'
      ? window.deaths
          .filter((death) =>
            mayShootAfter(getCard(game, death.key), death.causes, board),
          )
          .map((death) => death.key)
      : [];
  const pendingShotKeys =
    window.kind === 'shots'
      ? []
      : [...game.pendingShotKeys, ...newShotKeys].filter(
          (key, index, keys) => keys.indexOf(key) === index,
        );
  const closed: DualGame = {
    ...game,
    pendingShotKeys,
    cards: wakeLowerCards(
      game.cards.map((card) =>
        deadKeys.includes(card.key)
          ? { ...card, status: 'dead' as const }
          : card,
      ),
      pendingShotKeys,
    ),
    log: [
      ...game.log,
      { type: 'announced', round: game.round, kind: window.kind, deadKeys },
    ],
  };

  if (window.kind === 'night') {
    const silenced = game.actions.elder?.action;
    return {
      ...toDay({ ...closed, news: [] }, 'dawn', [
        {
          type: 'night',
          deadSeats: toSeats(game, deadKeys),
          silencedSeat: silenced?.kind === 'target' ? silenced.seat : null,
        },
      ]),
      lastExiledKey: null,
      dawnQueue:
        board.ruleSelections[DAWN_ORDER_FIELD] === 'bomb-first'
          ? ['bomb', 'shots']
          : ['shots', 'bomb'],
    };
  }

  const news: PublicNews[] = [
    ...window.shots.map((shot) => ({ type: 'shot' as const, ...shot })),
    ...(deadKeys.length > 0
      ? [
          {
            type: 'deaths' as const,
            kind: window.kind,
            seats: toSeats(game, deadKeys),
          },
        ]
      : []),
  ];
  const published: DualGame = { ...closed, news: [...closed.news, ...news] };

  if (window.kind === 'rogue') return openVote(published);
  if (window.kind === 'exile') {
    return toDay(withExileResults(published, window.deaths), 'evening');
  }
  return game.resumeDayStep
    ? toDay({ ...published, resumeDayStep: null }, game.resumeDayStep)
    : runDawnQueue(published, board);
}

function withExileResults(
  game: DualGame,
  deaths: readonly { key: string; causes: readonly string[] }[],
): DualGame {
  const exiled = deaths.find((death) => death.causes.includes('exile'));
  if (!exiled) return game;
  const card = getCard(game, exiled.key);
  const next = { ...game, lastExiledKey: exiled.key };
  if (card.roleId !== 'bomb') return next;

  // The crow's extra vote has no voter who could be hit.
  const seats =
    game.vote?.record?.totals.find((total) => total.seat === card.seat)
      ?.voterSeats ?? [];
  return {
    ...next,
    armedBomb: { key: card.key, seats, round: game.round + 1 },
    log: [
      ...game.log,
      { type: 'bomb-armed', round: game.round, key: card.key, seats },
    ],
  };
}

/** Anyone whose card is active, except those who are dying in this window. */
export function getShotOptions(game: DualGame): SeatOption[] {
  const dying = game.window?.deaths.map((death) => death.key) ?? [];
  return getSeatOptions(game).map((option) => {
    const card = getActiveCard(game, option.seat);
    return card && dying.includes(card.key)
      ? { ...option, blockedBy: 'out' }
      : option;
  });
}

/** Null keeps the bullet: a gun card may always decline. */
export function decideShot(
  game: DualGame,
  board: DualBoardConfiguration,
  targetSeat: number | null,
): DualGame {
  requireStage(game, 'shooting');
  const { window, shooterKey } = game;
  if (!window || !shooterKey) throw new RoomError('INVALID_PHASE');
  const isOpen = getShotOptions(game).some(
    (option) => option.seat === targetSeat && option.blockedBy === null,
  );
  if (targetSeat !== null && !isOpen) throw new RoomError('INVALID_ACTION');

  const target = targetSeat === null ? null : getActiveCard(game, targetSeat);
  const decided: DualGame = {
    ...game,
    decidedShotKeys: [...game.decidedShotKeys, shooterKey],
    log: [
      ...game.log,
      {
        type: 'shot',
        round: game.round,
        key: shooterKey,
        targetKey: target?.key ?? null,
      },
    ],
  };
  if (!target) return withWindow(decided, board, window);

  const fired = {
    ...window,
    shots: [
      ...window.shots,
      { bySeat: getCard(game, shooterKey).seat, targetSeat: target.seat },
    ],
  };
  const spent = { ...decided, cards: spend(game.cards, shooterKey, 'shot') };
  if (target.roleId !== 'old_rogue') {
    return withWindow(
      spent,
      board,
      addEffect(
        fired,
        { type: 'shot', targetKeys: [target.key] },
        createDetector(spent, board),
      ),
    );
  }

  // After this day's speeches it is the next day's that have to end first.
  const isAfterSpeeches = window.kind === 'exile' || window.kind === 'rogue';
  const delayed: DelayedDeath = {
    key: target.key,
    cause: 'shot',
    round: isAfterSpeeches ? game.round + 1 : game.round,
  };
  return withWindow(
    {
      ...spent,
      delayedDeaths: [...game.delayedDeaths, delayed],
      log: [
        ...spent.log,
        { type: 'delayed', round: game.round, key: target.key },
      ],
    },
    board,
    fired,
  );
}

function endSpeeches(game: DualGame, board: DualBoardConfiguration): DualGame {
  const isDue = (death: DelayedDeath) => death.round <= game.round;
  const due = game.delayedDeaths.filter(
    (death) => isDue(death) && getCard(game, death.key).status === 'active',
  );
  const next = {
    ...game,
    delayedDeaths: game.delayedDeaths.filter((death) => !isDue(death)),
  };
  if (due.length === 0) return openVote(next);
  return openWindow(
    next,
    board,
    'rogue',
    due.map((death) => ({ type: death.cause, targetKeys: [death.key] })),
  );
}

export function getVoteCandidates(game: DualGame): number[] {
  const pkSeats = game.vote?.stage === 'pk' ? game.vote.pkSeats : null;
  return getSeats(game).filter(
    (seat) =>
      getActiveCard(game, seat) !== null &&
      (pkSeats === null || pkSeats.includes(seat)),
  );
}

/** Not the seats in a run-off, and no idiot who has shown the card. */
export function getVoters(game: DualGame): number[] {
  return getSeats(game).filter((seat) => {
    const card = getActiveCard(game, seat);
    return (
      card !== null &&
      !game.revealedIdiotKeys.includes(card.key) &&
      !(game.vote?.stage === 'pk' && game.vote.pkSeats.includes(seat))
    );
  });
}

/** Can be changed until the host counts. */
export function castBallot(
  game: DualGame,
  seat: number,
  targetSeat: number | null,
): DualGame {
  requireDayStep(game, 'vote');
  if (!game.vote || !getVoters(game).includes(seat)) {
    throw new RoomError('NOT_YOUR_TURN');
  }
  if (targetSeat !== null && !getVoteCandidates(game).includes(targetSeat)) {
    throw new RoomError('INVALID_ACTION');
  }
  return {
    ...game,
    vote: {
      ...game.vote,
      ballots: { ...game.vote.ballots, [seat]: targetSeat },
    },
  };
}

export function getPrinceCard(game: DualGame): GameCard | null {
  return (
    game.cards.find(
      (card) => card.status === 'active' && card.roleId === 'sequence_prince',
    ) ?? null
  );
}

function countVotes(game: DualGame, passIfMissing: boolean): DualGame {
  const { vote } = game;
  if (!vote) throw new RoomError('INVALID_PHASE');
  const voters = getVoters(game);
  if (!passIfMissing && voters.some((seat) => !(seat in vote.ballots))) {
    throw new RoomError('ACTION_MISSING');
  }

  // A correction may have taken somebody's right to vote or to be voted for.
  const candidates = getVoteCandidates(game);
  const ballots = Object.fromEntries(
    voters.map((seat) => {
      const target = vote.ballots[seat] ?? null;
      return [
        seat,
        target !== null && candidates.includes(target) ? target : null,
      ];
    }),
  );
  const record = tallyVotes({
    stage: vote.stage,
    ballots,
    candidates,
    cursedSeat: game.cursedSeat,
  });
  const isPrinceOffered =
    vote.stage === 'first' &&
    !game.prince.isUsed &&
    getPrinceCard(game) !== null;
  return {
    ...toDay(game, 'vote-result', [{ type: 'vote', record }]),
    vote: { ...vote, ballots, record },
    prince: { ...game.prince, offer: isPrinceOffered ? 'open' : null },
    log: [...game.log, { type: 'vote', round: game.round, record }],
  };
}

/** Once per game, after a day's first count, even if that was a tie. */
export function decidePrince(game: DualGame, isUsed: boolean): DualGame {
  requireDayStep(game, 'vote-result');
  const card = getPrinceCard(game);
  if (game.prince.offer !== 'open' || !card) {
    throw new RoomError('NOT_YOUR_TURN');
  }
  const decided: DualGame = {
    ...game,
    prince: { isUsed, offer: isUsed ? null : 'declined' },
    log: [
      ...game.log,
      { type: 'prince', round: game.round, key: card.key, isUsed },
    ],
  };
  return isUsed
    ? openVote({
        ...decided,
        news: [...game.news, { type: 'prince', seat: card.seat }],
      })
    : decided;
}

function endWithoutExile(game: DualGame): DualGame {
  return {
    ...toDay(game, 'evening', [{ type: 'no-exile' }]),
    log: [...game.log, { type: 'no-exile', round: game.round }],
  };
}

function applyVote(
  game: DualGame,
  board: DualBoardConfiguration,
  passIfMissing: boolean,
): DualGame {
  const record = game.vote?.record;
  if (!record) throw new RoomError('INVALID_PHASE');
  if (game.prince.offer === 'open' && !passIfMissing) {
    throw new RoomError('ACTION_MISSING');
  }
  if (record.outcome === 'tie') {
    return record.stage === 'first'
      ? openVote(game, record.leadingSeats)
      : endWithoutExile(game);
  }

  const seat = record.outcome === 'exile' ? record.leadingSeats[0] : undefined;
  const card = seat === undefined ? null : getActiveCard(game, seat);
  if (!card) return endWithoutExile(game);
  if (card.roleId !== 'idiot') return exile(game, board, card.key);
  // Once shown, the card protects from every later vote as well.
  return game.revealedIdiotKeys.includes(card.key)
    ? toDay(game, 'evening', [{ type: 'idiot', seat: card.seat }])
    : { ...game, dayStep: 'idiot' };
}

function exile(
  game: DualGame,
  board: DualBoardConfiguration,
  key: string,
): DualGame {
  return openWindow(game, board, 'exile', [
    { type: 'exile', targetKeys: [key] },
  ]);
}

export function getExiledIdiot(game: DualGame): GameCard | null {
  const seat = game.vote?.record?.leadingSeats[0];
  return game.stage === 'day' && game.dayStep === 'idiot' && seat !== undefined
    ? getActiveCard(game, seat)
    : null;
}

export function decideIdiot(
  game: DualGame,
  board: DualBoardConfiguration,
  isRevealed: boolean,
): DualGame {
  requireDayStep(game, 'idiot');
  const card = getExiledIdiot(game);
  if (!card) throw new RoomError('INVALID_PHASE');
  const decided: DualGame = {
    ...game,
    log: [
      ...game.log,
      { type: 'idiot', round: game.round, key: card.key, isRevealed },
    ],
  };
  return isRevealed
    ? toDay(
        {
          ...decided,
          revealedIdiotKeys: [...game.revealedIdiotKeys, card.key],
        },
        'evening',
        [{ type: 'idiot', seat: card.seat }],
      )
    : exile(decided, board, card.key);
}

/** The host moves the day on. `step` guards against a page that is behind. */
export function continueDay(
  game: DualGame,
  board: DualBoardConfiguration,
  step: DayStep,
  passIfMissing: boolean,
): DualGame {
  requireDayStep(game, step);
  switch (step) {
    case 'dawn':
      return runDawnQueue(game, board);
    case 'speeches':
      return endSpeeches(game, board);
    case 'vote':
      return countVotes(game, passIfMissing);
    case 'vote-result':
      return applyVote(game, board, passIfMissing);
    case 'idiot':
      if (!passIfMissing) throw new RoomError('ACTION_MISSING');
      return decideIdiot(game, board, false);
    case 'evening':
      return startNight(game);
  }
}

export type PublicStage =
  'night' | 'settling' | 'over' | Exclude<DayStep, 'idiot'>;

/**
 * What everybody sees. Waiting for a death skill or for an exiled idiot looks
 * like the step before it: the wait alone would give the card away.
 */
export function getPublicStage(game: DualGame): PublicStage {
  const toPublic = (step: DayStep) => (step === 'idiot' ? 'vote-result' : step);
  if (game.stage === 'night' || game.stage === 'over') return game.stage;
  if (game.stage === 'day') return toPublic(game.dayStep);
  switch (game.window?.kind) {
    case 'shots':
    case 'bomb':
      return toPublic(game.resumeDayStep ?? 'dawn');
    case 'rogue':
      return 'speeches';
    case 'exile':
      return 'vote-result';
    default:
      return 'settling';
  }
}
