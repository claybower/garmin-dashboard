// Garmin widget for Scriptable: medium Home Screen, plus Lock Screen circle, rectangle and inline.
// Lock Screen circle: set the widget's Parameter to "sleep" or "steps" to show that instead of readiness.
const URL_ = '__URL__', KEY = '__KEY__';

const C = { top: '#283339', bottom: '#0b0f12', ink: '#ffffff', ink2: '#8d9aa3', sleep: '#7ba1ff', steps: '#00a3ff', none: '#5f6b73', good: '#16ec06', warning: '#ffde00' };
const LEVELS = { PRIME: '#16ec06', HIGH: '#16ec06', MODERATE: '#ffde00', LOW: '#ff9a1f', POOR: '#ff2d46' };
const color = (hex, alpha = 1) => new Color(hex, alpha);
const has = v => typeof v === 'number';

async function load() {
  const files = FileManager.local(), cache = files.joinPath(files.documentsDirectory(), 'garmin-widget.json');
  try {
    const r = new Request(URL_);
    r.timeoutInterval = 10;
    r.allowInsecureRequest = true;        // plain http, but only ever inside your home Wi-Fi
    r.headers = { 'X-Key': KEY };
    const { data } = await r.loadJSON();
    if (!data) throw new Error('no data');
    files.writeString(cache, JSON.stringify(data));
    return data;
  } catch (e) {
    return files.fileExists(cache) ? JSON.parse(files.readString(cache)) : null;
  }
}

const count = n => !has(n) ? '-' : n < 10000 ? Math.round(n).toLocaleString('en-US') : (n / 1000).toFixed(1) + 'k';
const hours = secs => { if (!has(secs)) return '-'; const m = Math.round(secs / 60); return `${Math.floor(m / 60)}h ${m % 60}m`; };
const share = (v, of) => has(v) && of ? Math.max(0, Math.min(1, v / of)) : 0;

function when(ms) {
  const d = new Date(ms), now = new Date(), f = new DateFormatter();
  f.dateFormat = d.toDateString() === now.toDateString() ? 'h:mm' : 'EEE';
  return { text: f.string(d), old: now - d > 2 * 3600e3 };
}

// Blend two #rrggbb colors
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');

// A ring that brightens toward its tip. glow leaves room around it for a soft halo.
function ring(size, line, fraction, hex, { glow = 0, track = 0.16 } = {}) {
  const g = new DrawContext(), mid = size / 2, r = mid - line / 2 - glow;
  g.size = new Size(size, size); g.opaque = false; g.respectScreenScale = true;
  const at = f => { const a = -Math.PI / 2 + f * 2 * Math.PI; return new Point(mid + r * Math.cos(a), mid + r * Math.sin(a)); };
  const arc = (from, to, c, width) => {
    const p = new Path(), steps = Math.max(2, Math.ceil((to - from) * 120));
    for (let i = 0; i <= steps; i++) i ? p.addLine(at(from + (to - from) * i / steps)) : p.move(at(from));
    g.addPath(p); g.setStrokeColor(c); g.setLineWidth(width); g.strokePath();
  };
  const dot = (f, c, d) => { const q = at(f); g.setFillColor(c); g.fillEllipse(new Rect(q.x - d / 2, q.y - d / 2, d, d)); };
  arc(0, 1, color('#ffffff', track), line);
  if (fraction <= 0) return g.getImage();
  // One filled outline with round ends per layer, so the halo has no hard edges
  const halo = width => {
    const p = new Path(), h = width / 2, pts = [], turn = 2 * Math.PI, steps = Math.max(2, Math.ceil(fraction * 120));
    const add = (rad, a) => pts.push(new Point(mid + rad * Math.cos(a), mid + rad * Math.sin(a)));
    const cap = (f, dir) => { const a = -Math.PI / 2 + f * turn, c = at(f); for (let i = 1; i < 12; i++) { const b = a + (dir > 0 ? 0 : Math.PI) + Math.PI * i / 12; pts.push(new Point(c.x + h * Math.cos(b), c.y + h * Math.sin(b))); } };
    for (let i = 0; i <= steps; i++) add(r + h, -Math.PI / 2 + fraction * turn * i / steps);
    if (fraction < 1) cap(fraction, 1);
    for (let i = steps; i >= 0; i--) add(r - h, -Math.PI / 2 + fraction * turn * i / steps);
    if (fraction < 1) cap(0, -1);
    pts.forEach((q, i) => i ? p.addLine(q) : p.move(q));
    p.closeSubpath(); g.addPath(p); g.setFillColor(color(hex, 0.06)); g.fillPath();
  };
  for (let i = 1; i <= 5 && glow; i++) halo(line + glow * 2 * i / 5);
  const parts = Math.max(1, Math.ceil(fraction * 60)), tone = f => mix(mix(hex, '#000000', 0.45), hex, f);
  if (fraction < 1) dot(0, color(tone(0)), line);
  for (let i = 0; i < parts; i++) arc(fraction * i / parts, Math.min(fraction, fraction * (i + 1) / parts + 0.003), color(tone((i + 1) / parts)), line);
  dot(fraction, color(hex), line);
  dot(fraction, color('#ffffff', 0.9), line * 0.4);
  return g.getImage();
}

function text(parent, value, font, c) {
  const t = parent.addText(value);
  t.font = font; t.textColor = c; t.lineLimit = 1; t.minimumScaleFactor = 0.7;
  return t;
}

function parts(d) {
  const r = d.readiness || {}, s = d.sleep || {};
  return {
    readiness: { value: has(r.now) ? String(r.now) : '-', share: share(r.now, 100), color: LEVELS[r.level] || C.none, label: 'READINESS' },
    sleep: { value: hours(s.secs), share: share(s.score, 100), color: C.sleep, label: 'SLEEP' },
    steps: { value: count(d.steps), share: share(d.steps, d.stepGoal), color: C.steps, label: 'STEPS' },
  };
}

function dial(parent, p, size, line, big, small, options) {
  const box = parent.addStack();
  box.size = new Size(size, size); box.layoutVertically(); box.centerAlignContent();
  box.backgroundImage = ring(size, line, p.share, p.color, options);
  const row = (value, font, c) => { const s = box.addStack(); s.size = new Size(size, 0); s.addSpacer(); text(s, value, font, c); s.addSpacer(); };
  box.addSpacer();
  row(p.value, big, color(C.ink));
  row(p.label, small, color(p.color === C.none ? C.ink2 : p.color));
  box.addSpacer();
}

// 7h 5m -> 7:05
const clock = v => v.replace(/h (\d)m/, 'h 0$1m').replace('h ', ':').replace('m', '');

function medium(w, d) {
  const k = Device.screenSize().width <= 375 ? 0.88 : 1, n = v => Math.round(v * k);
  const bg = new LinearGradient();
  bg.colors = [color(C.top), color(C.bottom)]; bg.locations = [0, 1];
  w.backgroundGradient = bg;
  w.setPadding(n(8), 12, n(10), 12);
  const p = parts(d), rings = w.addStack();
  rings.centerAlignContent();
  rings.addSpacer();
  dial(rings, { ...p.sleep, value: clock(p.sleep.value) }, n(80), n(6), Font.boldSystemFont(n(17)), Font.boldSystemFont(n(8)), { glow: n(4) });
  rings.addSpacer();
  dial(rings, p.readiness, n(104), n(9), Font.heavySystemFont(n(34)), Font.boldSystemFont(n(8)), { glow: n(6) });
  rings.addSpacer();
  dial(rings, p.steps, n(80), n(6), Font.boldSystemFont(n(17)), Font.boldSystemFont(n(8)), { glow: n(4) });
  rings.addSpacer();
  w.addSpacer(n(3));

  const row = w.addStack(), t = when(d.updated);        // updated = when the watch last synced
  // Arrow against the last 7 days: green when that is the good direction
  const trend = (now, usual, upIsGood) => {
    const diff = has(now) && has(usual) ? Math.round(now) - Math.round(usual) : 0;
    return diff ? { mark: diff > 0 ? '\u25B2' : '\u25BC', color: (diff > 0) === upIsGood ? C.good : C.warning } : null;
  };
  const stats = [['HRV', count(d.hrv), trend(d.hrv, d.hrvUsual, true)], ['RHR', count(d.rhr), trend(d.rhr, d.rhrUsual, false)], ['BODY BATT', count(d.battery)], ['CALORIES', count(d.cals)], ['WATCH SYNC', t.text, t.old ? { mark: '!', color: C.warning } : null, t.old]];
  for (const [label, value, arrow, warn] of stats) {
    const cell = row.addStack(), a = cell.addStack(), b = cell.addStack();
    cell.layoutVertically();
    a.size = new Size(n(58), n(17)); b.size = new Size(n(58), n(10));
    a.centerAlignContent(); b.centerAlignContent();
    text(a, value, Font.boldSystemFont(n(14)), color(warn ? C.warning : C.ink));
    if (arrow) { a.addSpacer(3); text(a, arrow.mark, Font.boldSystemFont(n(arrow.mark === '!' ? 13 : 7)), color(arrow.color)); }
    text(b, label, Font.semiboldSystemFont(n(8)), color(C.ink2));
    if (label !== 'WATCH SYNC') row.addSpacer();
  }
}

// Lock Screen: iOS draws everything in one color, so only shape and brightness count
const lockValue = (key, p) => key === 'sleep' ? clock(p.value) : p.value;

function circle(w, d, which) {
  const key = parts(d)[which] ? which : 'readiness', p = parts(d)[key];
  w.addAccessoryWidgetBackground = true;
  dial(w, { ...p, value: lockValue(key, p), color: '#ffffff', label: { readiness: 'READY', sleep: 'SLEEP', steps: 'STEPS' }[key] },
    58, 6, Font.heavySystemFont(key === 'readiness' ? 20 : 14), Font.boldSystemFont(7), { track: 0.25 });
}

function rectangle(w, d) {
  const all = parts(d), row = w.addStack();
  for (const key of ['sleep', 'readiness', 'steps']) {
    const p = all[key];
    dial(row, { ...p, value: lockValue(key, p), color: '#ffffff', label: { readiness: 'READY', sleep: 'SLEEP', steps: 'STEPS' }[key] },
      50, 5, Font.heavySystemFont(key === 'readiness' ? 16 : 11), Font.boldSystemFont(6), { track: 0.25 });
    if (key !== 'steps') row.addSpacer();
  }
}

const data = await load(), family = config.widgetFamily || 'medium', w = new ListWidget();
w.refreshAfterDate = new Date(Date.now() + 20 * 60e3);
const lock = family.startsWith('accessory');
if (!lock) w.backgroundColor = color(C.bottom);
if (!data && !lock) w.setPadding(16, 16, 16, 16);
if (!data) text(w, lock ? 'Garmin -' : 'No Garmin numbers yet', Font.systemFont(13), lock ? new Color('#ffffff') : color(C.ink2));
else if (family === 'accessoryCircular') circle(w, data, String(args.widgetParameter || 'readiness').trim().toLowerCase());
else if (family === 'accessoryRectangular') rectangle(w, data);
else if (family === 'accessoryInline') text(w, `Ready ${parts(data).readiness.value}, slept ${parts(data).sleep.value}`, Font.systemFont(13), new Color('#ffffff'));
else medium(w, data);

if (config.runsInWidget) Script.setWidget(w); else await w.presentMedium();
Script.complete();
