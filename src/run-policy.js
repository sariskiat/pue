// Pure rules that runFeature in main.js applies. They live here so a test can
// check them without starting Electron.

// Pi/Claude-Code Hybrid Policy:
// - `recap` (transcript-only summary) and `leetcode` (isolated coding) stay single-stream (0 tools).
// - Live answer modes (`answerThis`, `say`, `assist`) get bounded workspace-scoped read-only tools
//   (max 3 rounds, 18s) paired with PI_TOOL_POLICY so P0/general/slide questions answer in 0 tools
//   while RAG-miss code questions verify exact constants/seeds/logic from disk instead of fabricating.
// - Typed `ask` gets full deep inspection (max 4 rounds, 35s).
function shouldUseDeepPath({ mode, hasRoots }) {
  if (!hasRoots) return false;
  return mode === 'ask' || mode === 'answerThis' || mode === 'say' || mode === 'assist';
}

function resolveToolLoopPolicy({ mode }) {
  if (mode === 'answerThis' || mode === 'say' || mode === 'assist') {
    return { maxToolRounds: 5, deepTimeoutMs: 60000 };
  }
  return { maxToolRounds: 5, deepTimeoutMs: 60000 };
}

const PI_TOOL_POLICY =
  '\n\nTool Use Policy (Pi / Claude Code speed + accuracy rule):\n' +
  '• Answer IMMEDIATELY with ZERO tool calls ONLY if Workspace Notes, Prep Brief, or <optional_reference> already explicitly contain every exact fact/number/symbol needed, or if the question is purely general/conceptual.\n' +
  '• Whenever the question asks to walk through / trace / explain a file or function line-by-line ("ไล่โค้ด", "เปิดไฟล์", "walk me through the code"), you MUST call read_file DIRECTLY on the full target file (startLine=1, endLine=200; and if truncated past line 200, call read_file for startLine=201, endLine=400 too!) BEFORE answering. Do NOT waste rounds grepping when you know the path, and NEVER rely on BM25 chunks or memory for line numbers, variable names, default values, or return statements.\n' +
  '• Quote ONLY exact line numbers, symbols, APIs, and control flow literally present in the read_file output — NEVER substitute textbook assumptions (e.g. q_proj/v_proj, torch.fp16, os.fsync, errors="replace", yield).\n' +
  '• When you use a tool, you may say a brief sentence first. If no tool can express what the user asked for, say so instead of guessing. Do not include internal or system XML tags in your response.';

// Per-workspace AI rules override global rules so prompts never bleed across
// companies or interview loops.
function resolveEffectiveAiRules(workspace, globalRules) {
  if (workspace && typeof workspace.aiRules === 'string' && workspace.aiRules.trim()) {
    return workspace.aiRules.trim();
  }
  return typeof globalRules === 'string' ? globalRules : '';
}

// Live modes pack generous Pi/Claude-Code context up front so most questions
// resolve with 0 tool calls and zero artificial truncation.
function resolveTriageOptions({ mode }) {
  if (mode === 'script') {
    return { topK: 24, p1BudgetChars: 24000 };
  }
  if (mode === 'answerThis' || mode === 'say' || mode === 'assist') {
    return { topK: 12, p1BudgetChars: 20000 };
  }
  return { topK: 10, p1BudgetChars: 16000 };
}

// The text the renderer shows for a failed run. It names the model so a
// failure can be told apart from another, and the stop kind of an empty answer.
function describeRunError(error, { provider, model }) {
  const message = error && error.message ? error.message : String(error);
  const parts = [];
  if (model && !message.includes(model)) parts.push(`${provider || 'provider'} ${model}`);
  if (error && error.stopKind && !message.includes(error.stopKind)) parts.push(`stop: ${error.stopKind}`);
  return parts.length ? `${message} (${parts.join(', ')})` : message;
}

module.exports = {
  shouldUseDeepPath,
  resolveToolLoopPolicy,
  PI_TOOL_POLICY,
  resolveEffectiveAiRules,
  resolveTriageOptions,
  describeRunError
};
