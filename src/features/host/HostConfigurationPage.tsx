import { useMemo, useState } from 'react';

import { PageCard } from '../../components/PageCard';
import { RoleGlyph } from '../../components/ProductGlyph';
import {
  countRoles,
  findBoardProblem,
  MAX_PLAYER_COUNT,
  MIN_PLAYER_COUNT,
  type BoardConfiguration,
  type HostConfigurationSetup,
  type RoleCatalogEntry,
  type RoleLibraryGroup,
  type RuleChoiceField,
} from '../../domain/rooms/board';
import { RoleCardButton } from './RoleCardButton';

interface HostConfigurationPageProps {
  setup: HostConfigurationSetup;
  isCreating: boolean;
  onCreateRoom: (board: BoardConfiguration) => void;
}

const PLAYER_COUNTS = [7, 8, 9, 10, 11, 12, 13] as const;

const ROLE_GROUPS: readonly {
  id: RoleLibraryGroup;
  title: string;
  description: string;
}[] = [
  { id: 'villager', title: '村民阵营', description: '普通民牌' },
  { id: 'god', title: '神职阵营', description: '拥有特殊能力的好人牌' },
  { id: 'werewolf', title: '狼人阵营', description: '普通狼与特殊狼牌' },
];

function getDefaultRoleCounts(
  roles: readonly RoleCatalogEntry[],
): Record<string, number> {
  return roles.reduce<Record<string, number>>((counts, role) => {
    counts[role.id] = role.defaultCount;
    return counts;
  }, {});
}

function getDefaultRuleSelections(
  fields: readonly RuleChoiceField[],
): Record<string, string> {
  return fields.reduce<Record<string, string>>((selections, field) => {
    selections[field.id] = field.defaultValue;
    return selections;
  }, {});
}

function RuleChoice({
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

function RuleCluster({
  clusterId,
  title,
  description,
  visualName,
  fields,
  isOpen,
  selections,
  onToggle,
  onChange,
}: {
  clusterId: string;
  title: string;
  description: string;
  visualName: string;
  fields: readonly RuleChoiceField[];
  isOpen: boolean;
  selections: Readonly<Record<string, string>>;
  onToggle: () => void;
  onChange: (fieldId: string, value: string) => void;
}) {
  const contentId = `rule-cluster-${clusterId}`;

  return (
    <section className="rule-cluster">
      <h3 className="collapsible-heading rule-cluster-heading">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={contentId}
          onClick={onToggle}
        >
          <span className="collapsible-heading-symbol" aria-hidden="true">
            <RoleGlyph roleName={visualName} />
          </span>
          <span className="collapsible-heading-copy">
            <strong>{title}</strong>
            <small>
              {description} · {fields.length} 项
            </small>
          </span>
          <span className="collapsible-chevron" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </button>
      </h3>
      <div id={contentId} className="rule-list" hidden={!isOpen}>
        {fields.map((field) => (
          <RuleChoice
            key={field.id}
            field={field}
            selectedValue={selections[field.id] ?? field.defaultValue}
            onChange={(value) => onChange(field.id, value)}
          />
        ))}
      </div>
    </section>
  );
}

export function HostConfigurationPage({
  setup,
  isCreating,
  onCreateRoom,
}: HostConfigurationPageProps) {
  const [playerCount, setPlayerCount] = useState(setup.defaultPlayerCount);
  const [playerCountInput, setPlayerCountInput] = useState(
    String(setup.defaultPlayerCount),
  );
  const [playerCountError, setPlayerCountError] = useState('');
  const [roleCounts, setRoleCounts] = useState(() =>
    getDefaultRoleCounts(setup.roles),
  );
  const [ruleSelections, setRuleSelections] = useState(() =>
    getDefaultRuleSelections(setup.ruleFields),
  );
  const [openRoleGroups, setOpenRoleGroups] = useState<
    Record<RoleLibraryGroup, boolean>
  >({ villager: true, god: true, werewolf: true });
  const [openRuleClusters, setOpenRuleClusters] = useState<
    Record<string, boolean>
  >({ general: true });
  const board = useMemo<BoardConfiguration>(
    () => ({ playerCount, roleCounts, ruleSelections }),
    [playerCount, roleCounts, ruleSelections],
  );
  const totalRoleCount = countRoles(roleCounts);
  const countsMatch = totalRoleCount === playerCount;
  const boardProblem = findBoardProblem(board, setup);
  const generalRuleFields = setup.ruleFields.filter(
    (field) => !field.relatedRoleId,
  );
  const relatedRuleGroups = setup.roles.reduce<
    { role: RoleCatalogEntry; fields: RuleChoiceField[] }[]
  >((groups, role) => {
    if ((roleCounts[role.id] ?? 0) === 0) return groups;
    const fields = setup.ruleFields.filter(
      (field) => field.relatedRoleId === role.id,
    );
    if (fields.length > 0) groups.push({ role, fields });
    return groups;
  }, []);

  function choosePlayerCount(count: number) {
    setPlayerCount(count);
    setPlayerCountInput(String(count));
    setPlayerCountError('');
  }

  function handlePlayerCountInput(value: string) {
    setPlayerCountInput(value);
    const parsedCount = Number(value);

    if (
      Number.isInteger(parsedCount) &&
      parsedCount >= MIN_PLAYER_COUNT &&
      parsedCount <= MAX_PLAYER_COUNT
    ) {
      setPlayerCount(parsedCount);
      setPlayerCountError('');
    } else {
      setPlayerCountError('请输入 7 到 13 之间的整数。');
    }
  }

  function changeRoleCount(roleId: string, amount: number) {
    setRoleCounts((current) => ({
      ...current,
      [roleId]: Math.min(13, Math.max(0, (current[roleId] ?? 0) + amount)),
    }));
  }

  function removeRole(roleId: string) {
    setRoleCounts((current) => ({ ...current, [roleId]: 0 }));
  }

  function toggleRoleGroup(groupId: RoleLibraryGroup) {
    setOpenRoleGroups((current) => ({
      ...current,
      [groupId]: !current[groupId],
    }));
  }

  function toggleRuleCluster(clusterId: string) {
    setOpenRuleClusters((current) => ({
      ...current,
      [clusterId]: !(current[clusterId] ?? false),
    }));
  }

  return (
    <PageCard
      tone="host"
      className="page-card--configuration"
      eyebrow="上帝端 · 第一步"
      title="配置游戏"
      description="先确定人数和身份牌，再补充地方规则，然后创建房间让玩家加入。"
    >
      <div className="configuration-status-row">
        <span className="demo-badge">草稿规则</span>
        <span>单身份 · ruleset-v1</span>
      </div>

      <section
        id="zone-player-count"
        className="config-section"
        aria-labelledby="player-count-heading"
      >
        <div className="config-section-heading config-section-heading--sticky">
          <span aria-hidden="true">01</span>
          <div>
            <h2 id="player-count-heading">选择人数</h2>
            <p>支持 7–13 人，也可以直接输入。</p>
          </div>
        </div>

        <div className="player-count-buttons" aria-label="快速选择玩家人数">
          {PLAYER_COUNTS.map((count) => (
            <button
              type="button"
              key={count}
              aria-pressed={playerCount === count}
              onClick={() => choosePlayerCount(count)}
            >
              {count}
            </button>
          ))}
        </div>

        <div className="compact-field">
          <label htmlFor="host-player-count">玩家人数</label>
          <input
            id="host-player-count"
            type="number"
            inputMode="numeric"
            min={7}
            max={13}
            step={1}
            value={playerCountInput}
            onChange={(event) => handlePlayerCountInput(event.target.value)}
            aria-invalid={Boolean(playerCountError)}
            aria-describedby={
              playerCountError ? 'host-player-count-error' : undefined
            }
          />
          <span>人</span>
        </div>
        {playerCountError ? (
          <p id="host-player-count-error" className="field-error">
            {playerCountError}
          </p>
        ) : null}
      </section>

      <section
        id="zone-role-library"
        className="config-section"
        aria-labelledby="role-library-heading"
      >
        <div className="config-section-heading config-section-heading--sticky">
          <span aria-hidden="true">02</span>
          <div>
            <h2 id="role-library-heading">角色库</h2>
            <p>点击角色图添加一张，或使用数量控制。</p>
          </div>
        </div>

        <div
          className={`role-total${countsMatch ? ' is-valid' : ' is-invalid'}`}
          role="status"
          aria-live="polite"
        >
          <strong>
            已选 {totalRoleCount} / {playerCount} 张
          </strong>
          <span>
            {countsMatch
              ? '身份数量与玩家人数一致'
              : totalRoleCount < playerCount
                ? `还需添加 ${playerCount - totalRoleCount} 张`
                : `已超出 ${totalRoleCount - playerCount} 张`}
          </span>
        </div>

        {ROLE_GROUPS.map((group) => {
          const roles = setup.roles.filter((role) => role.group === group.id);
          const selectedCount = roles.reduce(
            (total, role) => total + (roleCounts[role.id] ?? 0),
            0,
          );
          const contentId = `role-group-${group.id}`;
          const isOpen = openRoleGroups[group.id];

          return (
            <section className="role-group" key={group.id}>
              <h3 className="collapsible-heading role-group-heading">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={contentId}
                  onClick={() => toggleRoleGroup(group.id)}
                >
                  <span className="collapsible-heading-copy">
                    <strong>{group.title}</strong>
                    <small>
                      {group.description} · 已选 {selectedCount} 张
                    </small>
                  </span>
                  <span className="collapsible-chevron" aria-hidden="true">
                    <svg viewBox="0 0 24 24">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </span>
                </button>
              </h3>
              <ul id={contentId} className="role-card-grid" hidden={!isOpen}>
                {roles.map((role) => {
                  const count = roleCounts[role.id] ?? 0;
                  return (
                    <li className={count > 0 ? 'has-cards' : ''} key={role.id}>
                      {count > 0 ? (
                        <button
                          className="remove-role-button"
                          type="button"
                          aria-label={`移除全部${role.name}`}
                          onClick={() => removeRole(role.id)}
                        >
                          <span aria-hidden="true">×</span>
                        </button>
                      ) : null}
                      <RoleCardButton
                        role={role}
                        count={count}
                        ariaLabel={`添加一张${role.name}`}
                        onClick={() => changeRoleCount(role.id, 1)}
                      />
                      <div className="role-count-controls">
                        <button
                          type="button"
                          aria-label={`减少一张${role.name}`}
                          disabled={count === 0}
                          onClick={() => changeRoleCount(role.id, -1)}
                        >
                          −
                        </button>
                        <output aria-label={`${role.name}数量`}>{count}</output>
                        <button
                          type="button"
                          aria-label={`增加一张${role.name}`}
                          disabled={count >= 13}
                          onClick={() => changeRoleCount(role.id, 1)}
                        >
                          ＋
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </section>

      <section
        id="zone-rules"
        className="config-section"
        aria-labelledby="details-heading"
      >
        <div className="config-section-heading config-section-heading--sticky">
          <span aria-hidden="true">03</span>
          <div>
            <h2 id="details-heading">Details · 地方规则</h2>
            <p>来自未定稿 ruleset-v1，会随房间保存，暂不影响结算。</p>
          </div>
        </div>

        <div className="rule-cluster-list">
          <RuleCluster
            clusterId="general"
            title="General · 通用规则"
            description="整局通用"
            visualName="rules"
            fields={generalRuleFields}
            isOpen={openRuleClusters.general ?? false}
            selections={ruleSelections}
            onToggle={() => toggleRuleCluster('general')}
            onChange={(fieldId, value) =>
              setRuleSelections((current) => ({
                ...current,
                [fieldId]: value,
              }))
            }
          />

          {relatedRuleGroups.map(({ role, fields }) => (
            <RuleCluster
              key={role.id}
              clusterId={role.id}
              title={role.name}
              description={`${role.name}相关规则`}
              visualName={role.name}
              fields={fields}
              isOpen={openRuleClusters[role.id] ?? false}
              selections={ruleSelections}
              onToggle={() => toggleRuleCluster(role.id)}
              onChange={(fieldId, value) =>
                setRuleSelections((current) => ({
                  ...current,
                  [fieldId]: value,
                }))
              }
            />
          ))}
        </div>
        {relatedRuleGroups.length === 0 ? (
          <p className="empty-rule-state">当前角色没有文档标记的额外配置项。</p>
        ) : null}

        <p className="boundary-note">
          这些选项来自草稿文档中的显式 config 标记，不代表规则已经定稿。
        </p>
      </section>

      <div className="configuration-footer">
        <div>
          <strong>
            {boardProblem === 'NO_WEREWOLF'
              ? '至少需要 1 张狼人阵营的牌'
              : boardProblem
                ? '身份数量需要调整'
                : '可以创建房间'}
          </strong>
          <span>创建后会得到六位房间号，玩家用它加入。</span>
        </div>
        <button
          className="primary-button"
          type="button"
          disabled={
            Boolean(boardProblem) || Boolean(playerCountError) || isCreating
          }
          aria-busy={isCreating}
          onClick={() => onCreateRoom(board)}
        >
          {isCreating ? '正在创建…' : '确认配置并创建房间'}
        </button>
      </div>
    </PageCard>
  );
}
