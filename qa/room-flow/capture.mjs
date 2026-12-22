/* global URL, WebSocket, console, fetch, process, setTimeout */

// Walks one room through create, join, seat, lock, unlock, deal and reveal with
// three isolated browsers, checks what each one may see, and saves screenshots.
//
//   node qa/room-flow/capture.mjs [app origin] [Chrome debugging port]

import { writeFile } from 'node:fs/promises';

// The configuration page stays mounted but hidden, with a footer of its own.
const ROOM_FOOTER = '.configuration-mount + .page-card .configuration-footer';

const appOrigin = process.argv[2] ?? 'http://127.0.0.1:4178';
const debuggingPort = process.argv[3] ?? '9222';
const version = await fetch(
  `http://127.0.0.1:${debuggingPort}/json/version`,
).then((response) => response.json());

const socket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let commandId = 0;
const pending = new Map();
const browserErrors = [];
const responseBodies = new Map();
const devicesBySession = new Map();

function send(method, params = {}, sessionId = undefined) {
  const id = ++commandId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  const handler = pending.get(message.id);
  if (handler) {
    pending.delete(message.id);
    if (message.error) handler.reject(new Error(message.error.message));
    else handler.resolve(message.result);
    return;
  }

  const device = devicesBySession.get(message.sessionId);
  if (message.method === 'Runtime.exceptionThrown') {
    browserErrors.push(
      `${device}: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`,
    );
  }
  if (
    message.method === 'Network.loadingFinished' &&
    responseBodies.get(device)?.urls.has(message.params.requestId)
  ) {
    send(
      'Network.getResponseBody',
      { requestId: message.params.requestId },
      message.sessionId,
    )
      .then(({ body }) => responseBodies.get(device).bodies.push(body))
      .catch(() => {});
  }
  if (
    message.method === 'Network.responseReceived' &&
    message.params.response.url.includes('/api/')
  ) {
    responseBodies.get(device)?.urls.add(message.params.requestId);
  }
});

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function assert(condition, label) {
  if (!condition) throw new Error(`Check failed: ${label}`);
  console.log(`ok  ${label}`);
}

async function openDevice(name, path, width, height) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', {
    url: 'about:blank',
    browserContextId,
  });
  const { sessionId } = await send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  devicesBySession.set(sessionId, name);
  responseBodies.set(name, { urls: new Set(), bodies: [] });
  const call = (method, params) => send(method, params, sessionId);

  await call('Page.enable');
  await call('Runtime.enable');
  await call('Network.enable');
  await call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await call('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await call('Page.navigate', { url: `${appOrigin}/#${path}` });

  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`${name}: ${result.exceptionDetails.text}`);
    }
    return result.result.value;
  }

  async function until(expression, label) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < 8000) {
      if (await evaluate(expression)) return;
      await sleep(80);
    }
    throw new Error(`${name}: timed out waiting for ${label}`);
  }

  const visibleText = `[...document.querySelectorAll('h1, h2, h3, p, strong, small, span, button, dd')]
    .filter((element) => element.offsetParent !== null || element.closest('.role-dialog'))
    .map((element) => element.textContent).join('\\n')`;

  return {
    name,
    evaluate,
    waitFor: (text) =>
      until(`(${visibleText}).includes(${JSON.stringify(text)})`, text),
    async click(label, scope = 'body') {
      const find = `[...document.querySelector(${JSON.stringify(scope)})?.querySelectorAll('button, a') ?? []]
        .find((element) => !element.disabled && element.getClientRects().length > 0 &&
          (element.getAttribute('aria-label') ?? element.textContent).trim().includes(${JSON.stringify(label)}))`;
      await until(`Boolean(${find})`, `button ${label}`);
      await evaluate(`${find}.click()`);
      await sleep(120);
    },
    async fill(selector, value) {
      await until(
        `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
        selector,
      );
      await evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
          .set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    },
    async screenshot(filename, selector) {
      await evaluate(
        selector
          ? `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start', behavior: 'instant' }), scrollBy({ top: -90, behavior: 'instant' })`
          : `scrollTo({ top: 0, behavior: 'instant' })`,
      );
      await evaluate(
        `document.getAnimations().forEach((animation) => { try { animation.finish(); } catch { /* endless */ } })`,
      );
      await sleep(80);
      const overflow = await evaluate(
        'document.documentElement.scrollWidth - innerWidth',
      );
      assert(overflow <= 0, `${filename} has no horizontal overflow`);
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(new URL(filename, import.meta.url), data, 'base64');
    },
    reload: () => call('Page.reload'),
    close: () => send('Target.disposeBrowserContext', { browserContextId }),
  };
}

const devices = [];
try {
  const host = await openDevice('host', '/host', 390, 844);
  const first = await openDevice('first', '/join', 375, 812);
  const second = await openDevice('second', '/join', 320, 568);
  devices.push(host, first, second);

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
  const seenBySecond = responseBodies.get('second').bodies.join('\n');
  const roleNames = [...new Set(table.map((entry) => entry.role))];
  assert(seenBySecond.includes('星星'), 'network recording works');
  assert(
    ![...roleNames, '月光', 'roleId', 'assignments'].some((word) =>
      seenBySecond.includes(word),
    ),
    'before revealing, a player received no role and no other nickname',
  );
  const seenByFirst = responseBodies.get('first').bodies.join('\n');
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
  socket.close();
}
