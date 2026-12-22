/* global process */

// Walks a single identity room through create, join, seat, lock, unlock, deal and
// reveal with isolated browsers, checks what each one may see, and saves
// screenshots.
//
//   node qa/room-flow/capture.mjs [app origin] [Chrome debugging port]

import { assert, connectDevices, sleep } from '../lib/devices.mjs';

// The configuration pages stay mounted but hidden, with footers of their own.
const ROOM_FOOTER = '.configuration-mount + .page-card .configuration-footer';

const { openDevice, browserErrors, receivedBy, disconnect } =
  await connectDevices({
    appOrigin: process.argv[2] ?? 'http://127.0.0.1:4178',
    debuggingPort: process.argv[3] ?? '9222',
    directory: import.meta.url,
  });

const devices = [];
try {
  const host = await openDevice('host', '/host', 390, 844);
  const first = await openDevice('first', '/join', 375, 812);
  const second = await openDevice('second', '/join', 320, 568);
  devices.push(host, first, second);

  await host.evaluate(
    `[...document.querySelectorAll('.game-mode-selector label')].find((label) => label.offsetParent && label.textContent.includes('单身份')).click()`,
  );
  await host.waitFor('配置游戏');
  await host.click('确认配置并创建房间');
  await host.waitFor('房间已创建');
  const code = await host.evaluate(
    "document.querySelector('.room-code').textContent.trim()",
  );
  assert(/^\d{6}$/.test(code), 'host sees a six-digit code');

  for (const [device, nickname] of [
    [first, '月光'],
    [second, '星星'],
  ]) {
    await device.fill('#room-code', code);
    await device.fill('#nickname', nickname);
    await device.click('加入房间');
    await device.waitFor('等待发牌');
  }
  await host.waitFor('星星');
  await host.screenshot('01-host-lobby-390.png', '#zone-room-players');
  await second.screenshot('02-player-lobby-320.png');

  await second.fill('#player-seat-number', '1');
  await second.click('保存座位号');
  await second.waitFor('这个座位已经有人了');
  await second.fill('#player-seat-number', '7');
  await second.click('保存座位号');
  await second.waitFor('7 号，等待发牌');
  await second.screenshot('03-player-seat-320.png', '#zone-player-seat');
  assert(true, 'a taken seat is refused and a free one accepted');

  await host.waitFor('7 号 · 已加入');
  await host.click('用演示玩家补满');
  await host.waitFor('人已到齐，请核对座位。');
  await host.click('下移月光');
  await first.waitFor('2 号，等待发牌');
  assert(true, 'a move by the host reaches the player');

  await host.click('锁定名单');
  await first.waitFor('马上发牌');
  const late = await openDevice('late', '/join', 375, 812);
  devices.push(late);
  await late.fill('#room-code', code);
  await late.fill('#nickname', '晚到');
  await late.click('加入房间');
  await late.waitFor('上帝已经锁定名单');
  await host.screenshot('04-host-locked-390.png', ROOM_FOOTER);
  await host.click('解除锁定');
  await first.waitFor('等待发牌');
  assert(true, 'unlocking returns players to the lobby');

  await host.click('锁定名单');
  await first.waitFor('马上发牌');
  await host.click('发牌', ROOM_FOOTER);
  await host.screenshot('05-host-deal-confirm-390.png');
  await host.click('确认发牌', '.role-dialog');
  await first.waitFor('准备看牌');
  await second.waitFor('准备看牌');

  await first.click('查看我的身份');
  await first.waitFor('你的身份是');
  await first.screenshot('06-player-identity-375.png', '#zone-player-identity');
  const mine = await first.evaluate(
    "document.querySelector('.role-name').textContent",
  );

  await host.waitFor('已看牌 1 / 2 人');
  await host.click('查看全场身份');
  await host.waitFor('隐藏全场身份');
  await host.screenshot('07-host-identities-390.png', '#zone-room-identities');
  const table = await host.evaluate(
    `[...document.querySelectorAll('.host-identity-list > li')].map((item) => ({
      seat: item.querySelector('.seat-number strong').textContent,
      name: item.querySelector('.room-player-name strong').textContent,
      role: item.querySelector('.host-identity-role').textContent.trim(),
    }))`,
  );
  assert(table.length === 9, 'host sees nine identities');
  assert(
    table.find((entry) => entry.name === '月光')?.role === mine,
    'the player and the host agree on the identity',
  );

  await first.reload();
  await first.waitFor('2 号，准备看牌');
  await first.waitFor('你的身份已遮盖');
  await host.reload();
  await host.waitFor('身份已经发放');
  assert(true, 'both sides resume after a refresh, covered');

  await sleep(300);
  const seenBySecond = receivedBy('second');
  const roleNames = [...new Set(table.map((entry) => entry.role))];
  assert(seenBySecond.includes('星星'), 'network recording works');
  assert(
    ![...roleNames, '月光', 'roleId', 'assignments'].some((word) =>
      seenBySecond.includes(word),
    ),
    'before revealing, a player received no role and no other nickname',
  );
  const seenByFirst = receivedBy('first');
  assert(
    seenByFirst.includes(mine) &&
      !roleNames
        .filter((role) => !mine.includes(role))
        .some((role) => seenByFirst.includes(`"name":"${role}"`)),
    'after revealing, a player received only their own role',
  );

  await host.click('解散房间并返回配置');
  await host.click('解散房间', '.role-dialog');
  await host.waitFor('配置游戏');
  await first.waitFor('上帝已经解散了这个房间');
  assert(true, 'closing the room sends players back');
  assert(
    browserErrors.length === 0,
    `no page errors ${browserErrors.join(' | ')}`,
  );
} finally {
  await Promise.all(devices.map((device) => device.close().catch(() => {})));
  disconnect();
}
