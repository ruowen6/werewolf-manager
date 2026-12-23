import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '../app/App';
import { createMemoryAppRouter } from '../app/router';
import type {
  HostCommand,
  HostGameView,
  RoomGateway,
} from '../domain/rooms/gateway';
import { createTestBackend, TEST_DUAL_BOARD } from '../test/room-backend';

afterEach(cleanup);

function renderRoute(path: string, gateway: RoomGateway) {
  return render(
    <App gateway={gateway} appRouter={createMemoryAppRouter([path])} />,
  );
}

async function runAsHost(host: RoomGateway, command: HostCommand) {
  const room = await host.resumeHostRoom();
  return host.runHostCommand(command, { expectedVersion: room?.version ?? -1 });
}

/** Starts games until the table looks as wanted. Six real players. */
async function startGame(isWanted: (game: HostGameView) => boolean) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const backend = createTestBackend();
    const host = backend.createDevice();
    const { code } = await host.createRoom(TEST_DUAL_BOARD);
    const players: RoomGateway[] = [];
    for (let seat = 2; seat <= 7; seat += 1) {
      const device = backend.createDevice();
      await device.joinRoom({ roomCode: code, nickname: `玩家${seat}` });
      players.push(device);
    }
    await runAsHost(host, { type: 'lockRoster' });
    await runAsHost(host, { type: 'dealRoles' });
    for (const player of players) {
      await player.runPlayerCommand({ type: 'confirmHand', upperIndex: 0 });
    }
    await runAsHost(host, { type: 'startGame' });
    const game = await host.getHostGame();
    if (isWanted(game)) {
      return {
        host,
        game,
        playerAt: (seat: number) => players[seat - 2] as RoomGateway,
      };
    }
  }
  throw new Error('no suitable deal');
}

const findCard = (game: HostGameView, roleId: string) =>
  game.cards.find((card) => card.roleId === roleId);

const isUpper = (game: HostGameView, roleId: string) =>
  findCard(game, roleId)?.slot === 'upper';

async function goToStep(host: RoomGateway, stepId: string) {
  for (;;) {
    const game = await host.getHostGame();
    const step = game.steps[game.stepIndex];
    if (!step || step.id === stepId) return;
    await runAsHost(host, {
      type: 'advanceNight',
      stepId: step.id,
      passIfMissing: true,
    });
  }
}

describe('夜间：上帝控制台', () => {
  it('照念整句主持词，等玩家选择后显示具体数据', async () => {
    const { host, game, playerAt } = await startGame((candidate) =>
      isUpper(candidate, 'elder'),
    );
    const seat = findCard(game, 'elder')?.seat ?? 0;
    renderRoute('/host', host);

    expect(
      await screen.findByRole('heading', {
        name: /天黑请闭眼。禁言长老请睁眼。请选择你要禁言的玩家/,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: '等待禁言长老选择' }),
    ).toBeDisabled();
    expect(screen.getByText(`${seat} 号 玩家${seat}`)).toBeVisible();

    await playerAt(seat).runPlayerCommand({
      type: 'submitNightAction',
      stepId: 'elder',
      action: { kind: 'target', seat: 1 },
    });
    const next = await screen.findByRole('button', {
      name: '念完了，下一环节',
    });
    expect(screen.getAllByText('禁言 1 号').length).toBeGreaterThan(0);
    fireEvent.click(next);
    expect(
      await screen.findByRole('heading', { name: /除隐狼以外的狼人请睁眼/ }),
    ).toBeVisible();
  });

  it('角色没有生效时仍显示同样的主持词，并提醒照常念完', async () => {
    const { host } = await startGame(
      (candidate) => findCard(candidate, 'elder')?.slot === 'lower',
    );
    renderRoute('/host', host);
    expect(
      await screen.findByRole('heading', { name: /禁言长老请睁眼/ }),
    ).toBeVisible();
    expect(screen.getByText('禁言长老还没有生效，没有人会行动')).toBeVisible();
    expect(screen.getByText(/请照常念完/)).toBeVisible();
    expect(
      screen.getByRole('button', { name: '念完了，下一环节' }),
    ).toBeEnabled();
  });

  it('可以更正已经记录的选择，受影响的环节退回重选', async () => {
    const { host } = await startGame(
      (candidate) =>
        isUpper(candidate, 'witch') &&
        (isUpper(candidate, 'wolf') || isUpper(candidate, 'wolf_king')),
    );
    await goToStep(host, 'wolf-team');
    await runAsHost(host, {
      type: 'setNightAction',
      stepId: 'wolf-team',
      action: { kind: 'target', seat: 1 },
    });
    await goToStep(host, 'crow');
    renderRoute('/host', host);
    fireEvent.click(
      await screen.findByRole('button', { name: '更正狼人的选择' }),
    );
    const editor = document.querySelector(
      '.night-record__editor',
    ) as HTMLElement;
    fireEvent.click(within(editor).getByRole('button', { name: /^2 号/ }));
    fireEvent.click(
      within(editor).getByRole('button', { name: '确认刀 2 号' }),
    );

    expect(
      await screen.findByRole('heading', { name: /女巫请睁眼/ }),
    ).toBeVisible();
    expect(screen.getByText('今晚被刀的是 2 号')).toBeVisible();
  });

  it('可以更正一张牌，也可以撤销', async () => {
    const { host, game } = await startGame(
      // A gun card would also ask whether it may shoot.
      (candidate) =>
        !['hunter', 'wolf_king'].includes(
          candidate.cards.find((card) => card.key === '2:upper')?.roleId ?? '',
        ),
    );
    const card = game.cards.find((candidate) => candidate.key === '2:upper');
    renderRoute('/host', host);
    fireEvent.click(
      await screen.findByRole('button', {
        name: `更正2 号上牌${card?.name}，生效中`,
      }),
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: '已死亡' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '确认更正' }));
    expect(
      await screen.findByRole('button', {
        name: `更正2 号上牌${card?.name}，已死亡`,
      }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '撤销上次操作' }));
    expect(
      await screen.findByRole('button', {
        name: `更正2 号上牌${card?.name}，生效中`,
      }),
    ).toBeVisible();
  });

  it('结算后先只给上帝看，公布时只念座位号', async () => {
    const { host, game } = await startGame(
      (candidate) =>
        isUpper(candidate, 'wolf') || isUpper(candidate, 'wolf_king'),
    );
    await goToStep(host, 'wolf-team');
    await runAsHost(host, {
      type: 'setNightAction',
      stepId: 'wolf-team',
      action: { kind: 'target', seat: 3 },
    });
    await goToStep(host, 'end');
    renderRoute('/host', host);
    fireEvent.click(
      await screen.findByRole('button', { name: '结束夜晚，开始结算' }),
    );
    const name = game.cards.find((card) => card.key === '3:upper')?.name;
    expect(
      await screen.findByText(`3 号上牌${name}死亡（狼刀）`),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '天亮，公布结果' }));
    expect(
      await screen.findByRole('heading', {
        name: /^天亮了。昨夜死亡的是 3 号玩家。请死亡的玩家发表遗言。/,
      }),
    ).toBeVisible();
  });

  it('狼人选定后，上帝看到号码并确认', async () => {
    const { host, game, playerAt } = await startGame(
      (candidate) =>
        isUpper(candidate, 'wolf') && isUpper(candidate, 'wolf_king'),
    );
    await goToStep(host, 'wolf-team');
    renderRoute('/host', host);
    await screen.findByRole('button', { name: '等待狼人选择' });
    const wolf = findCard(game, 'wolf')?.seat ?? 0;
    await playerAt(wolf).runPlayerCommand({
      type: 'submitNightAction',
      stepId: 'wolf-team',
      action: { kind: 'target', seat: 4 },
    });

    expect(
      await screen.findByRole('heading', { name: '狼人决定刀 4 号，确认吗？' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '记为放弃，下一环节' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认刀 4 号' }));
    expect(
      await screen.findByRole('button', { name: '念完了，下一环节' }),
    ).toBeEnabled();
    expect(await playerAt(wolf).getMyTurn()).toMatchObject({
      action: { kind: 'target', seat: 4 },
    });
  });

  it('核对后不是这个号码时，上帝直接更改', async () => {
    const { host, game, playerAt } = await startGame((candidate) =>
      isUpper(candidate, 'wolf'),
    );
    await goToStep(host, 'wolf-team');
    renderRoute('/host', host);
    await playerAt(findCard(game, 'wolf')?.seat ?? 0).runPlayerCommand({
      type: 'submitNightAction',
      stepId: 'wolf-team',
      action: { kind: 'target', seat: 4 },
    });
    fireEvent.click(await screen.findByRole('button', { name: '更改' }));
    const panel = within(
      document.querySelector('.wolf-confirmation') as HTMLElement,
    );
    fireEvent.click(panel.getByRole('button', { name: /^6 号/ }));
    // The confirmation above still names the wolves' own number.
    fireEvent.click(panel.getByRole('button', { name: '确认刀 6 号' }));
    expect(
      await screen.findByRole('button', { name: '念完了，下一环节' }),
    ).toBeEnabled();
    expect(screen.getAllByText('刀 6 号（上帝记录）').length).toBeGreaterThan(
      0,
    );
  });

  it('上帝自己是狼人时，也可以由上帝来选', async () => {
    const isWolf = (name: string) => name === 'wolf' || name === 'wolf_king';
    const { host } = await startGame(
      (candidate) =>
        isWolf(candidate.cards[0]?.roleId ?? '') &&
        (isUpper(candidate, 'wolf') || isUpper(candidate, 'wolf_king')),
    );
    await goToStep(host, 'wolf-team');
    renderRoute('/host', host);
    const panel = within(
      await screen.findByRole('region', { name: '你来选择' }),
    );
    fireEvent.click(panel.getByRole('button', { name: /^4 号/ }));
    fireEvent.click(panel.getByRole('button', { name: '确认刀 4 号' }));
    expect(
      await screen.findByRole('heading', { name: '狼人决定刀 4 号，确认吗？' }),
    ).toBeVisible();
  });

  it('可以隐藏身份数据，只留主持词', async () => {
    const { host, game } = await startGame(() => true);
    renderRoute('/host', host);
    fireEvent.click(
      await screen.findByRole('button', { name: '隐藏身份数据' }),
    );
    expect(screen.queryByText('场上身份')).not.toBeInTheDocument();
    const wolf = findCard(game, 'wolf_king');
    // The hidden configuration page lists every card, so look at the console.
    expect(document.querySelector('.game-console')?.textContent).not.toContain(
      wolf?.name,
    );
    expect(
      screen.getByRole('heading', { name: /禁言长老请睁眼/ }),
    ).toBeVisible();
  });
});

describe('夜间：玩家端', () => {
  it('没有轮到自己时只看到当前环节，没有行动入口', async () => {
    const { host, game, playerAt } = await startGame((candidate) =>
      isUpper(candidate, 'elder'),
    );
    const elder = findCard(game, 'elder')?.seat ?? 0;
    const other = elder === 2 ? 3 : 2;
    renderRoute('/join', playerAt(other));
    expect(
      await screen.findByRole('heading', { name: '禁言长老行动中' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '打开并行动' }),
    ).not.toBeInTheDocument();
    expect((await host.getHostGame()).stepIndex).toBe(0);
  });

  it('轮到自己时打开面板，选择后上帝立刻收到', async () => {
    const { host, game, playerAt } = await startGame((candidate) =>
      isUpper(candidate, 'elder'),
    );
    const seat = findCard(game, 'elder')?.seat ?? 0;
    renderRoute('/join', playerAt(seat));
    fireEvent.click(await screen.findByRole('button', { name: '打开并行动' }));
    fireEvent.click(await screen.findByRole('button', { name: /^1 号 上帝/ }));
    fireEvent.click(screen.getByRole('button', { name: '确认禁言 1 号' }));
    expect(await screen.findByText('已记录：禁言 1 号')).toBeVisible();
    expect((await host.getHostGame()).steps[0]).toMatchObject({
      action: { kind: 'target', seat: 1 },
      by: 'player',
    });
  });

  it('狼人能看到队友选了几号，上帝确认后显示结果', async () => {
    const { host, game, playerAt } = await startGame(
      (candidate) =>
        isUpper(candidate, 'wolf') && isUpper(candidate, 'wolf_king'),
    );
    const own = findCard(game, 'wolf')?.seat ?? 0;
    const mate = findCard(game, 'wolf_king')?.seat ?? 0;
    await goToStep(host, 'wolf-team');
    renderRoute('/join', playerAt(own));
    fireEvent.click(await screen.findByRole('button', { name: '打开并行动' }));
    expect(
      await screen.findByText(`你的狼队友：${mate} 号。由一个人选择即可。`),
    ).toBeVisible();

    await playerAt(mate).runPlayerCommand({
      type: 'submitNightAction',
      stepId: 'wolf-team',
      action: { kind: 'target', seat: 1 },
    });
    expect(
      await screen.findByText(new RegExp(`${mate} 号已选择刀 1 号`)),
    ).toBeVisible();

    await runAsHost(host, { type: 'confirmWolfProposal' });
    expect(await screen.findByText('已记录：刀 1 号')).toBeVisible();
  });

  it('预言家在手机上看到查验结果，进入下一环节后入口消失', async () => {
    const { host, game, playerAt } = await startGame((candidate) =>
      isUpper(candidate, 'seer'),
    );
    const seat = findCard(game, 'seer')?.seat ?? 0;
    await goToStep(host, 'seer');
    renderRoute('/join', playerAt(seat));
    fireEvent.click(await screen.findByRole('button', { name: '打开并行动' }));
    fireEvent.click(await screen.findByRole('button', { name: /^1 号 上帝/ }));
    fireEvent.click(screen.getByRole('button', { name: '确认查验 1 号' }));

    const hostCard = game.cards.find((card) => card.key === '1:god');
    const isWolf =
      hostCard?.group === 'werewolf' && hostCard.roleId !== 'hidden_wolf';
    expect(
      await screen.findByText(`查验结果：1 号是${isWolf ? '狼人' : '好人'}`),
    ).toBeVisible();

    await runAsHost(host, {
      type: 'advanceNight',
      stepId: 'seer',
      passIfMissing: false,
    });
    await waitFor(() =>
      expect(screen.queryByText(/查验结果/)).not.toBeInTheDocument(),
    );
  });
});
