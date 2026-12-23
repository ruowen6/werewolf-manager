import type { Candidacy } from '../../domain/dual/election';
import type { ElectionStep } from '../../domain/dual/game';
import type { HostGameView } from '../../domain/rooms/gateway';
import { formatElectionVote, formatSeats } from './game-text';
import {
  BallotTable,
  SelfDestructPanel,
  VoteActions,
  type HostDayPanelProps,
} from './HostDayPanel';

type HostElection = NonNullable<HostGameView['election']>;

export const ELECTION_STEP_LABELS: Record<ElectionStep, string> = {
  'sign-up': '警长竞选 · 上警',
  speeches: '警长竞选 · 发言',
  vote: '警长竞选 · 投票',
  'vote-result': '警长竞选 · 公布结果',
};

const NO_VOTERS_LINE =
  '没有人能投票：退水到只剩一人就自动当选，否则本局没有警长。';

export function getElectionLine(election: HostElection): string {
  const { step, stage, candidates, voters, blastedSeats, isResumed } = election;
  const lead = isResumed
    ? '天亮了，死讯稍后公布。继续警长竞选。'
    : step === 'sign-up'
      ? '天亮了，先竞选警长，死讯稍后公布。'
      : '';
  switch (step) {
    case 'sign-up':
      return `${lead}想当警长的玩家，请在手机上选择上警。`;
    case 'speeches':
      if (candidates.length === 0) {
        return `${lead}没有人竞选，本局没有警长。`;
      }
      if (candidates.length === 1) {
        return `${lead}只有 ${candidates[0]} 号竞选，${candidates[0]} 号自动当选警长。`;
      }
      if (isResumed) {
        return `${lead}还在竞选的是 ${formatSeats(candidates)}，请从刚才发言的玩家继续。${voters.length === 0 ? NO_VOTERS_LINE : ''}`;
      }
      if (voters.length === 0) {
        return `每个人都上过警，请照常依次发言，发言时可以退水。${NO_VOTERS_LINE}`;
      }
      return stage === 'pk'
        ? `${formatSeats(candidates)}在 PK 台上，请依次再发言一轮。`
        : `上警的是 ${formatSeats(candidates)}，请依次发言。投票开始前可以退水。`;
    case 'vote':
      return stage === 'pk'
        ? `开始 PK 投票。除了 PK 台上的玩家${blastedSeats.length > 0 ? `和自爆的 ${formatSeats(blastedSeats)}` : ''}，其他人都可以在手机上投票。`
        : `开始投票选警长。没有上过警的玩家请在手机上投票，退水的玩家这一轮不能投。${blastedSeats.length > 0 ? `自爆的 ${formatSeats(blastedSeats)}不能投。` : ''}`;
    case 'vote-result':
      if (!election.record) return '';
      return `${voters.length === 0 && blastedSeats.length === 0 ? '每个人都上过警，' : ''}${formatElectionVote(election.record)}`;
  }
}

const CANDIDACY_LABELS: Record<Candidacy, string> = {
  none: '不上警',
  standing: '竞选',
  withdrawn: '已退水',
};

function CandidateTable({
  election,
  names,
  isBusy,
  onCommand,
}: Pick<HostDayPanelProps, 'names' | 'isBusy' | 'onCommand'> & {
  election: HostElection;
}) {
  const isSignUp = election.step === 'sign-up';
  const answers = election.seats.filter((seat) => seat in election.signUps);

  return (
    <section className="game-panel" aria-labelledby="candidates-title">
      <h2 id="candidates-title">
        {isSignUp
          ? `上警选择 ${answers.length} / ${election.seats.length}`
          : '竞选情况'}
      </h2>
      <p>
        {isSignUp
          ? '玩家自己选择。结束上警之前，其他玩家只知道有几个人选了。'
          : '玩家自己退水。需要代为操作或更正时，在这里改。'}
      </p>
      <ul className="ballot-list">
        {election.seats.map((seat) => {
          const candidacy: Candidacy | null = !(seat in election.signUps)
            ? null
            : election.withdrawnSeats.includes(seat)
              ? 'withdrawn'
              : election.signUps[seat]
                ? 'standing'
                : 'none';
          const choices: readonly Candidacy[] = isSignUp
            ? ['none', 'standing']
            : ['none', 'standing', 'withdrawn'];
          return (
            <li key={seat}>
              <label htmlFor={`candidacy-${seat}`}>
                <strong>{seat} 号</strong> {names.get(seat)}
              </label>
              <select
                id={`candidacy-${seat}`}
                disabled={isBusy}
                value={candidacy ?? ''}
                onChange={(event) =>
                  onCommand({
                    type: 'setCandidacy',
                    step: election.step,
                    seat,
                    candidacy: event.target.value as Candidacy,
                    expected: candidacy,
                  })
                }
              >
                {candidacy === null ? (
                  <option value="" disabled>
                    还没选
                  </option>
                ) : null}
                {choices.map((choice) => (
                  <option key={choice} value={choice}>
                    {CANDIDACY_LABELS[choice]}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function getContinueLabel(election: HostElection): string {
  const { step, candidates, record } = election;
  if (step === 'sign-up') return '上警结束，继续';
  if (step === 'vote') return '全部投完，计票';
  if (step === 'vote-result') {
    return record?.outcome === 'tie' && election.stage === 'first'
      ? '念完了，进入 PK'
      : '念完了，结束竞选';
  }
  if (candidates.length <= 1) return '念完了，结束竞选';
  return election.voters.length > 0
    ? '发言结束，开始投票'
    : '发言结束，宣布没有警长';
}

export function HostElectionPanel(props: HostDayPanelProps) {
  const { game, names, showsData, isBusy, onCommand } = props;
  const { election } = game;
  if (!election) return null;
  const { step } = election;
  const missingAnswers = election.seats.filter(
    (seat) => !(seat in election.signUps),
  ).length;
  const missingVotes = election.voters.filter(
    (seat) => !(seat in election.ballots),
  ).length;

  function goOn(passIfMissing: boolean) {
    onCommand({ type: 'continueElection', step, passIfMissing });
  }

  return (
    <>
      <div className="game-actions">
        {step === 'sign-up' && missingAnswers > 0 ? (
          <>
            <button className="primary-button" type="button" disabled>
              还差 {missingAnswers} 人选择
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={isBusy}
              onClick={() => goOn(true)}
            >
              没选的记为不上警，继续
            </button>
          </>
        ) : step === 'vote' && missingVotes > 0 ? (
          <VoteActions
            missingCount={missingVotes}
            isBusy={isBusy}
            onCount={() => goOn(true)}
          />
        ) : (
          <button
            className="primary-button"
            type="button"
            disabled={isBusy}
            onClick={() => goOn(false)}
          >
            {getContinueLabel(election)}
          </button>
        )}
      </div>
      {(step === 'sign-up' && showsData) ||
      (step === 'speeches' && election.stage === 'first') ? (
        <CandidateTable
          election={election}
          names={names}
          isBusy={isBusy}
          onCommand={onCommand}
        />
      ) : null}
      {step === 'vote' && showsData ? (
        <BallotTable
          vote={election}
          voteId={game.voteId}
          names={names}
          isBusy={isBusy}
          onCommand={onCommand}
        />
      ) : null}
      {showsData ? <SelfDestructPanel {...props} /> : null}
    </>
  );
}
