/* global console, process */

// Plays one way through the sheriff's election, with the host and six players
// on their own devices. Scenarios:
//
//   elected  a sheriff is elected and votes with 1.5 votes by day
//   tie      two ties, so that the game has no sheriff
//   blast    the wolf blows up during the election and points at somebody; the
//            election goes on a day later, and two nights' silence is kept
//   full     everybody stands: speeches as usual, but nobody can vote
//   skip     the same, with the setting that leaves the speeches out
//   badge    the sheriff dies in the first night and passes the badge on
//   bomb     the exiled bomb kills its voters, the sheriff among them
//
//   node qa/dual-sheriff/capture.mjs <scenario> [app origin] [debugging port]

import { assert, connectDevices, sleep } from '../lib/devices.mjs';

const ROOM_FOOTER = '.configuration-mount + .page-card .configuration-footer';
const CONSOLE = '.game-console';
const NAMES = ['月光', '星星', '流云', '晚风', '初雪', '山岚'];

const [
  scenario = 'elected',
  appOrigin = 'http://127.0.0.1:4178',
  debuggingPort = '9222',
] = process.argv.slice(2);
const { openDevice, browserErrors, receivedBy, disconnect } =
  await connectDevices({
    appOrigin,
    debuggingPort,
    directory: import.meta.url,
  });

const devices = [];
let host;
let players;
const at = (seat) => (seat === 1 ? host : players[seat - 2]);

const hasButton = (text) =>
  host.evaluate(
    `[...document.querySelectorAll('${CONSOLE} button')].some((button) => !button.disabled && button.textContent.includes(${JSON.stringify(text)}))`,
  );
const readLine = () =>
  host.evaluate(
    `document.querySelector('${CONSOLE} .host-prompt__text')?.textContent ?? ''`,
  );
async function expectLine(...parts) {
  for (const part of parts) await host.waitFor(part);
  const line = await readLine();
  assert(
    parts.every((part) => line.includes(part)),
    `the host reads: ${line}`,
  );
}
/** The seat whose active card is this one. */
const seatOf = (roleName) =>
  host.evaluate(`(() => {
    const seat = [...document.querySelectorAll('.card-board > li')].find((item) =>
      [...item.querySelectorAll('.board-card')].some((card) =>
        card.dataset.status === 'active' &&
        card.querySelector('.host-identity-role').textContent.trim() === ${JSON.stringify(roleName)}));
    return seat ? Number(seat.querySelector('.card-board__seat strong').textContent.match(/\\d+/)[0]) : 0;
  })()`);
const lowerSeats = (seat) =>
  [2, 3, 4, 5, 6, 7].filter((other) => other !== seat);

/** Opens a room whose players put a wanted card on top if they hold one. */
async function startGame(wantedRoles = [], settings = {}) {
  host = await openDevice('host', '/host', 390, 844);
  devices.push(host);
  for (const [field, value] of Object.entries(settings)) {
    await host.choose(`input[name="${field}"][value="${value}"]`);
  }
  await host.click('确认配置并创建房间');
  await host.waitFor('房间已创建');
  const code = await host.evaluate(
    "document.querySelector('.room-code').textContent.trim()",
  );
  players = await Promise.all(
    NAMES.map((name, index) =>
      openDevice(name, '/join', index === 1 ? 320 : 375, 812),
    ),
  );
  devices.push(...players);
  for (const [index, player] of players.entries()) {
    await player.fill('#room-code', code);
    await player.fill('#nickname', NAMES[index]);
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
      await player.waitFor('交换上下牌');
      const isBelow = await player.evaluate(`(() => {
        const isWanted = [...document.querySelectorAll('.dual-hand-card')].map((card) =>
          ${JSON.stringify(wantedRoles)}.some((role) => card.querySelector('.dual-hand-card__role').textContent.includes(role)));
        return isWanted[1] && !isWanted[0];
      })()`);
      if (isBelow) await player.click('交换上下牌');
      await player.click('确认这个顺序');
      await player.click('隐藏我的牌');
    }),
  );
  await host.click('开始第一夜');
  await host.waitFor('场上身份');
}

/**
 * Ends the night. The host records the attack and the silence, if there is
 * somebody to decide about them. Resolves to whether there was an attack.
 */
async function playNight({ attack = null, silence = null, onWolves } = {}) {
  await host.waitFor('夜');
  const choices = [
    { line: '禁言长老请睁眼', actor: '禁言长老', seat: silence },
    { line: '除隐狼以外的狼人', actor: '狼人', seat: attack },
  ];
  let hasAttacked = false;
  for (;;) {
    const line = await readLine();
    const choice = choices.find((item) => line.includes(item.line));
    if (choice && !choice.isDone) {
      choice.isDone = true;
      if (choice.actor === '狼人') await onWolves?.();
      if (choice.seat !== null && (await hasButton('记为放弃'))) {
        await host.click(`更正${choice.actor}的选择`);
        await host.click(
          `${choice.seat} 号`,
          '.night-record__editor .seat-grid',
        );
        await host.click('确认', '.night-record__editor .night-form__actions');
        if (choice.actor === '狼人') hasAttacked = true;
      }
    }
    const pressed = await host.clickAny(
      [
        '天亮，开始警长竞选',
        '天亮，继续警长竞选',
        '结束夜晚，开始结算',
        '念完了，下一环节',
        '记为放弃，下一环节',
      ],
      CONSOLE,
    );
    if (!pressed.includes('环节')) return hasAttacked;
  }
}

/** Goes on until the speeches; whoever may shoot declines. */
async function goToSpeeches() {
  while (!(await readLine()).includes('现在开始发言')) {
    await host.evaluate(
      `document.querySelector('[aria-label="等待决定"] details')?.setAttribute('open', '')`,
    );
    await host.clickAny(
      ['不开枪', '继续结算', '公布结果，继续', '念完了，继续'],
      CONSOLE,
    );
  }
}

async function signUp(seats) {
  await expectLine('先竞选警长，死讯稍后公布');
  await Promise.all(players.map((player) => player.waitFor('竞选警长 · 已选')));
  const entries = await Promise.all(
    [host, ...players].map((device) =>
      device.evaluate(
        "document.querySelector('.private-actions') !== null || document.body.textContent.includes('可以自爆的牌')",
      ),
    ),
  );
  assert(!entries.some(Boolean), 'the sign-up has no button for blowing up');
  await Promise.all(
    players.map((player, index) =>
      player.click(
        seats.includes(index + 2) ? '上警' : '不上警',
        '.vote-card .night-form__actions',
      ),
    ),
  );
  await host.click('上警结束，继续');
}

/** `title` is what the voters' phones say; an older vote must be over. */
async function vote(title, ballots, beforeCount) {
  await Promise.all(
    Object.entries(ballots).map(async ([voter, target]) => {
      const seat = Number(voter);
      const device = at(seat);
      await device.waitFor(`${title} · 已投`);
      if (target === null) {
        await device.click('弃票', '.vote-card');
        return;
      }
      await device.click(`${target} 号`, '.vote-card .seat-grid');
      await device.click('投给', '.vote-card');
    }),
  );
  // The host's page refuses to go on while it is behind the players.
  await host.waitFor(`逐票记录 ${Object.keys(ballots).length} /`);
  if (beforeCount) await beforeCount();
  await host.click('计票');
}

/**
 * Counts in the same moment in which somebody changes their ballot. The host
 * must be told to look again, and must see that without scrolling.
 */
async function expectRefusedCount(seat, scope, targetSeats, picture) {
  const alert = `(() => {
    const box = document.querySelector('[role="alert"]')?.getBoundingClientRect();
    return Boolean(box && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight);
  })()`;
  // Now and then the page hears of the change in time, and the count is right.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const target = targetSeats[attempt % targetSeats.length];
    await at(seat).click(`${target} 号`, `${scope} .seat-grid`);
    await host.evaluate(
      "document.querySelector('.ballot-list').scrollIntoView()",
    );
    await at(seat).click('投给', scope);
    await host.click('全部投完，计票');
    await sleep(250);
    if (await host.evaluate(alert)) {
      await host.capture(picture);
      assert(true, 'a refused count is explained where the host is looking');
      await sleep(1700);
      return;
    }
    await host.click('撤销上次操作');
    await host.waitFor('逐票记录');
  }
  throw new Error('no count was ever refused');
}

/** The sheriff passes the badge on, on their own phone. */
async function passBadge(fromSeat, toSeat, picture) {
  await host.click('先处理警徽');
  await host.waitFor('这时不用念');
  if (picture) await host.screenshot('06-host-badge-390.png');
  const watcher = players.find((_, index) => index + 2 !== fromSeat);
  await sleep(1700);
  assert(
    !(await watcher.evaluate("Boolean(document.querySelector('.turn-card'))")),
    'nobody else notices that the badge is being passed on',
  );
  await at(fromSeat).click('打开并行动');
  await at(fromSeat).waitFor('你是警长');
  if (picture) {
    await at(fromSeat).screenshot('07-player-badge.png', '.turn-card');
  }
  await at(fromSeat).click(`${toSeat} 号`, '.turn-card .seat-grid');
  await at(fromSeat).click('把警徽交给', '.turn-card');
}

const SCENARIOS = {
  async elected() {
    await startGame();
    await playNight();
    await host.screenshot('01-host-sign-up-390.png');
    await players[0].waitFor('竞选警长 · 已选');
    await players[0].screenshot('02-player-sign-up-375.png', '.vote-card');
    await signUp([2, 3, 4]);
    await expectLine('上警的是 2 号、3 号、4 号');
    await players[2].click('退水', '.vote-card');
    await players[2].screenshot('03-player-withdraw-375.png');
    await players[2].click('确认退水', '.role-dialog');
    await players[2].waitFor('已退水：4 号');
    await host.waitFor('上警的是 2 号、3 号，');
    await host.click('发言结束，开始投票');
    await players[2].waitFor('你不能参加这次投票');
    assert(
      !(await host.evaluate(
        `Boolean(document.querySelector('[aria-label="你的投票"], #ballot-1'))`,
      )),
      'the host has no ballot',
    );
    await vote('警长投票', { 5: 3, 6: 2, 7: 3 });
    await expectLine('3 号 2 票', '3 号当选警长');
    await host.screenshot('04-host-election-result-390.png');
    await host.click('念完了，结束竞选');
    await host.click('天亮，公布结果');
    await expectLine('现在公布死讯', '昨夜是平安夜');
    await host.click('念完了，继续');
    await host.click('发言结束，开始投票');
    await players[0].waitFor('警长 3 号的票算 1.5 票');
    await vote('放逐投票', { 2: 5, 3: 4, 4: 5, 5: 4, 6: 5, 7: 4 }, () =>
      expectRefusedCount(7, '.vote-card', [4], '10-host-refused-390.png'),
    );
    await expectLine('4 号 3.5 票', '警长 3 号算 1.5 票', '5 号 3 票');
  },

  async tie() {
    await startGame();
    await playNight();
    await signUp([2, 3, 4]);
    await players[2].click('退水', '.vote-card');
    await players[2].click('确认退水', '.role-dialog');
    await host.waitFor('上警的是 2 号、3 号，');
    await host.click('发言结束，开始投票');
    await vote('警长投票', { 5: 3, 6: 2, 7: null });
    await expectLine('2 号、3 号平票，进入 PK 台');
    await host.click('念完了，进入 PK');
    await expectLine('PK 台上，请依次再发言一轮');
    await host.click('发言结束，开始投票');
    await players[0].waitFor('你不能参加这次投票');
    // Whoever has withdrawn may vote again.
    await players[2].waitFor('请先选择一名玩家');
    await vote('警长 PK 投票', { 4: 3, 5: 3, 6: 2, 7: 3 });
    // Three to one would elect somebody, so the host corrects one ballot.
    await expectLine('3 号当选警长');
    await host.click('撤销上次操作');
    await host.waitFor('逐票记录');
    await host.choose('#ballot-7', '2');
    await sleep(300);
    await host.click('全部投完，计票');
    await expectLine('再次平票，警徽流失，本局没有警长');
    await host.click('念完了，结束竞选');
    await host.click('天亮，公布结果');
    await players[0].waitFor('本局没有警长');
    assert(
      (await host.evaluate("document.querySelector('#sheriff-seat').value")) ===
        '',
      'the game has no sheriff',
    );
  },

  async full() {
    await startGame();
    await playNight();
    await signUp([2, 3, 4, 5, 6, 7]);
    await expectLine('每个人都上过警，请照常依次发言', '没有人能投票');
    await players[1].click('退水', '.vote-card');
    await players[1].click('确认退水', '.role-dialog');
    await players[0].waitFor('已退水：3 号');
    await players[0].screenshot('13-player-full-sign-up-375.png');
    await host.waitFor('竞选情况');
    await sleep(1700);
    await host.screenshot('14-host-full-sign-up-390.png');
    await host.click('发言结束，宣布没有警长');
    await expectLine('每个人都上过警，没有人能投票，本局没有警长');
    await host.click('念完了，结束竞选');
    await host.click('天亮，公布结果');
    await players[0].waitFor('昨夜是平安夜');
    assert(
      players.every(
        (player) => !receivedBy(player.name).includes('"purpose":"sheriff"'),
      ),
      'no vote was ever opened',
    );
  },

  async skip() {
    await startGame([], { 'full-sign-up': 'skip' });
    await playNight();
    await signUp([2, 3, 4, 5, 6, 7]);
    await expectLine('每个人都上过警，没有人能投票，本局没有警长');
    await players[0].waitFor('警长竞选结果');
    await host.click('念完了，结束竞选');
    await host.click('天亮，公布结果');
    await expectLine('现在公布死讯', '昨夜是平安夜');
  },

  async blast() {
    await startGame(['普狼', '狼王', '禁言长老']);
    const wolf = await seatOf('普狼');
    const king = await seatOf('狼王');
    const elder = await seatOf('禁言长老');
    if (Math.min(wolf, king, elder) < 2) return false;
    const [victim, second, third] = [2, 3, 4, 5, 6, 7].filter(
      (seat) => ![wolf, king, elder].includes(seat),
    );
    await playNight({ attack: victim, silence: second });
    await signUp([second, third]);
    await expectLine('请依次发言');
    await sleep(1700);

    const open =
      "document.querySelector('.private-actions').setAttribute('open', '')";
    await at(wolf).evaluate(open);
    await at(victim).evaluate(open);
    await at(victim).waitFor('没有可以在发言时使用的技能');
    await at(wolf).click(`${second} 号`, '.private-actions .seat-grid');
    await at(wolf).screenshot(
      '05-player-self-destruct.png',
      '.private-actions',
    );
    await at(wolf).click(`自爆，指刀 ${second} 号`, '.private-actions');
    await at(wolf).click('确认自爆', '.role-dialog');
    await expectLine(`${wolf} 号自爆，立刻入夜`);
    await host.waitFor(`${wolf} 号指刀 ${second} 号，今晚会显示给选刀的狼`);
    await at(victim).waitFor('有人自爆');
    assert(
      players.every(
        (player, index) =>
          index + 2 === wolf ||
          !receivedBy(player.name).includes('"selfDestruct":{'),
      ),
      'nobody else ever received who could blow up',
    );
    await host.click('天黑，进入下一夜');
    await playNight({
      attack: third,
      silence: king,
      async onWolves() {
        await host.waitFor('自爆指刀');
        await at(king).click('打开并行动');
        await at(king).waitFor(`${wolf} 号自爆时指刀 ${second} 号`);
        await at(king).screenshot('11-wolf-pointed.png', '.turn-card');
      },
    });
    await expectLine('继续警长竞选', '请从刚才发言的玩家继续');
    assert(
      players.every(
        (player, index) =>
          index + 2 === king ||
          !receivedBy(player.name).includes('"pointedAttack":{'),
      ),
      'only the wolf that chooses the attack received whom to attack',
    );
    assert(
      players.every(
        (player) => !receivedBy(player.name).includes('"deadSeats"'),
      ),
      'no player has received who died in the first night',
    );
    await host.click('发言结束，开始投票');
    await host.waitFor('还差');
    await expectLine(`自爆的 ${wolf} 号不能投`);
    await at(wolf).waitFor('你不能参加这次投票');
    assert(
      (await host.evaluate(
        `document.querySelector('#ballot-${wolf}') === null && document.querySelector('#ballot-${king}') !== null`,
      )) === true,
      'whoever blew up has no ballot, the others do',
    );
    await host.click('没投的记为弃票，计票');
    await host.click('念完了，结束竞选');
    await host.click('公布第 1 夜的结果');
    await expectLine(
      `第 1 夜死亡的是 ${victim} 号玩家`,
      `${second} 号玩家今天被禁言`,
      '请死亡的玩家发表遗言',
    );
    await host.click('念完了，继续');
    await host.click('天亮，公布结果');
    await expectLine(
      `昨夜死亡的是 ${third} 号玩家`,
      `${king} 号玩家今天被禁言`,
    );
    assert(
      !(await readLine()).includes('遗言'),
      'the dead of the second night have no last words',
    );
    await at(second).waitFor('昨夜死亡的是');
    await at(second).screenshot('08-player-two-nights-375.png', '.news-list');
    await goToSpeeches();
    const silenced = [second, king]
      .sort((first, last) => first - last)
      .map((seat) => `${seat} 号`)
      .join('、');
    await expectLine(`${silenced}被禁言，只能用手势`);
    await host.screenshot('12-host-two-silenced-390.png');
    return true;
  },

  async badge() {
    await startGame(['普狼']);
    const hasAttack = await playNight({ attack: 3 });
    if (!hasAttack) return false;
    await signUp([3]);
    await expectLine('只有 3 号竞选，3 号自动当选警长');
    await host.click('念完了，结束竞选');
    await host.waitFor('死亡的牌里有警长');
    await passBadge(3, 6, true);
    await expectLine(
      '昨夜死亡的是 3 号玩家',
      '3 号把警徽移交给 6 号',
      '请死亡的玩家发表遗言',
    );
    await players[0].waitFor('3 号把警徽移交给 6 号');
    return true;
  },

  async bomb() {
    await startGame(['炸弹人']);
    const bomb = await seatOf('炸弹人');
    if (!bomb) return false;
    await playNight();
    const [sheriff, voter, heir, other] = lowerSeats(bomb);
    await signUp([sheriff]);
    await host.click('念完了，结束竞选');
    await host.click('天亮，公布结果');
    await host.click('念完了，继续');
    await host.click('发言结束，开始投票');
    await vote('放逐投票', {
      [sheriff]: bomb,
      [voter]: bomb,
      [heir]: other,
    });
    await expectLine(`${bomb} 号 2.5 票`);
    if (await hasButton('记为不发动，继续')) {
      await host.click('记为不发动，继续');
    } else {
      await host.click('念完了，继续');
    }
    await host.click('公布结果，继续');
    await host.click('天黑，进入下一夜');
    await playNight();
    await host.click('天亮，公布结果');
    await host.waitFor(`炸弹会炸到昨天投票的 ${sheriff} 号、${voter} 号`);
    await host.click('念完了，继续');
    await host.waitFor('炸弹结算完成');
    await host.screenshot('09-host-bomb-390.png');
    await passBadge(sheriff, heir, false);
    await expectLine(
      `炸弹爆炸，${sheriff} 号、${voter} 号玩家死亡`,
      `${sheriff} 号把警徽移交给 ${heir} 号`,
      '现在开始发言',
    );
    return true;
  },
};

try {
  const play = SCENARIOS[scenario];
  if (!play) throw new Error(`unknown scenario ${scenario}`);
  // Deals are random: a few times the card that is needed is not awake.
  for (let attempt = 0; (await play()) === false; attempt += 1) {
    if (attempt === 7) throw new Error('no suitable deal');
    await Promise.all(devices.splice(0).map((device) => device.close()));
  }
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
  console.log(`done  ${scenario}`);
} catch (error) {
  // What everybody was looking at when it went wrong.
  for (const device of devices) {
    const text = await device
      .evaluate("document.querySelector('main, #root').innerText.slice(0, 700)")
      .catch(() => '');
    console.log(`--- ${device.name}: ${text.replace(/\s+/g, ' ')}`);
  }
  throw error;
} finally {
  await Promise.all(devices.map((device) => device.close().catch(() => {})));
  disconnect();
}
