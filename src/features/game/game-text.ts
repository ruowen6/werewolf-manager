import type {
  CardSlot,
  CardStatus,
  GameLogEntry,
  NightAction,
  PublicNews,
  StepPanel,
} from '../../domain/dual/game';
import { getNightStep } from '../../domain/dual/night-steps';
import type { DeathCause, Outcome, Winner } from '../../domain/dual/settlement';
import type { VoteRecord } from '../../domain/dual/voting';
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
  shot: '枪击',
  bomb: '炸弹',
  exile: '放逐',
  blast: '自爆',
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

function formatTotals(record: VoteRecord): string {
  const totals = record.totals.map(
    ({ seat, votes, voterSeats, sheriffSeat, crowBonus }) => {
      const details = [
        voterSeats.length > 0 ? formatSeats(voterSeats) : null,
        sheriffSeat === null ? null : `警长 ${sheriffSeat} 号算 1.5 票`,
        crowBonus > 0 ? `乌鸦加 ${crowBonus} 票` : null,
      ].filter(Boolean);
      return `${seat} 号 ${votes} 票（${details.join('，')}）`;
    },
  );
  const abstained =
    record.abstainedSeats.length > 0
      ? `弃票：${formatSeats(record.abstainedSeats)}。`
      : '';
  return `${totals.length > 0 ? `${totals.join('；')}。` : ''}${abstained}`;
}

export function formatVote(record: VoteRecord): string {
  const result =
    record.outcome === 'single'
      ? `${formatSeats(record.leadingSeats)}票数最多。`
      : record.outcome === 'no-votes'
        ? '没有人得票。'
        : `${formatSeats(record.leadingSeats)}平票${record.stage === 'pk' ? '，没有人被放逐' : ''}。`;
  return `${formatTotals(record)}${result}`;
}

/** Everybody else stood or blew up, so nobody was left to vote. */
function hasNoVoters(record: VoteRecord): boolean {
  return record.totals.length === 0 && record.abstainedSeats.length === 0;
}

export function formatElectionVote(record: VoteRecord): string {
  if (hasNoVoters(record)) {
    return '没有人能投票，本局没有警长。';
  }
  const leaders = formatSeats(record.leadingSeats);
  const result = {
    single: `${leaders}当选警长。`,
    'no-votes': '没有人投票，本局没有警长。',
    tie:
      record.stage === 'pk'
        ? `${leaders}再次平票，警徽流失，本局没有警长。`
        : `${leaders}平票，进入 PK 台。`,
  }[record.outcome];
  return `${formatTotals(record)}${result}`;
}

/** For everybody. Deaths carry no card, and at night no cause either. */
export function formatNews(news: PublicNews, currentRound: number): string {
  switch (news.type) {
    case 'night': {
      // An election may have held back the news of an earlier night.
      const night = news.round < currentRound ? `第 ${news.round} 夜` : '昨夜';
      return `${
        news.deadSeats.length > 0
          ? `${night}死亡的是 ${formatSeats(news.deadSeats)}玩家。`
          : `${night}是平安夜。`
      }${news.silencedSeat === null ? '' : `${news.silencedSeat} 号玩家今天被禁言。`}`;
    }
    case 'shot':
      return `${news.bySeat} 号开枪，目标是 ${news.targetSeat} 号。`;
    case 'deaths': {
      const lead = {
        shots: '',
        bomb: '炸弹爆炸，',
        rogue: '发言结束后，',
        exile: '投票之后，',
      }[news.kind];
      return `${lead}${formatSeats(news.seats)}玩家死亡。`;
    }
    case 'vote':
      return `${news.record.stage === 'pk' ? 'PK 投票' : '放逐投票'}：${formatVote(news.record)}`;
    case 'prince':
      return `${news.seat} 号翻牌定序王子，这次投票作废，重新投票。`;
    case 'idiot':
      return `${news.seat} 号是翻牌的白痴，免疫这次放逐，并且不能再投票。`;
    case 'no-exile':
      return '今天没有人被放逐。';
    case 'election-vote':
      if (hasNoVoters(news.record)) return formatElectionVote(news.record);
      return `${news.record.stage === 'pk' ? '警长 PK 投票' : '警长投票'}：${formatElectionVote(news.record)}`;
    case 'sheriff':
      return news.seat === null
        ? '本局没有警长。'
        : `${news.seat} 号当选警长。`;
    case 'badge':
      return news.toSeat === null
        ? `${news.bySeat} 号撕毁了警徽，本局不再有警长。`
        : `${news.bySeat} 号把警徽移交给 ${news.toSeat} 号。`;
    case 'blast':
      return `${news.seat} 号自爆，立刻入夜。`;
  }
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
      return `${label(entry.key)}受到致命伤害，要到发言结束后才死亡`;
    case 'candidate':
      return `达成胜负条件：${OUTCOME_LABELS[entry.winner]}`;
    case 'announced': {
      const lead = {
        night: '天亮',
        shots: '开枪结束',
        bomb: '炸弹爆炸',
        rogue: '发言结束',
        exile: '放逐结束',
        blast: '自爆入夜',
      }[entry.kind];
      return `${lead}，${entry.deadKeys.length > 0 ? `死亡：${labels(entry.deadKeys)}` : '没有牌死亡'}`;
    }
    case 'shot':
      return entry.targetKey
        ? `${label(entry.key)}开枪，目标是${label(entry.targetKey)}`
        : `${label(entry.key)}放弃开枪`;
    case 'bomb-armed':
      return `${label(entry.key)}被放逐，第二天会炸到${entry.seats.length > 0 ? formatSeats(entry.seats) : '0 人'}`;
    case 'vote':
      return `${entry.record.stage === 'pk' ? 'PK 投票' : '放逐投票'}：${formatVote(entry.record)}`;
    case 'prince':
      return `${label(entry.key)}${entry.isUsed ? '发动技能，重新投票' : '没有发动技能'}`;
    case 'idiot':
      return `${label(entry.key)}${entry.isRevealed ? '翻牌，免疫放逐' : '没有翻牌'}`;
    case 'no-exile':
      return '没有人被放逐';
    case 'candidates':
      return entry.seats.length > 0
        ? `竞选警长的是 ${formatSeats(entry.seats)}`
        : '没有人竞选警长';
    case 'withdrawn':
      return `${entry.seat} 号退水`;
    case 'election-vote':
      return `${entry.record.stage === 'pk' ? '警长 PK 投票' : '警长投票'}：${formatElectionVote(entry.record)}`;
    case 'sheriff':
      return entry.seat === null ? '本局没有警长' : `${entry.seat} 号当选警长`;
    case 'badge':
      return entry.toKey
        ? `${label(entry.key)}把警徽移交给${label(entry.toKey)}`
        : `${label(entry.key)}撕毁警徽`;
    case 'pointed':
      return entry.targetSeat === null
        ? `${entry.seat} 号自爆，没有指刀`
        : `${entry.seat} 号自爆，指刀 ${entry.targetSeat} 号`;
    case 'sheriff-corrected':
      return entry.seat === null
        ? '上帝更正：本局没有警长'
        : `上帝更正：${entry.seat} 号是警长`;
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
