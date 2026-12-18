// Diagnoses the empty answers on cut-off questions. Calls Anthropic with
// the same system prompt and max_tokens as run.cjs, tools off, and prints
// stop_reason and block types. Run: node diag.cjs
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Anthropic = require(path.resolve(__dirname, '../../../node_modules/@anthropic-ai/sdk'));
const { triageContext } = require(path.resolve(__dirname, '../../../src/context-triage'));
const s = JSON.parse(fs.readFileSync(path.join(os.homedir(), 'Library/Application Support/pue/pue-data.json'), 'utf8'));
const results = require('./results.json').results;
const rules = fs.readFileSync(path.join(__dirname, 'run.cjs'), 'utf8').match(/const AI_RULES = `([^`]*)`/)[1];
(async () => {
  const client = new (Anthropic.default || Anthropic)({ apiKey: s.apiKeys.anthropic });
  for (const idx of [1, 4]) {
    const q = results[idx].question;
    const t = triageContext({ mode: 'answerThis', transcript: [{ channel: 'them', text: q }], userText: q, aiRules: rules });
    const r = await client.messages.create({ model: s.models.anthropic.smart, max_tokens: 1400,
      system: t.systemPrompt, messages: [{ role: 'user', content: t.conversationTurns[0].text }] });
    console.log('Q' + (idx + 1), 'stop=', r.stop_reason, 'blocks=', r.content.map((b) => b.type).join(','),
      'out_tokens=', r.usage.output_tokens);
    console.log((r.content.find((b) => b.type === 'text') || {}).text || '(no text)');
  }
})().catch((e) => console.error('FAILED', String(e.message).replace(s.apiKeys.anthropic, '[key]')));
