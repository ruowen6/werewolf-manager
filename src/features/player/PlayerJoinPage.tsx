import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { PageCard } from '../../components/PageCard';
import type { PlayerRoomView } from '../../domain/rooms/gateway';
import { MAX_NICKNAME_LENGTH } from '../../domain/rooms/room';
import {
  getErrorMessage,
  getMessageForCode,
} from '../rooms/room-error-messages';
import { PlayerRoomPage } from './PlayerRoomPage';

interface FormErrors {
  roomCode?: string;
  nickname?: string;
}

function validateJoinForm(roomCode: string, nickname: string): FormErrors {
  const errors: FormErrors = {};

  if (!/^\d{6}$/.test(roomCode)) {
    errors.roomCode = '请输入完整的 6 位数字房间号。';
  }

  const normalizedNickname = nickname.trim();
  if (!normalizedNickname) {
    errors.nickname = '请输入你的昵称。';
  } else if (normalizedNickname.length > MAX_NICKNAME_LENGTH) {
    errors.nickname = '昵称不能超过 12 个字符。';
  }

  return errors;
}

function keepNewest(
  current: PlayerRoomView | null,
  next: PlayerRoomView,
): PlayerRoomView {
  const isStale =
    current?.player.id === next.player.id && next.version < current.version;
  return isStale ? current : next;
}

export function PlayerJoinPage() {
  const gateway = useRoomGateway();
  const [roomCode, setRoomCode] = useState('');
  const [nickname, setNickname] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [isResuming, setIsResuming] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [room, setRoom] = useState<PlayerRoomView | null>(null);
  const playerId = room?.player.id;

  useEffect(() => {
    let isCurrent = true;

    gateway
      .resumePlayerRoom()
      .then((openRoom) => {
        if (isCurrent) setRoom(openRoom);
      })
      .catch((error: unknown) => {
        if (isCurrent) setSubmitError(getErrorMessage(error));
      })
      .finally(() => {
        if (isCurrent) setIsResuming(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [gateway]);

  useEffect(() => {
    if (!playerId) return;

    return gateway.watchPlayerRoom((update) => {
      if (update.type === 'view') {
        setRoom((current) => keepNewest(current, update.view));
      } else if (update.type === 'connection') {
        setIsOnline(update.status === 'online');
      } else {
        setRoom(null);
        setIsOnline(true);
        setSubmitError(getMessageForCode(update.reason));
      }
    });
  }, [gateway, playerId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateJoinForm(roomCode, nickname);
    setErrors(nextErrors);
    setSubmitError('');

    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsJoining(true);
    try {
      setRoom(await gateway.joinRoom({ roomCode, nickname: nickname.trim() }));
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    } finally {
      setIsJoining(false);
    }
  }

  async function takeSeat(seatNumber: number) {
    const next = await gateway.runPlayerCommand({
      type: 'takeSeat',
      seatNumber,
    });
    if (next) setRoom((current) => keepNewest(current, next));
  }

  async function leaveRoom() {
    await gateway.runPlayerCommand({ type: 'leaveRoom' });
    setRoom(null);
  }

  if (isResuming) {
    return (
      <PageCard tone="player" eyebrow="玩家端" title="正在进入">
        <div className="loading-panel" role="status" aria-live="polite">
          <span className="button-spinner" aria-hidden="true" />
          正在查找你的座位…
        </div>
      </PageCard>
    );
  }

  if (room) {
    return (
      <PlayerRoomPage
        room={room}
        isOnline={isOnline}
        onTakeSeat={takeSeat}
        onLeave={leaveRoom}
      />
    );
  }

  return (
    <PageCard
      tone="player"
      eyebrow="玩家端"
      title="加入房间"
      description="向上帝要六位房间号，再填写大家认得出的昵称。"
    >
      <form className="join-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label htmlFor="room-code">六位房间号</label>
          <input
            id="room-code"
            name="roomCode"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="例如 728314"
            value={roomCode}
            onChange={(event) => {
              setRoomCode(event.target.value.replace(/\D/g, ''));
              if (errors.roomCode) {
                setErrors((current) => ({ ...current, roomCode: undefined }));
              }
            }}
            aria-invalid={Boolean(errors.roomCode)}
            aria-describedby={errors.roomCode ? 'room-code-error' : undefined}
          />
          {errors.roomCode ? (
            <p id="room-code-error" className="field-error">
              {errors.roomCode}
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="nickname">昵称</label>
          <input
            id="nickname"
            name="nickname"
            type="text"
            autoComplete="nickname"
            maxLength={MAX_NICKNAME_LENGTH}
            placeholder="大家怎么称呼你"
            value={nickname}
            onChange={(event) => {
              setNickname(event.target.value);
              if (errors.nickname) {
                setErrors((current) => ({ ...current, nickname: undefined }));
              }
            }}
            aria-invalid={Boolean(errors.nickname)}
            aria-describedby={errors.nickname ? 'nickname-error' : undefined}
          />
          {errors.nickname ? (
            <p id="nickname-error" className="field-error">
              {errors.nickname}
            </p>
          ) : null}
        </div>

        {submitError ? (
          <p className="form-error" role="alert">
            {submitError}
          </p>
        ) : null}

        <button
          className="primary-button full-width"
          type="submit"
          disabled={isJoining}
          aria-busy={isJoining}
        >
          {isJoining ? (
            <>
              <span className="button-spinner" aria-hidden="true" />
              正在加入房间…
            </>
          ) : (
            '加入房间'
          )}
        </button>
      </form>

      <p className="boundary-note">
        这台设备会保存一份临时凭证，刷新后能回到原座位。房间最多保留 24 小时。
      </p>
      <Link className="text-link" to="/">
        返回首页
      </Link>
    </PageCard>
  );
}
