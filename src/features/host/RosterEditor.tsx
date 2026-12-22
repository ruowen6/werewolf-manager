import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import type { HostRoomPlayer } from '../../domain/rooms/gateway';

interface RosterEditorProps {
  players: readonly HostRoomPlayer[];
  playerCount: number;
  isBusy: boolean;
  onMove: (player: HostRoomPlayer, seatNumber: number) => void;
  onRemove: (player: HostRoomPlayer) => void;
}

export function RosterEditor({
  players,
  playerCount,
  isBusy,
  onMove,
  onRemove,
}: RosterEditorProps) {
  const [seatDraft, setSeatDraft] = useState<{
    playerId: string;
    value: string;
  } | null>(null);
  const [seatError, setSeatError] = useState<{
    playerId: string;
    message: string;
  } | null>(null);
  const [draggedPlayerId, setDraggedPlayerId] = useState<string | null>(null);
  const [dropSeat, setDropSeat] = useState<number | null>(null);
  const dragRef = useRef<{ player: HostRoomPlayer; seat: number } | null>(null);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const previousPositions = useRef<Map<string, number> | null>(null);

  useLayoutEffect(() => {
    const positions = previousPositions.current;
    previousPositions.current = null;
    if (!positions) return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    itemRefs.current.forEach((element, playerId) => {
      const previousTop = positions.get(playerId);
      if (previousTop === undefined || typeof element.animate !== 'function') {
        return;
      }

      const deltaY = previousTop - element.getBoundingClientRect().top;
      if (Math.abs(deltaY) < 1) return;

      element.animate(
        [
          { transform: `translateY(${deltaY}px)`, boxShadow: '0 0 0 #0000' },
          {
            transform: 'translateY(0)',
            boxShadow: '0 0.65rem 1.4rem rgb(0 0 0 / 24%)',
          },
        ],
        { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
      );
    });
  }, [players]);

  function move(player: HostRoomPlayer, seatNumber: number) {
    if (isBusy || seatNumber === player.seatNumber) return;
    previousPositions.current = new Map(
      [...itemRefs.current].map(([playerId, element]) => [
        playerId,
        element.getBoundingClientRect().top,
      ]),
    );
    onMove(player, seatNumber);
  }

  function commitSeat(player: HostRoomPlayer) {
    if (seatDraft?.playerId !== player.id) return;
    const { value } = seatDraft;
    const seatNumber = Number(value);
    setSeatDraft(null);

    if (
      !/^\d+$/.test(value) ||
      !Number.isInteger(seatNumber) ||
      seatNumber < 1 ||
      seatNumber > playerCount
    ) {
      setSeatError({
        playerId: player.id,
        message: `请输入 1 到 ${playerCount} 之间的整数。`,
      });
      return;
    }
    setSeatError(null);
    move(player, seatNumber);
  }

  function startDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    player: HostRoomPlayer,
  ) {
    dragRef.current = { player, seat: player.seatNumber };
    setDraggedPlayerId(player.id);
    setDropSeat(player.seatNumber);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updateDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!dragRef.current) return;
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-seat-number]');
    const seat = Number(target?.dataset.seatNumber);
    if (!seat) return;

    dragRef.current.seat = seat;
    setDropSeat(seat);
  }

  function endDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    shouldMove: boolean,
  ) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraggedPlayerId(null);
    setDropSeat(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag && shouldMove) move(drag.player, drag.seat);
  }

  const seats = Array.from({ length: playerCount }, (_, index) => index + 1);

  return (
    <ol
      className="sortable-player-list"
      aria-labelledby="player-list-title"
      aria-describedby="player-drag-help"
    >
      {seats.map((seatNumber) => {
        const player = players.find(
          (candidate) => candidate.seatNumber === seatNumber,
        );
        const isDropTarget =
          dropSeat === seatNumber && player?.id !== draggedPlayerId;

        if (!player) {
          return (
            <li
              key={`seat-${seatNumber}`}
              data-seat-number={seatNumber}
              className={`is-empty-seat${isDropTarget ? ' is-drop-target' : ''}`}
            >
              <span className="empty-seat-number">{seatNumber}</span>
              <span className="ordered-player-name">
                <strong>空座位</strong>
                <small>等待玩家加入</small>
              </span>
            </li>
          );
        }

        const error =
          seatError?.playerId === player.id ? seatError.message : null;

        return (
          <li
            key={player.id}
            ref={(element) => {
              if (element) itemRefs.current.set(player.id, element);
              else itemRefs.current.delete(player.id);
            }}
            data-seat-number={seatNumber}
            className={
              draggedPlayerId === player.id
                ? 'is-dragging'
                : isDropTarget
                  ? 'is-drop-target'
                  : ''
            }
          >
            <span className="player-order-field">
              <label className="visually-hidden" htmlFor={`seat-${player.id}`}>
                {player.nickname}的座位号
              </label>
              <input
                id={`seat-${player.id}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={playerCount}
                step={1}
                value={
                  seatDraft?.playerId === player.id
                    ? seatDraft.value
                    : String(seatNumber)
                }
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `seat-error-${player.id}` : undefined}
                onChange={(event) =>
                  setSeatDraft({
                    playerId: player.id,
                    value: event.target.value,
                  })
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
                onBlur={() => commitSeat(player)}
              />
            </span>
            <span className="ordered-player-name">
              <strong>{player.nickname}</strong>
              <small>
                {seatNumber} 号 · {player.isDemo ? '演示玩家' : '已加入'}
              </small>
            </span>
            <button
              className="drag-handle"
              type="button"
              aria-label={`拖动${player.nickname}调整顺序`}
              onPointerDown={(event) => startDrag(event, player)}
              onPointerMove={updateDrag}
              onPointerUp={(event) => endDrag(event, true)}
              onPointerCancel={(event) => endDrag(event, false)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="8" cy="7" r="1" />
                <circle cx="16" cy="7" r="1" />
                <circle cx="8" cy="12" r="1" />
                <circle cx="16" cy="12" r="1" />
                <circle cx="8" cy="17" r="1" />
                <circle cx="16" cy="17" r="1" />
              </svg>
            </button>
            <span className="keyboard-reorder-controls">
              <button
                className="remove-player-button"
                type="button"
                aria-label={`移出${player.nickname}`}
                disabled={isBusy}
                onClick={() => onRemove(player)}
              >
                移出
              </button>
              <button
                type="button"
                aria-label={`上移${player.nickname}`}
                disabled={isBusy || seatNumber === 1}
                onClick={() => move(player, seatNumber - 1)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m7 14 5-5 5 5" />
                </svg>
              </button>
              <button
                type="button"
                aria-label={`下移${player.nickname}`}
                disabled={isBusy || seatNumber === playerCount}
                onClick={() => move(player, seatNumber + 1)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m7 10 5 5 5-5" />
                </svg>
              </button>
            </span>
            {error ? (
              <span
                id={`seat-error-${player.id}`}
                className="player-seat-error"
              >
                {error}
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
