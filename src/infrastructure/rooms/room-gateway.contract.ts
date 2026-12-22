import { describe, expect, it, vi } from 'vitest';

import type { RoomErrorCode } from '../../domain/rooms/errors';
import type {
  HostRoomView,
  PlayerRoomView,
  RoomGateway,
  RoomUpdate,
} from '../../domain/rooms/gateway';
import { buildDeck } from '../../domain/rooms/dealing';
import { DRAFT_BOARD_SETUP } from '../../domain/rules/draft-board-setup';
import { TEST_BOARD } from '../../test/room-backend';

export interface GatewayHarness {
  /** Every call must behave like a separate phone on the same backend. */
  createDevice(): RoomGateway;
}

async function expectCode(action: Promise<unknown>, code: RoomErrorCode) {
  await expect(action).rejects.toMatchObject({ code });
}

/**
 * Any backend adapter has to pass this suite unchanged. It only uses the public
 * boundary, so the Supabase adapter can be checked against the same behaviour.
 */
export function describeRoomGatewayContract(
  name: string,
  createHarness: () => GatewayHarness,
) {
  async function openRoom(playerCount: number) {
    const harness = createHarness();
    const host = harness.createDevice();
    const { code } = await host.createRoom(TEST_BOARD);
    const players: RoomGateway[] = [];
    for (let index = 1; index <= playerCount; index += 1) {
      const device = harness.createDevice();
      await device.joinRoom({ roomCode: code, nickname: `玩家${index}` });
      players.push(device);
    }
    return { harness, host, players, code };
  }

  async function run(
    host: RoomGateway,
    command: Parameters<RoomGateway['runHostCommand']>[0],
  ): Promise<HostRoomView> {
    const room = await host.resumeHostRoom();
    return host.runHostCommand(command, {
      expectedVersion: room?.version ?? -1,
    });
  }

  async function dealtRoom() {
    const opened = await openRoom(9);
    await run(opened.host, { type: 'lockRoster' });
    await run(opened.host, { type: 'dealRoles' });
    return opened;
  }

  describe(`RoomGateway 契约：${name}`, () => {
    it('建房返回六位房间号，多台设备加入同一房间', async () => {
      const { host, code } = await openRoom(3);
      expect(code).toMatch(/^\d{6}$/);
      const room = await host.resumeHostRoom();
      expect(room?.players.map((player) => player.nickname)).toEqual([
        '玩家1',
        '玩家2',
        '玩家3',
      ]);
    });

    it('后端拒绝没有狼人的板子', async () => {
      const host = createHarness().createDevice();
      await expectCode(
        host.createRoom({ ...TEST_BOARD, roleCounts: { villager: 9 } }),
        'INVALID_BOARD',
      );
    });

    it('错误房间号不能加入', async () => {
      const { harness, code } = await openRoom(0);
      const wrongCode = code === '000000' ? '000001' : '000000';
      await expectCode(
        harness
          .createDevice()
          .joinRoom({ roomCode: wrongCode, nickname: '迷路' }),
        'ROOM_NOT_FOUND',
      );
    });

    it('只有上帝设备能执行上帝命令，知道房间号没有用', async () => {
      const { players } = await openRoom(1);
      const player = players[0] as RoomGateway;
      expect(await player.resumeHostRoom()).toBeNull();
      await expectCode(
        player.runHostCommand({ type: 'closeRoom' }, { expectedVersion: 2 }),
        'SESSION_INVALID',
      );
      await expectCode(player.getAllIdentities(), 'SESSION_INVALID');
    });

    it('玩家选座冲突时被拒绝，空座位可以坐', async () => {
      const { players } = await openRoom(2);
      const player = players[0] as RoomGateway;
      await expectCode(
        player.runPlayerCommand({ type: 'takeSeat', seatNumber: 2 }),
        'SEAT_TAKEN',
      );
      const moved = await player.runPlayerCommand({
        type: 'takeSeat',
        seatNumber: 8,
      });
      expect(moved?.player.seatNumber).toBe(8);
      expect(moved?.occupiedSeats).toEqual([2, 8]);
    });

    it('两人同时抢一个座位，只有一人成功', async () => {
      const { players } = await openRoom(2);
      const results = await Promise.allSettled(
        players.map((player) =>
          player.runPlayerCommand({ type: 'takeSeat', seatNumber: 9 }),
        ),
      );
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
    });

    it('未满员不能锁定；锁定后拒绝加入和换座；解锁后恢复', async () => {
      const { harness, host, players, code } = await openRoom(8);
      await expectCode(run(host, { type: 'lockRoster' }), 'ROOM_NOT_FULL');

      const last = harness.createDevice();
      await last.joinRoom({ roomCode: code, nickname: '最后一位' });
      expect((await run(host, { type: 'lockRoster' })).phase).toBe('locked');

      const player = players[0] as RoomGateway;
      await expectCode(
        player.runPlayerCommand({ type: 'takeSeat', seatNumber: 1 }),
        'ROSTER_LOCKED',
      );
      await expectCode(
        harness.createDevice().joinRoom({ roomCode: code, nickname: '晚到' }),
        'ROSTER_LOCKED',
      );

      expect((await run(host, { type: 'unlockRoster' })).phase).toBe('lobby');
      expect(await last.runPlayerCommand({ type: 'leaveRoom' })).toBeNull();
      expect(await last.resumePlayerRoom()).toBeNull();
      expect((await host.resumeHostRoom())?.players).toHaveLength(8);
    });

    it('发牌数量与板子一致，每人只看到自己的那一张', async () => {
      const { host, players } = await dealtRoom();
      const identities = await host.getAllIdentities();
      const names = new Map(
        DRAFT_BOARD_SETUP.roles.map((role) => [role.id, role.name]),
      );
      expect(identities.map((entry) => entry.roleName).sort()).toEqual(
        buildDeck(TEST_BOARD.roleCounts)
          .map((roleId) => names.get(roleId))
          .sort(),
      );

      for (const player of players) {
        const room = await player.resumePlayerRoom();
        const mine = identities.find(
          (entry) => entry.playerId === room?.player.id,
        );
        expect((await player.getMyIdentity()).name).toBe(mine?.roleName);
      }
    });

    it('发牌前没有身份；发牌后不能解锁', async () => {
      const { host, players } = await openRoom(9);
      await expectCode(
        (players[0] as RoomGateway).getMyIdentity(),
        'IDENTITY_NOT_READY',
      );
      await run(host, { type: 'lockRoster' });
      await run(host, { type: 'dealRoles' });
      await expectCode(run(host, { type: 'unlockRoster' }), 'INVALID_PHASE');
    });

    it('重复提交同一发牌命令不会重新发牌', async () => {
      const { host } = await openRoom(9);
      const locked = await run(host, { type: 'lockRoster' });
      const options = {
        expectedVersion: locked.version,
        idempotencyKey: 'deal-once-key',
      };
      const first = await host.runHostCommand({ type: 'dealRoles' }, options);
      const identities = await host.getAllIdentities();
      const second = await host.runHostCommand({ type: 'dealRoles' }, options);
      expect(second.version).toBe(first.version);
      expect(await host.getAllIdentities()).toEqual(identities);
    });

    it('重复提交加入请求只占一个座位', async () => {
      const { harness, host, code } = await openRoom(0);
      const device = harness.createDevice();
      const input = { roomCode: code, nickname: '手抖' };
      const options = { idempotencyKey: 'join-once-key' };
      const first = await device.joinRoom(input, options);
      const second = await device.joinRoom(input, options);
      expect(second.player.id).toBe(first.player.id);
      expect((await host.resumeHostRoom())?.players).toHaveLength(1);
    });

    it('同一个幂等键不能用于不同命令', async () => {
      const { host, players } = await openRoom(1);
      expect(players).toHaveLength(1);
      const room = await host.resumeHostRoom();
      const options = {
        expectedVersion: room?.version ?? -1,
        idempotencyKey: 'shared-key-1',
      };
      await host.runHostCommand(
        {
          type: 'relocatePlayer',
          playerId: room?.players[0]?.id ?? '',
          seatNumber: 4,
        },
        options,
      );
      await expectCode(
        host.runHostCommand({ type: 'closeRoom' }, options),
        'IDEMPOTENCY_KEY_REUSED',
      );
    });

    it('基于旧版本的上帝命令被拒绝', async () => {
      const { harness, host, code } = await openRoom(1);
      const stale = await host.resumeHostRoom();
      await harness
        .createDevice()
        .joinRoom({ roomCode: code, nickname: '新来的' });
      await expectCode(
        host.runHostCommand(
          {
            type: 'removePlayer',
            playerId: stale?.players[0]?.id ?? '',
          },
          { expectedVersion: stale?.version ?? -1 },
        ),
        'VERSION_CONFLICT',
      );
    });

    it('订阅会收到变化；被移除的玩家收到结束原因', async () => {
      const { host, players } = await openRoom(2);
      const player = players[0] as RoomGateway;
      const updates: RoomUpdate<PlayerRoomView>[] = [];
      const stop = player.watchPlayerRoom((update) => updates.push(update));
      await vi.waitFor(() => expect(updates).toHaveLength(1));

      const room = await host.resumeHostRoom();
      await run(host, {
        type: 'removePlayer',
        playerId: room?.players[1]?.id ?? '',
      });
      await vi.waitFor(() =>
        expect(updates.at(-1)).toMatchObject({
          type: 'view',
          view: { joinedCount: 1 },
        }),
      );

      await run(host, {
        type: 'removePlayer',
        playerId: room?.players[0]?.id ?? '',
      });
      await vi.waitFor(() =>
        expect(updates.at(-1)).toEqual({
          type: 'ended',
          reason: 'PLAYER_REMOVED',
        }),
      );
      expect(await player.resumePlayerRoom()).toBeNull();
      stop();
    });

    it('房间关闭后所有人都不能再读取', async () => {
      const { host, players } = await dealtRoom();
      const player = players[0] as RoomGateway;
      expect((await run(host, { type: 'closeRoom' })).phase).toBe('closed');
      await expectCode(player.getMyIdentity(), 'ROOM_CLOSED');
      expect(await host.resumeHostRoom()).toBeNull();
    });
  });
}
