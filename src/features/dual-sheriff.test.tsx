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
import { FULL_SIGN_UP_FIELD } from '../domain/dual/first-board';
import type { ElectionStep } from '../domain/dual/game';
import type { DualBoardConfiguration } from '../domain/rooms/board';
import type {
  HostCommand,
  HostGameView,
  RoomGateway,
} from '../domain/rooms/gateway';
import { createTestBackend, TEST_SHERIFF_BOARD } from '../test/room-backend';
import { toCandidacyCommand } from '../test/seat-choices';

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

const upperSeat = (game: HostGameView, roleId: string) =>
  game.cards.find((card) => card.roleId === roleId && card.slot === 'upper')
    ?.seat ?? 0;

async function endNight(
  host: RoomGateway,
  attackedSeat: number | null,
  silencedSeat: number | null = null,
) {
  for (;;) {
    const game = await host.getHostGame();
    const step = game.steps[game.stepIndex];
    if (!step) break;
    const isAttack = step.id === 'wolf-team';
    if ((isAttack || step.id === 'elder') && step.actors.length > 0) {
      await runAsHost(host, {
        type: 'setNightAction',
        stepId: step.id,
        action: {
          kind: 'target',
          seat: isAttack ? attackedSeat : silencedSeat,
        },
      });
    }
    await runAsHost(host, {
      type: 'advanceNight',
      stepId: step.id,
      passIfMissing: true,
    });
  }
  await runAsHost(host, { type: 'settleNight' });
}

/** Ends the first night of a deal in which the wolf on top is a player's. */
async function startElection(
  attackedSeat: (game: HostGameView) => number | null = () => null,
  silencedSeat: number | null = null,
  board: DualBoardConfiguration = TEST_SHERIFF_BOARD,
) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const backend = createTestBackend();
    const host = backend.createDevice();
    const { code } = await host.createRoom(board);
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
    if (upperSeat(game, 'wolf') < 2 || upperSeat(game, 'elder') < 2) continue;

    await endNight(host, attackedSeat(game), silencedSeat);
    return {
      host,
      wolf: upperSeat(game, 'wolf'),
      elder: upperSeat(game, 'elder'),
      playerAt: (seat: number) => players[seat - 2] as RoomGateway,
    };
  }
  throw new Error('no suitable deal');
}

async function stand(host: RoomGateway, seats: readonly number[]) {
  for (const seat of seats) {
    await runAsHost(
      host,
      toCandidacyCommand(await host.getHostGame(), seat, 'standing'),
    );
  }
  await goOn(host, 'sign-up');
}

const goOn = (host: RoomGateway, step: ElectionStep) =>
  runAsHost(host, { type: 'continueElection', step, passIfMissing: true });

const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }));

const findLine = (name: string | RegExp) =>
  screen.findByRole('heading', { name });

describe('警长竞选：上帝控制台', () => {
  it('逐个看到上警的选择，没选的可以记为不上警', async () => {
    const { host } = await startElection();
    renderRoute('/host', host);
    expect(
      await findLine(
        '天亮了，先竞选警长，死讯稍后公布。想当警长的玩家，请在手机上选择上警。',
      ),
    ).toBeVisible();
    expect(
      await screen.findByRole('button', { name: '还差 6 人选择' }),
    ).toBeDisabled();
    for (const seat of [2, 3]) {
      fireEvent.change(
        screen.getByRole('combobox', { name: new RegExp(`^${seat} 号`) }),
        { target: { value: 'standing' } },
      );
      await screen.findByRole('button', { name: `还差 ${7 - seat} 人选择` });
    }
    await press('没选的记为不上警，继续');
    expect(
      await findLine('上警的是 2 号、3 号，请依次发言。投票开始前可以退水。'),
    ).toBeVisible();
  });

  it('只能给有投票权的人代投；计票后当选，再公布第一夜', async () => {
    const { host } = await startElection();
    await stand(host, [2, 3]);
    await goOn(host, 'speeches');
    renderRoute('/host', host);
    await findLine(/^开始投票选警长。/);
    fireEvent.change(await screen.findByRole('combobox', { name: /^4 号/ }), {
      target: { value: '3' },
    });
    await screen.findByRole('button', { name: '还差 3 人投票' });
    expect(
      screen.queryByRole('combobox', { name: /^2 号/ }),
    ).not.toBeInTheDocument();
    await press('没投的记为弃票，计票');
    expect(
      await findLine(/^3 号 1 票（4 号）。弃票：.*3 号当选警长。$/),
    ).toBeVisible();
    await press('念完了，结束竞选');
    await press('天亮，公布结果');
    expect(
      await findLine(
        '现在公布死讯。昨夜是平安夜。如果有玩家要发动技能，请在手机上选择。',
      ),
    ).toBeVisible();
    expect(screen.getByRole('combobox', { name: '警长' })).toHaveValue('3');
  });

  it('只有一人竞选时自动当选；没有人竞选时没有警长', async () => {
    const { host } = await startElection();
    await stand(host, [5]);
    renderRoute('/host', host);
    expect(await findLine('只有 5 号竞选，5 号自动当选警长。')).toBeVisible();
    fireEvent.change(await screen.findByRole('combobox', { name: /^5 号/ }), {
      target: { value: 'withdrawn' },
    });
    expect(await findLine('没有人竞选，本局没有警长。')).toBeVisible();
    await press('念完了，结束竞选');
    expect((await host.getHostGame()).sheriff).toBeNull();
  });

  it('全员上警时默认保留发言，说完宣布没有警长，不投票', async () => {
    const { host, playerAt } = await startElection();
    await stand(host, [2, 3, 4, 5, 6, 7]);
    renderRoute('/join', playerAt(4));
    expect(
      await screen.findByText(/每个人都上过警，没有人能投票。/),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '退水' })).toBeVisible();
    cleanup();

    renderRoute('/host', host);
    expect(
      await findLine(/^每个人都上过警，请照常依次发言，发言时可以退水。/),
    ).toBeVisible();
    await press('发言结束，宣布没有警长');
    expect(
      await findLine('每个人都上过警，没有人能投票，本局没有警长。'),
    ).toBeVisible();
    await press('念完了，结束竞选');
    expect(
      await screen.findByRole('button', { name: '天亮，公布结果' }),
    ).toBeVisible();
  });

  it('全员上警且配置为不保留时，上警结束就宣布没有警长', async () => {
    const { host } = await startElection(() => null, null, {
      ...TEST_SHERIFF_BOARD,
      ruleSelections: {
        ...TEST_SHERIFF_BOARD.ruleSelections,
        [FULL_SIGN_UP_FIELD]: 'skip',
      },
    });
    await stand(host, [2, 3, 4, 5, 6, 7]);
    renderRoute('/host', host);
    expect(
      await findLine('每个人都上过警，没有人能投票，本局没有警长。'),
    ).toBeVisible();
  });

  it('警长夜里死亡：先处理警徽，提醒上帝不要念，再一起公布', async () => {
    const { host } = await startElection(() => 3);
    await stand(host, [3]);
    await goOn(host, 'speeches');
    if ((await host.getHostGame()).settlement?.candidate) {
      await runAsHost(host, { type: 'continueAfterCandidate' });
    }
    renderRoute('/host', host);
    expect(
      await screen.findByText(/死亡的牌里有警长，要先处理警徽/),
    ).toBeVisible();
    await press('先处理警徽');
    expect(await screen.findByText('警长要处理警徽，这时不用念')).toBeVisible();
    expect(screen.queryByText('现在请念')).not.toBeInTheDocument();
    const panel = within(screen.getByRole('region', { name: '等待决定' }));
    fireEvent.click(panel.getByText('代为决定'));
    fireEvent.click(panel.getByRole('button', { name: /^2 号/ }));
    fireEvent.click(panel.getByRole('button', { name: '把警徽交给 2 号' }));
    expect(
      await findLine(
        /昨夜死亡的是 3 号玩家。3 号把警徽移交给 2 号。请死亡的玩家发表遗言。/,
      ),
    ).toBeVisible();
  });

  it('竞选中自爆：立刻入夜，天亮后从中断处继续竞选', async () => {
    const { host, wolf, elder } = await startElection((game) =>
      upperSeat(game, 'elder'),
    );
    const others = [2, 3, 4, 5, 6, 7].filter(
      (seat) => seat !== wolf && seat !== elder,
    );
    await stand(host, [wolf, others[0] as number, others[1] as number]);
    renderRoute('/host', host);
    fireEvent.click(await screen.findByText(/可以自爆的牌/));
    const panel = within(
      screen.getByRole('region', { name: `${wolf} 号自爆` }),
    );
    fireEvent.click(
      panel.getByRole('button', { name: new RegExp(`^${others[0]} 号`) }),
    );
    await press(`自爆，指刀 ${others[0]} 号`);
    await press('确认自爆');
    expect(await findLine(`${wolf} 号自爆，立刻入夜。`)).toBeVisible();
    expect(
      screen.getByText(new RegExp(`${wolf} 号指刀 ${others[0]} 号，`)),
    ).toBeVisible();
    await press('天黑，进入下一夜');
    await findLine(/^天黑请闭眼。/);
    cleanup();

    await endNight(host, others[2] as number);
    renderRoute('/host', host);
    expect(
      await findLine(
        `天亮了，死讯稍后公布。继续警长竞选。还在竞选的是 ${others[0]} 号、${others[1]} 号，请从刚才发言的玩家继续。`,
      ),
    ).toBeVisible();
  });

  it('两夜的死讯分开念，只有首夜有遗言', async () => {
    const { host, wolf, elder } = await startElection((game) =>
      upperSeat(game, 'elder'),
    );
    const others = [2, 3, 4, 5, 6, 7].filter(
      (seat) => seat !== wolf && seat !== elder,
    );
    await stand(host, [others[0] as number, others[1] as number]);
    await runAsHost(host, {
      type: 'setSelfDestruct',
      seat: wolf,
      pointedSeat: null,
    });
    await runAsHost(host, { type: 'closeSettlement' });
    await endNight(host, others[2] as number);
    for (const step of ['speeches', 'vote', 'vote-result'] as const) {
      await goOn(host, step);
    }
    renderRoute('/host', host);
    await press('公布第 1 夜的结果');
    expect(
      await findLine(
        `现在公布死讯。第 1 夜死亡的是 ${elder} 号玩家。请死亡的玩家发表遗言。`,
      ),
    ).toBeVisible();
    await press('念完了，继续');
    await screen.findByRole('button', { name: '天亮，公布结果' });
    const hasSecondAttack =
      ((await host.getHostGame()).settlement?.deaths.length ?? 0) > 0;
    await press('天亮，公布结果');
    expect(
      await findLine(
        hasSecondAttack
          ? `现在公布死讯。昨夜死亡的是 ${others[2]} 号玩家。如果有玩家要发动技能，请在手机上选择。`
          : '现在公布死讯。昨夜是平安夜。如果有玩家要发动技能，请在手机上选择。',
      ),
    ).toBeVisible();
  });

  it('两个人先后自爆后，三夜死讯依次念，只有首夜的人有遗言', async () => {
    const playersOf = (game: HostGameView) =>
      [2, 3, 4, 5, 6, 7].filter((seat) => seat !== upperSeat(game, 'wolf'));
    const { host, wolf } = await startElection(
      (game) => playersOf(game)[2] ?? null,
    );
    const [secondWolf, thirdWolf, first, second, third] = playersOf(
      await host.getHostGame(),
    ) as [number, number, number, number, number];
    const blowUp = async (seat: number) => {
      await runAsHost(host, {
        type: 'setSelfDestruct',
        seat,
        pointedSeat: null,
      });
      await runAsHost(host, { type: 'closeSettlement' });
    };
    // Every night needs a wolf that is awake.
    const wakeWolf = (seat: number) =>
      runAsHost(host, {
        type: 'correctCard',
        cardKey: `${seat}:upper`,
        roleId: 'wolf',
        status: 'active',
        allowsSkill: false,
      });
    await stand(host, [second, third]);
    await blowUp(wolf);
    await wakeWolf(secondWolf);
    await endNight(host, second);
    await blowUp(secondWolf);
    await wakeWolf(thirdWolf);
    await endNight(host, third);

    renderRoute('/host', host);
    await press('公布第 1 夜的结果');
    expect(
      await findLine(
        `天亮了。第 1 夜死亡的是 ${first} 号玩家。请死亡的玩家发表遗言。`,
      ),
    ).toBeVisible();
    await press('念完了，继续');
    await press('公布第 2 夜的结果');
    expect(
      await findLine(`现在公布死讯。第 2 夜死亡的是 ${second} 号玩家。`),
    ).toBeVisible();
    await press('念完了，继续');
    await press('天亮，公布结果');
    expect(
      await findLine(
        `现在公布死讯。昨夜死亡的是 ${third} 号玩家。如果有玩家要发动技能，请在手机上选择。`,
      ),
    ).toBeVisible();
  });

  it('首夜的禁言顺延时，发言前同时提醒两个人', async () => {
    const { host, wolf } = await startElection(() => null, 3);
    await stand(host, [wolf === 4 ? 5 : 4]);
    await runAsHost(host, {
      type: 'setSelfDestruct',
      seat: wolf,
      pointedSeat: null,
    });
    await runAsHost(host, { type: 'closeSettlement' });
    await endNight(host, null, 7);
    await goOn(host, 'speeches');
    if ((await host.getHostGame()).election) await goOn(host, 'vote');
    renderRoute('/host', host);
    await press('公布第 1 夜的结果');
    expect(
      await findLine(/第 1 夜是平安夜。3 号玩家今天被禁言。/),
    ).toBeVisible();
    await press('念完了，继续');
    await press('天亮，公布结果');
    await findLine(/昨夜是平安夜。7 号玩家今天被禁言。/);
    await press('念完了，继续');
    expect(
      await findLine('现在开始发言。3 号、7 号被禁言，只能用手势。'),
    ).toBeVisible();
  });

  it('上帝可以直接更正谁是警长', async () => {
    const { host } = await startElection();
    await stand(host, [4]);
    await goOn(host, 'speeches');
    await runAsHost(host, { type: 'closeSettlement' });
    renderRoute('/host', host);
    const field = await screen.findByRole('combobox', { name: '警长' });
    expect(field).toHaveValue('4');
    fireEvent.change(field, { target: { value: '6' } });
    await screen.findByText('上帝更正：6 号是警长', { exact: false });
    expect((await host.getHostGame()).sheriff?.seat).toBe(6);
  });
});

describe('警长竞选：玩家端', () => {
  it('在手机上选择上警，发言时可以退水', async () => {
    const { host, playerAt } = await startElection();
    renderRoute('/join', playerAt(4));
    expect(await findLine('竞选警长 · 已选 0/6')).toBeVisible();
    await press('上警');
    expect(await screen.findByText(/你选择了上警/)).toBeVisible();
    await stand(host, [5]);
    expect(await screen.findByText('正在竞选的是 4 号、5 号。')).toBeVisible();
    await press('退水');
    await press('确认退水');
    expect(
      await screen.findByText('正在竞选的是 5 号。已退水：4 号。'),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '退水' }),
    ).not.toBeInTheDocument();
  });

  it('没有上警的人投票选警长；计票后看到当选的人', async () => {
    const { host, playerAt } = await startElection();
    await stand(host, [2, 3]);
    await goOn(host, 'speeches');
    renderRoute('/join', playerAt(4));
    expect(await findLine('警长投票 · 已投 0/4')).toBeVisible();
    await press(/^3 号/);
    await press('投给 3 号');
    expect(await screen.findByText(/你投了 3 号。/)).toBeVisible();
    await goOn(host, 'vote');
    await goOn(host, 'vote-result');
    expect(await screen.findByText('3 号当选警长。')).toBeVisible();
  });

  it('举手报名时不放自爆按钮；一开始发言人人都有私密操作，只有普狼打开后能自爆', async () => {
    const { host, wolf, elder, playerAt } = await startElection();
    const summary = '私密操作（只有你能看）';
    for (const seat of [wolf, elder]) {
      renderRoute('/join', playerAt(seat));
      await findLine('竞选警长 · 已选 0/6');
      expect(screen.queryByText(summary)).not.toBeInTheDocument();
      cleanup();
    }
    await stand(host, [2, 3]);
    const other = renderRoute('/join', playerAt(elder));
    fireEvent.click(await screen.findByText(summary));
    expect(
      screen.getByText(/你现在生效的牌没有可以在发言时使用的技能。/),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /自爆/ }),
    ).not.toBeInTheDocument();
    other.unmount();

    renderRoute('/join', playerAt(wolf));
    fireEvent.click(await screen.findByText(summary));
    // Choosing the same seat again takes it back.
    await press(/^1 号/);
    await press('自爆，指刀 1 号');
    await press('取消');
    await press(/^1 号/);
    await press('自爆，不指刀');
    await press('确认自爆');
    expect(await findLine('有人自爆')).toBeVisible();
    expect(screen.getByText(`${wolf} 号自爆，立刻入夜。`)).toBeVisible();
    expect((await host.getHostGame()).pointedAttack).toBeNull();
  });

  it('指刀只显示给当夜选刀的狼', async () => {
    const { host, wolf, elder, playerAt } = await startElection();
    await stand(host, [2, 3]);
    await runAsHost(host, {
      type: 'setSelfDestruct',
      seat: wolf,
      pointedSeat: 1,
    });
    await runAsHost(host, { type: 'closeSettlement' });
    // Makes sure that a player is awake with the wolves in this night.
    await runAsHost(host, {
      type: 'correctCard',
      cardKey: `${elder}:upper`,
      roleId: 'wolf',
      status: 'active',
      allowsSkill: false,
    });
    await runAsHost(host, {
      type: 'advanceNight',
      stepId: 'elder',
      passIfMissing: true,
    });
    renderRoute('/join', playerAt(elder));
    await press('打开并行动');
    expect(
      await screen.findByText(new RegExp(`^${wolf} 号自爆时指刀 1 号。`)),
    ).toBeVisible();
    cleanup();

    renderRoute('/host', host);
    expect(await screen.findByText('自爆指刀')).toBeVisible();
    expect(
      screen.getByRole('heading', { name: /^除隐狼以外的狼人请睁眼。/ }),
    ).not.toHaveTextContent('指刀');
  });

  it('竞选中自爆的人，回到竞选后不能投票，上帝也不能代投', async () => {
    const { host, wolf, playerAt } = await startElection();
    const [first, second] = [2, 3, 4, 5, 6, 7].filter((seat) => seat !== wolf);
    // The wolf has not stood, so before the blast it had a vote.
    await stand(host, [first as number, second as number]);
    await runAsHost(host, {
      type: 'setSelfDestruct',
      seat: wolf,
      pointedSeat: null,
    });
    await runAsHost(host, { type: 'closeSettlement' });
    await endNight(host, null);
    renderRoute('/join', playerAt(wolf));
    expect(
      await screen.findByText(
        `正在竞选的是 ${first} 号、${second} 号。已自爆：${wolf} 号。`,
      ),
    ).toBeVisible();
    await goOn(host, 'speeches');
    expect(await findLine('警长投票 · 已投 0/3')).toBeVisible();
    expect(
      screen.getByText(`${wolf} 号在竞选中自爆，不能投警长票。`),
    ).toBeVisible();
    expect(screen.getByText('你不能参加这次投票。')).toBeVisible();
    cleanup();

    renderRoute('/host', host);
    expect(
      await findLine(new RegExp(`自爆的 ${wolf} 号不能投。$`)),
    ).toBeVisible();
    expect(
      screen.queryByRole('combobox', { name: new RegExp(`^${wolf} 号`) }),
    ).not.toBeInTheDocument();
  });

  it('死去的警长在自己的手机上移交警徽', async () => {
    const { host, playerAt } = await startElection(() => 3);
    await stand(host, [3]);
    await goOn(host, 'speeches');
    if ((await host.getHostGame()).settlement?.candidate) {
      await runAsHost(host, { type: 'continueAfterCandidate' });
    }
    await runAsHost(host, { type: 'closeSettlement' });
    renderRoute('/join', playerAt(3));
    await press('打开并行动');
    expect(await screen.findByText(/你是警长，你的/)).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /^1 号/ }),
    ).not.toBeInTheDocument();
    await press(/^2 号/);
    await press('把警徽交给 2 号');
    expect(await screen.findByText('3 号把警徽移交给 2 号。')).toBeVisible();
  });
});
