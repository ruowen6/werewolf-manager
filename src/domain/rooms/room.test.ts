import { describe, expect, it } from 'vitest';

import { TEST_BOARD } from '../../test/room-backend';
import { DRAFT_BOARD_SETUP } from '../rules/draft-board-setup';
import { findBoardProblem, type SingleBoardConfiguration } from './board';
import { buildDeck, shuffle, type RandomSource } from './dealing';
import type { RoomErrorCode } from './errors';
import {
  addPlayer,
  closeRoom,
  dealRoles,
  lockRoster,
  openRoom,
  relocatePlayer,
  removePlayer,
  takeSeat,
  unlockRoster,
  type RoomState,
} from './room';
import { toHostRoomView, toPlayerRoomView, toPrivateIdentity } from './views';

/** Small deterministic generator; only for tests. */
function seededRandom(seed: number): RandomSource {
  let state = seed;
  return {
    integer(maxExclusive) {
      state = (state * 48271) % 2147483647;
      return state % maxExclusive;
    },
  };
}

function board(
  patch: Partial<SingleBoardConfiguration>,
): SingleBoardConfiguration {
  return { ...TEST_BOARD, ...patch };
}

function roomWith(playerCount: number): RoomState {
  return Array.from({ length: playerCount }, (_, index) => index + 1).reduce(
    (room, number) =>
      addPlayer(room, { id: `p${number}`, nickname: `玩家${number}` }),
    openRoom({
      id: 'room',
      code: '012345',
      board: TEST_BOARD,
      expiresAt: 1,
    }),
  );
}

function rolesOf(room: RoomState): Record<string, string> {
  if (room.deal?.mode !== 'single') throw new Error('not dealt');
  return { ...room.deal.roles };
}

function seatsOf(room: RoomState): Record<string, number> {
  return Object.fromEntries(
    room.players.map((player) => [player.id, player.seatNumber]),
  );
}

function expectCode(action: () => unknown, code: RoomErrorCode) {
  expect(action).toThrowError(expect.objectContaining({ code }));
}

describe('板子校验', () => {
  it('接受默认板子，也允许同一神职重复', () => {
    expect(findBoardProblem(TEST_BOARD, DRAFT_BOARD_SETUP)).toBeNull();
    expect(
      findBoardProblem(
        board({ roleCounts: { hunter: 8, wolf: 1 } }),
        DRAFT_BOARD_SETUP,
      ),
    ).toBeNull();
  });

  it.each([
    [{ playerCount: 6 }, 'PLAYER_COUNT_OUT_OF_RANGE'],
    [{ playerCount: 14 }, 'PLAYER_COUNT_OUT_OF_RANGE'],
    [{ playerCount: 10 }, 'ROLE_TOTAL_MISMATCH'],
    [{ roleCounts: { villager: 9 } }, 'NO_WEREWOLF'],
    [{ roleCounts: { knight: 9 } }, 'UNKNOWN_ROLE'],
    [{ roleCounts: { villager: 10, wolf: -1 } }, 'INVALID_ROLE_COUNT'],
    [{ ruleSelections: {} }, 'INVALID_RULE_SELECTION'],
  ] as const)('拒绝不合法的板子 %#', (patch, problem) => {
    expect(findBoardProblem(board(patch), DRAFT_BOARD_SETUP)).toBe(problem);
  });

  it('只有狼王也算有狼人', () => {
    expect(
      findBoardProblem(
        board({ roleCounts: { villager: 8, 'wolf-king': 1 } }),
        DRAFT_BOARD_SETUP,
      ),
    ).toBeNull();
  });
});

describe('名单与座位', () => {
  it('新玩家坐到最小的空座位，满员后拒绝加入', () => {
    const room = removePlayer(roomWith(3), 'p2');
    const rejoined = addPlayer(room, { id: 'p4', nickname: '玩家1' });
    expect(seatsOf(rejoined)).toEqual({ p1: 1, p3: 3, p4: 2 });
    expectCode(
      () => addPlayer(roomWith(9), { id: 'p10', nickname: '晚到' }),
      'ROOM_FULL',
    );
  });

  it('拒绝空昵称、过长昵称和控制字符', () => {
    for (const nickname of ['  ', '一二三四五六七八九十一二三', '甲\u0000乙']) {
      expectCode(
        () => addPlayer(roomWith(0), { id: 'p', nickname }),
        'INVALID_NICKNAME',
      );
    }
  });

  it('玩家只能换到空座位', () => {
    expect(seatsOf(takeSeat(roomWith(3), 'p1', 7)).p1).toBe(7);
    expectCode(() => takeSeat(roomWith(3), 'p1', 2), 'SEAT_TAKEN');
    expectCode(() => takeSeat(roomWith(3), 'p1', 10), 'INVALID_SEAT');
  });

  it('上帝移到空座位时不影响其他人', () => {
    expect(seatsOf(relocatePlayer(roomWith(3), 'p1', 5))).toEqual({
      p1: 5,
      p2: 2,
      p3: 3,
    });
  });

  it('上帝移到有人的座位时按列表重新排序', () => {
    expect(seatsOf(relocatePlayer(roomWith(3), 'p1', 3))).toEqual({
      p1: 3,
      p2: 1,
      p3: 2,
    });
  });

  it('未满员不能锁定；锁定后不能改名单，解锁后可以', () => {
    expectCode(() => lockRoster(roomWith(8)), 'ROOM_NOT_FULL');

    const locked = lockRoster(roomWith(9));
    expectCode(() => takeSeat(locked, 'p1', 1), 'ROSTER_LOCKED');
    expectCode(() => relocatePlayer(locked, 'p1', 2), 'ROSTER_LOCKED');
    expectCode(() => removePlayer(locked, 'p1'), 'ROSTER_LOCKED');

    const unlocked = unlockRoster(locked);
    expect(removePlayer(unlocked, 'p1').players).toHaveLength(8);
  });

  it('每次改变都会增加版本号', () => {
    const room = roomWith(9);
    expect(lockRoster(room).version).toBe(room.version + 1);
  });
});

describe('发牌', () => {
  it('发出的牌与板子完全一致，每人一张', () => {
    const dealt = dealRoles(lockRoster(roomWith(9)), seededRandom(7));
    expect(Object.keys(rolesOf(dealt))).toHaveLength(9);
    expect(Object.values(rolesOf(dealt)).sort()).toEqual(
      buildDeck(TEST_BOARD.roleCounts).sort(),
    );
  });

  it('相同随机源可以重现，不同随机源结果不同', () => {
    const locked = lockRoster(roomWith(9));
    expect(dealRoles(locked, seededRandom(7)).deal).toEqual(
      dealRoles(locked, seededRandom(7)).deal,
    );
    expect(dealRoles(locked, seededRandom(7)).deal).not.toEqual(
      dealRoles(locked, seededRandom(99)).deal,
    );
  });

  it('必须先锁定；发牌后不能解锁或再次发牌', () => {
    expectCode(() => dealRoles(roomWith(9), seededRandom(1)), 'INVALID_PHASE');
    const dealt = dealRoles(lockRoster(roomWith(9)), seededRandom(1));
    expectCode(() => unlockRoster(dealt), 'INVALID_PHASE');
    expectCode(() => dealRoles(dealt, seededRandom(2)), 'INVALID_PHASE');
  });

  it('洗牌取遍所有排列，且不修改原数组', () => {
    const source = ['a', 'b', 'c'];
    const orders = new Set<string>();
    for (const first of [0, 1, 2]) {
      for (const second of [0, 1]) {
        const picks = [first, second];
        orders.add(
          shuffle(source, { integer: () => picks.shift() ?? 0 }).join(''),
        );
      }
    }
    expect(orders.size).toBe(6);
    expect(source).toEqual(['a', 'b', 'c']);
  });

  it('关闭房间会丢弃身份', () => {
    const dealt = dealRoles(lockRoster(roomWith(9)), seededRandom(1));
    expect(closeRoom(dealt).deal).toBeNull();
  });
});

describe('视图隔离', () => {
  const dealt = dealRoles(lockRoster(roomWith(9)), seededRandom(5));
  const roleWords = DRAFT_BOARD_SETUP.roles.flatMap((role) => [
    role.name,
    `"${role.id}"`,
  ]);

  it('玩家视图不含任何身份、他人昵称或他人 ID', () => {
    const view = JSON.stringify(toPlayerRoomView(dealt, 'p1'));
    for (const word of roleWords) expect(view).not.toContain(word);
    for (const other of ['p2', '玩家2', 'p9', '玩家9']) {
      expect(view).not.toContain(other);
    }
  });

  it('上帝的常驻视图不含玩家与身份的对应关系', () => {
    const view = toHostRoomView(dealt, DRAFT_BOARD_SETUP, {
      demoPlayersEnabled: false,
    });
    const players = JSON.stringify(view.players);
    for (const word of roleWords) expect(players).not.toContain(word);
    expect(view).not.toHaveProperty('deal');
  });

  it('玩家只能得到自己的身份', () => {
    const identity = toPrivateIdentity(dealt, 'p1', DRAFT_BOARD_SETUP);
    const role = DRAFT_BOARD_SETUP.roles.find(
      (candidate) => candidate.id === rolesOf(dealt).p1,
    );
    expect(identity).toMatchObject({ mode: 'single', name: role?.name });
  });

  it('发牌前没有身份可看', () => {
    expectCode(
      () => toPrivateIdentity(roomWith(9), 'p1', DRAFT_BOARD_SETUP),
      'IDENTITY_NOT_READY',
    );
  });
});
