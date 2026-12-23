/* global console, process */

// Plays the first night with the host and six real players, each acting on
// their own device, then announces the result and starts the second night.
//
//   node qa/dual-night/capture.mjs [app origin] [Chrome debugging port]

import { assert, connectDevices, sleep } from '../lib/devices.mjs';

const ROOM_FOOTER = '.configuration-mount + .page-card .configuration-footer';
const CONSOLE = '.game-console';

const { openDevice, browserErrors, receivedBy, disconnect } =
  await connectDevices({
    appOrigin: process.argv[2] ?? 'http://127.0.0.1:4178',
    debuggingPort: process.argv[3] ?? '9222',
    directory: import.meta.url,
  });

const READ_STEP = `(() => {
  const text = (selector) => document.querySelector(selector)?.textContent ?? '';
  return {
    actorName: text('${CONSOLE} .host-prompt > p'),
    line: text('${CONSOLE} .host-prompt__text'),
    isAbsent: Boolean(document.querySelector('${CONSOLE} .absence-note')),
    seats: [...text('${CONSOLE} .step-data dd').matchAll(/(\\d) 号/g)].map((match) => Number(match[1])),
  };
})()`;

/** Makes the choice that the open form asks for. */
async function choose(device, scope, attackSeat) {
  const buttons = await device.evaluate(
    `[...document.querySelectorAll('${scope} button')].map((button) => button.textContent.trim())`,
  );
  if (buttons.includes('我看到了')) {
    await device.click('我看到了', scope);
  } else if (buttons.includes('今晚不用药')) {
    await device.click('今晚不用药', scope);
  } else {
    const seat = buttons.includes('空刀') ? attackSeat : 1;
    await device.click(`${seat} 号`, `${scope} .seat-grid`);
    await device.click('确认', `${scope} .night-form__actions`);
  }
}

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
  await Promise.all(players.map((player) => player.waitFor('禁言长老行动中')));
  assert(true, 'the first night starts on every device');

  const actors = new Set();
  const pictures = new Set();
  const attackSeat = 5;
  let hasAttack = false;
  const read = [];
  for (;;) {
    await host.waitFor('夜');
    if (
      await host.evaluate(
        "[...document.querySelectorAll('button')].some((button) => button.textContent.includes('结束夜晚'))",
      )
    ) {
      break;
    }
    const step = await host.evaluate(READ_STEP);
    read.push(step.actorName);
    const publicName = step.actorName.replace('行动', '行动中');
    await Promise.all(players.map((player) => player.waitFor(publicName)));

    if (step.isAbsent) {
      if (!pictures.has('absent')) {
        pictures.add('absent');
        await host.screenshot('01-host-absent-390.png');
      }
    } else {
      if (!pictures.has('waiting')) {
        pictures.add('waiting');
        await host.screenshot('02-host-waiting-390.png');
      }
      // One wolf chooses for the team; every other step has a single actor.
      const isWolfTeam = step.actorName === '狼人行动';
      const chooser = step.seats.find((seat) => seat !== 1) ?? 1;
      if (chooser === 1) {
        await choose(host, `${CONSOLE} .game-panel`, attackSeat);
      } else {
        const player = players[chooser - 2];
        actors.add(player.name);
        await player.click('打开并行动');
        await player.waitFor('仅自己可见');
        await sleep(150);
        const kind = isWolfTeam ? 'wolf' : 'other';
        if (!pictures.has(kind)) {
          pictures.add(kind);
          await player.screenshot(
            kind === 'wolf' ? '03-player-wolf.png' : '04-player-turn.png',
            '.turn-card',
          );
        }
        await choose(player, '.turn-card', attackSeat);
        if (isWolfTeam) {
          await host.waitFor(`狼人决定刀 ${attackSeat} 号，确认吗？`);
          await host.screenshot('09-host-wolf-confirmation-390.png');
          await host.click(`确认刀 ${attackSeat} 号`, '.wolf-confirmation');
        }
        await player.waitFor('已记录');
      }
      if (step.actorName === '狼人行动') hasAttack = true;
    }

    const watching = players.filter(
      (player, index) => !step.seats.includes(index + 2) || step.isAbsent,
    );
    const screens = await Promise.all(
      watching.map((player) =>
        player.evaluate(
          "document.querySelector('.game-stage').textContent + Boolean(document.querySelector('.turn-card'))",
        ),
      ),
    );
    if (new Set(screens).size !== 1 || screens[0].endsWith('true')) {
      throw new Error(`uninvolved players differ during ${step.actorName}`);
    }
    await host.click('念完了，下一环节');
    await sleep(120);
  }
  console.log(`    read: ${read.join('、')}`);
  assert(read.length === 8, 'the host read all eight steps');
  assert(true, 'uninvolved players always saw the same neutral screen');

  await host.screenshot('05-host-night-record-390.png', '.night-record');
  await host.click('结束夜晚，开始结算');
  await host.waitFor('夜间结算完成');
  await sleep(1700);
  const early = await players[0].evaluate('document.body.textContent');
  assert(!early.includes('昨夜'), 'players see no result before the dawn');
  await host.screenshot('06-host-settlement-390.png');
  await host.click('天亮，公布结果');
  const news = hasAttack
    ? `昨夜死亡的是 ${attackSeat} 号玩家。`
    : '昨夜是平安夜。';
  await host.waitFor(news);
  await Promise.all(players.map((player) => player.waitFor(news)));
  await players[0].screenshot('07-player-dawn-375.png');
  await host.screenshot('08-host-card-board-390.png', '.card-board');
  assert(true, 'everyone gets the same announcement, by seat only');

  if (hasAttack) {
    const victim = players[attackSeat - 2];
    await victim.click('查看我的牌');
    await victim.waitFor('已死亡');
    assert(true, 'the victim sees which card has died');
  }

  // A day on which nobody votes, shoots or uses a skill.
  const passes = [
    '不开枪',
    '继续结算',
    '公布结果，继续',
    '念完了，继续',
    '发言结束，开始投票',
    '没投的记为弃票，计票',
    '记为不发动，继续',
  ];
  const isOffered = (label) =>
    host.evaluate(
      `[...document.querySelectorAll('${CONSOLE} button')].some((button) => !button.disabled && button.textContent.trim() === '${label}')`,
    );
  while (!(await isOffered('天黑，进入下一夜'))) {
    await host.evaluate(
      `document.querySelector('[aria-label="等待决定"] details')?.setAttribute('open', '')`,
    );
    for (const label of passes) {
      if (!(await isOffered(label))) continue;
      await host.click(label, CONSOLE);
      break;
    }
    await sleep(120);
  }
  await host.click('天黑，进入下一夜');
  await Promise.all(players.map((player) => player.waitFor('第 2 夜')));
  assert(
    await players[0].evaluate(
      "document.querySelector('.game-stage').textContent.includes('/9')",
    ),
    'the second night has nine steps, with the gravedigger',
  );

  await players[0].reload();
  await players[0].waitFor('第 2 夜');
  await host.reload();
  await host.waitFor('场上身份');
  assert(true, 'host and player resume the running game after a refresh');

  for (const player of players) {
    const received = receivedBy(player.name);
    if (!actors.has(player.name) && received.includes('"turn":{')) {
      throw new Error(`${player.name} received a turn without having one`);
    }
    if (received.includes('"cards":[{"key"') || received.includes('"log"')) {
      throw new Error(`${player.name} received host data`);
    }
  }
  assert(true, 'only actors received a turn and nobody received host data');
  assert(
    browserErrors.length === 0,
    `no page errors ${browserErrors.join(' | ')}`,
  );
} finally {
  await Promise.all(devices.map((device) => device.close().catch(() => {})));
  disconnect();
}
