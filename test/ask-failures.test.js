const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let anthropicRequests = [];
let anthropicStream = null;

const origLoad = Module._load;
Module._load = function stubAnthropic(req, parent, isMain) {
  if (req === '@anthropic-ai/sdk') {
    return class FakeAnthropic {
      constructor() {
        this.messages = {
          create: async (body, opts) => {
            anthropicRequests.push({ body, opts });
            return anthropicStream(body, opts);
          }
        };
      }
    };
  }
  return origLoad.call(this, req, parent, isMain);
};
test.after(() => { Module._load = origLoad; });

const { createLLM } = require('../src/llm');
const { TOOL_DEFINITIONS } = require('../src/repo-tools');
const { shouldUseDeepPath, describeRunError, resolveEffectiveAiRules, resolveTriageOptions, resolveToolLoopPolicy, PI_TOOL_POLICY } = require('../src/run-policy');
const { MODES } = require('../src/prompts');

test.beforeEach(() => { anthropicRequests = []; });

const smartAnthropic = () => createLLM({
  provider: 'anthropic',
  smart: true,
  apiKeys: { anthropic: 'sk-ant-test' },
  models: { anthropic: { fast: '', smart: 'claude-opus-5-5' } }
});

const deepParams = (extra = {}) => ({
  system: 's',
  turns: [{ role: 'user', text: 'q' }],
  tools: TOOL_DEFINITIONS,
  executeTool: async () => ({ content: '' }),
  onToken: () => {},
  ...extra
});

test('given a deep run whose stream ends empty after the wall timer fires, when it ends, then the error names the timeout and not "empty answer"', async () => {
  // The SDK ends the stream quietly when the request is aborted.
  anthropicStream = (_body, opts) => (async function* idle() {
    await new Promise((resolve) => opts.signal.addEventListener('abort', resolve, { once: true }));
  })();
  await assert.rejects(
    smartAnthropic().stream(deepParams({ deepTimeoutMs: 30 })),
    (err) => {
      assert.match(err.message, /timed out/i);
      assert.doesNotMatch(err.message, /empty answer/i);
      assert.equal(err.timedOut, true);
      return true;
    }
  );
});

test('given a user cancel during a deep run, when the stream ends empty, then the error is not shown as a timeout', async () => {
  const user = new AbortController();
  anthropicStream = () => (async function* idle() {
    user.abort(new Error('Lookup cancelled.'));
  })();
  await assert.rejects(
    smartAnthropic().stream(deepParams({ signal: user.signal })),
    (err) => !err.timedOut
  );
});

test('given smart anthropic with thinking, when a tool round is sent, then max_tokens leaves room for thinking on top of the 1400 answer cap', async () => {
  anthropicStream = () => (async function* done() {
    yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } };
    yield { type: 'message_delta', delta: { stop_reason: 'end_turn' } };
    yield { type: 'message_stop' };
  })();
  await smartAnthropic().stream(deepParams());
  assert.ok(anthropicRequests[0].body.max_tokens >= 1400 + 1500, String(anthropicRequests[0].body.max_tokens));
});

test('given roots attached, when mode is answerThis, say, or assist, then Pi-Hybrid bounded tools are available (max 5 rounds, 60s) while recap/leetcode stay tool-free', () => {
  for (const m of ['answerThis', 'say', 'assist']) {
    assert.equal(shouldUseDeepPath({ mode: m, smart: false, hasRoots: true }), true, `${m} fast`);
    assert.equal(shouldUseDeepPath({ mode: m, smart: true, hasRoots: true }), true, `${m} smart`);
    assert.deepEqual(resolveToolLoopPolicy({ mode: m }), { maxToolRounds: 5, deepTimeoutMs: 60000 });
  }
  assert.deepEqual(resolveToolLoopPolicy({ mode: 'ask' }), { maxToolRounds: 5, deepTimeoutMs: 60000 });
  assert.equal(shouldUseDeepPath({ mode: 'recap', smart: true, hasRoots: true }), false);
  assert.equal(shouldUseDeepPath({ mode: 'leetcode', smart: true, hasRoots: true }), false);
});

test('given roots attached, when mode is typed ask, then the deep path runs', () => {
  assert.equal(shouldUseDeepPath({ mode: 'ask', smart: false, hasRoots: true }), true);
  assert.equal(shouldUseDeepPath({ mode: 'ask', smart: true, hasRoots: true }), true);
});

test('given workspace aiRules set, when resolveEffectiveAiRules runs, then workspace rules override global rules', () => {
  assert.equal(resolveEffectiveAiRules({ aiRules: '  LMWN Thai prescreen  ' }, 'Global CJ rules'), 'LMWN Thai prescreen');
  assert.equal(resolveEffectiveAiRules({ aiRules: '   ' }, 'Global CJ rules'), 'Global CJ rules');
  assert.equal(resolveEffectiveAiRules(null, 'Global CJ rules'), 'Global CJ rules');
});

test('given live voice modes, when resolveTriageOptions runs, then Pi/Claude-Code input budgets apply', () => {
  assert.deepEqual(resolveTriageOptions({ mode: 'answerThis', isDeepMode: true }), { topK: 12, p1BudgetChars: 20000 });
  assert.deepEqual(resolveTriageOptions({ mode: 'say', isDeepMode: true }), { topK: 12, p1BudgetChars: 20000 });
  assert.deepEqual(resolveTriageOptions({ mode: 'assist', isDeepMode: true }), { topK: 12, p1BudgetChars: 20000 });
  assert.deepEqual(resolveTriageOptions({ mode: 'ask', isDeepMode: true }), { topK: 10, p1BudgetChars: 16000 });
});

test('given no roots, when mode is say or ask, then the deep path does not run', () => {
  assert.equal(shouldUseDeepPath({ mode: 'say', smart: false, hasRoots: false }), false);
  assert.equal(shouldUseDeepPath({ mode: 'ask', smart: true, hasRoots: false }), false);
});

test('given an empty-answer error, when the renderer message is built, then it names the model and the stop kind', () => {
  const err = Object.assign(new Error('The model sent back an empty answer. Ask again.'), {
    emptyAnswer: true,
    stopKind: 'incomplete'
  });
  const msg = describeRunError(err, { provider: 'anthropic', model: 'claude-opus-5-5' });
  assert.match(msg, /^The model sent back an empty answer\. Ask again\./);
  assert.match(msg, /claude-opus-5-5/);
  assert.match(msg, /incomplete/);
});

test('given a timeout error, when the renderer message is built, then it names the model once', () => {
  const err = Object.assign(new Error('Deep repository lookup timed out after 35 s. Please try again.'), { timedOut: true });
  const msg = describeRunError(err, { provider: 'anthropic', model: 'claude-opus-5-5' });
  assert.match(msg, /timed out after 35 s/);
  assert.equal(msg.split('claude-opus-5-5').length - 1, 1);
});

test('given a message that already names the model, when it is built, then the model is not added again', () => {
  const err = new Error('Anthropic model "claude-x" is unavailable (404).');
  assert.equal(describeRunError(err, { provider: 'anthropic', model: 'claude-x' }), err.message);
});

test('given the answerThis prompt, then it tells the model what to do when the repos hold no evidence', () => {
  const system = MODES.answerThis.buildSystem(null);
  assert.match(system, /no placeholder/i);
  assert.match(system, /another project/i);
});

test('given user rules that set a language, then the English-only default yields to them', () => {
  const system = MODES.answerThis.buildSystem(null, 'Answer in Thai.');
  assert.match(system, /unless the user explicitly asks for it or the user rules below set another language/);
});

test('given the answerThis/say/ask/assist prompts, then they enforce Question-First answering over optional reference excerpts', () => {
  for (const mode of ['answerThis', 'say', 'ask', 'assist']) {
    const system = MODES[mode].buildSystem(null);
    assert.match(system, /answer the exact question asked first/i, `${mode} must state Question-First rule`);
    assert.match(system, /ignore.*unrelated|do not directly answer/i, `${mode} must allow ignoring unrelated excerpts`);
  }
});

test('given Anthropic single-stream call, when system prompt is provided, then it attaches ephemeral cache_control (RUN-015)', async () => {
  anthropicStream = () => (async function* done() {
    yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } };
    yield { type: 'message_delta', delta: { stop_reason: 'end_turn' } };
    yield { type: 'message_stop' };
  })();
  await smartAnthropic().stream({
    system: 'Static LMWN brief',
    turns: [{ role: 'user', text: 'Why worst shelf?' }],
    onToken: () => {}
  });
  assert.ok(Array.isArray(anthropicRequests[0].body.system), 'Anthropic system should be content block array for prompt caching');
  assert.deepEqual(anthropicRequests[0].body.system[0], {
    type: 'text',
    text: 'Static LMWN brief',
    cache_control: { type: 'ephemeral' }
  });
});

test('given the tool policy, then it forbids tool-call or XML tags in the spoken answer', () => {
  assert.match(PI_TOOL_POLICY, /Do not include internal or system XML tags in your response/);
});
