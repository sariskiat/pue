'use strict';
// Headless replay of main.js runFeature() (main.js:893-1124) for the live
// answer path. Real src/ modules, real settings, real Anthropic key.
// Only Electron is absent: stores get a userData dir (a throwaway copy of
// the real one, so the real files are never written) instead of app.getPath.
//
// Run: node scripts/arch-review/repro/run.cjs [--only a,b,c] [--repeat N]
// Output: one line per scenario on stdout, full detail in results.json
// next to this file. Keys are read from the settings copy and scrubbed
// from every printed or saved string.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const src = (name) => require(path.join(ROOT, 'src', name));
const REAL_USER_DATA = path.join(os.homedir(), 'Library', 'Application Support', 'pue');
const SITE_ROOT = path.join(os.homedir(), 'orca', 'new-site-planner');
const FRAUD_DOC = path.join(
  os.homedir(), 'Downloads', 'AI CoExArchitect Review-Fraud-Agent doc.transcript.md'
);
const RESULTS = path.join(__dirname, 'results.json');
// Same numbers as main.js:157 and main.js:1052-1053.
const STREAM_INACTIVITY_MS = 25000;
const DEEP_TIMEOUT_MS = 35000;
const MAX_TOOL_ROUNDS = 4;

const Q_A = 'ถ้า service ตัวหลักของ new site planner ล่มไป ระบบที่เหลือจะ behave ยังไงครับ มี fallback ไหม';
const Q_C = 'Why did you choose this data store, and what happens when data volume grows ten times?';

// ---- throwaway userData copy -------------------------------------------
function makeUserDataCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pue-repro-'));
  fs.chmodSync(dir, 0o700);
  for (const name of ['pue-data.json', 'profile-index.json']) {
    fs.copyFileSync(path.join(REAL_USER_DATA, name), path.join(dir, name));
  }
  fs.cpSync(path.join(REAL_USER_DATA, 'workspaces'), path.join(dir, 'workspaces'), {
    recursive: true,
    filter: (p) => !p.endsWith('.bak')
  });
  return dir;
}

const userData = makeUserDataCopy();
const store = src('store').createSettingsStore(() => userData);
const { createProfileStore } = src('profile-store');
const { createWorkspaceStore } = src('workspace-store');
const profileStore = createProfileStore(() => userData);
const wsStore = createWorkspaceStore(() => userData, { debounceMs: 1500 });
const { createLLM } = src('llm');
const { giveUpTimer } = src('give-up');
const { MODES } = src('prompts');
const { detectCategory } = src('interview-context');
const { triageContext } = src('context-triage');
const { TOOL_DEFINITIONS, createScopedToolbox } = src('repo-tools');

const SECRETS = Object.values(store.getSettings().apiKeys || {}).filter((k) => k && k.length > 8);
function scrub(value) {
  let s = String(value === undefined ? '' : value);
  for (const k of SECRETS) s = s.split(k).join('***');
  return s;
}

function cleanup() {
  try { wsStore.flushAll(); } catch (_) {}
  fs.rmSync(userData, { recursive: true, force: true });
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

// ---- scenario inputs ---------------------------------------------------
function thaiEnglishQuestion() {
  const lines = fs.readFileSync(FRAUD_DOC, 'utf8').split('\n');
  const turn = /^\*\*\[\d\d:\d\d:\d\d\] ([^:]+):\*\* (.*)$/;
  for (const line of lines) {
    const m = turn.exec(line);
    if (!m) continue;
    const text = m[2];
    if (text.length >= 560 && text.length <= 680 && /[\u0E00-\u0E7F]/.test(text) && /[A-Za-z]{4,}/.test(text)) {
      return text;
    }
  }
  throw new Error('no 560-680 char Thai-English turn found in the fraud transcript');
}

const BASE_TURNS = [
  { channel: 'them', text: 'Thanks for joining. Can you walk me through the planner architecture?' },
  { channel: 'you', text: 'Sure. It is a web app with a planning service and a data store.' }
];
const turnsEndingWith = (q) => [...BASE_TURNS, { channel: 'them', text: q }];
const CUT_TURNS = [
  { channel: 'them', text: 'So tell me how you would design the ingest pipe' },
  { channel: 'them', text: 'and what happens when the consumer falls behi' },
  { channel: 'them', text: 'do you handle idempot' }
];

const realRoots = () => [
  ...profileStore.listAllowedRootEntries(),
  ...wsStore.allowedRootEntriesForWorkspace(wsStore.getActiveWorkspace().id)
];
const siteRoot = () => [{ name: 'new-site-planner', path: fs.realpathSync(SITE_ROOT) }];

// smart / fast are the settings overrides; roots() gives allowedRootEntries.
// freshRound=false replays on the real active round as it is on disk.
function scenarios() {
  const fraudQ = thaiEnglishQuestion();
  return [
    { id: 'a', mode: 'answerThis', smart: true, roots: siteRoot, text: Q_A, turns: turnsEndingWith(Q_A) },
    { id: 'b', mode: 'answerThis', smart: false, roots: siteRoot, text: Q_A, turns: turnsEndingWith(Q_A) },
    { id: 'c', mode: 'ask', smart: true, roots: siteRoot, text: Q_C, turns: turnsEndingWith(Q_C) },
    { id: 'd', mode: 'say', smart: true, roots: siteRoot, text: '', turns: CUT_TURNS },
    { id: 'e', mode: 'answerThis', smart: false, roots: () => [], text: Q_C, turns: turnsEndingWith(Q_C) },
    { id: 'f', mode: 'answerThis', smart: true, roots: siteRoot, text: fraudQ, turns: turnsEndingWith(fraudQ) },
    { id: 'g1_assist', mode: 'assist', smart: true, roots: siteRoot, text: '', turns: turnsEndingWith(Q_C) },
    { id: 'g2_recap', mode: 'recap', smart: true, roots: siteRoot, text: '', turns: turnsEndingWith(Q_C) },
    { id: 'g3_leetcode', mode: 'leetcode', smart: true, roots: siteRoot, text: '', turns: [] },
    {
      id: 'x_forced_wall', mode: 'ask', smart: true, roots: siteRoot, text: Q_C,
      turns: turnsEndingWith(Q_C), deepMs: 12000,
      note: 'FORCED: scenario c with the wall timeout cut from 35 s to 12 s, to show what the user sees'
    },
    {
      id: 'c2_live_roots', mode: 'ask', smart: true, roots: realRoots, text: Q_C,
      turns: null, note: 'typed ask on the real active round and the 5 real profile roots'
    },
    {
      id: 'h_live_state', mode: 'answerThis', smart: true, roots: realRoots, text: Q_A,
      turns: null, note: 'real active round and real profile roots, as the app runs today'
    }
  ];
}

// ---- runFeature replay -------------------------------------------------
async function runFeature(sc) {
  const rec = {
    id: sc.id, mode: sc.mode, smart: sc.smart, note: sc.note || '', ok: false, error: null,
    errorProps: null, seconds: 0, model: '', deep: false, rootCount: 0, triageMs: 0,
    toolCalls: [], toolResults: [], tokens: 0, firstTokenS: null, answerChars: 0, answer: '',
    systemChars: 0, userTurnChars: 0, chunksSelected: 0, retries: [], events: []
  };
  const t0 = Date.now();
  const sec = () => Number(((Date.now() - t0) / 1000).toFixed(2));
  let activeWs = wsStore.getActiveWorkspace();
  if (sc.turns) {
    // A new round per scenario, then push turns like main.js pushTranscript.
    wsStore.createRound(activeWs.id, 'repro-' + sc.id);
    activeWs = wsStore.getActiveWorkspace();
    for (const t of sc.turns) {
      wsStore.appendRoundEvent(activeWs.id, activeWs.activeRoundId, {
        type: 'transcript_turn', channel: t.channel, text: t.text, ts: Date.now()
      });
    }
  }
  const transcript = (sc.turns || []).map((t) => ({ ...t, ts: Date.now() }));
  const def = MODES[sc.mode];
  const settings = {
    ...store.getSettings(),
    smart: sc.smart,
    models: { ...store.getSettings().models }
  };
  try {
    const llm = createLLM(settings);
    rec.model = llm.model;
    if (!llm.ready) throw new Error(llm.configurationError || 'llm not ready');
    detectCategory(transcript);
    // Screen capture stub: the real one needs Electron desktopCapturer. In
    // main.js:915-929 a failed capture only sends a status and continues
    // with imageDataUrl = null, which is what this replays.
    const imageDataUrl = null;
    if (def.needsScreen) rec.events.push('screen capture skipped (needs Electron); image = null');
    if (def.transcriptRequired && transcript.length === 0) throw new Error('Nothing captured yet');

    const tTriage = Date.now();
    const activeRoundId = activeWs ? activeWs.activeRoundId : null;
    const roundProj = activeWs && activeRoundId
      ? wsStore.buildRoundProjection(activeWs.id, activeRoundId)
      : { transcript, rollingSummary: '', qaTurns: [] };
    const wsMemory = sc.mode !== 'leetcode' && activeWs && activeRoundId
      ? wsStore.workspaceMemoryBlock(activeWs.id, activeRoundId) : '';
    const fullProfile = profileStore.getProfile();
    const triageArgs = {
      mode: sc.mode,
      transcript: roundProj.transcript && roundProj.transcript.length ? roundProj.transcript : transcript,
      rollingSummary: roundProj.rollingSummary || '',
      userText: sc.text || '',
      workspace: activeWs,
      workspaceMemory: wsMemory,
      profile: fullProfile,
      qaTurns: roundProj.qaTurns || [],
      slides: [],
      aiRules: settings.aiRules || ''
    };
    const triaged = triageContext(triageArgs);
    const toolbox = createScopedToolbox(sc.roots());
    rec.rootCount = toolbox.roots.length;
    const isDeepMode = src('run-policy').shouldUseDeepPath({ mode: sc.mode, smart: !!settings.smart, hasRoots: toolbox.hasRoots });
    rec.deep = isDeepMode;
    let fallbackSystem = null;
    let fallbackTurns = null;
    if (isDeepMode) {
      const expanded = triageContext({ ...triageArgs, topK: 10, p1BudgetChars: 6500 });
      fallbackSystem = expanded.systemPrompt;
      fallbackTurns = expanded.conversationTurns;
    }
    rec.triageMs = Date.now() - tTriage;
    rec.systemChars = triaged.systemPrompt.length;
    rec.userTurnChars = triaged.conversationTurns.map((t) => t.text.length).reduce((a, b) => a + b, 0);
    rec.chunksSelected = triaged.matchedChunks.length;

    const guard = giveUpTimer(STREAM_INACTIVITY_MS, 'the model stopped responding (timed out). Please try again.');
    const cancel = new AbortController();
    const requestSignal = AbortSignal.any([guard.signal, cancel.signal]);
    let settled = false;
    const rearm = guard.rearm;
    let answer = '';
    try {
      answer = await Promise.race([
        llm.stream({
          system: triaged.systemPrompt,
          turns: triaged.conversationTurns,
          imageDataUrl,
          onToken: () => {
            if (settled) return;
            rec.tokens += 1;
            if (rec.firstTokenS === null) rec.firstTokenS = sec();
            rearm();
          },
          onActivity: () => { if (!settled) rearm(); },
          signal: guard.signal,
          ...(isDeepMode
            ? {
                signal: requestSignal,
                tools: TOOL_DEFINITIONS,
                maxToolRounds: MAX_TOOL_ROUNDS,
                deepTimeoutMs: sc.deepMs || DEEP_TIMEOUT_MS,
                fallbackSystem,
                fallbackTurns,
                onToolCall: (info) => {
                  rearm();
                  rec.toolCalls.push({ s: sec(), name: info.name, round: info.round, args: scrub(JSON.stringify(info.args)) });
                },
                executeTool: async (name, toolArgs) => {
                  const tt = Date.now();
                  const res = await toolbox.executeTool(name, toolArgs);
                  rec.toolResults.push({
                    name, ms: Date.now() - tt, isError: !!(res && res.isError),
                    chars: String((res && res.content) || '').length, summary: scrub(res && res.summary)
                  });
                  return res;
                }
              }
            : { signal: requestSignal }),
          onRetry: (r) => rec.retries.push(`${r.from} -> ${r.to} finish=${r.finishReason}`)
        }),
        guard.expired
      ]);
    } finally {
      settled = true;
      guard.clear();
    }
    rec.ok = true;
    rec.answer = scrub(answer);
    rec.answerChars = answer.length;
  } catch (e) {
    rec.error = scrub(e && e.message ? e.message : String(e));
    rec.errorProps = {
      name: e && e.name, status: e && e.status, code: e && e.code,
      toolRound: e && e.toolRound, emptyAnswer: !!(e && e.emptyAnswer),
      finishReason: (e && e.finishReason) || null, stopKind: (e && e.stopKind) || null,
      ownKeyFailed: !!(e && e.ownKeyFailed), retryFailed: (e && e.retryFailed) || null,
      stack: scrub((e && e.stack ? e.stack : '').split('\n').slice(0, 5).join(' | '))
    };
  }
  rec.seconds = sec();
  return rec;
}

function summarize(r) {
  const tail = r.ok
    ? `answer=${r.answerChars}ch firstToken=${r.firstTokenS}s`
    : `ERROR="${r.error}" props=${JSON.stringify({ ...r.errorProps, stack: undefined })}`;
  return `[${r.id}] ${r.ok ? 'ok' : 'ERR'} ${r.seconds}s mode=${r.mode} smart=${r.smart} model=${r.model} ` +
    `deep=${r.deep} roots=${r.rootCount} triage=${r.triageMs}ms tools=${r.toolCalls.length} ` +
    `sys=${r.systemChars}ch ${tail}`;
}

(async () => {
  const onlyArg = process.argv.indexOf('--only');
  const only = onlyArg > -1 ? process.argv[onlyArg + 1].split(',') : null;
  const repArg = process.argv.indexOf('--repeat');
  const repeat = repArg > -1 ? Number(process.argv[repArg + 1]) : 1;
  const out = [];
  for (let i = 0; i < repeat; i++) {
    for (const sc of scenarios()) {
      if (only && !only.includes(sc.id)) continue;
      const r = await runFeature(sc);
      r.run = i + 1;
      out.push(r);
      console.log(summarize(r));
      fs.writeFileSync(RESULTS, JSON.stringify(out, null, 2));
    }
  }
  console.log('details: ' + RESULTS);
})();
