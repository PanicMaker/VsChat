// Optional standalone smoke with Playwright installed outside this project.
// All requests are fulfilled from the worktree or blocked. No VS Code profile.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { outputLines } = require('./runtime.cjs');
const { ChatViewProvider } = require('../src/chat-view-provider.ts');
const { sendPhase } = require('../src/send-timing.ts');
const { FileSendError } = require('../src/file-transfer.ts');

async function run(browser, scenario, storage) {
  const page = await browser.newPage({ viewport: { width: 490, height: 470 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const html = fs.readFileSync('src/chat-view-provider.ts', 'utf8').split('<!DOCTYPE html>')[1].split('</html>')[0]
    .replaceAll('${webview.cspSource}', "'self'").replace('${stylesUri}', 'styles.css')
    .replace('${scriptUri}', 'main.js').replace('${richContentUri}', 'rich-content.js');
  await page.route('**/*', route => {
    const asset = new URL(route.request().url()).pathname.slice(1);
    if (!asset) return route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html>' + html + '</html>' });
    if (['main.js', 'rich-content.js', 'styles.css'].includes(asset)) return route.fulfill({ path: 'webview/' + asset });
    return route.abort();
  });

  const start = outputLines.length;
  let calls = 0;
  const client = {
    channelName: 'QQ', connected: true,
    async sendText() {
      calls++;
      sendPhase('platform');
      await delay(180);
      if (scenario === 'unknown') throw new Error('mock timeout');
      sendPhase('afterResponse');
    },
    async sendImage() {
      calls++;
      sendPhase('uploadPrep');
      await delay(35);
      sendPhase('upload');
      await delay(230);
      if (scenario === 'failed') throw new FileSendError('mock upload failure');
      sendPhase('merge');
      await delay(35);
      sendPhase('platform');
      await delay(150);
      sendPhase('afterResponse');
    },
  };
  const provider = new ChatViewProvider({ globalStorageUri: { fsPath: storage } }, client, {});
  provider.view = { webview: { postMessage: async data => {
    await delay(25);
    await page.evaluate(data => dispatchEvent(new MessageEvent('message', { data })), data);
  } } };
  await page.exposeFunction('bridge', async msg => {
    await delay(25);
    if (scenario === "queue" && msg.command === "sendMessage") {
      assert.equal(msg.recipientId, "demo");
      await client.sendText(msg.text);
      await provider.view.webview.postMessage({ command: "sendStatus", sendStatus: "sent",
        requestId: msg.requestId, recipientId: msg.recipientId, selectionId: msg.selectionId });
      return;
    }
    await provider.handleWebViewMessage(msg);
  });
  await page.addInitScript(() => {
    window.acquireVsCodeApi = () => ({
      getState() {}, setState(value) { window.state = JSON.stringify(value); },
      postMessage(m) {
        if (m.command === 'selectRecipient') window.selection = m.requestId;
        if (m.command === 'sendMessage') (window.order ||= []).push(m.text);
        if (['sendMessage', 'sendImage', 'clientSendTiming'].includes(m.command)) window.bridge(m);
      },
    });
  });
  await page.goto('https://fixture.invalid/');
  await page.evaluate(() => {
    for (const data of [{ command: 'channel', channel: 'QQ' }, { command: 'loadHistory', messages: [
      { id: 1, type: 1, direction: 'received', content: '模拟对话 · 发送测试', timestamp: 1700000000 },
    ] }]) dispatchEvent(new MessageEvent('message', { data }));
  });
  const input = page.locator('#text-input');
  if (scenario === 'queue') {
    await page.evaluate(() => {
      const emit = data => dispatchEvent(new MessageEvent('message', { data }));
      emit({ command: 'recipients', recipients: [{ id: 'demo', label: 'Demo', canSend: true }] });
      const select = document.querySelector('#recipient-select');
      select.value = 'demo';
      select.dispatchEvent(new Event('change'));
      emit({ command: 'recipientSelected', recipientId: 'demo', requestId: window.selection, selectionId: window.selection });
    });
    for (const text of ['first', 'second', 'third']) {
      await input.fill(text);
      await input.press('Enter');
      assert.equal(await input.inputValue(), '');
    }
    await input.fill('next draft');
    await page.waitForFunction(() => document.querySelector('#outbox').children.length === 0);
    await delay(90);
    assert.equal(calls, 3);
    assert.deepEqual(await page.evaluate(() => window.order), ['first', 'second', 'third']);
    assert.equal(await input.inputValue(), 'next draft');
    assert.deepEqual(errors, []);
    console.log('queue passed');
    await page.close();
    return;
  }
  const image = ['image', 'failed'].includes(scenario);
  if (image) {
    await input.evaluate(async el => {
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 180;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#206c75'; ctx.fillRect(0, 0, 320, 180);
      ctx.fillStyle = 'white'; ctx.font = '32px sans-serif'; ctx.fillText('VsChat Demo', 50, 100);
      const file = new File([await new Promise(resolve => canvas.toBlob(resolve))], 'demo.png', { type: 'image/png' });
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      for (const name of ['dragenter', 'dragover', 'drop']) {
        el.dispatchEvent(new DragEvent(name, { dataTransfer, bubbles: true, cancelable: true }));
      }
    });
    await page.locator('#paste-preview').waitFor({ state: 'visible' });
    assert.ok(await input.evaluate(el => el === document.activeElement));
  } else await input.fill('模拟发送 👋');
  await page.keyboard.press('Enter');
  const button = page.locator('#send-btn');
  assert.equal(await button.textContent(), '发送中…');
  assert.ok(await button.isDisabled());
  if (image) assert.match(await page.locator('#paste-status').textContent(), /发送中/);
  await page.keyboard.press('Enter');
  if (scenario === 'image' && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.waitForFunction(() => document.querySelector('#send-btn').textContent !== '发送中…');
  await delay(80);
  const draft = await page.evaluate(() => JSON.parse(window.state).drafts.QQ);
  const outcome = ({ failed: 'failed', unknown: 'uncertain' })[scenario] || 'sent';
  assert.equal(draft.send?.status ?? 'sent', outcome);
  if (image) assert.equal(Boolean(draft.image), outcome !== 'sent');
  else assert.equal(draft.text, outcome === 'sent' ? '' : '模拟发送 👋');
  assert.equal(calls, 1);
  assert.deepEqual(errors, []);
  const lines = outputLines.slice(start).filter(x => x.includes('[Send timing]')).map(x => JSON.parse(x.split('[Send timing] ')[1]));
  const host = lines.find(x => x.outcome);
  const metrics = lines.find(x => x.client?.resultMs)?.client;
  assert.equal(host.outcome, outcome);
  assert.ok(lines.every(x => x.operationId === host.operationId));
  assert.ok(metrics.busyFrameMs >= metrics.busyDomMs && metrics.resultMs >= metrics.ackRoundTripMs);
  console.log(scenario, JSON.stringify({ ...metrics, ...host.stagesMs, outcome }));
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'vschat-timing-'));
  try {
    for (const scenario of ['text', 'image', 'failed', 'unknown', 'queue']) await run(browser, scenario, storage);
  } finally {
    await browser.close();
    fs.rmSync(storage, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
