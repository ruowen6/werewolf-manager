import { describe, expect, it, vi } from 'vitest';

import type { RoomErrorCode } from '../../domain/rooms/errors';
import type { DayStep, ElectionStep } from '../../domain/dual/game';
import type {
  HostCommand,
  HostGameView,
  HostRoomView,
  HostHandEntry,
  HostIdentityEntry,
  PlayerRoomView,
  PrivateHand,
  RoomGateway,
  RoomUpdate,
} from '../../domain/rooms/gateway';
import { buildDeck } from '../../domain/rooms/dealing';
import { DRAFT_BOARD_SETUP } from '../../domain/rules/draft-board-setup';
import { FIRST_DUAL_BOARD } from '../../domain/dual/first-board';
import type { BoardConfiguration } from '../../domain/rooms/board';
import {
  toBallotCommand,
  toCandidacyCommand,
  toPlayerBallot,
} from '../../test/seat-choices';
import {
  TEST_BOARD,
  TEST_DUAL_BOARD,
  TEST_SHERIFF_BOARD,
} from '../../test/room-backend';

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
  async function openRoom(
    playerCount: number,
    board: BoardConfiguration = TEST_BOARD,
  ) {
    const harness = createHarness();
    const host = harness.createDevice();
    const { code } = await host.createRoom(board);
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

  async function singleIdentities(
    host: RoomGateway,
  ): Promise<readonly HostIdentityEntry[]> {
    const identities = await host.getAllIdentities();
    if (identities.mode !== 'single') throw new Error('wrong mode');
    return identities.entries;
  }

  async function dealtDualRoom(board: BoardConfiguration = TEST_DUAL_BOARD) {
    const opened = await openRoom(6, board);
    await run(opened.host, { type: 'lockRoster' });
    await run(opened.host, { type: 'dealRoles' });
    return opened;
  }

  async function handOf(player: RoomGateway): Promise<PrivateHand> {
    const identity = await player.getMyIdentity();
    if (identity.mode !== 'dual') throw new Error('wrong mode');
    return identity;
  }

  async function hostHands(
    host: RoomGateway,
  ): Promise<readonly HostHandEntry[]> {
    const identities = await host.getAllIdentities();
    if (identities.mode !== 'dual') throw new Error('wrong mode');
    return identities.entries;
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
      const identities = await singleIdentities(host);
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
        expect(await player.getMyIdentity()).toMatchObject({
          name: mine?.roleName,
        });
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

    it('双身份：1 号留给上帝，六位玩家坐 2 到 7 号', async () => {
      const { harness, host, players, code } = await openRoom(
        6,
        TEST_DUAL_BOARD,
      );
      const room = await host.resumeHostRoom();
      expect(room?.players.map((player) => player.seatNumber)).toEqual([
        2, 3, 4, 5, 6, 7,
      ]);
      await expectCode(
        harness.createDevice().joinRoom({ roomCode: code, nickname: '晚到' }),
        'ROOM_FULL',
      );
      await expectCode(
        (players[0] as RoomGateway).runPlayerCommand({
          type: 'takeSeat',
          seatNumber: 1,
        }),
        'INVALID_SEAT',
      );
    });

    it('双身份：上帝一张、每人两张，合起来正好是整副牌', async () => {
      const { host, players } = await dealtDualRoom();
      const identities = await host.getAllIdentities();
      if (identities.mode !== 'dual') throw new Error('wrong mode');
      const dealt = [
        identities.hostCard.name,
        ...identities.entries.flatMap((entry) => [
          entry.upper.name,
          entry.lower.name,
        ]),
      ];
      expect(dealt.sort()).toEqual(
        FIRST_DUAL_BOARD.roles.map((role) => role.name).sort(),
      );

      for (const player of players) {
        const room = await player.resumePlayerRoom();
        const mine = identities.entries.find(
          (entry) => entry.playerId === room?.player.id,
        );
        const hand = await handOf(player);
        expect(hand.cards.map((card) => card.name)).toEqual([
          mine?.upper.name,
          mine?.lower.name,
        ]);
      }
    });

    it('双身份：玩家决定上下牌，全员确认后不能再改', async () => {
      const { host, players } = await dealtDualRoom();
      const [first, ...others] = players as [RoomGateway, ...RoomGateway[]];
      const before = await handOf(first);

      const confirmed = await first.runPlayerCommand({
        type: 'confirmHand',
        upperIndex: 1,
      });
      expect(confirmed).toMatchObject({
        phase: 'dealt',
        hasConfirmedHand: true,
        confirmedCount: 1,
      });
      const room = await first.resumePlayerRoom();
      const mine = (await hostHands(host)).find(
        (entry) => entry.playerId === room?.player.id,
      );
      expect(mine?.upper.name).toBe(before.cards[1].name);
      expect(mine?.lower.name).toBe(before.cards[0].name);

      const reopened = await first.runPlayerCommand({ type: 'reopenHand' });
      expect(reopened?.hasConfirmedHand).toBe(false);
      await first.runPlayerCommand({ type: 'confirmHand', upperIndex: 0 });

      for (const player of others) {
        await player.runPlayerCommand({ type: 'confirmHand', upperIndex: 0 });
      }
      expect((await host.resumeHostRoom())?.phase).toBe('arranged');
      await expectCode(
        first.runPlayerCommand({ type: 'reopenHand' }),
        'INVALID_PHASE',
      );
      await expectCode(
        first.runPlayerCommand({ type: 'confirmHand', upperIndex: 1 }),
        'INVALID_PHASE',
      );
    });

    it('双身份：只有金宝宝在确认之后收到提示，别人看不出变化', async () => {
      const { host, players } = await dealtDualRoom();
      const goldIds = new Set(
        (await hostHands(host))
          .filter((entry) => entry.isGoldBaby)
          .map((entry) => entry.playerId),
      );
      expect(goldIds.size).toBeGreaterThanOrEqual(1);
      expect(goldIds.size).toBeLessThanOrEqual(2);

      for (const player of players) {
        const id = (await player.resumePlayerRoom())?.player.id ?? '';
        expect((await handOf(player)).goldBabyNotice).toBe('none');
        await player.runPlayerCommand({ type: 'confirmHand', upperIndex: 0 });
        expect((await handOf(player)).goldBabyNotice).toBe(
          goldIds.has(id) ? 'pending' : 'none',
        );

        const viewBefore = await (players[0] as RoomGateway).resumePlayerRoom();
        if (goldIds.has(id)) {
          await player.runPlayerCommand({ type: 'acknowledgeGoldBaby' });
          expect((await handOf(player)).goldBabyNotice).toBe('acknowledged');
        } else {
          await expectCode(
            player.runPlayerCommand({ type: 'acknowledgeGoldBaby' }),
            'INVALID_PHASE',
          );
        }
        // Not even the version moves, or it would give the gold baby away.
        expect(await (players[0] as RoomGateway).resumePlayerRoom()).toEqual(
          viewBefore,
        );
      }
    });

    it('双身份：玩家的房间信息里没有任何牌，也不提金宝宝', async () => {
      const { players } = await dealtDualRoom();
      const view = JSON.stringify(
        await (players[0] as RoomGateway).resumePlayerRoom(),
      );
      for (const role of FIRST_DUAL_BOARD.roles) {
        expect(view).not.toContain(role.name);
        expect(view).not.toContain(`"${role.id}"`);
      }
      expect(view.toLowerCase()).not.toContain('gold');
      expect(view).not.toContain('玩家2');
    });

    it('双身份的操作不能用在单身份房间', async () => {
      const { players } = await dealtRoom();
      await expectCode(
        (players[0] as RoomGateway).runPlayerCommand({
          type: 'confirmHand',
          upperIndex: 0,
        }),
        'IDENTITY_NOT_READY',
      );
    });

    async function playingRoom(board: BoardConfiguration = TEST_DUAL_BOARD) {
      const opened = await dealtDualRoom(board);
      for (const player of opened.players) {
        await player.runPlayerCommand({ type: 'confirmHand', upperIndex: 0 });
      }
      await run(opened.host, { type: 'startGame' });
      return opened;
    }

    /** Brings the game to a step; everybody before it passes. */
    async function goToStep(host: RoomGateway, stepId: string) {
      for (;;) {
        const game = await host.getHostGame();
        const step = game.steps[game.stepIndex];
        if (!step) throw new Error(`step ${stepId} not reached`);
        if (step.id === stepId) return step;
        await run(host, {
          type: 'advanceNight',
          stepId: step.id,
          passIfMissing: true,
        });
      }
    }

    it('夜间：轮到谁，只有谁的设备能看到并行动', async () => {
      // Seats differ per deal, so look for one where a player has the elder up.
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const { host, players } = await playingRoom();
        const step = await goToStep(host, 'elder');
        const seat = step.actors[0]?.seat;
        if (seat === undefined || seat === 1) continue;

        const actor = players[seat - 2] as RoomGateway;
        const other = players[seat === 2 ? 1 : 0] as RoomGateway;
        expect((await actor.resumePlayerRoom())?.game?.turn).toBe('open');
        expect((await actor.getMyTurn())?.cardName).toBe('禁言长老');
        expect((await other.resumePlayerRoom())?.game?.turn).toBe('none');
        expect(await other.getMyTurn()).toBeNull();
        await expectCode(
          other.runPlayerCommand({
            type: 'submitNightAction',
            stepId: 'elder',
            action: { kind: 'target', seat: 1 },
          }),
          'NOT_YOUR_TURN',
        );

        // The others must not notice that somebody has just acted.
        const before = await other.resumePlayerRoom();
        const acted = await actor.runPlayerCommand({
          type: 'submitNightAction',
          stepId: 'elder',
          action: { kind: 'target', seat: 1 },
        });
        expect(acted?.game?.turn).toBe('done');
        expect(await other.resumePlayerRoom()).toEqual(before);

        const game = await host.getHostGame();
        expect(game.steps[game.stepIndex]).toMatchObject({
          action: { kind: 'target', seat: 1 },
          by: 'player',
        });
        return;
      }
      throw new Error('the elder never lay on top');
    });

    it('夜间：角色能不能行动，别人的画面完全一样', async () => {
      const screens = new Map<string, Set<string>>();
      const absences = new Set<string>();
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const { host, players } = await playingRoom();
        for (const stepId of ['witch', 'hunter-status'] as const) {
          const step = await goToStep(host, stepId);
          absences.add(`${stepId}:${step.absence}`);
          for (const [index, player] of players.entries()) {
            if (step.actors.some((actor) => actor.seat === index + 2)) continue;
            const view = await player.resumePlayerRoom();
            const seen = screens.get(stepId) ?? new Set<string>();
            seen.add(JSON.stringify(view?.game));
            screens.set(stepId, seen);
          }
        }
      }
      expect(absences.size).toBeGreaterThan(2);
      expect([...screens.values()].map((seen) => seen.size)).toEqual([1, 1]);
    });

    it('夜间：玩家不能读取上帝的数据', async () => {
      const { players } = await playingRoom();
      await expectCode(
        (players[0] as RoomGateway).getHostGame(),
        'SESSION_INVALID',
      );
    });

    it('夜间：结算结果只有上帝看得到，公布后才同步给玩家', async () => {
      const { host, players } = await playingRoom();
      const player = players[0] as RoomGateway;
      const wolves = await goToStep(host, 'wolf-team');
      if (wolves.actors.length > 0) {
        await run(host, {
          type: 'setNightAction',
          stepId: 'wolf-team',
          action: { kind: 'target', seat: 2 },
        });
      }
      for (;;) {
        const game = await host.getHostGame();
        const step = game.steps[game.stepIndex];
        if (!step) break;
        await run(host, {
          type: 'advanceNight',
          stepId: step.id,
          passIfMissing: true,
        });
      }
      await run(host, { type: 'settleNight' });
      const expected = wolves.actors.length > 0 ? [2] : [];
      expect((await host.getHostGame()).settlement?.deaths).toHaveLength(
        expected.length,
      );
      expect(await player.resumePlayerRoom()).toMatchObject({
        game: { stage: 'settling', news: [] },
      });
      expect((await handOf(player)).statuses).toEqual(['active', 'dormant']);

      await run(host, { type: 'closeSettlement' });
      expect(await player.resumePlayerRoom()).toMatchObject({
        game: {
          stage: 'dawn',
          news: [{ type: 'night', deadSeats: expected }],
        },
      });
    });

    it('夜间：上帝可以撤销上一步操作', async () => {
      const { host } = await playingRoom();
      await expectCode(run(host, { type: 'undoGame' }), 'NOTHING_TO_UNDO');
      const before = await host.getHostGame();
      await run(host, {
        type: 'correctCard',
        cardKey: '2:upper',
        roleId:
          before.cards.find((card) => card.key === '2:upper')?.roleId ?? '',
        status: 'dead',
        allowsSkill: false,
      });
      expect((await host.getHostGame()).canUndo).toBe(true);
      await run(host, { type: 'undoGame' });
      // Undoing is a change as well, so the version still goes up.
      expect(await host.getHostGame()).toEqual({
        ...before,
        version: before.version + 2,
      });
    });

    /** Goes through the night without any choice, up to the first speeches. */
    async function votingRoom() {
      const opened = await playingRoom();
      await goToEndOfNight(opened.host);
      await run(opened.host, { type: 'settleNight' });
      await run(opened.host, { type: 'closeSettlement' });
      for (const step of ['dawn', 'speeches'] as const) {
        await run(opened.host, {
          type: 'continueDay',
          step,
          passIfMissing: false,
        });
      }
      return opened;
    }

    async function goToEndOfNight(host: RoomGateway) {
      for (;;) {
        const game = await host.getHostGame();
        const step = game.steps[game.stepIndex];
        if (!step) return;
        await run(host, {
          type: 'advanceNight',
          stepId: step.id,
          passIfMissing: true,
        });
      }
    }

    it('投票：每人投自己的票，计票前别人只知道投了几张', async () => {
      const { host, players } = await votingRoom();
      const [first, second] = players as [RoomGateway, RoomGateway];
      const voted = await first.runPlayerCommand(
        await toPlayerBallot(first, 5),
      );
      expect(voted?.game?.vote).toMatchObject({
        hasVoted: true,
        ownTarget: 5,
        votedCount: 1,
        voterCount: 6,
      });
      const seen = (await second.resumePlayerRoom())?.game;
      expect(seen?.vote).toMatchObject({ hasVoted: false, votedCount: 1 });
      expect(seen?.news.some((item) => item.type === 'vote')).toBe(false);
      expect((await host.getHostGame()).vote?.ballots).toEqual({ 2: 5 });

      await expectCode(
        run(host, { type: 'continueDay', step: 'vote', passIfMissing: false }),
        'ACTION_MISSING',
      );
      await run(host, toBallotCommand(await host.getHostGame(), 3, 5));
      await run(host, {
        type: 'continueDay',
        step: 'vote',
        passIfMissing: true,
      });
      expect((await second.resumePlayerRoom())?.game).toMatchObject({
        stage: 'vote-result',
        news: [
          { type: 'night' },
          {
            type: 'vote',
            record: {
              totals: [{ seat: 5, votes: 2, voterSeats: [2, 3] }],
              abstainedSeats: [4, 5, 6, 7],
            },
          },
        ],
      });
    });

    it('白天：等待死后技能时，别人的画面没有任何变化', async () => {
      const seen = new Set<string>();
      for (let attempt = 0; attempt < 80 && seen.size < 2; attempt += 1) {
        const { host, players } = await votingRoom();
        const game = await host.getHostGame();
        const gun = game.cards.find(
          (card) =>
            card.slot === 'upper' &&
            card.status === 'active' &&
            ['hunter', 'wolf_king'].includes(card.roleId),
        );
        const plain = game.cards.find(
          (card) => card.slot === 'upper' && card.roleId === 'elder',
        );
        const target = seen.has('gun') ? plain : gun;
        if (!target || game.victory.good || game.victory.wolf) continue;

        await run(
          host,
          toBallotCommand(
            await host.getHostGame(),
            target.seat === 7 ? 6 : 7,
            target.seat,
          ),
        );
        await run(host, {
          type: 'continueDay',
          step: 'vote',
          passIfMissing: true,
        });
        const watcher = players[target.seat === 2 ? 1 : 0] as RoomGateway;
        const before = await watcher.resumePlayerRoom();
        if (before?.game?.turn !== 'none') continue;
        await run(host, {
          type: 'continueDay',
          step: 'vote-result',
          passIfMissing: true,
        });
        const after = await host.getHostGame();
        if (after.settlement?.candidate) continue;
        expect(after.stage).toBe(target === gun ? 'shooting' : 'settling');
        expect(await watcher.resumePlayerRoom()).toEqual(before);
        await expectCode(
          watcher.runPlayerCommand({ type: 'submitShot', targetSeat: null }),
          'NOT_YOUR_TURN',
        );
        if (target === gun) {
          const shooter = players[target.seat - 2] as RoomGateway;
          expect(await shooter.getMyTurn()).toMatchObject({ kind: 'shot' });
        }
        seen.add(target === gun ? 'gun' : 'plain');
      }
      expect([...seen].sort()).toEqual(['gun', 'plain']);
    });

    /** Ends the first night. The wolves have attacked, if any are awake. */
    async function electionRoom(
      isWanted: (game: HostGameView) => boolean,
      attackedSeat: number,
    ) {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const opened = await playingRoom(TEST_SHERIFF_BOARD);
        const game = await opened.host.getHostGame();
        const hasWolf = game.cards.some(
          (card) =>
            card.status === 'active' &&
            ['wolf', 'wolf_king'].includes(card.roleId),
        );
        if (!hasWolf || !isWanted(game)) continue;
        await goToStep(opened.host, 'wolf-team');
        await run(opened.host, {
          type: 'setNightAction',
          stepId: 'wolf-team',
          action: { kind: 'target', seat: attackedSeat },
        });
        await goToEndOfNight(opened.host);
        await run(opened.host, { type: 'settleNight' });
        return opened;
      }
      throw new Error('no suitable deal');
    }

    const upperSeatOf = (game: HostGameView, roleId: string) =>
      game.cards.find((card) => card.roleId === roleId && card.slot === 'upper')
        ?.seat ?? 0;

    const continueElection = (
      host: RoomGateway,
      step: ElectionStep,
      passIfMissing = true,
    ) => run(host, { type: 'continueElection', step, passIfMissing });

    /** Everything a player's device receives, except for its own numbering. */
    async function receivedBy(player: RoomGateway) {
      const room = await player.resumePlayerRoom();
      return {
        game: room?.game,
        turn: await player.getMyTurn(),
        hand: await handOf(player),
      };
    }

    it('警长竞选：任何人都看不出第一夜死了谁，包括将要死亡的人', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      const withAttack = await Promise.all(players.map(receivedBy));
      expect((await host.getHostGame()).heldNightRounds).toEqual([1]);

      // The same night again, now without a victim.
      await run(host, { type: 'undoGame' });
      await run(host, {
        type: 'setNightAction',
        stepId: 'wolf-team',
        action: { kind: 'target', seat: null },
      });
      await goToEndOfNight(host);
      await run(host, { type: 'settleNight' });
      const withoutAttack = await Promise.all(players.map(receivedBy));
      expect(withAttack).toEqual(withoutAttack);
      expect(withAttack[1]?.game).toMatchObject({
        stage: 'election-sign-up',
        news: [],
      });
      expect(withAttack[1]?.hand.statuses).toEqual(['active', 'dormant']);
    });

    it('警长竞选：上警结束前只知道几个人选了；首轮只有没上警的人能投', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      const [second, third, fourth] = players as [
        RoomGateway,
        RoomGateway,
        RoomGateway,
      ];
      await second.runPlayerCommand({
        type: 'answerSignUp',
        isStanding: true,
      });
      await third.runPlayerCommand({ type: 'answerSignUp', isStanding: true });
      expect((await fourth.resumePlayerRoom())?.game?.election).toMatchObject({
        candidates: [],
        answeredCount: 2,
        answerCount: 6,
        ownAnswer: null,
      });
      await continueElection(host, 'sign-up');
      expect((await fourth.resumePlayerRoom())?.game?.election).toMatchObject({
        step: 'speeches',
        candidates: [2, 3],
        canWithdraw: false,
      });
      await continueElection(host, 'speeches');
      await expectCode(
        second.runPlayerCommand(await toPlayerBallot(second, 3)),
        'NOT_YOUR_TURN',
      );
      const voted = await fourth.runPlayerCommand(
        await toPlayerBallot(fourth, 3),
      );
      expect(voted?.game?.vote).toMatchObject({
        purpose: 'sheriff',
        votedCount: 1,
        voterCount: 4,
        ownTarget: 3,
      });
      await continueElection(host, 'vote');
      await continueElection(host, 'vote-result');
      expect((await second.resumePlayerRoom())?.game).toMatchObject({
        stage: 'settling',
        sheriffSeat: 3,
        news: [{ type: 'election-vote' }, { type: 'sheriff', seat: 3 }],
      });
    });

    it('全员上警：上警结束前看不出来，结束后才说明没有人能投票', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      for (const player of players) {
        await player.runPlayerCommand({
          type: 'answerSignUp',
          isStanding: true,
        });
      }
      const read = async () =>
        (await (players[0] as RoomGateway).resumePlayerRoom())?.game?.election;
      expect(await read()).toMatchObject({
        candidates: [],
        answeredCount: 6,
        canAnybodyVote: true,
      });
      await continueElection(host, 'sign-up');
      expect(await read()).toMatchObject({
        candidates: [2, 3, 4, 5, 6, 7],
        canAnybodyVote: false,
      });
      await continueElection(host, 'speeches');
      expect((await players[0]?.resumePlayerRoom())?.game).toMatchObject({
        stage: 'election-vote-result',
        vote: null,
      });
    });

    it('自爆：只有本人知道自己能自爆，别人的画面和拒绝理由都一样', async () => {
      const { host, players } = await electionRoom(
        (game) => upperSeatOf(game, 'wolf') > 1,
        3,
      );
      const wolf = upperSeatOf(await host.getHostGame(), 'wolf');
      // The sign-up has no button yet, and nothing says who will get one.
      expect((await host.getHostGame()).selfDestructs).toEqual([]);
      for (const player of players) {
        const room = await player.resumePlayerRoom();
        expect(room?.game?.selfDestruct).toBeNull();
        await expectCode(
          player.runPlayerCommand({ type: 'selfDestruct', pointedSeat: null }),
          'NOT_YOUR_TURN',
        );
      }
      for (const seat of [2, 3, 4]) {
        await run(
          host,
          toCandidacyCommand(await host.getHostGame(), seat, 'standing'),
        );
      }
      await continueElection(host, 'sign-up');
      const others = players.filter((_, index) => index + 2 !== wolf);
      const bySeat = (seat: number) => players[seat - 2] as RoomGateway;

      expect(
        (await bySeat(wolf).resumePlayerRoom())?.game?.selfDestruct,
      ).not.toBeNull();
      expect(
        (await host.getHostGame()).selfDestructs.map(({ seat }) => seat),
      ).toEqual([wolf]);
      for (const other of others) {
        const before = await other.resumePlayerRoom();
        expect(before?.game?.selfDestruct).toBeNull();
        expect(JSON.stringify(before)).not.toMatch(/wolf|自爆/);
        await expectCode(
          other.runPlayerCommand({ type: 'selfDestruct', pointedSeat: null }),
          'NOT_YOUR_TURN',
        );
        expect(await other.resumePlayerRoom()).toEqual(before);
      }

      await bySeat(wolf).runPlayerCommand({
        type: 'selfDestruct',
        pointedSeat: null,
      });
      const heard = (await others[0]?.resumePlayerRoom())?.game;
      expect(heard).toMatchObject({
        stage: 'blast',
        news: [{ type: 'blast', seat: wolf }],
      });
      // A mistake: the host takes it back, and the speeches go on.
      await run(host, { type: 'undoGame' });
      expect((await others[0]?.resumePlayerRoom())?.game).toMatchObject({
        stage: 'election-speeches',
        news: [],
      });
      await continueElection(host, 'speeches');
      await expectCode(
        bySeat(wolf).runPlayerCommand({
          type: 'selfDestruct',
          pointedSeat: null,
        }),
        'NOT_YOUR_TURN',
      );
    });

    it('竞选中自爆的人下牌也是普狼：不能再自爆或投票，别人看不出来', async () => {
      const { host, players } = await electionRoom(
        (game) => upperSeatOf(game, 'wolf') > 1,
        3,
      );
      const wolf = upperSeatOf(await host.getHostGame(), 'wolf');
      const blasted = players[wolf - 2] as RoomGateway;
      const others = players.filter((player) => player !== blasted);
      const standing = [2, 3, 4].filter((seat) => seat !== wolf).slice(0, 2);
      for (const seat of standing) {
        await run(
          host,
          toCandidacyCommand(await host.getHostGame(), seat, 'standing'),
        );
      }
      await continueElection(host, 'sign-up');
      await blasted.runPlayerCommand({
        type: 'selfDestruct',
        pointedSeat: null,
      });
      await run(host, { type: 'closeSettlement' });
      await goToEndOfNight(host);
      await run(host, { type: 'settleNight' });

      const before = await Promise.all(others.map(receivedBy));
      await run(host, {
        type: 'correctCard',
        cardKey: `${wolf}:lower`,
        roleId: 'wolf',
        status: 'active',
        allowsSkill: false,
      });
      expect(await Promise.all(others.map(receivedBy))).toEqual(before);
      expect((await host.getHostGame()).selfDestructs).toEqual([]);
      expect((await blasted.resumePlayerRoom())?.game).toMatchObject({
        stage: 'election-speeches',
        selfDestruct: null,
      });
      await expectCode(
        blasted.runPlayerCommand({ type: 'selfDestruct', pointedSeat: null }),
        'NOT_YOUR_TURN',
      );

      await continueElection(host, 'speeches');
      expect((await blasted.resumePlayerRoom())?.game?.vote?.canVote).toBe(
        false,
      );
      await expectCode(
        blasted.runPlayerCommand(
          await toPlayerBallot(blasted, standing[0] as number),
        ),
        'NOT_YOUR_TURN',
      );
      await expectCode(
        run(
          host,
          toBallotCommand(
            await host.getHostGame(),
            wolf,
            standing[0] as number,
          ),
        ),
        'NOT_YOUR_TURN',
      );
    });

    it('自爆指刀：只有当夜选刀的狼看得到，别人连有没有指都不知道', async () => {
      const { host, players } = await electionRoom((game) => {
        const wolf = upperSeatOf(game, 'wolf');
        const king = upperSeatOf(game, 'wolf_king');
        return wolf > 1 && king > 1;
      }, 3);
      const game = await host.getHostGame();
      const wolf = upperSeatOf(game, 'wolf');
      const king = upperSeatOf(game, 'wolf_king');
      await continueElection(host, 'sign-up');

      /** Everybody's data after the blast and in every step of that night. */
      async function playNightAfter(pointedSeat: number | null) {
        await run(host, { type: 'setSelfDestruct', seat: wolf, pointedSeat });
        const seen = [await Promise.all(players.map(receivedBy))];
        await run(host, { type: 'closeSettlement' });
        const steps = (await host.getHostGame()).steps.map(({ id }) => id);
        for (const stepId of steps) {
          await goToStep(host, stepId);
          seen.push(await Promise.all(players.map(receivedBy)));
        }
        return { seen, wolfStep: 1 + steps.indexOf('wolf-team') };
      }

      const pointed = await playNightAfter(3);
      const hint = { bySeat: wolf, targetSeat: 3 };
      expect(pointed.seen[pointed.wolfStep]?.[king - 2]?.turn).toMatchObject({
        stepId: 'wolf-team',
        pointedAttack: hint,
      });
      while ((await host.getHostGame()).stage !== 'election') {
        await run(host, { type: 'undoGame' });
      }
      const silent = await playNightAfter(null);
      // Take out the one place where it may show; everything else is the same.
      const kingsTurn = pointed.seen[pointed.wolfStep]?.[king - 2]?.turn;
      if (kingsTurn?.kind === 'night') kingsTurn.pointedAttack = null;
      expect(pointed.seen).toEqual(silent.seen);
    });

    it('自爆指刀：隐狼带刀时才看得到', async () => {
      const { host, players } = await electionRoom(
        (game) => upperSeatOf(game, 'wolf') > 2,
        3,
      );
      const { cards } = await host.getHostGame();
      const wolf = cards.find(
        (card) => card.roleId === 'wolf' && card.slot === 'upper',
      );
      await continueElection(host, 'sign-up');
      const change = (cardKey: string, roleId: string) =>
        run(host, {
          type: 'correctCard',
          cardKey,
          roleId,
          status:
            cards.find((card) => card.key === cardKey)?.status ?? 'active',
          allowsSkill: false,
        });
      await change('2:upper', 'hidden_wolf');
      await run(host, {
        type: 'setSelfDestruct',
        seat: wolf?.seat ?? 0,
        pointedSeat: 4,
      });
      await run(host, { type: 'closeSettlement' });

      const hidden = players[0] as RoomGateway;
      const isKingAlive = (await host.getHostGame()).cards.some(
        (card) => card.roleId === 'wolf_king' && card.status !== 'dead',
      );
      if (isKingAlive) {
        await goToStep(host, 'hidden-wolf');
        expect(await hidden.getMyTurn()).toMatchObject({
          panel: { kind: 'teammates' },
          pointedAttack: null,
        });
        const alive = (await host.getHostGame()).cards.filter(
          (card) => card.roleId === 'wolf_king' && card.status !== 'dead',
        );
        for (const card of alive) {
          await run(host, {
            type: 'correctCard',
            cardKey: card.key,
            roleId: 'villager',
            status: card.status,
            allowsSkill: false,
          });
        }
      }
      await goToStep(host, 'hidden-wolf');
      expect(await hidden.getMyTurn()).toMatchObject({
        panel: { kind: 'target', purpose: 'attack' },
        pointedAttack: { targetSeat: 4 },
      });
    });

    it('移交警徽：等警长决定时，别人的画面没有任何变化', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      const sheriff = players[1] as RoomGateway;
      const watcher = players[0] as RoomGateway;
      await run(
        host,
        toCandidacyCommand(await host.getHostGame(), 3, 'standing'),
      );
      await continueElection(host, 'sign-up');
      await continueElection(host, 'speeches');
      if ((await host.getHostGame()).settlement?.candidate) {
        await run(host, { type: 'continueAfterCandidate' });
      }
      const before = await watcher.resumePlayerRoom();
      expect(before?.game).toMatchObject({ stage: 'settling', sheriffSeat: 3 });
      await run(host, { type: 'closeSettlement' });
      expect((await host.getHostGame()).stage).toBe('badge');
      expect(await watcher.resumePlayerRoom()).toEqual(before);
      expect(await watcher.getMyTurn()).toBeNull();
      await expectCode(
        watcher.runPlayerCommand({ type: 'submitBadge', targetSeat: 2 }),
        'NOT_YOUR_TURN',
      );

      expect(await sheriff.getMyTurn()).toMatchObject({ kind: 'badge' });
      await sheriff.runPlayerCommand({ type: 'submitBadge', targetSeat: 2 });
      expect((await watcher.resumePlayerRoom())?.game).toMatchObject({
        stage: 'dawn',
        sheriffSeat: 2,
        news: [
          { type: 'sheriff', seat: 3 },
          { type: 'night', deadSeats: [3] },
          { type: 'badge', bySeat: 3, toSeat: 2 },
        ],
      });
    });

    it('上帝夜里把警长判死，天亮前别人看不出来', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      const watcher = players[0] as RoomGateway;
      const steps = ['sign-up', 'speeches'] as const;
      await run(host, { type: 'undoGame' });
      await run(host, {
        type: 'setNightAction',
        stepId: 'wolf-team',
        action: { kind: 'target', seat: null },
      });
      await goToEndOfNight(host);
      await run(host, { type: 'settleNight' });
      await run(
        host,
        toCandidacyCommand(await host.getHostGame(), 4, 'standing'),
      );
      for (const step of steps) await continueElection(host, step);
      await run(host, { type: 'closeSettlement' });
      const passDay = (step: DayStep) =>
        run(host, { type: 'continueDay', step, passIfMissing: true });
      for (const step of ['dawn', 'speeches', 'vote', 'vote-result'] as const) {
        await passDay(step);
      }
      await passDay('evening');

      const before = await watcher.resumePlayerRoom();
      const card = (await host.getHostGame()).cards.find(
        (candidate) => candidate.key === '4:upper',
      );
      await run(host, {
        type: 'correctCard',
        cardKey: '4:upper',
        roleId: card?.roleId ?? '',
        status: 'dead',
        allowsSkill: false,
      });
      const after = await watcher.resumePlayerRoom();
      expect(after?.game?.sheriffSeat).toBe(4);
      expect(after?.game).toEqual(before?.game);
    });

    /** What the host's page shows before anybody else makes a choice. */
    async function readPage(host: RoomGateway) {
      const room = await host.resumeHostRoom();
      return {
        expectedVersion: room?.version ?? -1,
        game: await host.getHostGame(),
      };
    }

    const ballotsOf = async (host: RoomGateway) => {
      const game = await host.getHostGame();
      return (game.election ?? game.vote)?.ballots;
    };

    /**
     * A player votes after the host has looked at the page, and the host votes
     * for somebody else without having heard of it. Counting still needs the
     * latest state.
     */
    async function expectVotesTogether(
      host: RoomGateway,
      player: RoomGateway,
      playerSeat: number,
      targetSeat: number,
      count: HostCommand,
    ) {
      const page = await readPage(host);
      await player.runPlayerCommand(await toPlayerBallot(player, targetSeat));
      await host.runHostCommand(
        toBallotCommand(page.game, 7, targetSeat),
        page,
      );
      expect(await ballotsOf(host)).toEqual({
        [playerSeat]: targetSeat,
        7: targetSeat,
      });
      await expectCode(host.runHostCommand(count, page), 'VERSION_CONFLICT');
    }

    it('同时投票：玩家刚投完，上帝的页面还没更新，代投的票也算数', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      const voter = players[2] as RoomGateway;
      for (const seat of [2, 3]) {
        await run(
          host,
          toCandidacyCommand(await host.getHostGame(), seat, 'standing'),
        );
      }
      await continueElection(host, 'sign-up');
      const countElection: HostCommand = {
        type: 'continueElection',
        step: 'vote',
        passIfMissing: true,
      };
      // Two against two in the first vote, which leads to a run-off.
      for (const round of ['first', 'pk']) {
        await continueElection(host, 'speeches');
        await expectVotesTogether(host, voter, 4, 3, countElection);
        if (round === 'first') {
          for (const seat of [5, 6]) {
            await run(host, toBallotCommand(await host.getHostGame(), seat, 2));
          }
        }
        await continueElection(host, 'vote');
        await continueElection(host, 'vote-result');
      }
      expect((await host.getHostGame()).sheriff?.seat).toBe(3);
    });

    it('同时投票：放逐投票和 PK 也一样', async () => {
      const { host, players } = await votingRoom();
      const voter = players[2] as RoomGateway;
      const count: HostCommand = {
        type: 'continueDay',
        step: 'vote',
        passIfMissing: true,
      };
      await expectVotesTogether(host, voter, 4, 3, count);
      for (const seat of [5, 6]) {
        await run(host, toBallotCommand(await host.getHostGame(), seat, 2));
      }
      await run(host, count);
      await run(host, {
        type: 'continueDay',
        step: 'vote-result',
        passIfMissing: true,
      });
      const game = await host.getHostGame();
      // The crow has not cursed anybody, so this is always a tie.
      expect(game.vote).toMatchObject({ stage: 'pk', pkSeats: [2, 3] });
      await expectVotesTogether(host, voter, 4, 3, count);
    });

    it('上帝代投不会盖掉玩家刚投的票，也不影响别的座位', async () => {
      const { host, players } = await votingRoom();
      const voter = players[3] as RoomGateway;
      const page = await readPage(host);
      await voter.runPlayerCommand(await toPlayerBallot(voter, 7));

      await expectCode(
        host.runHostCommand(toBallotCommand(page.game, 5, 2), page),
        'VERSION_CONFLICT',
      );
      await host.runHostCommand(toBallotCommand(page.game, 6, 2), page);
      expect(await ballotsOf(host)).toEqual({ 5: 7, 6: 2 });

      // Having seen that ballot, the host may still correct it.
      await run(host, toBallotCommand(await host.getHostGame(), 5, 2));
      expect(await ballotsOf(host)).toEqual({ 5: 2, 6: 2 });
    });

    it('页面落后时，票不会投进下一轮；重复提交也只算一次', async () => {
      const { host, players } = await votingRoom();
      const voter = players[2] as RoomGateway;
      const late = await toPlayerBallot(voter, 3);
      const page = await readPage(host);
      const options = { ...page, idempotencyKey: 'ballot-of-the-host' };
      const ballot = toBallotCommand(page.game, 7, 3);
      await host.runHostCommand(ballot, options);
      await host.runHostCommand(ballot, options);
      expect(await ballotsOf(host)).toEqual({ 7: 3 });
      await expectCode(
        host.runHostCommand(toBallotCommand(page.game, 7, 2), options),
        'IDEMPOTENCY_KEY_REUSED',
      );

      await run(host, toBallotCommand(await host.getHostGame(), 5, 2));
      for (const step of ['vote', 'vote-result'] as const) {
        await run(host, { type: 'continueDay', step, passIfMissing: true });
      }
      // Seat 3 can be chosen again, but these ballots were for the first vote.
      expect((await host.getHostGame()).vote?.pkSeats).toEqual([2, 3]);
      await expectCode(voter.runPlayerCommand(late), 'STEP_CHANGED');
      await expectCode(run(host, ballot), 'STEP_CHANGED');
      expect(await ballotsOf(host)).toEqual({});
    });

    it('上警时上帝代选不会被别人的选择挤掉，也不会盖掉本人的选择', async () => {
      const { host, players } = await electionRoom(() => true, 3);
      const page = await readPage(host);
      await players[0]?.runPlayerCommand({
        type: 'answerSignUp',
        isStanding: true,
      });
      await host.runHostCommand(
        toCandidacyCommand(page.game, 4, 'standing'),
        page,
      );
      await expectCode(
        host.runHostCommand(toCandidacyCommand(page.game, 2, 'none'), page),
        'VERSION_CONFLICT',
      );
      expect((await host.getHostGame()).election?.signUps).toEqual({
        2: true,
        4: true,
      });

      // Withdrawing is the same: it changes one seat only.
      await continueElection(host, 'sign-up');
      const speeches = await readPage(host);
      await players[0]?.runPlayerCommand({ type: 'withdrawFromElection' });
      await host.runHostCommand(
        toCandidacyCommand(speeches.game, 4, 'withdrawn'),
        speeches,
      );
      expect((await host.getHostGame()).election?.candidates).toEqual([]);
      await expectCode(
        run(host, toCandidacyCommand(page.game, 5, 'standing')),
        'STEP_CHANGED',
      );
    });

    it('夜里上帝是狼时，和队友同时选择也不会被拒绝', async () => {
      const isWolf = (roleId: string) => ['wolf', 'wolf_king'].includes(roleId);
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const { host, players } = await playingRoom();
        const wolves = (await host.getHostGame()).cards.filter(
          (card) => card.status === 'active' && isWolf(card.roleId),
        );
        const mate = wolves.find((card) => card.seat !== 1);
        if (wolves.length < 2 || !mate) continue;
        if (!wolves.some((card) => card.seat === 1)) continue;

        await goToStep(host, 'wolf-team');
        const page = await readPage(host);
        await players[mate.seat - 2]?.runPlayerCommand({
          type: 'submitNightAction',
          stepId: 'wolf-team',
          action: { kind: 'target', seat: 4 },
        });
        await host.runHostCommand(
          {
            type: 'submitOwnAction',
            stepId: 'wolf-team',
            action: { kind: 'target', seat: 5 },
          },
          page,
        );
        // Confirming, however, needs to know what is being confirmed.
        await expectCode(
          host.runHostCommand({ type: 'confirmWolfProposal' }, page),
          'VERSION_CONFLICT',
        );
        const game = await host.getHostGame();
        expect(game.steps[game.stepIndex]?.wolfProposal).toEqual({
          target: 5,
          bySeat: 1,
        });
        return;
      }
      throw new Error('the host never was a wolf with a teammate');
    });
  });
}
