/*! DorkBit user interface. Vanilla JS, no framework, no network calls. */
(function () {
  'use strict';

  var Core = window.DorkCore, Lib = window.DorkTemplates, Suggest = window.DorkSuggest;
  var store = window.DorkStorage();
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- tiny DOM helper (never uses innerHTML with user data) ---------- */
  function el(tag, props) {
    var node = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      if (k === 'class') node.className = props[k];
      else if (k === 'text') node.textContent = props[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), props[k]);
      else node.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  var FIELDS = ['site', 'keywords', 'phrase', 'anyOf', 'filetype', 'intitle', 'inurl', 'intext', 'inanchor',
                'after', 'before', 'excludeTerms', 'excludeSites', 'excludeFiletypes'];

  var state = { override: null, current: null };

  /* ---------- toast ---------- */
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------- clipboard ---------- */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    var ta = el('textarea', { 'aria-hidden': 'true' }); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta); return ok;
  }

  /* ---------- query rendering ---------- */
  function renderQueryInto(box, tokens) {
    clear(box);
    tokens.forEach(function (t, i) {
      // No space after "(" or before ")" so the display matches the copied query exactly.
      var prev = tokens[i - 1];
      if (i && !(prev && prev.type === 'group' && prev.raw === '(') && !(t.type === 'group' && t.raw === ')'))
        box.appendChild(document.createTextNode(' '));
      if (t.type === 'operator') {
        box.appendChild(el('span', { class: 't-op', text: (t.negated ? '-' : '') + t.op + ':' }));
        var needsQuotes = /\s/.test(t.value);
        box.appendChild(el('span', { class: 't-val', text: needsQuotes ? '"' + t.value + '"' : t.value }));
      } else if (t.type === 'phrase') box.appendChild(el('span', { class: 't-phrase', text: t.raw }));
      else if (t.type === 'or') box.appendChild(el('span', { class: 't-or', text: 'OR' }));
      else if (t.type === 'group') box.appendChild(el('span', { class: 't-grp', text: t.raw }));
      else box.appendChild(el('span', { class: 't-term' + (t.negated ? ' neg' : ''), text: t.raw }));
    });
  }

  function readForm() {
    var v = {}; FIELDS.forEach(function (f) { v[f] = $('f-' + f).value; }); return v;
  }
  function writeForm(v) { FIELDS.forEach(function (f) { $('f-' + f).value = (v && v[f]) || ''; }); }

  function compute() {
    if (state.override) {
      var a = Core.analyze(state.override.query);
      return { query: state.override.query, tokens: Core.tokenize(state.override.query), errors: [], warnings: a.warnings,
               termCount: a.termCount, scoped: a.scoped, empty: false, url: Core.toGoogleUrl(state.override.query), label: state.override.label, source: state.override.source, templateId: state.override.templateId };
    }
    var r = Core.buildQuery(readForm()); r.source = 'builder'; return r;
  }

  function renderBuilder() {
    var r = compute(); state.current = r;
    FIELDS.forEach(function (f) { var e = $('e-' + f); if (e) e.textContent = ''; });
    r.errors.forEach(function (e) { var n = $('e-' + e.field); if (n) n.textContent = e.message; });

    var box = $('queryBox');
    if (r.empty) { clear(box); box.appendChild(el('span', { class: 'placeholder', text: 'Your query will appear here.' })); }
    else renderQueryInto(box, r.tokens);

    var meta = $('queryMeta'); clear(meta);
    if (!r.empty) {
      if (r.label) meta.appendChild(el('span', { class: 'chip info', text: r.label }));
      meta.appendChild(el('span', { class: 'chip', text: r.termCount + ' / ' + Core.LIMITS.maxTerms + ' terms' }));
      meta.appendChild(el('span', { class: 'chip', text: r.query.length + ' characters' }));
      meta.appendChild(el('span', { class: 'chip ' + (r.scoped ? 'ok' : 'warn'), text: r.scoped ? 'Scoped with site:' : 'Not scoped' }));
    }

    var msgs = $('queryMsgs'); clear(msgs);
    r.errors.forEach(function (e) { msgs.appendChild(el('li', { class: 'm-err', text: e.message })); });
    if (!r.empty) r.warnings.forEach(function (w) { msgs.appendChild(el('li', { class: 'm-warn', text: w })); });

    var ex = $('explainList'); clear(ex);
    if (r.empty) ex.appendChild(el('li', { class: 'muted', text: 'Add a field to see a step-by-step explanation.' }));
    r.tokens.forEach(function (t) {
      if (t.type === 'group') return;
      var info = Core.explainToken(t);
      var li = el('li', null, el('code', { text: info.title }), ' ' + info.text);
      if (info.info && info.info.hygiene) li.appendChild(el('div', { class: 'note', text: 'Why it matters: ' + info.info.hygiene }));
      ex.appendChild(li);
    });
  }

  /* ---------- actions on the current query ---------- */
  function currentOrToast() {
    var r = state.current || compute();
    if (r.empty) { toast('Build a query first.'); return null; }
    if (r.errors.length) { toast('Fix the highlighted fields first.'); return null; }
    return r;
  }
  function canOpen(r) {
    if ($('scopeGuard').checked && !r.scoped) {
      toast('Scope guard is on. Add a site: domain that you own or are authorised to assess.');
      return false;
    }
    return true;
  }
  function logAction(r, action, source, templateId) {
    var p = store.getActive(); if (!p) return false;
    var res = store.addHistory(p.id, { query: r.query, source: source || r.source || 'builder', templateId: templateId || r.templateId || '', action: action });
    if (!res.error) renderHistory();
    return !res.error;
  }
  function doOpen(r, source, templateId) {
    if (!canOpen(r)) return;
    window.open(r.url, '_blank', 'noopener,noreferrer');
    var logged = logAction(r, 'opened', source, templateId);
    toast(logged ? 'Opened in Google and logged to your history.' : 'Opened in Google. Create a profile to log queries.');
  }
  function doCopy(r, source, templateId) {
    copyText(r.query).then(function (ok) {
      toast(ok ? 'Query copied.' : 'Copy failed. Select the text and copy it manually.');
      if (ok) logAction(r, 'copied', source, templateId);
    });
  }
  function doSave(r, source, templateId) {
    if (!store.getActive()) { toast('Create a student profile to save queries.'); openProfile(); return; }
    logAction(r, 'saved', source, templateId); toast('Saved to history.');
  }

  /* ---------- suggestion helper ---------- */
  function runSuggest() {
    var out = $('suggestOut'); clear(out);
    var text = $('suggestInput').value.trim();
    if (!text) { out.appendChild(el('p', { class: 'muted', text: 'Type a short description first.' })); return; }
    var s = Suggest.suggest(text);
    if (!s.matched) { out.appendChild(el('p', { class: 'muted', text: 'No match. Try words such as backup, login, config, log, error, document or directory.' })); return; }
    out.appendChild(el('h4', { text: 'Suggested operators' }));
    var ul = el('ul', { class: 'sug' });
    s.operators.forEach(function (o) {
      var li = el('li', null,
        el('code', { text: o.field + (o.value ? ' = ' + o.value : '') }), ' ' + o.why + ' ',
        el('button', { type: 'button', class: 'link', text: 'Apply', onclick: function () {
          state.override = null;
          if (o.field !== 'phrase' || o.value !== 'your-domain') $('f-' + o.field).value = o.value;
          renderBuilder(); toast('Applied to the form.');
        } }));
      ul.appendChild(li);
    });
    out.appendChild(ul);
    if (s.templates.length) {
      out.appendChild(el('h4', { text: 'Related templates' }));
      var tl = el('ul', { class: 'sug' });
      s.templates.forEach(function (t) {
        tl.appendChild(el('li', null, el('code', { text: t.id }), ' ' + t.title + ' ',
          el('button', { type: 'button', class: 'link', text: 'View', onclick: function () { openTemplate(t.id); } })));
      });
      out.appendChild(tl);
    }
  }

  /* ---------- templates ---------- */
  function siteValue() { return $('t-site').value; }
  function tplQuery(t) { return Core.fillTemplate(t.query, siteValue()); }

  function renderTemplates() {
    var cat = $('t-cat').value, risk = $('t-risk').value, q = $('t-search').value.trim().toLowerCase();
    var tsErr = Core.normalizeDomain(siteValue()).error; $('e-tsite').textContent = tsErr || '';
    var list = Lib.TEMPLATES.filter(function (t) {
      if (cat && t.category !== cat) return false;
      if (risk && t.risk !== risk) return false;
      if (q && (t.title + ' ' + t.what + ' ' + t.query + ' ' + t.id).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    $('t-count').textContent = list.length + ' of ' + Lib.TEMPLATES.length + ' templates shown.';
    var wrap = $('cards'); clear(wrap);
    if (!list.length) wrap.appendChild(el('div', { class: 'panel muted', text: 'No templates match these filters.' }));
    list.forEach(function (t) {
      var f = tplQuery(t);
      var catName = Lib.CATEGORIES.filter(function (c) { return c.id === t.category; })[0].name;
      var qbox = el('code', { class: 'qline' });
      renderQueryInto(qbox, Core.tokenize(f.query));
      wrap.appendChild(el('article', { class: 'card' },
        el('div', { class: 'card-head' }, el('span', { class: 'id', text: t.id }), el('span', { class: 'risk r-' + t.risk.toLowerCase(), text: t.risk + ' risk' })),
        el('h3', { text: t.title }),
        el('p', { class: 'muted small', text: catName }),
        el('p', { text: t.what }),
        qbox,
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'btn small', text: 'Details', onclick: function () { openTemplate(t.id); } }),
          el('button', { type: 'button', class: 'btn small', text: 'Use in builder', onclick: function () { loadTemplate(t.id); } }))));
    });
  }

  function loadTemplate(id) {
    var t = Lib.TEMPLATES.filter(function (x) { return x.id === id; })[0]; if (!t) return;
    var f = tplQuery(t);
    if (f.error) { toast(f.error); return; }
    writeForm({ site: Core.normalizeDomain(siteValue()).value });
    state.override = { query: f.query, label: 'Template ' + t.id, source: 'template', templateId: t.id };
    var d = $('tplDialog'); if (d.open) d.close();
    switchTab('builder'); renderBuilder();
    toast('Template loaded. Editing any field returns to form mode.');
  }

  function openTemplate(id) {
    var t = Lib.TEMPLATES.filter(function (x) { return x.id === id; })[0]; if (!t) return;
    var f = tplQuery(t);
    var r = { query: f.query, tokens: Core.tokenize(f.query), source: 'template', templateId: t.id };
    var a = Core.analyze(f.query); r.scoped = a.scoped; r.url = Core.toGoogleUrl(f.query); r.warnings = a.warnings; r.errors = f.error ? [{ message: f.error }] : []; r.empty = false;
    var qbox = el('div', { class: 'query-box' }); renderQueryInto(qbox, r.tokens);
    var catName = Lib.CATEGORIES.filter(function (c) { return c.id === t.category; })[0].name;
    var body = $('tplBody'); clear(body);
    body.appendChild(el('div', { class: 'row between' },
      el('div', null, el('span', { class: 'id', text: t.id }), ' ', el('span', { class: 'risk r-' + t.risk.toLowerCase(), text: t.risk + ' risk' })),
      el('button', { type: 'button', class: 'btn small', text: 'Close', onclick: function () { $('tplDialog').close(); } })));
    body.appendChild(el('h2', { id: 'tplTitle', text: t.title }));
    body.appendChild(el('p', { class: 'muted small', text: catName }));
    body.appendChild(qbox);
    if (!f.filled) body.appendChild(el('p', { class: 'm-warn small', text: 'Enter your own domain in the Templates tab so this query is scoped with site:.' }));
    [['What it finds', t.what], ['What it can reveal', t.reveals], ['Why it matters', t.why], ['How to fix it', t.fix]].forEach(function (p) {
      body.appendChild(el('h4', { text: p[0] })); body.appendChild(el('p', { text: p[1] }));
    });
    body.appendChild(el('div', { class: 'row' },
      el('button', { type: 'button', class: 'btn primary', text: 'Open in Google', onclick: function () { doOpen(r, 'template', t.id); } }),
      el('button', { type: 'button', class: 'btn', text: 'Copy', onclick: function () { doCopy(r, 'template', t.id); } }),
      el('button', { type: 'button', class: 'btn', text: 'Save', onclick: function () { doSave(r, 'template', t.id); } }),
      el('button', { type: 'button', class: 'btn', text: 'Use in builder', onclick: function () { loadTemplate(t.id); } })));
    $('tplDialog').showModal();
  }

  /* ---------- history ---------- */
  var STATUSES = ['Not reviewed', 'Nothing found', 'Exposure found - fixed', 'Exposure found - reported'];

  function renderHistory() {
    var p = store.getActive(), wrap = $('historyList'); clear(wrap);
    $('historyWho').textContent = p ? 'Showing history for ' + p.name + (p.roll ? ' (' + p.roll + ')' : '') + '. Stored in this browser only.' : 'Create a student profile to start saving queries.';
    ['exportJson', 'exportCsv', 'clearHist'].forEach(function (id) { $(id).disabled = !p; });
    if (!p) { wrap.appendChild(el('p', { class: 'muted', text: 'No active profile.' })); return; }
    var list = store.getHistory(p.id);
    if (!list.length) { wrap.appendChild(el('p', { class: 'muted', text: 'No saved queries yet. Use Save, Copy or Open in Google and they will appear here.' })); return; }
    list.forEach(function (e) {
      var qbox = el('code', { class: 'qline' }); renderQueryInto(qbox, Core.tokenize(e.query));
      var sel = el('select', { 'aria-label': 'Result status', onchange: function () { store.updateHistory(p.id, e.id, { status: sel.value }); toast('Status updated.'); } });
      STATUSES.forEach(function (s) { var o = el('option', { text: s }); if (s === e.status) o.selected = true; sel.appendChild(o); });
      var note = el('input', { type: 'text', maxlength: '500', placeholder: 'Your notes on this query', value: e.note || '', 'aria-label': 'Notes',
        onchange: function () { store.updateHistory(p.id, e.id, { note: note.value }); toast('Note saved.'); } });
      var r = { query: e.query, tokens: Core.tokenize(e.query), url: Core.toGoogleUrl(e.query), scoped: Core.analyze(e.query).scoped };
      wrap.appendChild(el('article', { class: 'hist' },
        el('div', { class: 'row between' },
          el('div', { class: 'row' }, el('span', { class: 'chip', text: e.action }), el('span', { class: 'chip', text: e.source + (e.templateId ? ' ' + e.templateId : '') }),
            el('span', { class: 'muted small', text: new Date(e.ts).toLocaleString() })),
          sel),
        qbox, note,
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'btn small', text: 'Load', onclick: function () {
            state.override = { query: e.query, label: 'From history', source: 'history', templateId: e.templateId };
            writeForm({}); switchTab('builder'); renderBuilder(); } }),
          el('button', { type: 'button', class: 'btn small', text: 'Open', onclick: function () { doOpen(r, 'history', e.templateId); } }),
          el('button', { type: 'button', class: 'btn small', text: 'Copy', onclick: function () { copyText(e.query).then(function (ok) { toast(ok ? 'Query copied.' : 'Copy failed.'); }); } }),
          el('button', { type: 'button', class: 'btn small danger', text: 'Delete', onclick: function () { store.removeHistory(p.id, e.id); renderHistory(); } }))));
    });
  }

  function download(name, mime, content) {
    var blob = new Blob([content], { type: mime }), a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  /* ---------- profile ---------- */
  function renderProfileChip() {
    var p = store.getActive(); $('profileLabel').textContent = p ? p.name : 'Create profile';
  }
  function renderProfileList() {
    var list = $('profileList'); clear(list);
    var active = store.getActive();
    store.listProfiles().forEach(function (p) {
      list.appendChild(el('div', { class: 'prow' },
        el('span', { text: p.name + (p.roll ? ' (' + p.roll + ')' : '') + (active && active.id === p.id ? '  - active' : '') }),
        el('span', { class: 'row' },
          el('button', { type: 'button', class: 'btn small', text: 'Use', onclick: function () { store.setActive(p.id); renderProfileChip(); renderProfileList(); renderHistory(); } }),
          el('button', { type: 'button', class: 'btn small danger', text: 'Delete', onclick: function () {
            if (window.confirm('Delete this profile and its history?')) { store.deleteProfile(p.id); renderProfileChip(); renderProfileList(); renderHistory(); } } }))));
    });
  }
  function openProfile() { $('e-profile').textContent = ''; renderProfileList(); $('profileDialog').showModal(); }

  /* ---------- learn ---------- */
  function renderLearn() {
    var wrap = $('opCards'); clear(wrap);
    var examples = { site: 'site:example.com', filetype: 'filetype:pdf', intitle: 'intitle:"index of"', inurl: 'inurl:admin', intext: 'intext:"confidential"',
      inanchor: 'inanchor:portal', after: 'after:2025-01-01', before: 'before:2025-12-31', exclude: '-site:blog.example.com', phrase: '"internal use only"', or: '(filetype:xls OR filetype:xlsx)' };
    Object.keys(Core.OPERATORS).forEach(function (k) {
      var o = Core.OPERATORS[k], ex = el('code', { class: 'qline' }); renderQueryInto(ex, Core.tokenize(examples[k]));
      wrap.appendChild(el('article', { class: 'card' }, el('h3', null, el('code', { text: o.label })), el('p', { text: o.what }), ex,
        el('h4', { text: 'What it can reveal' }), el('p', { text: o.reveals }), el('h4', { text: 'Hygiene tip' }), el('p', { text: o.hygiene })));
    });
  }

  /* ---------- tabs ---------- */
  function switchTab(name) {
    document.querySelectorAll('.tab').forEach(function (s) { s.hidden = s.id !== 'tab-' + name; });
    document.querySelectorAll('.tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.tab === name)); });
    if (name === 'history') renderHistory();
    try { history.replaceState(null, '', '#' + name); } catch (e) { /* ignore */ }
  }

  /* ---------- init ---------- */
  function init() {
    // acknowledgement gate
    var ack = $('ackDialog');
    $('ackBox').addEventListener('change', function () { $('ackBtn').disabled = !$('ackBox').checked; });
    ack.addEventListener('cancel', function (e) { e.preventDefault(); });
    $('ackForm').addEventListener('submit', function () { store.acknowledge(); });
    if (!store.hasAcknowledged()) ack.showModal();

    // nav
    document.querySelectorAll('.tabs button').forEach(function (b) { b.addEventListener('click', function () { switchTab(b.dataset.tab); }); });
    $('profileBtn').addEventListener('click', openProfile);
    $('profileClose').addEventListener('click', function () { $('profileDialog').close(); });
    $('profileCreate').addEventListener('click', function () {
      var r = store.createProfile($('p-name').value, $('p-roll').value);
      if (r.error) { $('e-profile').textContent = r.error; return; }
      $('p-name').value = ''; $('p-roll').value = ''; $('e-profile').textContent = '';
      renderProfileChip(); renderProfileList(); renderHistory(); toast('Profile created.');
    });

    // builder
    var prefs = store.getPrefs();
    $('scopeGuard').checked = prefs.scopeGuard;
    $('scopeGuard').addEventListener('change', function () {
      store.setPrefs({ scopeGuard: $('scopeGuard').checked });
      if (!$('scopeGuard').checked) toast('Scope guard off. You are responsible for staying within authorised targets.');
    });
    if (prefs.lastSite) { $('f-site').value = prefs.lastSite; $('t-site').value = prefs.lastSite; }
    $('builderForm').addEventListener('input', function (e) {
      state.override = null;
      if (e.target.id === 'f-site') { $('t-site').value = e.target.value; store.setPrefs({ lastSite: e.target.value }); renderTemplates(); }
      renderBuilder();
    });
    $('builderForm').addEventListener('submit', function (e) { e.preventDefault(); });
    $('resetBtn').addEventListener('click', function () { state.override = null; writeForm({ site: $('f-site').value }); renderBuilder(); });
    $('openBtn').addEventListener('click', function () { var r = currentOrToast(); if (r) doOpen(r, r.source, r.templateId); });
    $('copyBtn').addEventListener('click', function () { var r = currentOrToast(); if (r) doCopy(r, r.source, r.templateId); });
    $('saveBtn').addEventListener('click', function () { var r = currentOrToast(); if (r) doSave(r, r.source, r.templateId); });
    $('suggestBtn').addEventListener('click', runSuggest);
    $('suggestInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); runSuggest(); } });

    // templates
    var sel = $('t-cat'); sel.appendChild(el('option', { value: '', text: 'All categories' }));
    Lib.CATEGORIES.forEach(function (c) { sel.appendChild(el('option', { value: c.id, text: c.name })); });
    ['t-cat', 't-risk'].forEach(function (id) { $(id).addEventListener('change', renderTemplates); });
    $('t-search').addEventListener('input', renderTemplates);
    $('t-site').addEventListener('input', function () {
      $('f-site').value = $('t-site').value; store.setPrefs({ lastSite: $('t-site').value });
      if (!state.override) renderBuilder(); renderTemplates();
    });
    $('tplDialog').addEventListener('click', function (e) { if (e.target === $('tplDialog')) $('tplDialog').close(); });

    // history
    $('exportJson').addEventListener('click', function () { var p = store.getActive(); if (p) download('dorkbit-history.json', 'application/json', store.exportJson(p.id)); });
    $('exportCsv').addEventListener('click', function () { var p = store.getActive(); if (p) download('dorkbit-history.csv', 'text/csv', store.exportCsv(p.id)); });
    $('clearHist').addEventListener('click', function () {
      var p = store.getActive(); if (p && window.confirm('Delete all saved queries for ' + p.name + '?')) { store.clearHistory(p.id); renderHistory(); }
    });

    renderProfileChip(); renderBuilder(); renderTemplates(); renderLearn(); renderHistory();
    var start = (location.hash || '').replace('#', '');
    if (['builder', 'templates', 'history', 'learn'].indexOf(start) >= 0) switchTab(start);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
