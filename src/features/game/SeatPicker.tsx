import type { SeatOption } from '../../domain/dual/game';

const BLOCKED_LABELS = {
  out: { status: '已出局', reason: '已经出局，不能选择' },
  'last-night': { status: '禁选', reason: '昨夜刚选过，不能连续选择' },
} as const;

interface SeatPickerProps {
  label: string;
  options: readonly SeatOption[];
  names: ReadonlyMap<number, string>;
  selectedSeat: number | null;
  onSelect: (seat: number) => void;
}

export function SeatPicker({
  label,
  options,
  names,
  selectedSeat,
  onSelect,
}: SeatPickerProps) {
  return (
    <fieldset className="seat-picker">
      <legend>{label}</legend>
      <div className="seat-grid">
        {options.map(({ seat, blockedBy }) => {
          const isSelected = seat === selectedSeat;
          const blocked = blockedBy ? BLOCKED_LABELS[blockedBy] : null;
          return (
            <button
              key={seat}
              className={`seat-target${isSelected ? ' is-selected' : ''}${blocked ? ' is-disabled' : ''}${blockedBy === 'out' ? ' is-dead' : ''}`}
              type="button"
              aria-pressed={isSelected}
              aria-label={`${seat} 号 ${names.get(seat) ?? ''}${blocked ? `，${blocked.reason}` : ''}`}
              disabled={blocked !== null}
              onClick={() => onSelect(seat)}
            >
              <span className="seat-target__number">{seat}</span>
              <span className="seat-target__meta">
                <strong>{names.get(seat)}</strong>
                <small>
                  {blocked ? blocked.status : isSelected ? '已选' : '可选'}
                </small>
              </span>
              {blocked ? (
                <span className="seat-target__reason">{blocked.reason}</span>
              ) : null}
              {isSelected ? (
                <svg
                  className="seat-target__check"
                  viewBox="0 0 20 20"
                  aria-hidden="true"
                >
                  <path d="m4 10 4 4 8-9" />
                </svg>
              ) : null}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
