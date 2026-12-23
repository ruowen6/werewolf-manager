import { useCallback, useEffect, useState } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { ProductGlyph, RoleGlyph } from '../../components/ProductGlyph';
import type { CardStatus } from '../../domain/dual/game';
import type { HandIndex } from '../../domain/dual/hands';
import type {
  PlayerCommand,
  PrivateCard,
  PrivateHand,
} from '../../domain/rooms/gateway';
import { STATUS_LABELS } from '../game/game-text';
import { getErrorMessage } from '../rooms/room-error-messages';
import { usePrivateReveal } from '../rooms/usePrivateReveal';

/** Longer than a single card: two have to be read, compared and ordered. */
export const DUAL_HAND_TIMEOUT_MS = 60_000;

interface DualHandCardProps {
  /** False once every player has confirmed. */
  canChange: boolean;
  /** Changes when the cards may have, for example when one dies. */
  revision: number;
  onCommand: (command: PlayerCommand) => Promise<void>;
}

function HandCard({
  position,
  hint,
  card,
  status,
}: {
  position: string;
  hint: string;
  card: PrivateCard;
  status: CardStatus | null;
}) {
  return (
    <li className="dual-hand-card" data-status={status ?? undefined}>
      <p className="dual-hand-card__position">
        <strong>{position}</strong>
        <small>{status ? STATUS_LABELS[status] : hint}</small>
      </p>
      <div className="dual-hand-card__role">
        <span className="identity-role-glyph" aria-hidden="true">
          <RoleGlyph roleName={card.name} />
        </span>
        <span>
          <strong className="role-name">{card.name}</strong>
          <small>{card.factionLabel}</small>
        </span>
      </div>
      <p>{card.summary}</p>
      <p className="dual-hand-card__details">{card.description}</p>
    </li>
  );
}

export function DualHandCard({
  canChange,
  revision,
  onCommand,
}: DualHandCardProps) {
  const gateway = useRoomGateway();
  const [draftUpper, setDraftUpper] = useState<HandIndex | null>(null);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const load = useCallback(async (): Promise<PrivateHand> => {
    const identity = await gateway.getMyIdentity();
    if (identity.mode !== 'dual') throw new Error('Expected two cards');
    return identity;
  }, [gateway]);
  const {
    content: hand,
    isLoading,
    message,
    reveal,
    refresh,
    hide,
  } = usePrivateReveal({
    load,
    timeoutMs: DUAL_HAND_TIMEOUT_MS,
    initialMessage: '你的牌默认遮盖，请确认身边没有其他玩家。',
    revealedMessage: '你的牌正在显示，1 分钟后会自动隐藏。',
    timeoutMessage: '展示已超时，你的牌已自动隐藏。',
  });

  useEffect(() => {
    void refresh();
  }, [refresh, revision]);

  async function run(command: PlayerCommand) {
    setError('');
    setIsBusy(true);
    try {
      await onCommand(command);
      setDraftUpper(null);
      await refresh();
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setIsBusy(false);
    }
  }

  if (!hand) {
    return (
      <section
        className="identity-card identity-card--covered"
        aria-label="已遮盖的两张牌"
      >
        <div className="privacy-shield" aria-hidden="true">
          <ProductGlyph name="privacy" />
        </div>
        <p className="section-kicker">身份保护中</p>
        <h2>你的两张牌已遮盖</h2>
        <p>角色名称、阵营和技能不会留在当前页面内容中。</p>
        <button
          className="primary-button full-width"
          type="button"
          disabled={isLoading}
          aria-busy={isLoading}
          onClick={() => void reveal()}
        >
          {isLoading ? '正在读取…' : '查看我的牌'}
        </button>
        <p className="privacy-feedback" aria-live="polite">
          {message}
        </p>
      </section>
    );
  }

  const upperIndex = hand.isConfirmed
    ? hand.upperIndex
    : (draftUpper ?? hand.upperIndex);
  const lowerIndex: HandIndex = upperIndex === 0 ? 1 : 0;

  return (
    <section
      className="identity-card identity-card--revealed"
      aria-label="我的两张牌"
    >
      <div className="identity-heading">
        <span className="demo-badge">仅自己可见</span>
        <span className="reveal-timer">1 分钟后自动隐藏</span>
      </div>

      {hand.goldBabyNotice === 'pending' ? (
        <div
          className="gold-baby-notice"
          role="alertdialog"
          aria-labelledby="gold-baby-title"
          aria-describedby="gold-baby-body"
        >
          <h2 id="gold-baby-title">你知道你是金宝宝吗？</h2>
          <p id="gold-baby-body">
            你的两张牌都是平民牌，所以你是金宝宝。狼人要让所有金宝宝的两张牌都死亡才能获胜，请保护好自己。
          </p>
          <button
            className="primary-button full-width"
            type="button"
            disabled={isBusy}
            onClick={() => void run({ type: 'acknowledgeGoldBaby' })}
          >
            我知道了
          </button>
        </div>
      ) : null}

      <p className="dual-hand-camp">
        {hand.belongsToWerewolves
          ? '你属于狼人阵营。只要有一张狼人牌，整局都不会改变。'
          : hand.goldBabyNotice === 'none'
            ? '你属于好人阵营。'
            : '你属于好人阵营，并且是金宝宝。'}
      </p>

      <ol className="dual-hand">
        <HandCard
          position="上牌"
          hint="先生效"
          card={hand.cards[upperIndex]}
          status={hand.statuses?.[upperIndex] ?? null}
        />
        <HandCard
          position="下牌"
          hint="上牌死亡后才生效"
          card={hand.cards[lowerIndex]}
          status={hand.statuses?.[lowerIndex] ?? null}
        />
      </ol>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="dual-hand-actions">
        {canChange && !hand.isConfirmed ? (
          <>
            <button
              className="secondary-button"
              type="button"
              disabled={isBusy}
              onClick={() => setDraftUpper(lowerIndex)}
            >
              交换上下牌
            </button>
            <button
              className="primary-button"
              type="button"
              disabled={isBusy}
              aria-busy={isBusy}
              onClick={() => void run({ type: 'confirmHand', upperIndex })}
            >
              确认这个顺序
            </button>
          </>
        ) : null}
        {canChange && hand.isConfirmed ? (
          <button
            className="secondary-button"
            type="button"
            disabled={isBusy}
            onClick={() => void run({ type: 'reopenHand' })}
          >
            重新调整
          </button>
        ) : null}
        <button
          className="secondary-button"
          type="button"
          onClick={() => hide('你已主动隐藏自己的牌。')}
        >
          隐藏我的牌
        </button>
      </div>
    </section>
  );
}
