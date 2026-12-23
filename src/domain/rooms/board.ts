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
  /** May blow up while others speak, which ends the day at once. */
  canSelfDestruct?: boolean;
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

export interface DualBoardSetup {
  name: string;
  /** Everyone at the table, including the host. */
  participantCount: number;
  hostSeat: number;
  roles: readonly RoleCatalogEntry[];
  ruleFields: readonly RuleChoiceField[];
}

export interface HostConfigurationSetup {
  defaultPlayerCount: number;
  roles: readonly RoleCatalogEntry[];
  ruleFields: readonly RuleChoiceField[];
  dual: DualBoardSetup;
}

export type GameMode = 'single' | 'dual';

export interface SingleBoardConfiguration {
  mode: 'single';
  playerCount: number;
  roleCounts: Readonly<Record<string, number>>;
  ruleSelections: Readonly<Record<string, string>>;
}

/** Only the first fixed board exists, so there are no counts to choose. */
export interface DualBoardConfiguration {
  mode: 'dual';
  ruleSelections: Readonly<Record<string, string>>;
}

export type BoardConfiguration =
  SingleBoardConfiguration | DualBoardConfiguration;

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

/** Every field needs one of its own options, and nothing else may be sent. */
function hasValidSelections(
  selections: Readonly<Record<string, string>>,
  fields: readonly RuleChoiceField[],
): boolean {
  const fieldIds = new Set(fields.map((field) => field.id));
  return (
    Object.keys(selections).every((fieldId) => fieldIds.has(fieldId)) &&
    fields.every((field) =>
      field.options.some((option) => option.value === selections[field.id]),
    )
  );
}

/**
 * Only the confirmed limits are enforced: 7–13 players, one card per player and
 * at least one card of the werewolf faction. The same role may repeat.
 */
export function findBoardProblem(
  board: BoardConfiguration,
  setup: HostConfigurationSetup,
): BoardProblem | null {
  if (board.mode === 'dual') {
    return hasValidSelections(board.ruleSelections, setup.dual.ruleFields)
      ? null
      : 'INVALID_RULE_SELECTION';
  }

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

  return hasValidSelections(board.ruleSelections, setup.ruleFields)
    ? null
    : 'INVALID_RULE_SELECTION';
}
