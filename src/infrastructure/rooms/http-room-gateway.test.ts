import { describe, expect, it, vi } from 'vitest';

import {
  FAILED_LOOKUP_WINDOW_MS,
  MAX_FAILED_LOOKUPS,
  ROOM_LIFETIME_MS,
} from '../../application/room-service';
import { createTestBackend, TEST_BOARD } from '../../test/room-backend';
import { describeRoomGatewayContract } from './room-gateway.contract';
import { createMemorySessionStore } from './session-store';

describeRoomGatewayContract('HTTP 房间服务', () => createTestBackend());

describe('HTTP 房间服务', () => {
  it('响应丢失后自动重试，房间只创建一次', async () => {
    const backend = createTestBackend();
    let calls = 0;
    const host = backend.createDevice({
      send: async (request, deliver) => {
        const response = await deliver(request);
        calls += 1;
        if (calls === 1) throw new TypeError('connection lost');
        return response;
      },
    });
    const room = await host.createRoom(TEST_BOARD);
    expect(calls).toBe(2);
    expect((await host.resumeHostRoom())?.code).toBe(room.code);
  });

  it('断线时通知一次，恢复后继续同步', async () => {
    const backend = createTestBackend();
    let isOnline = true;
    const host = backend.createDevice({
      send: (request, deliver) =>
        isOnline ? deliver(request) : Promise.reject(new TypeError('offline')),
    });
    await host.createRoom(TEST_BOARD);

    const events: string[] = [];
    const stop = host.watchHostRoom((update) =>
      events.push(update.type === 'connection' ? update.status : update.type),
    );
    await vi.waitFor(() => expect(events).toEqual(['view']));
    isOnline = false;
    await vi.waitFor(() => expect(events).toEqual(['view', 'offline']));
    isOnline = true;
    await vi.waitFor(() =>
      expect(events).toEqual(['view', 'offline', 'online']),
    );
    stop();
  });

  it('凭证保存在设备上，刷新后回到原房间', async () => {
    const backend = createTestBackend();
    const sessions = createMemorySessionStore();
    const room = await backend
      .createDevice({ sessions })
      .createRoom(TEST_BOARD);
    const afterRefresh = backend.createDevice({ sessions });
    expect((await afterRefresh.resumeHostRoom())?.code).toBe(room.code);
  });

  it('24 小时后拒绝继续访问', async () => {
    const backend = createTestBackend();
    const host = backend.createDevice();
    await host.createRoom(TEST_BOARD);
    backend.advanceClock(ROOM_LIFETIME_MS);
    expect(await host.resumeHostRoom()).toBeNull();
  });

  it('限制连续猜测房间号，时间窗口过后恢复', async () => {
    const backend = createTestBackend();
    const { code } = await backend.createDevice().createRoom(TEST_BOARD);
    const guesser = backend.createDevice();
    const wrongCode = code === '000000' ? '000001' : '000000';
    for (let index = 0; index < MAX_FAILED_LOOKUPS; index += 1) {
      await expect(
        guesser.joinRoom({ roomCode: wrongCode, nickname: '猜' }),
      ).rejects.toMatchObject({ code: 'ROOM_NOT_FOUND' });
    }
    await expect(
      guesser.joinRoom({ roomCode: code, nickname: '猜' }),
    ).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });

    backend.advanceClock(FAILED_LOOKUP_WINDOW_MS);
    await expect(
      guesser.joinRoom({ roomCode: code, nickname: '猜' }),
    ).resolves.toMatchObject({ code });
  });

  it('演示玩家默认关闭，开启后补满空位', async () => {
    const fill = async (demoPlayers: boolean) => {
      const host = createTestBackend({ demoPlayers }).createDevice();
      const room = await host.createRoom(TEST_BOARD);
      return host.runHostCommand(
        { type: 'fillDemoPlayers' },
        { expectedVersion: room.version },
      );
    };
    await expect(fill(false)).rejects.toMatchObject({
      code: 'DEMO_PLAYERS_DISABLED',
    });
    expect((await fill(true)).players).toHaveLength(9);
  });

  it('接口拒绝多余字段，错误响应只含代码', async () => {
    const responses: Response[] = [];
    const device = createTestBackend().createDevice({
      send: async (request, deliver) => {
        const tampered = new Request(request.url, {
          method: request.method,
          headers: request.headers,
          body: JSON.stringify({
            ...((await request.json()) as object),
            role: 'host',
          }),
        });
        const response = await deliver(tampered);
        responses.push(response.clone());
        return response;
      },
    });
    await expect(
      device.joinRoom({ roomCode: '123456', nickname: '甲' }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await responses[0]?.json()).toEqual({
      error: { code: 'INVALID_REQUEST' },
    });
  });
});
