import { useCallback, useEffect } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { RoleGlyph } from '../../components/ProductGlyph';
import type { HostCardEntry, HostIdentities } from '../../domain/rooms/gateway';
import { usePrivateReveal } from '../rooms/usePrivateReveal';

export const HOST_IDENTITIES_TIMEOUT_MS = 60_000;

function SeatNumber({ seatNumber }: { seatNumber: number }) {
  return (
    <span className="seat-number">
      <strong>{seatNumber}</strong>
      <small>号</small>
    </span>
  );
}

function HostCard({ label, card }: { label: string; card: HostCardEntry }) {
  return (
    <span className="host-hand-card" data-group={card.group}>
      <small>{label}</small>
      <span className="host-identity-role">
        <RoleGlyph roleName={card.name} />
        {card.name}
      </span>
    </span>
  );
}

function IdentityList({ identities }: { identities: HostIdentities }) {
  if (identities.mode === 'single') {
    return (
      <ol className="host-identity-list">
        {identities.entries.map((entry) => (
          <li key={entry.playerId} data-group={entry.group}>
            <SeatNumber seatNumber={entry.seatNumber} />
            <span className="room-player-name">
              <strong>{entry.nickname}</strong>
              <small>{entry.factionLabel}</small>
            </span>
            <span className="host-identity-role">
              <RoleGlyph roleName={entry.roleName} />
              {entry.roleName}
            </span>
          </li>
        ))}
      </ol>
    );
  }

  return (
    <ol className="host-identity-list host-identity-list--dual">
      <li>
        <SeatNumber seatNumber={identities.hostSeat} />
        <span className="room-player-name">
          <strong>上帝（你）</strong>
          <small>只有一张牌</small>
        </span>
        <span className="host-hand">
          <HostCard label="你的牌" card={identities.hostCard} />
        </span>
      </li>
      {identities.entries.map((entry) => (
        <li key={entry.playerId}>
          <SeatNumber seatNumber={entry.seatNumber} />
          <span className="room-player-name">
            <strong>{entry.nickname}</strong>
            <small>{entry.isConfirmed ? '已确认上下牌' : '还没有确认'}</small>
          </span>
          {entry.isGoldBaby ? (
            <span className="gold-baby-badge">金宝宝</span>
          ) : null}
          <span className="host-hand">
            <HostCard label="上牌" card={entry.upper} />
            <HostCard label="下牌" card={entry.lower} />
          </span>
        </li>
      ))}
    </ol>
  );
}

/** `version` is the room's; the table reloads when it changes on screen. */
export function HostIdentityTable({ version }: { version: number }) {
  const gateway = useRoomGateway();
  const load = useCallback(() => gateway.getAllIdentities(), [gateway]);
  const { content, isLoading, message, reveal, refresh, hide } =
    usePrivateReveal({
      load,
      timeoutMs: HOST_IDENTITIES_TIMEOUT_MS,
      initialMessage: '身份默认遮盖，请确认身边没有玩家。',
      revealedMessage: '全场身份正在显示，1 分钟后会自动隐藏。',
      timeoutMessage: '展示已超时，身份已自动隐藏。',
    });

  useEffect(() => {
    void refresh();
  }, [refresh, version]);

  return (
    <section
      id="zone-room-identities"
      className="content-section host-identities"
      aria-labelledby="host-identities-title"
    >
      <div className="section-heading-row">
        <h2 id="host-identities-title">全场身份</h2>
        <span className="demo-badge">仅上帝可见</span>
      </div>
      <p className="section-description" role="status" aria-live="polite">
        {message}
      </p>

      {content ? (
        <>
          <IdentityList identities={content} />
          <button
            className="secondary-button full-width"
            type="button"
            onClick={() => hide('你已主动隐藏全场身份。')}
          >
            隐藏全场身份
          </button>
        </>
      ) : (
        <button
          className="primary-button full-width"
          type="button"
          disabled={isLoading}
          aria-busy={isLoading}
          onClick={() => void reveal()}
        >
          {isLoading ? '正在读取…' : '查看全场身份'}
        </button>
      )}
    </section>
  );
}
