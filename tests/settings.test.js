'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const plugin = fs.readFileSync(require.resolve('../kp-rating.js'), 'utf8');
const domains = ['kinopoisk.ru', 'kinopoiskapiunofficial.tech', 'api.poiskkino.dev'];
function boot(old) {
  const entries = {}, store = {kpr_source: old};
  const Lampa = {Listener: {follow() {}}, Storage: {get(k, d) {return store[k] ?? d;}, set(k,v) {store[k]=v;}}, SettingsApi: {addComponent() {}, addParam(d) {entries[d.param.name] = d;}}};
  vm.runInNewContext(plugin, {window: {Lampa}});
  return {entries,store};
}
// Value resolution used by Lampa Settings.Params.update on section open.
function display({values, default: d}, key = d) {
  return typeof values === 'string' ? key : values[key] || values[d];
}
test('API input renders blank or entered text', () => {
  const p = boot().entries.kpr_apikey.param;
  assert.equal(display(p), ''); assert.equal(display(p, 'example'), 'example');
});
test('select persists domain keys and displays the default', () => {
  const p = boot().entries.kpr_source.param;
  assert.deepEqual(Object.keys(p.values), domains); assert.equal(display(p), domains[0]);
});
test('credential change does not throw', () => boot().entries.kpr_apikey.onChange());
test('old source indexes migrate; valid domains remain unchanged', () => {
  domains.forEach((v,i) => {assert.equal(boot(String(i)).store.kpr_source,v); assert.equal(boot(v).store.kpr_source,v);});
});

test('legacy negative-cache keys are purged at startup', () => {
  const keys = ['kpr15_i42','kpr16_dbman','kpr17_dbman','kpr18_dbman','kpr19_dbman','kpr20_i42'];
  const removed = [];
  const store = {
    length: keys.length,
    key(i) {return keys[i];},
    getItem(k) {return keys.includes(k) ? '{}' : null;},
    setItem() {},
    removeItem(k) {removed.push(k);}
  };
  const Lampa = {Listener: {follow() {}}, Storage: {field() {return true;}}, SettingsApi: {addComponent() {}, addParam() {}}};
  vm.runInNewContext(plugin, {window: {Lampa, localStorage: store}});
  assert.deepEqual(removed.sort(), ['kpr15_i42','kpr16_dbman','kpr17_dbman','kpr18_dbman','kpr19_dbman']);
});
