/* global AbortSignal, URL, URLSearchParams, console, fetch, process, setTimeout */

// Waits until a new Quick Tunnel address really opens, then prints it.
//
//   node scripts/announce-address.mjs <cloudflared log> <cloudflared PID>
//
// Cloudflare names a tunnel minutes before public DNS has it. Opening the
// address too early fails, and restarting only begins a new wait or meets the
// rate limit, so nobody should see the address before it works.

import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { pathToFileURL } from 'node:url';

const POLL_INTERVAL_MS = 5_000;
const REMINDER_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

export function findAddress(log) {
  const hosts = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g) ?? [];
  // Error lines mention Cloudflare's own API under the same domain.
  return hosts.find((host) => host !== 'https://api.trycloudflare.com') ?? null;
}

export function isRateLimited(log) {
  return /status(?:_code)?[ =:"]*429|429 Too Many/i.test(log);
}

/**
 * Asks a public resolver over HTTPS. Asking this computer's resolver too early
 * would make it remember that the address does not exist.
 */
async function lookUpPublicly(hostname) {
  const url = new URL('https://cloudflare-dns.com/dns-query');
  url.search = String(new URLSearchParams({ name: hostname, type: 'A' }));
  const response = await fetch(url, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const { Answer: answers = [] } = await response.json();
  return answers.find((answer) => answer.type === 1)?.data ?? null;
}

/** Opens the room service through the tunnel, skipping the local resolver. */
function opensThroughTunnel(address, ip) {
  return new Promise((resolve) => {
    const request = https.get(
      new URL('/api/health', address),
      {
        timeout: REQUEST_TIMEOUT_MS,
        lookup: (_hostname, options, callback) =>
          options.all
            ? callback(null, [{ address: ip, family: 4 }])
            : callback(null, ip, 4),
      },
      (response) => {
        response.resume();
        resolve(response.statusCode === 200);
      },
    );
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', () => resolve(false));
  });
}

async function isOpen(address) {
  try {
    const ip = await lookUpPublicly(new URL(address).hostname);
    return ip !== null && (await opensThroughTunnel(address, ip));
  } catch {
    return false;
  }
}

/**
 * Resolves to `ready`, `limited` or `stopped`. Everything that touches the
 * outside is passed in, so the waiting itself can be tested.
 */
export async function waitForAddress({
  readLog,
  isTunnelRunning,
  check = isOpen,
  say = console.log,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}) {
  const startedAt = now();
  let remindedAt = startedAt;
  let hasExplained = false;

  for (;;) {
    const isRunning = isTunnelRunning();
    const log = await readLog();
    const address = findAddress(log);

    if (!address && isRateLimited(log)) return { status: 'limited' };
    if (!isRunning) return { status: 'stopped' };
    if (address && (await check(address))) return { status: 'ready', address };

    if (address && !hasExplained) {
      hasExplained = true;
      say(
        '\n通道已连上，正在等网址生效，通常几分钟，有时超过十分钟。\n请不要关闭窗口，也不要重新运行，能打开时会显示网址。\n',
      );
    } else if (now() - remindedAt >= REMINDER_INTERVAL_MS) {
      remindedAt = now();
      const minutes = Math.round((remindedAt - startedAt) / 60_000);
      say(`还在等网址生效，已等 ${minutes} 分钟。`);
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

async function main([logPath, pid]) {
  const readLog = () => readFile(logPath, 'utf8').catch(() => '');
  const result = await waitForAddress({
    readLog,
    isTunnelRunning: () => {
      try {
        process.kill(Number(pid), 0);
        return true;
      } catch {
        return false;
      }
    },
  });

  if (result.status === 'ready') {
    console.log(`\n现在可以打开：${result.address}\n`);
    console.log('保持这个窗口和这台 Mac 运行。');
    console.log('按 Ctrl+C 会停止服务、清空所有房间，网址也随之失效。\n');
    return 0;
  }

  if (result.status === 'limited') {
    console.error(
      '\nCloudflare 限流了：短时间内开了太多次临时网址，不是你操作错了。\n请等 10 分钟再运行一次，连续重试只会等更久。\n',
    );
  } else {
    const lines = (await readLog()).trim().split('\n').slice(-8);
    console.error(`\n通道意外停止，最后几行日志：\n${lines.join('\n')}\n`);
  }
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await main(process.argv.slice(2));
}
