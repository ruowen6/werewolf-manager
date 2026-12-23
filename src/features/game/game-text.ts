import type {
  Announcement,
  CardSlot,
  CardStatus,
  GameLogEntry,
  NightAction,
  StepPanel,
} from '../../domain/dual/game';
import { getNightStep } from '../../domain/dual/night-steps';
import type { DeathCause, Outcome, Winner } from '../../domain/dual/settlement';
import type {
  HostGameCard,
  HostGameStep,
  InspectionResult,
} from '../../domain/rooms/gateway';

export const SLOT_LABELS: Record<CardSlot, string> = {
  god: '唯一一张牌',
  upper: '上牌',
  lower: '下牌',
};

export const STATUS_LABELS: Record<CardStatus, string> = {
  active: '生效中',
  dormant: '未生效',
  dead: '已死亡',
};

export const OUTCOME_LABELS: Record<Outcome, string> = {
  good: '好人胜利',
  wolf: '狼人胜利',
  draw: '平局',
  'third-party': '第三方胜利',
};

const CAUSE_LABELS: Record<DeathCause, string> = {
  'wolf-attack': '狼刀',
  poison: '毒药',
};

export function formatSeats(seats: readonly number[]): string {
  return seats.map((seat) => `${seat} 号`).join('、');
}

export function formatCauses(causes: readonly DeathCause[]): string {
  return causes.map((cause) => CAUSE_LABELS[cause]).join('和');
}

export function formatCard(card: HostGameCard): string {
  return card.slot === 'god'
    ? `${card.seat} 号上帝的${card.name}`
    : `${card.seat} 号${SLOT_LABELS[card.slot]}${card.name}`;
}

/** What the host reads out. Deaths carry no cause and no order. */
export function formatAnnouncement(announcement: Announcement): string {
  const { deadSeats, phase, silencedSeat } = announcement;
  const deaths =
    phase === 'night'
      ? deadSeats.length > 0
        ? `昨夜死亡的是 ${formatSeats(deadSeats)}玩家。`
        : '昨夜是平安夜。'
      : `白天结束时，${formatSeats(deadSeats)}玩家死亡。`;
  return silencedSeat === null
    ? deaths
    : `${deaths}${silencedSeat} 号玩家今天被禁言。`;
}

export function formatInspection(result: InspectionResult): string {
  if (result.kind === 'role') return `${result.seat} 号是${result.roleName}`;
  if (result.kind === 'unknown-role') {
    return `${result.seat} 号是好人，不知道具体身份`;
  }
  return `${result.seat} 号是${result.camp === 'wolf' ? '狼人' : '好人'}`;
}

function formatCamp(camp: Winner): string {
  return camp === 'wolf' ? '狼人' : '好人';
}

const TARGET_VERBS: Record<
  Extract<StepPanel, { kind: 'target' }>['purpose'],
  { act: string; pass: string }
> = {
  silence: { act: '禁言', pass: '不禁言' },
  attack: { act: '刀', pass: '空刀' },
  curse: { act: '诅咒', pass: '不诅咒' },
  learn: { act: '学习', pass: '暂不学习' },
  inspect: { act: '查验', pass: '不查验' },
};

export function getTargetVerbs(
  purpose: Extract<StepPanel, { kind: 'target' }>['purpose'],
) {
  return TARGET_VERBS[purpose];
}

export function formatAction(panel: StepPanel, action: NightAction): string {
  if (action.kind === 'target') {
    const verbs =
      TARGET_VERBS[panel.kind === 'target' ? panel.purpose : 'attack'];
    return action.seat === null ? verbs.pass : `${verbs.act} ${action.seat} 号`;
  }
  if (action.kind === 'witch') {
    const save =
      action.save && panel.kind === 'witch' && panel.attackedSeat !== null
        ? `用解药救 ${panel.attackedSeat} 号`
        : null;
    const poison =
      action.poisonSeat === null ? null : `用毒药毒 ${action.poisonSeat} 号`;
    return [save, poison].filter(Boolean).join('，') || '不用药';
  }
  return '已查看';
}

/** What the step tells its actor, for the host to check. */
export function formatPanel(panel: StepPanel): string | null {
  switch (panel.kind) {
    case 'witch':
      return panel.attackedSeat === null
        ? '今晚没有人被刀'
        : `今晚被刀的是 ${panel.attackedSeat} 号`;
    case 'shot-status':
      return panel.canShoot ? '可以开枪' : '不能开枪';
    case 'teammates':
      return panel.seats.length > 0
        ? `不能带刀；生效的狼队友是 ${formatSeats(panel.seats)}`
        : '不能带刀；现在没有生效的狼队友';
    case 'exile-result':
      return panel.camp
        ? `昨天被放逐的是${formatCamp(panel.camp)}`
        : '昨天没有人被放逐';
    case 'target':
      return null;
  }
}

export function formatStepState(step: HostGameStep): string {
  if (step.action) {
    const result = step.inspection
      ? `，${formatInspection(step.inspection)}`
      : '';
    const by = step.by === 'host' ? '（上帝记录）' : '';
    return `${formatAction(step.panel, step.action)}${result}${by}`;
  }
  if (step.absence) return '无人行动';
  if (step.wolfProposal) return '已经选定，等你确认';
  return '还没有选择';
}

export function formatLogEntry(
  entry: GameLogEntry,
  cards: readonly HostGameCard[],
  roleNames: ReadonlyMap<string, string>,
): string {
  const label = (key: string) => {
    const card = cards.find((candidate) => candidate.key === key);
    return card ? formatCard(card) : key;
  };
  const labels = (keys: readonly string[]) => keys.map(label).join('、');

  switch (entry.type) {
    case 'action': {
      const { actorName } = getNightStep(entry.stepId);
      if (entry.actorKeys.length === 0) return `${actorName}：无人行动`;
      const action = entry.action;
      let text = '没有记录';
      if (action?.kind === 'target') {
        const purpose = (
          {
            elder: 'silence',
            crow: 'curse',
            seer: 'inspect',
            'hidden-wolf-learn': 'learn',
          } as const
        )[entry.stepId as 'elder'];
        const verbs = TARGET_VERBS[purpose ?? 'attack'];
        text =
          action.seat === null ? verbs.pass : `${verbs.act} ${action.seat} 号`;
        const inspection = entry.inspection;
        if (inspection) {
          text +=
            inspection.kind === 'role'
              ? `，结果是${roleNames.get(inspection.roleId) ?? inspection.roleId}`
              : `，结果是${formatCamp(inspection.camp)}`;
        }
      } else if (action?.kind === 'witch') {
        text =
          [
            action.save ? `用解药救 ${entry.attackedSeat} 号` : null,
            action.poisonSeat === null
              ? null
              : `用毒药毒 ${action.poisonSeat} 号`,
          ]
            .filter(Boolean)
            .join('，') || '不用药';
      } else if (action) {
        text = '已查看';
      }
      return `${labels(entry.actorKeys)}：${text}${entry.by === 'host' ? '（上帝记录）' : ''}`;
    }
    case 'effect': {
      const cause = CAUSE_LABELS[entry.effect.type];
      const targets = labels(entry.effect.targetKeys);
      return entry.effect.status === 'prevented'
        ? `${cause}命中${targets}，被解药抵消`
        : `${cause}命中${targets}`;
    }
    case 'delayed':
      return `${label(entry.key)}中毒，白天发言结束后死亡`;
    case 'candidate':
      return `达成胜负条件：${OUTCOME_LABELS[entry.winner]}`;
    case 'announced':
      return entry.deadKeys.length > 0
        ? `${entry.phase === 'night' ? '天亮' : '白天结束'}，死亡：${labels(entry.deadKeys)}`
        : '天亮，平安夜';
    case 'corrected': {
      const describe = (state: { roleId: string; status: CardStatus }) =>
        `${roleNames.get(state.roleId) ?? state.roleId}（${STATUS_LABELS[state.status]}）`;
      const [seat = '', slot] = entry.key.split(':');
      return `上帝更正 ${seat} 号${slot === 'god' ? '' : SLOT_LABELS[slot as CardSlot]}：${describe(entry.before)} 改为 ${describe(entry.after)}`;
    }
    case 'ended':
      return `上帝结束游戏：${OUTCOME_LABELS[entry.outcome]}`;
  }
}
