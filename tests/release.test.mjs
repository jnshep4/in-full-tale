// Release-build smoke test, no browser needed: runs each built index.html's script in Node against
// stubbed DOM and canvas APIs, checks it boots, shows the right title card, and survives a few thousand
// frames with keys held. Then builds a development bundle of the demo (regions 3 to 10 stubbed out) and
// checks the hub still loads, every gateway past region 2 is sealed, and no rooms from those regions ship.
// Run: npm run build && node tests/release.test.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { build } from 'esbuild';
import { stubRegions } from '../tools/stub-regions.mjs';

let fails = 0;
const ok = (cond, msg, extra) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}${!cond && extra !== undefined ? '  ' + JSON.stringify(extra) : ''}`); if (!cond) fails++; };

// A canvas context whose every method is a no-op, except the image-data calls the art code reads back.
function ctx2d(canvas) {
  const img = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
  const known = {
    canvas,
    createImageData: (w, h) => (typeof w === 'object' ? img(w.width, w.height) : img(w, h)),
    getImageData: (x, y, w, h) => img(w, h),
    measureText: (t) => ({ width: String(t).length * 6 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
  };
  return new Proxy(known, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? () => {} : undefined), set: (t, k, v) => { t[k] = v; return true; } });
}

function element(tag) {
  const listeners = {};
  const el = {
    tagName: tag.toUpperCase(), style: { setProperty() {} }, dataset: {}, children: [], hidden: false, width: 300, height: 150,
    _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); },
    textContent: '', className: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) { this.children.push(c); return c; }, removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    remove() {}, append(...c) { this.children.push(...c); }, insertAdjacentHTML() {}, setAttribute() {}, getAttribute: () => null,
    querySelector: () => element('div'), querySelectorAll: () => [],
    addEventListener(t, f) { (listeners[t] ||= []).push(f); }, removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540, right: 960, bottom: 540 }),
    focus() {}, blur() {}, click() {},
    getContext() { return this._ctx ||= ctx2d(this); },
    toDataURL: () => 'data:image/png;base64,',
    _listeners: listeners,
  };
  return el;
}

function sandbox(build) {
  const ids = { game: element('canvas'), frame: element('div'), ui: element('div'), stage: element('div') };
  const winListeners = {};
  const store = new Map();
  let rafs = [];
  const errors = [];
  const doc = element('html');
  Object.assign(doc, {
    hidden: false, documentElement: element('html'), body: element('body'),
    getElementById: (id) => ids[id] || null,
    createElement: (t) => element(t),
  });
  const g = {
    IFT_BUILD: build, console, Math, Date, JSON, Promise, Map, Set, WeakMap, Array, Object, Number, String, Symbol, Error, Uint8ClampedArray, Float32Array, Uint8Array, Int32Array, Uint16Array,
    URLSearchParams, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    document: doc, location: { search: '', href: 'file:///index.html', protocol: 'file:' },
    navigator: { userAgent: 'node', maxTouchPoints: 0, getGamepads: () => [] },
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, visualViewport: null,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    performance: { now: () => 0 },
    requestAnimationFrame: (f) => { rafs.push(f); return rafs.length; },
    addEventListener(t, f) { (winListeners[t] ||= []).push(f); }, removeEventListener() {},
    Image: class { set src(v) { setTimeout(() => this.onload && this.onload()); } },
  };
  g.window = g; g.globalThis = g; g.self = g;
  const context = vm.createContext(g);
  return {
    context, ids, store, errors,
    key(type, code) { for (const f of [...(winListeners[type] || []), ...(doc._listeners[type] || [])]) f({ type, code, key: code, preventDefault() {}, repeat: false }); },
    frames(n, t0) { let t = t0; for (let i = 0; i < n; i++) { t += 1000 / 60; g.performance.now = () => t; const fs = rafs; rafs = []; for (const f of fs) f(t); } return t; },
  };
}

function runEdition(name, expect, search = '') {
  const html = readFileSync(new URL(`../dist/${name}/index.html`, import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  ok(scripts.length === 2 && !html.includes('src/main.js') && !html.includes('type="module"'), `${name}: one inline bundle, no module or external script`);
  ok(!/\bsrc="(?!data:|\$\{)/.test(html) && !/href="(?!data:)[^"]+\.(png|js|webmanifest)"/.test(html), `${name}: no files referenced outside index.html`);
  const buildCfg = JSON.parse(scripts[0].match(/IFT_BUILD = (\{.*\});/)[1]);
  ok(buildCfg.edition === name && buildCfg.demo === expect.demo, `${name}: build flag says ${name}, demo ${expect.demo}`, buildCfg);
  const sb = sandbox(buildCfg);
  sb.context.location.search = search;
  try { vm.runInContext(scripts[1], sb.context, { filename: `${name}.js` }); } catch (e) { ok(false, `${name}: boots without an error`, String(e.stack).split('\n').slice(0, 3)); return; }
  ok(true, `${name}: boots without an error`);
  const ui = () => sb.ids.ui.children.map((c) => c.innerHTML).join(' ') + sb.ids.ui.innerHTML;
  let t = 0;
  try { t = sb.frames(30, t); } catch (e) { ok(false, `${name}: first frames`, String(e)); return; }
  const title = ui();
  ok(/In Full Tale/.test(title), `${name}: title card shows`);
  ok(/class="kicker">Demo</.test(title) === expect.demo > 0, `${name}: ${expect.demo ? 'is' : 'is not'} marked Demo on the title card`);
  ok(sb.context.__ift === undefined, `${name}: no test hook`);
  ok(!/id="debug"/.test(JSON.stringify(sb.ids.ui.children.map((c) => c.id))), `${name}: no debug menu`);
  try {
    for (const k of ['Enter', 'Space', 'KeyZ']) { sb.key('keydown', k); t = sb.frames(10, t); sb.key('keyup', k); t = sb.frames(20, t); }
    sb.key('keydown', 'ArrowRight'); t = sb.frames(600, t); sb.key('keyup', 'ArrowRight');
    sb.key('keydown', 'KeyX'); t = sb.frames(60, t); sb.key('keyup', 'KeyX'); t = sb.frames(600, t);
    sb.key('keydown', 'ArrowLeft'); sb.key('keydown', 'KeyZ'); t = sb.frames(900, t); sb.key('keyup', 'ArrowLeft'); sb.key('keyup', 'KeyZ');
    ok(true, `${name}: about 40 seconds of play with keys held, no error`);
  } catch (e) { ok(false, `${name}: play with keys held`, String(e.stack).split('\n').slice(0, 3)); }
  const saved = [...sb.store.keys()];
  ok(saved.some((k) => k.startsWith('inFullTale')), `${name}: writes a save to local storage`, saved);
  ok(!sb.store.has('inFullTale.demo'), `${name}: doesn't remember a demo setting`);
}

runEdition('full', { demo: 0 });
runEdition('demo', { demo: 2 });
console.log('-- full build opened with ?demo=1 still plays the full game');
runEdition('full', { demo: 0 }, '?demo=1');

// Demo internals: a development bundle with the same stubs, so the test hook is available.
const dev = await build({ entryPoints: [new URL('../src/main.js', import.meta.url).pathname], bundle: true, format: 'iife', write: false, plugins: [stubRegions(2)] });
const sb = sandbox(undefined);
sb.context.location.search = '?test=1&demo=2';
vm.runInContext(dev.outputFiles[0].text, sb.context);
const game = sb.context.__ift.game;
const tracker = game.tracker();
ok(tracker.length === 10, 'demo: the tally sheet still lists all ten regions', tracker.length);
ok(tracker.filter((r) => r.of > 0).map((r) => r.id).join() === '1,2', 'demo: only regions 1 and 2 have soldiers to tally', tracker.map((r) => [r.id, r.of]));
game.loadRoom(0, game.region.rooms ? game.region.rooms[0].id : undefined);
const gates = game.room.links ? game.room.links.filter((l) => l.look === 'gateway') : [];
if (gates.length) {
  const states = gates.map((l) => [l.n, game.doorState(l)]);
  ok(states.filter(([n]) => n > 2).every(([, s]) => s === 'sealed'), 'demo: every gateway past region 2 is sealed', states);
  ok(states.filter(([n]) => n <= 2).every(([, s]) => s !== 'sealed'), 'demo: gateways to regions 1 and 2 are not sealed by the demo', states);
} else ok(false, 'demo: found the hub gateways to check', Object.keys(game.room));
const devText = dev.outputFiles[0].text;
const full = await build({ entryPoints: [new URL('../src/main.js', import.meta.url).pathname], bundle: true, format: 'iife', write: false });
ok(devText.length < full.outputFiles[0].text.length, 'demo: bundle is smaller than the full game', [devText.length, full.outputFiles[0].text.length]);

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
