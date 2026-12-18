const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const { extractDocumentText, chunkText, scoreChunks, tokenizeTerms, indexRepository } = require('../src/repo-indexer');

test('extractDocumentText decodes UTF-8 and UTF-16 BOM text formats cleanly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pue-idx-doc-'));
  try {
    const mdPath = path.join(dir, 'notes.md');
    fs.writeFileSync(mdPath, '# Architecture\nBuilt an event queue with 99.95% delivery.\n', 'utf8');
    const mdRes = await extractDocumentText(mdPath);
    assert.match(mdRes.text, /99\.95% delivery/);
    assert.equal(mdRes.warning, undefined);

    const utf16Path = path.join(dir, 'utf16.txt');
    const bom = Buffer.from([0xff, 0xfe]);
    const body = Buffer.from('Senior AI Engineer experience', 'utf16le');
    fs.writeFileSync(utf16Path, Buffer.concat([bom, body]));
    const utf16Res = await extractDocumentText(utf16Path);
    assert.equal(utf16Res.text, 'Senior AI Engineer experience');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractDocumentText handles pdf, docx, and scanned zero-text pdf warnings', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pue-idx-bin-'));
  const origLoad = Module._load;
  let pdfReturnText = 'Extracted PDF resume text';
  Module._load = function stubParsers(req, parent, isMain) {
    if (req === 'pdf-parse') {
      return async () => ({ text: pdfReturnText });
    }
    if (req === 'mammoth') {
      return { extractRawText: async () => ({ value: 'Extracted DOCX job description' }) };
    }
    return origLoad.call(this, req, parent, isMain);
  };

  try {
    const pdfPath = path.join(dir, 'resume.pdf');
    const docxPath = path.join(dir, 'jd.docx');
    fs.writeFileSync(pdfPath, Buffer.from('%PDF-1.4 fake'));
    fs.writeFileSync(docxPath, Buffer.from('PK fake docx'));

    const okPdf = await extractDocumentText(pdfPath);
    assert.equal(okPdf.text, 'Extracted PDF resume text');
    assert.equal(okPdf.warning, undefined);

    pdfReturnText = '   \n  ';
    const scannedPdf = await extractDocumentText(pdfPath);
    assert.equal(scannedPdf.text, '');
    assert.match(scannedPdf.warning, /0 text characters|no extractable text/i);

    const okDocx = await extractDocumentText(docxPath);
    assert.equal(okDocx.text, 'Extracted DOCX job description');
  } finally {
    Module._load = origLoad;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('chunkText builds unified bounded chunks with headings and line numbers', () => {
  const lines = [
    '# Experience',
    ...Array.from({ length: 25 }, (_, i) => `Line ${i + 1}: Built distributed worker pool handling ${i * 100} jobs per second.`),
    '## Projects',
    ...Array.from({ length: 20 }, (_, i) => `Project line ${i + 1}: Implemented resolveScopedPath security guard in Node.`)
  ];
  const chunks = chunkText(lines.join('\n'), {
    sourceId: 'doc_1',
    sourceLabel: 'resume.md',
    sourceKind: 'resume',
    relPath: '',
    maxChars: 600,
    overlapChars: 120
  });

  assert.ok(chunks.length >= 3, `expected >= 3 chunks, got ${chunks.length}`);
  for (const c of chunks) {
    assert.equal(c.sourceId, 'doc_1');
    assert.equal(c.sourceLabel, 'resume.md');
    assert.equal(c.sourceKind, 'resume');
    assert.ok(c.text.length <= 650, `chunk exceeded bound: ${c.text.length}`);
    assert.ok(c.startLine >= 1 && c.endLine >= c.startLine);
    assert.ok(Array.isArray(c.terms) && c.terms.length > 0);
  }
  assert.ok(chunks.some((c) => c.heading.includes('Experience')));
  assert.ok(chunks.some((c) => c.heading.includes('Projects')));
});

test('scoreChunks fuses BM25 + exact symbol matches via RRF and enforces maxPerSource', () => {
  const spamChunks = Array.from({ length: 5 }, (_, idx) => ({
    id: `spam_${idx}`,
    sourceId: 'repo_1',
    sourceLabel: 'repo/src/queue.js',
    sourceKind: 'repo',
    relPath: 'src/queue.js',
    heading: 'queue',
    startLine: idx * 20 + 1,
    endLine: (idx + 1) * 20,
    text: `Distributed queue retry backoff worker implementation block ${idx}.`,
    terms: ['distributed', 'queue', 'retry', 'backoff', 'worker', 'implementation']
  }));

  const symbolChunk = {
    id: 'sym_1',
    sourceId: 'repo_2',
    sourceLabel: 'pue/src/repo-tools.js',
    sourceKind: 'repo',
    relPath: 'src/repo-tools.js',
    heading: 'resolveScopedPath',
    startLine: 10,
    endLine: 35,
    text: 'function resolveScopedPath(requestedPath, allowedRoots) { return realTarget; }',
    terms: ['function', 'resolvescopedpath', 'requestedpath', 'allowedroots', 'realtarget']
  };

  const unrelatedChunk = {
    id: 'unrel_1',
    sourceId: 'doc_9',
    sourceLabel: 'notes.txt',
    sourceKind: 'notes',
    relPath: '',
    heading: '',
    startLine: 1,
    endLine: 5,
    text: 'Frontend color palette tokens and CSS border radius rules.',
    terms: ['frontend', 'color', 'palette', 'tokens', 'css', 'border', 'radius']
  };

  const all = [...spamChunks, symbolChunk, unrelatedChunk];

  const bySymbol = scoreChunks('How does resolveScopedPath guard paths?', all, { topK: 5, maxPerSource: 2 });
  assert.equal(bySymbol[0].id, 'sym_1');
  assert.equal(bySymbol.some((c) => c.id === 'unrel_1'), false);

  const byTopic = scoreChunks('distributed queue retry backoff', all, { topK: 5, maxPerSource: 2 });
  const queueHits = byTopic.filter((c) => c.sourceId === 'repo_1' && c.relPath === 'src/queue.js');
  assert.equal(queueHits.length, 2, 'maxPerSource=2 caps chunks per file');
});

test('tokenizeTerms and scoreChunks match Thai-only and mixed Thai-English queries via Intl.Segmenter', () => {
  const thaiTokens = tokenizeTerms('ทำไมหมวดหมู่ถึงใช้ค่าแย่ที่สุดและเชื่อถือได้แค่ไหน');
  assert.ok(thaiTokens.some((t) => /[\u0E00-\u0E7F]{2,}/.test(t)), `expected Thai tokens, got: ${JSON.stringify(thaiTokens)}`);

  const chunks = [
    ...chunkText('ระบบจัดหมวดหมู่ร้านอาหารใช้วิธีคิดคะแนนชั้นวางแย่ที่สุดเพื่อกันลูกค้าหาอาหารไม่เจอ', {
      sourceId: 'doc_th_1',
      sourceLabel: 'prep.md',
      sourceKind: 'jd'
    }),
    ...chunkText('แผนการทดสอบหน่วยความจำและการสำรองข้อมูลฐานข้อมูลแบบกระจาย', {
      sourceId: 'doc_th_2',
      sourceLabel: 'other.md',
      sourceKind: 'jd'
    })
  ];
  const hits = scoreChunks('ทำไมจัดหมวดหมู่ถึงใช้คะแนนชั้นวางแย่ที่สุด', chunks, { topK: 2 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].sourceId, 'doc_th_1');
});

test('extractDocumentText strips HTML styles/scripts while extracting visible text and embedded JSON data', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pue-idx-html-'));
  try {
    const htmlPath = path.join(dir, 'prep.html');
    fs.writeFileSync(
      htmlPath,
      [
        '<!doctype html><html><head><style>.hero { color: red; background: #000; }</style></head>',
        '<body><h1>Wednesday Call Prep</h1><p>Menu enrichment case study &amp; rubric.</p>',
        '<script>',
        'const esc = s => s;',
        'const D = {"1": {"title": "The ruler", "how": ["Costly item rate = costly items / all items.", "Worst shelf across 10 categories."]}};',
        'const A = [{"part": "Part 1", "say": "Safety first on costly item rate 0.043."}];',
        'function render() { document.body.innerHTML = esc(D["1"].title); }',
        '</script></body></html>'
      ].join('\n'),
      'utf8'
    );
    const res = await extractDocumentText(htmlPath);
    assert.match(res.text, /Wednesday Call Prep/);
    assert.match(res.text, /Menu enrichment case study & rubric/);
    assert.match(res.text, /Costly item rate = costly items \/ all items/);
    assert.match(res.text, /Worst shelf across 10 categories/);
    assert.match(res.text, /Safety first on costly item rate 0\.043/);
    assert.doesNotMatch(res.text, /background:\s*#000/);
    assert.doesNotMatch(res.text, /document\.body\.innerHTML/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('indexRepository skips runs/ artifact folders and .jsonl log files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pue-idx-runs-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'runs', 'run_001'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'eval.py'), 'def compute_costly_rate(rows):\n    return 0.0\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'runs', 'run_001', 'metrics.json'), '{"score": 0.99}\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'trace.jsonl'), '{"event": "noisy"}\n', 'utf8');

    const indexed = await indexRepository(dir);
    assert.equal(indexed.fileCount, 1);
    assert.deepEqual(Object.keys(indexed.fileMtimes), ['src/eval.py']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
