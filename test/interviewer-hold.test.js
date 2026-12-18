const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { createInterviewerHoldController } = require('../src/stt-streaming');
const { fnFrom } = require('./source-text');

const ROOT = path.join(__dirname, '..');
const mainJs = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'renderer', 'index.html'), 'utf8');
const rendererJs = fs.readFileSync(path.join(ROOT, 'renderer', 'renderer.js'), 'utf8');

test('Scenario 1 & 2: During an active session, hold commits prior "you" speech, routes mic to "them", and on release commits "them" without stopping session or calling LLM', async () => {
  const calls = [];
  let capturing = true;
  const ctrl = createInterviewerHoldController({
    isCapturing: () => capturing,
    ensureCapturing: async () => { calls.push('ensureCapturing'); capturing = true; return true; },
    stopCapturing: async () => { calls.push('stopCapturing'); capturing = false; },
    commitChannel: (ch) => calls.push(`commit:${ch}`),
    flushChannel: (ch) => calls.push(`flush:${ch}`),
    onHoldStateChange: (active) => calls.push(`state:${active}`),
    drainMs: 50
  });

  assert.equal(ctrl.resolveMicChannel(), 'you');
  await ctrl.setHold(true);
  assert.equal(ctrl.isActive(), true);
  assert.equal(ctrl.resolveMicChannel(), 'them');
  assert.deepEqual(calls, ['commit:you', 'flush:you', 'state:true']);

  await ctrl.setHold(false);
  assert.equal(ctrl.isActive(), false);
  assert.equal(ctrl.resolveMicChannel(), 'you');
  assert.deepEqual(calls, ['commit:you', 'flush:you', 'state:true', 'state:false', 'commit:them', 'flush:them']);

  await new Promise((r) => setTimeout(r, 70));
  assert.equal(capturing, true, 'existing session must keep running after hold release');
  assert.equal(calls.includes('stopCapturing'), false);
});

test('Scenario 3: When session is off, hold starts on-demand capture, commits "them" on release, drains final turn, then stops capture', async () => {
  const calls = [];
  let capturing = false;
  const ctrl = createInterviewerHoldController({
    isCapturing: () => capturing,
    ensureCapturing: async () => { calls.push('ensureCapturing'); capturing = true; return true; },
    stopCapturing: async () => { calls.push('stopCapturing'); capturing = false; },
    commitChannel: (ch) => calls.push(`commit:${ch}`),
    flushChannel: (ch) => calls.push(`flush:${ch}`),
    onHoldStateChange: (active) => calls.push(`state:${active}`),
    drainMs: 120
  });

  await ctrl.setHold(true);
  assert.equal(capturing, true);
  assert.equal(ctrl.resolveMicChannel(), 'them');

  await ctrl.setHold(false);
  assert.equal(ctrl.isActive(), false);
  assert.equal(ctrl.resolveMicChannel(), 'you');
  assert.equal(capturing, true, 'must stay open briefly so committed OpenAI turn can arrive');

  // When the final "them" transcript turn arrives, drain completes immediately
  ctrl.onThemTurnSettled();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(capturing, false);
  assert.equal(calls.includes('stopCapturing'), true);
});

test('Scenario 4: toggle() flips hold state and main/preload/renderer wire #hold-them-btn, Alt+Space, and CommandOrControl+Shift+L without auto-asking', async () => {
  let capturing = true;
  const ctrl = createInterviewerHoldController({
    isCapturing: () => capturing,
    ensureCapturing: async () => true,
    stopCapturing: async () => {},
    commitChannel: () => {},
    flushChannel: () => {},
    onHoldStateChange: () => {}
  });
  assert.equal(await ctrl.toggle(), true);
  assert.equal(await ctrl.toggle(), false);

  assert.match(mainJs, /CommandOrControl\+Shift\+L/);
  assert.match(mainJs, /capture:interviewer-hold/);
  assert.match(preloadJs, /interviewerHoldSet/);
  assert.match(preloadJs, /interviewerHoldToggle/);
  assert.match(indexHtml, /id="hold-them-btn"/);
  assert.match(rendererJs, /hold-them-btn/);
  assert.match(rendererJs, /e\.altKey && e\.code === 'Space'/);
});

test('Scenario 5: Hold: Them clears prior input on hold start, waits for stt:final on early Enter, detects Thai questions, and wires auto-send + workspace aiRules', () => {
  assert.match(indexHtml, /id="auto-send-toggle"/);
  assert.match(indexHtml, /id="ws-ai-rules"/);
  assert.match(rendererJs, /auto-send-toggle/);
  assert.match(rendererJs, /ws-ai-rules/);
  assert.match(rendererJs, /awaitingHoldFinal/);
  assert.match(rendererJs, /pendingSendAfterHoldFinal/);
  assert.match(rendererJs, /เหรอ|หรือเปล่า|แบบไหน/);
});

test('Scenario 6 (behavioral): Hold: Them separates questions, defers early Enter until final transcript, and auto-sends once when toggled', () => {
  // Run the real isLikelyCompleteQuestion from renderer.js
  const fnSrc = fnFrom(rendererJs, '  function isLikelyCompleteQuestion');
  const isLikelyCompleteQuestion = vm.runInNewContext(`(${fnSrc})`);
  assert.equal(isLikelyCompleteQuestion('ทำไมไม่ serve โมเดลเล็กเหรอ'), true);
  assert.equal(isLikelyCompleteQuestion('ลอจิกตรงนี้ทำงานแบบไหนครับ'), true);
  assert.equal(isLikelyCompleteQuestion('ใช้กับข้อมูลใหม่ได้ไหมครับ'), true);
  assert.equal(isLikelyCompleteQuestion('ok'), false);

  // Extract and execute the real hold/send/transcript state block from renderer.js
  const holdStart = rendererJs.indexOf('let holdActive = false;');
  const holdEnd = rendererJs.indexOf("const input = $('#input');");
  assert.ok(holdStart > 0 && holdEnd > holdStart, 'hold state block found');
  const holdBlock = rendererJs.slice(holdStart, holdEnd);

  const sendFn = fnFrom(rendererJs, '  function send()');
  const autoFillFn = fnFrom(rendererJs, '  function autoFillInputFromSTT');
  const hardClearFn = fnFrom(rendererJs, '  function hardClearSTTFill');
  const saveHistFn = fnFrom(rendererJs, '  function saveToQuestionHistory');

  const txStart = rendererJs.indexOf("pue.on('transcript',");
  const txEnd = rendererJs.indexOf("pue.on('transcript:restore',");
  assert.ok(txStart > 0 && txEnd > txStart, 'transcript handler found');
  const txBlock = rendererJs.slice(txStart, txEnd);

  const handlers = {};
  const sentRuns = [];
  const toasts = [];
  const timers = [];
  const classSet = new Set();
  const autoSendClasses = new Set();
  const autoSendListeners = {};
  const storage = {};

  const ctx = {
    window: {
      localStorage: {
        getItem: (k) => (k in storage ? storage[k] : null),
        setItem: (k, v) => { storage[k] = String(v); }
      }
    },
    $: (sel) => {
      if (sel === '#auto-send-toggle') {
        return {
          classList: {
            toggle: (c, on) => (on ? autoSendClasses.add(c) : autoSendClasses.delete(c))
          },
          addEventListener: (ev, fn) => { autoSendListeners[ev] = fn; }
        };
      }
      return null;
    },
    pue: { on: (ch, fn) => { handlers[ch] = fn; } },
    renderHoldThemState: () => {},
    input: { value: '' },
    composer: {
      classList: {
        add: (...cs) => cs.forEach((c) => classSet.add(c)),
        remove: (...cs) => cs.forEach((c) => classSet.delete(c)),
        contains: (c) => classSet.has(c)
      }
    },
    inputFromSTT: false,
    lastSTTValue: '',
    userSpeechStart: null,
    softClearTimer: null,
    questionFinalizeTimer: null,
    sttFillTimer: null,
    questionHistory: [],
    MAX_QUESTION_HISTORY: 10,
    isWindows: false,
    isLikelyCompleteQuestion,
    clearInputInterim: () => {},
    syncPlaceholder: () => {},
    updateQuestionReadyState: () => {},
    updateSendButtonState: () => {},
    cancelSoftClear: () => {},
    softClearSTTFill: () => {},
    appendTranscriptHistoryTurn: () => {},
    showToast: (msg) => toasts.push(msg),
    runMode: (mode, text) => sentRuns.push({ mode, text }),
    setTimeout: (fn, ms) => {
      const id = timers.length + 1;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    }
  };

  vm.runInNewContext(
    `${holdBlock}\n${saveHistFn}\n${autoFillFn}\n${hardClearFn}\n${sendFn}\n${txBlock}\nthis._send = send;`,
    ctx
  );

  // 1. Stale question in #input is cleared on Hold: Them press (saved to undo history)
  ctx.input.value = 'Old question from 2 minutes ago';
  ctx.inputFromSTT = true;
  handlers['capture:interviewer-hold']({ active: true });
  assert.equal(ctx.input.value, '');
  assert.equal(ctx.questionHistory[0].text, 'Old question from 2 minutes ago');

  // 2. Partial speech arrives during hold, user releases hold and hits Enter early -> waits for final!
  handlers.transcript({ channel: 'them', text: 'ทำไม category ถึงใช้' });
  handlers['capture:interviewer-hold']({ active: false });
  ctx._send();
  assert.equal(sentRuns.length, 0, 'early Enter must wait for committed stt:final');
  handlers.transcript({ channel: 'them', text: 'worst shelf ครับ' });
  assert.equal(sentRuns.length, 1);
  assert.deepEqual(sentRuns[0], { mode: 'answerThis', text: 'ทำไม category ถึงใช้ worst shelf ครับ' });

  // 3. Toggle Auto-send ON -> releasing hold automatically sends ONCE when final lands
  autoSendListeners.click();
  assert.equal(autoSendClasses.has('on'), true);
  handlers['capture:interviewer-hold']({ active: true });
  handlers['capture:interviewer-hold']({ active: false });
  handlers.transcript({ channel: 'them', text: '300 rows เชื่อได้แค่ไหน' });
  assert.equal(sentRuns.length, 2);
  assert.deepEqual(sentRuns[1], { mode: 'answerThis', text: '300 rows เชื่อได้แค่ไหน' });
});
