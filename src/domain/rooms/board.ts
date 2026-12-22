export const MIN_PLAYER_COUNT = 7;
export const MAX_PLAYER_COUNT = 13;

export type RoleLibraryGroup = 'villager' | 'god' | 'werewolf';

export interface RoleCatalogEntry {
  id: string;
  name: string;
  group: RoleLibraryGroup;
  symbol: string;
  summary: string;
  description: string;
  defaultCount: number;
}

export interface RuleChoiceOption {
  value: string;
  label: string;
  description: string;
}

export interface RuleChoiceField {
  id: string;
  label: string;
  description: string;
  sourceRuleId: string;
  relatedRoleId?: string;
  defaultValue: string;
  options: readonly RuleChoiceOption[];
}

export interface HostConfigurationSetup {
  defaultPlayerCount: number;
  roles: readonly RoleCatalogEntry[];
  ruleFields: readonly RuleChoiceField[];
}

export interface BoardConfiguration {
  playerCount: number;
  roleCounts: Readonly<Record<string, number>>;
  ruleSelections: Readonly<Record<string, string>>;
}

export type BoardProblem =
  | 'PLAYER_COUNT_OUT_OF_RANGE'
  | 'UNKNOWN_ROLE'
  | 'INVALID_ROLE_COUNT'
  | 'ROLE_TOTAL_MISMATCH'
  | 'NO_WEREWOLF'
  | 'INVALID_RULE_SELECTION';

export function countRoles(
  roleCounts: Readonly<Record<string, number>>,
): number {
  return Object.values(roleCounts).reduce((total, count) => total + count, 0);
}

/**
 * Only the confirmed limits are enforced: 7–13 players, one card per player and
 * at least one card of the werewolf faction. The same role may repeat.
 */
export function findBoardProblem(
  board: BoardConfiguration,
  setup: HostConfigurationSetup,
): BoardProblem | null {
  if (
    !Number.isInteger(board.playerCount) ||
    board.playerCount < MIN_PLAYER_COUNT ||
    board.playerCount > MAX_PLAYER_COUNT
  ) {
    return 'PLAYER_COUNT_OUT_OF_RANGE';
  }

  const groups = new Map(setup.roles.map((role) => [role.id, role.group]));
  let werewolves = 0;

  for (const [roleId, count] of Object.entries(board.roleCounts)) {
    const group = groups.get(roleId);
    if (!group) return 'UNKNOWN_ROLE';
    if (!Number.isInteger(count) || count < 0) return 'INVALID_ROLE_COUNT';
    if (group === 'werewolf') werewolves += count;
  }

  if (countRoles(board.roleCounts) !== board.playerCount) {
    return 'ROLE_TOTAL_MISMATCH';
  }
  if (werewolves === 0) return 'NO_WEREWOLF';

  const fieldIds = new Set(setup.ruleFields.map((field) => field.id));
  const hasUnknownField = Object.keys(board.ruleSelections).some(
    (fieldId) => !fieldIds.has(fieldId),
  );
  const hasInvalidChoice = setup.ruleFields.some(
    (field) =>
      !field.options.some(
        (option) => option.value === board.ruleSelections[field.id],
      ),
  );

  return hasUnknownField || hasInvalidChoice ? 'INVALID_RULE_SELECTION' : null;
}
