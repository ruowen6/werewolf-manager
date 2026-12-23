import { useState } from 'react';

import type { SeatOption } from '../../domain/dual/game';
import { ConfirmDialog } from '../rooms/ConfirmDialog';
import { SeatPicker } from './SeatPicker';

interface FormProps {
  names: ReadonlyMap<number, string>;
  isBusy: boolean;
}

export function ShotForm({
  seats,
  names,
  isBusy,
  onSubmit,
}: FormProps & {
  seats: readonly SeatOption[];
  onSubmit: (targetSeat: number | null) => void;
}) {
  const [seat, setSeat] = useState<number | null>(null);

  return (
    <div className="night-form">
      <SeatPicker
        label="选择开枪的目标"
        options={seats}
        names={names}
        selectedSeat={seat}
        onSelect={setSeat}
      />
      <div className="night-form__actions">
        <button
          className="primary-button"
          type="button"
          disabled={isBusy || seat === null}
          onClick={() => onSubmit(seat)}
        >
          {seat === null ? '请先选择一名玩家' : `向 ${seat} 号开枪`}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onSubmit(null)}
        >
          不开枪
        </button>
      </div>
    </div>
  );
}

export function BadgeForm({
  seats,
  names,
  isBusy,
  onSubmit,
}: FormProps & {
  seats: readonly SeatOption[];
  onSubmit: (targetSeat: number | null) => void;
}) {
  const [seat, setSeat] = useState<number | null>(null);

  return (
    <div className="night-form">
      <SeatPicker
        label="选择接收警徽的玩家"
        options={seats}
        names={names}
        selectedSeat={seat}
        onSelect={setSeat}
      />
      <div className="night-form__actions">
        <button
          className="primary-button"
          type="button"
          disabled={isBusy || seat === null}
          onClick={() => onSubmit(seat)}
        >
          {seat === null ? '请先选择一名玩家' : `把警徽交给 ${seat} 号`}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onSubmit(null)}
        >
          撕毁警徽
        </button>
      </div>
    </div>
  );
}

export function VoteForm({
  candidates,
  names,
  hasVoted,
  ownTarget,
  label = '选择要放逐的玩家',
  isBusy,
  onSubmit,
}: FormProps & {
  label?: string;
  candidates: readonly number[];
  hasVoted: boolean;
  ownTarget: number | null;
  onSubmit: (targetSeat: number | null) => void;
}) {
  const [seat, setSeat] = useState<number | null>(ownTarget);

  return (
    <div className="night-form">
      {hasVoted ? (
        <p className="night-form__result">
          {ownTarget === null ? '你已弃票。' : `你投了 ${ownTarget} 号。`}
          计票前可以更改。
        </p>
      ) : null}
      <SeatPicker
        label={label}
        options={candidates.map((candidate) => ({
          seat: candidate,
          blockedBy: null,
        }))}
        names={names}
        selectedSeat={seat}
        onSelect={setSeat}
      />
      <div className="night-form__actions">
        <button
          className="primary-button"
          type="button"
          disabled={isBusy || seat === null}
          onClick={() => onSubmit(seat)}
        >
          {seat === null ? '请先选择一名玩家' : `投给 ${seat} 号`}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onSubmit(null)}
        >
          弃票
        </button>
      </div>
    </div>
  );
}

/**
 * Pointing at somebody takes the place of last words. It is chosen before the
 * blast, so nobody can tell from a pause that something was still being chosen.
 */
export function SelfDestructForm({
  title,
  seats,
  names,
  isBusy,
  onSubmit,
}: FormProps & {
  title: string;
  seats: readonly SeatOption[];
  onSubmit: (pointedSeat: number | null) => void;
}) {
  const [seat, setSeat] = useState<number | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);

  return (
    <div className="night-form">
      <SeatPicker
        label="指刀（可以不选，再点一次取消）"
        options={seats}
        names={names}
        selectedSeat={seat}
        onSelect={(next) => setSeat(next === seat ? null : next)}
      />
      <p>
        指刀代替遗言。今晚只有选刀的狼和上帝看得到，只是提示，刀谁仍由狼队决定。
      </p>
      <button
        className="secondary-button full-width"
        type="button"
        disabled={isBusy}
        onClick={() => setIsConfirming(true)}
      >
        {seat === null ? '自爆，不指刀' : `自爆，指刀 ${seat} 号`}
      </button>
      {isConfirming ? (
        <ConfirmDialog
          title={title}
          confirmLabel="确认自爆"
          onCancel={() => setIsConfirming(false)}
          onConfirm={() => {
            setIsConfirming(false);
            onSubmit(seat);
          }}
        >
          所有人都会看到是谁自爆。当前这张牌立刻死亡，马上入夜。
          {seat === null ? '你没有指刀。' : `指刀 ${seat} 号不会公开。`}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** A skill that is either used now or not. */
export function SkillChoice({
  description,
  useLabel,
  passLabel,
  isBusy,
  onChoose,
}: {
  description: string;
  useLabel: string;
  passLabel: string;
  isBusy: boolean;
  onChoose: (isUsed: boolean) => void;
}) {
  return (
    <div className="night-form">
      <p className="night-form__info">{description}</p>
      <div className="night-form__actions">
        <button
          className="primary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onChoose(true)}
        >
          {useLabel}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onChoose(false)}
        >
          {passLabel}
        </button>
      </div>
    </div>
  );
}

export const PRINCE_TEXT = {
  description:
    '发动后翻牌，这次投票作废，定序王子额外发言一次，然后重新投票。每局只能用一次。',
  useLabel: '发动，重新投票',
  passLabel: '不发动',
};

export const IDIOT_TEXT = {
  description:
    '翻牌后免疫这次放逐，仍然可以发言，但以后不能投票。不翻牌则正常死亡。',
  useLabel: '翻牌，免疫放逐',
  passLabel: '不翻牌',
};
