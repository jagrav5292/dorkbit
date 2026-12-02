/*!
 * DorkBit storage layer. Profiles and history live in the browser's
 * localStorage only. Every call is wrapped in try/catch because storage can be
 * blocked (private mode) or full; the app then falls back to memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.DorkStorage = factory;
})(typeof self !== 'undefined' ? self : this, function createStorage(backend) {
  'use strict';

  var memory = {};
  var store = backend || {
    getItem: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return memory[k] || null; } },
    setItem: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { memory[k] = v; } },
    removeItem: function (k) { try { window.localStorage.removeItem(k); } catch (e) { delete memory[k]; } }
  };

  var KEYS = { profiles: 'dorkbit.profiles', active: 'dorkbit.active', ack: 'dorkbit.ack', prefs: 'dorkbit.prefs' };
  var MAX_HISTORY = 200;

  function read(key, fallback) {
    try { var raw = store.getItem(key); return raw ? JSON.parse(raw) : fallback; }
    catch (e) { return fallback; }
  }
  function write(key, value) { store.setItem(key, JSON.stringify(value)); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function histKey(pid) { return 'dorkbit.history.' + pid; }

  /* ---- authorised-use acknowledgement ---- */
  function hasAcknowledged() { return read(KEYS.ack, null) !== null; }
  function acknowledge() { write(KEYS.ack, { at: new Date().toISOString(), version: 1 }); }

  /* ---- preferences ---- */
  function getPrefs() { return Object.assign({ scopeGuard: true, lastSite: '' }, read(KEYS.prefs, {})); }
  function setPrefs(p) { write(KEYS.prefs, Object.assign(getPrefs(), p)); }

  /* ---- profiles ---- */
  function listProfiles() { return read(KEYS.profiles, []); }
  function createProfile(name, roll) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    roll = String(roll || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 20);
    if (!name) return { error: 'Enter a name for the profile.' };
    var profiles = listProfiles();
    if (profiles.some(function (p) { return p.name.toLowerCase() === name.toLowerCase(); }))
      return { error: 'A profile with that name already exists on this browser.' };
    var p = { id: uid(), name: name, roll: roll, created: new Date().toISOString() };
    profiles.push(p); write(KEYS.profiles, profiles); write(KEYS.active, p.id);
    return { profile: p };
  }
  function getActive() {
    var id = read(KEYS.active, null);
    return listProfiles().filter(function (p) { return p.id === id; })[0] || null;
  }
  function setActive(id) { write(KEYS.active, id); }
  function deleteProfile(id) {
    write(KEYS.profiles, listProfiles().filter(function (p) { return p.id !== id; }));
    store.removeItem(histKey(id));
    if (read(KEYS.active, null) === id) store.removeItem(KEYS.active);
  }

  /* ---- history ---- */
  function getHistory(pid) { return pid ? read(histKey(pid), []) : []; }
  function addHistory(pid, entry) {
    if (!pid) return { error: 'Create a student profile first.' };
    var list = getHistory(pid);
    var e = {
      id: uid(), ts: new Date().toISOString(),
      query: String(entry.query || '').slice(0, 2000),
      source: entry.source || 'builder', templateId: entry.templateId || '',
      action: entry.action || 'saved', status: entry.status || 'Not reviewed', note: ''
    };
    if (!e.query) return { error: 'Nothing to save.' };
    list.unshift(e);
    if (list.length > MAX_HISTORY) list.length = MAX_HISTORY;
    write(histKey(pid), list);
    return { entry: e };
  }
  function updateHistory(pid, id, patch) {
    var list = getHistory(pid);
    list.forEach(function (e) {
      if (e.id === id) {
        if (patch.note !== undefined) e.note = String(patch.note).slice(0, 500);
        if (patch.status !== undefined) e.status = String(patch.status).slice(0, 40);
      }
    });
    write(histKey(pid), list);
  }
  function removeHistory(pid, id) { write(histKey(pid), getHistory(pid).filter(function (e) { return e.id !== id; })); }
  function clearHistory(pid) { write(histKey(pid), []); }

  function exportJson(pid) {
    var p = listProfiles().filter(function (x) { return x.id === pid; })[0];
    return JSON.stringify({ app: 'DorkBit', exported: new Date().toISOString(), profile: p ? { name: p.name, roll: p.roll } : null, history: getHistory(pid) }, null, 2);
  }
  function csvCell(v) {
    v = String(v === undefined ? '' : v);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;        // neutralise spreadsheet formula injection
    return '"' + v.replace(/"/g, '""') + '"';
  }
  function exportCsv(pid) {
    var rows = [['time', 'source', 'action', 'status', 'query', 'note']];
    getHistory(pid).forEach(function (e) { rows.push([e.ts, e.source, e.action, e.status, e.query, e.note]); });
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }

  return {
    hasAcknowledged: hasAcknowledged, acknowledge: acknowledge,
    getPrefs: getPrefs, setPrefs: setPrefs,
    listProfiles: listProfiles, createProfile: createProfile, getActive: getActive, setActive: setActive, deleteProfile: deleteProfile,
    getHistory: getHistory, addHistory: addHistory, updateHistory: updateHistory, removeHistory: removeHistory, clearHistory: clearHistory,
    exportJson: exportJson, exportCsv: exportCsv, csvCell: csvCell, MAX_HISTORY: MAX_HISTORY
  };
});
