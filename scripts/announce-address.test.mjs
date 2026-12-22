// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  findAddress,
  isRateLimited,
  waitForAddress,
} from './announce-address.mjs';

const ADDRESS = 'https://quiet-moon-over-hill.trycloudflare.com';
const NAMED = `INF |  ${ADDRESS}  |`;
const LIMITED =
  'ERR Error unmarshaling QuickTunnel response: error code: 1015 status_code="429 Too Many Requests"';

/** Time only moves when the code under test sleeps. */
function run({ logs = [NAMED], openAfter = 0, stopAfter = Infinity } = {}) {
  let time = 0;
  let looks = 0;
  const said = [];
  const checked = [];
  const result = waitForAddress({
    readLog: async () => logs[Math.min(looks++, logs.length - 1)],
    isTunnelRunning: () => time < stopAfter,
    check: async (address) => {
      checked.push(address);
      return time >= openAfter;
    },
    say: (message) => said.push(message),
    sleep: async (milliseconds) => {
      time += milliseconds;
    },
    now: () => time,
  });
  return result.then((value) => ({ ...value, said, checked, time }));
}

describe('验收网址', () => {
  it('从日志里找到网址，忽略 Cloudflare 自己的接口', () => {
    expect(findAddress(NAMED)).toBe(ADDRESS);
    expect(
      findAddress('POST "https://api.trycloudflare.com/tunnel": EOF'),
    ).toBeNull();
    expect(findAddress('')).toBeNull();
  });

  it('识别限流，不把普通日志当成限流', () => {
    expect(isRateLimited(LIMITED)).toBe(true);
    expect(isRateLimited('provisioning failed with status 429: no')).toBe(true);
    expect(isRateLimited('INF connIndex=0 ip=198.41.192.42 port=4290')).toBe(
      false,
    );
  });

  it('能打开之后才给出网址，等待时不透露', async () => {
    const result = await run({ logs: ['', '', NAMED], openAfter: 660_000 });
    expect(result).toMatchObject({ status: 'ready', address: ADDRESS });
    expect(result.time).toBeGreaterThanOrEqual(660_000);
    expect(result.said.join('\n')).not.toContain('trycloudflare');
    expect(result.said.at(-1)).toMatch(/已等 1[01] 分钟/);
  });

  it('等待时每分钟最多提醒一次', async () => {
    const { said } = await run({ openAfter: 300_000 });
    expect(said.length).toBeLessThanOrEqual(6);
  });

  it('限流时立即停止，不去检查网址', async () => {
    const result = await run({ logs: [LIMITED] });
    expect(result).toMatchObject({ status: 'limited', checked: [], time: 0 });
  });

  it('通道中途停止时不再等待', async () => {
    const result = await run({ openAfter: Infinity, stopAfter: 20_000 });
    expect(result.status).toBe('stopped');
  });
});
