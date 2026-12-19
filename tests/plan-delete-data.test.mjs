// 不用瀏覽器：使用真正的記事 replay / saveMetadata 與行事曆提醒。
import assert from 'node:assert/strict';
import { getNotes, deleteNoteManual, invalidateNotes, addNoteManual, completeNoteManual, updateNoteManual, replay } from '../src/notes.js';
import { buildCalendar, upcoming } from '../src/calendar.js';
import '../src/planmerge.js';

const chat = [{ name: '沈言', is_user: false, mes: '約好去看海。', extra: { lovers_planner: {
  status: 'ok', date: '2025-03-04', at: 1, ops: [
    { op: 'add', id: 'p_model', type: 'promise', data: { content: '去看海', due: '2025-03-05' } },
    { op: 'add', id: 'c_keep', type: 'character', data: { name: '小雨' } },
    { op: 'add', id: 'i_keep', type: 'item', data: { name: '手鍊' } },
  ],
} } }];
let metadata = {};
let saved = null;
const settings = {};
globalThis.SillyTavern = { getContext: () => ({
  chat, chatMetadata: metadata, extensionSettings: settings, characterId: 0,
  saveMetadataDebounced: () => { saved = JSON.stringify(metadata); },
}) };
const due = () => upcoming(buildCalendar()).map((x) => x.title);
const notes = () => [...getNotes().notes.values()];
const id = (content) => notes().find((x) => x.data.content === content).id;
assert(due().includes('去看海'));
for (const [type, content] of [['todo', '買車票'], ['promise', '已打破'], ['promise', '已履行'], ['todo', '已完成'], ['todo', '保留待辦']]) {
  assert(addNoteManual(type, { content, due: '2025-03-05' }));
}
const todo = id('買車票'), broken = id('已打破'), kept = id('已履行'), done = id('已完成'), survivor = id('保留待辦');
assert(updateNoteManual(todo, { content: '買來回車票', due: '2025-03-05' }));
assert.equal(getNotes().notes.get(todo).data.content, '買來回車票');
assert(completeNoteManual(broken, 'broken'));
assert(completeNoteManual(kept, 'kept'));
assert(completeNoteManual(done, 'done'));
assert.equal(getNotes().notes.get(broken).state, 'broken');
assert.equal(getNotes().notes.get(kept).state, 'done');
assert.equal(getNotes().notes.get(done).state, 'done');
const deleted = ['p_model', todo, broken, kept, done];
for (const target of deleted) {
  assert(deleteNoteManual(target));
  assert(!getNotes().notes.has(target));
}
assert(!due().includes('去看海'));
assert(!due().includes('買來回車票'));
assert(due().includes('保留待辦'));
assert.deepEqual(JSON.parse(saved).lovers_planner.manualOps.filter((x) => x.op === 'delete').map((x) => x.id), deleted);
// 模擬重開聊天：丟棄 cache、從宿主存下的 JSON 重新重播。
await Promise.resolve();
metadata = JSON.parse(saved);
invalidateNotes();
assert.deepEqual(notes().map((x) => x.id).sort(), [survivor, 'c_keep', 'i_keep'].sort());
assert(!replay({ upTo: 1 }).notes.has('p_model'));
assert(!due().includes('去看海'));
assert(due().includes('保留待辦'));
assert.equal(chat[0].extra.lovers_planner.ops.length, 3);
console.log('PASS deletion writes manualOps, active/broken/done notes, edit, calendar, saved JSON replay, unrelated notes');
