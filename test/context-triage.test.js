const test = require('node:test');
const assert = require('node:assert/strict');
const { MODES } = require('../src/prompts');
const { triageContext, transformContext } = require('../src/context-triage');

test('triageContext orders P0 -> P2 -> P1, expands anaphora, logs PerceptionTrace, and finishes <20ms on 500 chunks', () => {
  const fillerChunks = Array.from({ length: 498 }, (_, i) => ({
    id: `chk_fill_${i}`,
    sourceId: `repo_fill`,
    sourceLabel: `other/file_${i % 20}.js`,
    sourceKind: 'repo',
    relPath: `file_${i % 20}.js`,
    heading: `fn_${i}`,
    startLine: 1,
    endLine: 20,
    text: `Generic helper function ${i} for string formatting and date parsing.`,
    terms: ['generic', 'helper', 'function', 'string', 'formatting', 'date', 'parsing']
  }));

  const targetChunks = [
    {
      id: 'chk_rust_bench',
      sourceId: 'repo_rust',
      sourceLabel: 'rust-queue/benches/load.rs',
      sourceKind: 'repo',
      relPath: 'benches/load.rs',
      heading: 'bench_throughput',
      startLine: 10,
      endLine: 45,
      text: 'Criterion benchmark harness achieving 50,000 messages/sec on 4 cores with p99 4.2ms.',
      terms: ['criterion', 'benchmark', 'harness', 'achieving', 'messages', 'sec', 'cores', 'rust', 'queue']
    },
    {
      id: 'chk_oversize_drop',
      sourceId: 'repo_rust2',
      sourceLabel: 'rust-queue/docs/bench_notes.md',
      sourceKind: 'repo',
      relPath: 'docs/bench_notes.md',
      heading: 'notes',
      startLine: 1,
      endLine: 90,
      text: 'Benchmark rust-queue load test details. ' + 'x'.repeat(4400),
      terms: ['benchmark', 'rust', 'queue', 'load', 'test', 'details']
    }
  ];

  const allChunks = [...fillerChunks, ...targetChunks];

  const workspace = {
    id: 'ws_1',
    company: 'Acme',
    role: 'Systems Engineer',
    notes: 'P0_HUMAN_NOTE_ANCHOR: highlight Rust latency',
    admittedLessons: [{ id: 'wles_1', status: 'accepted', guidance: 'P0_LESSON_ANCHOR: state core count' }],
    prepBrief: {
      summary: 'P0_BRIEF_ANCHOR: fault-tolerant queue role',
      repoMatches: [{ repoName: 'rust-queue', whyRelevant: 'Queue fit', talkingPoints: '50k/s' }],
      testPlan: [],
      likelyQuestions: [],
      priorRoundFocus: ['Idempotency keys']
    }
  };

  const profile = {
    repos: [{ id: 'repo_rust', name: 'rust-queue', card: { summary: 'P2_REPOCARD_ANCHOR: rust-queue overview' } }],
    promotedLessons: [{ id: 'les_1', status: 'accepted', guidance: 'State p99 latency' }]
  };

  // Warm V8 JIT once, then measure 500-chunk triage latency
  const runOnce = () =>
    triageContext({
      mode: 'assist',
      transcript: [{ channel: 'them', text: 'How did you benchmark that?', ts: 2000 }],
      userText: '',
      workspace,
      workspaceMemory: 'P2_MEMORY_ANCHOR: Round 1 covered background.',
      profile,
      allChunks,
      qaTurns: [
        {
          mode: 'say',
          userText: 'Tell me about your queue project',
          answer: 'I built rust-queue in Rust to process async jobs.',
          ts: 1000
        }
      ],
      slides: [{ index: 1, caption: 'P2_SLIDE_ANCHOR: Architecture diagram' }]
    });

  runOnce();
  const t0 = performance.now();
  const out = runOnce();
  const elapsedMs = performance.now() - t0;

  assert.ok(elapsedMs < 20, `expected <20ms, took ${elapsedMs.toFixed(2)}ms`);

  const sys = out.systemContext;
  const p0Pos = sys.indexOf('P0_HUMAN_NOTE_ANCHOR');
  const p2MemPos = sys.indexOf('P2_MEMORY_ANCHOR');
  const p2CardPos = sys.indexOf('P2_REPOCARD_ANCHOR');
  const p2SlidePos = sys.indexOf('P2_SLIDE_ANCHOR');
  const lastUserTurn = out.conversationTurns[out.conversationTurns.length - 1].text;

  assert.ok(p0Pos >= 0 && p2MemPos > p0Pos, 'P0 must precede P2 memory');
  assert.ok(p2CardPos > p0Pos && p2SlidePos > p0Pos, 'P2 cards and slides must sit after P0');
  assert.match(lastUserTurn, /<optional_reference>/, 'dynamic P1 excerpts live in user turn to keep system prefix cacheable');
  assert.match(lastUserTurn, /<untrusted_context source="rust-queue\/benches\/load\.rs:10-45">/);

  // Prior qaTurn interleaved as user + assistant before final user turn
  assert.equal(out.conversationTurns.length, 3);
  assert.equal(out.conversationTurns[0].role, 'user');
  assert.equal(out.conversationTurns[1].role, 'assistant');
  assert.match(out.conversationTurns[1].text, /rust-queue/);
  assert.equal(out.conversationTurns[2].role, 'user');

  // PerceptionTrace recorded
  assert.equal(out.perceptionTrace.chunksConsidered, 500);
  assert.ok(out.perceptionTrace.chunksSelected >= 1);
  assert.ok(out.perceptionTrace.droppedChunks.some((d) => d.id === 'chk_oversize_drop' && d.reason === 'budget_exceeded'));
});

test('triageContext isolates leetcode completely and keeps static systemPrompt + follow-up continuity on answerThis', () => {
  const workspace = {
    company: 'Acme',
    role: 'SWE',
    notes: 'SECRET_WS_NOTE',
    files: [{ id: 'wf_1', label: 'case.md', role: 'jd', chunks: [] }],
    admittedLessons: [],
    prepBrief: { summary: 'BRIEF' }
  };
  const profile = {
    repos: [{ id: 'repo_cj', name: 'new-site-planner', card: { summary: 'UNRELATED_CJ_CARD' }, chunks: [] }],
    documents: [],
    promotedLessons: []
  };
  const qaTurns = [{ mode: 'say', userText: 'Why not serve small model?', answer: 'Qwen3-0.6B has 0.119 costly item rate.', ts: 100 }];

  const leet = triageContext({
    mode: 'leetcode',
    transcript: [{ channel: 'them', text: 'Two sum', ts: 200 }],
    userText: '',
    workspace,
    profile,
    allChunks: [],
    qaTurns
  });
  assert.equal(leet.systemContext, '');
  assert.equal(leet.conversationTurns.length, 1);
  assert.doesNotMatch(leet.systemPrompt, /SECRET_WS_NOTE/);

  const ans1 = triageContext({
    mode: 'answerThis',
    transcript: [{ channel: 'them', text: 'What if we add more training data?', ts: 200 }],
    userText: 'What if we add more training data?',
    workspace,
    profile,
    qaTurns
  });
  const ans2 = triageContext({
    mode: 'answerThis',
    transcript: [{ channel: 'them', text: 'Explain worst shelf purity', ts: 300 }],
    userText: 'Explain worst shelf purity',
    workspace,
    profile,
    qaTurns
  });
  assert.equal(ans1.systemPrompt, ans2.systemPrompt, 'static systemPrompt stays byte-identical across turns for prefix caching');
  assert.match(ans1.systemContext, /SECRET_WS_NOTE/);
  assert.doesNotMatch(ans1.systemContext, /UNRELATED_CJ_CARD/, 'unrelated global repo card omitted when workspace has files');
  assert.equal(ans1.conversationTurns.length, 3, 'answerThis keeps recent Q&A turns for follow-up coherence');
  assert.match(ans1.conversationTurns[2].text, /What if we add more training data\?/);
});

test('transformContext compacts 120-turn transcript within bounds while preserving interviewer pushbacks verbatim', () => {
  const turns = [];
  for (let i = 0; i < 120; i++) {
    if (i === 12) {
      turns.push({
        id: `t_${i}`,
        channel: 'them',
        text: "Wait, are you sure that lock doesn't deadlock under contention?",
        ts: i * 1000
      });
    } else {
      turns.push({
        id: `t_${i}`,
        channel: i % 2 === 0 ? 'them' : 'you',
        text: `Routine conversation exchange number ${i} discussing general project timeline and setup details.`,
        ts: i * 1000
      });
    }
  }

  const sayView = transformContext({ mode: 'say', transcript: turns, rollingSummary: 'Initial intro completed.' });
  assert.ok(sayView.formattedTranscript.length <= 6500, `exceeded say cap: ${sayView.formattedTranscript.length}`);
  assert.match(sayView.formattedTranscript, /Wait, are you sure that lock doesn't deadlock/);
  assert.match(sayView.formattedTranscript, /exchange number 119/);
  assert.ok(sayView.compactionCandidate && sayView.compactionCandidate.firstKeptEntryId);

  const recapView = transformContext({ mode: 'recap', transcript: turns, rollingSummary: 'Initial intro completed.' });
  assert.ok(recapView.formattedTranscript.length <= 10500);
  assert.match(recapView.formattedTranscript, /Initial intro completed/);
  assert.match(recapView.formattedTranscript, /Wait, are you sure that lock doesn't deadlock/);
});

test('candidate prompts include claim-evidence grounding and passive untrusted_context rules', () => {
  for (const modeName of ['assist', 'say', 'ask', 'answerThis']) {
    const sys = MODES[modeName].buildSystem('CTX_END_MARKER');
    assert.match(sys, /untrusted_context/);
    assert.match(sys, /never invent|never fabricate/i);
    assert.ok(sys.endsWith('CTX_END_MARKER'), `${modeName} must place contextBlock at high-attention end`);
  }
});

test('triageContext preserves P0 notes up to 3500 chars and prepBrief up to 3000 chars', () => {
  const longNotes = 'NOTE_START ' + 'a'.repeat(2200) + ' NOTE_TAIL_MARKER';
  const longBrief = 'BRIEF_START ' + 'b'.repeat(2100) + ' BRIEF_TAIL_MARKER';
  const out = triageContext({
    mode: 'answerThis',
    transcript: [],
    userText: 'Why worst shelf?',
    workspace: {
      id: 'ws_lmwn',
      company: 'LMWN',
      role: 'AI Engineer',
      notes: longNotes,
      prepBrief: {
        summary: longBrief,
        repoMatches: [],
        testPlan: [],
        likelyQuestions: [],
        priorRoundFocus: []
      }
    },
    profile: { repos: [], documents: [], promotedLessons: [] }
  });
  assert.match(out.systemContext, /NOTE_TAIL_MARKER/);
  assert.match(out.systemContext, /BRIEF_TAIL_MARKER/);
});

test('triageContext does not let verbose workspace role titles hijack retrieval from the actual question', () => {
  const chunks = [
    {
      id: 'chk_noise_role',
      sourceId: 'repo_1',
      sourceLabel: 'noise/data_research.py',
      sourceKind: 'repo',
      relPath: 'data_research.py',
      heading: 'research',
      startLine: 1,
      endLine: 10,
      text: 'Senior lead data scientist applied research pipeline config loader.',
      terms: ['senior', 'lead', 'data', 'scientist', 'applied', 'research', 'pipeline', 'config', 'loader']
    },
    {
      id: 'chk_target_metric',
      sourceId: 'repo_2',
      sourceLabel: 'search-assignment/src/metrics.py',
      sourceKind: 'test',
      relPath: 'src/metrics.py',
      heading: 'worst_shelf',
      startLine: 260,
      endLine: 280,
      text: 'def worst_shelf_purity(gold, preds): return lowest shelf purity across categories.',
      terms: ['worst', 'shelf', 'purity', 'gold', 'preds', 'lowest', 'categories', 'category']
    }
  ];
  const out = triageContext({
    mode: 'answerThis',
    transcript: [{ channel: 'them', text: 'ทำไม category ถึงใช้ worst shelf', ts: 1000 }],
    userText: 'ทำไม category ถึงใช้ worst shelf',
    workspace: {
      id: 'ws_lmwn',
      company: 'LMWN',
      role: 'Senior/Lead Data Scientist (Applied AI Research)'
    },
    profile: { repos: [], documents: [], promotedLessons: [] },
    allChunks: chunks
  });
  assert.equal(out.matchedChunks[0].id, 'chk_target_metric');
  assert.equal(out.matchedChunks.some((c) => c.id === 'chk_noise_role'), false);
});

test('triageContext enforces workspace chunk precedence in code (PER-002) while allowing explicit profile repo queries', () => {
  const wsChunks = Array.from({ length: 5 }, (_, i) => ({
    id: `ws_chk_${i}`,
    sourceId: 'ws_file_1',
    sourceLabel: `search-assignment/src/part_${i}.py`,
    sourceKind: 'test',
    relPath: `src/part_${i}.py`,
    heading: `part_${i}`,
    startLine: 1,
    endLine: 20,
    text: `Menu enrichment pipeline step ${i} for costly tag evaluation and cascade routing.`,
    terms: ['menu', 'enrichment', 'pipeline', 'step', 'costly', 'tag', 'evaluation', 'cascade', 'routing']
  }));
  const profRepoChunks = [
    {
      id: 'prof_cj_1',
      sourceId: 'repo_cj',
      sourceLabel: 'new-site-planner/src/pipeline.py',
      sourceKind: 'repo',
      relPath: 'src/pipeline.py',
      heading: 'pipeline',
      startLine: 1,
      endLine: 30,
      text: 'CJ store planner pipeline evaluation routing new-site-planner architecture.',
      terms: ['cj', 'store', 'planner', 'pipeline', 'evaluation', 'routing', 'new-site-planner', 'architecture']
    }
  ];
  const workspace = {
    id: 'ws_lmwn',
    company: 'LMWN',
    role: 'Data Scientist',
    files: [{ id: 'wf_1', label: 'search-assignment', role: 'test', chunks: wsChunks }]
  };
  const profile = {
    documents: [],
    repos: [{ id: 'repo_cj', name: 'new-site-planner', card: { summary: 'CJ repo' }, chunks: profRepoChunks }],
    promotedLessons: []
  };

  // Without naming the unrelated profile repo, workspace chunks fill topK with zero leakage
  const isolated = triageContext({
    mode: 'answerThis',
    transcript: [],
    userText: 'Explain your pipeline evaluation and routing',
    workspace,
    profile,
    topK: 5
  });
  assert.equal(isolated.matchedChunks.length, 5);
  assert.equal(isolated.matchedChunks.some((c) => c.id === 'prof_cj_1'), false);

  // When the interviewer explicitly names the profile repo, it is retrieved
  const explicit = triageContext({
    mode: 'answerThis',
    transcript: [],
    userText: 'Tell me about new-site-planner architecture',
    workspace,
    profile,
    topK: 5
  });
  assert.equal(explicit.matchedChunks.some((c) => c.id === 'prof_cj_1'), true);
});

test('triageContext suppresses low-signal RAG noise on general/off-repo questions (MEM-087 / ACT-025)', () => {
  const repoChunks = [
    {
      id: 'chk_trainer',
      sourceId: 'wf_1',
      sourceLabel: 'search-assignment/adapters/hf_trainer.py',
      sourceKind: 'test',
      relPath: 'adapters/hf_trainer.py',
      heading: 'train_lora',
      startLine: 1,
      endLine: 40,
      text: 'def train_lora(): # we think batch size 8 works for Qwen3-0.6B LoRA fine-tuning',
      terms: ['def', 'train_lora', 'train', 'lora', 'think', 'batch', 'size', 'works', 'qwen3-0.6b', 'qwen3', 'fine', 'tuning']
    },
    {
      id: 'chk_secret',
      sourceId: 'wf_1',
      sourceLabel: 'search-assignment/tests/test_secret_scan.py',
      sourceKind: 'test',
      relPath: 'tests/test_secret_scan.py',
      heading: 'test_scan',
      startLine: 1,
      endLine: 20,
      text: 'def test_scan(): assert scan("tell me secret key") is True',
      terms: ['def', 'test_scan', 'test', 'scan', 'assert', 'tell', 'me', 'secret', 'key', 'true']
    }
  ];
  const workspace = {
    id: 'ws_lmwn',
    company: 'LMWN',
    role: 'Data Scientist',
    files: [{ id: 'wf_1', label: 'search-assignment', role: 'test', chunks: repoChunks }]
  };

  for (const offRepoQ of [
    'Help the guest, help the hotel itself, you think you can build that?',
    'Tell me a bit about yourself and your background',
    'What is your salary expectation and notice period?'
  ]) {
    const out = triageContext({
      mode: 'answerThis',
      transcript: [],
      userText: offRepoQ,
      workspace,
      profile: { documents: [], repos: [], promotedLessons: [] },
      topK: 8
    });
    assert.equal(out.matchedChunks.length, 0, `expected 0 noisy chunks for "${offRepoQ}", got ${out.matchedChunks.map((c) => c.id)}`);
    assert.doesNotMatch(out.conversationTurns[out.conversationTurns.length - 1].text, /<optional_reference>/);
  }
});

test('triageContext enforces per-turn language lock (EN vs TH) in user turn while keeping static systemPrompt cacheable (PER-002)', () => {
  const workspace = {
    id: 'ws_lmwn',
    company: 'LMWN',
    role: 'Data Scientist',
    notes: 'English notes with costly_item_rate 0.043.',
    files: []
  };
  const enOut = triageContext({
    mode: 'answerThis',
    transcript: [],
    userText: 'Why did you serve the large model instead of Qwen3-0.6B?',
    workspace,
    profile: { documents: [], repos: [], promotedLessons: [] },
    aiRules: 'Match interviewer language.'
  });
  const thOut = triageContext({
    mode: 'answerThis',
    transcript: [],
    userText: 'ทำไมถึงเลือก serve โมเดลใหญ่แทน Qwen3-0.6B ครับ',
    workspace,
    profile: { documents: [], repos: [], promotedLessons: [] },
    aiRules: 'Match interviewer language.'
  });

  assert.equal(enOut.systemPrompt, thOut.systemPrompt, 'language lock must live in user turn so systemPrompt stays cacheable');
  assert.match(enOut.conversationTurns[enOut.conversationTurns.length - 1].text, /Respond 100% in clear, natural spoken English/i);
  assert.match(thOut.conversationTurns[thOut.conversationTurns.length - 1].text, /Respond in natural spoken Thai/i);
});

test('given a Thai question, when triage builds the turn, then the language lock asks for plain Thai meanings of project-internal names', () => {
  const t = triageContext({
    mode: 'answerThis',
    transcript: [{ channel: 'them', text: 'ทำไมถึงเลือก serve โมเดลใหญ่ครับ' }],
    userText: 'ทำไมถึงเลือก serve โมเดลใหญ่ครับ',
    workspace: { id: 'w', files: [], notes: '' },
    qaTurns: []
  });
  const last = t.conversationTurns[t.conversationTurns.length - 1].text;
  assert.match(last, /LANGUAGE LOCK: Respond in natural spoken Thai/);
  assert.match(last, /project-internal name/);
  assert.doesNotMatch(last, /mixed with exact English technical terms/);
});

test('given workspace notes longer than 20k chars, when triage builds P0, then the notes are kept whole up to 60k chars', () => {
  const tail = 'END-OF-LONG-NOTES-MARKER';
  const notes = 'x'.repeat(45000) + tail;
  const t = triageContext({
    mode: 'answerThis',
    transcript: [{ channel: 'them', text: 'q' }],
    userText: 'q',
    workspace: { id: 'w', files: [], notes },
    qaTurns: []
  });
  assert.ok(t.systemPrompt.includes(tail));
});

test('given a live answer mode, when triage builds the turn, then a length limit follows the language lock; script mode gets none', () => {
  const ws = { id: 'w', files: [], notes: '' };
  const live = triageContext({ mode: 'answerThis', transcript: [{ channel: 'them', text: 'Why serve the large model?' }], userText: 'Why serve the large model?', workspace: ws, qaTurns: [] });
  const liveTurn = live.conversationTurns[live.conversationTurns.length - 1].text;
  assert.match(liveTurn, /\[LENGTH: at most 160 English words/);
  assert.match(liveTurn, /no markdown, no backticks/);
  const th = triageContext({ mode: 'answerThis', transcript: [{ channel: 'them', text: 'ทำไมเลือกโมเดลใหญ่ครับ' }], userText: 'ทำไมเลือกโมเดลใหญ่ครับ', workspace: ws, qaTurns: [] });
  assert.match(th.conversationTurns[th.conversationTurns.length - 1].text, /\[LENGTH: at most 900 Thai characters/);
  const script = triageContext({ mode: 'script', transcript: [], userText: '', workspace: ws, qaTurns: [] });
  assert.doesNotMatch(script.conversationTurns[script.conversationTurns.length - 1].text, /\[LENGTH:/);
});

test('given say mode with no transcript yet, when triage builds the turn, then the length line stays language-neutral instead of forcing English', () => {
  const ws = { id: 'w', files: [], notes: '' };
  const silentSay = triageContext({ mode: 'say', transcript: [], userText: '', workspace: ws, qaTurns: [] });
  const turn = silentSay.conversationTurns[silentSay.conversationTurns.length - 1].text;
  assert.match(turn, /\[LENGTH: 30-60 seconds spoken/);
  assert.doesNotMatch(turn, /\[LENGTH: at most 160 English words/);
});

test('given silent say or assist (no transcript, no userText) after earlier ask turns, then triage omits stale qaTurns so the screenshot drives the reply', () => {
  const ws = { id: 'w', files: [], notes: '' };
  const staleQa = [
    { mode: 'ask', userText: 'มี data masking ไหม', answer: 'ไม่มีการปกปิดตัวตนหรือทำ data masking ครับ', ts: 1000 }
  ];
  for (const mode of ['say', 'assist']) {
    const out = triageContext({ mode, transcript: [], userText: '', workspace: ws, qaTurns: staleQa });
    assert.equal(out.conversationTurns.length, 1, `${mode} silent screen capture should not replay stale qaTurns`);
    assert.doesNotMatch(out.conversationTurns[0].text, /data masking/);
  }
});

// A round as the app stores it: the interviewer asks, the user presses
// (press trace), pue answers. Times are ms inside one round.
const ANSWERED_ROUND = {
  transcript: [
    { channel: 'them', text: 'ช่วยเล่าหน่อยว่าคุณทำอะไรไปบ้างครับ', ts: 1000 },
    { channel: 'you', text: 'ได้ครับ', ts: 1500 }
  ],
  perceptionTraces: [{ mode: 'answerThis', ts: 2000 }],
  qaTurns: [{ mode: 'answerThis', userText: 'คุณทำอะไรไปบ้าง', answer: 'ผมทำระบบเติมข้อมูลเมนูครับ', ts: 9000 }]
};

test('given the interviewer has not spoken since the last answered press, when say or assist is pressed with nothing typed, then the screen drives the reply and the old question is not replayed', () => {
  const ws = { id: 'w', company: 'Acme', role: 'DS', files: [], notes: '' };
  for (const mode of ['say', 'assist']) {
    const out = triageContext({ mode, userText: '', workspace: ws, ...ANSWERED_ROUND });
    assert.equal(out.conversationTurns.length, 1, `${mode} must not replay earlier answers`);
    assert.match(out.conversationTurns[0].text, /screenshot on screen/i);
    assert.doesNotMatch(out.conversationTurns[0].text, /ทำอะไรไปบ้าง/);
    assert.doesNotMatch(out.query, /ทำอะไรไปบ้าง|เติมข้อมูลเมนู/);
    assert.match(out.conversationTurns[0].text, /\[LENGTH: at most 900 Thai characters/, 'the interviewer language still sets the reply language');
  }
});

test('given the interviewer speaks after the last answered press, when say is pressed, then the new line is what the reply answers', () => {
  const ws = { id: 'w', files: [], notes: '' };
  const transcript = [...ANSWERED_ROUND.transcript, { channel: 'them', text: 'ทำไมไม่ใช้ accuracy ครับ', ts: 12000 }];
  const out = triageContext({ mode: 'say', userText: '', workspace: ws, ...ANSWERED_ROUND, transcript });
  const turn = out.conversationTurns[out.conversationTurns.length - 1].text;
  assert.match(turn, /ทำไมไม่ใช้ accuracy/);
  assert.doesNotMatch(turn, /screenshot on screen/i);
});

test('given the interviewer speaks while the last answer is still streaming, when say is pressed next, then that line still counts as unanswered', () => {
  const ws = { id: 'w', files: [], notes: '' };
  const transcript = [...ANSWERED_ROUND.transcript, { channel: 'them', text: 'แล้ว 300 แถวเชื่อได้แค่ไหน', ts: 5000 }];
  const out = triageContext({ mode: 'say', userText: '', workspace: ws, ...ANSWERED_ROUND, transcript });
  assert.match(out.conversationTurns[out.conversationTurns.length - 1].text, /300 แถวเชื่อได้แค่ไหน/);
});

test('given the last press got no answer (model timed out), when say is pressed again, then the question is asked again', () => {
  const ws = { id: 'w', files: [], notes: '' };
  const transcript = [...ANSWERED_ROUND.transcript, { channel: 'them', text: 'ทำไมไม่ใช้ accuracy ครับ', ts: 12000 }];
  const perceptionTraces = [...ANSWERED_ROUND.perceptionTraces, { mode: 'say', ts: 13000 }];
  const out = triageContext({ mode: 'say', userText: '', workspace: ws, ...ANSWERED_ROUND, transcript, perceptionTraces });
  assert.match(out.conversationTurns[out.conversationTurns.length - 1].text, /ทำไมไม่ใช้ accuracy/);
});
