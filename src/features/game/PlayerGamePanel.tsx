import { useCallback, useEffect, useMemo, useState } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { ProductGlyph } from '../../components/ProductGlyph';
import { HOST_SEAT, type NightAction } from '../../domain/dual/game';
import type {
  PlayerCommand,
  PlayerGameView,
  PlayerTurn,
} from '../../domain/rooms/gateway';
import { getErrorMessage } from '../rooms/room-error-messages';
import { usePrivateReveal } from '../rooms/usePrivateReveal';
import {
  formatAction,
  formatAnnouncement,
  formatInspection,
  formatSeats,
  OUTCOME_LABELS,
} from './game-text';
import { NightActionForm } from './NightActionForm';

/** Long enough to discuss a target; it still covers a forgotten phone. */
export const TURN_TIMEOUT_MS = 180_000;

interface PlayerGamePanelProps {
  game: PlayerGameView;
  /** Changes whenever this player's own turn may look different. */
  revision: number;
  onCommand: (command: PlayerCommand) => Promise<void>;
}

function WolfTeam({ turn }: { turn: PlayerTurn }) {
  if (turn.stepId !== 'wolf-team') return null;
  if (turn.teammates.length === 0) {
    return <p className="night-form__info">今晚只有你一名狼人生效。</p>;
  }
  return (
    <div className="night-form__info">
      <p>
        你的狼队友：{formatSeats(turn.teammates.map((wolf) => wolf.seat))}
        。所有人选择相同时才会生效。
      </p>
      <ul>
        {turn.teammates.map((wolf) => (
          <li key={wolf.seat}>
            {wolf.seat} 号
            {wolf.hasChosen
              ? `选了${wolf.target === null ? '空刀' : ` ${wolf.target} 号`}`
              : '还没有选择'}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TurnContent({
  turn,
  names,
  isBusy,
  onSubmit,
}: {
  turn: PlayerTurn;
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

  const own = turn.ownChoice;
  return (
    <>
      <WolfTeam turn={turn} />
      {own?.hasChosen ? (
        <p className="night-form__info">
          你选了{own.target === null ? '空刀' : ` ${own.target} 号`}
          ，正在等待队友。意见不同时可以重新选择。
        </p>
      ) : null}
      <NightActionForm
        panel={turn.panel}
        names={names}
        initialAction={
          own?.hasChosen ? { kind: 'target', seat: own.target } : null
        }
        isBusy={isBusy}
        onSubmit={onSubmit}
      />
    </>
  );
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

  async function submit(action: NightAction) {
    if (!turn) return;
    setError('');
    setIsBusy(true);
    try {
      await onCommand({
        type: 'submitNightAction',
        stepId: turn.stepId,
        action,
      });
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
        onSubmit={(action) => void submit(action)}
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

function getStageText(game: PlayerGameView): { title: string; body: string } {
  if (game.stage === 'over') {
    return {
      title: game.outcome ? OUTCOME_LABELS[game.outcome] : '游戏结束',
      body: '本局已经结束。',
    };
  }
  if (game.stage === 'day') {
    return {
      title: '天亮了',
      body: '请听上帝主持。',
    };
  }
  if (game.stage === 'night' && game.step) {
    return {
      title: `${game.step.actorName}行动中`,
      body: '请安静等待上帝念词。轮到你时，这里会出现行动入口。',
    };
  }
  return { title: '正在结算', body: '请等待上帝公布结果。' };
}

export function PlayerGamePanel(props: PlayerGamePanelProps) {
  const { game } = props;
  const stage = getStageText(game);
  const { announcement } = game;
  // A night's result belongs to the day; an evening death is still news at night.
  const news =
    announcement &&
    (game.stage === 'day' ||
      (game.stage === 'night' &&
        announcement.phase === 'day' &&
        announcement.round === game.round - 1))
      ? formatAnnouncement(announcement)
      : null;

  return (
    <>
      <section className="game-stage" aria-live="polite">
        <p className="section-kicker">
          第 {game.round}{' '}
          {{ night: '夜', day: '天', settling: '轮', over: '轮' }[game.stage]}
          {game.step ? ` · 环节 ${game.step.number}/${game.step.total}` : ''}
        </p>
        <h2>{stage.title}</h2>
        <p>{stage.body}</p>
        {news ? <p className="game-stage__announcement">{news}</p> : null}
      </section>

      {game.turn !== 'none' ? (
        <TurnCard key={`${game.round}:${game.step?.number}`} {...props} />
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
