import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { PageCard } from '../../components/PageCard';
import { ZoneNavigation } from '../../components/ZoneNavigation';
import type { PlayerCommand, PlayerRoomView } from '../../domain/rooms/gateway';
import { PlayerGamePanel } from '../game/PlayerGamePanel';
import { ConfirmDialog } from '../rooms/ConfirmDialog';
import { getErrorMessage } from '../rooms/room-error-messages';
import { DualHandCard } from './DualHandCard';
import { IdentityRevealCard } from './IdentityRevealCard';

const LOBBY_ZONES = [
  { id: 'zone-player-overview', label: '房间概况' },
  { id: 'zone-player-seat', label: '选择座位' },
] as const;

const LOCKED_ZONES = [LOBBY_ZONES[0]] as const;

const DEALT_ZONES = [
  LOBBY_ZONES[0],
  { id: 'zone-player-identity', label: '我的身份' },
] as const;

interface PlayerRoomPageProps {
  room: PlayerRoomView;
  isOnline: boolean;
  /** Rejects with a RoomError when the command was refused. */
  onCommand: (command: PlayerCommand) => Promise<void>;
  onLeave: () => Promise<void>;
}

function getPhaseCopy(room: PlayerRoomView) {
  const seat = room.player.seatNumber;
  if (room.phase === 'playing') {
    if (room.game?.stage === 'over') {
      return {
        title: `${seat} 号 · 游戏结束`,
        description: '本局已经结束，等待上帝开始新的房间。',
        status: '游戏结束',
      };
    }
    return {
      title: `${seat} 号 · 游戏进行中`,
      description: '听上帝念词，轮到你时在这里行动。',
      status: '游戏进行中',
    };
  }
  if (room.phase === 'arranged') {
    return {
      title: `${seat} 号，准备好了`,
      description: '所有玩家都已确认上下牌，等待上帝开始第一夜。',
      status: '上下牌已确认',
    };
  }
  if (room.phase === 'dealt' && room.mode === 'dual') {
    return {
      title: room.hasConfirmedHand
        ? `${seat} 号，等待其他玩家`
        : `${seat} 号，请排上下牌`,
      description: room.hasConfirmedHand
        ? '你已经确认。所有人确认之前，还可以重新调整。'
        : '你有两张牌。避开旁观视线，看牌后决定哪张在上。',
      status: `已确认 ${room.confirmedCount}/${room.playerCount}`,
    };
  }
  if (room.phase === 'dealt') {
    return {
      title: `${seat} 号，准备看牌`,
      description: '身份已经发放。先避开旁观视线，再主动打开身份卡。',
      status: '身份已经发放',
    };
  }
  if (room.phase === 'locked') {
    return {
      title: `${seat} 号，马上发牌`,
      description: '上帝已锁定名单，座位暂时不能更换。发牌后这里会自动更新。',
      status: '名单已锁定',
    };
  }
  return {
    title: `${seat} 号，等待发牌`,
    description: '请核对座位号。上帝锁定名单之前，可以换到其他空座位。',
    status: `已到 ${room.joinedCount}/${room.playerCount} 人`,
  };
}

function SeatForm({
  room,
  onCommand,
}: Pick<PlayerRoomPageProps, 'room' | 'onCommand'>) {
  const currentSeat = room.player.seatNumber;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);
  const firstSeat = room.playerSeats[0] ?? 1;
  const lastSeat = room.playerSeats.at(-1) ?? firstSeat;
  const freeSeats = room.playerSeats.filter(
    (seatNumber) => !room.occupiedSeats.includes(seatNumber),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = draft ?? String(currentSeat);
    const nextSeat = Number(value);
    setMessage('');

    if (
      !/^\d+$/.test(value) ||
      !Number.isInteger(nextSeat) ||
      !room.playerSeats.includes(nextSeat)
    ) {
      setError(`请输入 ${firstSeat} 到 ${lastSeat} 之间的整数。`);
      return;
    }

    setError('');
    setIsUpdating(true);
    try {
      await onCommand({ type: 'takeSeat', seatNumber: nextSeat });
      setDraft(null);
      setMessage(`座位号已调整为 ${nextSeat} 号。`);
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setIsUpdating(false);
    }
  }

  return (
    <section
      id="zone-player-seat"
      className="player-seat-section"
      aria-labelledby="player-seat-heading"
    >
      <div>
        <h2 id="player-seat-heading">调整我的座位号</h2>
        <p>
          {freeSeats.length > 0
            ? `空座位：${freeSeats.join('、')}`
            : '现在没有空座位，需要换座请告诉上帝。'}
        </p>
      </div>
      <form className="player-seat-form" onSubmit={submit} noValidate>
        <label htmlFor="player-seat-number">新的座位号</label>
        <input
          id="player-seat-number"
          type="number"
          inputMode="numeric"
          min={firstSeat}
          max={lastSeat}
          step={1}
          value={draft ?? String(currentSeat)}
          aria-invalid={Boolean(error)}
          aria-describedby={
            error
              ? 'player-seat-error'
              : message
                ? 'player-seat-message'
                : undefined
          }
          onChange={(event) => {
            setDraft(event.target.value);
            setError('');
            setMessage('');
          }}
        />
        <button
          className="secondary-button"
          type="submit"
          disabled={isUpdating}
          aria-busy={isUpdating}
        >
          {isUpdating ? '正在调整…' : '保存座位号'}
        </button>
      </form>
      {error ? (
        <p id="player-seat-error" className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      <p
        id="player-seat-message"
        className="inline-feedback seat-feedback"
        aria-live="polite"
      >
        {message}
      </p>
    </section>
  );
}

export function PlayerRoomPage({
  room,
  isOnline,
  onCommand,
  onLeave,
}: PlayerRoomPageProps) {
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const copy = getPhaseCopy(room);
  const isDealt =
    room.phase === 'dealt' ||
    room.phase === 'arranged' ||
    room.phase === 'playing';
  const zones = isDealt
    ? DEALT_ZONES
    : room.phase === 'locked'
      ? LOCKED_ZONES
      : LOBBY_ZONES;

  async function confirmLeave() {
    setIsLeaving(false);
    setLeaveError('');
    try {
      await onLeave();
    } catch (reason) {
      setLeaveError(getErrorMessage(reason));
    }
  }

  return (
    <div className="player-room-shell">
      <ZoneNavigation roomCode={room.code} zones={zones} />
      <PageCard
        tone="player"
        eyebrow="玩家端"
        title={copy.title}
        description={copy.description}
      >
        {isOnline ? null : (
          <p className="connection-banner" role="status">
            连接中断，正在重试。
          </p>
        )}
        {room.game ? (
          <PlayerGamePanel
            game={room.game}
            revision={room.revision}
            onCommand={onCommand}
          />
        ) : null}

        <dl id="zone-player-overview" className="player-room-facts">
          <div>
            <dt>玩家</dt>
            <dd>{room.player.nickname}</dd>
          </div>
          <div>
            <dt>座位</dt>
            <dd>{room.player.seatNumber} 号</dd>
          </div>
          <div>
            <dt>房间号</dt>
            <dd>{room.code}</dd>
          </div>
          <div>
            <dt>房间状态</dt>
            <dd>{copy.status}</dd>
          </div>
        </dl>

        {room.phase === 'lobby' ? (
          <SeatForm room={room} onCommand={onCommand} />
        ) : null}

        {isDealt ? (
          <div id="zone-player-identity">
            {room.mode === 'dual' ? (
              <DualHandCard
                canChange={room.phase === 'dealt'}
                revision={room.revision}
                onCommand={onCommand}
              />
            ) : (
              <IdentityRevealCard />
            )}
          </div>
        ) : null}

        {leaveError ? (
          <p className="form-error" role="alert">
            {leaveError}
          </p>
        ) : null}
        <div className="footer-actions">
          {room.phase === 'lobby' ? (
            <button
              className="secondary-button full-width"
              type="button"
              onClick={() => setIsLeaving(true)}
            >
              离开房间
            </button>
          ) : (
            <p className="boundary-note">
              刷新或返回首页都不会丢失座位，重新进入“我是玩家”即可回来。
            </p>
          )}
          <Link className="text-link" to="/">
            返回首页
          </Link>
        </div>
      </PageCard>

      {isLeaving ? (
        <ConfirmDialog
          title="离开这个房间？"
          confirmLabel="离开"
          onCancel={() => setIsLeaving(false)}
          onConfirm={() => void confirmLeave()}
        >
          你的座位会空出来。想回来需要重新输入房间号。
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
