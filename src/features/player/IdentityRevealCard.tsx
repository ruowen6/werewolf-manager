import { useCallback } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { ProductGlyph, RoleGlyph } from '../../components/ProductGlyph';
import { usePrivateReveal } from '../rooms/usePrivateReveal';

export const IDENTITY_REVEAL_TIMEOUT_MS = 10_000;

export function IdentityRevealCard() {
  const gateway = useRoomGateway();
  const load = useCallback(() => gateway.getMyIdentity(), [gateway]);
  const {
    content: identity,
    isLoading,
    message,
    reveal,
    hide,
  } = usePrivateReveal({
    load,
    timeoutMs: IDENTITY_REVEAL_TIMEOUT_MS,
    initialMessage: '身份默认遮盖，请确认身边没有其他玩家。',
    revealedMessage: '身份正在显示，10 秒后会自动隐藏。',
    timeoutMessage: '展示已超时，身份已自动隐藏。',
  });

  if (identity?.mode !== 'single') {
    return (
      <section
        className="identity-card identity-card--covered"
        aria-label="已遮盖的身份卡"
      >
        <div className="privacy-shield" aria-hidden="true">
          <ProductGlyph name="privacy" />
        </div>
        <p className="section-kicker">身份保护中</p>
        <h2>你的身份已遮盖</h2>
        <p>角色名称、阵营和技能不会留在当前页面内容中。</p>
        <button
          className="primary-button full-width"
          type="button"
          disabled={isLoading}
          aria-busy={isLoading}
          onClick={() => void reveal()}
        >
          {isLoading ? '正在读取…' : '查看我的身份'}
        </button>
        <p className="privacy-feedback" aria-live="polite">
          {message}
        </p>
      </section>
    );
  }

  return (
    <section
      className="identity-card identity-card--revealed"
      aria-label="我的身份"
    >
      <div className="identity-heading">
        <span className="demo-badge">仅自己可见</span>
        <span className="reveal-timer">10 秒后自动隐藏</span>
      </div>
      <span className="identity-role-glyph" aria-hidden="true">
        <RoleGlyph roleName={identity.name} />
      </span>
      <p className="section-kicker">你的身份是</p>
      <h2 className="role-name">{identity.name}</h2>
      <p className="faction-label">{identity.factionLabel}</p>

      <section className="identity-detail" aria-labelledby="skill-title">
        <h3 id="skill-title">技能说明</h3>
        <p>{identity.skillSummary}</p>
      </section>

      <section className="identity-detail" aria-labelledby="rule-note-title">
        <h3 id="rule-note-title">规则说明</h3>
        <ul>
          {identity.publicNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </section>

      <button
        className="secondary-button full-width"
        type="button"
        onClick={() => hide('你已主动隐藏身份。')}
      >
        隐藏身份
      </button>
    </section>
  );
}
