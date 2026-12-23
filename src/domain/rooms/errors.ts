export const ROOM_ERROR_CODES = [
  'INVALID_REQUEST',
  'INVALID_BOARD',
  'INVALID_NICKNAME',
  'INVALID_SEAT',
  'ROOM_NOT_FOUND',
  'ROOM_FULL',
  'ROOM_NOT_FULL',
  'ROOM_CLOSED',
  'ROSTER_LOCKED',
  'INVALID_PHASE',
  'SEAT_TAKEN',
  'PLAYER_NOT_FOUND',
  'PLAYER_REMOVED',
  'IDENTITY_NOT_READY',
  'INVALID_ACTION',
  'NOT_YOUR_TURN',
  'STEP_CHANGED',
  'ACTION_DONE',
  'ACTION_MISSING',
  'NOTHING_TO_UNDO',
  'SESSION_INVALID',
  'VERSION_CONFLICT',
  'IDEMPOTENCY_KEY_REUSED',
  'DEMO_PLAYERS_DISABLED',
  'TOO_MANY_ATTEMPTS',
  'TOO_MANY_ROOMS',
  'UNAVAILABLE',
] as const;

export type RoomErrorCode = (typeof ROOM_ERROR_CODES)[number];

/** Carries a stable code only. Wording for people belongs to the UI. */
export class RoomError extends Error {
  readonly code: RoomErrorCode;

  constructor(code: RoomErrorCode) {
    super(code);
    this.name = 'RoomError';
    this.code = code;
  }
}

export function isRoomErrorCode(value: unknown): value is RoomErrorCode {
  return ROOM_ERROR_CODES.includes(value as RoomErrorCode);
}
