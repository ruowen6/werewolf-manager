export interface VoteTotal {
  seat: number;
  votes: number;
  voterSeats: readonly number[];
  crowBonus: number;
}

export interface VoteRecord {
  stage: 'first' | 'pk';
  /** Seats that got votes, highest first. */
  totals: readonly VoteTotal[];
  abstainedSeats: readonly number[];
  leadingSeats: readonly number[];
  outcome: 'exile' | 'tie' | 'no-votes';
}

const CROW_BONUS = 1;

/** The crow's vote counts even when nobody else voted for that seat. */
export function tallyVotes(input: {
  stage: VoteRecord['stage'];
  ballots: Readonly<Record<number, number | null>>;
  candidates: readonly number[];
  cursedSeat: number | null;
}): VoteRecord {
  const ballots = Object.entries(input.ballots).map(([voter, target]) => ({
    voter: Number(voter),
    target,
  }));
  const totals = input.candidates
    .map((seat) => {
      const voterSeats = ballots
        .filter((ballot) => ballot.target === seat)
        .map((ballot) => ballot.voter);
      const crowBonus = seat === input.cursedSeat ? CROW_BONUS : 0;
      return {
        seat,
        votes: voterSeats.length + crowBonus,
        voterSeats,
        crowBonus,
      };
    })
    .filter((total) => total.votes > 0)
    .sort(
      (first, second) => second.votes - first.votes || first.seat - second.seat,
    );
  const leadingSeats = totals
    .filter((total) => total.votes === totals[0]?.votes)
    .map((total) => total.seat);

  return {
    stage: input.stage,
    totals,
    abstainedSeats: ballots
      .filter((ballot) => ballot.target === null)
      .map((ballot) => ballot.voter),
    leadingSeats,
    outcome:
      leadingSeats.length === 0
        ? 'no-votes'
        : leadingSeats.length === 1
          ? 'exile'
          : 'tie',
  };
}
