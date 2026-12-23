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
  IDIOT_TEXT,
  PRINCE_TEXT,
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

function VoteCard({ game, onCommand }: PlayerGamePanelProps) {
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const { vote } = game;
  if (!vote) return null;
  const names = new Map(
    game.seats.map(({ seatNumber, nickname }) => [seatNumber, nickname]),
  );

  async function submit(targetSeat: number | null) {
    setError('');
    setIsBusy(true);
    try {
      await onCommand({ type: 'castBallot', targetSeat });
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section
      className="game-panel game-tone vote-card"
      aria-labelledby="vote-title"
    >
      <h2 id="vote-title">
        {vote.stage === 'pk' ? 'PK 投票' : '放逐投票'} · 已投 {vote.votedCount}/
        {vote.voterCount}
      </h2>
      {vote.canVote ? (
        <VoteForm
          key={`${vote.stage}:${vote.ownTarget}`}
          candidates={vote.candidates}
          names={names}
          hasVoted={vote.hasVoted}
          ownTarget={vote.ownTarget}
          isBusy={isBusy}
          onSubmit={(targetSeat) => void submit(targetSeat)}
        />
      ) : (
        <p>你不能参加这次投票。</p>
      )}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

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

      {game.news.length > 0 ? (
        <section className="game-panel news-list" aria-labelledby="news-title">
          <h2 id="news-title">
            {isNight ? '昨天的公开信息' : '今天的公开信息'}
          </h2>
          <ol>
            {game.news.map((item, index) => (
              <li key={index}>{formatNews(item)}</li>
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
              {seat.isOut ? <small>已出局</small> : null}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
