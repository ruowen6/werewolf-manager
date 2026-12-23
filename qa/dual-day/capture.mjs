/* global console, process */

// Plays whole days until one side wins: nights pass without an attack, and
// every day all seven people vote on their own devices. The vote goes to
// whoever stands between the villagers and a wolf card, so good wins.
//
//   node qa/dual-day/capture.mjs [app origin] [Chrome debugging port]

import { assert, connectDevices, sleep } from '../lib/devices.mjs';

const ROOM_FOOTER = '.configuration-mount + .page-card .configuration-footer';
const CONSOLE = '.game-console';
const MAX_ROUNDS = 8;

const { openDevice, browserErrors, receivedBy, disconnect } =
  await connectDevices({
    appOrigin: process.argv[2] ?? 'http://127.0.0.1:4178',
    debuggingPort: process.argv[3] ?? '9222',
    directory: import.meta.url,
  });

const READ_BOARD = `[...document.querySelectorAll('.card-board > li')].map((item) => ({
  seat: Number(item.querySelector('.card-board__seat strong').textContent.match(/\\d+/)[0]),
  cards: [...item.querySelectorAll('.board-card')].map((card) => ({
    name: card.querySelector('.host-identity-role').textContent.trim(),
    status: card.dataset.status,
    group: card.dataset.group,
  })),
}))`;
const HAS = (text) =>
  `[...document.querySelectorAll('${CONSOLE} button, ${CONSOLE} h2, ${CONSOLE} strong')].some((element) => !element.disabled && element.textContent.includes(${JSON.stringify(text)}))`;

const devices = [];
try {
  const host = await openDevice('host', '/host', 390, 844);
  devices.push(host);
  // The election has its own walkthrough in qa/dual-sheriff.
  await host.choose('input[name="sheriff-election"][value="disabled"]');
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
  await host.waitFor('人已到齐，请核对座位。');
  await host.click('锁定名单');
  await host.click('发牌', ROOM_FOOTER);
  await host.click('确认发牌', '.role-dialog');
  await Promise.all(
    players.map(async (player) => {
      await player.click('查看我的牌');
      await player.click('确认这个顺序');
      await player.click('隐藏我的牌');
    }),
  );
  await host.click('开始第一夜');
  await host.waitFor('场上身份');

  const pictures = new Set();
  const picture = async (device, name, selector) => {
    if (pictures.has(name)) return;
    pictures.add(name);
    await device.screenshot(name, selector);
  };
  const story = [];
  let isWon = false;

  /** Publishes windows and declines shots until the day can go on. */
  async function settleWindows() {
    for (;;) {
      await sleep(150);
      if (await host.evaluate(HAS('有人可以开枪，这时不用念'))) {
        story.push('开枪');
        const shooter = await host.evaluate(
          `Number(document.querySelector('[aria-label="等待决定"] h3').textContent.match(/(\\d) 号/)[1])`,
        );
        const others = players.filter((_, index) => index + 2 !== shooter);
        await sleep(1700);
        const leaks = await Promise.all(
          others.map((player) =>
            player.evaluate("Boolean(document.querySelector('.turn-card'))"),
          ),
        );
        if (leaks.some(Boolean)) throw new Error('somebody else may shoot');
        await picture(host, '04-host-shot-390.png');
        if (shooter === 1) {
          await host.click('不开枪', CONSOLE);
        } else {
          const player = players[shooter - 2];
          await player.click('打开并行动');
          await player.waitFor('已经死亡，可以开枪');
          await picture(player, '05-player-shot.png', '.turn-card');
          await player.click('不开枪');
          await host.waitFor('公布结果，继续');
        }
      } else if (await host.evaluate(HAS('判断游戏结束'))) {
        await picture(host, '06-host-victory-390.png');
        await host.click('判断游戏结束');
        await host.click('结束游戏', '.role-dialog');
        isWon = true;
        return;
      } else if (await host.evaluate(HAS('公布结果，继续'))) {
        await host.click('公布结果，继续');
      } else {
        return;
      }
    }
  }

  for (let round = 1; round <= MAX_ROUNDS && !isWon; round += 1) {
    for (;;) {
      await sleep(120);
      if (await host.evaluate(HAS('结束夜晚，开始结算'))) break;
      const isDecided = await host.evaluate(HAS('念完了，下一环节'));
      await host.click(isDecided ? '念完了，下一环节' : '记为放弃，下一环节');
    }
    await host.click('结束夜晚，开始结算');
    await host.click('天亮，公布结果');
    await host.waitFor('如果有玩家要发动技能，请在手机上选择。');
    await host.click('念完了，继续');
    await settleWindows();
    if (isWon) break;
    await host.click('发言结束，开始投票');
    await settleWindows();
    if (isWon) break;

    const board = await host.evaluate(READ_BOARD);
    const target = board.find((entry) =>
      entry.cards.some(
        (card) => card.group === 'werewolf' && card.status !== 'dead',
      ),
    );
    const victim = target.cards.find((card) => card.status === 'active');
    story.push(`第 ${round} 天放逐 ${target.seat} 号${victim.name}`);
    const alive = new Set(
      board
        .filter((entry) => entry.cards.some((card) => card.status === 'active'))
        .map((entry) => entry.seat),
    );
    await Promise.all(
      players.map(async (player, index) => {
        if (!alive.has(index + 2)) return;
        await player.waitFor('投票 · 已投');
        const canVote = await player.evaluate(
          "!document.querySelector('.vote-card').textContent.includes('你不能参加')",
        );
        if (!canVote) return;
        await player.click(`${target.seat} 号`, '.vote-card .seat-grid');
        if (index === 0)
          await picture(player, '01-player-vote-375.png', '.vote-card');
        await player.click('投给', '.vote-card');
        await player.waitFor(`你投了 ${target.seat} 号`);
      }),
    );
    if (alive.has(1)) {
      await host.waitFor('还差 1 人投票').catch(() => {});
      await host.click('弃票', '[aria-label="你的投票"]');
    }
    await host.waitFor('全部投完，计票');
    await picture(host, '02-host-ballots-390.png', '.ballot-list');
    await host.click('全部投完，计票');
    await host.waitFor('票数最多');
    const early = players.find((_, index) => index + 2 !== target.seat);
    await early.waitFor('投票结果');
    await picture(early, '03-player-result.png');
    if (await host.evaluate(HAS('记为不发动，继续'))) {
      story.push('定序王子可以发动');
      await host.click('记为不发动，继续');
    } else {
      await host.click('念完了，继续');
    }
    await sleep(200);
    if (await host.evaluate(HAS('记为不翻牌，继续'))) {
      story.push('白痴不翻牌');
      await host.click('记为不翻牌，继续');
    }
    await settleWindows();
    if (isWon) break;
    await host.click('天黑，进入下一夜');
    await host.waitFor('天黑请闭眼');
  }

  console.log(`    ${story.join(' → ')}`);
  assert(isWon, 'a whole game was played to the end');
  await Promise.all(players.map((player) => player.waitFor('好人胜利')));
  await players[0].screenshot('07-player-over-375.png');
  assert(true, 'every player sees that good has won');
  assert(
    players.every(
      (player) => !/"key":"\d:(god|upper|lower)"/.test(receivedBy(player.name)),
    ),
    'no player ever received a card key of the table',
  );
  assert(
    browserErrors.length === 0,
    `no page errors ${browserErrors.join(' | ')}`,
  );
} finally {
  await Promise.all(devices.map((device) => device.close().catch(() => {})));
  disconnect();
}
