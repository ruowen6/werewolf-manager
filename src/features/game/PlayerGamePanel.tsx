import { useCallback, useEffect, useMemo, useState } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { ProductGlyph } from '../../components/ProductGlyph';
import { HOST_SEAT, type NightAction } from '../../domain/dual/game';
import type {
  NightTurn,
  PlayerCommand,
  PlayerGameView,
  PlayerTurn,
} from '../../domain/rooms/gateway';
import { ConfirmDialog } from '../rooms/ConfirmDialog';
import { getErrorMessage } from '../rooms/room-error-messages';
import { usePrivateReveal } from '../rooms/usePrivateReveal';
import {
  formatAction,
  formatInspection,
  formatNews,
  formatSeats,
  OUTCOME_LABELS,
} from './game-text';
import {
  BadgeForm,
  IDIOT_TEXT,
  PRINCE_TEXT,
  SelfDestructForm,
  ShotForm,
  SkillChoice,
  VoteForm,
} from './DayForms';
import { NightActionForm } from './NightActionForm';

/** Long enough to discuss a target; it still covers a forgotten phone. */
export const TURN_TIMEOUT_MS = 180_000;

interface PlayerGamePanelProps {
  game: PlayerGameView;
  /** Changes whenever this player's own turn may look different. */
  revision: number;
  onCommand: (command: PlayerCommand) => Promise<void>;
}

function WolfTeam({ turn }: { turn: NightTurn }) {
  if (turn.stepId !== 'wolf-team') return null;
  const { teammates, wolfProposal } = turn;

  return (
    <div className="night-form__info">
      <p>
        {teammates.length > 0
          ? `你的狼队友：${formatSeats(teammates)}。由一个人选择即可。`
          : '今晚只有你一名狼人生效。'}
      </p>
      {wolfProposal ? (
        <p className="night-form__result">
          {wolfProposal.bySeat} 号已选择
          {wolfProposal.target === null
            ? '空刀'
            : `刀 ${wolfProposal.target} 号`}
          ，正在等上帝和你们确认。要改可以重新选择。
        </p>
      ) : null}
    </div>
  );
}

function NightTurnContent({
  turn,
  names,
  isBusy,
  onSubmit,
}: {
  turn: NightTurn;
  names: ReadonlyMap<number, string>;
  isBusy: boolean;
  onSubmit: (action: NightAction) => void;
}) {
  if (turn.action) {
    return (
      <div className="night-form">
        <p className="night-form__result">
          已记录：{formatAction(turn.panel, turn.action)}
        </p>
        {turn.inspection ? (
          <p className="night-form__result">
            查验结果：{formatInspection(turn.inspection)}
          </p>
        ) : null}
        <p>请等待上帝进入下一个环节。需要更改请告诉上帝。</p>
      </div>
    );
  }

  const proposal = turn.wolfProposal;
  return (
    <>
      <WolfTeam turn={turn} />
      <NightActionForm
        // A teammate's change replaces what is selected here.
        key={proposal ? `${proposal.bySeat}:${proposal.target}` : 'none'}
        panel={turn.panel}
        names={names}
        initialAction={
          proposal ? { kind: 'target', seat: proposal.target } : null
        }
        isBusy={isBusy}
        onSubmit={onSubmit}
      />
    </>
  );
}

function TurnContent({
  turn,
  names,
  isBusy,
  onCommand,
}: {
  turn: PlayerTurn;
  names: ReadonlyMap<number, string>;
  isBusy: boolean;
  onCommand: (command: PlayerCommand) => void;
}) {
  switch (turn.kind) {
    case 'night':
      return (
        <>
          {turn.pointedAttack ? (
            <p className="night-form__info pointed-attack">
              {turn.pointedAttack.bySeat} 号自爆时指刀{' '}
              {turn.pointedAttack.targetSeat} 号。只在今晚显示，刀谁由你们决定。
            </p>
          ) : null}
          <NightTurnContent
            turn={turn}
            names={names}
            isBusy={isBusy}
            onSubmit={(action) =>
              onCommand({
                type: 'submitNightAction',
                stepId: turn.stepId,
                action,
              })
            }
          />
        </>
      );
    case 'shot':
      return (
        <>
          <p className="night-form__info">
            你的{turn.cardName}已经死亡，可以开枪带走一名玩家，也可以放弃。
          </p>
          <ShotForm
            seats={turn.seats}
            names={names}
            isBusy={isBusy}
            onSubmit={(targetSeat) =>
              onCommand({ type: 'submitShot', targetSeat })
            }
          />
        </>
      );
    case 'badge':
      return (
        <>
          <p className="night-form__info">
            你是警长，你的{turn.cardName}
            已经死亡。请把警徽移交给一名玩家，或者撕毁。撕毁后本局不再有警长。
          </p>
          <BadgeForm
            seats={turn.seats}
            names={names}
            isBusy={isBusy}
            onSubmit={(targetSeat) =>
              onCommand({ type: 'submitBadge', targetSeat })
            }
          />
        </>
      );
    case 'prince':
      return turn.isDeclined ? (
        <p className="night-form__result">已记录：这次不发动。</p>
      ) : (
        <SkillChoice
          {...PRINCE_TEXT}
          isBusy={isBusy}
          onChoose={(isUsed) => onCommand({ type: 'submitPrince', isUsed })}
        />
      );
    case 'idiot':
      return (
        <SkillChoice
          {...IDIOT_TEXT}
          isBusy={isBusy}
          onChoose={(isRevealed) =>
            onCommand({ type: 'submitIdiot', isRevealed })
          }
        />
      );
  }
}

function TurnCard({ game, revision, onCommand }: PlayerGamePanelProps) {
  const gateway = useRoomGateway();
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const load = useCallback(() => gateway.getMyTurn(), [gateway]);
  const {
    content: turn,
    isLoading,
    message,
    reveal,
    refresh,
    hide,
  } = usePrivateReveal({
    load,
    timeoutMs: TURN_TIMEOUT_MS,
    initialMessage: '内容默认遮盖，请确认身边没有其他玩家。',
    revealedMessage: '',
    timeoutMessage: '展示已超时，内容已自动隐藏。',
  });
  const names = useMemo(
    () =>
      new Map(
        game.seats.map(({ seatNumber, nickname }) => [seatNumber, nickname]),
      ),
    [game.seats],
  );

  useEffect(() => {
    void refresh();
  }, [refresh, revision]);

  async function submit(command: PlayerCommand) {
    setError('');
    setIsBusy(true);
    try {
      await onCommand(command);
      await refresh();
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setIsBusy(false);
    }
  }

  if (!turn) {
    return (
      <section
        className="identity-card identity-card--covered turn-card"
        aria-label="轮到你行动"
      >
        <div className="privacy-shield" aria-hidden="true">
          <ProductGlyph name="privacy" />
        </div>
        <h2>{game.turn === 'done' ? '你已经行动' : '轮到你行动'}</h2>
        <button
          className="primary-button full-width"
          type="button"
          disabled={isLoading}
          aria-busy={isLoading}
          onClick={() => void reveal()}
        >
          {isLoading
            ? '正在读取…'
            : game.turn === 'done'
              ? '查看结果'
              : '打开并行动'}
        </button>
        <p className="privacy-feedback" aria-live="polite">
          {message}
        </p>
      </section>
    );
  }

  return (
    <section
      className="identity-card identity-card--revealed turn-card game-tone"
      aria-label="我的行动"
    >
      <div className="identity-heading">
        <span className="demo-badge">仅自己可见</span>
        <strong>{turn.cardName}</strong>
      </div>
      <TurnContent
        turn={turn}
        names={names}
        isBusy={isBusy}
        onCommand={(command) => void submit(command)}
      />
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <button
        className="secondary-button full-width"
        type="button"
        onClick={() => hide('你已主动隐藏。')}
      >
        隐藏
      </button>
    </section>
  );
}

/** For choices that everybody may see being made. */
function useCommand(onCommand: PlayerGamePanelProps['onCommand']) {
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  async function submit(command: PlayerCommand) {
    setError('');
    setIsBusy(true);
    try {
      await onCommand(command);
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setIsBusy(false);
    }
  }

  const message = error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null;
  return { isBusy, message, submit };
}

function VoteCard({ game, onCommand }: PlayerGamePanelProps) {
  const { isBusy, message, submit } = useCommand(onCommand);
  const { vote } = game;
  if (!vote) return null;
  const names = new Map(
    game.seats.map(({ seatNumber, nickname }) => [seatNumber, nickname]),
  );
  const isExile = vote.purpose === 'exile';
  const title =
    vote.stage === 'pk'
      ? isExile
        ? 'PK 投票'
        : '警长 PK 投票'
      : isExile
        ? '放逐投票'
        : '警长投票';

  return (
    <section
      className="game-panel game-tone vote-card"
      aria-labelledby="vote-title"
    >
      <h2 id="vote-title">
        {title} · 已投 {vote.votedCount}/{vote.voterCount}
      </h2>
      {isExile && game.sheriffSeat !== null ? (
        <p>警长 {game.sheriffSeat} 号的票算 1.5 票。</p>
      ) : null}
      {!isExile && game.election && game.election.blastedSeats.length > 0 ? (
        <p>
          {formatSeats(game.election.blastedSeats)}在竞选中自爆，不能投警长票。
        </p>
      ) : null}
      {vote.canVote ? (
        <VoteForm
          key={`${vote.id}:${vote.ownTarget}`}
          label={isExile ? undefined : '选择你支持的警长'}
          candidates={vote.candidates}
          names={names}
          hasVoted={vote.hasVoted}
          ownTarget={vote.ownTarget}
          isBusy={isBusy}
          onSubmit={(targetSeat) =>
            void submit({ type: 'castBallot', voteId: vote.id, targetSeat })
          }
        />
      ) : (
        <p>你不能参加这次投票。</p>
      )}
      {message}
    </section>
  );
}

function ElectionCard({ game, onCommand }: PlayerGamePanelProps) {
  const { isBusy, message, submit } = useCommand(onCommand);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const { election } = game;
  if (!election) return null;

  return (
    <section
      className="game-panel game-tone vote-card"
      aria-labelledby="election-title"
    >
      {election.step === 'sign-up' ? (
        <>
          <h2 id="election-title">
            竞选警长 · 已选 {election.answeredCount}/{election.answerCount}
          </h2>
          {election.canSignUp ? (
            <>
              <p>
                {election.ownAnswer === null
                  ? '上警后要发言，而且第一轮不能投票。其他人暂时看不到你的选择。'
                  : `你选择了${election.ownAnswer ? '上警' : '不上警'}，上帝结束上警前可以更改。`}
              </p>
              <div className="night-form__actions">
                <button
                  className={
                    election.ownAnswer === true
                      ? 'primary-button'
                      : 'secondary-button'
                  }
                  type="button"
                  aria-pressed={election.ownAnswer === true}
                  disabled={isBusy}
                  onClick={() =>
                    void submit({ type: 'answerSignUp', isStanding: true })
                  }
                >
                  上警
                </button>
                <button
                  className={
                    election.ownAnswer === false
                      ? 'primary-button'
                      : 'secondary-button'
                  }
                  type="button"
                  aria-pressed={election.ownAnswer === false}
                  disabled={isBusy}
                  onClick={() =>
                    void submit({ type: 'answerSignUp', isStanding: false })
                  }
                >
                  不上警
                </button>
              </div>
            </>
          ) : (
            <p>你不能参加这次竞选。</p>
          )}
        </>
      ) : (
        <>
          <h2 id="election-title">
            {election.stage === 'pk' ? '警长 PK 台' : '竞选警长'}
          </h2>
          <p>
            {election.candidates.length > 0
              ? `${election.stage === 'pk' ? '台上的是' : '正在竞选的是'} ${formatSeats(election.candidates)}。`
              : '没有人竞选。'}
            {election.withdrawnSeats.length > 0
              ? `已退水：${formatSeats(election.withdrawnSeats)}。`
              : ''}
            {election.blastedSeats.length > 0
              ? `已自爆：${formatSeats(election.blastedSeats)}。`
              : ''}
            {election.step === 'speeches' && !election.canAnybodyVote
              ? `${election.blastedSeats.length === 0 ? '每个人都上过警，' : ''}没有人能投票。退水到只剩一人就自动当选，否则本局没有警长。`
              : ''}
          </p>
          {election.canWithdraw ? (
            <button
              className="secondary-button full-width"
              type="button"
              disabled={isBusy}
              onClick={() => setIsWithdrawing(true)}
            >
              退水
            </button>
          ) : null}
        </>
      )}
      {message}
      {isWithdrawing && election.canWithdraw ? (
        <ConfirmDialog
          title="退出警长竞选？"
          confirmLabel="确认退水"
          onCancel={() => setIsWithdrawing(false)}
          onConfirm={() => {
            setIsWithdrawing(false);
            void submit({ type: 'withdrawFromElection' });
          }}
        >
          退水后不能再参选，第一轮也不能投票。如果进入 PK，你可以投票。
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

/** Looks the same on every phone; only what is inside differs. */
function PrivateActions({ game, onCommand }: PlayerGamePanelProps) {
  const { isBusy, message, submit } = useCommand(onCommand);
  const names = new Map(
    game.seats.map(({ seatNumber, nickname }) => [seatNumber, nickname]),
  );

  return (
    <details className="game-panel game-tone private-actions">
      <summary>私密操作（只有你能看）</summary>
      {game.selfDestruct ? (
        <>
          <p>你现在生效的牌可以自爆。自爆后只死这一张牌，马上入夜。</p>
          <SelfDestructForm
            title="确认自爆？"
            seats={game.selfDestruct.seats}
            names={names}
            isBusy={isBusy}
            onSubmit={(pointedSeat) =>
              void submit({ type: 'selfDestruct', pointedSeat })
            }
          />
        </>
      ) : (
        <p>
          你现在生效的牌没有可以在发言时使用的技能。每个人的页面都有这一栏。
        </p>
      )}
      {message}
    </details>
  );
}

/** Where blowing up is possible, for whoever holds such a card. */
const SPEECH_STAGES: readonly PlayerGameView['stage'][] = [
  'speeches',
  'election-speeches',
];

function getStageText(game: PlayerGameView): { title: string; body: string } {
  switch (game.stage) {
    case 'night':
      return {
        title: `${game.step?.actorName ?? '夜晚'}行动中`,
        body: '请安静等待上帝念词。轮到你时，这里会出现行动入口。',
      };
    case 'settling':
      return { title: '正在结算', body: '请等待上帝公布结果。' };
    case 'dawn':
      return { title: '天亮了', body: '请听上帝主持。' };
    case 'speeches':
      return { title: '发言', body: '请按上帝的安排依次发言。' };
    case 'vote':
      return { title: '投票', body: '在下面投票，也可以弃票。' };
    case 'vote-result':
      return { title: '投票结果', body: '请等待上帝继续。' };
    case 'evening':
      return { title: '白天结束', body: '即将进入下一夜。' };
    case 'blast':
      return { title: '有人自爆', body: '马上入夜，请听上帝主持。' };
    case 'election-sign-up':
      return { title: '竞选警长', body: '死讯会在竞选结束后公布。' };
    case 'election-speeches':
      return {
        title: '竞选发言',
        body: '请按上帝的安排依次发言。死讯会在竞选结束后公布。',
      };
    case 'election-vote':
      return { title: '投票选警长', body: '有投票权的玩家请在下面投票。' };
    case 'election-vote-result':
      return { title: '警长竞选结果', body: '请等待上帝继续。' };
    case 'over':
      return {
        title: game.outcome ? OUTCOME_LABELS[game.outcome] : '游戏结束',
        body: '本局已经结束。',
      };
  }
}

export function PlayerGamePanel(props: PlayerGamePanelProps) {
  const { game } = props;
  const stage = getStageText(game);
  const isNight = game.stage === 'night' || game.stage === 'settling';

  return (
    <>
      <section className="game-stage" aria-live="polite">
        <p className="section-kicker">
          第 {game.round} {game.stage === 'over' ? '轮' : isNight ? '夜' : '天'}
          {game.step ? ` · 环节 ${game.step.number}/${game.step.total}` : ''}
        </p>
        <h2>{stage.title}</h2>
        <p>{stage.body}</p>
      </section>

      {game.turn !== 'none' ? (
        <TurnCard
          key={`${game.round}:${game.stage}:${game.step?.number}`}
          {...props}
        />
      ) : null}
      {game.vote ? <VoteCard {...props} /> : null}
      {game.election && !game.vote ? <ElectionCard {...props} /> : null}
      {SPEECH_STAGES.includes(game.stage) ? (
        <PrivateActions key={`${game.round}:${game.stage}`} {...props} />
      ) : null}

      {game.news.length > 0 ? (
        <section className="game-panel news-list" aria-labelledby="news-title">
          <h2 id="news-title">
            {isNight ? '昨天的公开信息' : '今天的公开信息'}
          </h2>
          <ol>
            {game.news.map((item, index) => (
              <li key={index}>{formatNews(item, game.round)}</li>
            ))}
          </ol>
        </section>
      ) : null}

      <section className="content-section" aria-labelledby="game-seats-title">
        <h2 id="game-seats-title">座位</h2>
        <ol className="game-seats">
          {game.seats.map((seat) => (
            <li
              key={seat.seatNumber}
              className={seat.isOut ? 'is-out' : undefined}
            >
              <strong>{seat.seatNumber}</strong>
              <span>
                {seat.seatNumber === HOST_SEAT ? '上帝' : seat.nickname}
              </span>
              {game.sheriffSeat === seat.seatNumber ? (
                <small>警长</small>
              ) : null}
              {seat.isOut ? <small>已出局</small> : null}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
