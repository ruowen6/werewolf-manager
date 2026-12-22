import type { RuleChoiceField } from '../../domain/rooms/board';

export function RuleChoice({
  field,
  selectedValue,
  onChange,
}: {
  field: RuleChoiceField;
  selectedValue: string;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="rule-choice">
      <legend>{field.label}</legend>
      <p>{field.description}</p>
      <span className="rule-source">来源：{field.sourceRuleId}</span>
      <div className="rule-option-grid">
        {field.options.map((option) => (
          <label
            className={selectedValue === option.value ? 'is-selected' : ''}
            key={option.value}
          >
            <input
              type="radio"
              name={field.id}
              value={option.value}
              checked={selectedValue === option.value}
              onChange={() => onChange(option.value)}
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
