/* global process */

// Walks a dual identity room with the host and six real players through dealing
// and ordering two cards each, checks what each one may see, and saves
// screenshots.
//
//   node qa/dual-deal/capture.mjs [app origin] [Chrome debugging port]

import { assert, connectDevices, sleep } from '../lib/devices.mjs';

const ROOM_FOOTER = '.configuration-mount + .page-card .configuration-footer';

const { openDevice, browserErrors, receivedBy, disconnect } =
  await connectDevices({
    appOrigin: process.argv[2] ?? 'http://127.0.0.1:4178',
    debuggingPort: process.argv[3] ?? '9222',
    directory: import.meta.url,
  });

const SHOWN_CARDS = `[...document.querySelectorAll('.dual-hand-card .role-name')].map((element) => element.textContent)`;
const HOST_TABLE = `[...document.querySelectorAll('.host-identity-list > li')].map((item) => ({
  seat: item.querySelector('.seat-number strong').textContent,
  name: item.querySelector('.room-player-name strong').textContent,
  cards: [...item.querySelectorAll('.host-identity-role')].map((role) => role.textContent.trim()),
  isGoldBaby: Boolean(item.querySelector('.gold-baby-badge')),
}))`;

const devices = [];
try {
  const host = await openDevice('host', '/host', 390, 844);
  devices.push(host);
  await host.waitFor('配置双身份');
  await host.screenshot('01-host-config-390.png');
  await host.screenshot('02-host-rules-390.png', '#zone-dual-rules');
  await host.click('确认配置并创建房间');
  await host.waitFor('房间已创建');
  const code = await host.evaluate(
    "document.querySelector('.room-code').textContent.trim()",
  );

  const names = ['月光', '星星', '流云', '晚风', '初雪', '山岚'];
  const players = await Promise.all(
    names.map((name, index) =>
      openDevice(name, '/join', index === 1 ? 320 : 375, 812),
    ),
  );
  devices.push(...players);
  for (const [index, player] of players.entries()) {
    await player.fill('#room-code', code);
    await player.fill('#nickname', names[index]);
    await player.click('加入房间');
    await player.waitFor(`${index + 2} 号，等待发牌`);
  }
  assert(true, 'six players take seats 2 to 7');
  await host.waitFor('人已到齐，请核对座位。');
  await host.screenshot('03-host-lobby-390.png', '#zone-room-players');
  await host.click('锁定名单');
  await host.click('发牌', ROOM_FOOTER);
  await host.click('确认发牌', '.role-dialog');
  await Promise.all(players.map((player) => player.waitFor('请排上下牌')));

  await sleep(300);
  const roleNames = [
    '狼王',
    '普狼',
    '隐狼',
    '预言家',
    '女巫',
    '猎人',
    '禁言长老',
    '乌鸦',
    '守墓人',
    '定序王子',
    '炸弹人',
    '白痴',
    '老流氓',
  ];
  for (const player of players) {
    const received = receivedBy(player.name);
    assert(
      received.includes(player.name) &&
        ![...roleNames, ...names.filter((name) => name !== player.name)].some(
          (word) => received.includes(word),
        ) &&
        !/gold|金宝宝/i.test(received),
      `${player.name} received no card, no other name and no gold baby hint`,
    );
  }

  await host.click('查看全场身份');
  await host.waitFor('隐藏全场身份');
  await host.screenshot('04-host-identities-390.png', '#zone-room-identities');
  const dealt = await host.evaluate(HOST_TABLE);
  assert(
    JSON.stringify(dealt.flatMap((row) => row.cards).sort()) ===
      JSON.stringify([...roleNames].sort()),
    'host and players together hold exactly the 13 cards',
  );
  const goldBabies = dealt.filter((row) => row.isGoldBaby);
  assert(
    goldBabies.length >= 1 && goldBabies.length <= 2,
    `gold babies within the limit: ${goldBabies.length}`,
  );

  let hasGoldPicture = false;
  let hasPlainPicture = false;
  for (const [index, player] of players.entries()) {
    const row = dealt.find((entry) => entry.name === player.name);
    await player.click('查看我的牌');
    await player.waitFor('隐藏我的牌');
    const before = await player.evaluate(SHOWN_CARDS);
    const swaps = index % 2 === 0;
    if (swaps) await player.click('交换上下牌');
    if (index === 1) {
      await player.screenshot(
        '05-player-hand-320.png',
        '#zone-player-identity',
      );
    }
    await player.click('确认这个顺序');
    await player.waitFor(
      index === players.length - 1 ? '准备好了' : '等待其他玩家',
    );

    const mayBeGold = row.isGoldBaby;
    if (mayBeGold) {
      await player.waitFor('你知道你是金宝宝吗？');
      if (!hasGoldPicture) {
        hasGoldPicture = true;
        await player.screenshot('06-gold-baby.png', '#zone-player-identity');
      }
      await player.click('我知道了');
      await player.waitFor('你属于好人阵营，并且是金宝宝。');
    } else {
      await sleep(200);
      const text = await player.evaluate('document.body.textContent');
      if (text.includes('金宝宝')) throw new Error('unexpected gold baby hint');
      if (!hasPlainPicture && index !== players.length - 1) {
        hasPlainPicture = true;
        await player.screenshot(
          '07-player-confirmed.png',
          '#zone-player-identity',
        );
      }
    }
    const after = await player.evaluate(SHOWN_CARDS);
    const expected = swaps ? [...before].reverse() : before;
    if (JSON.stringify(after) !== JSON.stringify(expected)) {
      throw new Error(`${player.name}: the confirmed order is not shown`);
    }
    row.confirmed = after;
  }
  assert(true, 'only gold babies were told, after confirming');

  await host.waitFor('全员准备好了');
  await sleep(300);
  const final = await host.evaluate(HOST_TABLE);
  assert(
    dealt
      .filter((row) => row.confirmed)
      .every(
        (row) =>
          JSON.stringify(
            final.find((entry) => entry.name === row.name).cards,
          ) === JSON.stringify(row.confirmed),
      ),
    'the open host table follows every confirmed order',
  );

  const [first] = players;
  await first.reload();
  await first.waitFor('2 号，准备好了');
  await first.waitFor('你的两张牌已遮盖');
  assert(
    !(await first.evaluate(
      "[...document.querySelectorAll('button')].some((button) => button.textContent.includes('重新调整'))",
    )),
    'after a refresh the player is back, covered and locked',
  );

  for (const player of players) {
    const row = dealt.find((entry) => entry.name === player.name);
    const received = receivedBy(player.name);
    const foreign = roleNames.filter(
      (role) => !row.cards.includes(role) && received.includes(`"${role}"`),
    );
    if (foreign.length > 0) throw new Error(`${player.name} saw ${foreign}`);
  }
  assert(true, 'nobody ever received a card of somebody else');
  assert(
    browserErrors.length === 0,
    `no page errors ${browserErrors.join(' | ')}`,
  );
} finally {
  await Promise.all(devices.map((device) => device.close().catch(() => {})));
  disconnect();
}
