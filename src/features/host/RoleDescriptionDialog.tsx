import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import { RoleGlyph } from '../../components/ProductGlyph';
import type { ConfigurationRoleSummary } from '../../domain/rooms/gateway';

export function RoleDescriptionDialog({
  role,
  onClose,
}: {
  role: ConfigurationRoleSummary;
  onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);

  return createPortal(
    <div
      className="role-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        id="role-description-dialog"
        className="role-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <header className="role-dialog__header">
          <span className="role-dialog__visual" aria-hidden="true">
            <RoleGlyph roleName={role.name} />
          </span>
          <div>
            <p className="section-kicker">身份牌 · 说明</p>
            <h2 id={titleId} aria-label={`${role.name} · 说明`}>
              {role.name}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            className="role-dialog__close"
            type="button"
            aria-label="关闭身份牌说明"
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>

        <div className="role-dialog__summary">
          <span>{role.summary}</span>
          <strong>{role.count} 张</strong>
        </div>
        <div id={descriptionId} className="role-dialog__body">
          <h3>主持提示</h3>
          <p>{role.description}</p>
        </div>
        <button
          className="primary-button full-width"
          type="button"
          onClick={onClose}
        >
          我知道了
        </button>
      </section>
    </div>,
    document.body,
  );
}
