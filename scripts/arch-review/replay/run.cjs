// Replays architect questions through the same path as runFeature mode
// "answerThis" with smart=true (main.js:893). Run: node run.cjs
// Keys are read from the settings file in memory only. They are never
// printed or written. The settings file is never changed.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PUE = path.resolve(__dirname, '..', '..', '..');
const { createLLM } = require(path.join(PUE, 'src/llm'));
const { giveUpTimer } = require(path.join(PUE, 'src/give-up'));
const { triageContext } = require(path.join(PUE, 'src/context-triage'));
const { TOOL_DEFINITIONS, createScopedToolbox } = require(path.join(PUE, 'src/repo-tools'));
const { chunkText } = require(path.join(PUE, 'src/repo-indexer'));
const { MAX_AI_RULES_CHARS } = require(path.join(PUE, 'src/profile-context'));

const SETTINGS_FILE = path.join(os.homedir(), 'Library/Application Support/pue/pue-data.json');
const REPO = '/Users/saris.kia.adm/orca/new-site-planner';
const DIAGRAM = path.join(REPO, 'docs/ai-clinic/1. Architect Review/service-architecture.html');
const OUT = path.join(__dirname, 'results.json');
const STREAM_INACTIVITY_MS = 25000; // same as main.js:157

const AI_RULES = `Architect review mode. I own the system under review. I am not a job candidate. Answer only the latest question from the architect. Give 3 or 4 bullets. Each bullet has at most 20 words. Write in the Thai-English mix the room speaks: Thai sentences with English technical terms. Each bullet names a real service, component, data store or file from the attached repo or architecture diagram. The last bullet starts with 'จุดอ่อน:' and states the honest weak spot or trade-off and its mitigation. If the question is unclear or cut off, the first bullet starts with 'ขอเช็คคำถาม:' and restates the most likely question. Never invent a component that the evidence does not show; write 'ยังไม่มีใน design' instead. No intro and no paragraph.`;

// Two questions (cut: true) stop mid-sentence like real STT.
const QUESTIONS = [
  { cut: false, q: 'คือผมดูใน diagram นะครับ traffic มันเข้ามาจาก Istio แล้วผ่าน oauth2-proxy แล้วค่อยไป nginx ที่ site-planner-web แล้วค่อยไป Express ที่ site-planner-server อีกทีนึง ทีนี้ผมสงสัยว่าทำไมต้องมี nginx คั่นอยู่ ทำไมไม่ให้ Istio route เข้า server ตรงๆ เลย แล้วถ้า X-SP-Proxy-Secret หลุด หรือ nginx ตัวนี้ตาย จะเกิดอะไรขึ้นกับ /api ครับ' },
  { cut: true, q: 'แล้วเรื่อง Entra id_token นะครับ ใน server มัน verify RS256 ผ่าน JWKS อีกรอบ ทั้งที่ oauth2-proxy ก็ verify ไปแล้ว อันนี้ซ้ำซ้อนมั้ย แล้วถ้า login.microsoftonline.com ล่มชั่วคราว JWKS cache ของ' },
  { cut: false, q: 'ผมสงสัยเรื่อง snapshot_blob_chunks ที่เก็บเป็น BYTEA ทีละ 1 MiB ใน Cloud SQL เลย ทำไมไม่เก็บ PDF กับ PNG ที่ export ไว้บน GCS bucket แล้วเก็บแค่ path ใน database เหมือนที่ทีมอื่นทำ แล้วตอน Cloud SQL backup หรือ restore ขนาด database มันจะบวมแค่ไหนครับ' },
  { cut: false, q: 'เรื่อง background worker นะครับ ที่เป็น PROCESS_ROLE=both ใช้ worker_threads อยู่ใน pod เดียวกับ API ถ้า scale server เป็น 3 pod แล้วมี job recheck กับ mail พร้อมกัน มันจะ pick job ซ้ำกันมั้ย แล้ว advisory lock ที่เห็นใน diagram มันป้องกันอะไรกันแน่ครับ' },
  { cut: true, q: 'ถ้า HPA ของ server ขยายไปถึง 3 pod แล้ว connection pool ของแต่ละ pod รวมกัน pool budget 39 ต่อ 50 ที่เขียนไว้ มันคำนวณมาจากอะไรครับ แล้วถ้าอนาคตอยากเพิ่ม pod ที่ 4 เพราะ' },
  { cut: false, q: 'ขอถามเรื่อง security นิดนึงนะครับ ฟีเจอร์ override ที่ต้องมีคนที่สองมา approve เนี่ย ถ้า Staff Admin คนเดียวกันสร้างเองแล้ว approve เองได้มั้ย แล้ว audit_logs ที่ให้แค่ SELECT กับ INSERT มันกัน tamper ได้จริงแค่ไหน ถ้า DBA เข้าไปแก้ตรงๆ ล่ะ' },
  { cut: false, q: 'เรื่อง why-not นะครับ ทำไมเลือก Node 22 CommonJS กับ classic browser scripts 32 ไฟล์ ไม่ใช้ React หรือ Next.js กับ bundler ไปเลย ในมุมของ maintainability กับ supply chain ถ้าทีมอื่นต้องมารับช่วงต่อ มันไม่ยากกว่าเหรอครับ แล้ว fabric กับ jspdf ที่โหลดฝั่ง browser ใครเป็นคน patch' },
  { cut: false, q: 'ตอน deploy ผ่าน ArgoCD มี PreSync job รัน app/db/migrate.sh ใช่มั้ยครับ ถ้า migration 004 ที่เพิ่ม CHECK แล้วไปชนข้อมูลเดิมจนเฟลกลางทาง pod เก่ายังรันอยู่มั้ย แล้ว rollback ยังไง ส่วน _PREVIOUS keys สำหรับ 0-downtime มันเกี่ยวกับ migration ด้วยหรือเปล่า' }
];

// Names a reader would call a real part. Each one is verified by grep at
// run time before it counts.
const COMPONENT_TERMS = [
  'oauth2-proxy', 'nginx', 'site-planner-web', 'site-planner-server', 'X-SP-Proxy-Secret',
  'X-Accel', 'JWKS', 'Cloud SQL', 'snapshot_blob_chunks', 'audit_logs', 'site_plans', 'overrides',
  'worker_threads', 'SKIP LOCKED', 'advisory lock', 'PROCESS_ROLE', 'Vault', 'ExternalSecrets',
  'ArgoCD', 'PreSync', 'migrate.sh', 'plan-checks.js', 'Longdo', 'Istio', 'Entra', 'HPA',
  'router/app.js', 'ports.js', 'adapters', 'SnapshotStore', 'PlanCursor', 'CSRF', 'smtp', 'SMTP',
  '_PREVIOUS', 'fabric', 'jspdf', 'Express', 'Cloud Logging', 'express.json'
];

function diagramText() {
  const raw = fs.readFileSync(DIAGRAM, 'utf8');
  const noCode = raw.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  const text = noCode.replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
  return text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

function loadSettings() {
  const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  const settings = { ...s, smart: true, aiRules: AI_RULES.slice(0, MAX_AI_RULES_CHARS) };
  return settings;
}

function scrub(text, settings) {
  let out = String(text || '');
  for (const k of Object.values(settings.apiKeys || {})) {
    if (k && String(k).length > 8) out = out.split(String(k)).join('[key]');
  }
  return out;
}

function grepOk(term, diagram) {
  if (diagram.toLowerCase().includes(term.toLowerCase())) return true;
  try {
    execFileSync('grep', ['-rIliF', '--exclude-dir=node_modules', '--exclude-dir=.git',
      '--exclude=pi-session-*', '--', term, REPO], { stdio: 'pipe' });
    return true;
  } catch (_) {
    return false;
  }
}

function bullets(answer) {
  return answer.split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l) => /^([-*•]|\d+[.)])\s*/.test(l))
    .map((l) => l.replace(/^([-*•]|\d+[.)])\s*/, '').replace(/^\*\*|\*\*$/g, '').trim());
}

const THAI = /[฀-๿]/;
const seg = new Intl.Segmenter('th', { granularity: 'word' });
function wordCount(s) {
  let n = 0;
  for (const p of seg.segment(s)) if (p.isWordLike) n++;
  return n;
}

function score(item, answer, errored, verified) {
  const bs = bullets(answer);
  const lines = answer.split('\n').map((l) => l.trim()).filter(Boolean);
  const mix = bs.length > 0 && bs.every((b) => THAI.test(b) && /[A-Za-z]{3,}/.test(b));
  const names = verified.filter((t) => answer.toLowerCase().includes(t.toLowerCase()));
  const last = bs[bs.length - 1] || '';
  return {
    errored,
    bulletCount: bs.length,
    nonBulletLines: lines.length - bs.length,
    thaiEnglishMix: mix,
    namesRealComponent: names.length > 0,
    matchedTerms: names,
    hasWeakSpot: /^จุดอ่อน/.test(last),
    anyBulletWeakSpot: bs.some((b) => /^จุดอ่อน/.test(b)),
    maxBulletWords: bs.reduce((m, b) => Math.max(m, wordCount(b)), 0),
    firstBulletCheck: /^ขอเช็คคำถาม/.test(bs[0] || ''),
    expectCheck: item.cut
  };
}

async function main() {
  const settings = loadSettings();
  const llm = createLLM(settings);
  if (!llm.ready) throw new Error('LLM not ready: ' + scrub(llm.configurationError, settings));
  const diagram = diagramText();
  const verified = COMPONENT_TERMS.filter((t) => grepOk(t, diagram));
  const workspace = {
    id: 'replay', company: '', role: '', notes: '',
    files: [{
      id: 'diagram', path: DIAGRAM, label: 'service-architecture.html', isDirectory: false,
      chunks: chunkText(diagram, { sourceId: 'diagram', sourceLabel: 'service-architecture.html',
        sourceKind: 'workspace', relPath: 'service-architecture.html' })
    }]
  };
  const toolbox = createScopedToolbox([{ name: 'new-site-planner', path: fs.realpathSync(REPO) }]);
  const isDeepMode = !!settings.smart && toolbox.hasRoots;
  const results = [];
  const promptChecks = [];

  for (const item of QUESTIONS) {
    const transcript = [{ channel: 'them', text: item.q }];
    const base = {
      mode: 'answerThis', transcript, rollingSummary: '', userText: item.q, workspace,
      workspaceMemory: '', profile: null, qaTurns: [], slides: [], aiRules: settings.aiRules
    };
    const triaged = triageContext(base);
    const expanded = triageContext({ ...base, topK: 10, p1BudgetChars: 6500 });
    promptChecks.push({
      rulesInPrompt: triaged.systemPrompt.includes(settings.aiRules),
      diagramChunksInPrompt: triaged.matchedChunks.length,
      systemChars: triaged.systemPrompt.length,
      hasEnglishOnlyRule: /Always respond in clear, natural English/.test(triaged.systemPrompt),
      hasSentenceRule: /2.5 sentences/.test(triaged.systemPrompt)
    });
    const guard = giveUpTimer(STREAM_INACTIVITY_MS, 'the model stopped responding (timed out).');
    const t0 = Date.now();
    let answer = '';
    let errorMessage = '';
    let tools = 0;
    try {
      answer = await Promise.race([
        llm.stream({
          system: triaged.systemPrompt, turns: triaged.conversationTurns, imageDataUrl: null,
          onToken: () => guard.rearm(), onActivity: () => guard.rearm(), signal: guard.signal,
          ...(isDeepMode ? {
            tools: TOOL_DEFINITIONS, maxToolRounds: 4, deepTimeoutMs: 35000,
            fallbackSystem: expanded.systemPrompt, fallbackTurns: expanded.conversationTurns,
            onToolCall: () => { guard.rearm(); tools++; },
            executeTool: (n, a) => toolbox.executeTool(n, a)
          } : {}),
          onRetry: () => {}
        }),
        guard.expired
      ]);
    } catch (e) {
      errorMessage = scrub(e && e.message ? e.message : e, settings);
    } finally {
      guard.clear();
    }
    const seconds = Number(((Date.now() - t0) / 1000).toFixed(1));
    const sc = score(item, answer || '', !!errorMessage || !answer.trim(), verified);
    const row = { question: item.q, cut: item.cut, seconds, toolCalls: tools, errorMessage, answer, ...sc };
    results.push(row);
    console.log(`Q${results.length} ${seconds}s tools=${tools} err=${row.errored} bullets=${sc.bulletCount} mix=${sc.thaiEnglishMix} comp=${sc.namesRealComponent} weak=${sc.hasWeakSpot} maxW=${sc.maxBulletWords}`);
  }
  fs.writeFileSync(OUT, JSON.stringify({ isDeepMode, verifiedTerms: verified, promptChecks, results }, null, 2));
  console.log('wrote', OUT);
}

main().catch((e) => { console.error('FAILED:', e && e.message); process.exit(1); });
