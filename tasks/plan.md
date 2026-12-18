# Implementation Plan: pue Live Prescreen Copilot & Agent-Checklist Hardening

Master spec: [SPEC.md](../SPEC.md)
Task list target: [tasks/todo.md](todo.md)
Prior baseline: Phases 1–5 (Tasks 1–14) completed in commit `947cf1a` (396/396 tests, `verify.js` 7/7).

## 1. Context & Problem Statement

The user has an upcoming 20-minute prescreen call with **LINE MAN Wongnai (LMWN)** for Senior/Lead Data Scientist (Applied AI Research). The interviewer read the submitted menu-enrichment zip (`/Users/saris.kia.adm/Downloads/search-assignment`, which includes a dense 3,460-line `main.py` and 1,494 passing tests), suspects heavy AI assistance, and wants to probe real thought process, engineering logic, and ownership. Separately, the user refactored `main.py` into clean step modules locally (`/Users/saris.kia.adm/Desktop/axonstest`, 1,746 passing tests, identical numbers) and prepared `/Users/saris.kia.adm/Downloads/Wednesday call prep.html` (11 parts, 5-part walkthrough, decision maps, "He may ask", and 6 core numbers with 95% paired bootstrap CIs).

During real calls, `pue` failed five measured latency/accuracy gates:
1. **Slow live voice (11–26.8s, median 19s):** `smart: true` forced a 2–10 round Deep Repo Tool Loop on `answerThis` (`Hold: Them`) instead of single-stream fast path (`rnd_0421650ad4b0.jsonl`).
2. **Broken `Hold: Them` boundaries & early-Enter clipping:** Previous questions stayed in `#input` and concatenated up to 1,968 chars; releasing `Hold: Them` and pressing `Enter` before OpenAI Realtime returned `stt:final` sent truncated text and leaked the tail into the next question.
3. **Slow, English-only, noisy indexing & hijacked retrieval:** `search-assignment` indexed 69 `runs/` folders (12,575 chunks, 34 MB), making `triageContext` take `452.8 ms` (`>20 ms` budget); `tokenizeTerms` stripped Thai characters 100%; `.html` prep files were indexed as raw CSS/JS; and `buildRetrievalQuery` appended verbose `workspace.role` (`"Senior/Lead Data Scientist (Applied AI Research)"`), hijacking BM25/RRF away from the real question and leaking `new-site-planner` (CJ Express) chunks into LMWN.
4. **Global `aiRules` cross-company leakage & cramped P0:** One global `aiRules` caused CJ Express rules to leak into another company's round (`rnd_caa97f55da8a.jsonl`), while 1,000/1,500-char P0 caps clipped case-study decision tables.
5. **Context architecture mismatch vs Pi / Claude Code (causes "confused / RAG-tunnel-vision" answers — proven in `rnd_caa97f55da8a.jsonl` turns 7–12 and `rnd_0421650ad4b0.jsonl` turn 7):**
   - **Dynamic chunks inside system prompt + no Anthropic prompt caching (`src/context-triage.js:277`, `src/llm.js:600`):** Stuffing changing RAG chunks into `system` busts provider prefix caching every turn (`RUN-015`).
   - **Zero conversational continuity on `answerThis` (`src/context-triage.js:285`, `src/prompts.js:167`):** `answerThis` drops ALL prior `qaTurns` (`[]`) AND omits the recent transcript, so any follow-up question (`"แล้วถ้าเพิ่มข้อมูลล่ะ?"`) loses its referent and forces the model to guess from RAG.
   - **No minimum BM25 relevance gate (`MEM-087`, `ACT-025`):** Even a general/personal question matching 1 common word (`"AI"`, `"data"`, `"build"`) injects 5–8 irrelevant chunks (4,500–5,500 chars) under the directive `"Retrieved Evidence Chunks (cite these facts accurately):"` (`src/context-triage.js:273`).
   - **Unconditional global repo cards in P2 (`src/context-triage.js:194`):** `new-site-planner` (CJ Express) repo cards are injected into every LMWN turn.
   - **No Question-First rule in `src/prompts.js`:** `GROUNDING_RULES` pushes repo citation 3 times without telling the model to answer the exact question asked first and ignore unrelated excerpts.
6. **No systematic agent-harness verification:** No repeatable Thai/English replay harness or `agent-design-checklist` audit tracking latency, retrieval precision, isolation, RAG-abstention on off-repo questions, and tool-loop dedup separately.

### Pi / Claude Code Target Context Layout for `pue`

| Zone | Stability | Contents |
|---|---|---|
| **System Prompt** (Anthropic `cache_control: ephemeral`) | **Static across turns** (`RUN-015`) | Mode rules + **Question-First rule** + `GROUNDING_RULES` + effective `workspace.aiRules` + static P0 workspace brief (`ws.notes` <= 3500, `ws.prepBrief` <= 3000, admitted lessons) + same-workspace prior round summary. **Zero dynamic RAG chunks, zero unrelated global `prof.repos` cards.** |
| **Message History** (`turns[0..n-2]`) | **Append-only** | Recent Q&A pairs (including up to 4 recent turns on `answerThis` so follow-ups keep full coherence) without truncating them to unreadable stubs. |
| **Current User Turn** (`turns[n-1]`) | **Per-turn dynamic** | (1) Compact recent transcript tail (last 6–8 turns as background context), (2) **Relevance-gated** `<optional_reference>` excerpts ONLY when chunks pass `minBm25` (0 chunks on general/off-repo questions), (3) clearly delimited **Current Question to Answer Now**. |

## 2. Selected `agent-design-checklist` Controls (from 825 items)

Following `CMP-020`, `CMP-024`, `CMP-058`, and `COL-001` (only add controls that fix a measured baseline deficit; never bolt on unused multi-agent or write-transaction machinery), we integrate **22 high-leverage checks** across 6 active layers:

| Failure Mode | Checklist IDs | Concrete Mechanism in `pue` |
|---|---|---|
| Live voice latency & routing | `CMP-073`, `CMP-029`, `REA-025`, `REA-033`, `REA-034`, `PER-045` | Hard gates: `< 20 ms` triage, single-stream live voice (`answerThis`/`say`/`assist`) even with `smart: true` (`topK=8`, `p1Budget=5500`); Deep Tool Loop strictly on typed `ask`. |
| Cross-company leakage & precedence | `PER-002`, `MEM-004`, `MEM-022`, `MEM-027`, `GOV-003` | Enforce workspace-first chunk precedence and per-workspace `aiRules` in code (outside the prompt); unrelated global repos never enter P1 unless explicitly named or workspace yields `< topK`. |
| Thai/HTML retrieval & query hygiene | `MEM-005`, `MEM-010`, `PER-009`, `PER-043`, `PER-064` | `Intl.Segmenter('th')` tokenization; safe HTML text + JSON payload extraction; skip `runs/` & `.jsonl`; keep `workspace.role` out of non-empty queries; keep both P0 cheat sheet (`3500`/`3000` chars) and full prep chunks. |
| RAG tunnel-vision & Pi/Claude-Code context layout | `RUN-015`, `MEM-087`, `PER-015`, `PER-016`, `ACT-025` | Keep system prompt 100% static + add Anthropic `cache_control: { type: 'ephemeral' }` (`RUN-015`); move relevance-gated `<optional_reference>` chunks into the current user turn (only when above `minBm25`; 0 chunks on general/off-repo questions); give `answerThis` compact recent transcript + last 4 Q&A turns so follow-ups never lose context; add Question-First rule in `src/prompts.js`; omit unrelated global `prof.repos` cards from P2 when active workspace has its own files. |
| Voice boundary & handoff safety | `CMP-001`, `CMP-006`, `GOV-032` | Clear `#input` on `Hold: Them` press after saving to undo history; wait up to 1.5s for `stt:final` on early `Enter`; optional `Auto-send` toggle; instant cancel (`llm:cancel`). |
| Deep-path loop hygiene & grounding | `RUN-001`, `REA-004`, `REA-008`, `ACT-001`, `ACT-008`, `ACT-009`, `GOV-002`, `MEM-045`, `CMP-004` | Deduplicate identical `(toolName, args)` calls inside a deep run (`REA-004`) so the model stops looping on empty/typo turns; retain read-only `resolveScopedPath` jail, 4-round/35s caps, `<untrusted_context>`, and explicit abstention. |
| Replay evaluation & auditability | `RUN-002`, `GOV-001`, `MEM-044`, `MEM-051`, `REA-023`, `CMP-068` | Repeatable Thai/English LMWN replay script measuring triage latency, top-K hit rate, CJ leak count, and optional live single-stream TTFB separately; durable `docs/agent_checklist_audit.json` via `checklist.py`. |

**Explicitly marked `no` / `later` (per `COL-001`, `CMP-020`):**
- Multi-agent delegation / fan-out (`COL-002`..`005`, `COL-079`): `no` — single-stream copilot meets latency better without multi-agent hops.
- Write-effect idempotency / commit receipts (`ACT-018`..`024`, `ACT-096`): `no` — copilot tools are strictly read-only (`list_files`, `grep_files`, `read_file`).
- Auto-freshness background re-index on file change (`MEM-013` live watcher): `later` — workspace files record `mtimeMs`, manual re-index is sufficient for a 20-min call without adding file-watcher complexity.

## 3. Dependency Graph

```text
Task 1: Fix retrieval query hygiene, workspace-first isolation (PER-002/MEM-004),
        and triageContext pool->chunksConsidered bug
    │
    ├──► Task 2: Verify & polish Slice 1 fast-path routing, Hold: Them settle/auto-send,
    │            Thai/HTML/runs indexing, and per-workspace aiRules
    │        │
    │        └──► Task 3: Add Deep-Path repeated-tool-call deduplication (REA-004)
    │                     in src/llm.js / src/repo-tools.js
    │
    ▼
[Checkpoint 1: Core Harness Green — npm test, node verify.js, node --check]
    │
    ├──► Task 4: Finalize LMWN workspace (ws_36cf1286c7bf) — notes, prepBrief,
    │            workspace aiRules, Wednesday call prep.html, clean search-assignment
    │
    └──► Task 5: Build & run LMWN Thai/English replay verification (triage < 20ms,
                 0 CJ leaks, bullseye chunks + live single-stream latency check)
    │
    ▼
[Checkpoint 2: Live Call Readiness — Verified Latency & Retrieval Quality]
    │
    └──► Task 6: Generate & score docs/agent_checklist_audit.json using checklist.py
                 for all applicable layers with file:line + test evidence
    │
    ▼
[Checkpoint 3: Complete — Audit Scored, Diff Within .loop/policy.json, Ready for Call]
```

## 4. Ordered Task Index

Full vertical-sliced tasks with acceptance criteria and verification steps live in [tasks/todo.md](todo.md).

### Phase A: Core Retrieval, Pi-Style Context, Voice & Loop Hardening
- [x] Task 1: Upgrade `src/context-triage.js`, `src/repo-indexer.js`, `src/prompts.js`, and `src/llm.js` to Pi/Claude-Code context architecture: static cached system prompt (Anthropic `cache_control: ephemeral`, `RUN-015`), relevance-gated `<optional_reference>` in user turn (`MEM-087`, `ACT-025`), follow-up continuity on `answerThis`, workspace-first isolation (`PER-002`, `MEM-004`), Question-First rule, and `chunksConsidered` fix
- [x] Task 2: Audit & verify fast live-voice routing, `Hold: Them` settle/auto-send state machine, Thai/HTML/runs indexing, and per-workspace `aiRules` (`CMP-073`, `CMP-001`, `CMP-006`)
- [x] Task 3: Add per-run repeated tool-call deduplication in Deep Path (`REA-004`, `REA-007`)
- [x] **Checkpoint 1:** All unit tests, `node verify.js`, and `node --check` pass; diff respects `.loop/policy.json`

### Phase B: LMWN Prescreen Workspace & Replay Proof
- [x] Task 4: Verify LMWN workspace data (`ws_36cf1286c7bf.json`) covers both thinking & dev-logic clarification questions with zero CJ leakage
- [x] Task 5: Run 10-question Thai/English LMWN replay benchmark (triage `< 20 ms`, `0` CJ leaks, bullseye top-3 sources, plus 1–2 live LLM stream timing checks on user's configured provider if user approves live API call)
- [x] **Checkpoint 2:** Replay evidence meets latency (`< 20 ms` local, single-stream live) and isolation (`0` leaks) gates

### Phase C: `agent-design-checklist` Audit Artifact
- [x] Task 6: Initialize and populate `docs/agent_checklist_audit.json` via `checklist.py` with `file:line` and test evidence for active layers, then run `checklist.py score`
- [x] **Checkpoint 3:** Full verification (`npm test`, `node verify.js`, `checklist.py score`) and final handoff summary

## 5. Risks, Boundaries & Open Questions

- **Schema & Policy Limits (`.loop/policy.json`, `SPEC.md` §8):** Stay within `<= 12` files / `<= 400` lines per logical slice; zero new npm packages; optional `workspace.aiRules` already approved; `autoSendOnHoldRelease` stored in renderer `localStorage` (no `pue-data.json` schema change).
- **Live provider model check:** `pue-data.json` currently has `provider: anthropic`, `smart: true`, `models.anthropic.smart: claude-opus-5-5`, `sttProvider: openai`, `meetingAudio: true`. Even with single-stream fast path, `claude-opus-5-5` thinking adds ~2–5s; switching `Smart` off uses `models.anthropic.fast` (currently `''`, falling back to Anthropic default fast model) for ~1–2s ultra-fast answers.
- **Open question for human review before execution:**
  1. Do you want Task 6 to write `docs/agent_checklist_audit.json` inside the repo (or keep the audit report in `.claude/work/` so the repo stays clean)?
  2. In Task 5, do you want a **local-only replay** (zero API cost, proves triage latency + chunk precision + prompt assembly) or also **2 live Anthropic API calls** to measure real end-to-end TTFB on `claude-opus-5-5` vs fast tier?
