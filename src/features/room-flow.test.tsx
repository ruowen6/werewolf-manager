import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../app/App';
import { createMemoryAppRouter } from '../app/router';
import type { HostCommand, RoomGateway } from '../domain/rooms/gateway';
import { DRAFT_BOARD_SETUP } from '../domain/rules/draft-board-setup';
import { createTestBackend, TEST_BOARD } from '../test/room-backend';
import { IDENTITY_REVEAL_TIMEOUT_MS } from './player/IdentityRevealCard';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
});

function renderRoute(
  path: string,
  gateway: RoomGateway = createTestBackend().createDevice(),
) {
  return render(
    <App gateway={gateway} appRouter={createMemoryAppRouter([path])} />,
  );
}

async function runAsHost(host: RoomGateway, command: HostCommand) {
  const room = await host.resumeHostRoom();
  return host.runHostCommand(command, { expectedVersion: room?.version ?? -1 });
}

async function openHostConfiguration(gateway?: RoomGateway) {
  renderRoute('/host', gateway);
  fireEvent.click(await screen.findByRole('radio', { name: /^单身份/ }));
  await screen.findByRole('heading', { name: '配置游戏' });
}

async function createHostRoom(backend = createTestBackend()) {
  const gateway = backend.createDevice();
  await openHostConfiguration(gateway);
  fireEvent.click(screen.getByRole('button', { name: '确认配置并创建房间' }));
  const roomCode = await screen.findByText(/^\d{6}$/, {
    selector: '.room-code',
  });
  return { backend, gateway, roomCode: roomCode.textContent ?? '' };
}

async function createFullHostRoom() {
  const opened = await createHostRoom();
  fireEvent.click(
    screen.getByRole('button', { name: '用演示玩家补满 9 个空位' }),
  );
  await screen.findByText('人已到齐，请核对座位。');
  return opened;
}

/** Joins through the page while another device hosts the room. */
async function joinPlayer() {
  const backend = createTestBackend();
  const host = backend.createDevice();
  const { code } = await host.createRoom(TEST_BOARD);
  const player = backend.createDevice();
  const view = renderRoute('/join', player);
  fireEvent.change(await screen.findByLabelText('六位房间号'), {
    target: { value: code },
  });
  fireEvent.change(screen.getByLabelText('昵称'), {
    target: { value: '阿蓝' },
  });
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  await screen.findByRole('heading', { name: '1 号，等待发牌' });
  return { backend, host, player, code, view };
}

async function joinDealtRoom() {
  const joined = await joinPlayer();
  await runAsHost(joined.host, { type: 'fillDemoPlayers' });
  await runAsHost(joined.host, { type: 'lockRoster' });
  await runAsHost(joined.host, { type: 'dealRoles' });
  await screen.findByRole('heading', { name: '1 号，准备看牌' });
  const identities = await joined.host.getAllIdentities();
  const roleName =
    identities.mode === 'single' ? (identities.entries[0]?.roleName ?? '') : '';
  const role = DRAFT_BOARD_SETUP.roles.find(({ name }) => name === roleName);
  return { ...joined, roleName, skillSummary: role?.summary ?? '' };
}

async function revealIdentity(roleName: string) {
  fireEvent.click(screen.getByRole('button', { name: '查看我的身份' }));
  await screen.findByRole('heading', { name: roleName });
}

describe('上帝流程', () => {
  it('从首页点击我是上帝后直接进入配置界面', async () => {
    renderRoute('/');
    fireEvent.click(screen.getByRole('link', { name: /我是上帝/ }));

    expect(
      await screen.findByRole('heading', { name: '配置双身份' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /^单身份/ }));
    expect(
      screen.getByRole('heading', { name: '选择人数' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '角色库' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Details · 地方规则' }),
    ).toBeInTheDocument();
  });

  it('可以通过快捷按钮或输入框选择 7 到 13 人', async () => {
    await openHostConfiguration();
    const countInput = screen.getByLabelText('玩家人数');

    fireEvent.click(screen.getByRole('button', { name: '12' }));
    expect(countInput).toHaveValue(12);

    fireEvent.change(countInput, { target: { value: '14' } });
    expect(screen.getByText('请输入 7 到 13 之间的整数。')).toBeInTheDocument();
    expect(countInput).toHaveAttribute('aria-invalid', 'true');
  });

  it('置顶导航显示房间状态并可展开分区入口', async () => {
    await openHostConfiguration();
    const navigation = screen.getByRole('navigation', {
      name: '房间分区导航',
    });
    const toggle = within(navigation).getByRole('button', {
      name: /待创建.*前往分区/,
    });

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(navigation).getByRole('button', { name: /角色库/ }),
    ).toBeVisible();
    expect(
      within(navigation).getByRole('button', { name: /地方规则/ }),
    ).toBeVisible();
  });

  it('角色图按钮、加减号和移除操作会更新卡牌数量', async () => {
    await openHostConfiguration();
    const villagerCount = screen.getByLabelText('村民数量');

    expect(villagerCount).toHaveTextContent('3');
    fireEvent.click(screen.getByRole('button', { name: '添加一张村民' }));
    expect(villagerCount).toHaveTextContent('4');
    fireEvent.click(screen.getByRole('button', { name: '减少一张村民' }));
    expect(villagerCount).toHaveTextContent('3');
    fireEvent.click(screen.getByRole('button', { name: '移除全部村民' }));
    expect(villagerCount).toHaveTextContent('0');
    expect(
      screen.queryByRole('button', { name: '移除全部村民' }),
    ).not.toBeInTheDocument();
  });

  it('角色阵营可以各自折叠和展开', async () => {
    await openHostConfiguration();
    const villagerGroup = screen.getByRole('button', { name: /村民阵营/ });

    expect(villagerGroup).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(villagerGroup);
    expect(villagerGroup).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.queryByRole('button', { name: '添加一张村民' }),
    ).not.toBeInTheDocument();

    fireEvent.click(villagerGroup);
    expect(screen.getByRole('button', { name: '添加一张村民' })).toBeVisible();
  });

  it('按角色聚类规则，并只显示当前所选角色的草稿规则', async () => {
    await openHostConfiguration();
    // The dual identity page stays mounted, with rules of the same name.
    const page = within(
      document.querySelector(
        '.configuration-mount > div:not([hidden])',
      ) as HTMLElement,
    );

    expect(page.getByText('狼人胜利方式')).toBeVisible();
    const seerRules = screen.getByRole('button', { name: /预言家相关规则/ });
    const witchRules = screen.getByRole('button', { name: /女巫相关规则/ });
    expect(seerRules).toHaveAttribute('aria-expanded', 'false');
    expect(witchRules).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(seerRules);
    fireEvent.click(witchRules);
    expect(page.getByText('预言家查验结果')).toBeVisible();
    expect(page.getByText('女巫同夜用药')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '移除全部女巫' }));
    expect(page.queryByText('女巫同夜用药')).not.toBeInTheDocument();
    expect(page.getByText('预言家查验结果')).toBeInTheDocument();
  });

  it('没有狼人时不能创建房间', async () => {
    await openHostConfiguration();
    fireEvent.click(screen.getByRole('button', { name: '移除全部狼人' }));
    fireEvent.click(screen.getByRole('button', { name: '移除全部狼王' }));
    for (let index = 0; index < 3; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: '添加一张村民' }));
    }

    expect(screen.getByText('至少需要 1 张狼人阵营的牌')).toBeVisible();
    expect(
      screen.getByRole('button', { name: '确认配置并创建房间' }),
    ).toBeDisabled();
  });

  it('调整玩家顺序后自动更新座位号', async () => {
    await createFullHostRoom();
    const playerList = screen.getByRole('list', { name: '玩家与座位' });

    fireEvent.click(screen.getByRole('button', { name: '下移小满' }));
    expect(await screen.findByText('小满已移至 2 号。')).toBeVisible();
    const orderedPlayers = within(playerList).getAllByRole('listitem');
    expect(orderedPlayers[0]).toHaveTextContent('阿岚');
    expect(orderedPlayers[0]).toHaveTextContent('1 号');
    expect(orderedPlayers[1]).toHaveTextContent('小满');
    expect(orderedPlayers[1]).toHaveTextContent('2 号');
  });

  it('上帝可以输入座位号直接调整座位', async () => {
    await createFullHostRoom();
    const playerList = screen.getByRole('list', { name: '玩家与座位' });
    const seatInput = screen.getByLabelText('小满的座位号');

    fireEvent.change(seatInput, { target: { value: '3' } });
    fireEvent.blur(seatInput);

    expect(await screen.findByText('小满已移至 3 号。')).toBeVisible();
    const orderedPlayers = within(playerList).getAllByRole('listitem');
    expect(orderedPlayers[0]).toHaveTextContent('阿岚');
    expect(orderedPlayers[1]).toHaveTextContent('北北');
    expect(orderedPlayers[2]).toHaveTextContent('小满');
    expect(screen.getByLabelText('小满的座位号')).toHaveValue(3);
  });

  it('输入不存在的座位号时提示并恢复原值', async () => {
    await createFullHostRoom();
    const seatInput = screen.getByLabelText('小满的座位号');
    fireEvent.change(seatInput, { target: { value: '10' } });
    fireEvent.blur(seatInput);
    expect(screen.getByText('请输入 1 到 9 之间的整数。')).toBeVisible();
    expect(seatInput).toHaveValue(1);
  });

  it('创建房间后展示房间号，并实时显示加入的玩家', async () => {
    const { backend, roomCode } = await createHostRoom();

    expect(roomCode).toMatch(/^\d{6}$/);
    expect(screen.getByRole('button', { name: '锁定名单' })).toBeDisabled();
    expect(
      within(
        screen.getByRole('navigation', { name: '房间分区导航' }),
      ).getByText(roomCode),
    ).toBeVisible();

    await backend.createDevice().joinRoom({ roomCode, nickname: '阿蓝' });
    expect(await screen.findByText('阿蓝')).toBeVisible();
    expect(screen.getByText('还差 8 位玩家。')).toBeVisible();
  });

  it('上帝可以移出玩家，操作前需要确认', async () => {
    const { backend, roomCode } = await createHostRoom();
    await backend.createDevice().joinRoom({ roomCode, nickname: '阿蓝' });
    fireEvent.click(await screen.findByRole('button', { name: '移出阿蓝' }));

    const dialog = screen.getByRole('alertdialog', { name: '移出阿蓝？' });
    fireEvent.click(within(dialog).getByRole('button', { name: '移出' }));
    expect(await screen.findByText('阿蓝已移出房间。')).toBeVisible();
    expect(screen.queryByText('阿蓝')).not.toBeInTheDocument();
  });

  it('锁定后可以解除，发牌后不能再解除', async () => {
    await createFullHostRoom();
    fireEvent.click(screen.getByRole('button', { name: '锁定名单' }));
    fireEvent.click(await screen.findByRole('button', { name: '解除锁定' }));
    fireEvent.click(await screen.findByRole('button', { name: '锁定名单' }));

    fireEvent.click(await screen.findByRole('button', { name: '发牌' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog', { name: '确认发牌？' })).getByRole(
        'button',
        { name: '确认发牌' },
      ),
    );
    expect(
      await screen.findByRole('heading', { name: '身份已经发放' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '解除锁定' }),
    ).not.toBeInTheDocument();
  });

  it('全场身份默认遮盖，查看后与后端一致，失焦自动隐藏', async () => {
    const { gateway } = await createFullHostRoom();
    await runAsHost(gateway, { type: 'lockRoster' });
    await runAsHost(gateway, { type: 'dealRoles' });
    const reveal = await screen.findByRole('button', { name: '查看全场身份' });
    expect(document.querySelector('.host-identity-list')).toBeNull();

    fireEvent.click(reveal);
    await screen.findByRole('button', { name: '隐藏全场身份' });
    const shown = [...document.querySelectorAll('.host-identity-role')].map(
      (element) => element.textContent,
    );
    const identities = await gateway.getAllIdentities();
    expect(identities.mode).toBe('single');
    expect(shown).toEqual(
      identities.mode === 'single'
        ? identities.entries.map((entry) => entry.roleName)
        : [],
    );

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(document.querySelector('.host-identity-list')).toBeNull();
  });

  it('创建后按阵营展示角色卡，并在可关闭弹窗中显示角色说明', async () => {
    await createHostRoom();

    expect(
      screen.getByRole('button', { name: '查看村民角色说明' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '查看预言家角色说明' }));

    const dialog = screen.getByRole('dialog', { name: '预言家 · 说明' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByText(/查验口径和行动顺序/)).toBeVisible();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('刷新后上帝回到原房间，解散后回到同一种玩法的配置', async () => {
    const { gateway, roomCode } = await createHostRoom();
    cleanup();
    renderRoute('/host', gateway);
    expect(
      await screen.findByText(roomCode, { selector: '.room-code' }),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '解散房间并返回配置' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: '解散房间',
      }),
    );
    expect(
      await screen.findByRole('heading', { name: '配置游戏' }),
    ).toBeVisible();
  });

  it('解散房间后返回配置，并保留之前的选择', async () => {
    const { gateway } = await createHostRoom();
    fireEvent.click(screen.getByRole('button', { name: '解散房间并返回配置' }));
    fireEvent.click(
      within(
        screen.getByRole('alertdialog', { name: '解散这个房间？' }),
      ).getByRole('button', { name: '解散房间' }),
    );

    expect(
      await screen.findByRole('heading', { name: '配置游戏' }),
    ).toBeVisible();
    expect(screen.getByLabelText('村民数量')).toHaveTextContent('3');
    expect(await gateway.resumeHostRoom()).toBeNull();
  });

  it('剪贴板不可用时给出手动复制提示', async () => {
    await createHostRoom();
    fireEvent.click(screen.getByRole('button', { name: '复制房间号' }));

    expect(
      screen.getByText('当前浏览器不支持自动复制，请长按房间号手动复制。'),
    ).toBeInTheDocument();
  });
});

describe('玩家流程', () => {
  it('拒绝不合法房间号并关联可见错误', async () => {
    renderRoute('/join');
    const roomCodeInput = await screen.findByLabelText('六位房间号');
    fireEvent.change(roomCodeInput, { target: { value: '12345' } });
    fireEvent.change(screen.getByLabelText('昵称'), {
      target: { value: '阿蓝' },
    });
    fireEvent.click(screen.getByRole('button', { name: '加入房间' }));

    const error = screen.getByText('请输入完整的 6 位数字房间号。');
    expect(roomCodeInput).toHaveAttribute('aria-invalid', 'true');
    expect(roomCodeInput).toHaveAttribute('aria-describedby', error.id);
  });

  it('房间不存在时说明原因', async () => {
    renderRoute('/join');
    fireEvent.change(await screen.findByLabelText('六位房间号'), {
      target: { value: '123456' },
    });
    fireEvent.change(screen.getByLabelText('昵称'), {
      target: { value: '阿蓝' },
    });
    fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
    expect(
      await screen.findByText('没有找到这个房间，请核对房间号。'),
    ).toBeVisible();
  });

  it('加入后先进入等候室，发牌前没有身份卡', async () => {
    const { host } = await joinPlayer();
    expect(screen.getByText('已到 1/9 人')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: '查看我的身份' }),
    ).not.toBeInTheDocument();

    await runAsHost(host, { type: 'fillDemoPlayers' });
    await runAsHost(host, { type: 'lockRoster' });
    expect(
      await screen.findByRole('heading', { name: '1 号，马上发牌' }),
    ).toBeVisible();
    expect(screen.queryByLabelText('新的座位号')).not.toBeInTheDocument();
  });

  it('玩家可以换到空座位，选到有人的座位时被拒绝', async () => {
    const { backend, code } = await joinPlayer();
    await backend
      .createDevice()
      .joinRoom({ roomCode: code, nickname: '另一位' });
    const seatInput = screen.getByLabelText('新的座位号');

    fireEvent.change(seatInput, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '保存座位号' }));
    expect(
      await screen.findByText('这个座位已经有人了，请选其他空座位。'),
    ).toBeVisible();

    fireEvent.change(seatInput, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: '保存座位号' }));
    expect(
      await screen.findByRole('heading', { name: '8 号，等待发牌' }),
    ).toBeVisible();
    expect(screen.getByText('座位号已调整为 8 号。')).toBeVisible();
  });

  it('发牌后身份默认遮盖且 DOM 不含身份详情', async () => {
    const { roleName, skillSummary } = await joinDealtRoom();

    expect(screen.getByText('你的身份已遮盖')).toBeInTheDocument();
    expect(screen.queryByText(roleName)).not.toBeInTheDocument();
    expect(screen.queryByText(skillSummary)).not.toBeInTheDocument();
  });

  it('主动查看后展示自己的身份，上帝能看到已看牌', async () => {
    const { host, roleName, skillSummary } = await joinDealtRoom();
    await revealIdentity(roleName);

    expect(screen.getByText(skillSummary)).toBeInTheDocument();
    expect(screen.getByText('规则说明')).toBeInTheDocument();
    const room = await host.resumeHostRoom();
    expect(room?.players[0]?.hasViewedIdentity).toBe(true);
  });

  it('主动隐藏后从 DOM 移除角色名称和技能', async () => {
    const { roleName, skillSummary } = await joinDealtRoom();
    await revealIdentity(roleName);
    fireEvent.click(screen.getByRole('button', { name: '隐藏身份' }));

    expect(screen.getByText('你已主动隐藏身份。')).toBeInTheDocument();
    expect(screen.queryByText(roleName)).not.toBeInTheDocument();
    expect(screen.queryByText(skillSummary)).not.toBeInTheDocument();
  });

  it('展示超时后自动隐藏并清除身份详情', async () => {
    const { roleName, skillSummary } = await joinDealtRoom();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await revealIdentity(roleName);

    act(() => {
      vi.advanceTimersByTime(IDENTITY_REVEAL_TIMEOUT_MS);
    });

    expect(
      screen.getByText('展示已超时，身份已自动隐藏。'),
    ).toBeInTheDocument();
    expect(screen.queryByText(roleName)).not.toBeInTheDocument();
    expect(screen.queryByText(skillSummary)).not.toBeInTheDocument();
  });

  it('document hidden 时自动隐藏身份', async () => {
    const { roleName } = await joinDealtRoom();
    await revealIdentity(roleName);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(
      screen.getByText('页面进入后台，身份已自动隐藏。'),
    ).toBeInTheDocument();
    expect(screen.queryByText(roleName)).not.toBeInTheDocument();
  });

  it('window blur 时自动隐藏身份', async () => {
    const { roleName } = await joinDealtRoom();
    await revealIdentity(roleName);

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    expect(
      screen.getByText('窗口失去焦点，身份已自动隐藏。'),
    ).toBeInTheDocument();
    expect(screen.queryByText(roleName)).not.toBeInTheDocument();
  });

  it('读取过程中失焦，身份到达后也不会显示', async () => {
    const { roleName } = await joinDealtRoom();
    fireEvent.click(screen.getByRole('button', { name: '查看我的身份' }));
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '查看我的身份' }),
      ).toBeEnabled(),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText(roleName)).not.toBeInTheDocument();
  });

  it('刷新后玩家回到原座位', async () => {
    const { player } = await joinPlayer();
    cleanup();
    renderRoute('/join', player);
    expect(
      await screen.findByRole('heading', { name: '1 号，等待发牌' }),
    ).toBeVisible();
  });

  it('被上帝移出后回到加入页面并说明原因', async () => {
    const { host } = await joinPlayer();
    const room = await host.resumeHostRoom();
    await runAsHost(host, {
      type: 'removePlayer',
      playerId: room?.players[0]?.id ?? '',
    });
    expect(await screen.findByText('上帝已将你移出房间。')).toBeVisible();
    expect(screen.getByRole('heading', { name: '加入房间' })).toBeVisible();
  });

  it('玩家可以在锁定前离开房间', async () => {
    const { host } = await joinPlayer();
    fireEvent.click(screen.getByRole('button', { name: '离开房间' }));
    fireEvent.click(
      within(
        screen.getByRole('alertdialog', { name: '离开这个房间？' }),
      ).getByRole('button', { name: '离开' }),
    );
    expect(
      await screen.findByRole('heading', { name: '加入房间' }),
    ).toBeVisible();
    expect((await host.resumeHostRoom())?.players).toHaveLength(0);
  });
});

it('未知路由提供友好返回入口', () => {
  renderRoute('/not-a-room');

  expect(
    screen.getByRole('heading', { name: '这里没有正在演示的页面' }),
  ).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '返回首页' })).toHaveAttribute(
    'href',
    '/',
  );
});
