import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '../app/App';
import { createMemoryAppRouter } from '../app/router';
import { FIRST_DUAL_BOARD } from '../domain/dual/first-board';
import type {
  HostCommand,
  HostHandEntry,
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

/** Deals rooms until the player in seat 2 holds the wanted kind of hand. */
async function dealTo(
  isWanted: (entry: HostHandEntry) => boolean,
  options: { realPlayers?: number } = {},
) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const backend = createTestBackend();
    const host = backend.createDevice();
    const { code } = await host.createRoom(TEST_DUAL_BOARD);
    const players: RoomGateway[] = [];
    for (let index = 0; index < (options.realPlayers ?? 1); index += 1) {
      const device = backend.createDevice();
      await device.joinRoom({ roomCode: code, nickname: `真人${index + 1}` });
      players.push(device);
    }
    if (players.length < 6) await runAsHost(host, { type: 'fillDemoPlayers' });
    await runAsHost(host, { type: 'lockRoster' });
    await runAsHost(host, { type: 'dealRoles' });
    const identities = await host.getAllIdentities();
    if (identities.mode !== 'dual') throw new Error('wrong mode');
    const entry = identities.entries[0] as HostHandEntry;
    if (isWanted(entry)) {
      return { host, player: players[0] as RoomGateway, players, entry };
    }
  }
  throw new Error('no suitable deal');
}

async function revealHand() {
  fireEvent.click(await screen.findByRole('button', { name: '查看我的牌' }));
  await screen.findByRole('button', { name: '隐藏我的牌' });
}

function shownCards(): string[] {
  return [...document.querySelectorAll('.dual-hand-card .role-name')].map(
    (element) => element.textContent ?? '',
  );
}

describe('双身份：上帝端', () => {
  it('默认进入双身份配置，展示固定板的 13 张牌', async () => {
    renderRoute('/host', createTestBackend().createDevice());
    await screen.findByRole('heading', { name: '配置双身份' });
    expect(screen.getByText('7 人 · 13 张牌')).toBeVisible();
    for (const role of FIRST_DUAL_BOARD.roles) {
      expect(
        screen.getByRole('button', { name: `查看${role.name}角色说明` }),
      ).toBeVisible();
    }
    expect(screen.getByRole('radio', { name: /最多 2 名/ })).toBeChecked();
  });

  it('把白痴改为神职后，牌表和房间页都跟着变', async () => {
    renderRoute('/host', createTestBackend().createDevice());
    await screen.findByRole('heading', { name: '配置双身份' });
    const cardsIn = (heading: string) =>
      within(
        screen.getByRole('heading', { name: heading })
          .parentElement as HTMLElement,
      );
    const idiot = { name: '查看白痴角色说明' };
    expect(cardsIn('平民牌 · 7 张').getByRole('button', idiot)).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: /^神职/ }));
    expect(cardsIn('神职牌 · 4 张').getByRole('button', idiot)).toBeVisible();
    expect(
      cardsIn('平民牌 · 6 张').queryByRole('button', idiot),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /^平民/ }));
    expect(cardsIn('平民牌 · 7 张').getByRole('button', idiot)).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: /^神职/ }));
    fireEvent.click(screen.getByRole('button', { name: '确认配置并创建房间' }));
    await screen.findByRole('heading', { name: '房间已创建' });
    expect(cardsIn('神职牌').getByRole('button', idiot)).toBeVisible();
  });

  it('切换玩法后再切回来，之前的选择还在', async () => {
    renderRoute('/host', createTestBackend().createDevice());
    fireEvent.click(await screen.findByRole('radio', { name: /最多 1 名/ }));
    fireEvent.click(screen.getByRole('radio', { name: /^单身份/ }));
    expect(screen.getByRole('heading', { name: '配置游戏' })).toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: /^双身份/ }));
    expect(screen.getByRole('radio', { name: /最多 1 名/ })).toBeChecked();
  });

  it('从建房到发牌：上帝占 1 号，表里每人两张、上帝一张', async () => {
    renderRoute('/host', createTestBackend().createDevice());
    fireEvent.click(
      await screen.findByRole('button', { name: '确认配置并创建房间' }),
    );
    expect(await screen.findByText('上帝（你）')).toBeVisible();
    expect(screen.getByText('还差 6 位玩家。')).toBeVisible();

    fireEvent.click(
      screen.getByRole('button', { name: '用演示玩家补满 6 个空位' }),
    );
    expect(await screen.findByLabelText('小满的座位号')).toHaveValue(2);
    fireEvent.click(await screen.findByRole('button', { name: '锁定名单' }));
    fireEvent.click(await screen.findByRole('button', { name: '发牌' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: '确认发牌',
      }),
    );

    // Demo players confirm by themselves, so the room is ready at once.
    await screen.findByRole('heading', { name: '全员准备好了' });
    expect(screen.getByText('已确认上下牌 6 / 6 人')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '查看全场身份' }));
    await screen.findByRole('button', { name: '隐藏全场身份' });
    const cards = [
      ...document.querySelectorAll('.host-hand-card .host-identity-role'),
    ].map((element) => element.textContent);
    expect(cards.sort()).toEqual(
      FIRST_DUAL_BOARD.roles.map((role) => role.name).sort(),
    );
    expect(screen.getAllByText('金宝宝').length).toBeGreaterThan(0);
  });

  it('正在查看全场身份时，玩家换了上下牌会跟着更新', async () => {
    const { host, player, entry } = await dealTo(() => true);
    renderRoute('/host', host);
    fireEvent.click(
      await screen.findByRole('button', { name: '查看全场身份' }),
    );
    await screen.findByText('还没有确认');

    await act(async () => {
      await player.runPlayerCommand({ type: 'confirmHand', upperIndex: 1 });
    });
    await screen.findByRole('heading', { name: '全员准备好了' });
    const row = (
      await screen.findByText('真人1', {
        selector: '.host-identity-list strong',
      })
    ).closest('li') as HTMLElement;
    await within(row).findByText('已确认上下牌');
    expect(
      [...row.querySelectorAll('.host-identity-role')].map(
        (element) => element.textContent,
      ),
    ).toEqual([entry.lower.name, entry.upper.name]);
  });
});

describe('双身份：玩家端', () => {
  it('发牌后默认遮盖，页面里没有任何牌名', async () => {
    const { player, entry } = await dealTo(() => true);
    renderRoute('/join', player);
    await screen.findByRole('heading', { name: '2 号，请排上下牌' });
    expect(screen.getByText('你的两张牌已遮盖')).toBeVisible();
    expect(document.body.textContent).not.toContain(entry.upper.name);
    expect(document.body.textContent).not.toContain(entry.lower.name);
  });

  it('可以交换上下牌，确认后上帝看到同样的顺序', async () => {
    const { host, player, entry } = await dealTo(() => true, {
      realPlayers: 2,
    });
    renderRoute('/join', player);
    await revealHand();
    expect(shownCards()).toEqual([entry.upper.name, entry.lower.name]);

    fireEvent.click(screen.getByRole('button', { name: '交换上下牌' }));
    expect(shownCards()).toEqual([entry.lower.name, entry.upper.name]);
    fireEvent.click(screen.getByRole('button', { name: '确认这个顺序' }));
    expect(
      await screen.findByRole('heading', { name: '2 号，等待其他玩家' }),
    ).toBeVisible();
    expect(
      await screen.findByRole('button', { name: '重新调整' }),
    ).toBeVisible();
    expect(shownCards()).toEqual([entry.lower.name, entry.upper.name]);

    const identities = await host.getAllIdentities();
    expect(identities.mode === 'dual' && identities.entries[0]).toMatchObject({
      upper: { name: entry.lower.name },
      lower: { name: entry.upper.name },
      isConfirmed: true,
    });
  });

  it('全员确认后不能再调整', async () => {
    const { player } = await dealTo(() => true);
    renderRoute('/join', player);
    await revealHand();
    fireEvent.click(screen.getByRole('button', { name: '确认这个顺序' }));
    expect(
      await screen.findByRole('heading', { name: '2 号，准备好了' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '重新调整' }),
    ).not.toBeInTheDocument();
  });

  it('金宝宝确认顺序之后才看到提示，知道后不再出现', async () => {
    const { player } = await dealTo((entry) => entry.isGoldBaby);
    renderRoute('/join', player);
    await revealHand();
    expect(screen.queryByText('你知道你是金宝宝吗？')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认这个顺序' }));
    const notice = await screen.findByRole('alertdialog', {
      name: '你知道你是金宝宝吗？',
    });
    fireEvent.click(within(notice).getByRole('button', { name: '我知道了' }));
    expect(
      await screen.findByText('你属于好人阵营，并且是金宝宝。'),
    ).toBeVisible();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('还没点“我知道了”就被遮盖，下次查看时仍会提示', async () => {
    const { player } = await dealTo((entry) => entry.isGoldBaby);
    renderRoute('/join', player);
    await revealHand();
    fireEvent.click(screen.getByRole('button', { name: '确认这个顺序' }));
    await screen.findByRole('alertdialog');

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(document.body.textContent).not.toContain('金宝宝');
    await revealHand();
    expect(screen.getByRole('alertdialog')).toBeVisible();
  });

  it('不是金宝宝的玩家不会看到提示；狼人会知道自己的阵营', async () => {
    const { player } = await dealTo(
      (entry) =>
        entry.upper.group === 'werewolf' || entry.lower.group === 'werewolf',
    );
    renderRoute('/join', player);
    await revealHand();
    expect(screen.getByText(/你属于狼人阵营/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '确认这个顺序' }));
    await screen.findByRole('heading', { name: '2 号，准备好了' });
    expect(document.body.textContent).not.toContain('金宝宝');
  });
});
