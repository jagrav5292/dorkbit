// Unit tests for DorkBit core, templates, suggestions and storage. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const Core = require('../js/core.js');
const Lib = require('../js/templates.js');
const Suggest = require('../js/suggest.js');
const createStorage = require('../js/storage.js');

/* ---------------- core: domain handling ---------------- */
test('UT-01 normalizeDomain strips scheme, www, path, port and case', () => {
  assert.strictEqual(Core.normalizeDomain('HTTPS://WWW.Example.com:8080/a/b?x=1#y').value, 'example.com');
});
test('UT-02 normalizeDomain accepts sub-domains and TLD scope', () => {
  assert.strictEqual(Core.normalizeDomain('portal.dept.example.co.in').value, 'portal.dept.example.co.in');
  assert.strictEqual(Core.normalizeDomain('.gov').value, '.gov');
});
test('UT-03 normalizeDomain rejects spaces, operators and bare words', () => {
  ['exa mple.com', 'example', 'site:example.com', 'exa_mple.com', '-.com', 'a..com'].forEach(v =>
    assert.ok(Core.normalizeDomain(v).error, 'should reject ' + v));
});
test('UT-04 empty domain is allowed and not an error', () => {
  const r = Core.normalizeDomain('   ');
  assert.strictEqual(r.value, ''); assert.strictEqual(r.error, null);
});

/* ---------------- core: filetypes and dates ---------------- */
test('UT-05 filetypes are lower-cased, de-duplicated and stripped of dots', () => {
  assert.deepStrictEqual(Core.normalizeFiletypes('PDF, .xlsx, pdf').values, ['pdf', 'xlsx']);
});
test('UT-06 invalid filetypes are reported', () => {
  assert.strictEqual(Core.normalizeFiletypes('pd f, ok, a/b').errors.length, 2);
});
test('UT-07 isValidDate checks real calendar dates', () => {
  assert.ok(Core.isValidDate('2026-02-28'));
  assert.ok(!Core.isValidDate('2026-02-30'));
  assert.ok(!Core.isValidDate('2026-13-01'));
  assert.ok(!Core.isValidDate('26-1-1'));
});

/* ---------------- core: quoting and cleaning ---------------- */
test('UT-08 cleanValue removes quotes and control characters', () => {
  assert.strictEqual(Core.cleanValue('  a "b"\u0000\n c  '), 'a b c');
});
test('UT-09 quoteIfNeeded quotes only values with spaces or splitting characters', () => {
  assert.strictEqual(Core.quoteIfNeeded('index of'), '"index of"');
  assert.strictEqual(Core.quoteIfNeeded('admin'), 'admin');
  assert.strictEqual(Core.quoteIfNeeded('a|b'), '"a|b"');
});
test('UT-10 values are length-capped', () => {
  assert.strictEqual(Core.cleanValue('x'.repeat(500)).length, Core.LIMITS.maxValueLength);
});

/* ---------------- core: query assembly ---------------- */
test('UT-11 full query is assembled in deterministic order', () => {
  const r = Core.buildQuery({ keywords: 'report', phrase: 'internal use only', anyOf: 'draft, final',
    site: 'example.com', filetype: 'pdf,docx', intitle: 'index of', inurl: 'admin', intext: 'confidential',
    after: '2025-01-01', before: '2025-12-31', excludeTerms: 'careers', excludeSites: 'blog.example.com', excludeFiletypes: 'html' });
  assert.strictEqual(r.query,
    'report "internal use only" (draft OR final) site:example.com (filetype:pdf OR filetype:docx) intitle:"index of" inurl:admin intext:confidential after:2025-01-01 before:2025-12-31 -careers -site:blog.example.com -filetype:html');
  assert.strictEqual(r.errors.length, 0);
});
test('UT-12 single filetype is not wrapped in brackets', () => {
  assert.strictEqual(Core.buildQuery({ site: 'example.com', filetype: 'pdf' }).query, 'site:example.com filetype:pdf');
});
test('UT-13 empty input gives an empty query and no URL', () => {
  const r = Core.buildQuery({});
  assert.ok(r.empty); assert.strictEqual(r.url, '');
});
test('UT-14 invalid site is an error and is omitted from the query', () => {
  const r = Core.buildQuery({ site: 'not a domain', keywords: 'x' });
  assert.strictEqual(r.query, 'x'); assert.strictEqual(r.errors[0].field, 'site');
});
test('UT-15 date order is validated', () => {
  const r = Core.buildQuery({ site: 'example.com', after: '2026-05-01', before: '2026-01-01' });
  assert.ok(r.errors.some(e => e.field === 'before'));
});
test('UT-16 injected quotes and operators in values cannot break out of their field', () => {
  const r = Core.buildQuery({ site: 'example.com', intext: 'x" site:evil.com "y' });
  assert.ok(r.query.indexOf('site:evil.com') < 0 || /intext:"x site:evil.com y"/.test(r.query));
  assert.strictEqual((r.query.match(/"/g) || []).length % 2, 0);
});
test('UT-17 exclusion terms never produce a double minus', () => {
  assert.strictEqual(Core.buildQuery({ keywords: 'a', excludeTerms: '--news' }).query, 'a -news');
});
test('UT-18 generated URL is percent-encoded', () => {
  const r = Core.buildQuery({ site: 'example.com', intitle: 'index of' });
  assert.strictEqual(r.url, 'https://www.google.com/search?q=' + encodeURIComponent('site:example.com intitle:"index of"'));
});

/* ---------------- core: analysis ---------------- */
test('UT-19 unscoped queries produce a warning, scoped queries do not', () => {
  assert.ok(Core.buildQuery({ keywords: 'x' }).warnings.some(w => /not scoped/.test(w)));
  assert.ok(!Core.buildQuery({ keywords: 'x', site: 'example.com' }).warnings.some(w => /not scoped/.test(w)));
});
test('UT-20 term count includes words inside phrases and ignores OR and brackets', () => {
  assert.strictEqual(Core.countTerms('"a b c" (x OR y) site:example.com'), 6);
});
test('UT-21 over-long queries warn about the 32-term limit', () => {
  const words = Array.from({ length: 40 }, (_, i) => 'w' + i).join(' ');
  assert.ok(Core.buildQuery({ keywords: words, site: 'example.com' }).warnings.some(w => /terms/.test(w)));
});
test('UT-22 tokenizer recognises operators, negation, phrases, OR and groups', () => {
  const t = Core.tokenize('-site:a.com intitle:"index of" (x OR "y z") plain');
  assert.deepStrictEqual(t.map(x => x.type), ['operator', 'operator', 'group', 'term', 'or', 'phrase', 'group', 'term']);
  assert.ok(t[0].negated && t[0].op === 'site');
  assert.strictEqual(t[1].value, 'index of');
});
test('UT-23 explainToken describes an operator in plain language', () => {
  const e = Core.explainToken(Core.tokenize('filetype:pdf')[0]);
  assert.match(e.text, /file type is \.pdf/);
});

/* ---------------- core: templates ---------------- */
test('UT-24 fillTemplate inserts the normalised domain everywhere', () => {
  const r = Core.fillTemplate('(site:s3.amazonaws.com) "{site}" site:{site}', 'HTTP://Example.com/');
  assert.strictEqual(r.query, '(site:s3.amazonaws.com) "example.com" site:example.com'); assert.ok(r.filled);
});
test('UT-25 fillTemplate with no domain drops the scope instead of leaving a placeholder', () => {
  const r = Core.fillTemplate('site:{site} intitle:"index of /"', '');
  assert.strictEqual(r.query, 'intitle:"index of /"'); assert.ok(!r.filled);
});
test('UT-26 fillTemplate reports an invalid domain', () => {
  assert.ok(Core.fillTemplate('site:{site} x', 'bad domain').error);
});

/* ---------------- template library integrity ---------------- */
test('UT-27 library has unique ids and every category is populated', () => {
  const ids = Lib.TEMPLATES.map(t => t.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  Lib.CATEGORIES.forEach(c => assert.ok(Lib.TEMPLATES.some(t => t.category === c.id), c.id));
});
test('UT-28 every template has all educational fields and a valid risk level', () => {
  Lib.TEMPLATES.forEach(t => {
    ['id', 'risk', 'title', 'query', 'what', 'reveals', 'why', 'fix'].forEach(k => assert.ok(t[k] && t[k].length > 2, t.id + ' missing ' + k));
    assert.ok(Lib.CATEGORIES.some(c => c.id === t.category), t.id + ' has unknown category');
    assert.ok(Lib.RISK_ORDER[t.risk], t.id + ' bad risk');
  });
});
test('UT-29 every template is scoped with a {site} placeholder', () => {
  Lib.TEMPLATES.forEach(t => assert.ok(/\{site\}/.test(t.query), t.id));
});
test('UT-30 every template produces a valid, in-limit query when filled', () => {
  Lib.TEMPLATES.forEach(t => {
    const f = Core.fillTemplate(t.query, 'example.com');
    assert.ok(f.filled && !f.error, t.id);
    assert.ok(f.query.indexOf('{') < 0, t.id + ' left a placeholder');
    const a = Core.analyze(f.query);
    assert.ok(a.termCount <= Core.LIMITS.maxTerms, t.id + ' has ' + a.termCount + ' terms');
    assert.ok(a.scoped || /site:/.test(f.query), t.id + ' not scoped');
    assert.ok(Core.toGoogleUrl(f.query).length < Core.LIMITS.maxUrlLength, t.id);
    assert.strictEqual((f.query.match(/"/g) || []).length % 2, 0, t.id + ' has unbalanced quotes');
    assert.strictEqual((f.query.match(/\(/g) || []).length, (f.query.match(/\)/g) || []).length, t.id + ' has unbalanced brackets');
  });
});

/* ---------------- suggestion helper ---------------- */
test('UT-31 suggest maps "exposed backup files" to backup operators and templates', () => {
  const s = Suggest.suggest('exposed backup files');
  assert.ok(s.operators.some(o => o.field === 'filetype' && /bak/.test(o.value)));
  assert.ok(s.templates.some(t => t.category === 'backup'));
});
test('UT-32 suggest returns nothing for unrelated text and does not throw on empty input', () => {
  assert.strictEqual(Suggest.suggest('banana smoothie recipe').matched, 0);
  assert.strictEqual(Suggest.suggest('').matched, 0);
});
test('UT-33 suggestions never contain a third-party organisation name', () => {
  const blob = JSON.stringify(Suggest.RULES);
  assert.ok(!/\.(gov|mil)\b/i.test(blob));
});

/* ---------------- storage ---------------- */
function fakeBackend() {
  const m = {};
  return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } };
}
test('UT-34 profile creation validates, trims and rejects duplicates', () => {
  const s = createStorage(fakeBackend());
  assert.ok(s.createProfile('   ', '').error);
  const a = s.createProfile('  Asha   Rao ', 'BCA-01!');
  assert.strictEqual(a.profile.name, 'Asha Rao'); assert.strictEqual(a.profile.roll, 'BCA-01');
  assert.ok(s.createProfile('asha rao', '').error);
});
test('UT-35 history is kept separate for each profile', () => {
  const s = createStorage(fakeBackend());
  const a = s.createProfile('A', '').profile, b = s.createProfile('B', '').profile;
  s.addHistory(a.id, { query: 'site:a.com x' });
  assert.strictEqual(s.getHistory(a.id).length, 1); assert.strictEqual(s.getHistory(b.id).length, 0);
});
test('UT-36 history is capped at 200 entries, newest first', () => {
  const s = createStorage(fakeBackend()); const p = s.createProfile('A', '').profile;
  for (let i = 0; i < 210; i++) s.addHistory(p.id, { query: 'q' + i });
  const h = s.getHistory(p.id);
  assert.strictEqual(h.length, 200); assert.strictEqual(h[0].query, 'q209');
});
test('UT-37 notes and status can be updated and entries deleted', () => {
  const s = createStorage(fakeBackend()); const p = s.createProfile('A', '').profile;
  const e = s.addHistory(p.id, { query: 'x' }).entry;
  s.updateHistory(p.id, e.id, { note: 'checked', status: 'Nothing found' });
  assert.strictEqual(s.getHistory(p.id)[0].note, 'checked');
  s.removeHistory(p.id, e.id); assert.strictEqual(s.getHistory(p.id).length, 0);
});
test('UT-38 saving without a profile or without a query is refused', () => {
  const s = createStorage(fakeBackend());
  assert.ok(s.addHistory(null, { query: 'x' }).error);
  const p = s.createProfile('A', '').profile;
  assert.ok(s.addHistory(p.id, { query: '' }).error);
});
test('UT-39 CSV export neutralises spreadsheet formula injection and escapes quotes', () => {
  const s = createStorage(fakeBackend());
  assert.strictEqual(s.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.strictEqual(s.csvCell('plain'), '"plain"');
});
test('UT-40 corrupt stored JSON does not crash the app', () => {
  const b = fakeBackend(); b.setItem('dorkbit.profiles', '{not json');
  const s = createStorage(b); assert.deepStrictEqual(s.listProfiles(), []);
});
test('UT-41 deleting a profile removes its history and clears the active profile', () => {
  const s = createStorage(fakeBackend()); const p = s.createProfile('A', '').profile;
  s.addHistory(p.id, { query: 'x' }); s.deleteProfile(p.id);
  assert.strictEqual(s.getHistory(p.id).length, 0); assert.strictEqual(s.getActive(), null);
});
test('UT-42 acknowledgement is remembered', () => {
  const s = createStorage(fakeBackend()); assert.ok(!s.hasAcknowledged()); s.acknowledge(); assert.ok(s.hasAcknowledged());
});
