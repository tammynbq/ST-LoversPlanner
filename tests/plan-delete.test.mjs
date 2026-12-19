// 約定／待辦：刪除前確認、取消、編輯、行事曆與重新載入已儲存的 metadata。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(require.resolve('playwright', { paths: [execSync('npm root -g').toString().trim()] })); }
const { chromium } = playwright;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // harness 的 saveMetadata 原本是空函式；模擬宿主儲存及重新開啟聊天。
  await page.route('**/tests/harness.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace('const chatMetadata = {};', "const chatMetadata = JSON.parse(sessionStorage.getItem('plan-delete-meta') || '{}');")
      .replace('saveMetadata: async () => {},', "saveMetadata: async () => { sessionStorage.setItem('plan-delete-meta', JSON.stringify(window.__chatMetadata)); },");
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    window.__chat = [{ name: '沈言', is_user: false, mes: '約好去看海。', extra: { lovers_planner: {
      status: 'ok', date: '2025-03-04', summary: '約好去看海。', at: 1, ops: [
        { op: 'add', id: 'p_model', type: 'promise', data: { content: '去看海', due: '2025-03-05' } },
        { op: 'add', id: 'c_keep', type: 'character', data: { name: '小雨' } },
        { op: 'add', id: 'i_keep', type: 'item', data: { name: '手鍊' } },
      ],
    } } }];
  });
  await page.goto(`http://127.0.0.1:${process.env.PORT ?? 8765}/tests/harness.html`);
  await page.waitForSelector('#lp_wand_entry');
  const notes = () => page.evaluate(async () => [...(await import('/src/notes.js')).getNotes().notes.values()]);
  const upcoming = () => page.evaluate(async () => {
    const c = await import('/src/calendar.js');
    return c.upcoming(c.buildCalendar());
  });
  await page.evaluate(async () => {
    const m = await import('/src/notes.js');
    for (const [type, content] of [['todo', '買車票'], ['promise', '已打破'], ['promise', '已履行'], ['todo', '已完成'], ['todo', '保留待辦']]) {
      m.addNoteManual(type, { content, due: '2025-03-05' });
    }
    for (const n of m.getNotes().notes.values()) {
      if (n.data.content === '已打破') m.completeNoteManual(n.id, 'broken');
      if (n.data.content === '已履行') m.completeNoteManual(n.id, 'kept');
      if (n.data.content === '已完成') m.completeNoteManual(n.id, 'done');
    }
  });
  const id = async (content) => (await notes()).find((n) => n.data.content === content).id;
  const model = await id('去看海');
  const todo = await id('買車票');
  const broken = await id('已打破');
  const kept = await id('已履行');
  const done = await id('已完成');
  const survivor = await id('保留待辦');
  assert((await upcoming()).some((n) => n.title === '去看海'));
  const openPanel = async () => {
    await page.evaluate(() => { document.getElementById('extensionsMenu').style.display = ''; });
    await page.click('#lp_wand_entry');
    await page.click('[data-tab="notes"]');
  };
  await openPanel();
  const unfold = async (key) => {
    const head = page.locator(`[data-fold-key="${key}"] > .lp-row-head`);
    if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
  };
  const ask = async (id, prefix = 'note') => {
    await unfold(`${prefix}:${id}`);
    await page.click(`[data-action="note-delete-ask"][data-id="${id}"]`);
    assert(await page.isVisible('[data-role="note-delete-confirm"]'));
    assert((await notes()).some((n) => n.id === id), 'first click must not delete');
  };
  const confirm = async (id) => {
    await page.click(`[data-action="note-delete-yes"][data-id="${id}"]`);
    assert(!(await notes()).some((n) => n.id === id));
    assert(!(await page.isVisible('[data-role="note-delete-confirm"]')));
  };
  await ask(model);
  assert((await page.textContent('[data-role="note-delete-confirm"]')).includes('去看海'));
  await page.click('[data-action="note-delete-no"]');
  assert((await notes()).some((n) => n.id === model));
  assert(!(await page.isVisible('[data-role="note-delete-confirm"]')));
  await ask(model);
  await confirm(model);
  assert(!(await upcoming()).some((n) => n.title === '去看海'));
  await unfold(`note:${todo}`);
  await page.click(`[data-action="note-edit"][data-id="${todo}"]`);
  await page.fill('[data-note-form] [data-note-field="content"]', '買來回車票');
  await page.click('[data-action="note-save"]');
  assert.equal((await notes()).find((n) => n.id === todo).data.content, '買來回車票');
  await ask(todo);
  await confirm(todo);
  await ask(broken);
  await confirm(broken);
  await page.click('[data-tab="done"]');
  await ask(kept, 'done');
  await confirm(kept);
  await ask(done, 'done');
  await page.click('[data-action="note-delete-no"]');
  assert((await notes()).some((n) => n.id === done));
  await ask(done, 'done');
  await confirm(done);
  const removed = [model, todo, broken, kept, done];
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('plan-delete-meta')).lovers_planner.manualOps);
  assert.deepEqual(saved.filter((o) => o.op === 'delete').map((o) => o.id), removed);
  assert.deepEqual((await notes()).map((n) => n.id).sort(), [survivor, 'c_keep', 'i_keep'].sort());
  await page.reload();
  await page.waitForSelector('#lp_wand_entry');
  assert.deepEqual((await notes()).map((n) => n.id).sort(), [survivor, 'c_keep', 'i_keep'].sort());
  assert(!(await upcoming()).some((n) => n.title === '去看海'));
  await openPanel();
  assert(!(await page.isVisible(`[data-fold-key="note:${model}"]`)));
  assert(await page.isVisible(`[data-fold-key="note:${survivor}"]`));
  assert.deepEqual(errors, []);
  console.log('PASS active / broken / done deletion, cancel, edit, calendar, simulated host persistence after reload, unaffected notes');
} finally {
  await browser.close();
}
