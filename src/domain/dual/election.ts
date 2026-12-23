import type { DualBoardConfiguration } from '../rooms/board';
import { RoomError } from '../rooms/errors';
import { FULL_SIGN_UP_FIELD } from './first-board';
import {
  getActiveCard,
  getSeatOptions,
  getSeats,
  HOST_SEAT,
  openWindow,
  requireStage,
  settleHeldNight,
  type DualGame,
  type Election,
  type ElectionStep,
  type PublicNews,
  type SeatOption,
} from './game';
import { getDualCard } from './hands';
import { tallyVotes } from './voting';

export type Candidacy = 'none' | 'standing' | 'withdrawn';

/** Two blasts within one election take the badge out of the game. */
const BLASTS_THAT_LOSE_THE_BADGE = 2;

function requireElection(game: DualGame): Election {
  requireStage(game, 'election');
  if (!game.election) throw new RoomError('INVALID_PHASE');
  return game.election;
}

function withElection(game: DualGame, patch: Partial<Election>): DualGame {
  return { ...game, election: { ...requireElection(game), ...patch } };
}

/** Moving on also ends the state of having been resumed. */
function toStep(
  game: DualGame,
  step: ElectionStep,
  patch: Partial<Election> = {},
): DualGame {
  return withElection(game, { ...patch, step, isResumed: false });
}

/** Everybody who may stand. The host never becomes sheriff. */
export function getElectionSeats(game: DualGame): number[] {
  return getSeats(game).filter(
    (seat) => seat !== HOST_SEAT && getActiveCard(game, seat) !== null,
  );
}

export function getCandidates(game: DualGame): number[] {
  const { election } = game;
  if (!election) return [];
  return getElectionSeats(game).filter(
    (seat) =>
      !election.withdrawnSeats.includes(seat) &&
      (election.stage === 'pk'
        ? election.pkSeats.includes(seat)
        : election.signUps[seat] === true),
  );
}

/**
 * First only those who never stood, so neither candidates nor whoever has
 * withdrawn. In a run-off everybody except the candidates. Never the host.
 */
export function getElectionVoters(game: DualGame): number[] {
  const { election } = game;
  if (!election) return [];
  const candidates = getCandidates(game);
  return getSeats(game).filter((seat) => {
    const card = getActiveCard(game, seat);
    return (
      seat !== HOST_SEAT &&
      card !== null &&
      !game.revealedIdiotKeys.includes(card.key) &&
      (election.stage === 'pk'
        ? !candidates.includes(seat)
        : election.signUps[seat] !== true)
    );
  });
}

/** Nobody can when everybody has stood. Then there is no vote to open. */
export function canAnybodyVote(game: DualGame): boolean {
  return getElectionVoters(game).length > 0;
}

/** Can be changed until the host closes the sign-up. */
export function answerSignUp(
  game: DualGame,
  seat: number,
  isStanding: boolean,
): DualGame {
  const election = requireElection(game);
  if (election.step !== 'sign-up') throw new RoomError('STEP_CHANGED');
  if (!getElectionSeats(game).includes(seat)) {
    throw new RoomError('NOT_YOUR_TURN');
  }
  return withElection(game, {
    signUps: { ...election.signUps, [seat]: isStanding },
  });
}

/** Until the first vote. It cannot be taken back, except by the host. */
export function withdraw(game: DualGame, seat: number): DualGame {
  const election = requireElection(game);
  if (election.step !== 'speeches' || election.stage !== 'first') {
    throw new RoomError('STEP_CHANGED');
  }
  if (!getCandidates(game).includes(seat)) throw new RoomError('NOT_YOUR_TURN');
  return {
    ...withElection(game, {
      withdrawnSeats: [...election.withdrawnSeats, seat],
    }),
    log: [...game.log, { type: 'withdrawn', round: game.round, seat }],
  };
}

/** Null: this seat has not answered yet. */
export function getCandidacy(game: DualGame, seat: number): Candidacy | null {
  const answer = game.election?.signUps[seat];
  if (answer === undefined) return null;
  if (game.election?.withdrawnSeats.includes(seat)) return 'withdrawn';
  return answer ? 'standing' : 'none';
}

/** The host acts for somebody or repairs a mistake, until the first vote. */
export function setCandidacy(
  game: DualGame,
  seat: number,
  candidacy: Candidacy,
): DualGame {
  const election = requireElection(game);
  const isOpen =
    election.step === 'sign-up' ||
    (election.step === 'speeches' && election.stage === 'first');
  if (!isOpen) throw new RoomError('STEP_CHANGED');
  if (
    !getElectionSeats(game).includes(seat) ||
    (election.step === 'sign-up' && candidacy === 'withdrawn')
  ) {
    throw new RoomError('INVALID_ACTION');
  }
  const others = election.withdrawnSeats.filter((other) => other !== seat);
  return withElection(game, {
    signUps: { ...election.signUps, [seat]: candidacy !== 'none' },
    withdrawnSeats: candidacy === 'withdrawn' ? [...others, seat] : others,
  });
}

export function castElectionBallot(
  game: DualGame,
  seat: number,
  targetSeat: number | null,
): DualGame {
  const election = requireElection(game);
  if (election.step !== 'vote') throw new RoomError('STEP_CHANGED');
  if (!getElectionVoters(game).includes(seat)) {
    throw new RoomError('NOT_YOUR_TURN');
  }
  if (targetSeat !== null && !getCandidates(game).includes(targetSeat)) {
    throw new RoomError('INVALID_ACTION');
  }
  return withElection(game, {
    ballots: { ...election.ballots, [seat]: targetSeat },
  });
}

function closeSignUp(
  game: DualGame,
  board: DualBoardConfiguration,
  passIfMissing: boolean,
): DualGame {
  const { signUps } = requireElection(game);
  const seats = getElectionSeats(game);
  if (!passIfMissing && seats.some((seat) => !(seat in signUps))) {
    throw new RoomError('ACTION_MISSING');
  }
  const closed = toStep(game, 'speeches', {
    signUps: Object.fromEntries(
      seats.map((seat) => [seat, signUps[seat] ?? false]),
    ),
  });
  const logged: DualGame = {
    ...closed,
    log: [
      ...game.log,
      { type: 'candidates', round: game.round, seats: getCandidates(closed) },
    ],
  };
  // Everybody stands, and the host has chosen not to hear speeches for nothing.
  return !canAnybodyVote(logged) &&
    board.ruleSelections[FULL_SIGN_UP_FIELD] === 'skip'
    ? countBallots(logged, true)
    : logged;
}

/** Without any voter this is how the host announces that there is no sheriff. */
function countBallots(game: DualGame, passIfMissing: boolean): DualGame {
  const election = requireElection(game);
  const voters = getElectionVoters(game);
  if (!passIfMissing && voters.some((seat) => !(seat in election.ballots))) {
    throw new RoomError('ACTION_MISSING');
  }
  // A correction may have taken a candidate or a voter away.
  const candidates = getCandidates(game);
  const ballots = Object.fromEntries(
    voters.map((seat) => {
      const target = election.ballots[seat] ?? null;
      return [
        seat,
        target !== null && candidates.includes(target) ? target : null,
      ];
    }),
  );
  // Neither the crow nor a badge counts here.
  const record = tallyVotes({ stage: election.stage, ballots, candidates });
  return {
    ...toStep(game, 'vote-result', { ballots, record }),
    news: [...game.news, { type: 'election-vote', record }],
    log: [...game.log, { type: 'election-vote', round: game.round, record }],
  };
}

function finishElection(
  game: DualGame,
  board: DualBoardConfiguration,
  seat: number | null,
): DualGame {
  return settleHeldNight(
    {
      ...game,
      election: null,
      sheriffKey:
        seat === null ? null : (getActiveCard(game, seat)?.key ?? null),
      news: [...game.news, { type: 'sheriff', seat }],
      log: [...game.log, { type: 'sheriff', round: game.round, seat }],
    },
    board,
  );
}

/** The host moves the election on. `step` guards against a page behind. */
export function continueElection(
  game: DualGame,
  board: DualBoardConfiguration,
  step: ElectionStep,
  passIfMissing: boolean,
): DualGame {
  const election = requireElection(game);
  if (election.step !== step) throw new RoomError('STEP_CHANGED');
  switch (step) {
    case 'sign-up':
      return closeSignUp(game, board, passIfMissing);
    case 'speeches': {
      // The last one standing is elected without a vote; with nobody left the
      // game has no sheriff.
      const candidates = getCandidates(game);
      if (candidates.length <= 1) {
        return finishElection(game, board, candidates[0] ?? null);
      }
      return canAnybodyVote(game)
        ? {
            ...toStep(game, 'vote', { ballots: {}, record: null }),
            voteNumber: game.voteNumber + 1,
          }
        : countBallots(game, true);
    }
    case 'vote':
      return countBallots(game, passIfMissing);
    case 'vote-result': {
      const { record } = election;
      if (!record) throw new RoomError('INVALID_PHASE');
      if (record.outcome === 'tie' && election.stage === 'first') {
        return toStep(game, 'speeches', {
          stage: 'pk',
          pkSeats: record.leadingSeats,
          ballots: {},
          record: null,
        });
      }
      return finishElection(
        game,
        board,
        record.outcome === 'single' ? (record.leadingSeats[0] ?? null) : null,
      );
    }
  }
}

/**
 * Whom a wolf may point at when it blows up: whoever the wolves can attack in
 * the night that follows, so the wolf itself only if it has a card left.
 */
export function getPointOptions(game: DualGame, seat: number): SeatOption[] {
  const hasCardLeft = game.cards.some(
    (card) => card.seat === seat && card.status === 'dormant',
  );
  return getSeatOptions(game).map((option) =>
    option.seat === seat && !hasCardLeft
      ? { ...option, blockedBy: 'out' }
      : option,
  );
}

/**
 * While candidates or, by day, everybody speaks, and never once a vote has been
 * opened. The sign-up has no button of its own, to keep it simple: a wolf that
 * wants to blow up right away can do so as soon as the first speech begins.
 */
export function maySelfDestruct(game: DualGame, seat: number): boolean {
  const isOpen =
    game.stage === 'election'
      ? game.election?.step === 'speeches'
      : game.stage === 'day' && game.dayStep === 'speeches';
  const card = getActiveCard(game, seat);
  return (
    isOpen && card !== null && getDualCard(card.roleId).canSelfDestruct === true
  );
}

/**
 * Kills the active card only and ends the day. Nothing else of this day takes
 * place, so whoever would have died after the speeches lives until the next.
 * Instead of last words the wolf may point at somebody for the coming night.
 */
export function selfDestruct(
  game: DualGame,
  board: DualBoardConfiguration,
  seat: number,
  pointedSeat: number | null,
): DualGame {
  const card = getActiveCard(game, seat);
  // The same answer for every reason: it must not say who could do this.
  if (!card || !maySelfDestruct(game, seat)) {
    throw new RoomError('NOT_YOUR_TURN');
  }
  const isOpen = getPointOptions(game, seat).some(
    (option) => option.seat === pointedSeat && option.blockedBy === null,
  );
  if (pointedSeat !== null && !isOpen) throw new RoomError('INVALID_ACTION');
  const { election } = game;
  const blastCount = (election?.blastCount ?? 0) + 1;
  const isBadgeLost =
    election !== null && blastCount >= BLASTS_THAT_LOSE_THE_BADGE;
  const news: PublicNews[] = [{ type: 'blast', seat }];
  if (isBadgeLost) news.push({ type: 'sheriff', seat: null });

  return openWindow(
    {
      ...game,
      election:
        election === null || isBadgeLost
          ? null
          : {
              ...election,
              blastCount,
              withdrawnSeats:
                election.signUps[seat] === true &&
                !election.withdrawnSeats.includes(seat)
                  ? [...election.withdrawnSeats, seat]
                  : election.withdrawnSeats,
            },
      pointedAttack:
        pointedSeat === null ? null : { bySeat: seat, targetSeat: pointedSeat },
      news: [...game.news, ...news],
      log: [
        ...game.log,
        { type: 'pointed', round: game.round, seat, targetSeat: pointedSeat },
        ...(isBadgeLost
          ? [{ type: 'sheriff' as const, round: game.round, seat: null }]
          : []),
      ],
    },
    board,
    'blast',
    [{ type: 'blast', targetKeys: [card.key] }],
  );
}
