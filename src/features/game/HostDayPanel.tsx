import { useMemo, type ReactNode } from 'react';

import {
  HOST_SEAT,
  type DayStep,
  type PublicNews,
} from '../../domain/dual/game';
import type {
  HostCommand,
  HostGameCard,
  HostGameView,
} from '../../domain/rooms/gateway';
import {
  IDIOT_TEXT,
  PRINCE_TEXT,
  ShotForm,
  SkillChoice,
  VoteForm,
} from './DayForms';
import { formatCard, formatNews, formatSeats, formatVote } from './game-text';

/** The same words every day, or the others would hear that a skill waits. */
const SKILL_LINE = '如果有玩家要发动技能，请在手机上选择。';

/** What has become public since the last thing that was read out. */
function readNews(news: readonly PublicNews[]): string {
  const text = news.map(formatNews).join('');
  return news.some((item) => item.type === 'deaths')
    ? `${text}请死亡的玩家发表遗言。`
    : text;
}

export function getDayLine(game: HostGameView): string {
  const { news } = game;
  const night = news.find((item) => item.type === 'night');
  const silenced = night?.type === 'night' ? night.silencedSeat : null;
  const lastVote = news.map((item) => item.type).lastIndexOf('vote');

  switch (game.dayStep) {
    case 'dawn': {
      // Only the first night's dead may speak; by day everybody may.
      const hasLastWords =
        game.round === 1 &&
        night?.type === 'night' &&
        night.deadSeats.length > 0;
      return `天亮了。${night ? formatNews(night) : ''}${hasLastWords ? '请死亡的玩家发表遗言。' : ''}${SKILL_LINE}`;
    }
    case 'speeches':
      return `${readNews(news.filter((item) => item.type !== 'night'))}现在开始发言。${silenced === null ? '' : `${silenced} 号被禁言，只能用手势。`}`;
    case 'vote': {
      if (game.vote?.stage === 'pk') {
        return `${formatSeats(game.vote.pkSeats)}平票，进入 PK 台，请依次发言。其他玩家请在手机上重新投票。`;
      }
      const last = news.at(-1);
      if (last?.type === 'prince') {
        return `${formatNews(last)}请 ${last.seat} 号额外发言一次，然后大家在手机上重新投票。`;
      }
      const evening = news.filter(
        (item) => item.type === 'deaths' && item.kind === 'rogue',
      );
      return `发言结束。${readNews(evening)}开始放逐投票，请在手机上投票，也可以弃票。`;
    }
    case 'vote-result':
    case 'idiot':
      return `${game.vote?.record ? formatVote(game.vote.record) : ''}${SKILL_LINE}`;
    case 'evening':
      return readNews(news.slice(lastVote + 1)) || '白天结束了。';
  }
}

const CONTINUE_LABELS: Record<DayStep, string> = {
  dawn: '念完了，继续',
  speeches: '发言结束，开始投票',
  vote: '全部投完，计票',
  'vote-result': '念完了，继续',
  idiot: '记为不翻牌，继续',
  evening: '天黑，进入下一夜',
};

interface HostDayPanelProps {
  game: HostGameView;
  names: ReadonlyMap<number, string>;
  demoSeats: readonly number[];
  showsData: boolean;
  isBusy: boolean;
  onCommand: (command: HostCommand) => void;
}

/** Whose decision is due. Open for the host's own card and demo players. */
function Decision({
  card,
  names,
  demoSeats,
  title,
  children,
}: {
  card: HostGameCard | undefined;
  names: ReadonlyMap<number, string>;
  demoSeats: readonly number[];
  title: string;
  children: ReactNode;
}) {
  if (!card) return null;
  const isOwn = card.seat === HOST_SEAT;
  const isHostsTask = isOwn || demoSeats.includes(card.seat);

  return (
    <section className="game-panel" aria-label="等待决定">
      <h3>
        {isOwn ? '轮到你自己的牌：' : ''}
        {formatCard(card)}
        {title}
      </h3>
      {isHostsTask ? (
        children
      ) : (
        <>
          <p>
            正在等 {card.seat} 号 {names.get(card.seat)}
            在手机上选择。其他玩家看不出你在等谁。
          </p>
          <details>
            <summary>代为决定</summary>
            {children}
          </details>
        </>
      )}
    </section>
  );
}

function BallotTable({
  game,
  names,
  isBusy,
  onCommand,
}: Pick<HostDayPanelProps, 'game' | 'names' | 'isBusy' | 'onCommand'>) {
  const { vote } = game;
  if (!vote) return null;

  return (
    <section className="game-panel" aria-labelledby="ballots-title">
      <h2 id="ballots-title">
        逐票记录 {Object.keys(vote.ballots).length} / {vote.voters.length}
      </h2>
      <p>玩家自己投票。需要代投或更正时，在这里改。</p>
      <ul className="ballot-list">
        {vote.voters.map((seat) => {
          const hasVoted = seat in vote.ballots;
          const target = vote.ballots[seat] ?? null;
          return (
            <li key={seat}>
              <label htmlFor={`ballot-${seat}`}>
                <strong>{seat} 号</strong> {names.get(seat)}
              </label>
              <select
                id={`ballot-${seat}`}
                disabled={isBusy}
                value={
                  !hasVoted ? 'none' : target === null ? 'pass' : String(target)
                }
                onChange={(event) => {
                  const { value } = event.target;
                  if (value === 'none') return;
                  onCommand({
                    type: 'setBallot',
                    seat,
                    targetSeat: value === 'pass' ? null : Number(value),
                  });
                }}
              >
                <option value="none" disabled>
                  还没投
                </option>
                <option value="pass">弃票</option>
                {vote.candidates.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    投 {candidate} 号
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

export function HostShotPanel(props: HostDayPanelProps) {
  const { game, names, isBusy, onCommand } = props;
  if (!game.shooter) return null;
  const card = game.cards.find(({ key }) => key === game.shooter?.key);

  return (
    <Decision {...props} card={card} title="可以开枪">
      <ShotForm
        key={game.shooter.key}
        seats={game.shooter.seats}
        names={names}
        isBusy={isBusy}
        onSubmit={(targetSeat) => onCommand({ type: 'setShot', targetSeat })}
      />
    </Decision>
  );
}

export function HostDayPanel(props: HostDayPanelProps) {
  const { game, names, showsData, isBusy, onCommand } = props;
  const { dayStep, vote, prince, idiotKey } = game;
  const cards = useMemo(
    () => new Map(game.cards.map((card) => [card.key, card])),
    [game.cards],
  );
  const label = (key: string) => {
    const card = cards.get(key);
    return card ? formatCard(card) : key;
  };
  const missingVotes =
    dayStep === 'vote' && vote
      ? vote.voters.filter((seat) => !(seat in vote.ballots))
      : [];
  const waitsForPrince = prince?.offer === 'open';
  const isWaiting =
    missingVotes.length > 0 || waitsForPrince || dayStep === 'idiot';
  const notes = [
    ...game.pendingShotKeys.map((key) => `${label(key)}接下来可以开枪。`),
    game.armedBomb && dayStep === 'dawn'
      ? `炸弹会炸到昨天投票的 ${formatSeats(game.armedBomb.seats) || '0 人'}。`
      : null,
    game.cursedSeat === null
      ? null
      : `${game.cursedSeat} 号被乌鸦诅咒，投票时自动多一票。`,
    ...game.delayedDeaths
      .filter((death) => death.round <= game.round)
      .map(({ key }) => `${label(key)}在发言结束后死亡。`),
  ].filter(Boolean);

  function goOn(passIfMissing: boolean) {
    onCommand({ type: 'continueDay', step: dayStep, passIfMissing });
  }

  return (
    <>
      {showsData && dayStep !== 'evening' && notes.length > 0 ? (
        <ul className="settlement-list game-panel">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}

      {dayStep === 'vote' && vote?.voters.includes(HOST_SEAT) ? (
        <section className="game-panel" aria-label="你的投票">
          <h3>你的投票</h3>
          <VoteForm
            key={`${game.round}:${vote.stage}:${vote.ballots[HOST_SEAT]}`}
            candidates={vote.candidates}
            names={names}
            hasVoted={HOST_SEAT in vote.ballots}
            ownTarget={vote.ballots[HOST_SEAT] ?? null}
            isBusy={isBusy}
            onSubmit={(targetSeat) =>
              onCommand({ type: 'setBallot', seat: HOST_SEAT, targetSeat })
            }
          />
        </section>
      ) : null}

      {waitsForPrince && showsData ? (
        <Decision
          {...props}
          card={cards.get(prince.key)}
          title="可以作废这次投票"
        >
          <SkillChoice
            {...PRINCE_TEXT}
            isBusy={isBusy}
            onChoose={(isUsed) => onCommand({ type: 'setPrince', isUsed })}
          />
        </Decision>
      ) : null}
      {idiotKey && showsData ? (
        <Decision {...props} card={cards.get(idiotKey)} title="可以翻牌">
          <SkillChoice
            {...IDIOT_TEXT}
            isBusy={isBusy}
            onChoose={(isRevealed) =>
              onCommand({ type: 'setIdiot', isRevealed })
            }
          />
        </Decision>
      ) : null}

      <div className="game-actions">
        {isWaiting ? null : (
          <button
            className="primary-button"
            type="button"
            disabled={isBusy}
            onClick={() => goOn(false)}
          >
            {CONTINUE_LABELS[dayStep]}
          </button>
        )}
        {missingVotes.length > 0 ? (
          <>
            <button className="primary-button" type="button" disabled>
              还差 {missingVotes.length} 人投票
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={isBusy}
              onClick={() => goOn(true)}
            >
              没投的记为弃票，计票
            </button>
          </>
        ) : null}
        {waitsForPrince || dayStep === 'idiot' ? (
          <button
            className="secondary-button"
            type="button"
            disabled={isBusy}
            onClick={() => goOn(true)}
          >
            {waitsForPrince ? '记为不发动，继续' : CONTINUE_LABELS.idiot}
          </button>
        ) : null}
      </div>

      {dayStep === 'vote' && showsData ? <BallotTable {...props} /> : null}
    </>
  );
}
