const { detectCategory } = require('./interview-context');
const { scoreChunks } = require('./repo-indexer');
const { wrapUntrustedChunk } = require('./prep-brief');
const { MODES } = require('./prompts');

const PUSHBACK_RE =
  /\b(wait|are you sure|not quite|disagree|why didn't|why not|but what if|deadlock|bottleneck|doesn't that|actually|missing|push back)\b/i;

function clip(text, limit) {
  if (!text) return '';
  const str = String(text).trim();
  if (str.length <= limit) return str;
  return str.slice(0, Math.max(0, limit - 3)).trimEnd() + '...';
}

function isPushbackTurn(turn) {
  return Boolean(turn && turn.channel === 'them' && PUSHBACK_RE.test(turn.text || ''));
}

// Bound live transcript size while keeping recent exchanges and interviewer pushbacks verbatim.
function transformContext({ mode = 'say', transcript = [], rollingSummary = '', maxChars: maxCharsOverride } = {}) {
  const isRecap = mode === 'recap';
  const maxTurns = isRecap ? 80 : 40;
  const maxChars = Number.isFinite(maxCharsOverride) && maxCharsOverride > 0 ? maxCharsOverride : (isRecap ? 10000 : 6000);

  if (!Array.isArray(transcript) || transcript.length === 0) {
    return {
      formattedTranscript: rollingSummary ? `[Earlier summary: ${clip(rollingSummary, 1000)}]` : '',
      keptTurns: [],
      compactionCandidate: null
    };
  }

  const tail = transcript.slice(-maxTurns);
  const overflow = transcript.length > maxTurns ? transcript.slice(0, transcript.length - maxTurns) : [];

  const preservedPushbacks = overflow.filter(isPushbackTurn).slice(-4);
  let overflowNote = '';
  if (overflow.length > 0) {
    const sampleTopics = overflow
      .filter((t) => t.channel === 'them')
      .slice(-4)
      .map((t) => clip(t.text, 90));
    overflowNote = sampleTopics.length
      ? `Compacted ${overflow.length} earlier turns. Earlier questions: ${sampleTopics.join(' | ')}`
      : `Compacted ${overflow.length} earlier turns.`;
  }

  const summaryParts = [rollingSummary ? clip(rollingSummary, 900) : '', overflowNote].filter(Boolean);
  const summaryHeader = summaryParts.length ? `[Earlier conversation summary: ${summaryParts.join(' ')}]\n` : '';
  const pushbackHeader = preservedPushbacks.length
    ? `[Key earlier interviewer pushbacks]\n${preservedPushbacks.map((t) => `Them: ${clip(t.text, 220)}`).join('\n')}\n`
    : '';

  const tailLines = [];
  let usedChars = summaryHeader.length + pushbackHeader.length;
  for (let i = tail.length - 1; i >= 0; i--) {
    const t = tail[i];
    const line = `${t.channel === 'them' ? 'Them' : 'You'}: ${clip(t.text, 400)}`;
    if (tailLines.length > 0 && usedChars + line.length + 1 > maxChars) break;
    tailLines.unshift(line);
    usedChars += line.length + 1;
  }

  let compactionCandidate = null;
  if (overflow.length > 0 && tail.length > 0 && tail[0].id) {
    const pushbackSummary = preservedPushbacks.length
      ? ` Key pushbacks: ${preservedPushbacks.map((t) => clip(t.text, 180)).join(' | ')}`
      : '';
    compactionCandidate = {
      firstKeptEntryId: tail[0].id,
      summary: (summaryParts.join(' ') + pushbackSummary).trim()
    };
  }

  return {
    formattedTranscript: (summaryHeader + pushbackHeader + tailLines.join('\n')).trim(),
    keptTurns: tail,
    compactionCandidate
  };
}

function buildPrepBriefSection(prepBrief) {
  if (!prepBrief) return '';
  const lines = [];
  if (prepBrief.summary) lines.push(`Role Brief: ${prepBrief.summary}`);
  if (Array.isArray(prepBrief.repoMatches) && prepBrief.repoMatches.length) {
    const matches = prepBrief.repoMatches
      .slice(0, 6)
      .map((m) => `- ${m.repoName}: ${m.whyRelevant}${m.talkingPoints ? ` (${m.talkingPoints})` : ''}`);
    lines.push(`Matched Projects:\n${matches.join('\n')}`);
  }
  if (Array.isArray(prepBrief.testPlan) && prepBrief.testPlan.length) {
    lines.push(`Test Focus:\n${prepBrief.testPlan.slice(0, 5).map((t) => `- ${t}`).join('\n')}`);
  }
  if (Array.isArray(prepBrief.likelyQuestions) && prepBrief.likelyQuestions.length) {
    lines.push(`Likely Questions:\n${prepBrief.likelyQuestions.slice(0, 5).map((q) => `- ${q}`).join('\n')}`);
  }
  if (Array.isArray(prepBrief.priorRoundFocus) && prepBrief.priorRoundFocus.length) {
    lines.push(`Repair From Earlier Rounds:\n${prepBrief.priorRoundFocus.slice(0, 8).map((f) => `- ${f}`).join('\n')}`);
  }
  return clip(lines.join('\n'), 12000);
}

// Expand anaphoric follow-ups ("how did you test that?") with prior Q&A subject terms.
// Keep workspace role titles out of the query when real speech/text exists so verbose
// job titles ("Senior/Lead Data Scientist (Applied AI Research)") never hijack BM25.
function buildRetrievalQuery({ mode = 'say', transcript = [], userText = '', workspace = {}, qaTurns = [] }) {
  if (mode === 'script') {
    return 'Spoken Walkthrough 10-Minute Opening Script 0:00 1:30 opening summary code walkthrough';
  }
  const trimmedUser = String(userText || '').trim();
  const recentThem = transcript
    .filter((t) => t.channel === 'them')
    .slice(-3)
    .map((t) => t.text || '')
    .join(' ')
    .trim();
  const lastQa = Array.isArray(qaTurns) && qaTurns.length ? qaTurns[qaTurns.length - 1] : null;
  const lastQaHint = lastQa ? `${lastQa.userText || ''} ${(lastQa.answer || '').slice(0, 160)}` : '';

  if (mode === 'answerThis' && trimmedUser) {
    return (trimmedUser.length < 40 && lastQaHint ? `${trimmedUser} ${lastQaHint}` : trimmedUser).trim();
  }
  // Silent screen-capture triggers (say/assist with no transcript and no typed question)
  // are presenting the current slide on screen — never let a prior Ask turn hijack retrieval.
  if ((mode === 'say' || mode === 'assist') && !recentThem && !trimmedUser) {
    return [workspace.company || '', workspace.role || ''].filter(Boolean).join(' ').trim();
  }
  const primary = [recentThem, trimmedUser, lastQaHint].filter(Boolean).join(' ').trim();
  if (primary) return primary;
  return [workspace.company || '', workspace.role || ''].filter(Boolean).join(' ').trim();
}

// A say/assist press with nothing typed answers the interviewer only
// when they spoke after the press that produced the last answer. A
// line that was already answered, even days ago in the same round,
// must not pull the reply back to it: the screen is the subject then.
// The press time (not the answer time) is the boundary, so a line
// spoken while the answer was streaming still counts as unanswered.
function isScreenPress({ mode, userText = '', transcript = [], qaTurns = [], perceptionTraces = [] }) {
  if ((mode !== 'say' && mode !== 'assist') || String(userText || '').trim()) return false;
  const themTurns = (Array.isArray(transcript) ? transcript : []).filter((t) => t && t.channel === 'them');
  const lastAnswer = Array.isArray(qaTurns) && qaTurns.length ? qaTurns[qaTurns.length - 1] : null;
  if (!lastAnswer) return themTurns.length === 0;
  const press = (Array.isArray(perceptionTraces) ? perceptionTraces : []).filter((p) => p && p.ts <= lastAnswer.ts).pop();
  const answeredThrough = press ? press.ts : lastAnswer.ts;
  return themTurns.every((t) => t.ts <= answeredThrough);
}

function buildQaHistoryTurns(qaTurns = [], maxPairs = 12, maxChars = 24000) {
  if (!Array.isArray(qaTurns) || !qaTurns.length) return [];
  const slice = qaTurns.slice(-maxPairs);
  const pairs = [];
  let used = 0;

  for (let i = slice.length - 1; i >= 0; i--) {
    const q = slice[i];
    if (!q || !q.answer) continue;
    const uText = clip(q.userText || `[${q.mode || 'assist'} request]`, 1500);
    const aText = clip(q.answer, 4000);
    const cost = uText.length + aText.length;
    if (pairs.length > 0 && used + cost > maxChars) break;
    pairs.unshift(
      { role: 'user', text: uText },
      { role: 'assistant', text: aText }
    );
    used += cost;
  }
  return pairs;
}

// Detect whether the active interviewer question is Thai/code-switched or pure English
// so language matching is enforced in code on every turn (PER-002) without mutating systemPrompt.
function detectQuestionLanguage(text) {
  const str = String(text || '').trim();
  if (!str) return null;
  // Strip short quoted Thai dish names inside an otherwise pure-English question
  const withoutQuotedThai = str.replace(/["'“”‘’][^"'“”‘’]{1,30}["'“”‘’]/g, '');
  const thaiChars = (withoutQuotedThai.match(/[\u0E00-\u0E7F]/g) || []).length;
  const latinChars = (withoutQuotedThai.match(/[A-Za-z]/g) || []).length;
  if (thaiChars >= 4) return 'th';
  if (latinChars >= 8 && thaiChars === 0) return 'en';
  return thaiChars > 0 ? 'th' : 'en';
}

// A live answer is read aloud while the candidate talks: about 60 seconds.
// The limit sits last in the turn, where the model follows it best.
const LIVE_ANSWER_MODES = new Set(['answerThis', 'say', 'assist']);

function buildLengthLine(lang) {
  const form = 'Plain spoken sentences: no markdown, no backticks, no bullet list.';
  if (lang === 'th') return `[LENGTH: at most 900 Thai characters. Cut details and numbers, never the direct answer. ${form}]`;
  if (lang === 'en') return `[LENGTH: at most 160 English words. Cut details and numbers, never the direct answer. ${form}]`;
  return `[LENGTH: 30-60 seconds spoken (at most 900 Thai characters or 160 English words). Cut details and numbers, never the direct answer. ${form}]`;
}

// Workspace notes sit in the cached prefix, so a whole prep file fits
// without a per-turn cost; 60k chars is about 20k tokens.
const P0_NOTES_MAX_CHARS = 60000;

function buildLanguageLockLine(lang) {
  if (lang === 'en') {
    return '[LANGUAGE LOCK: The interviewer asked in English. Respond 100% in clear, natural spoken English. Zero Thai prose (quote a Thai dish name only if strictly necessary).]';
  }
  if (lang === 'th') {
    return '[LANGUAGE LOCK: Respond in natural spoken Thai. Common English tech words (model, tag, fine-tune) may stay in English, ' +
      'but say each project-internal name in plain Thai, or explain it in plain Thai in the same sentence ' +
      '(male voice: ผม / ครับ, never ฉัน / ค่ะ).]';
  }
  return '';
}

// Assemble U-shaped 4-tier context (P0 start -> P2 middle -> P1 end) and PerceptionTrace.
function triageContext({
  mode = 'say',
  transcript = [],
  rollingSummary = '',
  userText = '',
  workspace = null,
  workspaceMemory = '',
  profile = null,
  allChunks = null,
  qaTurns = [],
  perceptionTraces = [],
  slides = [],
  aiRules = '',
  topK = 5,
  p1BudgetChars = 4500
}) {
  const def = MODES[mode] || MODES.assist;

  if (mode === 'leetcode') {
    const systemPrompt = def.buildSystem('', aiRules);
    return {
      category: 'technical',
      systemContext: '',
      systemPrompt,
      conversationTurns: [{ role: 'user', text: def.build({}) }],
      matchedChunks: [],
      compactionCandidate: null,
      perceptionTrace: {
        mode,
        chunksConsidered: 0,
        chunksSelected: 0,
        droppedChunks: [],
        selectivity: 0
      }
    };
  }

  const category = detectCategory(transcript);
  const ws = workspace || {};
  const prof = profile || {};

  // P0 Critical (Static High-Attention Start — stays byte-identical across turns for prefix caching)
  const p0Blocks = [];
  const roleHeaderLines = [];
  if (ws.company || ws.role) {
    roleHeaderLines.push(`Active Job Workspace: ${[ws.company, ws.role].filter(Boolean).join(' - ')}`);
  }
  if (ws.notes && ws.notes.trim()) {
    roleHeaderLines.push(`Candidate Workspace Notes:\n${ws.notes.trim()}`);
  }
  if (roleHeaderLines.length) p0Blocks.push(clip(roleHeaderLines.join('\n'), P0_NOTES_MAX_CHARS));

  const briefBlock = buildPrepBriefSection(ws.prepBrief);
  if (briefBlock) p0Blocks.push(briefBlock);

  const wsLessons = (ws.admittedLessons || []).filter((l) => l.status === 'accepted').map((l) => `- [Job] ${l.guidance}`);
  const globalLessons = (prof.promotedLessons || []).filter((l) => l.status === 'accepted').map((l) => `- [Global] ${l.guidance}`);
  const combinedLessons = [...wsLessons, ...globalLessons];
  if (combinedLessons.length) {
    p0Blocks.push(clip(`Approved Coaching Lessons:\n${combinedLessons.join('\n')}`, 4000));
  }

  // P2 Supporting (Static Middle Zone — omit unrelated global repo cards when workspace owns its own files)
  const p2Blocks = [];
  if (workspaceMemory && workspaceMemory.trim()) {
    p2Blocks.push(clip(workspaceMemory.trim(), 6000));
  }
  const hasWorkspaceFiles = Array.isArray(ws.files) && ws.files.length > 0;
  if (!hasWorkspaceFiles && Array.isArray(prof.repos) && prof.repos.length) {
    const cards = prof.repos
      .slice(0, 8)
      .map((r) => (r.card && r.card.summary ? r.card.summary : `${r.name}: ${r.rootPath || ''}`));
    p2Blocks.push(
      wrapUntrustedChunk({
        sourceLabel: 'repo_directory',
        text: clip(cards.join('\n---\n'), 1400)
      })
    );
  }
  if (def.needsScreen && Array.isArray(slides) && slides.length) {
    const slideText = slides
      .slice(-4)
      .map((s, idx) => `Slide ${s.index || idx + 1}: ${s.caption || ''}`)
      .join('\n');
    if (slideText.trim()) {
      p2Blocks.push(wrapUntrustedChunk({ sourceLabel: 'screen_slides', text: clip(slideText, 750) }));
    }
  }

function collectScriptWalkthroughChunks(workspace, preferredLang = 'th', maxChars = 24000) {
  const files = Array.isArray(workspace?.files) ? workspace.files : [];
  for (const f of files) {
    const chunks = Array.isArray(f?.chunks) ? f.chunks : [];
    if (!chunks.length) continue;
    const startIdx = chunks.findIndex((c) => /Spoken Walkthrough|10-Minute Opening Script/i.test(String(c?.text || '')));
    if (startIdx < 0) continue;
    const thStart = chunks.findIndex((c, i) => i >= startIdx && /แบ่งเป็น\s*6\s*ช่วง|ขอเล่าภาพรวมทั้งหมด/.test(String(c?.text || '')));
    const enStart = chunks.findIndex((c, i) => i >= startIdx && /I'll walk through the whole arc|Bottom line upfront:/i.test(String(c?.text || '')));
    let from = startIdx;
    let to = Math.min(chunks.length, startIdx + 24);
    if (preferredLang === 'en' && enStart >= 0) {
      from = enStart;
      to = Math.min(chunks.length, enStart + 24);
    } else if (preferredLang !== 'en' && thStart >= 0) {
      from = thStart;
      to = enStart > thStart ? enStart : Math.min(chunks.length, thStart + 24);
    }
    const picked = [];
    let used = 0;
    for (let i = from; i < to; i++) {
      const c = chunks[i];
      const text = String(c?.text || '');
      if (used + text.length > maxChars && picked.length > 0) break;
      picked.push({
        ...c,
        sourceLabel: c.sourceLabel || f.label || f.path || 'script',
        mtimeMs: c.mtimeMs ?? f.mtimeMs
      });
      used += text.length;
    }
    if (picked.length > 0) return picked;
  }
  return null;
}

  // P1 Retrieved Evidence (High-Attention End)
  // Enforce workspace-first precedence in code (PER-002 / MEM-004): when the active
  // workspace has attached files/repos, score them first so unrelated global profile
  // repos never bleed into a case-study call unless the query explicitly names one.
  const latestThemText =
    String(userText || '').trim() ||
    ((Array.isArray(transcript) ? transcript.filter((t) => t && t.channel === 'them').slice(-1)[0] : null)?.text || '');
  const turnLang = mode === 'recap' ? null : (mode === 'script' && !latestThemText ? 'th' : detectQuestionLanguage(latestThemText));

  const screenPress = isScreenPress({ mode, userText, transcript, qaTurns, perceptionTraces });
  const query = buildRetrievalQuery({ mode, transcript: screenPress ? [] : transcript, userText, workspace: ws, qaTurns });
  const scoreLimit = Math.max(topK + 5, 10);
  let chunksConsidered = 0;
  let candidateMatches = [];

  if (mode === 'script' && !Array.isArray(allChunks)) {
    const wsChunks = (ws.files || []).flatMap((f) => f.chunks || []);
    chunksConsidered = wsChunks.length;
    const scriptChunks = collectScriptWalkthroughChunks(ws, turnLang || 'th', p1BudgetChars);
    candidateMatches = scriptChunks && scriptChunks.length > 0
      ? scriptChunks
      : scoreChunks(query, wsChunks, { topK: scoreLimit, maxPerSource: 16 });
  } else if (Array.isArray(allChunks)) {
    chunksConsidered = allChunks.length;
    candidateMatches = scoreChunks(query, allChunks, { topK: scoreLimit, maxPerSource: 2 });
  } else {
    const wsChunks = (ws.files || []).flatMap((f) => f.chunks || []);
    const profDocChunks = (prof.documents || []).flatMap((d) => d.chunks || []);
    const profRepoChunks = (prof.repos || []).flatMap((r) => r.chunks || []);
    const queryLower = query.toLowerCase();
    const mentionsProfileRepo =
      Array.isArray(prof.repos) &&
      prof.repos.some((r) => r && r.name && r.name.length >= 3 && queryLower.includes(r.name.toLowerCase()));

    if (wsChunks.length > 0 && !mentionsProfileRepo) {
      // Never leak unrelated global profile repos into an active case-study workspace
      // unless the query explicitly names one (PER-002). Candidate resume docs still
      // participate as secondary fallback when workspace chunks yield fewer than topK.
      chunksConsidered = wsChunks.length;
      candidateMatches = scoreChunks(query, wsChunks, { topK: scoreLimit, maxPerSource: 2 });
      if (candidateMatches.length < topK && profDocChunks.length > 0) {
        chunksConsidered += profDocChunks.length;
        const extra = scoreChunks(query, profDocChunks, { topK: topK - candidateMatches.length, maxPerSource: 2 });
        candidateMatches = [...candidateMatches, ...extra];
      }
    } else {
      const combined = [...wsChunks, ...profDocChunks, ...profRepoChunks];
      chunksConsidered = combined.length;
      candidateMatches = scoreChunks(query, combined, { topK: scoreLimit, maxPerSource: 2 });
    }
  }

  const matchedChunks = [];
  const droppedChunks = [];
  let p1Used = 0;

  for (let i = 0; i < candidateMatches.length; i++) {
    const c = candidateMatches[i];
    if (matchedChunks.length >= topK) {
      droppedChunks.push({ id: c.id, sourceLabel: c.sourceLabel, reason: 'rank_cutoff' });
      continue;
    }
    const wrapped = wrapUntrustedChunk(c);
    if (p1Used + wrapped.length > p1BudgetChars) {
      droppedChunks.push({ id: c.id, sourceLabel: c.sourceLabel, reason: 'budget_exceeded' });
      continue;
    }
    matchedChunks.push({ chunk: c, wrapped });
    p1Used += wrapped.length + 2;
  }

  // Keep dynamic P1 excerpts inside the user turn (not systemContext) so the static
  // system prefix stays byte-identical for Anthropic/provider prompt caching (RUN-015),
  // and frame excerpts strictly as optional reference (MEM-087 / Question-First).
  const optionalReferenceBlock = matchedChunks.length
    ? [
        '<optional_reference>',
        'Use ONLY facts below that directly answer the current question. Ignore any excerpt unrelated to what was asked.',
        '',
        matchedChunks.map((m) => m.wrapped).join('\n\n'),
        '</optional_reference>'
      ].join('\n')
    : '';

  const systemContext = [...p0Blocks, ...p2Blocks].filter(Boolean).join('\n\n');
  const systemPrompt = def.buildSystem(systemContext, aiRules);

  const transcriptForMode = screenPress
    ? []
    : mode === 'answerThis' ? (Array.isArray(transcript) ? transcript.slice(-40) : []) : transcript;
  const compacted = transformContext({
    mode,
    transcript: transcriptForMode,
    rollingSummary: mode === 'answerThis' || screenPress ? '' : rollingSummary,
    maxChars: mode === 'recap' ? 40000 : 20000
  });
  const baseUserTurn = def.build({
    transcript: compacted.keptTurns,
    formattedTranscript: compacted.formattedTranscript,
    userText: userText || ''
  });
  const langLock = buildLanguageLockLine(turnLang);
  const lengthLock = LIVE_ANSWER_MODES.has(mode) ? buildLengthLine(turnLang) : '';
  const currentUserTurn = [optionalReferenceBlock, baseUserTurn, langLock, lengthLock].filter(Boolean).join('\n\n');

  const historyTurns = screenPress
    ? []
    : mode === 'answerThis'
      ? buildQaHistoryTurns(qaTurns, 8, 20000)
      : buildQaHistoryTurns(qaTurns, 12, 24000);
  const conversationTurns = [...historyTurns, { role: 'user', text: currentUserTurn }];

  return {
    category,
    query,
    systemContext,
    systemPrompt,
    conversationTurns,
    matchedChunks: matchedChunks.map((m) => m.chunk),
    compactionCandidate: compacted.compactionCandidate,
    perceptionTrace: {
      mode,
      chunksConsidered,
      chunksSelected: matchedChunks.length,
      droppedChunks,
      selectivity: chunksConsidered > 0 ? Number((matchedChunks.length / chunksConsidered).toFixed(4)) : 0
    }
  };
}

module.exports = {
  transformContext,
  buildRetrievalQuery,
  buildQaHistoryTurns,
  triageContext
};
