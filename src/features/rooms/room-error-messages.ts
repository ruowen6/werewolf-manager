import { RoomError, type RoomErrorCode } from '../../domain/rooms/errors';

const MESSAGES: Record<RoomErrorCode, string> = {
  INVALID_REQUEST: '这次操作没有被识别，请刷新页面后重试。',
  INVALID_BOARD: '板子不符合要求，请检查人数、身份牌和狼人数量。',
  INVALID_NICKNAME: '昵称需要 1 到 12 个字符。',
  INVALID_SEAT: '没有这个座位号。',
  ROOM_NOT_FOUND: '没有找到这个房间，请核对房间号。',
  ROOM_FULL: '房间已经满员。',
  ROOM_NOT_FULL: '人数还没有到齐，暂时不能锁定。',
  ROOM_CLOSED: '上帝已经解散了这个房间。',
  ROSTER_LOCKED: '上帝已经锁定名单，现在不能加入或换座。',
  INVALID_PHASE: '房间状态已经变化，不能再执行这一步。',
  SEAT_TAKEN: '这个座位已经有人了，请选其他空座位。',
  PLAYER_NOT_FOUND: '这位玩家已经不在房间里。',
  PLAYER_REMOVED: '上帝已将你移出房间。',
  IDENTITY_NOT_READY: '上帝还没有发牌。',
  INVALID_ACTION: '现在不能这样选择，请换一个。',
  NOT_YOUR_TURN: '现在没有轮到你。',
  STEP_CHANGED: '上帝已经进入下一个环节，你刚才的选择没有记录。',
  ACTION_DONE: '这个环节已经有结果，需要更改请告诉上帝。',
  ACTION_MISSING: '这个环节还没有结果。',
  NOTHING_TO_UNDO: '没有可以撤销的操作。',
  SESSION_INVALID: '房间已经失效：可能超过 24 小时，或房间服务重启过。',
  VERSION_CONFLICT: '刚刚有新的变化，已更新到最新，请再确认一次。',
  IDEMPOTENCY_KEY_REUSED: '这次操作没有被识别，请再试一次。',
  DEMO_PLAYERS_DISABLED: '当前服务没有开启演示玩家。',
  TOO_MANY_ATTEMPTS: '房间号连续输错太多次，请一分钟后再试。',
  TOO_MANY_ROOMS: '房间服务已满，请稍后再试。',
  UNAVAILABLE: '连接不上房间服务，请检查网络后重试。',
};

export function getErrorCode(error: unknown): RoomErrorCode {
  return error instanceof RoomError ? error.code : 'UNAVAILABLE';
}

export function getErrorMessage(error: unknown): string {
  return MESSAGES[getErrorCode(error)];
}

export function getMessageForCode(code: RoomErrorCode): string {
  return MESSAGES[code];
}
