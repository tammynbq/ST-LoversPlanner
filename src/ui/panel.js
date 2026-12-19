// 大視窗：標題列 + 分頁（摘要／記事／已完成／設定）。
// 第一版只有設定頁是完整的，其他分頁先放「製作中」的說明。

import { ctx, escapeHtml as esc, hasCharacterChat, isGroupChat, isTauriTavern, LOG_PREFIX, toast } from '../util.js';
import { CHARACTER_FIELDS, getPath, getSettings, isTracked, saveSettings, setPath } from '../settings.js';
import { currentLocale, detectHostLocale, LOCALE_NAMES, LOCALES, t } from '../i18n.js';
import { getTemplate, isTemplateModified, resetTemplate, setTemplate, TEMPLATE_KEYS, TEMPLATE_VARS } from '../prompts.js';
import { listModels, normalizeBaseUrl, testConnection } from '../api/custom.js';
import { testEmbedding } from '../api/embed.js';
import { warmVectors } from '../recall.js';
import { cleanForSummary, extractRef, scanTags, setTagMode, tagMode } from '../filter.js';
import { getLoadedVersion } from '../update.js';
import { VERSION } from '../version.js';
import { ROUTES, usesMain } from '../llm.js';
import { allChanges, markSeen, seenVersion, unseenChanges } from '../changelog.js';
import { analyzeChats, hasLoadedDays, listOldChats, loadOldChat } from '../oldchats.js';
import {
    buildCompressPrompt, compressDay, deleteDay, diaryPending, diaryStyle, dropCompressed, editDay, listDiary, MIN_SAFE_RATIO, onDiaryChange, pauseDiary, queueDays, RATIOS, setSources, useVersion,
} from '../diary.js';
import { anniversariesToday, burst, dismissOnThisDay, onThisDay, randomMemory, remindOnThisDay, takePetals } from '../eggs.js';
import { addMemory, editMemory, listMemories, memoriesOn, nextPinned, onMemoriesChange, removeMemory, surfaceNext } from '../memories.js';
import {
    auditFloors, auditIssues, auditProgress, auditResults, fixAll, fixIssue, issueCount, pickAuditFloors, runChecks,
} from '../check.js';
import {
    abandonCatchup, applyExtras, catchupTags, decideExtras, findExtras, findExtrasAll, fineFromFor, getCatchup, pauseCatchup, planCatchup, remaining, resumeCatchup, startCatchup,
} from '../catchup.js';
import {
    changeCharacterScope, changeChatScope, condenseRecap, deleteRecap, editRecap, effectiveScope, getLinkedSummary,
    getRecap, importFrom, lastCarry, onCarryChange, otherSnapshots, restoreRecapRaw, setSummarySource, undoCarry,
} from '../carry.js';
import { errorText } from '../errors.js';
import { cardFillBusy, fillFromCard } from '../cardfill.js';
import { tidyBusy } from '../tidy.js';
import { applyTheme, THEMES } from '../theme.js';
import { fillFromWorld, listWorldEntries, WORLD_BATCH, worldFillState } from '../worldfill.js';
import { getLastStats, onStatsChange, previewInjection } from '../hide.js';
import { aiIndices, chatKey, getChat, getEntry } from '../chat.js';
import { hl, isExpanded, isSectionOpen, matches, setExpanded, setSectionOpen, terms, toggleExpanded, toggleSection } from './fold.js';
import {
    cancelQueue, enqueue, enqueueCompress, floorState, isActive, onSummaryChange, pendingCount, restoreVersion, sideFloor, skipFloor, unsideFloor, unskipFloor, unsummarizedIndices,
} from '../summarize.js';
import { closedDateOf, noteDates, storyToday } from '../notedates.js';
import { fillTitles, onTitleProgress, TITLE_BATCH, titleProgress } from '../titles.js';
import { buildBackup, downloadBackup, importBackup, parseBackup, wipeChat } from '../backup.js';
import { stHiddenCount } from '../sthide.js';
import { clearUsage, localDay, onUsageChange, recentUsage, usageSummary } from '../usage.js';
import { acceptAllDigests, acceptDigest, checkManualChapter, compressSelected, compressionDue, deleteChapter, digestLabel, editChapter, editVolume, structure } from '../compress.js';
import { actionsFor, byLine, eventLabel, hintFor, revealFloor, runAction, sceneHtml, STATUS_ICONS, versionsHtml } from './message.js';
import {
    addCarriedEvents, addManualEvent, buildCalendar, ACTIVE_CAL_TYPES, calendarOn, calTracked, dayInfo, daysBetween, monthGrid, monthTitle, onCalendarChange,
    periodStatus, removeEvent, restoreRemoved, shiftMonth, upcoming, weekdayName,
} from '../calendar.js';
import {
    addNoteManual, changeQuantity, closedNotes, completeNoteManual, deleteNoteManual, getNotes, NOTE_FIELDS, NOTE_TYPES,
    DATE_FIELDS, displayTitle, fieldLabel, fieldsOf, keyField, leadRoles, noteTitle, notesWithoutTitle, NUMBER_FIELDS, setRoleManual,
    notesOfType, onNotesChange, pinNoteManual, reopenNoteManual, resultLabel, typeLabel, updateNoteManual,
} from '../notes.js';
import {
    CHAR_SCOPE_VALUES, CHAT_SCOPE_VALUES, characterName, getCharacterScope, getChatScope, SCOPE_KINDS,
} from '../scope.js';

// 「行事曆／約定」：行事曆和約定、待辦合成一個分頁（v0.12.9，使用者要求），分頁的 key 沿用 notes。
const TABS = ['summary', 'characters', 'items', 'notes', 'memories', 'done', 'settings'];

/** 每個分頁放哪些記事類型（記事分頁＝約定＋待辦）。 */
const TAB_TYPES = { characters: ['character'], items: ['item'], notes: ['promise', 'todo'] };

/** 目前看得到的分頁：沒勾選記錄的類型，對應的分頁就不顯示。 */
function visibleTabs() {
    return TABS.filter((tab) => {
        if (tab === 'notes') return TAB_TYPES.notes.some(isTracked) || calendarOn();
        if (TAB_TYPES[tab]) return TAB_TYPES[tab].some(isTracked);
        if (tab === 'done') return ['item', 'promise', 'todo'].some(isTracked);
        if (tab === 'memories') return memoriesOn();
        return true;
    });
}
const SUMMARY_FILTERS = ['all', 'none', 'ok', 'fail', 'stale', 'skip', 'side'];
const SUMMARY_PAGE = 100;

/** 數字欄位的範圍。 */
const NUMBER_LIMITS = {
    'summary.ratioMin': [1, 100],
    'summary.ratioMax': [1, 100],
    'summary.minTokens': [1, 4000],
    'summary.maxTokens': [1, 4000],
    'compress.l1PerL2': [2, 100],
    'compress.l2PerL3': [2, 100],
    'compress.higherPer': [2, 100],
    'compress.capL3': [0, 4000],
    'compress.capL4': [0, 4000],
    'compress.capL5': [0, 4000],
    'compress.capMore': [0, 4000],
    'compress.ratioMin': [1, 100],
    'compress.ratioMax': [1, 100],
    'inject.depth': [0, 100],
    'recall.recentFloors': [0, 20],
    'recall.memoryTopK': [0, 20],
    'recall.noteTopK': [0, 50],
    'recall.threshold': [0, 100],
    'carry.recapLength': [50, 4000],
    'memories.everyN': [1, 100],
    'memories.count': [1, 5],
    'memories.minAge': [0, 1000],
    'memories.cooldown': [0, 1000],
    'calendar.ahead': [0, 60],
    'custom.timeout': [30, 600],
};

/** 成對的上下限：下限比上限大時，把上限拉到和下限一樣。 */
const RANGE_PAIRS = [
    ['summary.ratioMin', 'summary.ratioMax'],
    ['summary.minTokens', 'summary.maxTokens'],
    ['compress.ratioMin', 'compress.ratioMax'],
];

let eggClicks = 0;
let eggLast = 0;

const view = {
    tab: 'summary',
    whatsNewAll: false, // 更新通知裡展開了全部更新紀錄
    openSections: new Set(['general']),
    notes: {
        cardMsg: '', // 「從人設填寫」的結果訊息
        // 🌍 從世界書填寫：清單打開了沒、讀取中、條目、勾了哪些、結果訊息
        world: { open: false, loading: false, list: [], picked: new Set(), msg: '' },
        editing: null, // 正在編輯的記事 id
        adding: null, // 正在新增的類型
        confirmClear: false,
        confirmDelete: null, // 等待確認的約定／待辦（限定目前的聊天）
        sort: 'due', // 約定／待辦的排序：due 預定日期、newest／oldest 約定日期
        filter: 'all', // 約定／待辦只看：all 全部、soon 快到期、late 過期、nodate 沒有日期
    },
    sum: {
        filter: 'all',
        newest: true,
        limit: SUMMARY_PAGE,
        confirmBackfill: false,
        previewOpen: false,
        editing: null, // 正在編輯的章／卷 id
        // 多選（使用者要求）：選了哪些樓層、是哪個聊天選的、「重新摘要」要不要再按一次確認。
        select: false,
        picked: new Set(),
        pickChat: null,
        confirmRedo: false,
        range: { from: null, to: null },
        rangeOpen: false,
    },
    // 各分頁的篩選字串，以及總搜尋。
    query: { summary: '', characters: '', items: '', notes: '', done: '', memories: '' },
    global: { open: false, query: '' },
    focusKey: null, // 重畫後捲到這個項目（總搜尋點結果時用）
    tpl: 'l1',
    confirmReset: false,
    resetDone: false,
    // 自訂 API：先改草稿，按「儲存」才寫進設定。
    custom: {
        draft: null, // { url, key, model }
        models: [],
        manual: false, // 模型改用手動輸入
        showKey: false,
        busy: false,
        status: null, // { type: 'ok' | 'error' | 'saved', text }
    },
    // 🩺 檢查：開著時取代分頁內容。list 是最近一次的結果（按修正時用 id 找回來）。
    check: { open: false, list: [], auditN: 5, message: null },
    // 回憶錄：正在編輯哪一條、是不是在新增。
    mem: { editing: null, adding: false },
    // 行事曆：顯示哪個月（YYYY-MM）、選了哪天、新增表單。
    cal: { month: null, selected: null, addType: null },
    // 紀念日清單（v0.13.32）：正在改哪一條（同一個日子＋名稱的一組）。
    anniv: { editing: null },
    // 📦 舊聊天整理（v0.13.33）：聊天清單、勾了哪些、讀取中、分析結果、訊息。
    old: { open: false, loading: false, list: null, picked: new Set(), reading: '', result: null, ids: [], msg: '' },
    // 📖 日記（v0.13.34）：展開的日子、正在編輯的、正在設定再壓一次的（比例、要留的重點）、一次壓很多天的設定。
    diary: { open: new Set(), editing: null, compress: null, ratio: MIN_SAFE_RATIO, keep: new Set(), batchMin: 1000, batchRatio: MIN_SAFE_RATIO, msg: '', show: true },
    // 補建舊樓層的設定卡片。
    catchup: { open: false, from: null, to: null, fine: 30, block: null },
    // 補建前找到的番外：清單（算一次就好）和每層的選擇（預設跳過）。rescan：資料管理的「重新檢查所有樓層」。
    extras: { key: null, list: [], choice: new Map(), rescan: false },
    // 資料管理：導出要不要含設定、導入讀到的檔案和方式、刪除的確認。
    data: { exportSettings: true, file: null, fileName: '', mode: 'merge', importSettings: false, confirmWipe: false, confirmReplace: false, message: null },
    // 設定頁的標籤掃描：掃最新 2 層、最新 30 層，還是整個聊天。
    tagScan: 'latest',
    // 從其他聊天匯入：選哪個聊天、帶哪些。
    imp: { src: null, kinds: null, result: null },
    // 向量模型：和自訂 API 一樣的草稿卡片。
    vector: { draft: null, models: [], manual: false, showKey: false, busy: false, status: null },
    // 另外存的幾組 API（v0.13.35）：正在改哪一組（id，'new' 是新增中）、名字草稿，其他和自訂 API 的卡片一樣。
    profile: { draft: null, models: [], manual: false, showKey: false, busy: false, status: null, editing: null, name: '' },
};

let overlay = null;
let panel = null;
let lastFocus = null;
let hooks = { onSettingChanged: () => {} };

export function setPanelHooks(h) {
    hooks = { ...hooks, ...h };
}

export function isPanelOpen() {
    return Boolean(overlay?.isConnected);
}

export function openPanel(tab) {
    if (tab && TABS.includes(tab)) view.tab = tab;
    if (!overlay) createShell();
    if (!overlay.isConnected) {
        lastFocus = document.activeElement;
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKeydown, true);
        showOnTopLayer();
    }
    render();
    panel.querySelector('[data-action="close"]')?.focus();
    // 畫好之後確認真的蓋滿畫面（有些主題會把聊天區放在我們上面）。
    requestAnimationFrame(() => requestAnimationFrame(ensureVisible));
}

/** 大視窗有沒有真的在最上面、蓋滿畫面：回傳說明（給診斷用）。 */
function coverage() {
    const r = panel.getBoundingClientRect();
    const x = innerWidth / 2;
    const y = Math.min(innerHeight - 10, Math.max(r.top + 120, innerHeight / 2));
    const top = document.elementFromPoint(x, y);
    const ok = r.height >= innerHeight * 0.6 && Boolean(top && overlay.contains(top));
    const name = (el) => (el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : ''}` : '-');
    return { ok, info: `v${VERSION}｜popover:${typeof overlay.showPopover === 'function' ? (overlay.matches(':popover-open') ? 'open' : 'off') : 'no'}｜h:${Math.round(r.height)}/${innerHeight}｜top:${name(top)}` };
}

/** 被主題蓋住時：搬到 <body> 外面、用行內樣式強制蓋滿；還是不行就顯示診斷，讓使用者截圖。 */
function ensureVisible() {
    if (!isPanelOpen() || isTauriTavern()) return;
    if (coverage().ok) return;
    const before = coverage().info;
    try {
        document.documentElement.appendChild(overlay);
        showOnTopLayer();
        overlay.style.cssText = 'position:fixed!important;inset:0!important;top:0!important;left:0!important;width:100vw!important;height:100vh!important;height:100dvh!important;z-index:2147483647!important;transform:none!important;display:flex!important;margin:0!important;';
        panel.style.cssText = 'width:100%!important;height:100%!important;max-height:none!important;';
    } catch (e) {
        console.warn(LOG_PREFIX, '搬移大視窗失敗', e);
    }
    requestAnimationFrame(() => {
        const after = coverage();
        console.warn(LOG_PREFIX, '大視窗被蓋住，已嘗試修正', before, '→', after.info);
        if (!after.ok) toast(t('panel.covered', { info: `${before} → ${after.info}` }), 'warning');
    });
}

export function closePanel() {
    if (!isPanelOpen()) return;
    overlay.remove();
    document.removeEventListener('keydown', onKeydown, true);
    view.confirmReset = false;
    view.resetDone = false;
    if (customDirty() || customDirty('vector')) toast(t('set.custom.unsavedOnClose'), 'warning');
    for (const which of ['custom', 'vector']) {
        view[which].draft = null;
        view[which].status = null;
        view[which].showKey = false;
    }
    view.notes.editing = null;
    view.notes.adding = null;
    view.notes.confirmClear = false;
    view.notes.confirmDelete = null;
    try { lastFocus?.focus?.(); } catch (e) { /* 元素可能已經不在 */ }
}

/** 聊天切換、語言切換等狀況下重畫（只有開著時才畫）。 */
export function refreshPanel() {
    if (isPanelOpen()) render();
}

function onKeydown(e) {
    // 記事表單裡按 Enter 直接儲存。
    if (e.key === 'Enter' && e.target?.dataset?.noteField !== undefined && !e.isComposing) {
        e.preventDefault();
        saveNoteForm(e.target.closest('[data-note-form]'));
        return;
    }
    if (e.key === 'Escape') {
        e.stopPropagation();
        closePanel();
    }
}

function createShell() {
    overlay = document.createElement('div');
    overlay.className = 'lp-overlay';
    panel = document.createElement('div');
    panel.className = 'lp-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    overlay.appendChild(panel);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closePanel();
    });
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('input', onInput);
    panel.addEventListener('toggle', onToggle, true);

    applyTauriSurface();
}

/**
 * 一般 SillyTavern（特別是手機上的美化主題）：主題的上方工具列常常 z-index 比我們高，或用了會讓
 * position: fixed 失效的 transform，結果大視窗只露出標題列。改放進瀏覽器的「最上層」（popover），
 * 不管主題怎麼設都會在最上面。TauriTavern 由宿主排版（applySurface），不用這個。
 */
function showOnTopLayer() {
    if (isTauriTavern() || typeof overlay.showPopover !== 'function') return;
    try {
        if (!overlay.hasAttribute('popover')) overlay.setAttribute('popover', 'manual');
        if (!overlay.matches(':popover-open')) overlay.showPopover();
    } catch (e) {
        console.warn(LOG_PREFIX, '無法放到最上層，改用一般疊放', e);
    }
}

/** TauriTavern 手機版：讓宿主幫忙處理瀏海、系統列和鍵盤。 */
async function applyTauriSurface() {
    if (!isTauriTavern()) return;
    try {
        const kit = await import('/scripts/tauritavern/layout-kit.js');
        await kit.waitForHostReady?.();
        kit.applySurface?.(panel, kit.SURFACE?.FullscreenWindow);
        kit.applySurface?.(overlay, kit.SURFACE?.Backdrop);
    } catch (e) {
        console.warn(LOG_PREFIX, 'layout-kit 無法使用，改用一般排版', e);
    }
}

// ===== 畫面 =====

function render() {
    if (view.notes.confirmDelete && !confirmingPlanDelete(view.notes.confirmDelete.id)) view.notes.confirmDelete = null;
    applyTheme();
    const body = panel.querySelector('.lp-body');
    const scrollTop = body ? body.scrollTop : 0;
    // 重畫時保住正在打的字（章／卷總結的編輯框）。
    const draftDigest = panel.querySelector('[data-digest-text]')?.value;
    // 正在搜尋框打字時，重畫後游標要留在原處。
    const active = document.activeElement;
    const searchFocus = active?.dataset?.search ? { scope: active.dataset.search, pos: active.selectionStart } : null;
    panel.setAttribute('aria-label', t('app.name'));
    panel.setAttribute('lang', currentLocale());
    panel.innerHTML = renderHeader() + renderTabs() + `<div class="lp-body">${renderWhatsNew()}${renderEggs()}${renderBanner()}${renderTab()}</div>`;
    // 紀念日：每個故事日飄一次花瓣（小彩蛋）。
    // 放在大視窗外面那層：大視窗重畫時不會把花瓣一起清掉。
    if (isActive() && takePetals()) burst(panel.parentElement ?? document.body, ['🌸', '💕', '🌷', '✿']);
    const newBody = panel.querySelector('.lp-body');
    if (newBody) newBody.scrollTop = scrollTop;
    const digestBox = panel.querySelector('[data-digest-text]');
    if (digestBox && draftDigest !== undefined) digestBox.value = draftDigest;
    if (searchFocus) {
        const box = panel.querySelector(`[data-search="${searchFocus.scope}"]`);
        if (box) {
            box.focus();
            try { box.setSelectionRange(searchFocus.pos, searchFocus.pos); } catch (e) { /* 有些輸入框不支援 */ }
        }
    }
    if (view.focusKey) {
        panel.querySelector(`[data-fold-key="${CSS.escape(view.focusKey)}"]`)?.scrollIntoView({ block: 'center' });
        view.focusKey = null;
    }
}

function renderHeader() {
    const c = ctx();
    let subtitle = '';
    if (hasCharacterChat()) {
        const chat = c.getCurrentChatId?.() ?? c.chatId ?? '';
        subtitle = t('panel.subtitle', { char: c.name2 ?? '', chat });
    }
    return `
    <div class="lp-header">
      <div class="lp-title-icon fa-solid fa-book-open" aria-hidden="true" data-action="egg"></div>
      <div class="lp-title-text">
        <div class="lp-title">${esc(t('app.name'))}${subtitle ? ` <span class="lp-subtitle">· ${esc(subtitle)}</span>` : ''}</div>
        <div class="lp-stats">${esc(statsText())}</div>
      </div>
      ${checkButton()}
      <button type="button" class="lp-icon-btn${view.global.open ? ' lp-on' : ''}" data-action="global-toggle" aria-pressed="${view.global.open}" aria-label="${esc(t('search.global'))}" title="${esc(t('search.global'))}">
        <span class="fa-solid fa-magnifying-glass" aria-hidden="true"></span>
      </button>
      <button type="button" class="lp-icon-btn" data-action="close" aria-label="${esc(t('panel.close'))}" title="${esc(t('panel.close'))}">
        <span class="fa-solid fa-xmark" aria-hidden="true"></span>
      </button>
    </div>`;
}

function checkButton() {
    if (!isActive()) return '';
    let n = 0;
    try { n = issueCount([...runChecks(), ...auditIssues()]); } catch (e) { console.warn(LOG_PREFIX, '檢查失敗', e); }
    const label = n ? t('check.buttonN', { n }) : t('check.button');
    return `<button type="button" class="lp-icon-btn lp-check-btn${view.check.open ? ' lp-on' : ''}" data-action="check-toggle" aria-pressed="${view.check.open}" aria-label="${esc(label)}" title="${esc(label)}">
        <span class="fa-solid fa-stethoscope" aria-hidden="true"></span>${n ? `<span class="lp-count" data-role="check-count">${n > 99 ? '99+' : n}</span>` : ''}
      </button>`;
}

function statsText() {
    const st = getLastStats();
    if (!st) return t('panel.statsNone');
    if (st.reason) return t(`panel.stats.${st.reason}`);
    const main = st.hiddenFloors
        ? t('panel.stats', { floors: st.hiddenFloors, raw: st.hiddenTokens.toLocaleString(), injected: st.injectedTokens.toLocaleString() })
        : t('panel.statsNoneHidden');
    const extra = [];
    if (st.notesSent !== null && st.notesSent !== undefined) extra.push(t('panel.statsNotes', { n: st.notesSent, total: st.notesTotal }));
    if (st.memories) extra.push(t('panel.statsMemories', { n: st.memories }));
    if (st.reminders) extra.push(t('panel.statsReminders', { n: st.reminders }));
    if (st.vector === 'error') extra.push(t('panel.statsVectorError'));
    if (st.unsummarized) extra.push(t('panel.statsPending', { n: st.unsummarized }));
    return [main, ...extra].join('｜');
}

function renderTabs() {
    if (!visibleTabs().includes(view.tab)) view.tab = 'summary';
    const items = visibleTabs().map((tab) => {
        // 總搜尋開著時，沒有分頁是「目前的」。
        const on = view.tab === tab && !view.global.open;
        return `<button type="button" role="tab" class="lp-tab${on ? ' lp-on' : ''}" aria-selected="${on}" data-action="tab" data-tab="${tab}">${esc(t(`tab.${tab}`))}</button>`;
    }).join('');
    return `<div class="lp-tabs" role="tablist">${items}</div>`;
}

/** 一個版本的更新內容（新功能／修正）。 */
function changeHtml(c, { head = true } = {}) {
    const list = (title, items) => (items.length ? `<div class="lp-whatsnew-sec">${esc(title)}</div><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
    return `${head ? `<div class="lp-whatsnew-v">v${esc(c.v)}</div>` : ''}${list(t('whatsnew.new'), c.news)}${list(t('whatsnew.fix'), c.fixes)}`;
}

/** 更新通知（v0.13.30）：有沒看過的更新時，大視窗最上面的卡片。 */
function renderWhatsNew() {
    const news = unseenChanges();
    if (!news.length) return '';
    const from = seenVersion();
    const body = news.length === 1 ? changeHtml(news[0], { head: false }) : news.map((c) => changeHtml(c)).join('');
    const all = view.whatsNewAll ? `<div class="lp-whatsnew-all">${allChanges().filter((c) => !news.some((n) => n.v === c.v)).map((c) => changeHtml(c)).join('')}</div>` : '';
    return `<div class="lp-card lp-whatsnew" role="status" data-role="whatsnew">
      <div class="lp-whatsnew-head"><span class="lp-whatsnew-title">${esc(t('whatsnew.title'))}</span><span class="lp-whatsnew-ver">${esc(from ? `v${from} → v${VERSION}` : `v${VERSION}`)}</span></div>
      ${body}${all}
      <div class="lp-row lp-whatsnew-actions">
        <button type="button" class="menu_button lp-btn lp-primary" data-action="whatsnew-ok">${esc(t('whatsnew.ok'))}</button>
        <button type="button" class="menu_button lp-btn" data-action="whatsnew-all">${esc(t(view.whatsNewAll ? 'whatsnew.less' : 'whatsnew.all'))}</button>
      </div>
    </div>`;
}

/** 小彩蛋：那年今日、今天是紀念日（v0.13.31）。 */
function renderEggs() {
    if (!isActive() || !hasCharacterChat()) return '';
    let html = '';
    const ann = anniversariesToday();
    if (ann.length) html += `<div class="lp-egg-ann" data-role="anniversary">${esc(t('egg.anniversary', { titles: ann.join('、') }))}</div>`;
    const day = onThisDay();
    if (day) {
        const head = day.years ? t('egg.dayYears', { n: day.years, date: day.date }) : t('egg.dayMonths', { n: day.months, date: day.date });
        html += `<div class="lp-card lp-egg-day" data-role="onthisday">
          <div class="lp-egg-title">${esc(head)}</div>
          <div class="lp-egg-text">${day.title ? `<b>${esc(day.title)}</b>：` : ''}${esc(day.text)}</div>
          <div class="lp-row lp-egg-actions">
            ${day.memKey ? `<button type="button" class="menu_button lp-btn" data-action="egg-remind" data-key="${esc(day.memKey)}">${esc(t('egg.remind', { char: ctx()?.name2 ?? '' }))}</button>` : ''}
            <button type="button" class="menu_button lp-btn" data-action="egg-dismiss">${esc(t('egg.dismiss'))}</button>
          </div>
        </div>`;
    }
    return html;
}

function renderBanner() {
    const s = getSettings();
    let msg = '';
    if (!s.enabled) msg = t('panel.disabled');
    else if (isGroupChat()) msg = t('panel.group');
    else if (!hasCharacterChat()) msg = t('panel.noChat');
    return msg ? `<div class="lp-banner" role="status">${esc(msg)}</div>` : '';
}

function renderTab() {
    if (view.check.open) return renderCheck();
    if (view.global.open) return renderGlobalSearch();
    switch (view.tab) {
        case 'summary': return renderSummaryTab();
        case 'characters':
        case 'items':
            return renderNotesTab(TAB_TYPES[view.tab].filter(isTracked));
        case 'notes':
            // 月曆在最上面，下面是約定、待辦。
            return `${calendarOn() ? renderCalendarTab() : ''}${renderNotesTab(TAB_TYPES.notes.filter(isTracked))}`;
        case 'memories': return renderMemoriesTab();
        case 'done': return renderDoneTab();
        case 'settings': return renderSettings();
        default: return '';
    }
}

// ===== 摘要分頁 =====

function matchesFilter(state, filter) {
    if (filter === 'all') return true;
    if (filter === 'none') return state === 'none' || state === 'queued' || state === 'busy';
    return state === filter;
}

function badge(state) {
    return `<span class="lp-badge lp-st-${state}"><span class="${STATUS_ICONS[state]}" aria-hidden="true"></span>${esc(t(`st.${state}`))}</span>`;
}

function floorKey(index) {
    return `floor:${getChat()[index]?.send_date ?? index}`;
}

/** 搜尋用：一層摘要的所有文字。 */
function floorText(index) {
    const e = getEntry(index);
    return [`#${index}`, e?.summary, e?.time, e?.location, (e?.characters ?? []).join(' ')].filter(Boolean).join(' ');
}

/** 一層摘要：平常只顯示一行，點開才有完整內容和按鈕。搜尋時符合的自動展開。 */
function summaryRow(index, state, query = '') {
    const entry = getEntry(index);
    const summary = state === 'skip' ? '' : (entry?.summary ?? '');
    const hint = hintFor(index, state);
    const key = floorKey(index);
    if (view.sum.select) {
        // 多選時：點一下就選取／取消，不展開。
        const on = view.sum.picked.has(index);
        return `<div class="lp-floor-row lp-folded lp-pickable${on ? ' lp-picked' : ''}" data-fold-key="${esc(key)}">
          <button type="button" class="lp-row-head" data-action="sum-pick" data-index="${index}" aria-pressed="${on}">
            <span class="lp-pick-box" aria-hidden="true">${on ? '✓' : ''}</span>
            <span class="lp-floor-no">#${index}</span>
            ${badge(state)}
            <span class="lp-row-preview">${hl(summary || hint, query)}</span>
          </button></div>`;
    }
    const open = isExpanded(key) || Boolean(query);
    const head = `
        <button type="button" class="lp-row-head" data-action="fold" data-key="${esc(key)}" aria-expanded="${open}">
          <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
          <span class="lp-floor-no">#${index}</span>
          ${badge(state)}
          <span class="lp-row-preview">${open ? '' : hl(summary || hint, query)}</span>
        </button>`;
    if (!open) return `<div class="lp-floor-row lp-folded" data-fold-key="${esc(key)}">${head}</div>`;
    const showHint = hint && (!summary || ['stale', 'fail', 'side'].includes(state));
    const actions = [...actionsFor(state, index), 'jump'].map((a) =>
        `<button type="button" class="menu_button lp-btn${['summarize', 'redo', 'retry'].includes(a) ? ' lp-primary' : ''}" data-action="sum-act" data-act="${a}" data-index="${index}">${esc(t(`act.${a}`))}</button>`).join('');
    return `
      <div class="lp-floor-row lp-unfolded" data-fold-key="${esc(key)}">
        ${head}
        <div class="lp-floor-main">
          ${state === 'skip' || state === 'side' ? '' : sceneHtml(entry)}
          ${summary ? `<div class="lp-sum-text">${hl(summary, query)}</div>` : ''}
          ${summary && entry?.by ? `<div class="lp-note lp-sum-by">${esc(byLine(entry.by))}</div>` : ''}
          ${showHint ? `<div class="lp-sum-hint">${esc(hint)}</div>` : ''}
          <div class="lp-sum-actions">${actions}</div>
          ${versionsHtml(index, { panel: true })}
        </div>
      </div>`;
}

/** 分頁上方的篩選框。 */
function searchBox(scope, placeholderKey = 'search.placeholder') {
    const value = scope === 'global' ? view.global.query : (view.query[scope] ?? '');
    return `
      <label class="lp-search">
        <span class="fa-solid fa-magnifying-glass" aria-hidden="true"></span>
        <span class="lp-sr">${esc(t(placeholderKey))}</span>
        <input type="search" class="text_pole" data-search="${scope}" value="${esc(value)}" placeholder="${esc(t(placeholderKey))}" autocomplete="off" spellcheck="false">
      </label>`;
}

// ===== 摘要分頁：多選 =====

/** 目前列出來的樓層（照篩選和搜尋），「全選」和「選一段」只選這些。 */
function listedFloors() {
    const query = view.query.summary;
    return aiIndices().filter((i) => matchesFilter(floorState(i), view.sum.filter) && (!query || matches(floorText(i), query)));
}

/** 選到的樓層裡，每個動作能用在哪幾層。 */
function bulkGroups(picked) {
    const g = { summarize: [], redo: [], skip: [], unskip: [], side: [], unside: [] };
    for (const i of [...picked].sort((a, b) => a - b)) {
        const state = floorState(i);
        const coarse = Boolean(getEntry(i)?.coarse);
        if (['none', 'fail', 'stale'].includes(state)) g.summarize.push(i);
        if (state === 'ok' && !coarse) g.redo.push(i);
        if (['none', 'ok', 'stale', 'fail'].includes(state) && !coarse) g.skip.push(i);
        if (state === 'skip') g.unskip.push(i);
        if (['none', 'ok', 'stale', 'fail', 'skip'].includes(state) && !coarse) g.side.push(i);
        if (state === 'side') g.unside.push(i);
    }
    return g;
}

function bulkBar() {
    const picked = view.sum.picked;
    const g = bulkGroups(picked);
    const manual = checkManualChapter([...picked]);
    const listed = listedFloors();
    const btn = (action, label, n, { primary = false, disabled = !n } = {}) =>
        `<button type="button" class="menu_button lp-btn${primary ? ' lp-primary' : ''}" data-action="${action}"${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
    const num = (key, label) =>
        `<input type="number" class="text_pole lp-num" data-bulk="${key}" min="0" step="1" value="${view.sum.range[key] ?? ''}" aria-label="${esc(label)}">`;
    const redoLabel = view.sum.confirmRedo ? t('bulk.redo.confirm', { n: g.redo.length }) : t('bulk.redo', { n: g.redo.length });
    // 只列出用得上的動作（手機上多選列才不會太高）；選了 2 層以上一定顯示「壓縮成一章」，不能壓時說原因。
    const acts = [
        g.summarize.length && btn('bulk-summarize', t('bulk.summarize', { n: g.summarize.length }), g.summarize.length, { primary: true }),
        g.redo.length && btn('bulk-redo', redoLabel, g.redo.length),
        g.skip.length && btn('bulk-skip', t('bulk.skip', { n: g.skip.length }), g.skip.length),
        g.unskip.length && btn('bulk-unskip', t('bulk.unskip', { n: g.unskip.length }), g.unskip.length),
        g.side.length && btn('bulk-side', t('bulk.side', { n: g.side.length }), g.side.length),
        g.unside.length && btn('bulk-unside', t('bulk.unside', { n: g.unside.length }), g.unside.length),
        picked.size >= 2 && btn('bulk-compress', t('bulk.compress', { n: manual.floors?.length ?? picked.size }), 0, { disabled: !manual.floors }),
    ].filter(Boolean);
    const why = picked.size >= 2 && manual.error ? `<div class="lp-note" data-role="bulk-why">${esc(t(`bulk.compress.${manual.error}`))}</div>` : '';
    const warn = usesMain('l1') && g.summarize.length >= 10 ? `<div class="lp-callout lp-warn">${esc(t('bulk.mainWarn'))}</div>` : '';
    return `
      <div class="lp-card lp-bulk" data-role="bulk">
        <div class="lp-row">
          <span class="lp-label" data-role="bulk-count">${esc(t(picked.size ? 'bulk.count' : 'bulk.hint', { n: picked.size }))}</span>
          <span class="lp-spacer"></span>
          ${btn('bulk-all', t('bulk.all', { n: listed.length }), listed.length)}
          ${btn('bulk-none', t('bulk.none'), picked.size)}
        </div>
        <details class="lp-bulk-range" data-role="bulk-range"${view.sum.rangeOpen ? ' open' : ''}>
          <summary>${esc(t('bulk.range.title'))}</summary>
          <div class="lp-row">${inline('bulk.range', { from: num('from', t('bulk.from')), to: num('to', t('bulk.to')) })}
            ${btn('bulk-range', t('bulk.range.pick'), 1)}</div>
        </details>
        ${acts.length ? `<div class="lp-row lp-bulk-acts">${acts.join('')}</div>` : ''}
        ${why}
        ${warn}
      </div>`;
}

/** 多選的按鈕。回傳 true 表示處理了。 */
function onBulkAction(action) {
    const sum = view.sum;
    const g = bulkGroups(sum.picked);
    const done = (key, n) => {
        sum.picked.clear();
        sum.confirmRedo = false;
        if (n) toast(t(key, { n }), 'success');
        render();
    };
    switch (action) {
        case 'sum-select':
            sum.select = !sum.select;
            sum.picked.clear();
            sum.confirmRedo = false;
            render();
            return true;
        case 'bulk-all':
            for (const i of listedFloors()) sum.picked.add(i);
            sum.confirmRedo = false;
            render();
            return true;
        case 'bulk-none':
            sum.picked.clear();
            sum.confirmRedo = false;
            render();
            return true;
        case 'bulk-range': {
            const { from, to } = sum.range;
            const lo = Math.min(from ?? 0, to ?? Infinity);
            const hi = Math.max(from ?? 0, to ?? Infinity);
            for (const i of listedFloors()) if (i >= lo && i <= hi) sum.picked.add(i);
            sum.confirmRedo = false;
            render();
            return true;
        }
        case 'bulk-summarize':
            for (const i of g.summarize) enqueue(i);
            done('bulk.done.summarize', g.summarize.length);
            return true;
        case 'bulk-redo':
            // 會蓋掉手改過的摘要：第一次按只是問，再按一次才做。
            if (!sum.confirmRedo) {
                sum.confirmRedo = true;
                render();
                return true;
            }
            for (const i of g.redo) enqueue(i);
            done('bulk.done.summarize', g.redo.length);
            return true;
        case 'bulk-skip':
            for (const i of g.skip) skipFloor(i);
            done('bulk.done.skip', g.skip.length);
            return true;
        case 'bulk-unskip':
            for (const i of g.unskip) unskipFloor(i);
            done('bulk.done.unskip', g.unskip.length);
            return true;
        case 'bulk-side':
            for (const i of g.side) sideFloor(i);
            done('bulk.done.side', g.side.length);
            return true;
        case 'bulk-unside':
            for (const i of g.unside) unsideFloor(i);
            done('bulk.done.unside', g.unside.length);
            return true;
        case 'bulk-compress': {
            const res = compressSelected([...sum.picked]);
            if (res.floors) done('bulk.done.compress', res.floors.length);
            else toast(t(`bulk.compress.${res.error}`), 'warning');
            return true;
        }
        default:
            return false;
    }
}

function renderSummaryTab() {
    // 停用、群組聊天、沒開聊天時，上方的提示已經說明了。
    if (!isActive()) return '';
    const all = aiIndices();
    if (!all.length) return `<div class="lp-wip">${esc(t('sum.empty'))}</div>`;

    const states = new Map(all.map((i) => [i, floorState(i)]));
    // 換了聊天就清掉選取；選到的樓層不見了（刪掉訊息）也拿掉。
    if (view.sum.pickChat !== chatKey()) {
        view.sum.picked.clear();
        view.sum.pickChat = chatKey();
    }
    for (const i of view.sum.picked) if (!states.has(i)) view.sum.picked.delete(i);
    // 「失敗」「過期」也算章、卷、部（以前只算單層，章或卷失敗了上面還是 0）。
    const digests = digestsByState();
    const chips = SUMMARY_FILTERS.map((f) => {
        const n = all.filter((i) => matchesFilter(states.get(i), f)).length + (digests[f]?.length ?? 0);
        const on = view.sum.filter === f;
        return `<button type="button" class="lp-chip${on ? ' lp-on' : ''}" data-action="sum-filter" data-filter="${f}" aria-pressed="${on}">${esc(t(`sum.filter.${f}`))} ${n}</button>`;
    }).join('');

    let list = all.filter((i) => matchesFilter(states.get(i), view.sum.filter));
    if (view.sum.newest) list = list.reverse();
    const shown = list.slice(0, view.sum.limit);

    const pending = pendingCount();
    const cu = getCatchup();
    let queueArea = '';
    if (pending) {
        const text = cu ? t('catchup.progress', { done: Math.max(0, cu.total - remaining()), total: cu.total, n: pending }) : t('sum.progress', { n: pending });
        queueArea = `<div class="lp-callout lp-row" role="status" data-role="catchup-progress"><span>${esc(text)}</span><span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn" data-action="sum-stop">${esc(t(cu ? 'catchup.pause' : 'sum.stop'))}</button></div>`;
    } else if (view.extras.rescan) {
        queueArea = extrasCard(null);
    } else if (cu?.asking) {
        queueArea = extrasCard(cu);
    } else if (cu) {
        const left = remaining();
        queueArea = `<div class="lp-callout lp-row" data-role="catchup-paused"><span>${esc(t('catchup.pausedBanner', { done: Math.max(0, cu.total - left), total: cu.total }))}${cu.error ? `<br><span class="lp-error-text">${esc(cu.error)}</span>` : ''}</span><span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn lp-primary" data-action="catchup-resume">${esc(t('catchup.resume'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="catchup-abandon">${esc(t('catchup.abandon'))}</button></div>`;
    } else {
        const todo = unsummarizedIndices();
        if (todo.length && view.catchup.open) queueArea = catchupCard(todo);
        else if (todo.length) {
            queueArea = `<div class="lp-row" data-role="sum-actions"><button type="button" class="menu_button lp-btn" data-action="backfill-ask">${esc(t('sum.backfill', { n: todo.length }))}</button><!--compress--></div>`;
        } else {
            // 沒有可以補建的也顯示按鈕（灰的），並說明原因，免得找不到。
            queueArea = `<div class="lp-row" data-role="sum-actions"><button type="button" class="menu_button lp-btn" data-action="backfill-ask" disabled>${esc(t('sum.backfill', { n: 0 }))}</button><!--compress-->
              <span class="lp-note">${esc(t('sum.backfill.none'))}</span></div>`;
        }
    }

    // 「全部」時照卷 → 章 → 各層折疊顯示；篩選時直接列出符合的樓層。
    let rows;
    let more = '';
    const query = view.query.summary;
    if (query) {
        rows = renderSummarySearch(states, query);
    } else if (view.sum.filter === 'all') {
        rows = renderTree(states);
    } else {
        const list = digests[view.sum.filter] ?? [];
        const keepAll = list.some((x) => x.data.summary)
            ? `<div class="lp-row" data-role="keep-all"><span class="lp-note">${esc(t('compress.keepAll.note'))}</span><span class="lp-spacer"></span>
                <button type="button" class="menu_button lp-btn" data-action="digest-keep-all" data-state="${view.sum.filter}">${esc(t('compress.keepAll', { n: list.length }))}</button></div>`
            : '';
        const groups = keepAll + list.map(digestRow).join('');
        rows = shown.length || groups
            ? groups + shown.map((i) => summaryRow(i, states.get(i))).join('')
            : `<div class="lp-wip">${esc(t('sum.emptyFilter'))}</div>`;
        more = list.length > shown.length
            ? `<button type="button" class="menu_button lp-btn lp-more" data-action="sum-more">${esc(t('sum.more', { n: list.length - shown.length }))}</button>`
            : '';
    }
    if (!pending && compressionDue()) {
        // 和「補建舊樓層」放在同一排（手機上少佔一行）。
        const btn = `<button type="button" class="menu_button lp-btn" data-action="compress-now">${esc(t('compress.now'))}</button>`;
        queueArea = queueArea.includes('<!--compress-->') ? queueArea.replace('<!--compress-->', btn) : `${queueArea}<div class="lp-row">${btn}</div>`;
    }

    // 送出預覽：先畫框，token 算好再填進去（fillPreview）。
    queueMicrotask(fillPreview);
    const preview = `
      <details class="lp-sec lp-preview" data-preview${view.sum.previewOpen ? ' open' : ''}>
        <summary><span class="lp-sec-title">${esc(t('preview.title'))}</span><span class="lp-sec-hint" data-role="preview-line">${esc(t('preview.counting'))}</span></summary>
        <div class="lp-sec-body" data-role="preview-body"><div class="lp-note">${esc(t('preview.counting'))}</div></div>
      </details>`;

    return `
      <div class="lp-summary">
        ${preview}
        ${recapCard()}
        ${oldChatsCard()}
        ${diarySection()}
        ${searchBox('summary')}
        <div class="lp-row lp-sum-toolbar">
          <div class="lp-chips">${chips}</div>
          <span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn" data-action="sum-select" aria-pressed="${view.sum.select}">${esc(t(view.sum.select ? 'sum.select.done' : 'sum.select'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="sum-hide-skip" aria-pressed="${hideSkipped()}">${esc(t(hideSkipped() ? 'sum.hideSkip.on' : 'sum.hideSkip.off'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="sum-sort">${esc(t(view.sum.newest ? 'sum.sort.newest' : 'sum.sort.oldest'))}</button>
        </div>
        ${queueArea}
        ${view.sum.select ? bulkBar() : ''}
        <div class="lp-floor-list">${rows}</div>
        ${more}
      </div>`;
}

// ===== 回憶錄 =====

function memoryForm(m = null) {
    return `
      <div class="lp-note-card lp-mem-form" data-role="mem-form">
        <label class="lp-field"><span class="lp-label">${esc(t('mem.title'))}</span>
          <input type="text" class="text_pole" data-mem="title" value="${esc(m?.title ?? '')}" maxlength="30" placeholder="${esc(t('mem.titlePh'))}"></label>
        <label class="lp-field"><span class="lp-label">${esc(t('mem.content'))}</span>
          <textarea class="text_pole lp-sum-editor" data-mem="content" maxlength="200" placeholder="${esc(t('mem.contentPh'))}">${esc(m?.content ?? '')}</textarea></label>
        <div class="lp-sum-actions">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="mem-save" data-key="${esc(m?.key ?? '')}">${esc(t('act.save'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="mem-cancel">${esc(t('act.cancel'))}</button>
        </div>
      </div>`;
}

function memoryCard(m, pinned) {
    if (view.mem.editing === m.key) return memoryForm(m);
    const key = `mem:${m.key}`;
    const open = isExpanded(key);
    // 故事裡的哪時候：日期（星期）＋時間；日期是從附近樓層推來的標「約」。
    const day = m.date ? `${m.dateGuessed ? t('mem.about') : ''}${m.date}（${weekdayName(m.date)}）` : '';
    const when = [day, m.time].filter(Boolean).join('・');
    const tags = `${m.theater ? `<span class="lp-badge">${esc(t('mem.theater'))}</span>` : ''}${pinned ? `<span class="lp-badge lp-st-ok">${esc(t('mem.nextOn'))}</span>` : ''}`;
    const head = `
        <button type="button" class="lp-row-head" data-action="fold" data-key="${esc(key)}" aria-expanded="${open}">
          <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
          <span class="lp-note-title">⭐ ${esc(m.title)}</span>${tags}
          ${!open && when ? `<span class="lp-row-preview">${esc(when)}</span>` : ''}
        </button>`;
    if (!open) return `<div class="lp-note-card lp-folded" data-fold-key="${esc(key)}" data-mem-key="${esc(m.key)}">${head}</div>`;
    const from = m.source === 'carried' ? esc(t(m.linked ? 'mem.fromLinked' : 'mem.fromChat', { chat: m.from ?? '' }))
        : m.floor !== null && m.floor !== undefined
            ? `<button type="button" class="lp-link" data-action="note-jump" data-index="${m.floor}">${esc(t('mem.from', { n: m.floor }))}</button>` : esc(t('mem.manual'));
    const last = m.surfaced === null ? t('mem.never') : t('mem.lastSurfaced', { n: m.surfaced });
    return `
      <div class="lp-note-card" data-fold-key="${esc(key)}" data-mem-key="${esc(m.key)}">
        ${head}
        <div class="lp-note-line" data-role="mem-when"><span class="lp-label">${esc(t('mem.when'))}</span> ${esc(when || t('mem.noWhen'))}</div>
        <div class="lp-note-line lp-mem-content">${esc(m.content)}</div>
        <div class="lp-note-trace">${from} · ${esc(last)}</div>
        <div class="lp-sum-actions">
          <button type="button" class="menu_button lp-btn lp-mini" data-action="mem-edit" data-key="${esc(m.key)}">${esc(t('act.edit'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="mem-next" data-key="${esc(m.key)}" aria-pressed="${pinned}">${esc(t(pinned ? 'mem.nextOff' : 'mem.next'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="mem-delete" data-key="${esc(m.key)}">${esc(t('mem.delete'))}</button>
        </div>
      </div>`;
}

function renderMemoriesTab() {
    if (!isActive()) return '';
    const s = getSettings().memories;
    const list = listMemories();
    const pinned = nextPinned();
    const query = view.query.memories ?? '';
    const shown = list.filter((m) => matches(`${m.title} ${m.content} ${m.date ?? ''} ${m.time ?? ''}`, query)).reverse();
    const status = s.recall ? t('mem.status', { n: list.length, every: s.everyN, count: s.count }) : t('mem.statusOff', { n: list.length });
    return `
      <div class="lp-memories">
        <div class="lp-note" data-role="mem-status">${esc(status)}</div>
        ${searchBox('memories')}
        <div class="lp-row">${view.mem.adding ? '' : `<button type="button" class="menu_button lp-btn" data-action="mem-add">${esc(t('mem.add'))}</button>`}</div>
        ${view.mem.adding ? memoryForm() : ''}
        ${shown.length ? shown.map((m) => memoryCard(m, m.key === pinned)).join('') : `<div class="lp-wip">${esc(t(list.length ? 'search.none' : 'mem.empty'))}</div>`}
      </div>`;
}

// ===== 行事曆 =====

function renderCalendarTab() {
    if (!isActive()) return '';
    const cal = buildCalendar();
    const month = view.cal.month ?? (cal.today ?? new Date().toISOString().slice(0, 10)).slice(0, 7);
    view.cal.month = month;
    const { pad, days } = monthGrid(month);
    const dueByDate = new Map();
    for (const n of datedNotes()) {
        if (n.state !== 'active' || !n.due) continue;
        if (!dueByDate.has(n.due)) dueByDate.set(n.due, []);
        dueByDate.get(n.due).push(n);
    }
    const head = Array.from({ length: 7 }, (_, k) => weekdayName(`2023-01-0${k + 1}`, 'narrow')); // 2023-01-01 是星期日
    const cells = [];
    for (let k = 0; k < pad; k++) cells.push('<span class="lp-cal-cell lp-cal-empty" aria-hidden="true"></span>');
    for (const d of days) {
        const info = dayInfo(cal, d);
        const marks = [];
        if (info.period) marks.push(`<span class="lp-cal-mark${info.period === 'predicted' ? ' lp-cal-pred' : ''}" aria-hidden="true">🩸</span>`);
        if (info.fertile) marks.push('<span class="lp-cal-mark lp-cal-pred" aria-hidden="true">🌸</span>');
        if (info.intimacy) marks.push(`<span class="lp-cal-mark" aria-hidden="true">💕${info.intimacy > 1 ? info.intimacy : ''}</span>`);
        if (info.plans.length) marks.push('<span class="lp-cal-mark" aria-hidden="true">📌</span>');
        if (info.anniversaries.length) marks.push('<span class="lp-cal-mark" aria-hidden="true">🎂</span>');
        // 這天預定要做的約定／待辦（進行中的）。
        const due = dueByDate.get(d) ?? [];
        if (due.some((n) => n.type === 'promise')) marks.push('<span class="lp-cal-mark" aria-hidden="true">🤝</span>');
        if (due.some((n) => n.type === 'todo')) marks.push('<span class="lp-cal-mark" aria-hidden="true">📝</span>');
        const cls = ['lp-cal-cell', d === cal.today ? 'lp-cal-today' : '', d === view.cal.selected ? 'lp-on' : '', info.period === 'actual' ? 'lp-cal-period' : ''].filter(Boolean).join(' ');
        const label = [d, ...info.items.map(eventLabel), ...due.map(displayTitle), info.period === 'actual' ? t('cal.status.during', { day: info.periodDay }) : '',
            info.period === 'predicted' ? t('cal.predicted') : '', info.fertile ? t('cal.fertile') : ''].filter(Boolean).join('，');
        cells.push(`<button type="button" class="${cls}" data-action="cal-day" data-date="${d}" aria-label="${esc(label)}" aria-pressed="${d === view.cal.selected}">
            <span class="lp-cal-num">${Number(d.slice(8))}</span><span class="lp-cal-marks">${marks.join('')}</span></button>`);
    }
    const nav = `
      <div class="lp-row lp-cal-nav">
        <button type="button" class="menu_button lp-btn" data-action="cal-month" data-delta="-1" aria-label="${esc(t('cal.prev'))}">‹</button>
        <span class="lp-cal-title" data-role="cal-title">${esc(monthTitle(month))}</span>
        <button type="button" class="menu_button lp-btn" data-action="cal-month" data-delta="1" aria-label="${esc(t('cal.next'))}">›</button>
        <span class="lp-spacer"></span>
        ${cal.today ? `<button type="button" class="menu_button lp-btn" data-action="cal-today">${esc(t('cal.gotoToday'))}</button>` : ''}
      </div>`;
    const grid = `<div class="lp-cal-grid" role="grid">${head.map((h) => `<span class="lp-cal-head">${esc(h)}</span>`).join('')}${cells.join('')}</div>`;
    // 月曆可以收起來（和約定、待辦同一頁，收起來比較快滑到下面）。收起時只留標題和今天。
    const open = isSectionOpen('sec:calendar');
    const toggle = `<div class="lp-row"><button type="button" class="lp-sec-toggle" data-action="fold-sec" data-key="sec:calendar" aria-expanded="${open}">
        <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
        <span class="lp-scope-title">${esc(t('tab.calendar'))}</span>
        ${!open && cal.today ? `<span class="lp-note">${esc(t('cal.todayIs', { date: cal.today, weekday: weekdayName(cal.today, 'long') }))}</span>` : ''}
      </button></div>`;
    return `<div class="lp-calendar" data-role="calendar">${toggle}${open ? `${calendarStatus(cal)}${nav}${grid}${calendarDay(cal)}${annivList(cal)}` : ''}</div>`;
}

/** 紀念日：同一個日子＋名稱併成一組（劇情裡常提到好幾次），照「還有幾天」排。 */
function annivGroups(cal) {
    const base = cal.today ?? new Date().toISOString().slice(0, 10);
    const groups = new Map();
    for (const x of cal.items.filter((i) => i.type === 'anniversary' && /^\d{2}-\d{2}$/.test(i.date ?? ''))) {
        const key = `${x.date}|${String(x.title ?? '').trim()}`;
        if (!groups.has(key)) groups.set(key, { date: x.date, title: String(x.title ?? '').trim(), items: [] });
        groups.get(key).items.push(x);
    }
    return [...groups.values()].map((g) => {
        let next = `${base.slice(0, 4)}-${g.date}`;
        if (next < base) next = `${Number(base.slice(0, 4)) + 1}-${g.date}`;
        return { ...g, key: `${g.date}|${g.title}`, left: daysBetween(base, next) };
    }).sort((a, b) => a.left - b.left || a.title.localeCompare(b.title));
}

/** 🎂 紀念日清單（v0.13.32，使用者找不到地方寫紀念日）：列出全部、還有幾天，直接新增、改、刪。 */
function annivList(cal) {
    if (!calTracked('anniversary')) return '';
    const groups = annivGroups(cal);
    const editing = view.anniv.editing ? groups.find((g) => g.key === view.anniv.editing) : null;
    if (view.anniv.editing && !editing) view.anniv.editing = null;
    const rows = groups.map((g) => {
        const from = g.items.some((x) => x.source === 'floor') ? t('anniv.fromStory') : g.items.some((x) => x.source === 'carried') ? t('anniv.carried') : t('anniv.manual');
        const left = g.left === 0 ? t('anniv.today') : t('anniv.left', { n: g.left });
        return `<li class="lp-anniv-item${g.key === view.anniv.editing ? ' lp-on' : ''}" data-anniv="${esc(g.key)}">
          <span>🎂 <b>${esc(g.title || t('cal.type.anniversary'))}</b>・${Number(g.date.slice(0, 2))}/${Number(g.date.slice(3))}・${esc(left)}</span>
          <span class="lp-note">${esc(from)}${g.items.length > 1 ? esc(t('anniv.times', { n: g.items.length })) : ''}</span>
          <span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="anniv-edit" data-key="${esc(g.key)}">${esc(t('anniv.edit'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="anniv-remove" data-key="${esc(g.key)}">${esc(t('anniv.remove'))}</button>
        </li>`;
    }).join('');
    const m = editing ? Number(editing.date.slice(0, 2)) : '';
    const d = editing ? Number(editing.date.slice(3)) : '';
    return `
      <div class="lp-card lp-anniv" data-role="anniv">
        <div class="lp-scope-title">${esc(t('anniv.title'))}</div>
        ${rows ? `<ul class="lp-anniv-list">${rows}</ul>` : `<div class="lp-note">${esc(t('anniv.none'))}</div>`}
        <div class="lp-row lp-anniv-form">
          <input type="number" class="text_pole lp-num" data-role="anniv-month" min="1" max="12" value="${m}" aria-label="${esc(t('anniv.month'))}"><span>${esc(t('anniv.month'))}</span>
          <input type="number" class="text_pole lp-num" data-role="anniv-day" min="1" max="31" value="${d}" aria-label="${esc(t('anniv.day'))}"><span>${esc(t('anniv.day'))}</span>
          <input type="text" class="text_pole lp-grow" data-role="anniv-title" value="${esc(editing?.title ?? '')}" placeholder="${esc(t('anniv.titlePh'))}" aria-label="${esc(t('cal.add.title'))}">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="anniv-save">${esc(t(editing ? 'anniv.save' : 'anniv.add'))}</button>
          ${editing ? `<button type="button" class="menu_button lp-btn" data-action="anniv-cancel">${esc(t('anniv.cancel'))}</button>` : ''}
        </div>
        <div class="lp-note" data-role="anniv-msg"></div>
      </div>`;
}

/** 有勾選的約定／待辦（含已完成），附上日期：[{ ...note, made, due }]。 */
function datedNotes() {
    const types = TAB_TYPES.notes.filter(isTracked);
    return [...getNotes().notes.values()]
        .filter((n) => types.includes(n.type))
        .map((n) => ({ ...n, ...noteDates(n), note: n }));
}

/** 選了某一天：預定在這天、在這天約定的約定／待辦。點了就打開下面那一條（已完成的到「已完成」分頁）。 */
function dayNotes(d) {
    const list = datedNotes();
    const group = (key, items) => {
        if (!items.length) return '';
        const rows = items.map((x) => {
            const icon = x.type === 'promise' ? '🤝' : '📝';
            const state = x.state === 'active' ? '' : `<span class="lp-note">（${esc(resultLabel(x.result ?? x.state))}）</span>`;
            return `<li class="lp-cal-item"><button type="button" class="lp-link" data-action="cal-note" data-id="${esc(x.id)}" data-done="${x.state === 'done'}">${icon} ${esc(displayTitle(x))}</button>${state}</li>`;
        }).join('');
        return `<div class="lp-label">${esc(t(key))}</div><ul class="lp-recall-list" data-role="${key === 'cal.notes.due' ? 'cal-day-due' : 'cal-day-made'}">${rows}</ul>`;
    };
    return group('cal.notes.due', list.filter((x) => x.due === d)) + group('cal.notes.made', list.filter((x) => x.made === d));
}

/** 上方的狀態：今天、生理期、接下來的事。 */
function calendarStatus(cal) {
    if (!cal.today) return `<div class="lp-callout" data-role="cal-status">${esc(t('cal.noToday'))}</div>`;
    const lines = [`<div><b>${esc(t('cal.todayIs', { date: cal.today, weekday: weekdayName(cal.today, 'long') }))}</b></div>`];
    const p = periodStatus(cal);
    if (p?.kind === 'during') lines.push(`<div>🩸 ${esc(t('cal.status.during', { day: p.day }))}${p.open ? ` <span class="lp-note">${esc(t('cal.status.open'))}</span>` : ''}</div>`);
    else if (p?.kind === 'last') lines.push(`<div class="lp-note">🩸 ${esc(t('cal.status.last', { date: p.date, days: p.days }))}</div>`);
    // 推算（選項）：下次大約的範圍、晚了、很久沒來、排卵期。
    const pred = cal.prediction;
    if (pred && p?.kind !== 'during') {
        lines.push(`<div data-role="cal-predict">🩸 ${esc(t('cal.status.predict', { from: pred.earliest, to: pred.latest, n: pred.cycles, min: pred.min, max: pred.max, median: pred.median }))}</div>`);
        if (pred.fertile) lines.push(`<div class="lp-note">🌸 ${esc(t('cal.status.fertile', { from: pred.fertile.from, to: pred.fertile.to }))}</div>`);
        else if (pred.ovulationSkipped) lines.push(`<div class="lp-note">🌸 ${esc(t('cal.status.fertileSkipped', { spread: pred.spread }))}</div>`);
    } else if (getSettings().calendar?.predict && calTracked('period') && p?.kind !== 'during') {
        lines.push(`<div class="lp-note" data-role="cal-predict">🩸 ${esc(t('cal.status.predictNeed'))}</div>`);
    }
    if (p?.late) lines.push(`<div class="lp-warn-text">🩸 ${esc(t('cal.status.late', { n: p.late }))}</div>`);
    else if (p?.long) lines.push(`<div class="lp-warn-text">🩸 ${esc(t('cal.status.long', { days: p.days }))}</div>`);
    const list = upcoming(cal);
    if (list.length) {
        const items = list.map((x) => {
            const when = x.in === 0 ? t('cal.today') : t('cal.inDays', { n: x.in });
            const what = `${{ anniversary: '🎂', promise: '🤝', todo: '📝' }[x.kind] ?? '📌'} ${x.title}`;
            return `<li>${esc(`${x.date.slice(5)}（${when}）${what}`)}</li>`;
        }).join('');
        lines.push(`<div class="lp-label">${esc(t('cal.upcoming'))}</div><ul class="lp-recall-list">${items}</ul>`);
    }
    return `<div class="lp-callout lp-cal-status" data-role="cal-status">${lines.join('')}</div>`;
}

/** 選了某一天：當天的事（可以刪），以及新增表單。 */
function calendarDay(cal) {
    const d = view.cal.selected;
    if (!d) return `<div class="lp-note">${esc(t('cal.pickDay'))}</div>`;
    const info = dayInfo(cal, d);
    const rows = info.items.map((x) => {
        const src = x.source === 'floor'
            ? `<button type="button" class="lp-link" data-action="note-jump" data-index="${x.floor}">${esc(t('cal.fromFloor', { n: x.floor }))}</button>`
            : `<span class="lp-note">${esc(t('cal.manual'))}</span>`;
        const ref = x.source === 'manual' ? `data-id="${esc(x.id)}"` : `data-key="${esc(x.key)}"`;
        return `<li class="lp-cal-item"><span>${esc(eventLabel(x))}</span> ${src}
          <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="cal-remove" data-source="${x.source}" ${ref}>${esc(t('cal.remove'))}</button></li>`;
    });
    if (info.period === 'actual' && !info.items.some((x) => x.type === 'period')) rows.push(`<li class="lp-note">🩸 ${esc(t('cal.status.during', { day: info.periodDay }))}${info.periodOpen ? ` ${esc(t('cal.status.open'))}` : ''}</li>`);
    if (info.period === 'predicted') rows.push(`<li class="lp-note">🩸 ${esc(t('cal.predicted'))}</li>`);
    if (info.fertile) rows.push(`<li class="lp-note">🌸 ${esc(t('cal.fertile'))}</li>`);
    // 行程併進約定（v0.13.18）：在月曆上新增的「約定」「待辦」直接寫成記事，預定日期就是這一天。
    const types = [...['promise', 'todo'].filter(isTracked), ...ACTIVE_CAL_TYPES.filter(calTracked)];
    const type = types.includes(view.cal.addType) ? view.cal.addType : types[0];
    let fields = '';
    if (['promise', 'todo', 'anniversary'].includes(type)) fields = `<input type="text" class="text_pole lp-grow" data-role="cal-title-input" placeholder="${esc(t(type === 'anniversary' ? 'cal.add.annivPh' : 'cal.add.planPh'))}" aria-label="${esc(t('cal.add.title'))}">`;
    else if (type === 'intimacy') fields = `<input type="number" class="text_pole lp-num" data-role="cal-count" min="1" max="20" value="1" aria-label="${esc(t('cal.add.count'))}">`;
    else if (type === 'period') fields = `<select class="text_pole lp-select" data-role="cal-state" aria-label="${esc(t('cal.add.state'))}"><option value="start">${esc(t('cal.periodStart'))}</option><option value="end">${esc(t('cal.periodEnd'))}</option></select>`;
    const typeSel = `<select class="text_pole lp-select" data-role="cal-type" aria-label="${esc(t('cal.add.type'))}">${types.map((x) => `<option value="${x}"${x === type ? ' selected' : ''}>${esc(x === 'promise' || x === 'todo' ? typeLabel(x) : t(`cal.type.${x}`))}</option>`).join('')}</select>`;
    return `
      <div class="lp-card lp-cal-day" data-role="cal-day">
        <div class="lp-scope-title">${esc(`${d}（${weekdayName(d, 'long')}）`)}</div>
        ${rows.length ? `<ul class="lp-recall-list">${rows.join('')}</ul>` : ''}
        ${dayNotes(d) || (rows.length ? '' : `<div class="lp-note">${esc(t('cal.empty'))}</div>`)}
        ${types.length ? `<div class="lp-row">${typeSel}${fields}<button type="button" class="menu_button lp-btn lp-primary" data-action="cal-add">${esc(t('cal.add'))}</button></div>` : ''}
        ${cal.removedCount ? `<div class="lp-row"><span class="lp-note">${esc(t('cal.removedN', { n: cal.removedCount }))}</span><button type="button" class="menu_button lp-btn lp-mini" data-action="cal-restore">${esc(t('cal.restore'))}</button></div>` : ''}
      </div>`;
}

// ===== 🩺 檢查 =====

const CHECK_GROUPS = {
    gen: ['none', 'fail', 'sideUnread', 'stale', 'repaired', 'chapter-stale', 'chapter-fail', 'volume-stale', 'volume-fail', 'compressDue', 'catchupPaused', 'recapFail'],
    odd: ['empty', 'long', 'dup', 'noTime', 'noLocation'],
    notes: ['dupNote', 'zeroItem', 'longField'],
    audit: ['audit', 'auditError'],
};
const FIX_LABEL = {
    none: 'check.fix.catchup', fail: 'check.fix.redo', sideUnread: 'act.sideredo', stale: 'check.fix.redo', repaired: 'check.fix.redo', empty: 'check.fix.redo',
    long: 'check.fix.redo', dup: 'check.fix.redo', audit: 'check.fix.redo', auditError: null,
    'chapter-stale': 'check.fix.redo', 'chapter-fail': 'check.fix.redo', 'volume-stale': 'check.fix.redo', 'volume-fail': 'check.fix.redo',
    compressDue: 'check.fix.compress', catchupPaused: 'check.fix.resume', recapFail: 'check.fix.condense',
    dupNote: 'check.fix.merge', zeroItem: 'check.fix.used', longField: 'check.fix.tidy', noTime: null, noLocation: null,
};
const SEVERITY_ICON = { error: 'fa-solid fa-circle-xmark', warn: 'fa-solid fa-triangle-exclamation', info: 'fa-solid fa-circle-info' };

function checkRow(x) {
    const vars = { ...x, floor: x.floor ?? '', type: x.type ? typeLabel(x.type) : '', text: x.text ?? '' };
    const fixKey = FIX_LABEL[x.kind];
    const btns = [];
    const working = x.kind === 'longField' && tidyBusy(x.ids[0]);
    if (fixKey) btns.push(`<button type="button" class="menu_button lp-btn lp-mini${x.autoFix ? ' lp-primary' : ''}" data-action="check-fix" data-id="${esc(x.id)}"${working ? ' disabled' : ''}>${esc(t(working ? 'check.tidy.busy' : fixKey))}</button>`);
    if (Number.isInteger(x.floor)) btns.push(`<button type="button" class="menu_button lp-btn lp-mini" data-action="check-jump" data-index="${x.floor}">${esc(t('act.jump'))}</button>`);
    let detail = '';
    if (x.problems?.length) detail = `<ul class="lp-recall-list">${x.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;
    if (Array.isArray(x.floors) && x.kind !== 'none') {
        const links = x.floors.slice(0, 12).map((i) => `<button type="button" class="lp-link" data-action="check-jump" data-index="${i}">#${i}</button>`).join(' ');
        detail = `<div class="lp-note">${links}${x.floors.length > 12 ? ` ${esc(t('check.more', { n: x.floors.length - 12 }))}` : ''}</div>`;
    }
    return `<li class="lp-check-row lp-sev-${x.severity}" data-check="${esc(x.id)}">
        <span class="${SEVERITY_ICON[x.severity]}" aria-hidden="true"></span>
        <div class="lp-check-main"><div>${esc(t(`check.kind.${x.kind}`, vars))}</div>${detail}</div>
        <div class="lp-check-btns">${btns.join('')}</div>
      </li>`;
}

function renderCheck() {
    const head = `<div class="lp-global-head"><span class="lp-scope-title">🩺 ${esc(t('check.title'))}</span><span class="lp-spacer"></span>
      <button type="button" class="menu_button lp-btn" data-action="check-refresh">${esc(t('check.refresh'))}</button>
      <button type="button" class="menu_button lp-btn" data-action="check-toggle">${esc(t('panel.close'))}</button></div>`;
    if (!isActive()) return head;
    const list = [...runChecks(), ...auditIssues()];
    view.check.list = list;
    const count = (sev) => list.filter((x) => x.severity === sev).length;
    const auto = list.filter((x) => x.autoFix).length;
    const pending = pendingCount();
    const summary = list.length
        ? t('check.found', { error: count('error'), warn: count('warn'), info: count('info') })
        : t('check.allGood');
    const groups = Object.entries(CHECK_GROUPS).map(([g, kinds]) => {
        const items = list.filter((x) => kinds.includes(x.kind));
        if (!items.length) return '';
        return `<div class="lp-checkup-group">${esc(t(`check.group.${g}`))}</div><ul class="lp-check-list">${items.map(checkRow).join('')}</ul>`;
    }).join('');

    const prog = auditProgress();
    const results = auditResults();
    const okCount = [...results.values()].filter((r) => r.ok === true).length;
    const audit = `
      <div class="lp-card lp-check-audit" data-role="audit">
        <div class="lp-scope-title">${esc(t('check.audit.title'))}</div>
        <div class="lp-note">${esc(t('check.audit.desc'))}</div>
        <div class="lp-row">${inline('check.audit.n', { n: `<input type="number" class="text_pole lp-num" data-role="audit-n" min="1" max="50" step="1" value="${view.check.auditN}" aria-label="${esc(t('check.audit.n.aria'))}">` })}
          <button type="button" class="menu_button lp-btn" data-action="check-audit"${prog ? ' disabled' : ''}>${esc(t('check.audit.start'))}</button></div>
        ${prog ? `<div class="lp-note" role="status" data-role="audit-progress">${esc(t('check.audit.progress', { done: prog.done, total: prog.total }))}</div>` : ''}
        ${results.size ? `<div class="lp-note" data-role="audit-summary">${esc(t('check.audit.summary', { total: results.size, ok: okCount }))}</div>` : ''}
      </div>`;

    return `${head}
      <div class="lp-checkup">
        <div class="lp-row"><span data-role="check-summary">${esc(summary)}</span><span class="lp-spacer"></span>
          ${auto ? `<button type="button" class="menu_button lp-btn lp-primary" data-action="check-fix-all">${esc(t('check.fixAll', { n: auto }))}</button>` : ''}</div>
        ${view.check.message ? `<div class="lp-ok-text" role="status">${esc(view.check.message)}</div>` : ''}
        ${pending ? `<div class="lp-note" role="status">${esc(t('sum.progress', { n: pending }))}</div>` : ''}
        ${groups}
        ${audit}
      </div>`;
}

// ===== 摘要分頁：📦 舊聊天整理（v0.13.33，日記第一階段） =====

function oldChatsCard() {
    const o = view.old;
    if (!o.open) {
        return `<div class="lp-row" data-role="old-entry"><button type="button" class="menu_button lp-btn" data-action="old-open">${esc(t('old.open'))}</button><span class="lp-note">${esc(t('old.openHint'))}</span></div>`;
    }
    const head = `<div class="lp-scope-title">${esc(t('old.title'))}</div><div class="lp-note">${esc(t('old.desc'))}</div>`;
    const close = `<button type="button" class="menu_button lp-btn" data-action="old-close">${esc(t('extras.close'))}</button>`;
    const msg = o.msg ? `<div class="lp-note" role="status" data-role="old-msg">${esc(o.msg)}</div>` : '';
    if (o.loading) return `<div class="lp-card lp-old" data-role="oldchats">${head}<div class="lp-note">${esc(t('old.loading'))}</div></div>`;
    const list = o.list ?? [];
    if (!list.length) return `<div class="lp-card lp-old" data-role="oldchats">${head}<div class="lp-note">${esc(t('old.none'))}</div>${msg}<div class="lp-row">${close}</div></div>`;
    const rows = list.map((x) => {
        const on = o.picked.has(x.id);
        const when = x.last ? new Date(Number(x.last) || x.last) : null;
        const meta = [t('old.items', { n: x.items.toLocaleString() }), x.size, when && !Number.isNaN(when.getTime()) ? when.toLocaleDateString() : ''].filter(Boolean).join('・');
        return `<li><button type="button" class="lp-row-head lp-pickable${on ? ' lp-picked' : ''}" data-action="old-pick" data-id="${esc(x.id)}" aria-pressed="${on}">
          <span class="lp-pick-box" aria-hidden="true">${on ? '✓' : ''}</span>
          <span class="lp-note-title">${esc(x.id)}</span>
          <span class="lp-row-preview">${esc(meta)}</span></button></li>`;
    }).join('');
    const reading = o.reading ? `<div class="lp-note" role="status" data-role="old-reading">${esc(o.reading)}</div>` : '';
    return `
      <div class="lp-card lp-old" data-role="oldchats">
        ${head}
        <ul class="lp-pick-list">${rows}</ul>
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="old-read"${o.picked.size && !o.reading ? '' : ' disabled'}>${esc(t('old.read', { n: o.picked.size }))}</button>
          ${close}
        </div>
        ${reading}${msg}
        ${o.result ? oldResultHtml(o.result) : ''}
      </div>`;
}

function oldResultHtml(r) {
    const tt = r.totals;
    const dated = r.days.filter((d) => d.date);
    const range = dated.length ? `${dated[0].date} ～ ${dated[dated.length - 1].date}` : '';
    const lines = [t('old.summary', { chats: r.chats.length, ai: tt.ai.toLocaleString(), days: tt.days, range })];
    lines.push(t('old.summarized', { ok: tt.summarized.toLocaleString(), todo: tt.unsummarized.toLocaleString() }));
    const extra = [];
    if (tt.horae) extra.push(t('old.horae', { n: tt.horae }));
    if (tt.undated) extra.push(t('old.undated', { n: tt.undated }));
    if (tt.duplicates) extra.push(t('old.dup', { n: tt.duplicates }));
    if (tt.skipped || tt.side) extra.push(t('old.skipped', { skip: tt.skipped, side: tt.side }));
    const big = r.days.filter((d) => d.parts > 1).length;
    const dayRows = r.days.map((d) => {
        const label = d.date ? `${d.date}（${weekdayName(d.date, 'short')}）` : t('old.noDate');
        const parts = [t('old.dayFloors', { n: d.ai }), d.ai ? t('old.dayDone', { ok: d.summarized, todo: d.ai - d.summarized }) : '', d.side ? t('old.daySide', { n: d.side }) : '',
            t('old.dayRaw', { n: d.rawChars.toLocaleString() }), d.diary ? t('old.dayDiary', { n: d.diary.toLocaleString() }) : '', d.parts > 1 ? t('old.dayParts', { n: d.parts }) : ''].filter(Boolean);
        return `<li class="lp-old-day${d.parts > 1 ? ' lp-old-big' : ''}${r.overlaps.includes(d.date) ? ' lp-old-overlap' : ''}" data-date="${esc(d.date)}"><b>${esc(label)}</b> <span class="lp-note">${esc(parts.join('・'))}</span></li>`;
    }).join('');
    const c = r.calendar;
    const cal = c.items.length
        ? `<div class="lp-row lp-old-cal"><span>${esc(t('old.cal', { period: c.period, intimacy: c.intimacy, anniversary: c.anniversary }))}</span>
            <button type="button" class="menu_button lp-btn lp-primary" data-action="old-cal">${esc(t('old.calImport'))}</button></div>`
        : `<div class="lp-note">${esc(t('old.calNone'))}</div>`;
    return `
      <div class="lp-old-result" data-role="old-result">
        ${lines.map((x) => `<div>${esc(x)}</div>`).join('')}
        ${extra.length ? `<div class="lp-note">${esc(extra.join('・'))}</div>` : ''}
        <div class="lp-note">${esc(t('old.diaryTotal', { n: tt.diary.toLocaleString(), raw: tt.raw.toLocaleString() }) + (big ? t('old.big', { n: big }) : ''))}</div>
        ${r.overlaps.length ? `<div class="lp-note lp-warn">${esc(t('old.overlaps', { n: r.overlaps.length }))}</div>` : ''}
        ${cal}
        ${diaryStartHtml(r)}
        <details class="lp-old-days"><summary>${esc(t('old.days', { n: r.days.length }))}</summary><ul>${dayRows}</ul></details>
      </div>`;
}

/** 讀完舊聊天之後：選寫法、看預估、開始寫日記。 */
function diaryStartHtml(r) {
    const dated = r.days.filter((d) => d.date && d.ai);
    const calls = dated.reduce((n, d) => n + d.parts, 0);
    const sumSent = dated.reduce((n, d) => n + d.sendChars, 0);
    const style = diaryStyle();
    const warn = usesMain('diary') ? `<div class="lp-callout lp-warn">${esc(t('diary.mainWarn'))}</div>` : '';
    const pending = diaryPending();
    return `
      <div class="lp-diary-start" data-role="diary-start">
        <div class="lp-scope-title">${esc(t('diary.startTitle'))}</div>
        <div class="lp-row">
          <label class="lp-label" for="lp-diary-style">${esc(t('diary.style'))}</label>
          <select class="text_pole lp-select" id="lp-diary-style" data-path="diary.style">
            <option value="natural"${style === 'natural' ? ' selected' : ''}>${esc(t('diary.style.natural'))}</option>
            <option value="concise"${style === 'concise' ? ' selected' : ''}>${esc(t('diary.style.concise'))}</option>
          </select>
        </div>
        <div class="lp-note">${esc(t('diary.estimate', { days: dated.length, calls, chars: sumSent.toLocaleString(), diary: r.totals.diary.toLocaleString() }))}</div>
        <div class="lp-note">${esc(t('diary.filterHint'))}</div>
        ${warn}
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="diary-start"${pending || !calls ? ' disabled' : ''}>${esc(t('diary.start', { n: dated.length }))}</button>
        </div>
      </div>`;
}

const DIARY_STATE_ICON = { done: '✅', partial: '⏳', error: '⚠️', none: '…' };

/** 📖 日記：每一天一列，點開看全文和重點，可以編輯、重寫、換寫法、再壓一次、換回原版、刪除。 */
function diarySection() {
    const list = listDiary();
    const pending = diaryPending();
    if (!list.length && !pending) return '';
    const v = view.diary;
    const total = list.reduce((n, d) => n + d.chars, 0);
    const progress = pending ? `<div class="lp-callout lp-row" role="status" data-role="diary-progress"><span>${esc(t('diary.progress', { n: pending }))}</span><span class="lp-spacer"></span>
        <button type="button" class="menu_button lp-btn" data-action="diary-pause">${esc(t('diary.pause'))}</button></div>` : '';
    const loaded = hasLoadedDays();
    const rows = list.map((d) => {
        const open = v.open.has(d.date);
        const head = `<button type="button" class="lp-row-head" data-action="diary-toggle" data-date="${esc(d.date)}" aria-expanded="${open}">
            <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
            <b>${esc(d.date ? `${d.date}（${weekdayName(d.date, 'short')}）` : t('old.noDate'))}</b>
            <span class="lp-note">${esc(DIARY_STATE_ICON[d.state])} ${esc(t('diary.chars', { n: d.chars.toLocaleString() }))}${d.use === 'compressed' ? ` ・${esc(t('diary.usingCompressed'))}` : ''}${d.parts.length > 1 ? ` ・${esc(t('old.dayParts', { n: d.parts.length }))}` : ''}</span>
            ${open ? '' : `<span class="lp-row-preview">${esc((d.use === 'compressed' ? d.compressed.summary : d.original).slice(0, 60))}</span>`}
          </button>`;
        return `<li class="lp-diary-day" data-diary-date="${esc(d.date)}">${head}${open ? diaryBody(d, loaded) : ''}</li>`;
    }).join('');
    const batch = list.length ? `<div class="lp-row lp-diary-batch">
        <span>${esc(t('diary.batch'))}</span>
        <input type="number" class="text_pole lp-num" data-role="diary-batch-min" min="100" step="100" value="${v.batchMin}" aria-label="${esc(t('diary.batchMin'))}"><span>${esc(t('diary.batchUnit'))}</span>
        ${ratioSelect('diary-batch-ratio', v.batchRatio)}
        <button type="button" class="menu_button lp-btn" data-action="diary-batch">${esc(t('diary.batchGo'))}</button>
      </div>${v.batchRatio < MIN_SAFE_RATIO ? `<div class="lp-note lp-warn">${esc(t('diary.lowRatio'))}</div>` : ''}` : '';
    return `
      <details class="lp-sec lp-diary" data-role="diary"${v.show ? ' open' : ''}>
        <summary data-action="diary-show"><span class="lp-sec-title">${esc(t('diary.title'))}</span><span class="lp-sec-hint">${esc(t('diary.total', { days: list.length, chars: total.toLocaleString() }))}</span></summary>
        <div class="lp-sec-body">
          ${progress}
          <div class="lp-note">${esc(t('diary.hint'))}</div>
          ${v.msg ? `<div class="lp-note" role="status" data-role="diary-msg">${esc(v.msg)}</div>` : ''}
          ${batch}
          <ul class="lp-diary-list">${rows}</ul>
        </div>
      </details>`;
}

function ratioSelect(role, value) {
    return `<select class="text_pole lp-select" data-role="${role}" aria-label="${esc(t('diary.ratio'))}">${RATIOS.map((r) => `<option value="${r}"${r === value ? ' selected' : ''}>${esc(t('diary.ratioOpt', { n: Math.round(r * 100) }))}</option>`).join('')}</select>`;
}

function diaryBody(d, loaded) {
    const v = view.diary;
    if (v.editing === d.date) {
        return `<div class="lp-diary-body"><textarea class="text_pole lp-diary-edit" data-role="diary-edit" rows="8">${esc(d.use === 'compressed' ? d.compressed.summary : d.original)}</textarea>
          <div class="lp-row"><button type="button" class="menu_button lp-btn lp-primary" data-action="diary-save" data-date="${esc(d.date)}">${esc(t('anniv.save'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="diary-edit-cancel">${esc(t('anniv.cancel'))}</button></div></div>`;
    }
    const meta = [d.parts.find((p) => p?.time)?.time, d.parts.find((p) => p?.location)?.location].filter(Boolean).join('・');
    const text = d.use === 'compressed' ? d.compressed.summary : d.original;
    const errors = d.errors.length ? `<div class="lp-note lp-warn">${esc(t('diary.errors', { error: d.errors[0] }))}</div>` : '';
    const versions = d.compressed ? `<div class="lp-row lp-diary-versions">
        <span class="lp-note">${esc(t('diary.versions', { orig: d.original.length.toLocaleString(), comp: d.compressed.summary.length.toLocaleString() }))}</span>
        <button type="button" class="menu_button lp-btn lp-mini" data-action="diary-use" data-date="${esc(d.date)}" data-which="${d.use === 'compressed' ? 'original' : 'compressed'}">${esc(t(d.use === 'compressed' ? 'diary.useOriginal' : 'diary.useCompressed'))}</button>
        <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="diary-drop-compressed" data-date="${esc(d.date)}">${esc(t('diary.dropCompressed'))}</button>
      </div>` : '';
    const points = d.points.length ? `<details class="lp-diary-points"><summary>${esc(t('diary.points', { n: d.points.length }))}</summary><ul>${d.points.map((p) => `<li>${p.level === 'major' ? '⭐ ' : ''}${esc(p.text)}</li>`).join('')}</ul></details>` : '';
    const compress = v.compress === d.date ? compressBox(d) : '';
    const style = d.style === 'concise' ? 'natural' : 'concise';
    return `<div class="lp-diary-body">
        ${meta ? `<div class="lp-note">${esc(meta)}</div>` : ''}
        <div class="lp-diary-text">${esc(text)}</div>
        ${errors}${versions}${points}
        <div class="lp-row lp-diary-actions">
          <button type="button" class="menu_button lp-btn lp-mini" data-action="diary-edit" data-date="${esc(d.date)}">${esc(t('act.edit'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="diary-compress-open" data-date="${esc(d.date)}"${d.original ? '' : ' disabled'}>${esc(t('diary.compress'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="diary-rewrite" data-date="${esc(d.date)}"${loaded ? '' : ' disabled'}>${esc(t('diary.rewrite'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="diary-restyle" data-date="${esc(d.date)}" data-style="${style}"${loaded ? '' : ' disabled'}>${esc(t(`diary.restyle.${style}`))}</button>
          <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="diary-delete" data-date="${esc(d.date)}">${esc(t('anniv.remove'))}</button>
        </div>
        ${loaded ? '' : `<div class="lp-note">${esc(t('diary.needReloadHint'))}</div>`}
        ${compress}
      </div>`;
}

/** 再壓一次的設定：勾要留的重點（重大的預設勾）、選比例，低於一半提醒。 */
function compressBox(d) {
    const v = view.diary;
    const { length } = buildCompressPrompt(d.date, { ratio: v.ratio });
    const rows = d.points.map((p, i) => `<li><label><input type="checkbox" data-role="diary-keep" data-k="${i}"${v.keep.has(i) ? ' checked' : ''}> ${p.level === 'major' ? '⭐ ' : ''}${esc(p.text)}</label></li>`).join('');
    return `<div class="lp-card lp-diary-compress" data-role="diary-compress">
        <div class="lp-scope-title">${esc(t('diary.compressTitle'))}</div>
        <div class="lp-note">${esc(t('diary.compressHint'))}</div>
        ${rows ? `<ul class="lp-diary-keep">${rows}</ul>` : `<div class="lp-note">${esc(t('diary.noPoints'))}</div>`}
        <div class="lp-row">${ratioSelect('diary-ratio', v.ratio)}<span class="lp-note">${esc(t('diary.compressTo', { from: d.original.length.toLocaleString(), to: length.toLocaleString() }))}</span></div>
        ${v.ratio < MIN_SAFE_RATIO ? `<div class="lp-note lp-warn">${esc(t('diary.lowRatio'))}</div>` : ''}
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="diary-compress-go" data-date="${esc(d.date)}">${esc(t('diary.compressGo'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="diary-compress-cancel">${esc(t('anniv.cancel'))}</button>
        </div>
      </div>`;
}

async function readOldChats() {
    const o = view.old;
    // 照聊天清單的順序反過來讀（舊的先），分支聊天重複的訊息算在比較早的那個。
    const ids = (o.list ?? []).map((x) => x.id).filter((id) => o.picked.has(id)).reverse();
    const loaded = [];
    o.msg = '';
    o.result = null;
    try {
        for (const [k, id] of ids.entries()) {
            o.reading = t('old.reading', { k: k + 1, n: ids.length, id });
            if (isPanelOpen()) render();
            loaded.push({ id, data: await loadOldChat(id) });
        }
        o.reading = t('old.analyzing');
        if (isPanelOpen()) render();
        await new Promise((r) => setTimeout(r, 0));
        o.result = analyzeChats(loaded);
        o.ids = ids;
    } catch (e) {
        o.msg = t('old.fail', { error: errorText(e) });
    }
    o.reading = '';
    if (isPanelOpen()) render();
}

// ===== 摘要分頁：補建舊樓層 =====

function catchupValues(todo) {
    const c = view.catchup;
    const first = todo[0];
    const last = todo[todo.length - 1];
    const from = Number.isInteger(c.from) ? c.from : first;
    const to = Number.isInteger(c.to) ? c.to : last;
    const block = Number.isInteger(c.block) ? c.block : (Number(getSettings().compress.l1PerL2) || 10);
    const fine = Number.isInteger(c.fine) ? c.fine : 30;
    return { from, to, block, fine };
}

function catchupEstimate(todo) {
    const v = catchupValues(todo);
    const plan = planCatchup({ from: v.from, to: v.to, block: v.block, fineFrom: fineFromFor(v.from, v.to, v.fine) });
    return t('catchup.estimate', {
        floors: plan.floors, coarse: plan.coarse.length, fine: plan.fine.length, calls: plan.calls,
        tokens: plan.tokens.toLocaleString(),
    });
}

/** 補建範圍裡「還會送出」的標籤，佔得多的排前面；在這裡改成「不讀」，預估會馬上跟著變。 */
function catchupTagList(todo) {
    const v = catchupValues(todo);
    const tags = catchupTags({ from: v.from, to: v.to }).slice(0, 12);
    if (!tags.length) return '';
    const total = tags.reduce((n, x) => n + x.tokens, 0);
    return `<details class="lp-preview-raw lp-cu-tags"${view.catchup.tagsOpen ? ' open' : ''} data-role="cu-tags">
        <summary>${esc(t('catchup.tags.title', { n: tags.length, tokens: total.toLocaleString() }))}</summary>
        <div class="lp-note">${esc(t('catchup.tags.desc'))}</div>
        <ul class="lp-tag-list">${tags.map((x) => tagRow(x, { stats: true })).join('')}</ul>
      </details>`;
}

function catchupCard(todo) {
    const v = catchupValues(todo);
    const num = (key, value, min, max, label) =>
        `<input type="number" class="text_pole lp-num" data-cu="${key}" min="${min}" max="${max}" step="1" value="${value}" aria-label="${esc(label)}">`;
    const lastIndex = getChat().length - 1;
    const warn = usesMain('catchup') ? `<div class="lp-callout lp-warn">${esc(t('catchup.mainWarn'))}</div>` : '';
    return `
      <div class="lp-card lp-catchup" data-role="catchup">
        <div class="lp-scope-title">${esc(t('catchup.title'))}</div>
        <div class="lp-note">${esc(t('catchup.desc'))}</div>
        <div class="lp-row">${inline('catchup.range', { from: num('from', v.from, 0, lastIndex, t('catchup.from')), to: num('to', v.to, 0, lastIndex, t('catchup.to')) })}</div>
        <div class="lp-row">${inline('catchup.fine', { n: num('fine', v.fine, 0, 100000, t('catchup.fine.aria')) })}</div>
        <div class="lp-row">${inline('catchup.block', { n: num('block', v.block, 2, 100, t('catchup.block.aria')) })}</div>
        ${checkbox('catchup.askExtras', t('set.extras.ask'), true)}
        ${getSettings().catchup?.askExtras !== false ? `<label class="lp-field" for="lp-extra-words"><span class="lp-label">${esc(t('set.extras.words'))}</span>
          <input id="lp-extra-words" type="text" class="text_pole lp-grow" data-path="catchup.extraWords" value="${esc(getSettings().catchup?.extraWords ?? '')}" autocomplete="off" spellcheck="false"></label>` : ''}
        <div class="lp-note lp-catchup-estimate" data-role="cu-estimate">${esc(catchupEstimate(todo))}</div>
        <div data-role="cu-tags-box">${catchupTagList(todo)}</div>
        ${warn}
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="backfill-yes">${esc(t('catchup.start'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="backfill-no">${esc(t('sum.backfill.no'))}</button>
        </div>
      </div>`;
}

// ===== 摘要分頁：補建前找到的番外／小劇場／IF 線 =====

function extrasList(cu) {
    if (!cu) return view.extras.list; // 重新檢查：開始時就算好了
    const key = `${chatKey()}|${cu.startedAt}|${remaining()}`;
    if (view.extras.key !== key) {
        view.extras = { key, list: findExtras(cu.from, cu.to), choice: new Map(), rescan: false };
    }
    return view.extras.list;
}

/** cu：補建前的清單；null：資料管理的「重新檢查所有樓層」。 */
function extrasCard(cu) {
    const rescan = !cu;
    const list = extrasList(cu);
    if (rescan && !list.length) {
        return `<div class="lp-callout lp-row" data-role="extras"><span>${esc(t('extras.rescanNone'))}</span><span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn" data-action="extras-close">${esc(t('extras.close'))}</button></div>`;
    }
    const choice = (i) => view.extras.choice.get(i) ?? 'side';
    const skips = list.filter((x) => choice(x.index) === 'skip').length;
    const sides = list.filter((x) => choice(x.index) === 'side').length;
    const counts = { skip: skips, side: sides, keep: list.length - skips - sides };
    const rows = list.map((x) => {
        const opts = ['skip', 'side', 'keep'].map((c) => `<option value="${c}"${choice(x.index) === c ? ' selected' : ''}>${esc(t(`extras.${c}`))}</option>`).join('');
        const head = x.excerpt.slice(0, 150);
        return `<li class="lp-extra-row" data-extra="${x.index}">
          <div class="lp-row"><b>#${x.index}</b><span class="lp-badge">${esc(t('extras.word', { word: x.word }))}</span>${x.chapter ? `<span class="lp-badge lp-st-stale">${esc(t('extras.inChapter', { n: x.chapter }))}</span>` : ''}<span class="lp-spacer"></span>
            <select class="text_pole lp-select" data-role="extra-choice" data-index="${x.index}" aria-label="${esc(t('extras.choice', { n: x.index }))}">${opts}</select></div>
          ${x.user ? `<div class="lp-note lp-extra-user">${esc(t('extras.user', { text: x.user }))}</div>` : ''}
          <div class="lp-extra-text">${esc(head)}${x.excerpt.length > head.length ? '…' : ''}</div>
          ${x.around ? `<div class="lp-extra-text lp-extra-around" data-role="extra-around">${esc(t('extras.around'))} …${hl(x.around, x.word)}…</div>` : ''}
          ${x.excerpt.length > head.length ? `<details class="lp-tag-full"><summary>${esc(t('extras.more'))}</summary><pre class="lp-preview-text">${esc(x.excerpt)}</pre></details>` : ''}
        </li>`;
    }).join('');
    return `
      <div class="lp-card lp-extras" data-role="extras">
        <div class="lp-scope-title">${esc(t(rescan ? 'extras.rescanTitle' : 'extras.title', { n: list.length }))}</div>
        <div class="lp-note">${esc(t(rescan ? 'extras.rescanDesc' : 'extras.desc'))}</div>
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn" data-action="extras-all" data-choice="skip">${esc(t('extras.allSkip'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="extras-all" data-choice="side">${esc(t('extras.allSide'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="extras-all" data-choice="keep">${esc(t('extras.allKeep'))}</button>
        </div>
        <ul class="lp-extras-list">${rows}</ul>
        <div class="lp-row">
          ${rescan
        ? `<button type="button" class="menu_button lp-btn lp-primary" data-action="extras-apply">${esc(t('extras.apply', counts))}</button>
          <button type="button" class="menu_button lp-btn" data-action="extras-close">${esc(t('extras.close'))}</button>`
        : `<button type="button" class="menu_button lp-btn lp-primary" data-action="extras-go">${esc(t('extras.go', counts))}</button>
          <button type="button" class="menu_button lp-btn" data-action="catchup-abandon">${esc(t('catchup.abandon'))}</button>`}
        </div>
      </div>`;
}

// ===== 摘要分頁：前情提要 =====

function recapCard() {
    const recap = getRecap();
    const linked = getLinkedSummary();
    if (!recap && !linked) return '';
    const open = isSectionOpen('recap');
    const out = [];
    if (recap) {
        const busy = recap.status === 'busy';
        const status = busy ? `<span class="lp-badge lp-st-busy">${esc(t('recap.busy'))}</span>`
            : recap.status === 'fail' ? `<span class="lp-badge lp-st-fail">${esc(t('recap.fail'))}</span>`
                : `<span class="lp-badge lp-st-ok">${esc(t(recap.mode === 'condensed' ? 'recap.condensed' : 'recap.raw'))}</span>`;
        let body;
        if (view.sum.editing === 'recap') {
            body = `<textarea class="text_pole lp-sum-editor" data-digest-text aria-label="${esc(t('act.edit'))}">${esc(recap.text)}</textarea>
              <div class="lp-sum-actions">
                <button type="button" class="menu_button lp-btn lp-primary" data-action="recap-save">${esc(t('act.save'))}</button>
                <button type="button" class="menu_button lp-btn" data-action="digest-cancel">${esc(t('act.cancel'))}</button>
              </div>`;
        } else {
            const btn = (act, key, primary = false, disabled = false) => `<button type="button" class="menu_button lp-btn${primary ? ' lp-primary' : ''}" data-action="${act}"${disabled ? ' disabled' : ''}>${esc(t(key))}</button>`;
            body = `<div class="lp-recap-text">${esc(recap.text)}</div>
              ${recap.status === 'fail' ? `<div class="lp-error-text">${esc(recap.error ?? '')}</div>` : ''}
              <div class="lp-sum-actions">
                ${btn('recap-edit', 'act.edit', false, busy)}
                ${btn('recap-condense', 'recap.condense', recap.status === 'fail', busy)}
                ${recap.mode === 'condensed' && recap.raw ? btn('recap-raw', 'recap.useRaw', false, busy) : ''}
                ${lastCarry() ? btn('carry-undo', 'carry.undo', false, busy) : btn('recap-delete', 'recap.delete', false, busy)}
              </div>`;
        }
        out.push(`<div class="lp-recap" data-role="recap">
            <div class="lp-row"><span class="lp-label">${esc(t('recap.from', { chat: recap.source ?? '—' }))}</span>${status}</div>
            ${body}
          </div>`);
    }
    if (linked) {
        const text = linked.missing ? `<div class="lp-note">${esc(t('recap.linkMissing'))}</div>`
            : linked.lines.length ? `<div class="lp-recap-text">${linked.lines.map(esc).join('<br>')}</div>`
                : `<div class="lp-note">${esc(t('recap.linkEmpty'))}</div>`;
        out.push(`<div class="lp-recap lp-recap-linked" data-role="recap-linked">
            <div class="lp-row"><span class="lp-label">${esc(t('recap.linked', { chat: linked.source }))}</span><span class="lp-badge">${esc(t('recap.readonly'))}</span></div>
            ${text}
          </div>`);
    }
    return `
      <details class="lp-sec" data-recap${open ? ' open' : ''}>
        <summary><span class="lp-sec-title">📌 ${esc(t('recap.title'))}</span><span class="lp-sec-hint">${esc(t('recap.hint'))}</span></summary>
        <div class="lp-sec-body">${out.join('')}</div>
      </details>`;
}

// ===== 摘要分頁：卷 → 章 → 各層 =====

/** 群組開著嗎：「未壓縮」預設開，章和卷預設收起；都記住上次的狀態。 */
function groupOpen(id) {
    return id === 'loose' ? isSectionOpen('group:loose') : isExpanded(`group:${id}`);
}

function groupHead(id, title, kind, range, meta, state = null) {
    const open = groupOpen(id);
    const badgeHtml = state && state !== 'ok' ? badge(state) : '';
    return `
      <button type="button" class="lp-group-head" data-action="sum-group" data-group="${esc(id)}" aria-expanded="${open}">
        <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
        <span class="lp-group-title">${esc(title)}</span>
        <span class="lp-kind-tag">${esc(kind)}</span>
        <span class="lp-note">${esc(range)}</span>
        ${badgeHtml}
        <span class="lp-spacer"></span>
        <span class="lp-note lp-group-meta">${esc(meta)}</span>
      </button>`;
}

/** 章或卷的總結卡片：時間地點、內容、操作（重新壓縮、編輯）。 */
function digestCard(kind, data, state, query = '') {
    const id = data.id;
    if (view.sum.editing === id) {
        return `
          <div class="lp-digest" data-digest="${esc(id)}">
            <textarea class="text_pole lp-sum-editor" data-digest-text aria-label="${esc(t('act.edit'))}">${esc(data.summary ?? '')}</textarea>
            <div class="lp-sum-actions">
              <button type="button" class="menu_button lp-btn lp-primary" data-action="digest-save" data-kind="${kind}" data-id="${esc(id)}">${esc(t('act.save'))}</button>
              <button type="button" class="menu_button lp-btn" data-action="digest-cancel">${esc(t('act.cancel'))}</button>
            </div>
          </div>`;
    }
    const hint = state === 'stale' ? t(`${kind}.stale`) : state === 'fail' ? t('sum.hint.fail', { error: data.error ?? '' }) : '';
    return `
      <div class="lp-digest">
        ${sceneHtml({ time: data.time, location: data.location, characters: [] })}
        ${hint ? `<div class="lp-sum-hint${state === 'stale' ? ' lp-warn' : ''}">${esc(hint)}</div>` : ''}
        ${data.coarse ? `<div class="lp-note" data-role="coarse-tag">${esc(t('catchup.coarseChapter'))}</div>` : ''}
        ${data.summary ? `<div class="lp-sum-text">${hl(data.summary, query)}</div>` : ''}
        <div class="lp-sum-actions">
          <button type="button" class="menu_button lp-btn${state !== 'ok' ? ' lp-primary' : ''}" data-action="digest-redo" data-id="${esc(id)}">${esc(t('compress.redo'))}</button>
          ${state !== 'ok' && data.summary ? `<button type="button" class="menu_button lp-btn" data-action="digest-keep" data-id="${esc(id)}" title="${esc(t('compress.keep.tip'))}">${esc(t('compress.keep'))}</button>` : ''}
          ${data.coarse ? `<button type="button" class="menu_button lp-btn" data-action="digest-refine" data-id="${esc(id)}">${esc(t('catchup.refine'))}</button>` : ''}
          <button type="button" class="menu_button lp-btn" data-action="digest-edit" data-id="${esc(id)}">${esc(t('act.edit'))}</button>
        </div>
      </div>`;
}

function rangeText(indices) {
    const list = indices.filter((i) => i >= 0);
    if (!list.length) return '';
    return `#${Math.min(...list)}–#${Math.max(...list)}`;
}

/** 「隱藏 👻」開著時，跳過的樓層不列出來（⭐ 小劇場照樣列）。 */
function hideSkipped() {
    return Boolean(getSettings().ui?.hideSkip);
}

function chapterGroup(c, states, extra = new Map()) {
    const id = c.data.id;
    // extra：夾在這一章範圍裡的跳過、小劇場樓層（不屬於任何章，但放在這裡看起來比較整齊）。
    const floors = [...c.indices.filter((i) => i >= 0), ...(extra.get(id) ?? [])]
        .filter((i) => !(hideSkipped() && (states.get(i) ?? floorState(i)) === 'skip'));
    const body = groupOpen(id)
        ? `<div class="lp-group-body">${digestCard('chapter', c.data, c.state)}${floors.sort((a, b) => (view.sum.newest ? b - a : a - b)).map((i) => summaryRow(i, states.get(i) ?? floorState(i))).join('')}</div>`
        : '';
    return `<div class="lp-group">${groupHead(id, t('chapter.label', { n: c.number }), 'L2', rangeText(c.indices), t('chapter.meta', { n: c.indices.length }), c.state)}${body}</div>`;
}

function volumeGroup(v, states, extra = new Map()) {
    const id = v.data.id;
    const indices = v.chapters.flatMap((c) => c.indices);
    const kids = [...v.children].sort((a, b) => (view.sum.newest ? b.number - a.number : a.number - b.number));
    const body = groupOpen(id)
        ? `<div class="lp-group-body">${digestCard('volume', v.data, v.state)}${kids.map((x) => (v.level === 3 ? chapterGroup(x, states, extra) : volumeGroup(x, states, extra))).join('')}</div>`
        : '';
    const meta = v.level === 3 ? t('volume.meta', { n: v.children.length }) : t('level.meta', { n: v.children.length, floors: indices.filter((i) => i >= 0).length });
    return `<div class="lp-group">${groupHead(id, digestLabel(v.level, v.number), `L${v.level}`, rangeText(indices), meta, v.state)}${body}</div>`;
}

/** 失敗、過期的章和卷（含部、紀…），高的層級在前：{ fail: [...], stale: [...] }。 */
function digestsByState() {
    const st = structure();
    const out = { fail: [], stale: [] };
    const items = [
        ...[...st.volumes].sort((a, b) => b.level - a.level || a.number - b.number).map((v) => ({ kind: 'volume', label: digestLabel(v.level, v.number), level: v.level, data: v.data, state: v.state, indices: v.chapters.flatMap((c) => c.indices) })),
        ...st.chapters.map((c) => ({ kind: 'chapter', label: t('chapter.label', { n: c.number }), level: 2, data: c.data, state: c.state, indices: c.indices })),
    ];
    for (const x of items) if (out[x.state]) out[x.state].push(x);
    return out;
}

/** 篩選「失敗」「過期」時列出的一個章或卷（標題＋總結卡片，可以直接重新壓縮）。 */
function digestRow(x) {
    return `<div class="lp-group" data-fold-key="group:${esc(x.data.id)}" data-digest-row="${esc(x.data.id)}">
      <div class="lp-group-label">${esc(x.label)} <span class="lp-kind-tag">L${x.level}</span> <span class="lp-note">${esc(rangeText(x.indices))}</span></div>
      ${digestCard(x.kind, x.data, x.state)}</div>`;
}

function digestText(label, data) {
    return [label, data.summary, data.time, data.location].filter(Boolean).join(' ');
}

/** 摘要分頁有搜尋字串時：列出符合的卷、章和各層（各層也照篩選標籤）。 */
function renderSummarySearch(states, query) {
    const st = structure();
    const blocks = [];
    for (const v of st.volumes) {
        const label = digestLabel(v.level, v.number);
        if (!matches(digestText(label, v.data), query)) continue;
        const indices = v.chapters.flatMap((c) => c.indices).filter((i) => i >= 0);
        blocks.push({ at: Math.min(...indices, Infinity), html: `<div class="lp-group" data-fold-key="group:${esc(v.data.id)}"><div class="lp-group-label">${esc(label)} <span class="lp-kind-tag">L${v.level}</span> <span class="lp-note">${esc(rangeText(indices))}</span></div>${digestCard('volume', v.data, v.state, query)}</div>` });
    }
    for (const c of st.chapters) {
        const label = t('chapter.label', { n: c.number });
        if (!matches(digestText(label, c.data), query)) continue;
        blocks.push({ at: Math.min(...c.indices.filter((i) => i >= 0), Infinity), html: `<div class="lp-group" data-fold-key="group:${esc(c.data.id)}"><div class="lp-group-label">${esc(label)} <span class="lp-kind-tag">L2</span> <span class="lp-note">${esc(rangeText(c.indices))}</span></div>${digestCard('chapter', c.data, c.state, query)}</div>` });
    }
    for (const [i, state] of states) {
        if (!matchesFilter(state, view.sum.filter) || !matches(floorText(i), query)) continue;
        blocks.push({ at: i, html: summaryRow(i, state, query) });
    }
    blocks.sort((a, b) => (view.sum.newest ? b.at - a.at : a.at - b.at));
    const count = `<div class="lp-note" role="status">${esc(t('search.count', { n: blocks.length }))}</div>`;
    return blocks.length ? count + blocks.map((b) => b.html).join('') : `<div class="lp-wip">${esc(t('search.none'))}</div>`;
}

/**
 * 跳過、小劇場的樓層不會被壓進章，以前全都擠在「未壓縮」裡（範圍變成 #1271–#3262，排序也亂掉）。
 * 現在夾在章和章之間的（後面還有壓好的樓層），放進它前面那一章顯示。回傳 Map<章 id, index[]> 和留在未壓縮的。
 */
function attachLoose(st, loose, states) {
    const extra = new Map();
    const chapters = st.chapters
        .map((c) => ({ id: c.data.id, min: Math.min(...c.indices.filter((i) => i >= 0), Infinity) }))
        .filter((c) => c.min !== Infinity)
        .sort((a, b) => a.min - b.min);
    const lastClaimed = Math.max(-1, ...st.claimed);
    const rest = [];
    for (const i of loose) {
        const state = states.get(i);
        const parked = state === 'skip' || state === 'side';
        let owner = null;
        if (parked && i < lastClaimed) for (const c of chapters) if (c.min < i) owner = c.id;
        if (owner) {
            if (!extra.has(owner)) extra.set(owner, []);
            extra.get(owner).push(i);
        } else {
            rest.push(i);
        }
    }
    return { extra, rest };
}

function renderTree(states) {
    const st = structure();
    const blocks = []; // { at, last, html }：照最早（最舊在上）或最新（最新在上）的樓層排序
    // 未壓縮：不屬於任何章的樓層（夾在章之間的跳過、小劇場放進章裡；「隱藏 👻」時跳過的不列）。
    const { extra, rest } = attachLoose(st, [...states.keys()].filter((i) => !st.claimed.has(i)), states);
    const loose = rest.filter((i) => !(hideSkipped() && states.get(i) === 'skip'));
    if (loose.length) {
        const sorted = [...loose].sort((a, b) => (view.sum.newest ? b - a : a - b));
        const shown = sorted.slice(0, view.sum.limit);
        const open = groupOpen('loose');
        const more = sorted.length > shown.length
            ? `<button type="button" class="menu_button lp-btn lp-more" data-action="sum-more">${esc(t('sum.more', { n: sorted.length - shown.length }))}</button>` : '';
        const n = Number(getSettings().compress.l1PerL2) || 10;
        blocks.push({
            at: Math.min(...loose),
            last: Math.max(...loose),
            html: `<div class="lp-group">${groupHead('loose', t('group.loose'), 'L1', rangeText(loose), t('group.looseMeta', { n: loose.length, every: n }))}
              ${open ? `<div class="lp-group-body">${shown.map((i) => summaryRow(i, states.get(i))).join('')}${more}</div>` : ''}</div>`,
        });
    }
    for (const c of st.chapters) {
        if (st.claimedChapters.has(c.data.id)) continue;
        const own = c.indices.filter((i) => i >= 0);
        blocks.push({ at: Math.min(...own, Infinity), last: Math.max(...own, -1), html: chapterGroup(c, states, extra) });
    }
    // 卷以上：只列最上層的（沒被更高一層收進去的），點開一層一層往下。
    for (const v of st.volumes) {
        if (st.claimedVolumes.has(v.data.id)) continue;
        const indices = v.chapters.flatMap((c) => c.indices);
        const own = indices.filter((i) => i >= 0);
        blocks.push({ at: Math.min(...own, Infinity), last: Math.max(...own, -1), html: volumeGroup(v, states, extra) });
    }
    // 最新在上：比每一組最新的那一層（未壓縮裡有很舊的樓層時，才不會整組掉到最下面）。
    blocks.sort((a, b) => (view.sum.newest ? b.last - a.last : a.at - b.at));
    return blocks.map((b) => b.html).join('');
}

let summaryRefreshTimer = null;
function canAutoRefresh() {
    if (!isPanelOpen() || !(view.check.open || ['summary', 'notes', 'done', 'memories'].includes(view.tab))) return false;
    // 正在填表單（記事、章／卷總結、回憶）時不重畫，免得打到一半的字不見。
    if (view.notes.editing || view.notes.adding || view.sum.editing || view.mem.editing || view.mem.adding) return false;
    // 其他輸入框（例如月曆的「新增」）正在打字時也不重畫（搜尋框重畫時會自己保留，不算）。
    const active = document.activeElement;
    if (active && panel?.contains(active) && active.matches('input:not([type=checkbox]):not([type=radio]), textarea') && !active.dataset.search && active.value) return false;
    return true;
}

function scheduleRefresh() {
    if (!canAutoRefresh()) return;
    clearTimeout(summaryRefreshTimer);
    // 觸發時再檢查一次：排程之後使用者可能已經開始編輯了。
    summaryRefreshTimer = setTimeout(() => { if (canAutoRefresh()) render(); }, 80);
}
onSummaryChange(scheduleRefresh);
onNotesChange(scheduleRefresh);
onCarryChange(scheduleRefresh);
onDiaryChange(scheduleRefresh);
onCalendarChange(scheduleRefresh);
onMemoriesChange(scheduleRefresh);
onTitleProgress(() => { if (isPanelOpen() && ['notes', 'done'].includes(view.tab)) render(); });
// 調用紀錄有新的一筆：設定頁的那一區打開著才重畫（不要打斷其他操作）。
onUsageChange(() => { if (isPanelOpen() && view.tab === 'settings' && view.openSections.has('usage') && canAutoRefresh()) render(); });
// 每次送出後更新標題列的統計（不整頁重畫）。
onStatsChange(() => {
    const el = isPanelOpen() ? panel.querySelector('.lp-stats') : null;
    if (el) el.textContent = statsText();
});

// ===== 記事分頁 =====

const SECTION_HINT = { character: 'notes.characterHint', promise: 'notes.promiseHint' };
const KIND_KEY = { character: 'characters', item: 'items', promise: 'promises', todo: 'todos' };

function floorLink(index, key) {
    return `<button type="button" class="lp-link" data-action="note-jump" data-index="${index}">${esc(t(key, { n: index }))}</button>`;
}

function noteTrace(note) {
    const parts = [];
    if (note.carried && note.createdFloor === null) parts.push(esc(t(note.source ? 'notes.carried' : 'notes.shared', { chat: note.source ?? '' })));
    else parts.push(note.createdFloor === null ? esc(t(note.fromCard ? 'notes.cardAdd' : 'notes.manualAdd')) : floorLink(note.createdFloor, 'notes.created'));
    if (note.updatedFloor !== null && note.updatedFloor !== note.createdFloor) parts.push(floorLink(note.updatedFloor, 'notes.updated'));
    if (note.state !== 'active') {
        parts.push(note.closedFloor === null ? esc(t('notes.closedManual')) : floorLink(note.closedFloor, 'notes.closed'));
    }
    return `<div class="lp-note-trace">${parts.join(' · ')}</div>`;
}

function noteForm(type, data, { id = null } = {}) {
    const fields = (id ? fieldsOf({ type, data }) : NOTE_FIELDS[type]).map((f, i) => {
        const num = NUMBER_FIELDS.has(f);
        const attrs = num ? 'type="number" min="0" step="1" inputmode="numeric"' : DATE_FIELDS.has(f) ? 'type="date"' : 'type="text"';
        return `
      <label class="lp-field"><span class="lp-label">${esc(fieldLabel(type, f))}</span>
        <input ${attrs} class="text_pole" data-note-field="${f}" value="${esc(data?.[f] ?? '')}"${i === 0 ? ' data-autofocus' : ''}></label>`;
    }).join('');
    return `
      <div class="lp-note-card lp-note-form" data-note-form="${id ?? ''}" data-type="${type}">
        <div class="lp-form-grid">${fields}</div>
        <div class="lp-sum-actions">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="note-save">${esc(t('notes.act.save'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="note-cancel">${esc(t('notes.act.cancel'))}</button>
        </div>
      </div>`;
}

/** 「{{user}}：米米」這樣的主角標籤。 */
function roleLabel(role) {
    const c = ctx();
    return t(`notes.role.${role}`, { name: (role === 'user' ? c?.name1 : c?.name2) || '' });
}

function isPlanNote(note) {
    return note?.type === 'promise' || note?.type === 'todo';
}

function confirmingPlanDelete(id) {
    const pending = view.notes.confirmDelete;
    return pending?.id === id && pending.chat === chatKey() && pending.metadata === ctx()?.chatMetadata;
}

function planDeleteButton(note) {
    return confirmingPlanDelete(note.id) ? '' : `<button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="note-delete-ask" data-id="${esc(note.id)}">${esc(t('done.delete'))}</button>`;
}

function planDeleteConfirmation(note) {
    if (!confirmingPlanDelete(note.id)) return '';
    return `<div class="lp-callout lp-warn lp-row" data-role="note-delete-confirm">
        <span>${esc(t('notes.deleteConfirm', { title: displayTitle(note) }))}</span><span class="lp-spacer"></span>
        <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="note-delete-yes" data-id="${esc(note.id)}">${esc(t('done.delete'))}</button>
        <button type="button" class="menu_button lp-btn lp-mini" data-action="note-delete-no">${esc(t('notes.act.cancel'))}</button>
      </div>`;
}

function noteActions(note, roles = null) {
    const btn = (act, key, extra = '', vars = {}) =>
        `<button type="button" class="menu_button lp-btn lp-mini" data-action="${act}" data-id="${note.id}"${extra}>${esc(t(key, vars))}</button>`;
    const out = [btn('note-edit', 'notes.act.edit'),
        btn('note-pin', note.pinned ? 'notes.act.unpin' : 'notes.act.pin', ` data-on="${Boolean(note.pinned)}" aria-pressed="${Boolean(note.pinned)}"`)];
    if (note.type === 'character') {
        // 指定這個人物是 {{user}} 還是 {{char}}（自動認錯的時候用）。手動指定的才能取消。
        const c = ctx();
        const current = roles?.get(note.id) ?? null;
        for (const role of ['user', 'char']) {
            const on = current === role;
            const name = (role === 'user' ? c?.name1 : c?.name2) || '';
            if (on && note.role === role) out.push(btn('note-role', `notes.act.unrole`, ` data-role-set="" aria-pressed="true"`, { name }));
            else if (!on) out.push(btn('note-role', `notes.act.role.${role}`, ` data-role-set="${role}" aria-pressed="false"`, { name }));
        }
    }
    if (note.type === 'item') out.push(btn('note-complete', 'notes.act.used', ' data-result="used"'));
    if (note.type === 'todo') out.push(btn('note-complete', 'notes.act.done', ' data-result="done"'));
    if (note.type === 'promise' && note.state === 'active') {
        out.push(btn('note-complete', 'notes.act.kept', ' data-result="kept"'));
        out.push(btn('note-complete', 'notes.act.broken', ' data-result="broken"'));
    }
    if (note.type === 'promise' && note.state === 'broken') out.push(btn('note-reopen', 'notes.act.reopen'));
    if (isPlanNote(note)) out.push(planDeleteButton(note));
    return `<div class="lp-sum-actions">${out.join('')}</div>${isPlanNote(note) ? planDeleteConfirmation(note) : ''}`;
}

/** 搜尋用：一條記事的所有文字。 */
function noteText(note) {
    return [typeLabel(note.type), ...Object.values(note.data ?? {}), note.closedDetail, note.state !== 'active' ? resultLabel(note.result ?? note.state) : ''].filter(Boolean).join(' ');
}

/** 「10-21 週二・明天」：預定日期，和故事裡的今天差幾天。 */
function dueText(due, today) {
    if (!due) return '';
    const md = `${due.slice(5)} ${weekdayName(due)}`;
    if (!today) return md;
    const n = daysBetween(today, due);
    const rel = n === 0 ? t('notes.rel.today') : n === 1 ? t('notes.rel.tomorrow') : n > 0 ? t('notes.rel.in', { n }) : t('notes.rel.ago', { n: -n });
    return `${md}・${rel}`;
}

/** 約定／待辦收起時標題旁邊的日期標籤（過了還沒完成的標成警告色）。 */
function dueTag(note, today) {
    const { due } = noteDates(note);
    if (!due) return '';
    const late = note.state === 'active' && today && due < today;
    const soon = note.state === 'active' && today && due >= today && daysBetween(today, due) <= 1;
    return `<span class="lp-badge lp-due-tag${late ? ' lp-st-fail' : soon ? ' lp-st-ok' : ''}">📅 ${esc(dueText(due, today))}</span>`;
}

/** 約定／待辦點開後的日期那一行：哪天約定的、預定哪天（推算的註明從哪裡算的）。 */
function datesLine(note, today) {
    const { made, due, guessed, from } = noteDates(note);
    const parts = [];
    if (made) parts.push(`<span class="lp-label">${esc(t(`notes.made.${note.type}`))}</span> ${esc(`${made}（${weekdayName(made)}）`)}`);
    if (due) {
        const how = guessed ? ` <span class="lp-note">${esc(from === 'when' ? t('notes.guessed.when', { text: note.data.when }) : t('notes.guessed.content'))}</span>` : '';
        parts.push(`<span class="lp-label">${esc(fieldLabel(note.type, 'due'))}</span> ${esc(`${due}（${weekdayName(due)}）`)}${today ? ` <span class="lp-note">${esc(dueText(due, today).split('・')[1] ?? '')}</span>` : ''}${how}`);
    }
    return parts.length ? `<div class="lp-note-line lp-note-dates">${parts.join('<span class="lp-dot"> · </span>')}</div>` : '';
}

/** 收起時那一行的副標：人物顯示身份／關係，物件顯示在誰手上，約定顯示和誰、時間。 */
function noteSub(note) {
    const d = note.data;
    if (note.type === 'character') return [d.identity, d.relUser || d.relChar || d.relation].filter(Boolean).join(' · ');
    if (note.type === 'item') return d.holder ?? '';
    if (note.type === 'promise') return [d.with, d.when].filter(Boolean).join(' · ');
    if (note.type === 'todo') return d.when ?? '';
    return '';
}

/** 記事卡片：平常只顯示一行，點開才有全部欄位和按鈕。搜尋時符合的自動展開。 */
function noteCard(note, query = '', today = null, roles = null) {
    if (view.notes.editing === note.id) return noteForm(note.type, note.data, { id: note.id });
    const key = `note:${note.id}`;
    const open = isExpanded(key) || Boolean(query);
    const qtyTag = note.type === 'item' && note.data.quantity !== undefined ? `<span class="lp-qty-tag">×${esc(note.data.quantity)}</span>` : '';
    const broken = note.state === 'broken' ? `<span class="lp-badge lp-st-fail">${esc(resultLabel('broken'))}</span>` : '';
    const sub = noteSub(note);
    const role = roles?.get(note.id);
    const roleTag = role ? `<span class="lp-badge lp-role-tag" data-role-tag="${role}">${esc(roleLabel(role))}</span>` : '';
    const head = `
        <button type="button" class="lp-row-head" data-action="fold" data-key="${esc(key)}" aria-expanded="${open}">
          <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
          <span class="lp-note-title">${hl(displayTitle(note), query)}</span>
          ${note.pinned ? `<span class="lp-pin-tag" title="${esc(t('notes.pinned'))}" aria-label="${esc(t('notes.pinned'))}">📌</span>` : ''}${roleTag}${qtyTag}${broken}${dueTag(note, today)}
          ${!open && sub ? `<span class="lp-row-preview">${hl(sub, query)}</span>` : ''}
        </button>`;
    if (!open) return `<div class="lp-note-card lp-folded${note.state === 'broken' ? ' lp-note-broken' : ''}" data-fold-key="${esc(key)}">${head}</div>`;
    // 標題已經顯示在上面：有短標題時不重複列標題，內容照樣列出來（當詳情）；沒有短標題時內容就是標題。
    const shownAsTitle = displayTitle(note) === note.data.title ? 'title' : keyField(note.type);
    const lines = fieldsOf(note)
        .filter((f) => f !== shownAsTitle && f !== 'title' && !NUMBER_FIELDS.has(f) && !DATE_FIELDS.has(f) && note.data[f])
        .map((f) => `<div class="lp-note-line"><span class="lp-label">${esc(fieldLabel(note.type, f))}</span>${note.cardFields?.includes(f) ? ` <span class="lp-kind-tag lp-card-tag" title="${esc(t('notes.cardTag.hint'))}">${esc(t('notes.cardTag'))}</span>` : ''} ${hl(note.data[f], query)}</div>`)
        .join('');
    // 物件的數量：直接用 −／＋ 改。
    const qty = note.type === 'item' ? `
        <div class="lp-qty">
          <span class="lp-label">${esc(t('field.item.quantity'))}</span>
          <button type="button" class="menu_button lp-btn lp-mini lp-qty-btn" data-action="note-qty" data-delta="-1" data-id="${note.id}" aria-label="${esc(t('notes.qtyMinus'))}">−</button>
          <span class="lp-qty-val" aria-live="polite">${esc(note.data.quantity ?? '—')}</span>
          <button type="button" class="menu_button lp-btn lp-mini lp-qty-btn" data-action="note-qty" data-delta="1" data-id="${note.id}" aria-label="${esc(t('notes.qtyPlus'))}">＋</button>
        </div>` : '';
    return `
      <div class="lp-note-card${note.state === 'broken' ? ' lp-note-broken' : ''}" data-fold-key="${esc(key)}">
        ${head}
        ${qty}
        ${lines}
        ${datesLine(note, today)}
        ${noteTrace(note)}
        ${noteActions(note, roles)}
      </div>`;
}

/** 🌍 從世界書填寫：勾要填的條目（名字對得上已記人物的先勾好）。 */
function worldCard() {
    const w = view.notes.world;
    if (!w.open) return '';
    const st = worldFillState();
    const head = `<div class="lp-scope-title">${esc(t('world.title'))}</div><div class="lp-note">${esc(t('world.desc'))}</div>`;
    const msg = w.msg ? `<div class="lp-note" role="status" data-role="world-msg">${esc(w.msg)}</div>` : '';
    const close = `<button type="button" class="menu_button lp-btn" data-action="note-world-close">${esc(t('extras.close'))}</button>`;
    if (w.loading) return `<div class="lp-card" data-role="world">${head}<div class="lp-note">${esc(t('world.loading'))}</div></div>`;
    if (!w.list.length) return `<div class="lp-card" data-role="world">${head}<div class="lp-note">${esc(t('world.none'))}</div>${msg}<div class="lp-row">${close}</div></div>`;
    const rows = w.list.map((x) => {
        const on = w.picked.has(x.id);
        return `<li><button type="button" class="lp-row-head lp-pickable${on ? ' lp-picked' : ''}" data-action="world-pick" data-id="${esc(x.id)}" aria-pressed="${on}">
          <span class="lp-pick-box" aria-hidden="true">${on ? '✓' : ''}</span>
          <span class="lp-note-title">${esc(x.title)}</span>${x.known ? `<span class="lp-badge lp-st-ok">${esc(t('world.known'))}</span>` : ''}
          <span class="lp-row-preview">${esc([x.keys.join('、'), x.content.slice(0, 60)].filter(Boolean).join('｜'))}</span></button></li>`;
    }).join('');
    const n = w.picked.size;
    const calls = Math.ceil(n / WORLD_BATCH);
    const busy = st.busy;
    return `
      <div class="lp-card" data-role="world">
        ${head}
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn lp-mini" data-action="world-all">${esc(t('bulk.all', { n: w.list.length }))}</button>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="world-none">${esc(t('bulk.none'))}</button>
        </div>
        <ul class="lp-world-list">${rows}</ul>
        ${busy ? `<div class="lp-note" role="status">${esc(t('world.progress', { done: st.done, total: st.total }))}</div>` : ''}
        ${msg}
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn lp-primary" data-action="world-fill"${!n || busy ? ' disabled' : ''}>${esc(t('world.fill', { n, calls }))}</button>
          ${close}
        </div>
      </div>`;
}

function renderNotesTab(types = NOTE_TYPES) {
    if (!isActive()) return '';
    const query = view.query[view.tab] ?? '';
    const today = storyToday();
    const roles = types.includes('character') ? leadRoles() : null;
    const dated = types.includes('promise') || types.includes('todo');
    if (!types.length) return '';
    const sections = types.map((type) => {
        // 進行中的在前，被打破的約定在後。
        const all = sortNotes(notesOfType(type)).sort((a, b) => (a.state === 'broken') - (b.state === 'broken'));
        const shown = dated && (type === 'promise' || type === 'todo') ? all.filter((n) => dueFilter(n, today)) : all;
        const list = query ? shown.filter((n) => matches(noteText(n), query)) : shown;
        const hint = SECTION_HINT[type] ? `<span class="lp-note">${esc(t(SECTION_HINT[type]))}</span>` : '';
        const adding = view.notes.adding === type ? noteForm(type, {}) : '';
        const secKey = `sec:${type}`;
        // 搜尋時區塊一律打開，才看得到結果。
        const open = isSectionOpen(secKey) || Boolean(query) || Boolean(adding);
        const count = query || list.length !== all.length ? t('search.countOf', { n: list.length, total: all.length }) : t('notes.count', { n: all.length });
        return `
          <section class="lp-note-section">
            <div class="lp-row lp-sec-head">
              <button type="button" class="lp-sec-toggle" data-action="fold-sec" data-key="${secKey}" aria-expanded="${open}">
                <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                <span class="lp-scope-title">${esc(t(`kind.${KIND_KEY[type]}`))}</span>
                <span class="lp-note">${esc(count)}</span>
              </button>
              ${open && hint ? hint.replace('class="lp-note"', 'class="lp-note lp-sec-hint-text"') : ''}
              <span class="lp-spacer"></span>
              ${type === 'character' ? `<button type="button" class="menu_button lp-btn lp-mini" data-action="note-card-fill"${cardFillBusy() ? ' disabled' : ''} title="${esc(t('notes.cardFill.hint', { char: ctx()?.name2 || '{{char}}', user: ctx()?.name1 || '{{user}}' }))}">${esc(t(cardFillBusy() ? 'notes.cardFill.busy' : 'notes.cardFill'))}</button>` : ''}
              ${type === 'character' ? `<button type="button" class="menu_button lp-btn lp-mini" data-action="note-world-open" aria-pressed="${view.notes.world.open}">${esc(t('world.open'))}</button>` : ''}
              <button type="button" class="menu_button lp-btn lp-mini" data-action="note-add" data-type="${type}">${esc(t('notes.add'))}</button>
            </div>
            ${type === 'character' && view.notes.cardMsg ? `<div class="lp-note" role="status" data-role="card-msg">${esc(view.notes.cardMsg)}</div>` : ''}
            ${type === 'character' ? worldCard() : ''}
            ${adding}
            ${open ? `<div class="lp-card-grid">${list.map((n) => noteCard(n, query, today, roles)).join('')}</div>` : ''}
          </section>`;
    }).join('');
    const empty = types.every((type) => !notesOfType(type).length) && !view.notes.adding
        ? `<div class="lp-wip">${esc(t('notes.empty'))}</div>` : '';
    const none = query && types.every((type) => !notesOfType(type).some((n) => matches(noteText(n), query)))
        ? `<div class="lp-wip">${esc(t('search.none'))}</div>` : '';
    const ahead = Number(getSettings().calendar?.ahead) || 7;
    const pool = dated ? types.flatMap((type) => notesOfType(type)) : [];
    const chips = dated ? DUE_FILTERS.map((f) => {
        const n = pool.filter((x) => dueFilter(x, today, f)).length;
        const on = view.notes.filter === f;
        return `<button type="button" class="lp-chip${on ? ' lp-on' : ''}" data-action="note-filter" data-filter="${f}" aria-pressed="${on}">${esc(t(`notes.filter.${f}`, { n: ahead }))} ${n}</button>`;
    }).join('') : '';
    const sort = dated ? `<div class="lp-row lp-note-sort"><div class="lp-chips" data-role="note-filters">${chips}</div><span class="lp-spacer"></span>
        <label class="lp-label" for="lp-note-sort">${esc(t('notes.sort'))}</label>
        <select id="lp-note-sort" class="text_pole lp-select" data-role="note-sort">${['due', 'newest', 'oldest'].map((k) => `<option value="${k}"${view.notes.sort === k ? ' selected' : ''}>${esc(t(`notes.sort.${k}`))}</option>`).join('')}</select></div>` : '';
    return `${searchBox(view.tab)}${sort}${dated ? titlesBar() : ''}${empty}${none}<div class="lp-notes-stack">${sections}</div>`;
}

const USAGE_ERRORS = ['empty', 'empty_notice', 'empty_length', 'timeout', 'http', 'network', 'parse', 'bad_response'];

/** 設定 › 調用紀錄（v0.13.14）：今天／7 天／30 天、各模型、各用途、最近幾次。 */
function renderUsageSection() {
    const fmt = (n) => Math.round(n).toLocaleString();
    const tok = (v) => `${v.est ? '≈' : ''}${fmt(v.input)} / ${fmt(v.output)}`;
    const day = (n) => localDay(Date.now() - n * 86400000);
    const periods = [['today', day(0)], ['week', day(6)], ['month', day(29)]];
    const cards = periods.map(([k, since]) => {
        const v = usageSummary(since).total;
        return `<div class="lp-usage-card" data-role="usage-${k}"><div class="lp-label">${esc(t(`usage.${k}`))}</div>
          <div class="lp-usage-big">${esc(t('usage.calls', { n: fmt(v.calls) }))}</div>
          <div class="lp-note">${esc(t('usage.tokens', { tok: tok(v) }))}</div>
          ${v.fails ? `<div class="lp-note lp-warn-text">${esc(t('usage.fails', { n: v.fails }))}</div>` : ''}</div>`;
    }).join('');
    const month = usageSummary(day(29));
    const table = (rows, label) => rows.length ? `<table class="lp-usage-table"><thead><tr><th>${esc(label)}</th><th>${esc(t('usage.col.calls'))}</th><th>${esc(t('usage.col.tokens'))}</th><th>${esc(t('usage.col.fail'))}</th><th>${esc(t('usage.col.avg'))}</th></tr></thead><tbody>${rows.map((r) => `
        <tr><td>${esc(r.name)}</td><td>${fmt(r.calls)}</td><td>${esc(tok(r))}</td><td>${r.calls ? Math.round((r.fails / r.calls) * 100) : 0}%</td><td>${r.calls ? (r.ms / r.calls / 1000).toFixed(1) : '–'}s</td></tr>`).join('')}</tbody></table>` : '';
    const recent = recentUsage(20).map((r) => {
        const time = new Date(r.at).toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        return `<li class="${r.ok ? '' : 'lp-warn-text'}">${esc(`${time}・${t(`usage.p.${r.purpose}`)}・${r.model}・${r.est ? '≈' : ''}${fmt(r.input)}/${fmt(r.output)}・${(r.ms / 1000).toFixed(1)}s${r.ok ? '' : `・${t('usage.failed')} ${USAGE_ERRORS.includes(r.error) ? t(`usage.err.${r.error}`) : (r.error ?? '')}`}`)}</li>`;
    }).join('');
    return `
      <div class="lp-note">${esc(t('usage.desc'))}</div>
      <div class="lp-usage-cards">${cards}</div>
      ${month.total.calls ? `<div class="lp-scope-title">${esc(t('usage.byModel'))}</div>${table(month.byModel.map((r) => ({ ...r, name: r.model })), t('usage.col.model'))}
      <div class="lp-scope-title">${esc(t('usage.byPurpose'))}</div>${table(month.byPurpose.map((r) => ({ ...r, name: t(`usage.p.${r.purpose}`) })), t('usage.col.purpose'))}` : `<div class="lp-note">${esc(t('usage.empty'))}</div>`}
      ${recent ? `<details class="lp-preview-raw"><summary>${esc(t('usage.recent'))}</summary><ul class="lp-usage-recent" data-role="usage-recent">${recent}</ul></details>` : ''}
      ${month.total.calls || recent ? `<div class="lp-row"><span class="lp-spacer"></span><button type="button" class="menu_button lp-btn lp-danger" data-action="usage-clear">${esc(t(view.usageConfirm ? 'usage.clearYes' : 'usage.clear'))}</button></div>` : ''}`;
}

/** 設定 › 資料管理：導出、導入、重新檢查番外、刪除（v0.13.7）。 */
function renderDataSection() {
    if (!isActive()) return `<div class="lp-note">${esc(t('data.needChat'))}</div>`;
    const d = view.data;
    const opt = (key, label) => `<label class="lp-check"><input type="checkbox" data-role="data-opt" data-key="${key}"${d[key] ? ' checked' : ''}><span>${esc(label)}</span></label>`;
    const modeRadio = (m) => `<label class="lp-check"><input type="radio" name="lp-import-mode" data-role="data-opt" data-key="mode" value="${m}"${d.mode === m ? ' checked' : ''}><span>${esc(t(`data.mode.${m}`))}</span></label>`;
    const f = d.file;
    const fileInfo = f ? `<div class="lp-note" data-role="data-file-info">${esc(t('data.fileInfo', { name: d.fileName, character: f.character || '?', chat: f.chat || '?', n: f.floors.length, date: String(f.exportedAt ?? '').slice(0, 10) }))}</div>` : '';
    const wipe = d.confirmWipe
        ? `<div class="lp-callout lp-warn lp-row" data-role="data-wipe-confirm"><span>${esc(t('data.wipeConfirm'))}</span><span class="lp-spacer"></span>
            <button type="button" class="menu_button lp-btn lp-danger" data-action="data-wipe">${esc(t('data.wipeYes'))}</button>
            <button type="button" class="menu_button lp-btn" data-action="data-wipe-cancel">${esc(t('act.cancel'))}</button></div>`
        : `<button type="button" class="menu_button lp-btn lp-danger" data-action="data-wipe">${esc(t('data.wipe'))}</button>`;
    return `
      ${d.message ? `<div class="lp-callout" role="status" data-role="data-message">${esc(d.message)}</div>` : ''}
      <div class="lp-scope-title">${esc(t('data.export'))}</div>
      <div class="lp-note">${esc(t('data.export.note'))}</div>
      ${opt('exportSettings', t('data.exportSettings'))}
      <div class="lp-row"><button type="button" class="menu_button lp-btn lp-primary" data-action="data-export">${esc(t('data.exportBtn'))}</button></div>
      <div class="lp-scope-title">${esc(t('data.import'))}</div>
      <input type="file" accept=".json,application/json" class="lp-file" data-role="data-file" aria-label="${esc(t('data.import'))}">
      ${fileInfo}
      ${modeRadio('merge')}${modeRadio('replace')}
      ${opt('importSettings', t('data.importSettings'))}
      ${d.confirmReplace ? `<div class="lp-callout lp-warn">${esc(t('data.replaceConfirm'))}</div>` : ''}
      <div class="lp-row"><button type="button" class="menu_button lp-btn" data-action="data-import"${f ? '' : ' disabled'}>${esc(t(d.confirmReplace ? 'data.importYes' : 'data.importBtn'))}</button>
        ${d.confirmReplace ? `<button type="button" class="menu_button lp-btn" data-action="data-wipe-cancel">${esc(t('act.cancel'))}</button>` : ''}</div>
      <div class="lp-scope-title">${esc(t('data.rescan'))}</div>
      <div class="lp-note">${esc(t('data.rescan.note'))}</div>
      <div class="lp-row"><button type="button" class="menu_button lp-btn" data-action="data-rescan">${esc(t('data.rescanBtn'))}</button></div>
      <div class="lp-scope-title">${esc(t('data.wipeTitle'))}</div>
      <div class="lp-note">${esc(t('data.wipe.note'))}</div>
      <div class="lp-row">${wipe}</div>`;
}

/** 「幫 N 條補標題」：舊的約定／待辦沒有短標題（新的摘要時模型就會寫）。 */
function titlesBar() {
    const p = titleProgress();
    if (p.busy) return `<div class="lp-callout" role="status" data-role="titles">${esc(t('titles.busy', { done: p.done, total: p.total }))}</div>`;
    const n = notesWithoutTitle().length;
    const err = p.error ? `<div class="lp-error-text">${esc(errorText(p.error))}</div>` : '';
    if (!n) return err ? `<div class="lp-callout" data-role="titles">${err}</div>` : '';
    return `<div class="lp-callout lp-row" data-role="titles"><span>${esc(t('titles.ask', { n, calls: Math.ceil(n / TITLE_BATCH) }))}</span><span class="lp-spacer"></span>
        <button type="button" class="menu_button lp-btn" data-action="titles-fill">${esc(t('titles.fill'))}</button>${err}</div>`;
}

const DUE_FILTERS = ['all', 'soon', 'late', 'nodate'];

/**
 * 約定／待辦的篩選（使用者要求）：soon 快到期（今天起 calendar.ahead 天內）、late 過期還沒完成、nodate 沒有預定日期。
 * 被打破的約定只在「全部」裡。
 */
function dueFilter(note, today, filter = view.notes.filter) {
    if (filter === 'all') return true;
    if (note.state !== 'active') return false;
    const { due } = noteDates(note);
    if (filter === 'nodate') return !due;
    if (!due || !today) return false;
    const n = daysBetween(today, due);
    if (filter === 'late') return n < 0;
    if (filter === 'soon') return n >= 0 && n <= (Number(getSettings().calendar?.ahead) || 7);
    return true;
}

/**
 * 約定／待辦的排序（使用者要求）。人物、物件照原本的順序。
 * due：有預定日期的照日期（過期的在最前面），沒有的排後面（照約定日期）；newest／oldest：照約定的日期（沒有就照樓層）。
 */
function sortNotes(list) {
    if (!list.some((n) => n.type === 'promise' || n.type === 'todo')) return list;
    const keyed = list.map((n, k) => {
        const { made, due } = noteDates(n);
        // 沒有故事日期時用樓層排（手動新增的放最後）。
        const madeKey = `${made || '9999-99-99'}|${String(n.createdFloor ?? 1e9).padStart(10, '0')}|${String(k).padStart(6, '0')}`;
        return { n, due, madeKey };
    });
    const by = {
        due: (a, b) => (a.due ? 0 : 1) - (b.due ? 0 : 1) || (a.due || '').localeCompare(b.due || '') || a.madeKey.localeCompare(b.madeKey),
        newest: (a, b) => b.madeKey.localeCompare(a.madeKey),
        oldest: (a, b) => a.madeKey.localeCompare(b.madeKey),
    }[view.notes.sort] ?? (() => 0);
    return keyed.sort(by).map((x) => x.n);
}

// ===== 已完成分頁 =====

/** 完成時的詳情：模型寫的「怎麼完成的」優先；沒有就用完成那一層的摘要（粗略補建的用那一章的）。 */
function closedDetail(note) {
    if (note.closedDetail) return { text: note.closedDetail, from: 'model' };
    if (note.closedFloor === null || note.closedFloor === undefined) return null;
    const e = getEntry(note.closedFloor);
    if (e?.summary) return { text: e.summary, from: 'floor', floor: note.closedFloor };
    const ch = structure().chapters.find((c) => c.indices.includes(note.closedFloor));
    if (ch?.data.summary) return { text: ch.data.summary, from: 'chapter', floor: note.closedFloor, n: ch.number };
    return null;
}

/** 「✓ 12-14（已過 20 天）」 */
function closedText(note, today) {
    const d = closedDateOf(note);
    if (!d) return '';
    const n = today ? daysBetween(d, today) : null;
    return n === null || n < 0 ? `${d.slice(5)} ${weekdayName(d)}` : `${d.slice(5)} ${weekdayName(d)}・${n === 0 ? t('notes.rel.today') : t('notes.rel.ago', { n })}`;
}

function renderDoneTab() {
    if (!isActive()) return '';
    const today = storyToday();
    // 最近完成的在上面（沒有日期的照完成的樓層）。
    const list = closedNotes().map((n) => ({ n, d: closedDateOf(n), f: n.closedFloor ?? -1 }))
        .sort((a, b) => (b.d || '').localeCompare(a.d || '') || b.f - a.f).map((x) => x.n);
    const query = view.query.done;
    const shown = query ? list.filter((n) => matches(noteText(n), query)) : list;
    const rows = shown.map((note) => {
        const key = `done:${note.id}`;
        const open = isExpanded(key) || Boolean(query);
        const when = closedText(note, today);
        const head = `
          <button type="button" class="lp-row-head" data-action="fold" data-key="${esc(key)}" aria-expanded="${open}">
            <span class="lp-sum-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
            <span class="lp-chip-static">${esc(typeLabel(note.type))}</span>
            <span class="lp-note-title">${hl(displayTitle(note), query)}</span>
            <span class="lp-note">（${esc(resultLabel(note.result))}）</span>
            ${when ? `<span class="lp-badge lp-done-date">✓ ${esc(when)}</span>` : ''}
          </button>`;
        if (!open) return `<div class="lp-floor-row lp-folded" data-fold-key="${esc(key)}">${head}</div>`;
        const d = note.data ?? {};
        const lines = [];
        if (d.with) lines.push(`<div class="lp-note-line"><span class="lp-label">${esc(fieldLabel(note.type, 'with'))}</span> ${hl(d.with, query)}</div>`);
        const { made } = noteDates(note);
        const closed = closedDateOf(note);
        const dates = [
            made ? `<span class="lp-label">${esc(t(`notes.made.${note.type}`))}</span> ${esc(`${made}（${weekdayName(made)}）`)}` : '',
            closed ? `<span class="lp-label">${esc(t('done.closedOn'))}</span> ${esc(`${closed}（${weekdayName(closed)}）`)}` : '',
            closed && today && daysBetween(closed, today) > 0 ? `<span class="lp-note">${esc(t('notes.rel.ago', { n: daysBetween(closed, today) }))}</span>` : '',
        ].filter(Boolean);
        if (dates.length) lines.push(`<div class="lp-note-line lp-note-dates">${dates.join('<span class="lp-dot"> · </span>')}</div>`);
        const content = d[keyField(note.type)];
        if (content && content !== displayTitle(note)) lines.push(`<div class="lp-note-line"><span class="lp-label">${esc(fieldLabel(note.type, keyField(note.type)))}</span> ${hl(content, query)}</div>`);
        const detail = closedDetail(note);
        if (detail) {
            const src = detail.from === 'model' ? '' : ` <span class="lp-note">${esc(detail.from === 'floor' ? t('done.detailFloor', { n: detail.floor }) : t('done.detailChapter', { n: detail.n }))}</span>`;
            lines.push(`<div class="lp-note-line lp-done-detail" data-role="done-detail"><span class="lp-label">${esc(t('done.detail'))}</span>${src} ${hl(detail.text, query)}</div>`);
        }
        return `
          <div class="lp-floor-row lp-unfolded" data-fold-key="${esc(key)}">
            ${head}
            <div class="lp-floor-main">
              ${lines.join('')}
              ${noteTrace(note)}
              <div class="lp-sum-actions">
                <button type="button" class="menu_button lp-btn lp-mini" data-action="note-reopen" data-id="${note.id}">${esc(t('done.restore'))}</button>
                ${isPlanNote(note) ? planDeleteButton(note) : `<button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="note-delete" data-id="${note.id}">${esc(t('done.delete'))}</button>`}
              </div>
              ${isPlanNote(note) ? planDeleteConfirmation(note) : ''}
            </div>
          </div>`;
    }).join('');
    let clear = '';
    if (list.length && view.notes.confirmClear) {
        clear = `<div class="lp-callout lp-row"><span>${esc(t('done.clearConfirm', { n: list.length }))}</span><span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn lp-danger" data-action="done-clear-yes">${esc(t('done.clearYes'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="done-clear-no">${esc(t('done.clearNo'))}</button></div>`;
    } else if (list.length) {
        clear = `<div class="lp-row"><span class="lp-spacer"></span><button type="button" class="menu_button lp-btn lp-danger" data-action="done-clear-ask">${esc(t('done.clear'))}</button></div>`;
    }
    return `
      <div class="lp-summary">
        <div class="lp-note">${esc(t('done.intro'))}</div>
        ${titlesBar()}
        ${list.length ? searchBox('done') : ''}
        ${!list.length ? `<div class="lp-wip">${esc(t('done.empty'))}</div>` : shown.length ? `<div class="lp-floor-list">${rows}</div>` : `<div class="lp-wip">${esc(t('search.none'))}</div>`}
        ${clear}
      </div>`;
}

// ===== 總搜尋 =====

const GLOBAL_LIMIT = 30;

function resultButton({ tab, key, title, sub = '', query }) {
    return `
      <button type="button" class="lp-result" data-action="goto" data-tab="${tab}" data-key="${esc(key)}">
        <span class="lp-result-title">${hl(title, query)}</span>
        ${sub ? `<span class="lp-result-sub">${hl(sub, query)}</span>` : ''}
      </button>`;
}

function resultGroup(label, items) {
    if (!items.length) return '';
    const more = items.length > GLOBAL_LIMIT ? `<div class="lp-note">${esc(t('search.more', { n: items.length - GLOBAL_LIMIT }))}</div>` : '';
    return `
      <section class="lp-result-group">
        <div class="lp-scope-title">${esc(label)} <span class="lp-note">${esc(t('notes.count', { n: items.length }))}</span></div>
        ${items.slice(0, GLOBAL_LIMIT).join('')}${more}
      </section>`;
}

/** 一次搜摘要、章／卷總結和所有記事；點結果就跳到那個分頁並展開那一項。 */
function renderGlobalSearch() {
    const query = view.global.query;
    const head = `<div class="lp-global-head">${searchBox('global', 'search.globalPlaceholder')}
      <button type="button" class="menu_button lp-btn" data-action="global-toggle">${esc(t('panel.close'))}</button></div>`;
    if (!isActive()) return head;
    if (!query.trim()) return `${head}<div class="lp-wip">${esc(t('search.globalHint'))}</div>`;

    const groups = [];
    const st = structure();
    const digests = [];
    for (const v of st.volumes) {
        const label = digestLabel(v.level, v.number);
        if (matches(digestText(label, v.data), query)) digests.push(resultButton({ tab: 'summary', key: `group:${v.data.id}`, title: label, sub: v.data.summary, query }));
    }
    for (const c of st.chapters) {
        const label = t('chapter.label', { n: c.number });
        if (matches(digestText(label, c.data), query)) digests.push(resultButton({ tab: 'summary', key: `group:${c.data.id}`, title: label, sub: c.data.summary, query }));
    }
    groups.push(resultGroup(t('search.groupDigests'), digests));
    const floors = aiIndices().reverse()
        .filter((i) => getEntry(i)?.summary && matches(floorText(i), query))
        .map((i) => resultButton({ tab: 'summary', key: floorKey(i), title: `#${i}`, sub: getEntry(i).summary, query }));
    groups.push(resultGroup(t('search.groupFloors'), floors));
    const tabOf = { character: 'characters', item: 'items', promise: 'notes', todo: 'notes' };
    for (const type of NOTE_TYPES) {
        if (!isTracked(type)) continue;
        const items = notesOfType(type)
            .filter((n) => matches(noteText(n), query))
            .map((n) => resultButton({ tab: tabOf[type], key: `note:${n.id}`, title: displayTitle(n), sub: matchedFields(n, query) || noteSub(n), query }));
        groups.push(resultGroup(t(`kind.${KIND_KEY[type]}`), items));
    }
    const done = closedNotes()
        .filter((n) => matches(noteText(n), query))
        .map((n) => resultButton({ tab: 'done', key: `done:${n.id}`, title: displayTitle(n), sub: `${typeLabel(n.type)}（${resultLabel(n.result)}）`, query }));
    groups.push(resultGroup(t('tab.done'), done));
    const body = groups.join('');
    return `${head}${body || `<div class="lp-wip">${esc(t('search.none'))}</div>`}`;
}

/** 總搜尋結果的副標：列出哪些欄位符合（標題本身符合的不重複列）。 */
function matchedFields(note, query) {
    const titleField = NOTE_FIELDS[note.type][0];
    return fieldsOf(note)
        .filter((f) => f !== titleField && note.data[f] && terms(query).some((x) => String(note.data[f]).toLowerCase().includes(x)))
        .map((f) => `${fieldLabel(note.type, f)}：${note.data[f]}`)
        .join('｜');
}

/** 點了總搜尋的結果：切到那個分頁、用同樣的字篩選、展開並捲到那一項。 */
function gotoResult({ tab, key }) {
    view.global.open = false;
    view.tab = tab;
    if (tab in view.query) view.query[tab] = view.global.query;
    setExpanded(key, true);
    view.focusKey = key;
    render();
}

function saveNoteForm(form) {
    const data = {};
    form.querySelectorAll('[data-note-field]').forEach((input) => { data[input.dataset.noteField] = input.value; });
    const type = form.dataset.type;
    const id = form.dataset.noteForm;
    const ok = id ? updateNoteManual(id, data) : addNoteManual(type, data);
    if (!ok) {
        toast(t('notes.titleRequired', { field: fieldLabel(type, keyField(type)) }), 'warning');
        form.querySelector('[data-note-field]')?.focus();
        return;
    }
    view.notes.editing = null;
    view.notes.adding = null;
    render();
}

// ===== 記憶範圍 =====

function scopeTable(which, values, current) {
    const head = `<span></span>${values.map((v) => `<span class="lp-label">${esc(t(`scope.${v}`))}</span>`).join('')}`;
    const rows = SCOPE_KINDS.map((kind) => {
        const cells = values.map((v) => {
            const aria = `${t(`kind.${kind}`)}: ${t(`scope.${v}`)}`;
            return `<label class="lp-radio-cell"><input type="radio" name="lp-scope-${which}-${kind}" data-scope="${which}" data-kind="${kind}" value="${v}"${current[kind] === v ? ' checked' : ''} aria-label="${esc(aria)}"></label>`;
        }).join('');
        return `<span class="lp-scope-kind">${esc(t(`kind.${kind}`))}</span>${cells}`;
    }).join('');
    return `<div class="lp-scope-grid">${head}${rows}</div>`;
}

function renderScope() {
    if (!hasCharacterChat() || isGroupChat()) return `<div class="lp-note">${esc(t('set.scope.noChat'))}</div>`;
    return `
      <div class="lp-scope-block">
        <div class="lp-scope-title">${esc(t('set.scope.char'))}</div>
        <div class="lp-note">${esc(t('set.scope.char.note', { name: characterName() }))}</div>
        ${scopeTable('char', CHAR_SCOPE_VALUES, getCharacterScope())}
      </div>
      <div class="lp-scope-block">
        <div class="lp-scope-title">${esc(t('set.scope.chat'))}</div>
        <div class="lp-note">${esc(t('set.scope.chat.note'))}</div>
        ${scopeTable('chat', CHAT_SCOPE_VALUES, getChatScope())}
        ${summarySourcePicker()}
      </div>
      <div class="lp-scope-block">
        <div class="lp-scope-title">${esc(t('set.carry.title'))}</div>
        ${radio('lp-recap-mode', 'carry.recapMode', 'condense', t('set.carry.condense'))}
        ${radio('lp-recap-mode', 'carry.recapMode', 'raw', t('set.carry.raw'))}
        ${getSettings().carry.recapMode === 'condense' ? `<div class="lp-row">${inline('set.carry.length', { n: numberInput('carry.recapLength', t('set.carry.length.aria')) })}</div>` : ''}
        <div class="lp-note">${esc(t('set.carry.note'))}</div>
      </div>
      ${importBlock()}`;
}

/** 摘要設成即時共用時：選要讀哪個聊天的摘要。 */
function summarySourcePicker() {
    if (effectiveScope('summary') !== 'share') return '';
    const linked = getLinkedSummary();
    const list = otherSnapshots();
    if (!list.length) return `<div class="lp-note">${esc(t('set.scope.noSource'))}</div>`;
    const opts = list.map((x) => `<option value="${esc(x.id)}"${linked?.source === x.id ? ' selected' : ''}>${esc(snapshotLabel(x))}</option>`).join('');
    return `<div class="lp-row"><label class="lp-label" for="lp-sum-src">${esc(t('set.scope.source'))}</label>
      <select id="lp-sum-src" class="text_pole lp-select" data-role="summary-source">${linked?.source ? '' : `<option value="">—</option>`}${opts}</select></div>`;
}

function snapshotLabel(x) {
    const date = x.at ? new Date(x.at).toLocaleString() : '';
    return t('import.option', { chat: x.id, floors: x.floors ?? 0, notes: x.notes?.length ?? 0, date });
}

/** 從其他聊天匯入。 */
function importBlock() {
    const list = otherSnapshots();
    const imp = view.imp;
    if (!imp.kinds) {
        const cs = getCharacterScope();
        imp.kinds = new Set(SCOPE_KINDS.filter((k) => cs[k] !== 'none'));
    }
    if (!list.some((x) => x.id === imp.src)) imp.src = list[0]?.id ?? null;
    const undo = lastCarry() ? `<div class="lp-row"><span class="lp-note">${esc(t('import.last', { chat: lastCarry().source }))}</span>
      <button type="button" class="menu_button lp-btn" data-action="carry-undo">${esc(t('carry.undo'))}</button></div>` : '';
    let body;
    if (!list.length) {
        body = `<div class="lp-note">${esc(t('import.none'))}</div>`;
    } else {
        const opts = list.map((x) => `<option value="${esc(x.id)}"${x.id === imp.src ? ' selected' : ''}>${esc(snapshotLabel(x))}</option>`).join('');
        const kinds = SCOPE_KINDS.map((k) => `<label class="lp-check"><input type="checkbox" data-import-kind="${k}"${imp.kinds.has(k) ? ' checked' : ''}><span>${esc(t(`kind.${k}`))}</span></label>`).join('');
        body = `
          <div class="lp-row"><select class="text_pole lp-select lp-grow" data-role="import-src" aria-label="${esc(t('import.title'))}">${opts}</select></div>
          <div class="lp-track-group">${kinds}</div>
          <div class="lp-row"><button type="button" class="menu_button lp-btn lp-primary" data-action="import-run">${esc(t('import.run'))}</button>
          ${imp.result ? `<span class="lp-ok-text" role="status">${esc(imp.result)}</span>` : ''}</div>`;
    }
    return `
      <div class="lp-scope-block" data-role="import">
        <div class="lp-scope-title">${esc(t('import.title'))}</div>
        <div class="lp-note">${esc(t('import.desc'))}</div>
        ${body}
        ${undo}
      </div>`;
}

// ===== 設定頁 =====

/** 把 t() 字串裡的 {name} 換成 HTML（例如數字欄位），其他文字照常跳脫。 */
function inline(key, html) {
    const markers = Object.fromEntries(Object.keys(html).map((k) => [k, `@@${k}@@`]));
    let out = esc(t(key, markers));
    for (const [k, v] of Object.entries(html)) out = out.replace(`@@${k}@@`, v);
    return out;
}

function checkbox(path, label, rerender = false) {
    const on = Boolean(getPath(getSettings(), path));
    return `<label class="lp-check"><input type="checkbox" data-path="${path}"${rerender ? ' data-rerender' : ''}${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
}

function numberInput(path, ariaLabel) {
    const [min, max] = NUMBER_LIMITS[path];
    const val = getPath(getSettings(), path);
    return `<input type="number" class="text_pole lp-num" data-path="${path}" data-kind="number" min="${min}" max="${max}" step="1" value="${esc(val)}" aria-label="${esc(ariaLabel)}">`;
}

function select(path, id, options, rerender = false) {
    const cur = getPath(getSettings(), path);
    const opts = options.map(([value, label]) =>
        `<option value="${esc(value)}"${value === cur ? ' selected' : ''}>${esc(label)}</option>`).join('');
    return `<select id="${id}" class="text_pole lp-select" data-path="${path}"${rerender ? ' data-rerender' : ''}>${opts}</select>`;
}

function radio(name, path, value, label) {
    const on = getPath(getSettings(), path) === value;
    return `<label class="lp-check"><input type="radio" name="${name}" data-path="${path}" data-rerender value="${esc(value)}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
}

function section(id, title, hint, content) {
    const open = view.openSections.has(id);
    return `<details class="lp-sec" data-sec="${id}"${open ? ' open' : ''}>
      <summary><span class="lp-sec-title">${esc(title)}</span><span class="lp-sec-hint">${esc(hint)}</span></summary>
      <div class="lp-sec-body">${content}</div>
    </details>`;
}

const TAG_SCOPES = { latest: 2, recent: 30, all: Infinity };
let tagScanCache = { key: '', value: [] };

/** 一列標籤：名稱、出現幾次／多少 token／哪幾層、範例，和「讀／不讀／只讀」選單。 */
function tagRow(x, { stats = false } = {}) {
    const { mode, builtin } = tagMode(x.name);
    const opts = ['read', 'skip', 'only', 'ref'].map((m) => `<option value="${m}"${m === mode ? ' selected' : ''}>${esc(t(`set.filter.mode.${m}`))}</option>`).join('');
    const info = stats
        ? ` <span class="lp-note">${esc(t('set.filter.scan.stats', { tokens: x.tokens.toLocaleString(), floors: x.floors, first: x.first ?? '?', last: x.last ?? '?' }))}</span>`
        : (x.count > 1 ? ` <span class="lp-note">×${x.count}</span>` : '');
    // 猜的類型、有沒有日期／地點（給使用者決定要讀、不讀還是只當參考）。
    const kind = x.kind ? `<span class="lp-badge lp-tag-kind" data-kind="${x.kind}">${esc(t(`set.filter.kind.${x.kind}`))}</span>` : '';
    const pct = x.count ? Math.round((x.dated / x.count) * 100) : 0;
    const flags = [pct ? t('set.filter.flag.date', { pct }) : '', x.placed ? t('set.filter.flag.where') : ''].filter(Boolean);
    const hint = mode !== 'ref' && x.kind === 'status' && pct >= 50 ? `<div class="lp-note lp-tag-hint">${esc(t('set.filter.refHint'))}</div>` : '';
    const refPreview = mode === 'ref' && x.full ? extractRef(`<${x.name}>${x.full}</${x.name}>`, { ...getSettings().filter, ref: x.name }) : '';
    return `<li class="lp-tag-row" data-tag-row="${esc(x.name)}">
        <div class="lp-tag-main"><code>&lt;${esc(x.name)}&gt;</code> ${kind}${info}${builtin ? ` <span class="lp-note">${esc(t(`set.filter.builtin.${builtin}`))}</span>` : ''}
          ${flags.length ? `<div class="lp-note lp-tag-flags">${esc(flags.join('　'))}</div>` : ''}
          ${x.keys?.length ? `<div class="lp-note lp-tag-keys">${esc(t('set.filter.keys', { keys: x.keys.slice(0, 8).join('、') }))}</div>` : ''}
          ${x.sample ? `<div class="lp-note lp-tag-sample">${esc(x.sample)}…</div>` : ''}
          ${hint}
          ${mode === 'ref' ? `<div class="lp-note lp-tag-ref" data-role="tag-ref">${esc(refPreview ? t('set.filter.refPreview', { lines: refPreview.split('\n').join('；') }) : t('set.filter.refNone'))}</div>` : ''}
          ${x.full ? `<details class="lp-tag-full"><summary>${esc(t('set.filter.full'))}</summary><pre class="lp-preview-text">${esc(x.full)}</pre></details>` : ''}</div>
        <select class="text_pole lp-select" data-role="tag-mode" data-tag="${esc(x.name)}" aria-label="${esc(t('set.filter.mode.aria', { tag: x.name }))}">${opts}</select>
      </li>`;
}

/** AI 樓層裡用到的標籤（最新 2 層／最新 30 層／整個聊天），每個選「讀／不讀／只讀」。 */
function tagScanner() {
    if (!isActive()) return '';
    const chat = getChat();
    const scope = TAG_SCOPES[view.tagScan] ? view.tagScan : 'latest';
    const indices = aiIndices();
    const picked = Number.isFinite(TAG_SCOPES[scope]) ? indices.slice(-TAG_SCOPES[scope]) : indices;
    const key = `${chatKey()}|${chat.length}|${scope}|${(chat[chat.length - 1]?.mes ?? '').length}`;
    if (tagScanCache.key !== key) {
        const found = scanTags(picked.map((i) => ({ index: i, text: chat[i]?.mes ?? '' })));
        // 掃得多的時候，佔得多的排前面（比較值得跳過）。
        tagScanCache = { key, value: scope === 'latest' ? found : found.sort((a, b) => b.tokens - a.tokens) };
    }
    const tags = tagScanCache.value;
    const scopes = Object.keys(TAG_SCOPES).map((k) => `<option value="${k}"${k === scope ? ' selected' : ''}>${esc(t(`set.filter.scan.scope.${k}`))}</option>`).join('');
    const body = tags.length
        ? `<ul class="lp-tag-list">${tags.map((x) => tagRow(x, { stats: true })).join('')}</ul>`
        : `<div class="lp-note">${esc(t('set.filter.scan.none'))}</div>`;
    return `<div class="lp-card lp-tag-scan" data-role="tag-scan">
        <div class="lp-row"><span class="lp-scope-title">${esc(t('set.filter.scan.title'))}</span><span class="lp-spacer"></span>
          <select class="text_pole lp-select" data-role="tag-scope" aria-label="${esc(t('set.filter.scan.scope'))}">${scopes}</select></div>
        <div class="lp-note">${esc(t('set.filter.scan.desc'))}</div>
        ${body}
      </div>`;
}

function renderSettings() {
    const s = getSettings();
    const hostName = LOCALE_NAMES[detectHostLocale()];

    const general = `
      ${checkbox('enabled', t('set.enabled'), true)}
      ${checkbox('update.autoReload', t('set.update.autoReload'))}
      <div class="lp-note">${esc(t('set.update.note'))}</div>
      <div class="lp-row">
        <label class="lp-label" for="lp-lang">${esc(t('set.language'))}</label>
        ${select('language', 'lp-lang', [['auto', t('set.language.auto', { name: hostName })], ...LOCALES.map((l) => [l, LOCALE_NAMES[l]])], true)}
      </div>
      <div class="lp-note">${esc(t('set.language.note'))}</div>
      <div class="lp-row">
        <label class="lp-label" for="lp-theme">${esc(t('set.theme'))}</label>
        ${select('ui.theme', 'lp-theme', THEMES.map((x) => [x, t(`set.theme.${x}`)]), true)}
      </div>
      ${s.ui?.theme && s.ui.theme !== 'tavern' ? checkbox('ui.themeBlocks', t('set.theme.blocks'), true) : ''}
      <div class="lp-note" data-role="version">${esc(t('set.version', { version: getLoadedVersion() ?? '?' }))}</div>
      <details class="lp-changelog" data-role="changelog"><summary>${esc(t('whatsnew.history'))}</summary><div class="lp-whatsnew">${allChanges().map((c) => changeHtml(c)).join('')}</div></details>`;

    const model = `
      ${radio('lp-source', 'source', 'main', t('set.source.main'))}
      ${radio('lp-source', 'source', 'custom', t('set.source.custom'))}
      ${s.source === 'custom' ? renderCustom() : ''}
      ${s.source === 'custom' || s.profiles?.length ? `<div class="lp-row">${inline('set.custom.timeout', { n: numberInput('custom.timeout', t('set.custom.timeout.aria')) })}</div>
      <div class="lp-note">${esc(t('set.custom.timeout.note'))}</div>` : ''}
      ${renderProfiles()}
      ${renderRoutes()}
      ${checkbox('model.adultNote', t('set.model.adultNote'))}
      <div class="lp-note">${esc(t('set.model.adultNote.note'))}</div>
      <label class="lp-field" for="lp-preface"><span class="lp-label">${esc(t('set.model.preface'))}</span>
        <textarea id="lp-preface" class="text_pole lp-sum-editor" data-path="model.preface" placeholder="${esc(t('set.model.preface.ph'))}" spellcheck="false">${esc(s.model?.preface ?? '')}</textarea></label>
      <div class="lp-note">${esc(t('set.model.preface.note'))}</div>`;

    const summary = `
      <div class="lp-row">
        <label class="lp-label" for="lp-mode">${esc(t('set.summary.mode'))}</label>
        ${select('summary.mode', 'lp-mode', ['after', 'manual', 'before'].map((m) => [m, t(`set.summary.mode.${m}`)]))}
      </div>
      ${checkbox('summary.includeUser', t('set.summary.includeUser'), true)}
      ${s.summary.includeUser ? '' : `<div class="lp-callout lp-warn">${esc(t('set.summary.includeUser.warn'))}</div>`}
      <div class="lp-row">${inline('set.summary.ratio', { min: numberInput('summary.ratioMin', 'min %'), max: numberInput('summary.ratioMax', 'max %') })}</div>
      <div class="lp-row">${inline('set.summary.tokens', { min: numberInput('summary.minTokens', 'min tokens'), max: numberInput('summary.maxTokens', 'max tokens') })}</div>
      <div class="lp-note">${esc(t('set.summary.note'))}</div>`;

    const textInput = (path, id, placeholder) =>
        `<input id="${id}" type="text" class="text_pole lp-grow" data-path="${path}" value="${esc(getPath(s, path) ?? '')}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false">`;
    const filter = `
      <div class="lp-note">${esc(t('set.filter.desc'))}</div>
      ${checkbox('filter.thinking', t('set.filter.thinking'))}
      ${checkbox('filter.status', t('set.filter.status'))}
      ${checkbox('filter.html', t('set.filter.html'))}
      <div class="lp-row">
        <label class="lp-label" for="lp-theater">${esc(t('set.filter.theater'))}</label>
        ${select('filter.theater', 'lp-theater', ['keepsake', 'story', 'skip'].map((x) => [x, t(`set.filter.theater.${x}`)]), true)}
      </div>
      ${tagScanner()}
      <label class="lp-field" for="lp-filter-tags"><span class="lp-label">${esc(t('set.filter.tags'))}</span>
        ${textInput('filter.tags', 'lp-filter-tags', t('set.filter.tags.ph'))}</label>
      <label class="lp-field" for="lp-filter-only"><span class="lp-label">${esc(t('set.filter.only'))}</span>
        ${textInput('filter.only', 'lp-filter-only', t('set.filter.only.ph'))}</label>
      <label class="lp-field" for="lp-filter-ref"><span class="lp-label">${esc(t('set.filter.ref'))}</span>
        ${textInput('filter.ref', 'lp-filter-ref', t('set.filter.ref.ph'))}</label>
      <label class="lp-field" for="lp-filter-refkeys"><span class="lp-label">${esc(t('set.filter.refKeys'))}</span>
        ${textInput('filter.refKeys', 'lp-filter-refkeys', t('set.filter.refKeys.ph'))}</label>
      <div class="lp-note">${esc(t('set.filter.refKeys.note'))}</div>
      <div class="lp-note">${esc(t('set.filter.only.note'))}</div>
      <details class="lp-preview-raw">
        <summary>${esc(t('set.filter.test'))}</summary>
        <textarea class="text_pole lp-sum-editor" data-role="filter-test" placeholder="${esc(t('set.filter.test.ph'))}" aria-label="${esc(t('set.filter.test'))}"></textarea>
        <div class="lp-label">${esc(t('set.filter.test.result'))}</div>
        <pre class="lp-preview-text" data-role="filter-result"></pre>
      </details>`;

    const trackItem = (key) => checkbox(`track.${key}`, t(`track.${key}`), true);
    const track = `
      <div class="lp-note">${esc(t('set.track.desc'))}</div>
      <div class="lp-track-group"><span class="lp-label">${esc(t('set.track.scene'))}</span>${['time', 'location', 'cast'].map(trackItem).join('')}</div>
      <div class="lp-track-group"><span class="lp-label">${esc(t('set.track.notes'))}</span>${['character', 'item', 'promise', 'todo'].map(trackItem).join('')}</div>
      ${isTracked('character') ? `<div class="lp-track-group" data-role="char-fields"><span class="lp-label">${esc(t('set.track.charFields'))}</span>${CHARACTER_FIELDS.filter((f) => f !== 'name').map((f) => checkbox(`track.fields.${f}`, fieldLabel('character', f))).join('')}</div>
      <div class="lp-note">${esc(t('set.track.charFields.note'))}</div>` : ''}`;

    const c = s.calendar;
    const calendar = `
      ${checkbox('calendar.enabled', t('set.cal.enabled'), true)}
      <div class="lp-note">${esc(t('set.cal.desc'))}</div>
      ${c.enabled ? `
        <div class="lp-track-group"><span class="lp-label">${esc(t('set.cal.track'))}</span>${ACTIVE_CAL_TYPES.map((x) => checkbox(`calendar.track.${x}`, t(`cal.type.${x}`), true)).join('')}</div>
        <label class="lp-field" for="lp-cal-start"><span class="lp-label">${esc(t('set.cal.start'))}</span>
          <input id="lp-cal-start" type="date" class="text_pole" data-path="calendar.start" value="${esc(c.start ?? '')}"></label>
        <div class="lp-note">${esc(t('set.cal.start.note'))}</div>
        ${c.track.period ? `<div class="lp-note">${esc(t('set.cal.period.note'))}</div>
        ${checkbox('calendar.predict', t('set.cal.predict'), true)}
        ${c.predict ? `${checkbox('calendar.ovulation', t('set.cal.ovulation'), true)}<div class="lp-note">${esc(t('set.cal.predict.note'))}</div>` : ''}` : ''}
        ${checkbox('calendar.inject', t('set.cal.inject'), true)}
        ${c.inject ? `<div class="lp-row">${inline('set.cal.ahead', { n: numberInput('calendar.ahead', t('set.cal.ahead.aria')) })}</div>` : ''}` : ''}`;

    const m = s.memories;
    const memories = `
      ${checkbox('memories.enabled', t('set.mem.enabled'), true)}
      <div class="lp-note">${esc(t('set.mem.desc'))}</div>
      ${m.enabled ? `
        ${checkbox('memories.auto', t('set.mem.auto'))}
        ${checkbox('memories.recall', t('set.mem.recall'), true)}
        ${m.recall ? `
          <div class="lp-row">${inline('set.mem.every', { n: numberInput('memories.everyN', t('set.mem.every.aria')), count: numberInput('memories.count', t('set.mem.count.aria')) })}</div>
          <div class="lp-row">${inline('set.mem.ages', { age: numberInput('memories.minAge', t('set.mem.minAge.aria')), cool: numberInput('memories.cooldown', t('set.mem.cooldown.aria')) })}</div>
          <div class="lp-note">${esc(t('set.mem.recallNote'))}</div>` : ''}` : ''}`;

    const compressAuto = checkbox('compress.auto', t('set.compress.auto'));
    const compress = `
      ${compressAuto}
      <div class="lp-row">${inline('set.compress.l2', { n: numberInput('compress.l1PerL2', 'L1 → L2') })}</div>
      <div class="lp-row">${inline('set.compress.l3', { n: numberInput('compress.l2PerL3', 'L2 → L3') })}</div>
      <div class="lp-row">${inline('set.compress.higher', { n: numberInput('compress.higherPer', 'L3 → L4+') })}</div>
      <div class="lp-row">${inline('set.compress.ratio', { min: numberInput('compress.ratioMin', 'min %'), max: numberInput('compress.ratioMax', 'max %') })}</div>
      <div class="lp-row">${inline('set.compress.caps', { l3: numberInput('compress.capL3', 'L3 cap'), l4: numberInput('compress.capL4', 'L4 cap'), l5: numberInput('compress.capL5', 'L5 cap'), more: numberInput('compress.capMore', 'L6+ cap') })}</div>
      <div class="lp-note">${esc(t('set.compress.capsNote'))}</div>
      <div class="lp-note">${esc(t('set.compress.note'))}</div>`;

    const hide = `
      <div>${esc(t('set.hide.desc'))}</div>
      ${checkbox('hide.markHidden', t('set.hide.mark'))}
      <div class="lp-note">${esc(t('set.hide.note'))}</div>
      ${checkbox('hide.stHide', t('set.hide.st'), true)}
      <div class="lp-note">${esc(t('set.hide.st.note'))}</div>
      ${s.hide.stHide || stHiddenCount() ? `<div class="lp-note" data-role="st-hidden">${esc(t('set.hide.st.count', { n: stHiddenCount() }))}</div>` : ''}`;

    const scope = renderScope();

    const inject = `
      <div class="lp-row">
        <label class="lp-label" for="lp-pos">${esc(t('set.inject.position'))}</label>
        ${select('inject.position', 'lp-pos', ['before_recent', 'in_chat', 'in_prompt', 'before_prompt'].map((p) => [p, t(`set.inject.pos.${p}`)]), true)}
        ${s.inject.position === 'in_chat' ? `<span class="lp-label">${esc(t('set.inject.depth'))}</span>${numberInput('inject.depth', t('set.inject.depth'))}` : ''}
      </div>
      <div class="lp-note">${esc(t('set.inject.note'))}</div>`;

    const r = s.recall;
    const vectorOn = r.vector.enabled;
    const recall = `
      ${checkbox('recall.notes', t('set.recall.notes'), true)}
      <div class="lp-note">${esc(t('set.recall.notes.desc'))}</div>
      ${r.notes ? `<div class="lp-row">${inline('set.recall.recent', { n: numberInput('recall.recentFloors', t('set.recall.recent.aria')) })}</div>` : ''}
      ${checkbox('recall.memory', t('set.recall.memory'), true)}
      <div class="lp-note">${esc(t('set.recall.memory.desc'))}</div>
      ${r.memory ? `<div class="lp-row">${inline('set.recall.memoryTopK', { n: numberInput('recall.memoryTopK', t('set.recall.memoryTopK.aria')) })}</div>` : ''}
      <div class="lp-track-group">
        <span class="lp-label">${esc(t('set.vector.title'))}</span>
        ${checkbox('recall.vector.enabled', t('set.vector.enabled'), true)}
      </div>
      <div class="lp-note">${esc(t('set.vector.desc'))}</div>
      ${vectorOn ? `
        <div class="lp-callout">${esc(t('set.vector.recommend'))}</div>
        ${renderCustom('vector')}
        <div class="lp-row">${inline('set.vector.threshold', { n: numberInput('recall.threshold', t('set.vector.threshold.aria')) })}</div>
        ${r.notes ? `<div class="lp-row">${inline('set.vector.noteTopK', { n: numberInput('recall.noteTopK', t('set.vector.noteTopK.aria')) })}</div>` : ''}
        <div class="lp-note">${esc(t('set.vector.thresholdNote'))}</div>
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn" data-action="vector-warm"${view.vector.busy || !r.vector.url || !r.vector.model ? ' disabled' : ''}>${esc(t('set.vector.warm'))}</button>
          <span class="lp-note">${esc(t('set.vector.warm.desc'))}</span>
        </div>` : ''}`;

    const advanced = renderTemplates();

    return `<div class="lp-settings">
      ${section('general', t('sec.general'), t('sec.general.hint'), general)}
      ${section('model', t('sec.model'), t(`set.source.current.${s.source}`), model)}
      ${section('summary', t('sec.summary'), t('sec.summary.hint'), summary)}
      ${section('filter', t('sec.filter'), t('sec.filter.hint'), filter)}
      ${section('track', t('sec.track'), t('sec.track.hint'), track)}
      ${section('memories', t('sec.memories'), t(s.memories.enabled ? 'sec.calendar.on' : 'sec.calendar.off'), memories)}
      ${section('calendar', t('sec.calendar'), t(s.calendar.enabled ? 'sec.calendar.on' : 'sec.calendar.off'), calendar)}
      ${section('compress', t('sec.compress'), t('sec.compress.hint'), compress)}
      ${section('hide', t('sec.hide'), t('sec.hide.hint'), hide)}
      ${section('scope', t('sec.scope'), t('sec.scope.hint'), scope)}
      ${section('recall', t('sec.recall'), t(r.vector.enabled ? 'sec.recall.hint.vector' : 'sec.recall.hint'), recall)}
      ${section('inject', t('sec.inject'), t('sec.inject.hint'), inject)}
      ${section('usage', t('sec.usage'), t('sec.usage.hint'), renderUsageSection())}
      ${section('data', t('sec.data'), t('sec.data.hint'), renderDataSection())}
      ${section('advanced', t('sec.advanced'), t('sec.advanced.hint'), advanced)}
    </div>`;
}

// ===== 自訂 API／向量模型：同一種卡片 =====
// 先改草稿，按「儲存」才寫進設定。which：'custom'（自訂 API）或 'vector'（向量模型）。

function apiState(which) {
    return view[which];
}

function savedApi(which) {
    const s = getSettings();
    if (which === 'profile') return (s.profiles ?? []).find((p) => p.id === view.profile.editing) ?? { url: '', key: '', model: '' };
    return which === 'vector' ? s.recall.vector : s.custom;
}

function customDraft(which = 'custom') {
    const st = apiState(which);
    if (!st.draft) {
        const saved = savedApi(which);
        st.draft = { url: saved.url ?? '', key: saved.key ?? '', model: saved.model ?? '' };
    }
    return st.draft;
}

function customDirty(which = 'custom') {
    const d = apiState(which).draft;
    if (!d) return false;
    const saved = savedApi(which);
    return ['url', 'key', 'model'].some((k) => (d[k] ?? '') !== (saved[k] ?? ''));
}

function customStatusHtml(which = 'custom') {
    const c = apiState(which);
    if (c.busy) return `<span class="lp-note" role="status">${esc(t('set.custom.busy'))}</span>`;
    const parts = [];
    if (c.status) {
        const cls = c.status.type === 'error' ? 'lp-error-text' : 'lp-ok-text';
        parts.push(`<span class="${cls}" role="status">${esc(c.status.text)}</span>`);
    }
    if (customDirty(which)) parts.push(`<span class="lp-warn-text">${esc(t('set.custom.dirty'))}</span>`);
    return parts.join('');
}

function renderCustom(which = 'custom') {
    const c = apiState(which);
    const d = customDraft(which);
    const id = (x) => `lp-${which}-${x}`;
    const api = `data-api="${which}"`;
    let modelField;
    if (!c.manual && c.models.length) {
        // 已儲存的模型不在清單裡時也列出來，免得被默默換掉。
        const list = d.model && !c.models.includes(d.model) ? [d.model, ...c.models] : c.models;
        const opts = [
            `<option value="">${esc(t('set.custom.pick'))}</option>`,
            ...list.map((m) => `<option value="${esc(m)}"${m === d.model ? ' selected' : ''}>${esc(m)}</option>`),
            `<option value="__manual__">${esc(t('set.custom.manual'))}</option>`,
        ].join('');
        modelField = `<select id="${id('model')}" class="text_pole lp-grow" data-draft="model" ${api}>${opts}</select>`;
    } else {
        const ph = which === 'vector' ? 'BAAI/bge-m3' : t('set.custom.modelPlaceholder');
        modelField = `<input id="${id('model')}" type="text" class="text_pole lp-grow" data-draft="model" ${api} value="${esc(d.model)}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false">`;
    }
    const disabled = c.busy ? ' disabled' : '';
    return `
      <div class="lp-card lp-custom" data-api-card="${which}">
        <label class="lp-field" for="${id('url')}"><span class="lp-label">${esc(t('set.custom.url'))}</span>
          <input id="${id('url')}" type="url" inputmode="url" class="text_pole" data-draft="url" ${api} value="${esc(d.url)}" placeholder="https://api.example.com/v1" autocomplete="off" spellcheck="false"></label>
        <div class="lp-field">
          <label class="lp-label" for="${id('key')}">${esc(t('set.custom.key'))}</label>
          <div class="lp-inline">
            <input id="${id('key')}" type="${c.showKey ? 'text' : 'password'}" class="text_pole lp-grow" data-draft="key" ${api} value="${esc(d.key)}" autocomplete="off" spellcheck="false">
            <button type="button" class="menu_button lp-btn" data-action="toggle-key" ${api} aria-pressed="${c.showKey}">${esc(t(c.showKey ? 'set.custom.keyHide' : 'set.custom.keyShow'))}</button>
          </div>
        </div>
        <div class="lp-field">
          <label class="lp-label" for="${id('model')}">${esc(t('set.custom.model'))}</label>
          <div class="lp-inline">
            ${modelField}
            <button type="button" class="menu_button lp-btn" data-action="fetch-models" ${api}${disabled}>${esc(t('set.custom.fetch'))}</button>
          </div>
        </div>
        <div class="lp-row">
          <button type="button" class="menu_button lp-btn" data-action="test-${which}"${disabled}>${esc(t('set.custom.test'))}</button>
          <button type="button" class="menu_button lp-btn lp-primary" data-action="save-${which}"${disabled}>${esc(t('set.custom.save'))}</button>
          <span class="lp-custom-status" data-role="${which}-status">${customStatusHtml(which)}</span>
        </div>
        <div class="lp-note lp-warn">${esc(t('set.custom.warn'))}</div>
      </div>`;
}

// ===== 好幾組 API、每種工作用哪一組（v0.13.35，使用者要求） =====

function targetName(id) {
    const s = getSettings();
    if (id === 'main') return t('set.route.main');
    if (id === 'custom') return s.customName || t('set.route.customDefault');
    return (s.profiles ?? []).find((p) => p.id === id)?.name ?? '?';
}

function renderProfiles() {
    const s = getSettings();
    const v = view.profile;
    const rows = (s.profiles ?? []).map((p) => `
        <li class="lp-profile-row${v.editing === p.id ? ' lp-on' : ''}">
          <span><b>${esc(p.name || t('set.profile.unnamed'))}</b> <span class="lp-note">${esc(p.model || t('set.profile.noModel'))}</span></span>
          <span class="lp-spacer"></span>
          <button type="button" class="menu_button lp-btn lp-mini" data-action="profile-edit" data-id="${esc(p.id)}">${esc(t('set.profile.edit'))}</button>
          <button type="button" class="menu_button lp-btn lp-mini lp-danger" data-action="profile-delete" data-id="${esc(p.id)}">${esc(t('set.profile.delete'))}</button>
        </li>`).join('');
    const editor = v.editing ? `
        <div class="lp-profile-editor" data-role="profile-editor">
          <label class="lp-field" for="lp-profile-name"><span class="lp-label">${esc(t('set.profile.name'))}</span>
            <input id="lp-profile-name" type="text" class="text_pole" data-role="profile-name" value="${esc(v.name)}" placeholder="${esc(t('set.profile.namePh'))}"></label>
          ${renderCustom('profile')}
          <div class="lp-row"><button type="button" class="menu_button lp-btn" data-action="profile-close">${esc(t('set.profile.close'))}</button></div>
        </div>` : '';
    return `
      <div class="lp-profiles" data-role="profiles">
        <div class="lp-scope-title">${esc(t('set.profiles.title'))}</div>
        <div class="lp-note">${esc(t('set.profiles.desc'))}</div>
        ${rows ? `<ul class="lp-profile-list">${rows}</ul>` : ''}
        ${editor}
        ${v.editing === 'new' ? '' : `<div class="lp-row"><button type="button" class="menu_button lp-btn" data-action="profile-add">${esc(t('set.profile.add'))}</button></div>`}
      </div>`;
}

function renderRoutes() {
    const s = getSettings();
    const ids = ['main', 'custom', ...(s.profiles ?? []).map((p) => p.id)];
    const select = (key, value, first) => `<select class="text_pole lp-select" data-route="${key}" aria-label="${esc(t(`set.route.${key}`))}">
        ${[first, ...ids.map((id) => [id, targetName(id)])].map(([id, label]) => `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}
      </select>`;
    const rows = ROUTES.map((k) => `<div class="lp-row lp-route-row"><span class="lp-label">${esc(t(`set.route.${k}`))}</span><span class="lp-spacer"></span>${select(k, s.routes?.[k] ?? 'inherit', ['inherit', t('set.route.inherit', { name: targetName(s.source === 'custom' ? 'custom' : 'main') })])}</div>`).join('');
    return `
      <div class="lp-routes" data-role="routes">
        <div class="lp-scope-title">${esc(t('set.routes.title'))}</div>
        <div class="lp-note">${esc(t('set.routes.note'))}</div>
        ${rows}
        <div class="lp-row lp-route-row"><span class="lp-label">${esc(t('set.route.fallback'))}</span><span class="lp-spacer"></span>${select('fallback', s.fallback ?? '', ['', t('set.route.none')])}</div>
        <div class="lp-note">${esc(t('set.route.fallbackNote'))}</div>
      </div>`;
}

/** 跑一個連線動作：期間按鈕變灰、顯示「連接中」，結束後顯示結果。 */
async function runCustom(task, which = 'custom') {
    const c = apiState(which);
    c.busy = true;
    c.status = null;
    render();
    try {
        c.status = { type: 'ok', text: await task() };
    } catch (e) {
        console.warn(LOG_PREFIX, which === 'vector' ? '向量模型連線失敗' : '自訂 API 連線失敗', e);
        c.status = { type: 'error', text: errorText(e) };
    } finally {
        c.busy = false;
        if (isPanelOpen()) render();
    }
}

function viaText(via) {
    return via === 'backend' ? t('set.custom.via') : '';
}

function fetchModels(which = 'custom') {
    return runCustom(async () => {
        const { models: all, via } = await listModels(customDraft(which));
        // 向量模型：名字裡有 embed／bge／e5 之類的排前面，比較好找。
        const models = which === 'vector'
            ? [...all.filter(isEmbeddingName), ...all.filter((m) => !isEmbeddingName(m))]
            : all;
        apiState(which).models = models;
        apiState(which).manual = models.length === 0;
        return models.length ? t('set.custom.models', { n: models.length, via: viaText(via) }) : t('set.custom.noModels');
    }, which);
}

function isEmbeddingName(m) {
    return /embed|bge|e5-|gte|m3e|jina|nomic|minilm/i.test(m);
}

function testCustom(which = 'custom') {
    return runCustom(async () => {
        const r = await testConnection(customDraft(which));
        return r.kind === 'reply'
            ? t('set.custom.ok', { reply: r.reply, via: viaText(r.via) })
            : t('set.custom.okModels', { n: r.count, via: viaText(r.via) });
    }, which);
}

function testVector() {
    return runCustom(async () => {
        const { dims } = await testEmbedding(customDraft('vector'));
        return t('set.vector.ok', { dims });
    }, 'vector');
}

function saveCustom(which = 'custom') {
    const d = customDraft(which);
    const s = getSettings();
    const value = { url: normalizeBaseUrl(d.url).replace(/\/embeddings$/, ''), key: d.key.trim(), model: d.model.trim() };
    if (which === 'vector') Object.assign(s.recall.vector, value);
    else if (which === 'profile') {
        const list = s.profiles ?? (s.profiles = []);
        const name = view.profile.name.trim() || t('set.profile.default', { n: list.length + 1 });
        const have = list.find((p) => p.id === view.profile.editing);
        if (have) Object.assign(have, value, { name });
        else {
            const id = `p_${Math.random().toString(36).slice(2, 8)}`;
            list.push({ id, name, ...value });
            view.profile.editing = id;
        }
        view.profile.name = name;
    } else s.custom = { ...s.custom, ...value };
    saveSettings();
    apiState(which).draft = { ...value };
    apiState(which).status = { type: 'saved', text: t('set.custom.saved') };
    render();
}

function warmUp() {
    return runCustom(async () => {
        const { total, fetched } = await warmVectors();
        return t('set.vector.warmed', { total, fetched });
    }, 'vector');
}

function renderTemplates() {
    const key = view.tpl;
    const chips = TEMPLATE_KEYS.map((k) =>
        `<button type="button" class="lp-chip${k === key ? ' lp-on' : ''}" data-action="tpl" data-tpl="${k}" aria-pressed="${k === key}">${esc(t(`tpl.${k}`))}</button>`).join('');
    const modified = isTemplateModified(key);
    let resetArea;
    if (view.confirmReset) {
        resetArea = `<span class="lp-warn-text">${esc(t('tpl.reset.confirm', { name: t(`tpl.${key}`) }))}</span>
          <button type="button" class="menu_button lp-btn" data-action="reset-yes">${esc(t('tpl.reset.yes'))}</button>
          <button type="button" class="menu_button lp-btn" data-action="reset-no">${esc(t('tpl.reset.no'))}</button>`;
    } else {
        resetArea = `${view.resetDone ? `<span class="lp-ok-text" role="status">${esc(t('tpl.reset.done'))}</span>` : ''}
          <button type="button" class="menu_button lp-btn" data-action="reset-ask" data-role="tpl-reset"${modified ? '' : ' disabled'}>${esc(t('tpl.reset'))}</button>`;
    }
    return `
      <div class="lp-chips">${chips}</div>
      <textarea class="text_pole lp-template" data-template="${key}" aria-label="${esc(t(`tpl.${key}`))}" spellcheck="false">${esc(getTemplate(key))}</textarea>
      <div class="lp-row lp-tpl-foot">
        <span class="lp-note">${esc(t('tpl.vars', { vars: TEMPLATE_VARS[key].join(' ') }))}</span>
        <span class="lp-chip-static" data-role="tpl-modified"${modified ? '' : ' hidden'}>${esc(t('tpl.modified'))}</span>
        <span class="lp-spacer"></span>
        ${resetArea}
      </div>`;
}

// ===== 事件 =====

function onClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action !== 'note-delete-yes') view.notes.confirmDelete = null;
    switch (btn.dataset.action) {
        case 'close':
            closePanel();
            return;
        case 'tab':
            view.tab = btn.dataset.tab;
            view.check.open = false;
            view.notes.editing = null;
            view.notes.adding = null;
            view.notes.confirmClear = false;
            render();
            panel.querySelector(`[data-tab="${view.tab}"]`)?.focus();
            return;
        case 'tpl':
            view.tpl = btn.dataset.tpl;
            view.confirmReset = false;
            view.resetDone = false;
            render();
            return;
        case 'reset-ask':
            view.confirmReset = true;
            view.resetDone = false;
            render();
            return;
        case 'reset-no':
            view.confirmReset = false;
            render();
            return;
        case 'reset-yes':
            resetTemplate(view.tpl);
            view.confirmReset = false;
            view.resetDone = true;
            render();
            return;
        case 'toggle-key': {
            const which = btn.dataset.api ?? 'custom';
            view[which].showKey = !view[which].showKey;
            render();
            panel.querySelector(`[data-action="toggle-key"][data-api="${which}"]`)?.focus();
            return;
        }
        case 'fetch-models':
            fetchModels(btn.dataset.api ?? 'custom');
            return;
        case 'profile-add':
        case 'profile-edit': {
            const id = btn.dataset.action === 'profile-add' ? 'new' : btn.dataset.id;
            const p = (getSettings().profiles ?? []).find((x) => x.id === id);
            Object.assign(view.profile, { editing: id, name: p?.name ?? '', draft: null, models: [], manual: false, status: null });
            render();
            panel.querySelector('#lp-profile-name')?.focus();
            return;
        }
        case 'profile-close':
            Object.assign(view.profile, { editing: null, draft: null, status: null });
            render();
            return;
        case 'profile-delete': {
            const s0 = getSettings();
            const id = btn.dataset.id;
            s0.profiles = (s0.profiles ?? []).filter((x) => x.id !== id);
            // 用到這一組的工作改回「跟預設」，備援改成不改用。
            for (const k of Object.keys(s0.routes ?? {})) if (s0.routes[k] === id) s0.routes[k] = 'inherit';
            if (s0.fallback === id) s0.fallback = '';
            if (view.profile.editing === id) Object.assign(view.profile, { editing: null, draft: null });
            saveSettings();
            render();
            return;
        }
        case 'test-profile':
            testCustom('profile');
            return;
        case 'save-profile':
            saveCustom('profile');
            return;
        case 'test-custom':
            testCustom();
            return;
        case 'save-custom':
            saveCustom();
            return;
        case 'test-vector':
            testVector();
            return;
        case 'save-vector':
            saveCustom('vector');
            return;
        case 'vector-warm':
            warmUp();
            return;
        case 'import-run': {
            if (!view.imp.src) return;
            const kinds = Object.fromEntries(SCOPE_KINDS.map((k) => [k, view.imp.kinds.has(k) ? 'copy' : 'none']));
            importFrom(view.imp.src, kinds).then((r) => {
                view.imp.result = r ? t('import.done', { notes: r.notes, memories: r.memories ?? 0, summary: r.summary ? t('import.withRecap') : '' }) : '';
                if (isPanelOpen()) render();
            });
            return;
        }
        case 'carry-undo':
            undoCarry();
            view.imp.result = null;
            toast(t('carry.undone'), 'info');
            render();
            return;
        case 'recap-edit':
            view.sum.editing = 'recap';
            render();
            panel.querySelector('[data-digest-text]')?.focus();
            return;
        case 'recap-save':
            editRecap(panel.querySelector('[data-digest-text]')?.value ?? '');
            view.sum.editing = null;
            render();
            return;
        case 'recap-condense':
            condenseRecap();
            render();
            return;
        case 'recap-raw':
            restoreRecapRaw();
            render();
            return;
        case 'recap-delete':
            deleteRecap();
            render();
            return;
        case 'note-pin':
            pinNoteManual(btn.dataset.id, btn.dataset.on !== 'true');
            render();
            return;
        case 'usage-clear':
            if (!view.usageConfirm) {
                view.usageConfirm = true;
                render();
                return;
            }
            view.usageConfirm = false;
            clearUsage();
            render();
            return;
        case 'titles-fill':
            fillTitles().then((n) => { if (n) toast(t('titles.done', { n }), 'success'); });
            render();
            return;
        case 'note-filter':
            view.notes.filter = btn.dataset.filter;
            render();
            return;
        case 'cal-note': {
            // 行事曆某一天的約定／待辦：打開下面那一條；已完成的到「已完成」分頁。
            const id = btn.dataset.id;
            if (btn.dataset.done === 'true') {
                gotoResult({ tab: 'done', key: `done:${id}` });
                return;
            }
            const note = getNotes().notes.get(id);
            if (!note) return;
            view.notes.filter = 'all';
            view.query.notes = '';
            setSectionOpen(`sec:${note.type}`, true);
            setExpanded(`note:${id}`, true);
            view.focusKey = `note:${id}`;
            render();
            return;
        }
        case 'note-card-fill':
            view.notes.cardMsg = t('notes.cardFill.busy');
            render();
            fillFromCard()
                .then((r) => { view.notes.cardMsg = r ? t('notes.cardFill.done', r) : ''; })
                .catch((e) => { view.notes.cardMsg = t('notes.cardFill.fail', { error: errorText(e) }); })
                .finally(() => { if (isPanelOpen()) render(); });
            return;
        case 'note-world-open': {
            const w = view.notes.world;
            if (w.open) {
                view.notes.world = { ...w, open: false };
                render();
                return;
            }
            view.notes.world = { open: true, loading: true, list: [], picked: new Set(), msg: '' };
            render();
            listWorldEntries()
                .then((list) => { view.notes.world = { ...view.notes.world, loading: false, list, picked: new Set(list.filter((x) => x.known).map((x) => x.id)) }; })
                .catch((e) => { view.notes.world = { ...view.notes.world, loading: false, msg: errorText(e) }; })
                .finally(() => { if (isPanelOpen()) render(); });
            return;
        }
        case 'note-world-close':
            view.notes.world = { ...view.notes.world, open: false };
            render();
            return;
        case 'old-open':
            view.old.open = true;
            if (!view.old.list) {
                view.old.loading = true;
                listOldChats().then((list) => { view.old.list = list; }).catch((err) => { view.old.list = []; view.old.msg = t('old.fail', { error: errorText(err) }); })
                    .finally(() => { view.old.loading = false; if (isPanelOpen()) render(); });
            }
            render();
            return;
        case 'old-close':
            view.old.open = false;
            render();
            return;
        case 'old-pick': {
            const set = view.old.picked;
            if (set.has(btn.dataset.id)) set.delete(btn.dataset.id);
            else set.add(btn.dataset.id);
            render();
            return;
        }
        case 'old-read':
            if (view.old.picked.size && !view.old.reading) readOldChats();
            return;
        case 'diary-start': {
            const r = view.old.result;
            if (!r) return;
            const style = panel.querySelector('#lp-diary-style')?.value === 'concise' ? 'concise' : 'natural';
            const s0 = getSettings();
            s0.diary = { ...(s0.diary ?? {}), style };
            saveSettings();
            setSources(view.old.ids);
            const n = queueDays(r.days.filter((d) => d.date && d.ai).map((d) => d.date), { style });
            view.diary.show = true;
            view.diary.msg = n ? t('diary.queued', { n }) : t('diary.allDone');
            render();
            return;
        }
        case 'diary-pause':
            pauseDiary();
            render();
            return;
        case 'diary-show':
            // <summary> 自己會切換開關；記下來，重畫後維持。
            view.diary.show = !panel.querySelector('[data-role="diary"]')?.open;
            return;
        case 'diary-toggle': {
            const set = view.diary.open;
            if (set.has(btn.dataset.date)) set.delete(btn.dataset.date);
            else set.add(btn.dataset.date);
            render();
            return;
        }
        case 'diary-edit':
            view.diary.editing = btn.dataset.date;
            render();
            panel.querySelector('[data-role="diary-edit"]')?.focus();
            return;
        case 'diary-edit-cancel':
            view.diary.editing = null;
            render();
            return;
        case 'diary-save': {
            const text = panel.querySelector('[data-role="diary-edit"]')?.value ?? '';
            if (!editDay(btn.dataset.date, text)) return;
            view.diary.editing = null;
            render();
            return;
        }
        case 'diary-use':
            useVersion(btn.dataset.date, btn.dataset.which);
            render();
            return;
        case 'diary-drop-compressed':
            dropCompressed(btn.dataset.date);
            render();
            return;
        case 'diary-delete':
            deleteDay(btn.dataset.date);
            view.diary.open.delete(btn.dataset.date);
            render();
            return;
        case 'diary-rewrite':
        case 'diary-restyle': {
            const style = btn.dataset.action === 'diary-restyle' ? btn.dataset.style : undefined;
            const n = queueDays([btn.dataset.date], { rewrite: true, ...(style ? { style } : {}) });
            view.diary.msg = n ? t('diary.queued', { n }) : t('diary.needReload');
            render();
            return;
        }
        case 'diary-compress-open': {
            const d = listDiary().find((x) => x.date === btn.dataset.date);
            view.diary.compress = btn.dataset.date;
            view.diary.keep = new Set((d?.points ?? []).map((p, i) => i));
            render();
            return;
        }
        case 'diary-compress-cancel':
            view.diary.compress = null;
            render();
            return;
        case 'diary-compress-go': {
            const keep = [...panel.querySelectorAll('[data-role="diary-keep"]')].filter((x) => x.checked).map((x) => Number(x.dataset.k));
            compressDay(btn.dataset.date, { ratio: view.diary.ratio, keep });
            view.diary.compress = null;
            view.diary.msg = t('diary.queued', { n: 1 });
            render();
            return;
        }
        case 'diary-batch': {
            const min = Number(panel.querySelector('[data-role="diary-batch-min"]')?.value) || view.diary.batchMin;
            view.diary.batchMin = min;
            const days = listDiary().filter((d) => d.state === 'done' && d.original.length >= min && d.use !== 'compressed');
            for (const d of days) compressDay(d.date, { ratio: view.diary.batchRatio });
            view.diary.msg = days.length ? t('diary.queued', { n: days.length }) : t('diary.batchNone', { n: min });
            render();
            return;
        }
        case 'old-cal': {
            const r = view.old.result;
            if (!r) return;
            const n = addCarriedEvents(r.calendar.items, view.old.ids.join('、'));
            view.old.msg = n ? t('old.calDone', { n }) : t('old.calSame');
            render();
            return;
        }
        case 'world-pick': {
            const set = view.notes.world.picked;
            if (set.has(btn.dataset.id)) set.delete(btn.dataset.id);
            else set.add(btn.dataset.id);
            render();
            return;
        }
        case 'world-all':
            view.notes.world.picked = new Set(view.notes.world.list.map((x) => x.id));
            render();
            return;
        case 'world-none':
            view.notes.world.picked = new Set();
            render();
            return;
        case 'world-fill': {
            const w = view.notes.world;
            const entries = w.list.filter((x) => w.picked.has(x.id));
            w.msg = '';
            fillFromWorld(entries, () => { if (isPanelOpen()) render(); })
                .then((r) => { if (r) view.notes.world.msg = t('world.done', r); })
                .catch((e) => { view.notes.world.msg = t('world.fail', { error: errorText(e), ...(e.partial ?? { added: 0, updated: 0 }) }); })
                .finally(() => { if (isPanelOpen()) render(); });
            return;
        }
        case 'note-role':
            setRoleManual(btn.dataset.id, btn.dataset.roleSet || null);
            render();
            return;
        case 'sum-filter':
            view.sum.filter = btn.dataset.filter;
            view.sum.limit = SUMMARY_PAGE;
            render();
            return;
        case 'sum-hide-skip': {
            const s = getSettings();
            s.ui = { ...(s.ui ?? {}), hideSkip: !hideSkipped() };
            saveSettings();
            render();
            return;
        }
        case 'sum-sort':
            view.sum.newest = !view.sum.newest;
            render();
            return;
        case 'sum-more':
            view.sum.limit += SUMMARY_PAGE;
            render();
            return;
        case 'sum-group': {
            const id = btn.dataset.group;
            if (id === 'loose') toggleSection('group:loose');
            else toggleExpanded(`group:${id}`);
            render();
            return;
        }
        case 'fold':
            toggleExpanded(btn.dataset.key);
            render();
            return;
        case 'fold-sec':
            toggleSection(btn.dataset.key);
            render();
            return;
        case 'mem-add':
            view.mem.adding = true;
            view.mem.editing = null;
            render();
            panel.querySelector('[data-mem="title"]')?.focus();
            return;
        case 'mem-edit':
            view.mem.editing = btn.dataset.key;
            view.mem.adding = false;
            render();
            return;
        case 'mem-cancel':
            view.mem.editing = null;
            view.mem.adding = false;
            render();
            return;
        case 'mem-save': {
            const form = panel.querySelector('[data-role="mem-form"]');
            const title = form?.querySelector('[data-mem="title"]')?.value ?? '';
            const content = form?.querySelector('[data-mem="content"]')?.value ?? '';
            const ok = btn.dataset.key ? editMemory(btn.dataset.key, { title, content }) : addMemory({ title, content });
            if (!ok) {
                form?.querySelector('[data-mem="content"]')?.focus();
                return;
            }
            view.mem.editing = null;
            view.mem.adding = false;
            render();
            return;
        }
        case 'mem-delete':
            removeMemory(btn.dataset.key);
            render();
            return;
        case 'mem-next':
            surfaceNext(btn.dataset.key, btn.getAttribute('aria-pressed') !== 'true');
            render();
            return;
        case 'cal-month':
            view.cal.month = shiftMonth(view.cal.month, Number(btn.dataset.delta));
            render();
            return;
        case 'cal-today':
            view.cal.month = null;
            view.cal.selected = buildCalendar().today;
            render();
            return;
        case 'cal-day':
            view.cal.selected = view.cal.selected === btn.dataset.date ? null : btn.dataset.date;
            render();
            return;
        case 'cal-add': {
            const box = panel.querySelector('[data-role="cal-day"]');
            const type = box?.querySelector('[data-role="cal-type"]')?.value;
            if (type === 'promise' || type === 'todo') {
                const text = String(box?.querySelector('[data-role="cal-title-input"]')?.value ?? '').trim();
                if (!text) {
                    box?.querySelector('[data-role="cal-title-input"]')?.focus();
                    return;
                }
                addNoteManual(type, { content: text, title: text.slice(0, 15), due: view.cal.selected });
                render();
                return;
            }
            const ok = addManualEvent({
                type, date: type === 'anniversary' ? view.cal.selected.slice(5) : view.cal.selected,
                title: box?.querySelector('[data-role="cal-title-input"]')?.value ?? '',
                count: box?.querySelector('[data-role="cal-count"]')?.value,
                state: box?.querySelector('[data-role="cal-state"]')?.value,
            });
            if (!ok) {
                box?.querySelector('[data-role="cal-title-input"]')?.focus();
                return;
            }
            render();
            return;
        }
        case 'anniv-edit':
            view.anniv.editing = btn.dataset.key;
            render();
            panel.querySelector('[data-role="anniv-title"]')?.focus();
            return;
        case 'anniv-cancel':
            view.anniv.editing = null;
            render();
            return;
        case 'anniv-remove': {
            const g = annivGroups(buildCalendar()).find((x) => x.key === btn.dataset.key);
            for (const x of g?.items ?? []) removeEvent(x);
            if (view.anniv.editing === btn.dataset.key) view.anniv.editing = null;
            render();
            return;
        }
        case 'anniv-save': {
            const box = panel.querySelector('[data-role="anniv"]');
            const month = Number(box?.querySelector('[data-role="anniv-month"]')?.value);
            const day = Number(box?.querySelector('[data-role="anniv-day"]')?.value);
            const title = String(box?.querySelector('[data-role="anniv-title"]')?.value ?? '').trim();
            const valid = Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= new Date(2024, month, 0).getDate();
            if (!valid || !title) {
                const msg = box?.querySelector('[data-role="anniv-msg"]');
                if (msg) msg.textContent = t(valid ? 'anniv.needTitle' : 'anniv.bad');
                box?.querySelector(valid ? '[data-role="anniv-title"]' : '[data-role="anniv-month"]')?.focus();
                return;
            }
            const date = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            if (view.anniv.editing) {
                const g = annivGroups(buildCalendar()).find((x) => x.key === view.anniv.editing);
                for (const x of g?.items ?? []) removeEvent(x);
                view.anniv.editing = null;
            }
            addManualEvent({ type: 'anniversary', date, title });
            render();
            return;
        }
        case 'cal-remove':
            removeEvent({ source: btn.dataset.source, id: btn.dataset.id, key: btn.dataset.key });
            render();
            return;
        case 'cal-restore':
            restoreRemoved();
            render();
            return;
        case 'check-toggle':
            view.check.open = !view.check.open;
            view.check.message = null;
            if (view.check.open) view.global.open = false;
            render();
            return;
        case 'check-refresh':
            view.check.message = null;
            render();
            return;
        case 'check-fix': {
            const x = view.check.list.find((i) => i.id === btn.dataset.id);
            if (x?.kind === 'none') {
                view.check.open = false;
                view.tab = 'summary';
                view.catchup = { open: true, from: null, to: null, fine: 30, block: null };
            } else if (x) {
                fixIssue(x);
                view.check.message = t(x.kind === 'longField' ? 'check.tidy.started' : 'check.fixedOne', { title: x.title ?? '' });
            }
            render();
            return;
        }
        case 'check-fix-all':
            view.check.message = t('check.fixedAll', { n: fixAll(view.check.list) });
            render();
            return;
        case 'check-jump':
            onSummaryAction(Number(btn.dataset.index), 'jump');
            return;
        case 'check-audit': {
            const floors = pickAuditFloors(view.check.auditN);
            if (!floors.length) {
                view.check.message = t('check.audit.nothing');
                render();
                return;
            }
            auditFloors(floors, () => { if (isPanelOpen() && view.check.open) render(); });
            return;
        }
        case 'egg-dismiss':
            dismissOnThisDay();
            render();
            return;
        case 'egg-remind':
            remindOnThisDay(btn.dataset.key);
            toast(t('egg.reminded'), 'success');
            render();
            return;
        case 'egg': {
            // 連點📔五下（每下間隔 1.5 秒內）。
            const now = Date.now();
            eggClicks = now - eggLast < 1500 ? eggClicks + 1 : 1;
            eggLast = now;
            if (eggClicks < 5) return;
            eggClicks = 0;
            burst(panel.parentElement ?? document.body, ['💕', '💗', '💖', '❤️'], { up: true, count: 22 });
            const m = randomMemory();
            toast(m ? t('egg.secret', { title: m.title, content: m.content }) : t('egg.secretEmpty'), 'info');
            return;
        }
        case 'whatsnew-ok':
            view.whatsNewAll = false;
            markSeen();
            render();
            return;
        case 'whatsnew-all':
            view.whatsNewAll = !view.whatsNewAll;
            render();
            return;
        case 'global-toggle':
            view.check.open = false;
            view.global.open = !view.global.open;
            render();
            if (view.global.open) panel.querySelector('[data-search="global"]')?.focus();
            return;
        case 'goto':
            gotoResult(btn.dataset);
            return;
        case 'compress-now':
            enqueueCompress();
            render();
            return;
        case 'digest-redo':
            view.sum.editing = null;
            enqueueCompress(btn.dataset.id);
            render();
            return;
        case 'digest-keep': {
            view.sum.editing = null;
            const ok = acceptDigest(btn.dataset.id);
            toast(t(ok ? 'compress.kept' : 'compress.keepFail'), ok ? 'success' : 'warning');
            render();
            return;
        }
        case 'digest-keep-all': {
            const n = acceptAllDigests(btn.dataset.state);
            toast(t('compress.keptAll', { n }), 'success');
            render();
            return;
        }
        case 'digest-edit':
            view.sum.editing = btn.dataset.id;
            render();
            panel.querySelector('[data-digest-text]')?.focus();
            return;
        case 'digest-cancel':
            view.sum.editing = null;
            render();
            return;
        case 'digest-save': {
            const text = panel.querySelector('[data-digest-text]')?.value ?? '';
            const ok = btn.dataset.kind === 'volume' ? editVolume(btn.dataset.id, text) : editChapter(btn.dataset.id, text);
            if (!ok) return;
            view.sum.editing = null;
            render();
            return;
        }
        case 'sum-act':
            onSummaryAction(Number(btn.dataset.index), btn.dataset.act);
            return;
        case 'sum-restore':
            restoreVersion(Number(btn.dataset.index), Number(btn.dataset.k));
            render();
            return;
        case 'sum-pick': {
            const i = Number(btn.dataset.index);
            if (view.sum.picked.has(i)) view.sum.picked.delete(i);
            else view.sum.picked.add(i);
            view.sum.confirmRedo = false;
            render();
            return;
        }
        case 'sum-select':
        case 'bulk-all':
        case 'bulk-none':
        case 'bulk-range':
        case 'bulk-summarize':
        case 'bulk-redo':
        case 'bulk-skip':
        case 'bulk-unskip':
        case 'bulk-side':
        case 'bulk-unside':
        case 'bulk-compress':
            onBulkAction(btn.dataset.action);
            return;
        case 'sum-stop':
            if (getCatchup()) pauseCatchup();
            else cancelQueue();
            render();
            return;
        case 'backfill-ask':
            view.catchup = { open: true, from: null, to: null, fine: 30, block: null };
            render();
            return;
        case 'backfill-no':
            view.catchup.open = false;
            render();
            return;
        case 'backfill-yes': {
            const todo = unsummarizedIndices();
            if (!todo.length) return;
            const v = catchupValues(todo);
            view.catchup.open = false;
            startCatchup({ from: Math.min(v.from, v.to), to: Math.max(v.from, v.to), fineCount: v.fine, block: v.block });
            render();
            return;
        }
        case 'catchup-resume':
            resumeCatchup();
            render();
            return;
        case 'extras-all':
            for (const x of view.extras.list) view.extras.choice.set(x.index, btn.dataset.choice);
            render();
            return;
        case 'extras-apply': {
            const choices = Object.fromEntries(view.extras.list.map((x) => [x.index, view.extras.choice.get(x.index) ?? 'side']));
            const chapters = new Set(view.extras.list.filter((x) => choices[x.index] !== 'keep' && x.chapter).map((x) => x.chapter)).size;
            const n = applyExtras(choices);
            view.extras = { key: null, list: [], choice: new Map(), rescan: false };
            toast(t(chapters ? 'extras.appliedStale' : 'extras.applied', { n, chapters }), 'success');
            render();
            return;
        }
        case 'extras-close':
            view.extras = { key: null, list: [], choice: new Map(), rescan: false };
            render();
            return;
        case 'data-rescan':
            view.extras = { key: null, list: findExtrasAll(), choice: new Map(), rescan: true };
            view.tab = 'summary';
            render();
            return;
        case 'data-export': {
            const name = downloadBackup(buildBackup({ settings: view.data.exportSettings }));
            view.data.message = t('data.exported', { name });
            render();
            return;
        }
        case 'data-import': {
            const d = view.data;
            if (!d.file) return;
            if (d.mode === 'replace' && !d.confirmReplace) {
                d.confirmReplace = true;
                render();
                return;
            }
            const r = importBackup(d.file, { mode: d.mode, settings: d.importSettings });
            view.data = { ...d, file: null, fileName: '', confirmReplace: false, message: t('data.imported', r) };
            render();
            return;
        }
        case 'data-wipe':
            if (!view.data.confirmWipe) {
                view.data.confirmWipe = true;
                render();
                return;
            }
            // 刪除前先下載一份備份（使用者決定）。
            downloadBackup(buildBackup({ settings: true }));
            view.data = { ...view.data, confirmWipe: false, message: t('data.wiped', { n: wipeChat() }) };
            render();
            return;
        case 'data-wipe-cancel':
            view.data.confirmWipe = false;
            view.data.confirmReplace = false;
            render();
            return;
        case 'extras-go': {
            const choices = Object.fromEntries(view.extras.list.map((x) => [x.index, view.extras.choice.get(x.index) ?? 'side']));
            view.extras = { key: null, list: [], choice: new Map() };
            decideExtras(choices);
            render();
            return;
        }
        case 'catchup-abandon':
            abandonCatchup();
            render();
            return;
        case 'digest-refine': {
            // 粗略的章改成逐層細摘：先拿掉這一章（那幾層會先送原文），再一層一層摘要。
            const ch = structure().chapters.find((c) => c.data.id === btn.dataset.id);
            if (!ch) return;
            deleteChapter(ch.data.id);
            ch.indices.filter((i) => i >= 0).forEach((i) => enqueue(i));
            render();
            return;
        }
        case 'note-add':
            view.notes.adding = btn.dataset.type;
            view.notes.editing = null;
            render();
            panel.querySelector('[data-autofocus]')?.focus();
            return;
        case 'note-edit':
            view.notes.editing = btn.dataset.id;
            view.notes.adding = null;
            render();
            panel.querySelector('[data-autofocus]')?.focus();
            return;
        case 'note-cancel':
            view.notes.editing = null;
            view.notes.adding = null;
            render();
            return;
        case 'note-save':
            saveNoteForm(btn.closest('[data-note-form]'));
            return;
        case 'note-complete':
            completeNoteManual(btn.dataset.id, btn.dataset.result);
            render();
            return;
        case 'note-reopen':
            reopenNoteManual(btn.dataset.id);
            render();
            return;
        case 'note-delete-ask': {
            const note = getNotes().notes.get(btn.dataset.id);
            if (!isPlanNote(note)) return;
            view.notes.confirmDelete = { id: note.id, chat: chatKey(), metadata: ctx()?.chatMetadata };
            render();
            return;
        }
        case 'note-delete-no':
            render();
            return;
        case 'note-delete-yes': {
            const id = btn.dataset.id;
            const confirmed = confirmingPlanDelete(id);
            view.notes.confirmDelete = null;
            if (confirmed && isPlanNote(getNotes().notes.get(id))) deleteNoteManual(id);
            render();
            return;
        }
        case 'note-delete':
            if (!isPlanNote(getNotes().notes.get(btn.dataset.id))) deleteNoteManual(btn.dataset.id);
            render();
            return;
        case 'note-qty':
            changeQuantity(btn.dataset.id, Number(btn.dataset.delta));
            render();
            return;
        case 'note-jump':
            onSummaryAction(Number(btn.dataset.index), 'jump');
            return;
        case 'done-clear-ask':
            view.notes.confirmClear = true;
            render();
            return;
        case 'done-clear-no':
            view.notes.confirmClear = false;
            render();
            return;
        case 'done-clear-yes':
            closedNotes().forEach((n) => deleteNoteManual(n.id));
            view.notes.confirmClear = false;
            render();
            return;
    }
}

function clampNumber(path, raw) {
    const [min, max] = NUMBER_LIMITS[path] ?? [-Infinity, Infinity];
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n)) return getPath(getSettings(), path);
    return Math.min(max, Math.max(min, n));
}

function fixRanges(changedPath) {
    const s = getSettings();
    for (const [lo, hi] of RANGE_PAIRS) {
        const a = getPath(s, lo);
        const b = getPath(s, hi);
        if (a > b) {
            // 改的是上限就把下限拉下來，否則把上限拉上去。
            if (changedPath === hi) setPath(s, lo, b);
            else setPath(s, hi, a);
        }
    }
}

function onSummaryAction(index, act) {
    if (act === 'jump' || act === 'edit' || act === 'write') {
        const edit = act !== 'jump';
        closePanel();
        if (!revealFloor(index, { edit })) toast(t('sum.notLoaded'), 'info');
        return;
    }
    runAction(index, act);
    render();
}

function onChange(e) {
    const el = e.target;
    if (el.dataset?.scope) {
        if (!el.checked) return;
        if (el.dataset.scope === 'char') changeCharacterScope(el.dataset.kind, el.value);
        else changeChatScope(el.dataset.kind, el.value);
        render();
        return;
    }
    if (el.dataset?.role === 'data-file') {
        const file = el.files?.[0];
        if (!file) return;
        file.text().then((text) => {
            const r = parseBackup(text);
            view.data = { ...view.data, file: r.data ?? null, fileName: file.name, confirmReplace: false, message: r.error ? t(`data.bad.${r.error}`) : null };
            render();
        });
        return;
    }
    if (el.dataset?.role === 'data-opt') {
        const k = el.dataset.key;
        view.data[k] = el.type === 'checkbox' ? el.checked : el.value;
        view.data.confirmReplace = false;
        render();
        return;
    }
    if (el.dataset?.role === 'diary-ratio' || el.dataset?.role === 'diary-batch-ratio') {
        view.diary[el.dataset.role === 'diary-ratio' ? 'ratio' : 'batchRatio'] = Number(el.value) || MIN_SAFE_RATIO;
        render();
        return;
    }
    if (el.dataset?.route) {
        const s0 = getSettings();
        if (el.dataset.route === 'fallback') s0.fallback = el.value;
        else s0.routes = { ...(s0.routes ?? {}), [el.dataset.route]: el.value };
        saveSettings();
        render();
        return;
    }
    if (el.dataset?.role === 'diary-keep') {
        const k = Number(el.dataset.k);
        if (el.checked) view.diary.keep.add(k);
        else view.diary.keep.delete(k);
        return;
    }
    if (el.dataset?.role === 'extra-choice') {
        view.extras.choice.set(Number(el.dataset.index), el.value);
        render();
        return;
    }
    if (el.dataset?.role === 'note-sort') {
        view.notes.sort = el.value;
        render();
        return;
    }
    if (el.dataset?.role === 'tag-scope') {
        view.tagScan = el.value;
        render();
        return;
    }
    if (el.dataset?.role === 'tag-mode') {
        // 在補建卡片裡改的：重畫後清單維持打開（toggle 事件是非同步的，不能等它）。
        if (el.closest('[data-role="cu-tags"]')) view.catchup.tagsOpen = true;
        setTagMode(el.dataset.tag, el.value);
        render();
        return;
    }
    if (el.dataset?.role === 'cal-type') {
        view.cal.addType = el.value;
        render();
        return;
    }
    if (el.dataset?.role === 'summary-source') {
        setSummarySource(el.value);
        render();
        return;
    }
    if (el.dataset?.role === 'import-src') {
        view.imp.src = el.value;
        return;
    }
    if (el.dataset?.importKind) {
        if (el.checked) view.imp.kinds.add(el.dataset.importKind);
        else view.imp.kinds.delete(el.dataset.importKind);
        return;
    }
    const path = el.dataset?.path;
    if (!path) return;
    let value;
    if (el.type === 'checkbox') value = el.checked;
    else if (el.type === 'radio') {
        if (!el.checked) return;
        value = el.value;
    } else if (el.dataset.kind === 'number') value = clampNumber(path, el.value);
    else value = el.value;

    setPath(getSettings(), path, value);
    fixRanges(path);
    saveSettings();
    // 改了「摘要時跳過的內容」：試試看的結果跟著更新。
    if (path.startsWith('filter.')) {
        const test = panel.querySelector('[data-role="filter-test"]');
        const out = panel.querySelector('[data-role="filter-result"]');
        if (test && out) out.textContent = cleanForSummary(test.value);
    }
    hooks.onSettingChanged(path, value);
    if (el.dataset.rerender !== undefined) {
        render();
    } else if (el.dataset.kind === 'number') {
        // 不整頁重畫（會打斷連續調整），只把被夾住或被連動的數字寫回欄位。
        panel.querySelectorAll('input[data-kind="number"]').forEach((input) => {
            input.value = String(getPath(getSettings(), input.dataset.path));
        });
    }
}

let searchTimer = null;

function onInput(e) {
    const el = e.target;
    if (el.dataset?.search) {
        const scope = el.dataset.search;
        if (scope === 'global') view.global.query = el.value;
        else view.query[scope] = el.value;
        // 打字時稍等一下再重畫，不要每個字都重畫。
        clearTimeout(searchTimer);
        searchTimer = setTimeout(render, 150);
        return;
    }
    if (el.dataset?.role === 'audit-n') {
        const n = Math.round(Number(el.value));
        if (Number.isFinite(n)) view.check.auditN = Math.min(50, Math.max(1, n));
        return;
    }
    if (el.dataset?.role === 'filter-test') {
        const out = panel.querySelector('[data-role="filter-result"]');
        if (out) out.textContent = cleanForSummary(el.value);
        return;
    }
    if (el.dataset?.bulk) {
        const n = Math.round(Number(el.value));
        view.sum.range[el.dataset.bulk] = Number.isFinite(n) && el.value !== '' ? n : null;
        return;
    }
    if (el.dataset?.cu) {
        const n = Math.round(Number(el.value));
        view.catchup[el.dataset.cu] = Number.isFinite(n) && el.value !== '' ? n : null;
        const box = panel.querySelector('[data-role="cu-estimate"]');
        if (box) box.textContent = catchupEstimate(unsummarizedIndices());
        const tags = panel.querySelector('[data-role="cu-tags-box"]');
        if (tags) tags.innerHTML = catchupTagList(unsummarizedIndices());
        return;
    }
    if (el.dataset?.role === 'profile-name') {
        view.profile.name = el.value;
        return;
    }
    if (el.dataset?.draft) {
        const field = el.dataset.draft;
        const which = el.dataset.api ?? 'custom';
        if (field === 'model' && el.value === '__manual__') {
            view[which].manual = true;
            customDraft(which).model = '';
            render();
            panel.querySelector(`#lp-${which}-model`)?.focus();
            return;
        }
        customDraft(which)[field] = el.value;
        view[which].status = null;
        const status = panel.querySelector(`[data-role="${which}-status"]`);
        if (status) status.innerHTML = customStatusHtml(which);
        return;
    }
    if (el.dataset?.template) {
        setTemplate(el.dataset.template, el.value);
        const modified = isTemplateModified(el.dataset.template);
        const chip = panel.querySelector('[data-role="tpl-modified"]');
        if (chip) chip.hidden = !modified;
        const reset = panel.querySelector('[data-role="tpl-reset"]');
        if (reset) reset.disabled = !modified;
        if (view.resetDone) {
            view.resetDone = false;
            panel.querySelector('.lp-ok-text')?.remove();
        }
    }
}

let previewSeq = 0;

/** 算「現在送出的話」各部分的 token，填進摘要分頁最上面的預覽框。 */
async function fillPreview() {
    const seq = ++previewSeq;
    let p;
    try {
        p = await previewInjection();
    } catch (e) {
        console.warn(LOG_PREFIX, '預覽計算失敗', e);
        return;
    }
    // 算的期間畫面重畫過，就以最新那次為準。
    if (seq !== previewSeq || !isPanelOpen()) return;
    const line = panel.querySelector('[data-role="preview-line"]');
    const body = panel.querySelector('[data-role="preview-body"]');
    if (!line || !body) return;
    const n = (x) => Number(x || 0).toLocaleString();
    line.textContent = p.text
        ? t('preview.line', { total: n(p.tokens.total), raw: n(p.tokens.hiddenRaw) })
        : t('preview.nothing');
    const row = (label, value, cls = '') => `<div class="lp-preview-row${cls}"><span>${esc(label)}</span><span class="lp-preview-num">${esc(value)}</span></div>`;
    const sm = p.parts.summaries;
    const rows = [];
    if (sm.recap) rows.push(row(t('preview.recap'), `${n(p.tokens.recap)} tokens`));
    if (sm.volumes) rows.push(row(t('preview.volumes', { n: sm.volumes }), `${n(p.tokens.volumes)} tokens`));
    if (sm.chapters) rows.push(row(t('preview.chapters', { n: sm.chapters }), `${n(p.tokens.chapters)} tokens`));
    rows.push(row(t('preview.summaries', { n: sm.floors }), `${n(p.tokens.floors)} tokens`));
    if (p.parts.calendar.text) rows.push(row(t('preview.calendar'), `${n(p.tokens.calendar)} tokens`));
    if (p.parts.memories.count) rows.push(row(t('preview.memories', { n: p.parts.memories.count }), `${n(p.tokens.memories)} tokens`));
    const sel = p.selection;
    for (const [type, info] of Object.entries(p.parts.notes)) {
        const label = sel?.filtered
            ? t('preview.notesOf', { kind: t(`kind.${KIND_KEY[type]}`), n: info.count, total: info.total })
            : t('preview.notes', { kind: t(`kind.${KIND_KEY[type]}`), n: info.count });
        rows.push(row(label, `${n(p.tokens[type])} tokens`));
    }
    rows.push(row(t('preview.total'), `${n(p.tokens.total)} tokens`, ' lp-preview-total'));
    rows.push(row(t('preview.saved', { n: p.hiddenFloors }), `${n(p.tokens.hiddenRaw)} tokens`));
    body.innerHTML = `
      <div class="lp-note">${esc(t('preview.desc'))}</div>
      <div class="lp-preview-table">${rows.join('')}</div>
      ${recallDetails(sel)}
      ${p.text ? `<details class="lp-preview-raw"><summary>${esc(t('preview.show'))}</summary><pre class="lp-preview-text">${esc(p.text)}</pre></details>` : ''}`;
}

/** 送出預覽：每條記事、每段回憶為什麼被選上（向量的話附上相似度）。 */
function recallDetails(sel) {
    if (!sel) return '';
    const lines = [];
    const vec = sel.vector === 'ok' ? t('preview.vector.ok')
        : sel.vector === 'error' ? t('preview.vector.error', { error: sel.error })
            : t('preview.vector.off');
    lines.push(`<div class="lp-note${sel.vector === 'error' ? ' lp-warn-text' : ''}" data-role="preview-vector">${esc(vec)}</div>`);
    const pct = (x) => `${Math.round(x * 100)}%`;
    if (sel.filtered) {
        const notes = getNotes().notes;
        const items = [...sel.notes].map(([id, info]) => {
            const note = notes.get(id);
            if (!note) return '';
            const why = t(`preview.why.${info.reason}`) + (info.score !== undefined ? ` ${pct(info.score)}` : '');
            return `<li data-recall-note="${esc(id)}">${esc(typeLabel(note.type))}：${esc(noteTitle(note))} <span class="lp-note">（${esc(why)}）</span></li>`;
        }).filter(Boolean);
        const skipped = sel.total - sel.notes.size;
        lines.push(`<div class="lp-label">${esc(t('preview.picked', { n: sel.notes.size, skipped }))}</div>`);
        if (items.length) lines.push(`<ul class="lp-recall-list">${items.join('')}</ul>`);
    }
    if (sel.memories.length) {
        const items = sel.memories.map((m) => {
            const why = m.reason === 'vector' ? `${t('preview.why.vector')} ${pct(m.score)}` : t('preview.why.keyword');
            return `<li data-recall-floor="${m.index}">${esc(t('preview.floor', { n: m.index }))} <span class="lp-note">（${esc(why)}）</span></li>`;
        });
        lines.push(`<div class="lp-label">${esc(t('preview.memories', { n: sel.memories.length }))}</div><ul class="lp-recall-list">${items.join('')}</ul>`);
    }
    return `<details class="lp-preview-raw" data-role="preview-recall"><summary>${esc(t('preview.why'))}</summary>${lines.join('')}</details>`;
}

function onToggle(e) {
    if (e.target?.dataset && 'recap' in e.target.dataset) {
        setSectionOpen('recap', e.target.open);
        return;
    }
    if (e.target?.dataset && 'preview' in e.target.dataset) {
        view.sum.previewOpen = e.target.open;
        return;
    }
    if (e.target?.dataset?.role === 'bulk-range') {
        view.sum.rangeOpen = e.target.open;
        return;
    }
    if (e.target?.dataset?.role === 'cu-tags') {
        view.catchup.tagsOpen = e.target.open;
        return;
    }
    const sec = e.target?.dataset?.sec;
    if (!sec) return;
    if (e.target.open) view.openSections.add(sec);
    else view.openSections.delete(sec);
}
