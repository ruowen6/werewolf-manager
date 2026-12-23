import { useState } from 'react';

import type { NightAction, StepPanel } from '../../domain/dual/game';
import { formatPanel, getTargetVerbs } from './game-text';
import { SeatPicker } from './SeatPicker';

interface NightActionFormProps {
  panel: StepPanel;
  names: ReadonlyMap<number, string>;
  /** What is chosen so far, when the host corrects or a wolf reconsiders. */
  initialAction?: NightAction | null;
  isBusy: boolean;
  onSubmit: (action: NightAction) => void;
}

const SAVE_BLOCKED_LABELS = {
  'no-antidote': '解药已经用完',
  'no-attack': '今晚没有人被刀',
  'self-save': '这一夜不能救自己',
} as const;

/** The same form for the player whose turn it is and for the host. */
export function NightActionForm({
  panel,
  names,
  initialAction = null,
  isBusy,
  onSubmit,
}: NightActionFormProps) {
  const [seat, setSeat] = useState<number | null>(
    initialAction?.kind === 'target' ? initialAction.seat : null,
  );
  const [save, setSave] = useState(
    initialAction?.kind === 'witch' && initialAction.save,
  );
  const [isPoisoning, setIsPoisoning] = useState(
    initialAction?.kind === 'witch' && initialAction.poisonSeat !== null,
  );
  const [poisonSeat, setPoisonSeat] = useState<number | null>(
    initialAction?.kind === 'witch' ? initialAction.poisonSeat : null,
  );

  if (panel.kind === 'target') {
    const verbs = getTargetVerbs(panel.purpose);
    return (
      <div className="night-form">
        <SeatPicker
          label={`选择要${verbs.act}的玩家`}
          options={panel.seats}
          names={names}
          selectedSeat={seat}
          onSelect={setSeat}
        />
        <div className="night-form__actions">
          <button
            className="primary-button"
            type="button"
            disabled={isBusy || seat === null}
            onClick={() => onSubmit({ kind: 'target', seat })}
          >
            {seat === null ? '请先选择一名玩家' : `确认${verbs.act} ${seat} 号`}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={isBusy}
            onClick={() => onSubmit({ kind: 'target', seat: null })}
          >
            {verbs.pass}
          </button>
        </div>
      </div>
    );
  }

  if (panel.kind === 'witch') {
    const isPoisonIncomplete = isPoisoning && poisonSeat === null;
    const toggleSave = () => {
      setSave(!save);
      if (!save && !panel.canUseBoth) {
        setIsPoisoning(false);
        setPoisonSeat(null);
      }
    };
    const togglePoison = () => {
      setIsPoisoning(!isPoisoning);
      setPoisonSeat(null);
      if (!isPoisoning && !panel.canUseBoth) setSave(false);
    };

    return (
      <div className="night-form">
        <p className="night-form__info">{formatPanel(panel)}</p>
        <div className="potion-choices potion-choices--two">
          <label
            className={`${save ? 'is-selected' : ''}${panel.saveBlockedBy ? ' is-disabled' : ''}`}
          >
            <input
              type="checkbox"
              checked={save}
              disabled={panel.saveBlockedBy !== null}
              onChange={toggleSave}
            />
            <span>
              <strong>使用解药</strong>
              <small>
                {panel.saveBlockedBy
                  ? SAVE_BLOCKED_LABELS[panel.saveBlockedBy]
                  : `救 ${panel.attackedSeat} 号`}
              </small>
            </span>
          </label>
          <label
            className={`${isPoisoning ? 'is-selected' : ''}${panel.hasPoison ? '' : ' is-disabled'}`}
          >
            <input
              type="checkbox"
              checked={isPoisoning}
              disabled={!panel.hasPoison}
              onChange={togglePoison}
            />
            <span>
              <strong>使用毒药</strong>
              <small>{panel.hasPoison ? '接着选择目标' : '毒药已经用完'}</small>
            </span>
          </label>
        </div>
        {isPoisoning ? (
          <SeatPicker
            label="选择要毒的玩家"
            options={panel.seats}
            names={names}
            selectedSeat={poisonSeat}
            onSelect={setPoisonSeat}
          />
        ) : null}
        <div className="night-form__actions">
          <button
            className="primary-button"
            type="button"
            disabled={isBusy || isPoisonIncomplete}
            onClick={() => onSubmit({ kind: 'witch', save, poisonSeat })}
          >
            {isPoisonIncomplete
              ? '请选择毒药目标'
              : save || isPoisoning
                ? '确认用药'
                : '今晚不用药'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="night-form">
      <p className="night-form__info">{formatPanel(panel)}</p>
      <div className="night-form__actions">
        <button
          className="primary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onSubmit({ kind: 'seen' })}
        >
          我看到了
        </button>
      </div>
    </div>
  );
}
