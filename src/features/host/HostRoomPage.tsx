import { useState } from 'react';
import { Link } from 'react-router-dom';

import { PageCard } from '../../components/PageCard';
import type { RoleLibraryGroup } from '../../domain/rooms/board';
import type {
  HostCommand,
  HostRoomPlayer,
  HostRoomView,
} from '../../domain/rooms/gateway';
import { ConfirmDialog } from '../rooms/ConfirmDialog';
import { HostIdentityTable } from './HostIdentityTable';
import { RoleCardButton } from './RoleCardButton';
import { RoleDescriptionDialog } from './RoleDescriptionDialog';
import { RosterEditor } from './RosterEditor';

const ROLE_GROUP_LABELS: readonly { id: RoleLibraryGroup; label: string }[] = [
  { id: 'villager', label: '村民阵营' },
  { id: 'god', label: '神职阵营' },
  { id: 'werewolf', label: '狼人阵营' },
];

const DUAL_GROUP_LABELS: Record<RoleLibraryGroup, string> = {
  villager: '平民牌',
  god: '神职牌',
  werewolf: '狼人牌',
};

type PendingConfirmation =
  | { type: 'deal' }
  | { type: 'close' }
  | { type: 'remove'; player: HostRoomPlayer };

interface HostRoomPageProps {
  room: HostRoomView;
  isBusy: boolean;
  isOnline: boolean;
  /** Resolves to true when the command was applied. */
  onCommand: (command: HostCommand) => Promise<boolean>;
}

function getHeading(room: HostRoomView) {
  if (room.phase === 'arranged') {
    return {
      status: '上下牌已确认',
      title: '全员准备好了',
      description: '每位玩家都已经确认上下牌。准备好后开始第一夜。',
    };
  }
  if (room.phase === 'dealt' && room.configuration.mode === 'dual') {
    return {
      status: '正在排上下牌',
      title: '等待玩家排牌',
      description: '每位玩家看牌后决定哪张在上、哪张在下。全员确认后自动锁定。',
    };
  }
  if (room.phase === 'dealt') {
    return {
      status: '身份已发放',
      title: '身份已经发放',
      description: '请大家各自看牌。需要核对时，可以在下方查看全场身份。',
    };
  }
  if (room.phase === 'locked') {
    return {
      status: '名单已锁定',
      title: '名单已锁定',
      description: '现在不能加入或换座。确认无误后发牌，需要改动可以解除锁定。',
    };
  }
  return {
    status: '等待玩家加入',
    title: '房间已创建',
    description: '把六位房间号告诉现场玩家，人齐后核对座位并锁定名单。',
  };
}

export function HostRoomPage({
  room,
  isBusy,
  isOnline,
  onCommand,
}: HostRoomPageProps) {
  const [copyMessage, setCopyMessage] = useState('');
  const [rosterMessage, setRosterMessage] = useState('');
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<PendingConfirmation | null>(
    null,
  );
  const { mode, roles, playerCount, playerSeats } = room.configuration;
  const isDual = mode === 'dual';
  const isDealt = room.phase === 'dealt' || room.phase === 'arranged';
  const selectedRole = roles.find((role) => role.roleId === selectedRoleId);
  const heading = getHeading(room);
  const missingCount = playerCount - room.players.length;
  const realPlayers = room.players.filter((player) => !player.isDemo);
  const viewedCount = realPlayers.filter(
    (player) => player.hasViewedIdentity,
  ).length;
  const confirmedCount = room.players.filter(
    (player) => player.hasConfirmedHand,
  ).length;

  function getPlayerState(player: HostRoomPlayer): string {
    if (!isDealt) return '已加入';
    if (player.hasConfirmedHand) return '已确认';
    return player.hasViewedIdentity ? '已看牌' : '未看牌';
  }

  async function copyRoomCode() {
    if (!navigator.clipboard?.writeText) {
      setCopyMessage('当前浏览器不支持自动复制，请长按房间号手动复制。');
      return;
    }

    try {
      await navigator.clipboard.writeText(room.code);
      setCopyMessage('房间号已复制。');
    } catch {
      setCopyMessage('复制失败，请长按房间号手动复制。');
    }
  }

  async function movePlayer(player: HostRoomPlayer, seatNumber: number) {
    const isMoved = await onCommand({
      type: 'relocatePlayer',
      playerId: player.id,
      seatNumber,
    });
    setRosterMessage(
      isMoved ? `${player.nickname}已移至 ${seatNumber} 号。` : '',
    );
  }

  async function confirmPending() {
    if (!confirmation) return;
    setConfirmation(null);

    if (confirmation.type === 'deal') {
      await onCommand({ type: 'dealRoles' });
    } else if (confirmation.type === 'close') {
      await onCommand({ type: 'closeRoom' });
    } else {
      const { player } = confirmation;
      const isRemoved = await onCommand({
        type: 'removePlayer',
        playerId: player.id,
      });
      setRosterMessage(isRemoved ? `${player.nickname}已移出房间。` : '');
    }
  }

  return (
    <PageCard
      tone="host"
      eyebrow="上帝端 · 房间"
      title={heading.title}
      description={heading.description}
    >
      <div className="status-heading">
        <span className="demo-badge">{heading.status}</span>
        <span className="status-copy">
          {room.players.length} / {playerCount} 人
        </span>
      </div>
      {isOnline ? null : (
        <p className="connection-banner" role="status">
          连接中断，正在重试。名单可能不是最新的。
        </p>
      )}

      <section
        id="zone-room-summary"
        className="room-summary"
        aria-labelledby="room-code-title"
      >
        <p id="room-code-title" className="section-kicker">
          六位房间号
        </p>
        <p className="room-code" aria-label={`房间号 ${room.code}`}>
          {room.code}
        </p>
        <button
          className="secondary-button"
          type="button"
          onClick={copyRoomCode}
        >
          复制房间号
        </button>
        <p className="inline-feedback" aria-live="polite">
          {copyMessage}
        </p>
      </section>

      {isDealt ? <HostIdentityTable version={room.version} /> : null}

      <section
        id="zone-room-players"
        className="content-section"
        aria-labelledby="player-list-title"
      >
        <div className="section-heading-row">
          <h2 id="player-list-title">玩家与座位</h2>
          <span>
            {room.players.length} / {playerCount} 人
          </span>
        </div>

        {isDual ? (
          <p className="host-seat-note">
            <span className="seat-number">
              <strong>1</strong>
              <small>号</small>
            </span>
            <span className="room-player-name">
              <strong>上帝（你）</strong>
              <small>固定座位，参与游戏并持一张牌</small>
            </span>
          </p>
        ) : null}

        {room.phase === 'lobby' ? (
          <>
            <p id="player-drag-help" className="section-description">
              可以拖动、点上下箭头或直接输入座位号。移到有人的座位时，中间的玩家会依次顺延。
            </p>
            <p className="reorder-feedback" role="status" aria-live="polite">
              {rosterMessage ||
                (missingCount > 0
                  ? `还差 ${missingCount} 位玩家。`
                  : '人已到齐，请核对座位。')}
            </p>
            <RosterEditor
              players={room.players}
              seats={playerSeats}
              isBusy={isBusy}
              onMove={(player, seatNumber) =>
                void movePlayer(player, seatNumber)
              }
              onRemove={(player) => setConfirmation({ type: 'remove', player })}
            />
            {room.demoPlayersEnabled && missingCount > 0 ? (
              <button
                className="secondary-button full-width fill-demo-button"
                type="button"
                disabled={isBusy}
                onClick={() => void onCommand({ type: 'fillDemoPlayers' })}
              >
                用演示玩家补满 {missingCount} 个空位
              </button>
            ) : null}
          </>
        ) : (
          <ol className="player-list">
            {room.players.map((player) => (
              <li key={player.id}>
                <span className="seat-number">
                  <strong>{player.seatNumber}</strong>
                  <small>号</small>
                </span>
                <span className="room-player-name">
                  <strong>{player.nickname}</strong>
                  <small>{player.isDemo ? '演示玩家' : '座位已锁定'}</small>
                </span>
                {player.isDemo ? null : (
                  <span className="joined-state">
                    <svg viewBox="0 0 20 20" aria-hidden="true">
                      <path d="m4 10 4 4 8-8" />
                    </svg>
                    {getPlayerState(player)}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section
        id="zone-room-roles"
        className="content-section room-role-summary"
        aria-labelledby="room-role-summary"
      >
        <h2 id="room-role-summary">身份牌摘要</h2>
        <p className="section-description">
          {isDual
            ? '第一套固定板，共 13 张牌。点击角色卡查看说明。'
            : '本局使用的板子，点击角色卡查看说明。'}
        </p>
        {ROLE_GROUP_LABELS.map((group) => {
          const groupRoles = roles.filter((role) => role.group === group.id);
          if (groupRoles.length === 0) return null;

          return (
            <section className="room-role-group" key={group.id}>
              <h3>{isDual ? DUAL_GROUP_LABELS[group.id] : group.label}</h3>
              <ul className="role-card-grid role-summary-card-grid">
                {groupRoles.map((role) => (
                  <li
                    className={
                      selectedRoleId === role.roleId ? 'is-selected' : ''
                    }
                    key={role.roleId}
                  >
                    <RoleCardButton
                      role={role}
                      count={role.count}
                      ariaLabel={`查看${role.name}角色说明`}
                      isExpanded={selectedRoleId === role.roleId}
                      controls="role-description-dialog"
                      onClick={() => setSelectedRoleId(role.roleId)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </section>

      <div className="configuration-footer">
        {room.phase === 'lobby' ? (
          <>
            <div>
              <strong>
                {missingCount > 0
                  ? `还差 ${missingCount} 人`
                  : '人已到齐，可以锁定'}
              </strong>
              <span>锁定后玩家不能加入或换座，发牌前可以解除。</span>
            </div>
            <button
              className="primary-button"
              type="button"
              disabled={isBusy || missingCount > 0}
              aria-busy={isBusy}
              onClick={() => void onCommand({ type: 'lockRoster' })}
            >
              锁定名单
            </button>
          </>
        ) : null}
        {room.phase === 'locked' ? (
          <>
            <div>
              <strong>名单和座位确认无误？</strong>
              <span>发牌后不能再解除锁定，也不能重新发牌。</span>
            </div>
            <button
              className="primary-button"
              type="button"
              disabled={isBusy}
              aria-busy={isBusy}
              onClick={() => setConfirmation({ type: 'deal' })}
            >
              发牌
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={isBusy}
              onClick={() => void onCommand({ type: 'unlockRoster' })}
            >
              解除锁定
            </button>
          </>
        ) : null}
        {isDealt ? (
          <div>
            <strong>
              {isDual
                ? `已确认上下牌 ${confirmedCount} / ${playerCount} 人`
                : realPlayers.length > 0
                  ? `已看牌 ${viewedCount} / ${realPlayers.length} 人`
                  : '身份已经发放'}
            </strong>
            <span>
              {!isDual
                ? '单身份的正式夜间流程还没有开发，目前到发牌为止。'
                : room.phase === 'arranged'
                  ? '开始后，你念词并推进环节，玩家在自己的手机上行动。'
                  : '所有人确认后就可以开始第一夜。'}
            </span>
          </div>
        ) : null}
        {room.phase === 'arranged' ? (
          <button
            className="primary-button"
            type="button"
            disabled={isBusy}
            aria-busy={isBusy}
            onClick={() => void onCommand({ type: 'startGame' })}
          >
            开始第一夜
          </button>
        ) : null}
      </div>

      <div className="footer-actions">
        {isDual ? null : (
          <Link className="night-demo-entry" to="/host/night-demo">
            <span className="night-demo-entry__icon" aria-hidden="true">
              <svg viewBox="0 0 48 48">
                <path d="M31 9a17 17 0 1 0 8 30A19 19 0 0 1 31 9Z" />
                <path d="m14 10 1.5 3.5L19 15l-3.5 1.5L14 20l-1.5-3.5L9 15l3.5-1.5L14 10Z" />
              </svg>
            </span>
            <span>
              <strong>开始夜间演示</strong>
              <small>固定 12 人的界面演示，与本局身份无关</small>
            </span>
            <svg
              className="night-demo-entry__arrow"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="m9 6 6 6-6 6" />
            </svg>
          </Link>
        )}
        <button
          className="secondary-button full-width"
          type="button"
          disabled={isBusy}
          onClick={() => setConfirmation({ type: 'close' })}
        >
          解散房间并返回配置
        </button>
        <Link className="text-link" to="/">
          返回首页
        </Link>
      </div>

      {selectedRole ? (
        <RoleDescriptionDialog
          role={selectedRole}
          onClose={() => setSelectedRoleId(null)}
        />
      ) : null}
      {confirmation ? (
        <ConfirmDialog
          title={
            confirmation.type === 'deal'
              ? '确认发牌？'
              : confirmation.type === 'close'
                ? '解散这个房间？'
                : `移出${confirmation.player.nickname}？`
          }
          confirmLabel={
            confirmation.type === 'deal'
              ? '确认发牌'
              : confirmation.type === 'close'
                ? '解散房间'
                : '移出'
          }
          onCancel={() => setConfirmation(null)}
          onConfirm={() => void confirmPending()}
        >
          {confirmation.type === 'deal'
            ? isDual
              ? '你会得到一张牌，其他玩家各得两张。发牌后不能解除锁定，也不能重新发牌。'
              : '身份会随机发给每位玩家。发牌后不能解除锁定，也不能重新发牌。'
            : confirmation.type === 'close'
              ? '所有玩家都会离开，名单和身份会立即删除。板子配置会保留在这个页面。'
              : '座位会空出来。对方需要重新输入房间号才能加入。'}
        </ConfirmDialog>
      ) : null}
    </PageCard>
  );
}
