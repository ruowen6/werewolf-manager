import type { Candidacy } from '../domain/dual/election';
import type {
  HostCommand,
  HostGameView,
  PlayerCommand,
  RoomGateway,
} from '../domain/rooms/gateway';

/** What the host's page sends for a ballot, going by the game it shows. */
export function toBallotCommand(
  game: HostGameView,
  seat: number,
  targetSeat: number | null,
): HostCommand {
  const ballots = (game.election ?? game.vote)?.ballots ?? {};
  return {
    type: 'setBallot',
    voteId: game.voteId,
    seat,
    targetSeat,
    expected: seat in ballots ? { targetSeat: ballots[seat] ?? null } : null,
  };
}

export function toCandidacyCommand(
  game: HostGameView,
  seat: number,
  candidacy: Candidacy,
): HostCommand {
  const { election } = game;
  const answer = election?.signUps[seat];
  return {
    type: 'setCandidacy',
    step: election?.step ?? 'sign-up',
    seat,
    candidacy,
    expected:
      answer === undefined
        ? null
        : election?.withdrawnSeats.includes(seat)
          ? 'withdrawn'
          : answer
            ? 'standing'
            : 'none',
  };
}

export async function toPlayerBallot(
  player: RoomGateway,
  targetSeat: number | null,
): Promise<PlayerCommand> {
  const room = await player.resumePlayerRoom();
  return {
    type: 'castBallot',
    voteId: room?.game?.vote?.id ?? -1,
    targetSeat,
  };
}
