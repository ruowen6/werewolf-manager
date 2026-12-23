/* global URL, WebSocket, console, fetch, setTimeout */

// Drives several isolated browser contexts in one Chrome through its debugging
// port. Each context stands for a separate phone with its own storage.

import { writeFile } from 'node:fs/promises';

export const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export function assert(condition, label) {
  if (!condition) throw new Error(`Check failed: ${label}`);
  console.log(`ok  ${label}`);
}

/** Screenshots are written into `directory`, a file URL. */
export async function connectDevices({ appOrigin, debuggingPort, directory }) {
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

    const visibleText = `[...document.querySelectorAll('h1, h2, h3, p, li, strong, small, span, button, dt, dd')]
      .filter((element) => element.offsetParent !== null || element.closest('.role-dialog'))
      .map((element) => element.textContent).join('\\n')`;

    async function capture(filename) {
      const overflow = await evaluate(
        'document.documentElement.scrollWidth - innerWidth',
      );
      assert(overflow <= 0, `${filename} has no horizontal overflow`);
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(new URL(filename, directory), data, 'base64');
    }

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
      /** Presses whichever of these appears first, and says which it was. */
      async clickAny(labels, scope = 'body') {
        const press = `(() => {
          const buttons = [...document.querySelector(${JSON.stringify(scope)})?.querySelectorAll('button') ?? []]
            .filter((button) => !button.disabled && button.getClientRects().length > 0);
          for (const label of ${JSON.stringify(labels)}) {
            const button = buttons.find((item) => item.textContent.includes(label));
            if (!button) continue;
            button.click();
            return label;
          }
          return '';
        })()`;
        const startedAt = Date.now();
        while (Date.now() - startedAt < 8000) {
          const label = await evaluate(press);
          if (label) {
            await sleep(120);
            return label;
          }
          await sleep(80);
        }
        throw new Error(`${name}: none of ${labels.join(', ')} appeared`);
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
      /** Picks a radio button or an entry of a select by its value. */
      async choose(selector, value) {
        const field = `document.querySelector(${JSON.stringify(selector)})`;
        await until(`${field} && !${field}.disabled`, selector);
        await evaluate(`(() => {
          const field = ${field};
          if (field.type === 'radio') return field.click();
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
            .set.call(field, ${JSON.stringify(value ?? '')});
          field.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        await sleep(120);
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
        await capture(filename);
      },
      /** Exactly what is on the screen now, without scrolling. */
      capture,
      reload: () => call('Page.reload'),
      close: () => send('Target.disposeBrowserContext', { browserContextId }),
    };
  }

  return {
    openDevice,
    browserErrors,
    /** Everything the API sent to one device so far, as one string. */
    receivedBy: (name) => responseBodies.get(name).bodies.join('\n'),
    disconnect: () => socket.close(),
  };
}
