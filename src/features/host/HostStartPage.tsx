import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { PageCard } from '../../components/PageCard';
import { ZoneNavigation } from '../../components/ZoneNavigation';
import type {
  BoardConfiguration,
  GameMode,
  HostConfigurationSetup,
} from '../../domain/rooms/board';
import type { HostCommand, HostRoomView } from '../../domain/rooms/gateway';
import {
  getErrorCode,
  getErrorMessage,
  getMessageForCode,
} from '../rooms/room-error-messages';
import { HostGamePage } from '../game/HostGamePage';
import { DualConfigurationPage } from './DualConfigurationPage';
import { GameModeSelector } from './GameModeSelector';
import { HostConfigurationPage } from './HostConfigurationPage';
import { HostRoomPage } from './HostRoomPage';

const HOST_CONFIGURATION_ZONES = [
  { id: 'zone-player-count', label: '选择人数' },
  { id: 'zone-role-library', label: '角色库' },
  { id: 'zone-rules', label: '地方规则' },
] as const;

const DUAL_CONFIGURATION_ZONES = [
  { id: 'zone-dual-board', label: '固定板子' },
  { id: 'zone-dual-rules', label: '本局规则' },
] as const;

const HOST_ROOM_ZONES = [
  { id: 'zone-room-summary', label: '房间号' },
  { id: 'zone-room-players', label: '玩家与座位' },
  { id: 'zone-room-roles', label: '身份牌摘要' },
] as const;

const DEALT_ROOM_ZONES = [
  HOST_ROOM_ZONES[0],
  { id: 'zone-room-identities', label: '全场身份' },
  HOST_ROOM_ZONES[1],
  HOST_ROOM_ZONES[2],
] as const;

/** A slow poll may answer after a newer command; never step back to it. */
function keepNewest(
  current: HostRoomView | null,
  next: HostRoomView,
): HostRoomView | null {
  if (next.phase === 'closed') return null;
  const isStale = current?.code === next.code && next.version < current.version;
  return isStale ? current : next;
}

export function HostStartPage() {
  const gateway = useRoomGateway();
  const [setup, setSetup] = useState<HostConfigurationSetup | null>(null);
  const [mode, setMode] = useState<GameMode>('dual');
  const [room, setRoom] = useState<HostRoomView | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const roomCode = room?.code;

  useEffect(() => {
    let isCurrent = true;

    Promise.all([gateway.getHostConfiguration(), gateway.resumeHostRoom()])
      .then(([configuration, openRoom]) => {
        if (!isCurrent) return;
        setSetup(configuration);
        setRoom(openRoom);
        // Closing the room should lead back to the settings it came from.
        if (openRoom) setMode(openRoom.configuration.mode);
      })
      .catch((error: unknown) => {
        if (isCurrent) setErrorMessage(getErrorMessage(error));
      })
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });

    return () => {
      isCurrent = false;
    };
  }, [gateway]);

  useEffect(() => {
    if (!roomCode) return;

    return gateway.watchHostRoom((update) => {
      if (update.type === 'view') {
        setRoom((current) => keepNewest(current, update.view));
      } else if (update.type === 'connection') {
        setIsOnline(update.status === 'online');
      } else {
        setRoom(null);
        setIsOnline(true);
        setErrorMessage(getMessageForCode(update.reason));
      }
    });
  }, [gateway, roomCode]);

  async function createRoom(board: BoardConfiguration) {
    setIsBusy(true);
    setErrorMessage('');

    try {
      setRoom(await gateway.createRoom(board));
      window.scrollTo?.({ top: 0 });
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  const runCommand = useCallback(
    async (
      command: HostCommand,
      expectedVersion?: number,
    ): Promise<boolean> => {
      if (!room) return false;
      setIsBusy(true);
      setErrorMessage('');

      try {
        const next = await gateway.runHostCommand(command, {
          expectedVersion: expectedVersion ?? room.version,
        });
        setRoom((current) => keepNewest(current, next));
        return true;
      } catch (error) {
        setErrorMessage(getErrorMessage(error));
        if (getErrorCode(error) === 'VERSION_CONFLICT') {
          const latest = await gateway.resumeHostRoom().catch(() => null);
          if (latest) setRoom((current) => keepNewest(current, latest));
        }
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [gateway, room],
  );

  if (isLoading) {
    return (
      <PageCard
        tone="host"
        eyebrow="上帝端"
        title="正在准备配置"
        description="正在读取角色库和草稿规则。"
      >
        <div className="loading-panel" role="status" aria-live="polite">
          <span className="button-spinner" aria-hidden="true" />
          载入配置中…
        </div>
      </PageCard>
    );
  }

  if (!setup) {
    return (
      <PageCard
        tone="host"
        eyebrow="上帝端"
        title="配置暂时没有载入"
        description={errorMessage}
      >
        <Link className="primary-button button-link" to="/">
          返回首页
        </Link>
      </PageCard>
    );
  }

  return (
    <div className={`host-flow${room ? ' host-flow--room' : ''}`}>
      {room?.phase === 'playing' ? null : (
        <ZoneNavigation
          roomCode={room?.code}
          zones={
            !room
              ? mode === 'dual'
                ? DUAL_CONFIGURATION_ZONES
                : HOST_CONFIGURATION_ZONES
              : room.phase === 'dealt' || room.phase === 'arranged'
                ? DEALT_ROOM_ZONES
                : HOST_ROOM_ZONES
          }
        />
      )}
      <div className="configuration-mount" hidden={Boolean(room)}>
        {/* Both stay mounted so that switching keeps the choices. */}
        <div hidden={mode !== 'dual'}>
          <DualConfigurationPage
            setup={setup}
            isCreating={isBusy}
            modeSelector={<GameModeSelector mode={mode} onChange={setMode} />}
            onCreateRoom={(board) => void createRoom(board)}
          />
        </div>
        <div hidden={mode !== 'single'}>
          <HostConfigurationPage
            setup={setup}
            isCreating={isBusy}
            modeSelector={<GameModeSelector mode={mode} onChange={setMode} />}
            onCreateRoom={(board) => void createRoom(board)}
          />
        </div>
      </div>
      {room?.phase === 'playing' ? (
        <HostGamePage
          key={`${room.code}-game`}
          room={room}
          isBusy={isBusy}
          isOnline={isOnline}
          onCommand={runCommand}
        />
      ) : null}
      {room && room.phase !== 'playing' ? (
        <HostRoomPage
          key={room.code}
          room={room}
          isBusy={isBusy}
          isOnline={isOnline}
          onCommand={runCommand}
        />
      ) : null}
      {errorMessage ? (
        <p className="floating-form-error" role="alert">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
