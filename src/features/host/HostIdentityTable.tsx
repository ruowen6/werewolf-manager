import { useCallback } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { RoleGlyph } from '../../components/ProductGlyph';
import { usePrivateReveal } from '../rooms/usePrivateReveal';

export const HOST_IDENTITIES_TIMEOUT_MS = 60_000;

export function HostIdentityTable() {
  const gateway = useRoomGateway();
  const load = useCallback(() => gateway.getAllIdentities(), [gateway]);
  const { content, isLoading, message, reveal, hide } = usePrivateReveal({
    load,
    timeoutMs: HOST_IDENTITIES_TIMEOUT_MS,
    initialMessage: '身份默认遮盖，请确认身边没有玩家。',
    revealedMessage: '全场身份正在显示，1 分钟后会自动隐藏。',
    timeoutMessage: '展示已超时，身份已自动隐藏。',
  });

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
          <ol className="host-identity-list">
            {content.map((entry) => (
              <li key={entry.playerId} data-group={entry.group}>
                <span className="seat-number">
                  <strong>{entry.seatNumber}</strong>
                  <small>号</small>
                </span>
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
