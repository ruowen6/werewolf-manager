import { useState, type ReactNode } from 'react';

import { PageCard } from '../../components/PageCard';
import type {
  DualBoardConfiguration,
  HostConfigurationSetup,
  RoleLibraryGroup,
} from '../../domain/rooms/board';
import { getDualCardGroup } from '../../domain/dual/hands';
import { RoleCardButton } from './RoleCardButton';
import { RoleDescriptionDialog } from './RoleDescriptionDialog';
import { RuleChoice } from './RuleChoice';

const CARD_GROUPS: readonly { id: RoleLibraryGroup; label: string }[] = [
  { id: 'god', label: '神职牌' },
  { id: 'werewolf', label: '狼人牌' },
  { id: 'villager', label: '平民牌' },
];

interface DualConfigurationPageProps {
  setup: HostConfigurationSetup;
  isCreating: boolean;
  modeSelector: ReactNode;
  onCreateRoom: (board: DualBoardConfiguration) => void;
}

export function DualConfigurationPage({
  setup,
  isCreating,
  modeSelector,
  onCreateRoom,
}: DualConfigurationPageProps) {
  const { dual } = setup;
  const [ruleSelections, setRuleSelections] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        dual.ruleFields.map((field) => [field.id, field.defaultValue]),
      ),
  );
  const board: DualBoardConfiguration = { mode: 'dual', ruleSelections };
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const selectedRole = dual.roles.find((role) => role.id === selectedRoleId);
  const cardCount = dual.roles.reduce(
    (total, role) => total + role.defaultCount,
    0,
  );

  return (
    <PageCard
      tone="host"
      className="page-card--configuration"
      eyebrow="上帝端 · 第一步"
      title="配置双身份"
      description="先用第一套固定板。确认规则后创建房间，让其他玩家加入。"
    >
      <div className="configuration-status-row">
        <span className="demo-badge">{dual.name}</span>
        <span>
          {dual.participantCount} 人 · {cardCount} 张牌
        </span>
      </div>
      {modeSelector}

      <section
        id="zone-dual-board"
        className="config-section"
        aria-labelledby="dual-board-heading"
      >
        <div className="config-section-heading config-section-heading--sticky">
          <span aria-hidden="true">01</span>
          <div>
            <h2 id="dual-board-heading">固定板子</h2>
            <p>点击角色牌查看说明。</p>
          </div>
        </div>
        <p className="boundary-note">
          你是 {dual.hostSeat} 号，参与游戏并持一张牌。另外{' '}
          {dual.participantCount - 1} 人用房间号加入，每人两张牌。
        </p>
        {CARD_GROUPS.map((group) => {
          // The rules below can move a card, so ask instead of using its default.
          const roles = dual.roles.filter(
            (role) => getDualCardGroup(role.id, board) === group.id,
          );
          return (
            <section className="room-role-group" key={group.id}>
              <h3>
                {group.label} · {roles.length} 张
              </h3>
              <ul className="role-card-grid role-summary-card-grid">
                {roles.map((role) => (
                  <li key={role.id}>
                    <RoleCardButton
                      role={role}
                      count={role.defaultCount}
                      ariaLabel={`查看${role.name}角色说明`}
                      isExpanded={selectedRoleId === role.id}
                      controls="role-description-dialog"
                      onClick={() => setSelectedRoleId(role.id)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </section>

      <section
        id="zone-dual-rules"
        className="config-section"
        aria-labelledby="dual-rules-heading"
      >
        <div className="config-section-heading config-section-heading--sticky">
          <span aria-hidden="true">02</span>
          <div>
            <h2 id="dual-rules-heading">本局规则</h2>
            <p>创建房间后不能再改，请先和大家确认。</p>
          </div>
        </div>
        <div className="rule-list">
          {dual.ruleFields.map((field) => (
            <RuleChoice
              key={field.id}
              field={field}
              selectedValue={ruleSelections[field.id] ?? field.defaultValue}
              onChange={(value) =>
                setRuleSelections((current) => ({
                  ...current,
                  [field.id]: value,
                }))
              }
            />
          ))}
        </div>
      </section>

      <div className="configuration-footer">
        <div>
          <strong>可以创建房间</strong>
          <span>创建后会得到六位房间号，玩家用它加入。</span>
        </div>
        <button
          className="primary-button"
          type="button"
          disabled={isCreating}
          aria-busy={isCreating}
          onClick={() => onCreateRoom(board)}
        >
          {isCreating ? '正在创建…' : '确认配置并创建房间'}
        </button>
      </div>

      {selectedRole ? (
        <RoleDescriptionDialog
          role={{
            ...selectedRole,
            roleId: selectedRole.id,
            count: selectedRole.defaultCount,
          }}
          onClose={() => setSelectedRoleId(null)}
        />
      ) : null}
    </PageCard>
  );
}
