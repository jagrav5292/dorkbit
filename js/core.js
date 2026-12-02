/*!
 * DorkBit core: operator catalogue, input sanitising, query assembly,
 * tokenising and validation. Pure functions, no DOM access, so the same
 * file runs in the browser and under Node for unit tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DorkCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 1. Operator catalogue (drives form labels and educational notes)
   * ------------------------------------------------------------------ */
  var OPERATORS = {
    site: {
      label: 'site:', field: 'site', placeholder: 'example.com',
      what: 'Restricts results to one domain, sub-domain or top-level domain.',
      reveals: 'Everything a search engine has indexed for that host, which is the attacker-visible public footprint.',
      hygiene: 'Always scope a dork to a domain you own. site: is also the quickest way to audit what Google already knows about your own organisation.'
    },
    filetype: {
      label: 'filetype:', field: 'filetype', placeholder: 'pdf, xlsx, log',
      what: 'Restricts results to documents with a given file extension.',
      reveals: 'Documents, spreadsheets, logs, backups and configuration files that were published, usually by mistake.',
      hygiene: 'Review which file types your web server serves publicly. Internal spreadsheets and logs rarely belong on a public site.'
    },
    intitle: {
      label: 'intitle:', field: 'intitle', placeholder: 'index of',
      what: 'Matches pages whose HTML <title> contains the phrase.',
      reveals: 'Auto-generated pages such as directory listings and admin consoles, which have very recognisable titles.',
      hygiene: 'Default titles from servers and admin tools are fingerprints. Disable directory listing and customise or restrict admin pages.'
    },
    inurl: {
      label: 'inurl:', field: 'inurl', placeholder: 'admin',
      what: 'Matches pages whose URL contains the text.',
      reveals: 'Predictable paths such as /admin, /backup or /wp-content/uploads that expose functionality or data.',
      hygiene: 'Predictable paths are easy to find. Put sensitive paths behind authentication instead of relying on obscurity.'
    },
    intext: {
      label: 'intext:', field: 'intext', placeholder: 'confidential',
      what: 'Matches pages whose visible body text contains the phrase.',
      reveals: 'Markings such as "confidential" or error strings, and configuration keys that leaked into indexed text.',
      hygiene: 'Documents marked confidential should never be reachable by a crawler. Check robots rules and access control.'
    },
    inanchor: {
      label: 'inanchor:', field: 'inanchor', placeholder: 'login',
      what: 'Matches pages that are linked to with the given anchor text.',
      reveals: 'How other pages describe a target, which can surface forgotten login or portal pages.',
      hygiene: 'Use it to see which of your internal pages are being linked to publicly.'
    },
    after: {
      label: 'after:', field: 'after', placeholder: '2025-01-01',
      what: 'Restricts results to pages indexed or published after a date (YYYY-MM-DD).',
      reveals: 'Recently exposed content, useful for checking whether a recent deployment leaked something.',
      hygiene: 'Run date-limited dorks after each release to catch fresh exposure quickly.'
    },
    before: {
      label: 'before:', field: 'before', placeholder: '2025-12-31',
      what: 'Restricts results to pages indexed or published before a date (YYYY-MM-DD).',
      reveals: 'Old, forgotten content that is still indexed.',
      hygiene: 'Stale pages are often unmaintained. Remove them or request de-indexing.'
    },
    exclude: {
      label: '-', field: 'exclude',
      what: 'A minus sign in front of a term or operator removes matching results.',
      reveals: 'Nothing by itself; it reduces noise so the interesting results are easier to see.',
      hygiene: 'Exclude known-good areas (for example a public blog) so that unexpected exposure stands out.'
    },
    phrase: {
      label: '"..."', field: 'phrase',
      what: 'Quotes force an exact phrase match.',
      reveals: 'Exact error messages and key names.',
      hygiene: 'Search for the exact text of your own error pages to see whether they are indexed.'
    },
    or: {
      label: 'OR', field: 'or',
      what: 'OR (capital letters) matches either side. DorkBit groups alternatives in brackets.',
      reveals: 'Several variants of one exposure in a single query.',
      hygiene: 'Combine file-type variants (xls OR xlsx) so one query covers them all.'
    }
  };

  var SEARCH_OPERATOR_NAMES = ['site', 'filetype', 'ext', 'intitle', 'inurl', 'intext',
    'inanchor', 'allintitle', 'allinurl', 'allintext', 'before', 'after'];

  var LIMITS = { maxTerms: 32, maxUrlLength: 2048, maxValueLength: 120 };

  /* ------------------------------------------------------------------ *
   * 2. Sanitising helpers
   * ------------------------------------------------------------------ */
  function cleanValue(v) {
    if (v === undefined || v === null) return '';
    return String(v)
      .replace(/[\u0000-\u001f\u007f]/g, ' ')   // control characters
      .replace(/["“”]/g, '')          // quotes cannot be escaped in Google syntax
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, LIMITS.maxValueLength);
  }

  function splitList(v) {
    return cleanValue(String(v || '').replace(/\n/g, ',')).split(',')
      .map(function (s) { return s.trim(); }).filter(Boolean);
  }

  /** Wrap in quotes when the value has whitespace or characters that split a token. */
  function quoteIfNeeded(v) {
    v = cleanValue(v);
    if (!v) return '';
    return /[\s()|]/.test(v) ? '"' + v + '"' : v;
  }

  /** Normalise a domain: strip scheme, path, port and trailing dots. */
  function normalizeDomain(input) {
    var raw = cleanValue(input).toLowerCase();
    if (!raw) return { value: '', error: null };
    raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')   // scheme
             .replace(/^www\./, '')
             .replace(/[\/?#].*$/, '')                  // path / query / hash
             .replace(/:\d+$/, '')                      // port
             .replace(/\.+$/, '');
    if (/^\.[a-z]{2,24}$/.test(raw)) return { value: raw, error: null };   // TLD such as .gov
    var re = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
    if (!re.test(raw)) return { value: '', error: 'Enter a valid domain such as example.com (no spaces or special characters).' };
    return { value: raw, error: null };
  }

  function normalizeFiletypes(input) {
    var out = [], errors = [];
    splitList(input).forEach(function (t) {
      var x = t.toLowerCase().replace(/^\./, '');
      if (/^[a-z0-9]{1,10}$/.test(x)) { if (out.indexOf(x) < 0) out.push(x); }
      else errors.push('"' + t + '" is not a valid file extension.');
    });
    return { values: out, errors: errors };
  }

  function isValidDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }

  /* ------------------------------------------------------------------ *
   * 3. Tokeniser (used for highlighting, explanations and term counting)
   * ------------------------------------------------------------------ */
  var TOKEN_RE = new RegExp(
    '(-?)(' + SEARCH_OPERATOR_NAMES.join('|') + '):("[^"]*"|[^\\s()]+)' + // operator:value
    '|(-?"[^"]*")' +                                                       // quoted phrase
    '|(\\bOR\\b)' +                                                        // OR
    '|([()])' +                                                            // grouping
    '|(-?[^\\s()"]+)', 'g');                                               // plain term

  function tokenize(query) {
    var tokens = [], m, q = String(query || '');
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(q)) !== null) {
      if (m[2]) tokens.push({ type: 'operator', op: m[2], value: m[3].replace(/^"|"$/g, ''), negated: m[1] === '-', raw: m[0] });
      else if (m[4]) tokens.push({ type: 'phrase', value: m[4].replace(/^-?"|"$/g, ''), negated: m[4][0] === '-', raw: m[4] });
      else if (m[5]) tokens.push({ type: 'or', raw: m[5] });
      else if (m[6]) tokens.push({ type: 'group', raw: m[6] });
      else if (m[7]) tokens.push({ type: 'term', value: m[7].replace(/^-/, ''), negated: m[7][0] === '-', raw: m[7] });
    }
    return tokens;
  }

  function countTerms(query) {
    var n = 0;
    tokenize(query).forEach(function (t) {
      if (t.type === 'or' || t.type === 'group') return;
      var v = t.value || '';
      n += Math.max(1, v.split(/\s+/).filter(Boolean).length);
    });
    return n;
  }

  function explainToken(t) {
    var neg = t.negated ? 'Excludes results where ' : 'Matches results where ';
    if (t.type === 'operator') {
      var info = OPERATORS[t.op] || (t.op === 'ext' ? OPERATORS.filetype : null);
      var base = {
        site: 'the domain is ' + t.value,
        filetype: 'the file type is .' + t.value,
        ext: 'the file extension is .' + t.value,
        intitle: 'the page title contains "' + t.value + '"',
        inurl: 'the URL contains "' + t.value + '"',
        intext: 'the page text contains "' + t.value + '"',
        inanchor: 'link anchor text contains "' + t.value + '"',
        allintitle: 'the title contains all of the words "' + t.value + '"',
        allinurl: 'the URL contains all of the words "' + t.value + '"',
        allintext: 'the text contains all of the words "' + t.value + '"',
        after: 'the page dates from after ' + t.value,
        before: 'the page dates from before ' + t.value
      }[t.op];
      return { title: (t.negated ? '-' : '') + t.op + ':', text: neg + base + '.', info: info || null };
    }
    if (t.type === 'phrase') return { title: '"' + t.value + '"', text: neg + 'the exact phrase "' + t.value + '" appears.', info: OPERATORS.phrase };
    if (t.type === 'or') return { title: 'OR', text: 'Either the term before or after OR may match.', info: OPERATORS.or };
    if (t.type === 'group') return { title: t.raw, text: 'Groups alternatives so OR applies to the right terms.', info: null };
    return { title: t.value, text: neg + 'the word "' + t.value + '" appears.', info: null };
  }

  /* ------------------------------------------------------------------ *
   * 4. Query assembly
   * ------------------------------------------------------------------ */
  function group(parts) {
    return parts.length > 1 ? '(' + parts.join(' OR ') + ')' : parts[0];
  }

  function buildQuery(input) {
    input = input || {};
    var parts = [], errors = [], warnings = [];

    // Free keywords
    var kw = cleanValue(input.keywords);
    if (kw) parts.push(kw);

    // Exact phrase
    var ph = cleanValue(input.phrase);
    if (ph) parts.push('"' + ph + '"');

    // Any-of group
    var any = splitList(input.anyOf).map(quoteIfNeeded);
    if (any.length) parts.push(group(any));

    // site:
    var dom = normalizeDomain(input.site);
    if (dom.error) errors.push({ field: 'site', message: dom.error });
    else if (dom.value) parts.push('site:' + dom.value);

    // filetype:
    var ft = normalizeFiletypes(input.filetype);
    ft.errors.forEach(function (e) { errors.push({ field: 'filetype', message: e }); });
    if (ft.values.length) parts.push(group(ft.values.map(function (x) { return 'filetype:' + x; })));

    // intitle / inurl / intext / inanchor
    ['intitle', 'inurl', 'intext', 'inanchor'].forEach(function (op) {
      var v = cleanValue(input[op]);
      if (v) parts.push(op + ':' + quoteIfNeeded(v));
    });

    // Dates
    var after = cleanValue(input.after), before = cleanValue(input.before);
    if (after && !isValidDate(after)) errors.push({ field: 'after', message: 'after: needs a real date in YYYY-MM-DD format.' });
    if (before && !isValidDate(before)) errors.push({ field: 'before', message: 'before: needs a real date in YYYY-MM-DD format.' });
    if (after && before && isValidDate(after) && isValidDate(before) && after > before)
      errors.push({ field: 'before', message: 'before: date must not be earlier than after: date.' });
    if (after && isValidDate(after)) parts.push('after:' + after);
    if (before && isValidDate(before)) parts.push('before:' + before);

    // Exclusions
    splitList(input.excludeTerms).forEach(function (t) { parts.push('-' + quoteIfNeeded(t.replace(/^-+/, ''))); });
    splitList(input.excludeSites).forEach(function (s) {
      var d = normalizeDomain(s);
      if (d.error) errors.push({ field: 'excludeSites', message: '"' + s + '" is not a valid domain to exclude.' });
      else parts.push('-site:' + d.value);
    });
    var xf = normalizeFiletypes(input.excludeFiletypes);
    xf.errors.forEach(function (e) { errors.push({ field: 'excludeFiletypes', message: e }); });
    xf.values.forEach(function (x) { parts.push('-filetype:' + x); });

    var query = parts.join(' ').replace(/\s+/g, ' ').trim();
    var a = analyze(query, { hasSiteInput: !!dom.value });
    return {
      query: query,
      tokens: tokenize(query),
      errors: errors,
      warnings: warnings.concat(a.warnings),
      termCount: a.termCount,
      scoped: a.scoped,
      empty: query.length === 0,
      url: query ? toGoogleUrl(query) : ''
    };
  }

  /** Warnings that apply to any finished query string (builder or template). */
  function analyze(query, ctx) {
    var warnings = [];
    var tokens = tokenize(query);
    var scoped = tokens.some(function (t) { return t.type === 'operator' && t.op === 'site' && !t.negated; });
    var terms = countTerms(query);
    if (query && !scoped)
      warnings.push('This query is not scoped with site:. Only search for content on domains you own or are authorised to assess.');
    if (terms > LIMITS.maxTerms)
      warnings.push('The query has ' + terms + ' terms. Google ignores words beyond roughly ' + LIMITS.maxTerms + ', so shorten it.');
    if (toGoogleUrl(query).length > LIMITS.maxUrlLength)
      warnings.push('The generated URL is longer than ' + LIMITS.maxUrlLength + ' characters and may be rejected.');
    var onlyNeg = tokens.length > 0 && tokens.every(function (t) { return t.negated; });
    if (onlyNeg) warnings.push('A query made only of exclusions returns nothing useful. Add at least one positive term.');
    if (/\bor\b/.test(query))
      warnings.push('Use capital OR. Lower-case "or" is treated as an ordinary word by Google.');
    return { warnings: warnings, termCount: terms, scoped: scoped };
  }

  function toGoogleUrl(query) {
    return 'https://www.google.com/search?q=' + encodeURIComponent(query);
  }

  /** Replace {site} in a template; returns the final query string. */
  function fillTemplate(pattern, siteInput) {
    var d = normalizeDomain(siteInput);
    if (d.error) return { query: pattern, error: d.error, filled: false };
    if (!d.value) return { query: pattern.replace(/site:\{site\}\s*/g, '').replace(/\{site\}/g, '').replace(/""/g, '').replace(/\s+/g, ' ').trim(), error: null, filled: false };
    return { query: pattern.replace(/\{site\}/g, d.value), error: null, filled: true };
  }

  return {
    OPERATORS: OPERATORS, LIMITS: LIMITS,
    cleanValue: cleanValue, splitList: splitList, quoteIfNeeded: quoteIfNeeded,
    normalizeDomain: normalizeDomain, normalizeFiletypes: normalizeFiletypes, isValidDate: isValidDate,
    tokenize: tokenize, countTerms: countTerms, explainToken: explainToken,
    buildQuery: buildQuery, analyze: analyze, toGoogleUrl: toGoogleUrl, fillTemplate: fillTemplate
  };
});
