/*!
 * DorkBit suggestion helper. A transparent, rule-based matcher that turns a
 * plain-language description ("exposed backup files") into suggested operators
 * and matching library templates. It runs entirely in the browser; no text is
 * sent anywhere. It never names a third-party organisation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./templates.js'));
  else root.DorkSuggest = factory(root.DorkTemplates);
})(typeof self !== 'undefined' ? self : this, function (Templates) {
  'use strict';

  var RULES = [
    { words: ['backup', 'backups', 'bak', 'old copy', 'archive'], ops: [
        { field: 'filetype', value: 'bak, old, zip', why: 'Backup and archive extensions are the usual leftovers.' },
        { field: 'inurl', value: 'backup', why: 'Folders named backup are a common sign of exposure.' }], cats: ['backup'] },
    { words: ['sql', 'dump', 'database', 'db'], ops: [
        { field: 'filetype', value: 'sql, db, sqlite', why: 'Database dumps and embedded database files.' },
        { field: 'intext', value: 'INSERT INTO', why: 'Dumps contain INSERT statements.' }], cats: ['backup', 'db'] },
    { words: ['login', 'signin', 'sign in', 'portal'], ops: [
        { field: 'inurl', value: 'login', why: 'Login pages usually have login in the path.' },
        { field: 'intitle', value: 'log in', why: 'Page titles on login forms are predictable.' }], cats: ['login'] },
    { words: ['admin', 'administrator', 'console', 'dashboard', 'panel'], ops: [
        { field: 'inurl', value: 'admin', why: 'Administration paths are widely shared by frameworks.' }], cats: ['login'] },
    { words: ['directory', 'listing', 'index of', 'folder', 'folders'], ops: [
        { field: 'intitle', value: 'index of /', why: 'Web servers title generated listings "Index of".' }], cats: ['dir'] },
    { words: ['config', 'configuration', 'env', 'settings', 'secret', 'secrets', 'credentials'], ops: [
        { field: 'filetype', value: 'env, conf, ini, yml', why: 'Typical configuration extensions.' },
        { field: 'intext', value: 'password', why: 'Configuration files often include the word password.' }], cats: ['config'] },
    { words: ['key', 'keys', 'token', 'tokens', 'api'], ops: [
        { field: 'intext', value: 'api_key', why: 'API credentials are commonly stored under this name.' },
        { field: 'filetype', value: 'json, xml, env', why: 'Credentials are stored in data and settings files.' }], cats: ['config', 'code'] },
    { words: ['document', 'documents', 'pdf', 'report', 'reports', 'confidential', 'internal'], ops: [
        { field: 'filetype', value: 'pdf, doc, docx', why: 'Common document formats.' },
        { field: 'intext', value: 'confidential', why: 'Markings such as confidential show intent to restrict.' }], cats: ['docs'] },
    { words: ['spreadsheet', 'excel', 'xls', 'xlsx', 'csv'], ops: [
        { field: 'filetype', value: 'xls, xlsx, csv', why: 'Spreadsheet and CSV formats.' }], cats: ['docs', 'db'] },
    { words: ['log', 'logs', 'logging', 'audit'], ops: [
        { field: 'filetype', value: 'log', why: 'Log files use the .log extension.' },
        { field: 'intext', value: 'error', why: 'Error lines show what the system reveals.' }], cats: ['db'] },
    { words: ['error', 'errors', 'exception', 'debug', 'stack trace', 'warning'], ops: [
        { field: 'intext', value: 'Fatal error', why: 'A typical PHP error marker.' },
        { field: 'intext', value: 'sql syntax near', why: 'A typical database error marker.' }], cats: ['err'] },
    { words: ['git', 'repository', 'repo', 'source', 'svn', 'code'], ops: [
        { field: 'inurl', value: '.git', why: 'Version control folders sit under .git.' },
        { field: 'intitle', value: 'index of', why: 'A listing of the folder makes it downloadable.' }], cats: ['code'] },
    { words: ['cloud', 'bucket', 's3', 'storage', 'paste', 'pastebin'], ops: [
        { field: 'phrase', value: 'your-domain', why: 'Search third-party sites for mentions of your own domain.' }], cats: ['cloud'] },
    { words: ['email', 'emails', 'contact', 'contacts', 'staff'], ops: [
        { field: 'intext', value: '@', why: 'Addresses contain an at sign.' },
        { field: 'filetype', value: 'pdf, xls, docx', why: 'Contact lists hide in documents.' }], cats: ['docs'] },
    { words: ['recent', 'new', 'latest', 'this year'], ops: [
        { field: 'after', value: '', why: 'Add a date so that only recent exposure is shown.' }], cats: [] }
  ];

  function suggest(text) {
    var q = String(text || '').toLowerCase();
    var hits = [], opMap = {}, cats = {};
    RULES.forEach(function (r) {
      var matched = r.words.filter(function (w) { return new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(q); });
      if (!matched.length) return;
      hits.push({ matched: matched, rule: r });
      r.ops.forEach(function (o) {
        var key = o.field + '=' + o.value;
        if (!opMap[key]) opMap[key] = { field: o.field, value: o.value, why: o.why };
      });
      r.cats.forEach(function (c) { cats[c] = (cats[c] || 0) + matched.length; });
    });
    var ops = Object.keys(opMap).map(function (k) { return opMap[k]; });
    var templates = Templates.TEMPLATES.filter(function (t) { return cats[t.category]; })
      .sort(function (a, b) { return (cats[b.category] - cats[a.category]) || a.id.localeCompare(b.id); })
      .slice(0, 6);
    return { matched: hits.length, operators: ops, templates: templates };
  }

  return { RULES: RULES, suggest: suggest };
});
