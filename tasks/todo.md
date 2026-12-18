# Task Breakdown: pue Live Prescreen Copilot & Agent-Checklist Hardening

Plan reference: [tasks/plan.md](plan.md)
Master spec: [SPEC.md](../SPEC.md)
Prior baseline: Phases 1–5 (Tasks 1–14) completed (`947cf1a`).

Every code task follows TDD: `Given / When / Then` scenarios -> failing `node:test` -> minimal fix -> focused test + `npm test` + `node verify.js`.

---

## Phase A: Core Retrieval, Voice & Loop Hardening

## Task 1: Upgrade to Pi/Claude-Code context architecture (static cached system prompt, relevance-gated optional RAG, follow-up continuity, workspace isolation, Question-First rule)

**Description:** Fix the root causes of RAG tunnel-vision, broken follow-ups, cache busting, and cross-repo hijacking proven in real logs (`rnd_caa97f55da8a.jsonl` turns 7–12 and `rnd_0421650ad4b0.jsonl` turn 7):
1. **Static cached system prompt (`RUN-015`):** Keep `systemPrompt` static across turns (mode rules + Question-First rule + `GROUNDING_RULES` + effective `workspace.aiRules` + static P0 workspace brief + same-workspace prior round summary). Add Anthropic prompt caching (`system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]`) in `src/llm.js` (`streamAnthropic` and `streamAnthropicToolLoop`) so the static prefix stays warm across the entire 20-minute call.
2. **Workspace-first isolation & query hygiene (`PER-002`, `MEM-004`, `MEM-005`):** Keep verbose `workspace.role` out of `buildRetrievalQuery` when real speech/text exists; score `ws.files` first in code; omit unrelated global `prof.repos` cards from P2 when the active workspace has its own attached files unless the query explicitly names one.
3. **Minimum BM25 relevance gate + optional-reference placement (`MEM-087`, `ACT-025`, `PER-016`):** Add a calibrated `minBm25` threshold in `scoreChunks` so off-repo/general/personal questions inject **0 noisy chunks** instead of flooding context with unrelated excerpts. Place matched chunks that pass the gate inside the current user turn (preserving static system cache) under `<optional_reference>` with explicit wording: use ONLY if directly relevant to the current question; ignore otherwise.
4. **Follow-up continuity on `answerThis` (`PER-015` balanced with thread coherence):** Pass up to 4 recent Q&A turns plus a compact tail (last 6 turns) of recent conversation as background context on `answerThis`, clearly separated from the highlighted current question so follow-ups like `"แล้วถ้าเพิ่มข้อมูลล่ะ?"` never lose their subject.
5. **Question-First prompt rule (`src/prompts.js`) & `chunksConsidered` fix (`src/context-triage.js:322`):** Instruct the model to answer the exact question asked first and ignore any excerpt that does not directly help; fix leftover `pool.length` -> `chunksConsidered`. (Update `tasks/deviations.md` and `test/context-triage.test.js` for the explicit Pi-style static-system / user-turn-evidence upgrade.)

**Acceptance criteria:**
- [x] `systemPrompt` stays byte-identical across two different questions in the same workspace/round (enabling Anthropic prompt caching), and `streamAnthropic` sends `cache_control: { type: 'ephemeral' }` on the system block.
- [x] Off-repo/general questions (`"Before the 2025 ChatGPT boom, how did you work in data science?"`, `"Help the hotel guest"`) receive `0` forced RAG chunks, while real LMWN thinking and dev-logic questions retrieve their controlling sources in `<optional_reference>`.
- [x] `answerThis` includes recent conversation background + up to 4 recent Q&A turns clearly separated from the current question, so follow-up pronouns resolve naturally.
- [x] Unrelated global `prof.repos` (`new-site-planner`) never enter P2 or `<optional_reference>` unless explicitly named.
- [x] `src/prompts.js` states the Question-First rule explicitly and `perceptionTrace.chunksConsidered` uses `chunksConsidered`.

**Verification:**
- [x] Tests pass: `node --test test/context-triage.test.js test/repo-indexer-chunks.test.js test/prompts.test.js test/ask-failures.test.js test/llm-tool-loop.test.js`
- [x] Build succeeds: `node --check src/context-triage.js && node --check src/repo-indexer.js && node --check src/prompts.js && node --check src/llm.js`
- [x] Manual check: Confirm system prompt string equality across 2 consecutive questions in the same round.

**Dependencies:** None

**Files likely touched:**
- `src/context-triage.js`
- `src/repo-indexer.js`
- `src/prompts.js`
- `src/llm.js`
- `tasks/deviations.md`
- `test/context-triage.test.js`
- `test/prompts.test.js`

**Estimated scope:** Medium (5–7 files; Note: check existing `test/context-triage.test.js` P1 ordering assertion and update cleanly if chunks move to user turn, or keep static P0/P2 in system and dynamic P1 in user turn with documented deviation in `tasks/deviations.md`.)

---

## Task 2: Verify Slice 1 live-voice routing, `Hold: Them` settle/auto-send, Thai/HTML/runs indexing, and per-workspace `aiRules`

**Description:** Verify and tighten the already-implemented Slice 1 vertical path end-to-end: single-stream fast path for `answerThis`/`say`/`assist` even when `smart: true` (`CMP-073`, `REA-025`), `Hold: Them` clear-on-press + 1.5s settle-on-release + optional `Auto-send` toggle (`CMP-001`, `CMP-006`), Thai `Intl.Segmenter` + safe HTML/JSON extraction + `runs/`/`.jsonl` exclusion (`MEM-005`, `PER-043`), and per-workspace `aiRules` with expanded P0 budgets (`3500`/`3000` chars). Add a behavioral unit test for the `Hold: Them` settle state machine (not just regex checks) so regressions cannot slip through.

**Acceptance criteria:**
- [x] `shouldUseDeepPath` returns `false` for `answerThis`/`say`/`assist` even with `smart: true`, and `true` only for typed `ask` with attached roots.
- [x] `resolveEffectiveAiRules` selects non-empty `workspace.aiRules` over global `aiRules` (`MEM-004`).
- [x] Behavioral test proves: hold press clears prior input (saved to undo), early Enter during settle window defers until `them` final arrives, and auto-send toggle fires once on `them` final without double-sending.
- [x] `extractDocumentText` extracts visible text + embedded JSON objects/arrays from `.html` while stripping `<style>` and JS code; `indexRepository` skips `runs/` and `.jsonl`.

**Verification:**
- [x] Tests pass: `node --test test/ask-failures.test.js test/repo-indexer-chunks.test.js test/workspace-store.test.js test/interviewer-hold.test.js`
- [x] Build succeeds: `node verify.js`
- [x] Manual check: Confirm `node --check` passes on all modified JS files.

**Dependencies:** Task 1

**Files likely touched:**
- `test/interviewer-hold.test.js`
- `renderer/renderer.js` (only if behavioral test uncovers an edge case)

**Estimated scope:** Small (1–2 files)

---

## Task 3: Add Deep-Path repeated-tool-call deduplication (`REA-004`, `REA-007`)

**Description:** Guard the bounded Deep Path (`ask` mode) against wasting rounds and wall time repeating identical `(toolName, args)` calls inside the same run (`REA-004`). When the model requests an exact tool call already executed in the same run, return a short structured `<untrusted_context>` notice pointing to the already-read result and instructing the model to answer or inspect a different file, without re-reading disk or burning another search.

**Acceptance criteria:**
- [x] Calling `executeTool` twice with the same tool name and normalized arguments in one run executes the underlying filesystem handler once and returns a clear dedup notice on the second call.
- [x] Calling the same tool with different arguments (`relPath`, `startLine`, `query`) executes normally.
- [x] Existing tool-loop tests across OpenAI, Anthropic, and Gemini continue passing without regression.

**Verification:**
- [x] Tests pass: `node --test test/repo-tools.test.js test/llm-tool-loop.test.js`
- [x] Build succeeds: `node --check src/repo-tools.js`
- [x] Manual check: Confirm dedup notice stays wrapped in `<untrusted_context>` (`ACT-001`).

**Dependencies:** Task 2

**Files likely touched:**
- `src/repo-tools.js`
- `test/repo-tools.test.js`

**Estimated scope:** Small (2 files)

---

## Checkpoint 1: After Tasks 1–3 (Core Harness Hardened)
- [x] Full `npm test` passes (0 failures)
- [x] `node verify.js` passes (7/7 checks)
- [x] `node --check` passes on every changed `.js` file
- [x] Diff fits within `.loop/policy.json` (`<= 12` files, `<= 400` lines per change)
- [x] Review with human before proceeding

---

## Phase B: LMWN Prescreen Workspace & Replay Proof

## Task 4: Verify LMWN workspace data (`ws_36cf1286c7bf`) for both thinking and dev-logic questions

**Description:** Inspect the updated LMWN workspace (`~/Library/Application Support/pue/workspaces/ws_36cf1286c7bf.json`, backup already saved at `ws_36cf1286c7bf.json.pre-lmwn-bak`) and verify that P0 (`notes` + `prepBrief`), `aiRules`, `Wednesday call prep.html` (125 chunks), and `search-assignment` (2,932 chunks, no `runs/`) are complete, unclipped in P0, and set as the active workspace with open Round 2 (`0` turns).

**Acceptance criteria:**
- [x] `ws.notes` (`<= 3500` chars) and `ws.prepBrief` (`<= 3000` chars) render in full inside P0 with zero `...` truncation of the 6 core numbers, CIs, ownership points, or zip `file:line` pointers.
- [x] `ws.aiRules` overrides global CJ rules via `resolveEffectiveAiRules`.
- [x] Active workspace is `ws_36cf1286c7bf` (LMWN) on a clean open round.

**Verification:**
- [x] Tests pass: `node --test test/workspace-store.test.js`
- [x] Manual check: Run read-only inspection script confirming exact P0 char lengths, zero truncation markers, and file chunk counts.

**Dependencies:** Checkpoint 1

**Files likely touched:**
- `~/Library/Application Support/pue/workspaces/ws_36cf1286c7bf.json` (userData only, backed up)

**Estimated scope:** Small (userData config only)

---

## Task 5: Run 12-question Thai/English LMWN replay benchmark (latency, precision, isolation, and off-repo RAG abstention)

**Description:** Execute a repeatable replay benchmark against the real LMWN workspace covering 12 realistic prescreen questions: 5 thought-process/ownership questions, 5 confusing dev-logic questions (Thai, mixed, English), AND 2 off-repo/general/personal questions (like `"ก่อนยุค ChatGPT บูม คุณทำงานสาย data ยังไง"` and `"ถ้ามีโปรเจกต์ใหม่เรื่องช่วยลูกค้าจองโรงแรม คุณจะออกแบบยังไง"`). Measure five separate metrics (`CMP-068`, `MEM-044`, `MEM-087`): (1) `triageContext` latency (`< 20 ms` gate), (2) top-3 controlling source hit rate (`MEM-005`), (3) CJ Express (`new-site-planner`) leak count (`0` gate, `PER-002`), (4) off-repo RAG suppression (`0` noisy repo chunks forced into general/personal questions, `MEM-087`), and (5) optionally 2–3 live single-stream LLM calls if approved by the user to verify answers directly address the question asked and measure real TTFB.

**Acceptance criteria:**
- [x] Mean and p95 `triageContext` latency across all 12 replay queries is `< 20 ms`.
- [x] `0` `new-site-planner` (CJ) chunks appear in P1 (and no `new-site-planner` card in P2) across all 12 LMWN queries, while a control query explicitly naming `new-site-planner` still retrieves it.
- [x] Every dev-logic query (`bootstrap.py`, `cascade.py`, `metrics.py`, `judge_prompt.txt`, `answer_store.py`) retrieves the exact controlling source file and/or `Wednesday call prep.html` in top 3.
- [x] Off-repo / general personal questions receive `0` forced noisy repo chunks (no RAG tunnel-vision).
- [x] `shouldUseDeepPath` is `false` for all `answerThis` replay runs (0 live tool round-trips).

**Verification:**
- [x] Replay command runs cleanly from `/tmp` scratch script (not committed to repo) and prints per-query latency, top sources, leak count, and P0 completeness.
- [x] Optional (if approved): Live stream check prints TTFB and total duration on user's configured provider.

**Dependencies:** Task 4

**Files likely touched:**
- None in repo (scratch benchmark in `/tmp`)

**Estimated scope:** Small (verification only)

---

## Checkpoint 2: After Tasks 4–5 (Live Call Readiness Verified)
- [x] `< 20 ms` triage latency gate passed on real LMWN workspace
- [x] `0` CJ leakage gate passed on 10 Thai/English LMWN queries
- [x] Controlling sources hit top-3 on thinking & dev-logic queries
- [x] Review replay results with human

---

## Phase C: `agent-design-checklist` Audit Artifact

## Task 6: Generate and score the `agent-design-checklist` audit for `pue`

**Description:** Using `/Users/saris.kia.adm/.claude/skills/agent-design-checklist/scripts/checklist.py`, initialize an audit JSON (location chosen by user: `docs/agent_checklist_audit.json` or `.claude/work/agent_checklist_audit.json`), record `applies` (`yes`/`later`/`no`) and `status` (`pass`/`fail`) with real `file:line` and test evidence for every selected layer (`runtime`, `perception`, `memory`, `reasoning`, `action`, `governance`, `composition`, `collaboration`, `reflection`), and run `checklist.py score`.

**Acceptance criteria:**
- [x] Audit file passes `checklist.py score` with zero invalid entries.
- [x] Every `pass` cites a verified `file:line`, test name, or replay output from this session; every `fail` names the exact gap honestly; every `later`/`no` carries a concrete rationale (`CMP-020`, `COL-001`).
- [x] Final report gives separate counts for `must` pass/fail, `should` pass/fail, `later`, and `no` (never a bare headline total).

**Verification:**
- [x] Build succeeds: `python3 /Users/saris.kia.adm/.claude/skills/agent-design-checklist/scripts/checklist.py score <audit.json>`
- [x] Tests pass: `npm test && node verify.js`

**Dependencies:** Checkpoint 2

**Files likely touched:**
- `<chosen-path>/agent_checklist_audit.json`

**Estimated scope:** Small (1 audit file)

---

## Checkpoint 3: Complete
- [x] `npm test` passes (100% green)
- [x] `node verify.js` passes (7/7)
- [x] `checklist.py score` passes and every failed `must` (if any) is listed explicitly
- [x] Ready for LMWN 20-minute prescreen call
