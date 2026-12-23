import type { DualBoardConfiguration } from '../rooms/board';
import { SEER_RESULT_FIELD } from './first-board';

export const NIGHT_STEP_IDS = [
  'elder',
  'wolf-team',
  'hidden-wolf',
  'witch',
  'hunter-status',
  'wolf-king-status',
  'crow',
  'gravedigger',
  'hidden-wolf-learn',
  'seer',
] as const;

export type NightStepId = (typeof NIGHT_STEP_IDS)[number];

export interface NightStep {
  id: NightStepId;
  roleIds: readonly string[];
  actorName: string;
  /** Read aloud every night in full, whoever is still alive. */
  line: string;
}

const STEPS: Record<NightStepId, Omit<NightStep, 'id'>> = {
  elder: {
    roleIds: ['elder'],
    actorName: '禁言长老',
    line: '禁言长老请睁眼。请选择你要禁言的玩家。禁言长老请闭眼。',
  },
  'wolf-team': {
    roleIds: ['wolf', 'wolf_king'],
    actorName: '狼人',
    line: '除隐狼以外的狼人请睁眼。请选择你们要刀的玩家。狼人请闭眼。',
  },
  'hidden-wolf': {
    roleIds: ['hidden_wolf'],
    actorName: '隐狼',
    line: '隐狼请睁眼。你的队友和带刀状态显示在手机上。可以带刀时，请选择要刀的玩家。隐狼请闭眼。',
  },
  witch: {
    roleIds: ['witch'],
    actorName: '女巫',
    line: '女巫请睁眼。今晚死亡的玩家显示在手机上。你有一瓶解药，要救吗？你有一瓶毒药，要毒谁？女巫请闭眼。',
  },
  'hunter-status': {
    roleIds: ['hunter'],
    actorName: '猎人',
    line: '猎人请睁眼。你的开枪状态显示在手机上。猎人请闭眼。',
  },
  'wolf-king-status': {
    roleIds: ['wolf_king'],
    actorName: '狼王',
    line: '狼王请睁眼。你的开枪状态显示在手机上。狼王请闭眼。',
  },
  crow: {
    roleIds: ['crow'],
    actorName: '乌鸦',
    line: '乌鸦请睁眼。请选择你的诅咒对象。乌鸦请闭眼。',
  },
  gravedigger: {
    roleIds: ['gravedigger'],
    actorName: '守墓人',
    line: '守墓人请睁眼。昨天白天被放逐的身份是好是坏，显示在手机上。守墓人请闭眼。',
  },
  'hidden-wolf-learn': {
    roleIds: ['hidden_wolf'],
    actorName: '隐狼学习',
    line: '隐狼请睁眼。请选择你要学习的玩家，也可以暂不学习。隐狼请闭眼。',
  },
  seer: {
    roleIds: ['seer'],
    actorName: '预言家',
    line: '预言家请睁眼。请选择你要查验的玩家，结果会显示在手机上。预言家请闭眼。',
  },
};

export function getNightStep(id: NightStepId): NightStep {
  return { id, ...STEPS[id] };
}

/**
 * Depends on the round and the board only, never on who is alive or awake.
 * Leaving out a step would tell everyone that its card is gone. Cards without a
 * night action are not called, as they no longer need to be registered.
 */
export function getNightStepIds(
  round: number,
  board: DualBoardConfiguration,
): NightStepId[] {
  return NIGHT_STEP_IDS.filter((id) => {
    if (id === 'gravedigger') return round > 1;
    if (id === 'hidden-wolf-learn') {
      return board.ruleSelections[SEER_RESULT_FIELD] === 'role';
    }
    return true;
  });
}
