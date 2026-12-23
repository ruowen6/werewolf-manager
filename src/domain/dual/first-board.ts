import type { DualBoardSetup, RoleCatalogEntry } from '../rooms/board';

export const GOLD_BABY_LIMIT_FIELD = 'gold-baby-limit';
export const IDIOT_GROUP_FIELD = 'idiot-group';
export const SEER_RESULT_FIELD = 'seer-result';
export const WITCH_FIRST_NIGHT_SELF_SAVE_FIELD = 'witch-first-night-self-save';
export const WITCH_LATER_SELF_SAVE_FIELD = 'witch-later-self-save';
export const WITCH_BOTH_POTIONS_FIELD = 'witch-both-potions';
export const DAWN_ORDER_FIELD = 'dawn-order';
export const BOMB_SKILLS_FIELD = 'bomb-death-skills';
export const SHERIFF_FIELD = 'sheriff-election';
export const FULL_SIGN_UP_FIELD = 'full-sign-up';
export const HELD_SILENCE_FIELD = 'held-silence';
export const HELD_POISON_GUN_FIELD = 'held-poison-gun';

/** Known to the app but not dealt; the host can turn a card into one. */
export const EXTRA_DUAL_ROLES: readonly RoleCatalogEntry[] = [
  {
    id: 'villager',
    name: '平民',
    group: 'villager',
    symbol: '🧑‍🌾',
    summary: '没有主动技能的平民牌。',
    description: '和另一张平民牌一起组成金宝宝。',
    defaultCount: 0,
  },
];

/**
 * The first fixed board: the host plays from seat 1 with a single card and six
 * players hold two each. Card IDs match wwolf-timesaver, whose dual identity
 * rules this follows; wording there marked as undecided is left out here.
 */
export const FIRST_DUAL_BOARD: DualBoardSetup = {
  name: '第一套固定板',
  participantCount: 7,
  hostSeat: 1,
  roles: [
    {
      id: 'wolf_king',
      name: '狼王',
      group: 'werewolf',
      symbol: '♛',
      summary: '参与狼队，并可能在符合条件的死亡后开枪。',
      description:
        '每晚与狼队一起行动。死亡后是否可以开枪，取决于死亡原因和本局配置。',
      defaultCount: 1,
    },
    {
      id: 'wolf',
      name: '普狼',
      group: 'werewolf',
      symbol: '🐺',
      summary: '生效时参与狼队行动，每夜由狼队选择一个目标。',
      description:
        '只有当前生效的普狼参与狼队睁眼。狼队可以主动空刀。竞选发言和白天发言时可以自爆并指刀，立刻入夜。',
      defaultCount: 1,
      canSelfDestruct: true,
    },
    {
      id: 'hidden_wolf',
      name: '隐狼',
      group: 'werewolf',
      symbol: '🌫️',
      summary: '查验恒为好人；其余狼牌全部出局后获得带刀状态。',
      description:
        '隐狼知道其他狼人是谁，但不参加普通狼刀。其他狼牌全部出局后，隐狼才能带刀。',
      defaultCount: 1,
    },
    {
      id: 'seer',
      name: '预言家',
      group: 'god',
      symbol: '🔮',
      summary: '查验目标当前生效的身份。',
      description: '每晚可以查验一名玩家。查验隐狼时，阵营结果始终为好人。',
      defaultCount: 1,
    },
    {
      id: 'witch',
      name: '女巫',
      group: 'god',
      symbol: '⚗️',
      summary: '可以使用一瓶解药和一瓶毒药。',
      description: '解药和毒药各一瓶，属于这张女巫牌。上下两张牌不共享资源。',
      defaultCount: 1,
    },
    {
      id: 'hunter',
      name: '猎人',
      group: 'god',
      symbol: '🏹',
      summary: '符合条件地死亡时可以选择开枪。',
      description: '死亡后是否可以开枪取决于死亡原因。取得资格后仍可以放弃。',
      defaultCount: 1,
    },
    {
      id: 'elder',
      name: '禁言长老',
      group: 'villager',
      symbol: '🤫',
      summary: '夜间选择一名玩家，次日禁言。',
      description: '属于平民类别。不能连续两夜禁言同一名玩家。',
      defaultCount: 1,
    },
    {
      id: 'crow',
      name: '乌鸦',
      group: 'villager',
      symbol: '🐦‍⬛',
      summary: '夜间标记一名玩家，影响次日投票。',
      description:
        '被标记的玩家在下一个白天的放逐投票中额外增加一票。不能连续两夜标记同一名玩家。',
      defaultCount: 1,
    },
    {
      id: 'gravedigger',
      name: '守墓人',
      group: 'villager',
      symbol: '🪦',
      summary: '得知上一个白天被放逐身份的好坏。',
      description: '从第二夜起，得知上一个白天被放逐的身份属于好人还是狼人。',
      defaultCount: 1,
    },
    {
      id: 'sequence_prince',
      name: '定序王子',
      group: 'villager',
      symbol: '⏳',
      summary: '每局一次，要求重新进行放逐投票。',
      description:
        '白天首次放逐投票结束后可以翻牌，退回投票前重新投票，并额外发言一次。',
      defaultCount: 1,
    },
    {
      id: 'bomb',
      name: '炸弹人',
      group: 'villager',
      symbol: '💣',
      summary: '被投票出局后，次日炸死投票给自己的玩家。',
      description: '爆炸命中这些玩家次日白天当前生效的身份，她们属于同时死亡。',
      defaultCount: 1,
    },
    {
      id: 'idiot',
      name: '白痴',
      group: 'villager',
      symbol: '🃏',
      summary: '被投票出局时可以翻牌免疫，之后失去投票权。',
      description: '翻牌后仍可发言，但不能投票。因其他原因死亡时不能发动。',
      defaultCount: 1,
    },
    {
      id: 'old_rogue',
      name: '老流氓',
      group: 'villager',
      symbol: '🎲',
      summary: '免疫狼美人魅惑，被毒杀或射杀后延迟死亡。',
      description: '被毒杀或射杀后，到第二天发言结束才死亡。',
      defaultCount: 1,
    },
  ],
  ruleFields: [
    {
      id: GOLD_BABY_LIMIT_FIELD,
      label: '金宝宝数量上限',
      description:
        '两张都是平民牌的玩家是金宝宝。系统保证至少 1 名；超过上限时，会在玩家看牌之前自动重抽。',
      sourceRuleId: '双身份规则 11.5',
      defaultValue: '2',
      options: [
        { value: '1', label: '最多 1 名', description: '正好 1 名金宝宝。' },
        { value: '2', label: '最多 2 名', description: '1 到 2 名金宝宝。' },
        {
          value: '3',
          label: '最多 3 名',
          description: '平民牌最多组成 3 名，等于不限制。',
        },
      ],
    },
    {
      id: IDIOT_GROUP_FIELD,
      label: '白痴的类别',
      description: '决定白痴能否组成金宝宝，不影响她的好人阵营。',
      sourceRuleId: '双身份规则 11.5',
      relatedRoleId: 'idiot',
      defaultValue: 'villager',
      options: [
        {
          value: 'villager',
          label: '平民',
          description: '可以和另一张平民牌组成金宝宝。',
        },
        { value: 'god', label: '神职', description: '不能组成金宝宝。' },
      ],
    },
    {
      id: SEER_RESULT_FIELD,
      label: '预言家查验结果',
      description:
        '隐狼始终显示为好人。选择具体角色时，夜里会多一个隐狼学习的环节。',
      sourceRuleId: '双身份规则 4',
      relatedRoleId: 'seer',
      defaultValue: 'camp',
      options: [
        { value: 'camp', label: '只看好坏', description: '显示好人或狼人。' },
        {
          value: 'role',
          label: '具体角色',
          description: '显示目标当前生效的那张牌。',
        },
      ],
    },
    {
      id: WITCH_FIRST_NIGHT_SELF_SAVE_FIELD,
      label: '女巫首夜自救',
      description: '首夜女巫自己被刀时，能否使用解药。',
      sourceRuleId: '双身份规则 6.1',
      relatedRoleId: 'witch',
      defaultValue: 'allowed',
      options: [
        { value: 'allowed', label: '允许', description: '首夜可以救自己。' },
        {
          value: 'not-allowed',
          label: '不允许',
          description: '首夜不能救自己。',
        },
      ],
    },
    {
      id: WITCH_LATER_SELF_SAVE_FIELD,
      label: '女巫后续夜晚自救',
      description: '第二夜起女巫自己被刀时，能否使用解药。',
      sourceRuleId: '双身份规则 6.1',
      relatedRoleId: 'witch',
      defaultValue: 'not-allowed',
      options: [
        {
          value: 'allowed',
          label: '允许',
          description: '第二夜起也可以救自己。',
        },
        {
          value: 'not-allowed',
          label: '不允许',
          description: '第二夜起不能救自己。',
        },
      ],
    },
    {
      id: WITCH_BOTH_POTIONS_FIELD,
      label: '女巫同夜双药',
      description: '同一夜能否既用解药又用毒药。',
      sourceRuleId: 'ROLE-WITCH-001',
      relatedRoleId: 'witch',
      defaultValue: 'not-allowed',
      options: [
        { value: 'allowed', label: '允许', description: '同一夜可以用两瓶。' },
        {
          value: 'not-allowed',
          label: '不允许',
          description: '同一夜最多用一瓶。',
        },
      ],
    },
    {
      id: SHERIFF_FIELD,
      label: '警长竞选',
      description:
        '第一夜之后、公布死讯之前竞选。警长的放逐票算 1.5 票。上帝不能当警长，也不参加投票。',
      sourceRuleId: '双身份规则 11.8',
      defaultValue: 'enabled',
      options: [
        {
          value: 'enabled',
          label: '有警长',
          description: '第一夜结束后先选警长。',
        },
        {
          value: 'disabled',
          label: '没有警长',
          description: '天亮后直接公布死讯。',
        },
      ],
    },
    {
      id: FULL_SIGN_UP_FIELD,
      label: '全员上警时的竞选发言',
      description:
        '2 到 7 号全部上警时，没有人能投票，所以没有警长。发言时退水到只剩一人，仍然自动当选。',
      sourceRuleId: '用户确认 2026-12-23',
      defaultValue: 'speeches',
      options: [
        {
          value: 'speeches',
          label: '保留发言',
          description: '照常依次发言，再宣布没有警长。',
        },
        {
          value: 'skip',
          label: '不保留',
          description: '直接宣布没有警长，接着公布死讯。',
        },
      ],
    },
    {
      id: HELD_SILENCE_FIELD,
      label: '竞选中自爆后的禁言',
      description:
        '首夜有人被禁言，但第一天因为竞选警长时有狼自爆而结束，禁言还没有生效。',
      sourceRuleId: '用户确认 2026-12-23',
      relatedRoleId: 'elder',
      defaultValue: 'carried',
      options: [
        {
          value: 'carried',
          label: '顺延一天',
          description: '第二天，两夜被禁言的人都禁言。',
        },
        {
          value: 'void',
          label: '作废',
          description: '第二天只禁言次夜选中的人。',
        },
      ],
    },
    {
      id: HELD_POISON_GUN_FIELD,
      label: '首夜被刀、次夜中毒的枪牌',
      description:
        '首夜被刀的猎人或狼王，因为竞选中有狼自爆而还没有结算，次夜又被毒。同一夜又刀又毒，始终不能开枪。',
      sourceRuleId: '用户确认 2026-12-23',
      relatedRoleId: 'hunter',
      defaultValue: 'blocked',
      options: [
        {
          value: 'blocked',
          label: '不能开枪',
          description: '只要中过毒就不能开枪。',
        },
        {
          value: 'kept',
          label: '可以开枪',
          description: '算首夜被刀死，次夜的毒不影响。',
        },
      ],
    },
    {
      id: DAWN_ORDER_FIELD,
      label: '天亮时的结算顺序',
      description: '天亮时既有人可以开枪、又有炸弹要爆炸，先结算哪一个。',
      sourceRuleId: '双身份规则 11.12',
      relatedRoleId: 'bomb',
      defaultValue: 'shots-first',
      options: [
        {
          value: 'shots-first',
          label: '先开枪',
          description: '开枪结束后，换上来的下牌可能被炸到。',
        },
        {
          value: 'bomb-first',
          label: '先爆炸',
          description: '还在等开枪的玩家没有生效的牌，不会被炸到。',
        },
      ],
    },
    {
      id: BOMB_SKILLS_FIELD,
      label: '被炸死后的死后技能',
      description: '猎人或狼王被炸弹炸死时，还能不能开枪。',
      sourceRuleId: '双身份规则 11.12',
      relatedRoleId: 'bomb',
      defaultValue: 'suppressed',
      options: [
        {
          value: 'suppressed',
          label: '不能发动',
          description: '被炸死的牌失去死后技能。',
        },
        {
          value: 'kept',
          label: '可以发动',
          description: '被炸死后仍然可以开枪。',
        },
      ],
    },
  ],
};
