// Sets up pue for the Smart Store Planner architect review.
// Run with pue closed: the app keeps settings in memory and writes them
// on quit, which would overwrite these changes.
//   node scripts/arch-review/setup/apply.cjs
// Safe to run again: it reuses the workspace and re-attaches the files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { createWorkspaceStore } = require('../../../src/workspace-store');

const USER_DATA = path.join(os.homedir(), 'Library', 'Application Support', 'pue');
const SETTINGS = path.join(USER_DATA, 'pue-data.json');
const HERE = __dirname;
const REPO = path.resolve(HERE, '../../..');
const COMPANY = 'CJ Express AI CoE';
const ROLE = 'Enterprise Architect review: CJ Smart Store Planner';
const ROUND_NAME = 'Architect review 2026-11-26';
const ATTACH = [
  path.join(REPO, 'deck-context.md'),
  path.join(REPO, 'slide-script.md'),
  '/Users/saris.kia.adm/orca/new-site-planner/docs/ai-clinic/1. Architect Review/service-architecture.html',
  '/Users/saris.kia.adm/orca/new-site-planner'
];
const AI_RULES_MAX_CHARS = 2000;

function pueIsRunning() {
  try {
    execSync('pgrep -f "pue.app/Contents/MacOS/pue|electron \\."', { stdio: 'ignore' });
    return true;
  } catch (_) {
    return false;
  }
}

function backupOnce(file) {
  const bak = `${file}.pre-arch-review.bak`;
  if (fs.existsSync(file) && !fs.existsSync(bak)) fs.copyFileSync(file, bak);
  return bak;
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

async function main() {
  if (pueIsRunning()) throw new Error('pue is running. Quit it (Cmd+Shift+X), then run again.');
  for (const p of ATTACH) if (!fs.existsSync(p)) throw new Error(`Missing: ${p}`);

  const rules = fs.readFileSync(path.join(HERE, 'ai-rules.txt'), 'utf8').trim();
  if ([...rules].length > AI_RULES_MAX_CHARS) throw new Error('AI rules longer than 2000 chars');
  const notes = fs.readFileSync(path.join(HERE, 'notes.txt'), 'utf8').trim();

  console.log('backup:', backupOnce(SETTINGS));
  console.log('backup:', backupOnce(path.join(USER_DATA, 'workspaces', 'index.json')));

  const settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
  settings.aiRules = rules;
  writeJsonAtomic(SETTINGS, settings);
  console.log(`aiRules: ${[...rules].length} chars, smart=${settings.smart}`);

  const store = createWorkspaceStore(() => USER_DATA, { debounceMs: 0 });
  const found = store.listWorkspaces().items.find((w) => w.company === COMPANY && w.role === ROLE);
  const wsId = found ? found.id : store.createWorkspace({ company: COMPANY, role: ROLE, notes }).id;
  store.updateWorkspace(wsId, { notes });
  store.setActiveWorkspace(wsId);

  for (const p of ATTACH) {
    const rec = await store.attachWorkspaceFile(wsId, p, 'jd');
    const chunks = Array.isArray(rec && rec.chunks) ? rec.chunks.length : 0;
    console.log(`attached: ${path.basename(p)} status=${rec && rec.status} chunks=${chunks} ${rec && rec.error ? 'error=' + rec.error : ''}`);
  }

  const ws = store.getWorkspace(wsId);
  const round = (ws.rounds || []).find((r) => r.name === ROUND_NAME) || store.createRound(wsId, ROUND_NAME);
  store.setActiveRound(wsId, round.id);
  store.flushAll();

  const summary = store.getWorkspaceSummary(wsId);
  console.log(`workspace: ${summary.id} active=${store.listWorkspaces().activeWorkspaceId === wsId}`);
  console.log(`round: ${round.id} active=${summary.activeRoundId === round.id}`);
  console.log(`notes: ${summary.notes.length} chars`);
  console.log('deep path roots:', JSON.stringify(store.allowedRootEntriesForWorkspace(wsId)));
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
