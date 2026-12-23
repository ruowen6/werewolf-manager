import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';

import { GUN_ROLES, type CardStatus } from '../../domain/dual/game';
import type { HostGameCard } from '../../domain/rooms/gateway';
import { formatCard, STATUS_LABELS } from './game-text';

interface CorrectCardDialogProps {
  card: HostGameCard;
  roleChoices: readonly { id: string; name: string }[];
  /** A lower card stays asleep while the upper one lives. */
  isUpperAlive: boolean;
  onCancel: () => void;
  onConfirm: (change: {
    roleId: string;
    status: CardStatus;
    allowsSkill: boolean;
  }) => void;
}

export function CorrectCardDialog({
  card,
  roleChoices,
  isUpperAlive,
  onCancel,
  onConfirm,
}: CorrectCardDialogProps) {
  const titleId = useId();
  const roleFieldId = useId();
  const [roleId, setRoleId] = useState(card.roleId);
  const [status, setStatus] = useState(card.status);
  const [allowsSkill, setAllowsSkill] = useState<boolean | null>(null);
  const aliveStatus: CardStatus =
    card.slot === 'lower' && isUpperAlive ? 'dormant' : 'active';
  const isUnchanged = roleId === card.roleId && status === card.status;
  // Asked every time; the reason for such a death is not known to the app.
  const asksForSkill =
    GUN_ROLES.includes(roleId) && card.status !== 'dead' && status === 'dead';

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onCancel();
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel]);

  return createPortal(
    <div className="role-dialog-backdrop" role="presentation">
      <section
        className="role-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="confirm-dialog__title">
          更正{formatCard(card)}
        </h2>
        <p className="confirm-dialog__body">
          更正会写入复盘。换成新角色后，药和子弹按新角色重新计算。
        </p>
        <div className="correct-card-fields">
          <label htmlFor={roleFieldId}>身份</label>
          <select
            id={roleFieldId}
            autoFocus
            value={roleId}
            onChange={(event) => setRoleId(event.target.value)}
          >
            {roleChoices.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </select>
          <fieldset>
            <legend>状态</legend>
            {([aliveStatus, 'dead'] as const).map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name={`${roleFieldId}-status`}
                  checked={status === option}
                  onChange={() => setStatus(option)}
                />
                {STATUS_LABELS[option]}
              </label>
            ))}
          </fieldset>
          {asksForSkill ? (
            <fieldset>
              <legend>死亡后可以开枪吗？</legend>
              {[true, false].map((option) => (
                <label key={String(option)}>
                  <input
                    type="radio"
                    name={`${roleFieldId}-skill`}
                    checked={allowsSkill === option}
                    onChange={() => setAllowsSkill(option)}
                  />
                  {option ? '可以' : '不可以'}
                </label>
              ))}
            </fieldset>
          ) : null}
        </div>
        <div className="confirm-dialog__actions">
          <button className="secondary-button" type="button" onClick={onCancel}>
            取消
          </button>
          <button
            className="primary-button"
            type="button"
            disabled={isUnchanged || (asksForSkill && allowsSkill === null)}
            onClick={() =>
              onConfirm({
                roleId,
                status,
                allowsSkill: asksForSkill && allowsSkill === true,
              })
            }
          >
            确认更正
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
