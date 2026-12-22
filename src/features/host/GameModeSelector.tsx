import { useId } from 'react';

import type { GameMode } from '../../domain/rooms/board';

const MODES: readonly { id: GameMode; label: string; description: string }[] = [
  {
    id: 'dual',
    label: '双身份',
    description: '每人两张牌，上牌先生效。上帝也参与，固定 7 人。',
  },
  {
    id: 'single',
    label: '单身份',
    description: '每人一张牌，7 到 13 人，自由配置板子。',
  },
];

export function GameModeSelector({
  mode,
  onChange,
}: {
  mode: GameMode;
  onChange: (mode: GameMode) => void;
}) {
  // Both configuration pages render one, and radio names must not clash.
  const name = useId();

  return (
    <fieldset className="rule-choice game-mode-selector">
      <legend>玩法</legend>
      <div className="rule-option-grid">
        {MODES.map((option) => (
          <label
            className={mode === option.id ? 'is-selected' : ''}
            key={option.id}
          >
            <input
              type="radio"
              name={name}
              value={option.id}
              checked={mode === option.id}
              onChange={() => onChange(option.id)}
            />
            <span>
              <strong>{option.label}</strong>
              <small>{option.description}</small>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
