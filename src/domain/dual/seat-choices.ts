import { RoomError } from '../rooms/errors';
import { castBallot } from './day';
import {
  castElectionBallot,
  getCandidacy,
  setCandidacy,
  type Candidacy,
} from './election';
import type { DualGame, ElectionStep } from './game';

/**
 * Choices for one seat, made while everybody else is choosing too. They do not
 * depend on what happens at the other seats, so they check only what they are
 * about: that it is still the same vote or step, and, when the host acts, that
 * this seat still shows what the host has seen.
 */

export interface Ballot {
  targetSeat: number | null;
}

/** For the vote that is open now: the sheriff's election or an exile. */
export function castVote(
  game: DualGame,
  input: Ballot & { voteId: number; seat: number },
): DualGame {
  const { voteId, seat, targetSeat } = input;
  // A run-off or a repeated vote may offer the very same seats.
  if (game.voteNumber !== voteId) throw new RoomError('STEP_CHANGED');
  return game.stage === 'election'
    ? castElectionBallot(game, seat, targetSeat)
    : castBallot(game, seat, targetSeat);
}

export function castVoteAsHost(
  game: DualGame,
  input: Ballot & { voteId: number; seat: number; expected: Ballot | null },
): DualGame {
  const voted = castVote(game, input);
  const ballots =
    (game.stage === 'election' ? game.election : game.vote)?.ballots ?? {};
  const current = ballots[input.seat];
  // Otherwise the host would silently replace what a player has just chosen.
  if (current !== input.expected?.targetSeat) {
    throw new RoomError('VERSION_CONFLICT');
  }
  return voted;
}

export function setCandidacyAsHost(
  game: DualGame,
  input: {
    step: ElectionStep;
    seat: number;
    candidacy: Candidacy;
    expected: Candidacy | null;
  },
): DualGame {
  const { step, seat, candidacy, expected } = input;
  if (game.stage !== 'election' || game.election?.step !== step) {
    throw new RoomError('STEP_CHANGED');
  }
  const changed = setCandidacy(game, seat, candidacy);
  if (getCandidacy(game, seat) !== expected) {
    throw new RoomError('VERSION_CONFLICT');
  }
  return changed;
}
