import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '../app/App';
import { createMemoryAppRouter } from '../app/router';
import type { DayStep } from '../domain/dual/game';
import type {
  HostCommand,
  HostGameView,
  RoomGateway,
} from '../domain/rooms/gateway';
import { createTestBackend, TEST_DUAL_BOARD } from '../test/room-backend';
import { toBallotCommand, toPlayerBallot } from '../test/seat-choices';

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

const goOn = (host: RoomGateway, step: DayStep, passIfMissing = false) =>
  runAsHost(host, { type: 'continueDay', step, passIfMissing });

const upperSeat = (game: HostGameView, roleId: string) =>
  game.cards.find((card) => card.roleId === roleId && card.slot === 'upper')
    ?.seat ?? 0;

/** Plays a night without any action and stops at the given step of the day. */
async function startDay(
  step: 'dawn' | 'vote',
  isWanted: (game: HostGameView) => boolean,
) {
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
    if (!isWanted(await host.getHostGame())) continue;

    for (;;) {
      const game = await host.getHostGame();
      const next = game.steps[game.stepIndex];
      if (!next) break;
      await runAsHost(host, {
        type: 'advanceNight',
        stepId: next.id,
        passIfMissing: true,
      });
    }
    await runAsHost(host, { type: 'settleNight' });
    await runAsHost(host, { type: 'closeSettlement' });
    if (step === 'vote') {
      await goOn(host, 'dawn');
      await goOn(host, 'speeches');
    }
    return {
      host,
      game: await host.getHostGame(),
      playerAt: (seat: number) => players[seat - 2] as RoomGateway,
    };
  }
  throw new Error('no suitable deal');
}

async function exile(host: RoomGateway, seat: number) {
  // The host has no vote, so one of the others casts it.
  const voter = seat === 7 ? 6 : 7;
  await runAsHost(host, toBallotCommand(await host.getHostGame(), voter, seat));
  await goOn(host, 'vote', true);
  await goOn(host, 'vote-result', true);
}

describe('白天：上帝控制台', () => {
  it('从天亮走到投票，每天都念同一句发动技能的提示', async () => {
    const { host } = await startDay('dawn', () => true);
    renderRoute('/host', host);
    expect(
      await screen.findByRole('heading', {
        name: '天亮了。昨夜是平安夜。如果有玩家要发动技能，请在手机上选择。',
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '念完了，继续' }));
    expect(
      await screen.findByRole('heading', { name: '现在开始发言。' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '发言结束，开始投票' }));
    expect(
      await screen.findByRole('heading', { name: /开始放逐投票/ }),
    ).toBeVisible();
  });

  it('逐票显示玩家投了谁，可以代投，投完才能计票', async () => {
    const { host, playerAt } = await startDay('vote', () => true);
    renderRoute('/host', host);
    expect(
      await screen.findByRole('button', { name: '还差 6 人投票' }),
    ).toBeDisabled();
    await playerAt(2).runPlayerCommand(await toPlayerBallot(playerAt(2), 5));
    expect(
      await screen.findByRole('button', { name: '还差 5 人投票' }),
    ).toBeDisabled();
    expect(screen.getByRole('combobox', { name: /^2 号/ })).toHaveValue('5');

    fireEvent.change(screen.getByRole('combobox', { name: /^3 号/ }), {
      target: { value: '5' },
    });
    await screen.findByRole('button', { name: '还差 4 人投票' });
    fireEvent.click(
      screen.getByRole('button', { name: '没投的记为弃票，计票' }),
    );
    expect(
      await screen.findByRole('heading', {
        name: /5 号 2 票（2 号、3 号）。弃票：4 号、5 号、6 号、7 号。5 号票数最多。/,
      }),
    ).toBeVisible();
  });

  it('上帝没有投票权，页面上没有自己的票，但可以被投', async () => {
    const { host } = await startDay('vote', () => true);
    renderRoute('/host', host);
    const ballot = await screen.findByRole('combobox', { name: /^2 号/ });
    expect(
      screen.queryByRole('region', { name: '你的投票' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: /^1 号/ }),
    ).not.toBeInTheDocument();
    expect(
      within(ballot).getByRole('option', { name: '投 1 号' }),
    ).toBeInTheDocument();
  });

  it('上帝的画面落后时不能计票，并在看得见的地方说明原因', async () => {
    const { host, playerAt } = await startDay('vote', () => true);
    for (const seat of [2, 3, 4, 5, 6, 7]) {
      await runAsHost(host, toBallotCommand(await host.getHostGame(), seat, 5));
    }
    // The room is polled as usual, but this page never hears of the next vote.
    const seen = await host.getHostGame();
    renderRoute('/host', { ...host, getHostGame: () => Promise.resolve(seen) });
    const count = await screen.findByRole('button', {
      name: '全部投完，计票',
    });
    await playerAt(2).runPlayerCommand(await toPlayerBallot(playerAt(2), 6));
    await new Promise((resolve) => setTimeout(resolve, 60));
    fireEvent.click(count);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '刚刚有新的变化，已更新到最新，请再确认一次。',
    );
    expect((await host.getHostGame()).dayStep).toBe('vote');
  });

  it('被放逐的猎人可以开枪时，不让上帝念出来，并能代为决定', async () => {
    const { host, game } = await startDay(
      'vote',
      (candidate) =>
        upperSeat(candidate, 'hunter') > 0 && upperSeat(candidate, 'elder') > 0,
    );
    const hunter = upperSeat(game, 'hunter');
    const target = upperSeat(game, 'elder');
    await exile(host, hunter);
    renderRoute('/host', host);
    expect(await screen.findByText('有人可以开枪，这时不用念')).toBeVisible();
    expect(screen.queryByText('现在请念')).not.toBeInTheDocument();

    const panel = within(screen.getByRole('region', { name: '等待决定' }));
    fireEvent.click(panel.getByText('代为决定'));
    fireEvent.click(
      panel.getByRole('button', { name: new RegExp(`^${target} 号`) }),
    );
    fireEvent.click(panel.getByRole('button', { name: `向 ${target} 号开枪` }));
    fireEvent.click(
      await screen.findByRole('button', { name: '公布结果，继续' }),
    );
    const [low, high] = [hunter, target].sort();
    expect(
      await screen.findByRole('heading', {
        name: `${hunter} 号开枪，目标是 ${target} 号。投票之后，${low} 号、${high} 号玩家死亡。请死亡的玩家发表遗言。`,
      }),
    ).toBeVisible();
  });

  it('判定枪牌死亡时，必须回答能不能开枪', async () => {
    const { host, game } = await startDay(
      'dawn',
      (candidate) => upperSeat(candidate, 'hunter') > 0,
    );
    const seat = upperSeat(game, 'hunter');
    renderRoute('/host', host);
    fireEvent.click(
      await screen.findByRole('button', {
        name: `更正${seat} 号上牌猎人，生效中`,
      }),
    );
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('radio', { name: '已死亡' }));
    expect(dialog.getByRole('button', { name: '确认更正' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('radio', { name: '可以' }));
    fireEvent.click(dialog.getByRole('button', { name: '确认更正' }));
    expect(await screen.findByText('有人可以开枪，这时不用念')).toBeVisible();
  });
});

describe('炸弹与开局配置', () => {
  it('配置页可以选择禁言是否顺延，以及跨夜中毒的枪牌能否开枪', async () => {
    renderRoute('/host', createTestBackend().createDevice());
    const silence = within(
      await screen.findByRole('group', { name: '竞选中自爆后的禁言' }),
    );
    expect(silence.getByRole('radio', { name: /^顺延一天/ })).toBeChecked();
    const gun = within(
      screen.getByRole('group', { name: '首夜被刀、次夜中毒的枪牌' }),
    );
    expect(gun.getByRole('radio', { name: /^不能开枪/ })).toBeChecked();
  });

  it('配置页可以选择天亮时的结算顺序，以及被炸死后能否发动技能', async () => {
    renderRoute('/host', createTestBackend().createDevice());
    const order = within(
      await screen.findByRole('group', { name: '天亮时的结算顺序' }),
    );
    expect(order.getByRole('radio', { name: /^先开枪/ })).toBeChecked();
    fireEvent.click(order.getByRole('radio', { name: /^先爆炸/ }));
    expect(order.getByRole('radio', { name: /^先爆炸/ })).toBeChecked();
    const skills = within(
      screen.getByRole('group', { name: '被炸死后的死后技能' }),
    );
    expect(skills.getByRole('radio', { name: /^不能发动/ })).toBeChecked();
  });

  it('炸弹人被放逐，第二天炸死投票给她的人，并念出来', async () => {
    const { host, game } = await startDay(
      'vote',
      (candidate) =>
        upperSeat(candidate, 'bomb') > 0 && upperSeat(candidate, 'crow') > 0,
    );
    const voter = upperSeat(game, 'crow');
    await runAsHost(
      host,
      toBallotCommand(await host.getHostGame(), voter, upperSeat(game, 'bomb')),
    );
    await goOn(host, 'vote', true);
    await goOn(host, 'vote-result', true);
    await runAsHost(host, { type: 'closeSettlement' });
    await goOn(host, 'evening');
    for (;;) {
      const night = await host.getHostGame();
      const step = night.steps[night.stepIndex];
      if (!step) break;
      await runAsHost(host, {
        type: 'advanceNight',
        stepId: step.id,
        passIfMissing: true,
      });
    }
    await runAsHost(host, { type: 'settleNight' });
    await runAsHost(host, { type: 'closeSettlement' });

    renderRoute('/host', host);
    expect(
      await screen.findByText(`炸弹会炸到昨天投票的 ${voter} 号。`),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '念完了，继续' }));
    expect(
      await screen.findByText(`${voter} 号上牌乌鸦死亡（炸弹）`),
    ).toBeVisible();
    fireEvent.click(
      await screen.findByRole('button', { name: '公布结果，继续' }),
    );
    expect(
      await screen.findByRole('heading', {
        name: `炸弹爆炸，${voter} 号玩家死亡。请死亡的玩家发表遗言。现在开始发言。`,
      }),
    ).toBeVisible();
  });
});

describe('白天：玩家端', () => {
  it('在手机上投票，计票前可以更改，结果公布后才看到别人的票', async () => {
    const { host, playerAt } = await startDay('vote', () => true);
    renderRoute('/join', playerAt(3));
    expect(
      await screen.findByRole('heading', { name: '放逐投票 · 已投 0/6' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^4 号/ }));
    fireEvent.click(screen.getByRole('button', { name: '投给 4 号' }));
    expect(await screen.findByText(/你投了 4 号。/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '弃票' }));
    expect(await screen.findByText(/你已弃票。/)).toBeVisible();

    await runAsHost(host, toBallotCommand(await host.getHostGame(), 2, 6));
    await screen.findByRole('heading', { name: '放逐投票 · 已投 2/6' });
    expect(screen.queryByText(/6 号 1 票/)).not.toBeInTheDocument();
    await goOn(host, 'vote', true);
    expect(await screen.findByText(/6 号 1 票（2 号）/)).toBeVisible();
  });

  it('被放逐的猎人在自己的手机上开枪', async () => {
    const { host, game, playerAt } = await startDay(
      'vote',
      (candidate) =>
        upperSeat(candidate, 'hunter') > 0 && upperSeat(candidate, 'elder') > 0,
    );
    const hunter = upperSeat(game, 'hunter');
    const target = upperSeat(game, 'elder');
    await exile(host, hunter);
    renderRoute('/join', playerAt(hunter));
    fireEvent.click(await screen.findByRole('button', { name: '打开并行动' }));
    expect(await screen.findByText(/你的猎人已经死亡/)).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`^${target} 号`) }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: `向 ${target} 号开枪` }),
    );
    expect(
      await screen.findByRole('heading', { name: '投票结果' }),
    ).toBeVisible();
    expect((await host.getHostGame()).settlement?.shots).toEqual([
      { bySeat: hunter, targetSeat: target },
    ]);
  });

  it('定序王子可以作废投票，所有人重新投', async () => {
    const { host, game, playerAt } = await startDay(
      'vote',
      (candidate) => upperSeat(candidate, 'sequence_prince') > 0,
    );
    const prince = upperSeat(game, 'sequence_prince');
    await runAsHost(
      host,
      toBallotCommand(await host.getHostGame(), prince === 7 ? 6 : 7, prince),
    );
    await goOn(host, 'vote', true);
    renderRoute('/join', playerAt(prince));
    fireEvent.click(await screen.findByRole('button', { name: '打开并行动' }));
    fireEvent.click(
      await screen.findByRole('button', { name: '发动，重新投票' }),
    );
    expect(
      await screen.findByRole('heading', { name: '放逐投票 · 已投 0/6' }),
    ).toBeVisible();
    expect(
      screen.getByText(`${prince} 号翻牌定序王子，这次投票作废，重新投票。`),
    ).toBeVisible();
  });

  it('白痴翻牌后留在场上，之后不能投票', async () => {
    const { host, game, playerAt } = await startDay(
      'vote',
      (candidate) => upperSeat(candidate, 'idiot') > 0,
    );
    const idiot = upperSeat(game, 'idiot');
    await exile(host, idiot);
    renderRoute('/join', playerAt(idiot));
    fireEvent.click(await screen.findByRole('button', { name: '打开并行动' }));
    fireEvent.click(
      await screen.findByRole('button', { name: '翻牌，免疫放逐' }),
    );
    expect(
      await screen.findByText(new RegExp(`${idiot} 号是翻牌的白痴`)),
    ).toBeVisible();
    expect((await host.getHostGame()).dayStep).toBe('evening');
  });
});
