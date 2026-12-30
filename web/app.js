'use strict';
const $ = id => document.getElementById(id);
const KEY = new URLSearchParams(location.search).get('key') || '';
// Pounds and miles for US English browsers, kilograms and kilometers for everyone else
const US = /^en(-US)?$/i.test(navigator.language);
const LB = US ? 2.20462 : 1, MI = US ? 1609.344 : 1000, WT = US ? 'lb' : 'kg', DIST = US ? 'mi' : 'km';
let data = null, tab = 'Today', range = 30, openWorkouts = new Set();

/* ---------- small helpers ---------- */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
function s(tag, props = {}, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}
const ok = v => v !== null && v !== undefined;
const num = v => Math.round(v).toLocaleString('en-US');
const dur = sec => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const clock = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const asDate = iso => new Date(iso.slice(0, 10) + 'T12:00:00');
const day = iso => asDate(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const longDay = iso => asDate(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const nice = t => { t = t.replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };

/* ---------- tooltip ---------- */
function tip(x, y, value, label) {
  const t = $('tip');
  t.replaceChildren(h('b', {}, value), h('div', {}, label));
  t.hidden = false;
  const w = t.offsetWidth;
  t.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
  t.style.top = Math.max(8, y - t.offsetHeight - 14) + 'px';
}
const hideTip = () => { $('tip').hidden = true; };
addEventListener('scroll', hideTip, { passive: true });

/* ---------- one chart for lines and columns ----------
   points: [{x: label, v: number|null}], evenly spaced. Gaps stay gaps. */
function ticks(lo, hi) {
  const raw = (hi - lo) / 3 || 1, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; ; v += step) { out.push(+v.toFixed(6)); if (v >= hi) break; }
  return out;
}
function plot(points, o) {
  const W = o.width, H = o.height || 150, L = 38, R = 12, T = 8, B = 22;
  const vals = points.filter(p => ok(p.v)).map(p => p.v);
  const extra = [...(o.band || []), ...(o.ref ? [o.ref.v] : [])];
  const bars = o.type === 'bar';
  let tk = o.ticks || ticks(bars ? 0 : Math.min(...vals, ...extra), Math.max(...vals, ...extra, bars ? 1 : -Infinity));
  if (tk.length < 2) tk = [tk[0], tk[0] + 1];
  const lo = tk[0], hi = tk[tk.length - 1];
  const slot = (W - L - R) / (bars ? points.length : Math.max(1, points.length - 1));
  const X = i => L + slot * (bars ? i + .5 : i);
  const Y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const fmt = o.fmt || num, tickFmt = o.tickFmt || fmt;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, tabindex: 0, role: 'img',
    'aria-label': `${o.title}. Use the arrow keys to read each value.` });

  if (o.band) svg.append(s('rect', { x: L, width: W - L - R, y: Y(o.band[1]), height: Y(o.band[0]) - Y(o.band[1]), fill: o.color, opacity: .12 }));
  for (const v of tk) {
    svg.append(s('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: v === lo ? 'var(--axis)' : 'var(--line)' }));
    svg.append(s('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, tickFmt(v)));
  }
  const n = points.length, shown = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];
  for (const i of shown) svg.append(s('text', {
    x: i === 0 ? L : i === n - 1 ? W - R : X(i), y: H - 5,
    'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, points[i].x));

  const marks = [];
  if (bars) {
    const w = Math.max(1.5, Math.min(24, slot - Math.min(2, slot * .3)));
    points.forEach((p, i) => {
      if (!p.v) return;
      const y = Y(p.v), r = Math.min(4, w / 2, H - B - y), x = X(i) - w / 2;
      const m = s('path', { fill: o.color, d: `M${x},${H - B}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${H - B}Z` });
      marks[i] = m; svg.append(m);
    });
  } else {
    let run = [];
    const flush = () => {
      if (run.length > 1) svg.append(s('path', { d: 'M' + run.map(i => `${X(i).toFixed(1)},${Y(points[i].v).toFixed(1)}`).join('L'),
        fill: 'none', stroke: o.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      else if (run.length) svg.append(s('circle', { cx: X(run[0]), cy: Y(points[run[0]].v), r: 2.5, fill: o.color }));
      run = [];
    };
    points.forEach((p, i) => { if (ok(p.v)) run.push(i); else if (!o.join) flush(); });
    flush();
  }
  if (o.ref) {
    svg.append(s('line', { x1: L, x2: W - R, y1: Y(o.ref.v), y2: Y(o.ref.v), stroke: 'var(--ink2)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }));
  }
  const hair = s('line', { y1: T, y2: H - B, stroke: 'var(--ink2)', visibility: 'hidden' });
  const dot = s('circle', { r: 4, fill: o.color, stroke: 'var(--card)', 'stroke-width': 2, visibility: 'hidden' });
  if (!bars) svg.append(hair, dot);

  let at = -1;
  const show = i => {
    marks.forEach(m => m && m.removeAttribute('opacity'));
    at = i;
    const p = points[i], box = svg.getBoundingClientRect(), k = box.width / W;
    if (bars) marks.forEach((m, j) => m && j !== i && m.setAttribute('opacity', .45));
    else {
      for (const a of ['x1', 'x2']) hair.setAttribute(a, X(i));
      hair.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', X(i)); dot.setAttribute('cy', Y(p.v)); dot.setAttribute('visibility', 'visible');
    }
    tip(box.left + X(i) * k, box.top + Y(p.v) * k, fmt(p.v), p.long || p.x);
  };
  const clear = () => {
    hideTip(); at = -1;
    marks.forEach(m => m && m.removeAttribute('opacity'));
    hair.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden');
  };
  const live = points.map((p, i) => ok(p.v) ? i : -1).filter(i => i >= 0);
  const near = e => {
    const box = svg.getBoundingClientRect(), x = (e.clientX - box.left) * W / box.width;
    show(live.reduce((a, b) => Math.abs(X(b) - x) < Math.abs(X(a) - x) ? b : a));
  };
  svg.addEventListener('pointermove', near);
  svg.addEventListener('pointerdown', e => { svg.classList.add('touched'); near(e); });   // no focus box for fingers, only for the keyboard
  svg.addEventListener('pointerleave', clear);
  svg.addEventListener('pointercancel', clear);
  svg.addEventListener('blur', clear);
  svg.addEventListener('keydown', e => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!d) return;
    svg.classList.remove('touched');
    e.preventDefault();
    const j = at < 0 ? live.length - 1 : Math.max(0, Math.min(live.length - 1, live.indexOf(at) + d));
    show(live[j]);
  });
  return svg;
}

/* A card holding a chart, its headline and its table. Drawn once it has a width. */
const pending = [];
function chartCard(o) {
  const points = o.points, real = points.filter(p => ok(p.v) && (o.type !== 'bar' || p.v > 0));
  const lone = o.join && real.length === 1 ? real[0] : null, has = real.length > 0 && !lone;   // one reading is not a trend
  const holder = h('div');
  const card = h('section', { class: 'card' + (o.wide ? ' wide' : '') },
    h('div', { class: 'head' }, h('h2', {}, o.title), h('span', { class: 'sub' }, has ? o.note || '' : '')), holder);
  if (!has) { holder.append(h('p', { class: 'empty' }, lone ? `Only one reading: ${o.fmt(lone.v)} on ${lone.long || lone.x}` : o.empty || 'No data for this period')); return card; }
  pending.push(() => holder.replaceChildren(plot(points, { ...o, width: Math.max(260, holder.clientWidth) })));
  if (o.ref || o.band) card.append(h('p', { class: 'sub' }, o.key));
  if (!o.noTable) {
    const d = h('details', { class: 'data' }, h('summary', {}, 'Show numbers'));
    d.addEventListener('toggle', () => {
      if (d.children.length > 1) return;
      d.append(h('div', { class: 'scroll' }, h('table', {},
        h('tbody', {}, [...points].reverse().filter(p => ok(p.v)).map(p => h('tr', {}, h('td', {}, p.long || p.x), h('td', {}, (o.fmt || num)(p.v))))))));
    });
    card.append(d);
  }
  return card;
}
function draw() { pending.forEach(f => f()); }

function tile(label, value, unit, sub, meter) {
  return h('div', { class: 'card tile' }, h('div', { class: 'sub' }, label),
    h('div', { class: 'v' }, value, unit && h('small', {}, unit)),
    sub && h('div', { class: 'sub' }, sub),
    ok(meter) && h('div', { class: 'meter' }, h('i', { style: `width:${Math.min(100, meter * 100)}%` })));
}
function seg(parts) {
  const total = parts.reduce((a, p) => a + p[1], 0);
  return [
    h('div', { class: 'seg', role: 'img', 'aria-label': parts.map(p => `${p[0]} ${dur(p[1])}`).join(', ') },
      parts.filter(p => p[1] > 0).map(p => h('i', { style: `flex:${p[1] / total} 0 0;background:var(${p[2]})` }))),
    h('div', { class: 'legend' }, parts.map(p => h('span', {}, h('i', { style: `background:var(${p[2]})` }), p[0] + ' ', h('b', {}, dur(p[1]))))),
  ];
}
const series = (n, get) => data.days.slice(-n).map(d => ({ x: day(d.date), long: longDay(d.date), v: get(d) ?? null }));
const latest = get => [...data.days].reverse().find(d => ok(get(d)));

/* How a reading compares with the seven days before it. */
function versus(get, unit) {
  const now = get(data.days.at(-1)), before = data.days.slice(-8, -1).map(get).filter(ok);
  if (!ok(now) || before.length < 3) return ok(now) ? 'Not enough days to compare' : 'No reading today';
  const d = Math.round(now - avg(before));
  return d === 0 ? 'Same as your 7\u2011day average' : `${Math.abs(d)}${unit} ${d > 0 ? 'above' : 'below'} your 7\u2011day average`;
}

/* ---------- Today ---------- */
const LEVELS = { PRIME: '--good', HIGH: '--good', MODERATE: '--warning', LOW: '--serious', POOR: '--critical' };
function hero() {
  const d = data.days.at(-1);
  let score, title, sub, color = '--recover';
  if (d.readiness) {
    // Garmin lowers this through the day (a hard workout can sink it), so lead with the current one.
    const r = d.readiness;
    score = r.now; color = LEVELS[r.nowLevel] || color;
    title = 'Training readiness' + (r.nowLevel ? `: ${r.nowLevel.toLowerCase()}` : '');
    sub = !r.woke ? 'Your latest reading' : r.now === r.score ? 'Same as when you woke up' : `You woke up at ${r.score}`;
  } else if (ok(d.bbWake)) { score = d.bbWake; title = 'Body Battery at wake-up'; sub = 'How charged you were when you got up'; }
  else if (ok(d.bbNow)) { score = d.bbNow; title = 'Body Battery'; sub = 'Your latest reading'; }
  else if (ok(d.sleep?.score)) { score = d.sleep.score; title = 'Sleep score'; sub = 'From last night'; }
  const R = 94, C = 2 * Math.PI * R, svg = s('svg', { viewBox: '0 0 208 208', 'aria-hidden': 'true' });
  svg.append(s('circle', { cx: 104, cy: 104, r: R, fill: 'none', stroke: 'var(--line)', 'stroke-width': 12 }));
  if (score > 0) svg.append(s('circle', { cx: 104, cy: 104, r: R, fill: 'none', stroke: `var(${color})`, 'stroke-width': 12,
    'stroke-linecap': 'round', 'stroke-dasharray': `${C * Math.min(100, score) / 100} ${C}`, transform: 'rotate(-90 104 104)' }));
  return h('section', { class: 'card hero' },
    h('div', { class: 'ring' }, svg, h('div', {}, h('b', {}, ok(score) ? String(score) : '--'))),
    h('h2', {}, title || 'No score yet today'), h('p', { class: 'sub' }, sub || 'Sync your watch with Garmin Connect on your phone'));
}
function timeline(raw) {
  // Even 10 minute steps from midnight, so time the watch was off shows as a gap.
  if (!raw.length) return [];
  const start = new Date(raw[0][0]); start.setHours(0, 0, 0, 0);
  const step = 600000, n = Math.floor((raw.at(-1)[0] - start) / step) + 1, bins = Array.from({ length: n }, () => []);
  for (const [t, v] of raw) { const i = Math.floor((t - start) / step); if (i >= 0) bins[i].push(v); }
  return bins.map((b, i) => ({ x: clock(+start + i * step), v: avg(b) }));
}
function Today() {
  const d = data.days.at(-1), sl = d.sleep;
  const week = data.days.slice(-(((new Date().getDay() + 6) % 7) + 1));
  const mins = week.reduce((a, x) => a + (x.intensity || 0), 0);
  return [
    hero(),
    h('div', { class: 'tiles' },
      tile('Sleep', sl ? dur(sl.total) : '--', '', sl ? (ok(sl.score) ? `Score ${sl.score}` : 'No score') : 'No sleep recorded'),
      tile('HRV', ok(d.hrv) ? num(d.hrv) : '--', 'ms', versus(x => x.hrv, ' ms')),
      tile('Resting heart rate', ok(d.rhr) ? num(d.rhr) : '--', 'bpm', versus(x => x.rhr, ' bpm')),
      tile('Stress', ok(d.stress) ? num(d.stress) : '--', '', versus(x => x.stress, '')),
      tile('Steps', ok(d.steps) ? num(d.steps) : '--', '', d.stepGoal ? `Goal ${num(d.stepGoal)}` : '', d.stepGoal && ok(d.steps) ? d.steps / d.stepGoal : null),
      tile('Intensity minutes', num(mins), '', d.intensityGoal ? `Since Monday, goal ${num(d.intensityGoal)}` : 'Since Monday', d.intensityGoal ? mins / d.intensityGoal : null),
      tile('Calories burned', ok(d.cals) ? num(d.cals) : '--', '', ok(d.activeCals) ? `${num(d.activeCals)} from activity` : ''),
      tile('Distance', ok(d.meters) ? (d.meters / MI).toFixed(1) : '--', DIST, ok(d.floors) ? `${num(d.floors)} floors climbed` : '')),
    chartCard({ title: 'Body Battery', note: ok(d.bbNow) ? `Now ${d.bbNow}` : '', points: timeline(data.bbToday), color: 'var(--recover)', ticks: [0, 50, 100], empty: 'No readings yet today' }),
    chartCard({ title: 'Heart rate', note: data.hrToday.length ? `Latest ${data.hrToday.at(-1)[1]} bpm` : '', points: timeline(data.hrToday), color: 'var(--train)', fmt: v => `${num(v)} bpm`, tickFmt: num, empty: 'No readings yet today' }),
  ];
}

/* ---------- Sleep ---------- */
const STAGES = [['Awake', '--train'], ['REM', '--recover'], ['Light', '--neutral'], ['Deep', '--sleep']];
function hypnogram() {
  const lv = data.levels, holder = h('div', { style: 'margin-top:14px' });
  if (!lv.length) return null;
  const row = { 3: 0, 2: 1, 1: 2, 0: 3 };
  pending.push(() => {
    const W = Math.max(260, holder.clientWidth), H = 138, L = 46, a = lv[0][0], b = lv.at(-1)[1];
    const X = t => L + (W - L - 4) * (t - a) / (b - a), rh = 28;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': 'Sleep stages through the night' });
    STAGES.forEach(([name], i) => {
      svg.append(s('text', { x: 0, y: i * rh + 18 }, name));
      svg.append(s('line', { x1: L, x2: W - 4, y1: i * rh + 14, y2: i * rh + 14, stroke: 'var(--line)' }));
    });
    for (const [t0, t1, lvl] of lv) {
      if (!(lvl in row)) continue;
      const i = row[lvl], g = s('g');
      g.append(s('rect', { x: X(t0), y: i * rh + 5, width: Math.max(2, X(t1) - X(t0) - 1), height: 18, rx: 3, fill: `var(${STAGES[i][1]})` }));
      g.append(s('rect', { x: X(t0), y: i * rh, width: Math.max(8, X(t1) - X(t0)), height: rh, fill: 'transparent' }));
      const on = () => { const r = g.getBoundingClientRect(); tip(r.left + r.width / 2, r.top, `${STAGES[i][0]}, ${dur((t1 - t0) / 1000)}`, `${clock(t0)} to ${clock(t1)}`); };
      g.addEventListener('pointerenter', on); g.addEventListener('pointerdown', on); g.addEventListener('pointerleave', hideTip);
      svg.append(g);
    }
    svg.append(s('text', { x: L, y: H - 5 }, clock(a)), s('text', { x: W - 4, y: H - 5, 'text-anchor': 'end' }, clock(b)));
    holder.replaceChildren(svg);
  });
  return holder;
}
function Sleep() {
  const d = data.days.at(-1), sl = d.sleep, hrvDay = latest(x => x.hrvLow);
  const night = h('section', { class: 'card wide' });
  if (sl) night.append(
    h('div', { class: 'head' }, h('h2', {}, 'Last night'), h('span', { class: 'sub' }, sl.start ? `${clock(sl.start)} to ${clock(sl.end)}` : '')),
    h('div', { class: 'tile' }, h('div', { class: 'v' }, dur(sl.total), ok(sl.score) && h('small', {}, `score ${sl.score}`))),
    ...seg([['Deep', sl.deep, '--sleep'], ['Light', sl.light, '--neutral'], ['REM', sl.rem, '--recover'], ['Awake', sl.awake, '--train']]),
    hypnogram() || '');
  else night.append(h('h2', {}, 'Last night'), h('p', { class: 'empty' }, 'No sleep recorded. Wear your watch to bed and sync it in the morning.'));
  const hrs = v => dur(v * 3600);
  return [rangeRow(), night,
    chartCard({ title: 'Time asleep', type: 'bar', color: 'var(--sleep)', points: series(range, x => x.sleep ? x.sleep.total / 3600 : null), fmt: hrs, tickFmt: v => v + 'h', note: mean(x => x.sleep && x.sleep.total / 3600, hrs) }),
    chartCard({ title: 'Sleep score', color: 'var(--sleep)', points: series(range, x => x.sleep?.score), note: mean(x => x.sleep?.score, num) }),
    chartCard({ title: 'Overnight HRV', color: 'var(--recover)', points: series(range, x => x.hrv), fmt: v => `${num(v)} ms`, tickFmt: num, note: mean(x => x.hrv, v => `${num(v)} ms`),
      band: hrvDay ? [hrvDay.hrvLow, hrvDay.hrvHigh] : null, key: hrvDay ? `Shaded: your balanced range, ${hrvDay.hrvLow} to ${hrvDay.hrvHigh} ms` : '' }),
    chartCard({ title: 'Resting heart rate', color: 'var(--recover)', points: series(range, x => x.rhr), fmt: v => `${num(v)} bpm`, tickFmt: num, note: mean(x => x.rhr, v => `${num(v)} bpm`) }),
  ];
}
function mean(get, fmt) {
  const v = data.days.slice(-range).map(get).filter(ok);
  return v.length ? `Average ${fmt(avg(v))}` : '';
}
function rangeRow() {
  return h('div', { class: 'range wide', role: 'group', 'aria-label': 'Time range' },
    [7, 30, 90].map(n => h('button', { type: 'button', 'aria-pressed': String(n === range), onclick: () => { range = n; render(); } }, `${n} days`)));
}

/* ---------- Training ---------- */
function weeks(get) {
  const now = asDate(data.days.at(-1).date), monday = new Date(now);
  monday.setDate(now.getDate() - (now.getDay() + 6) % 7);
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return Array.from({ length: 12 }, (_, i) => {
    const a = new Date(monday); a.setDate(a.getDate() - 7 * (11 - i));
    const b = new Date(a); b.setDate(b.getDate() + 7);
    const list = data.activities.filter(x => x.start && x.start.slice(0, 10) >= iso(a) && x.start.slice(0, 10) < iso(b));
    return { x: day(iso(a)), long: `Week of ${day(iso(a))}`, v: list.reduce((t, x) => t + (get(x) || 0), 0), n: list.length };
  });
}
function workout(a) {
  const lifted = a.volumeKg ? `${num(a.volumeKg * LB)} ${WT}` : null, dist = a.meters > 100 ? `${(a.meters / MI).toFixed(2)} ${DIST}` : null;
  const zones = a.zones.some(z => z > 0);
  const facts = [a.avgHr && `Avg ${num(a.avgHr)} bpm`, a.maxHr && `Max ${num(a.maxHr)} bpm`, a.cals && `${num(a.cals)} cal`, a.sets && `${a.sets} sets`, a.load && `Load ${num(a.load)}`].filter(Boolean);
  const el = h('details', { class: 'card workout', open: openWorkouts.has(a.id) },
    h('summary', {}, h('div', {}, h('h2', {}, a.name), h('div', { class: 'sub' }, `${a.start ? longDay(a.start) : ''} · ${nice(a.type)}`)),
      h('div', {}, h('h2', {}, dur(a.secs)), h('div', { class: 'sub' }, lifted || dist || (a.cals ? `${num(a.cals)} cal` : '')))),
    h('p', { class: 'sub', style: 'margin-top:12px' }, facts.join(' · ') || 'No more detail for this one'),
    zones && seg(a.zones.map((z, i) => [`Zone ${i + 1}`, z, `--z${i + 1}`])),
    a.exercises.length > 0 && h('table', {}, h('thead', {}, h('tr', {}, ['Exercise', 'Sets', 'Reps', 'Top weight'].map(t => h('th', {}, t)))),
      h('tbody', {}, a.exercises.map(x => h('tr', {}, h('td', {}, x.name), h('td', {}, x.sets ?? '--'), h('td', {}, x.reps ?? '--'), h('td', {}, x.maxKg ? `${num(x.maxKg * LB)} ${WT}` : '--'))))));
  el.addEventListener('toggle', () => el.open ? openWorkouts.add(a.id) : openWorkouts.delete(a.id));
  return el;
}
function Training() {
  const time = weeks(x => x.secs / 3600), vol = weeks(x => (x.volumeKg || 0) * LB), load = weeks(x => x.load), hrs = v => dur(v * 3600);
  const cur = time.at(-1), since = data.days.at(-7).date;
  const fresh = data.activities.filter(a => a.start && a.start.slice(0, 10) >= since);
  const zones = [0, 1, 2, 3, 4].map(i => fresh.reduce((t, a) => t + a.zones[i], 0));
  const compact = v => v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : num(v);
  return [
    h('div', { class: 'tiles wide' }, tile('Workouts this week', String(cur.n), '', `${time.at(-2).n} last week`),
      tile('Time this week', hrs(cur.v), '', `${hrs(time.at(-2).v)} last week`)),
    chartCard({ title: 'Training time by week', type: 'bar', color: 'var(--train)', points: time, fmt: hrs, tickFmt: v => +v.toFixed(1) + 'h' }),
    vol.some(p => p.v) ? chartCard({ title: 'Weight lifted by week', type: 'bar', color: 'var(--train)', points: vol, fmt: v => `${num(v)} ${WT}`, tickFmt: compact })
      : chartCard({ title: 'Training load by week', type: 'bar', color: 'var(--train)', points: load, tickFmt: compact }),
    zones.some(z => z) && h('section', { class: 'card wide' }, h('h2', {}, 'Heart rate zones, last 7 days'), ...seg(zones.map((z, i) => [`Zone ${i + 1}`, z, `--z${i + 1}`]))),
    ...(data.activities.length ? data.activities.slice(0, 20).map(workout) : [h('section', { class: 'card wide' }, h('p', { class: 'empty' }, 'No workouts in the last 90 days'))]),
  ];
}

/* ---------- Trends ---------- */
function Trends() {
  const w = data.days.slice(-range).filter(d => ok(d.kg)), v = latest(x => x.vo2), goal = latest(x => x.stepGoal)?.stepGoal;
  const change = w.length > 1 ? (w.at(-1).kg - w[0].kg) * LB : null;
  const compact = n => n >= 1000 ? `${+(n / 1000).toFixed(1)}K` : num(n);
  return [rangeRow(),
    chartCard({ title: 'Weight', color: 'var(--train)', join: true, points: series(range, x => ok(x.kg) ? x.kg * LB : null), fmt: n => `${n.toFixed(1)} ${WT}`, tickFmt: n => String(+n.toFixed(1)),
      note: ok(change) ? `${w.at(-1).kg ? (w.at(-1).kg * LB).toFixed(1) : ''} ${WT}, ${change > 0 ? '+' : ''}${change.toFixed(1)}` : '', empty: 'No weigh-ins in this period. Log your weight in Garmin Connect to see it here.' }),
    chartCard({ title: 'VO2 max', color: 'var(--recover)', join: true, points: series(range, x => x.vo2), fmt: n => n.toFixed(1), tickFmt: n => String(+n.toFixed(1)), note: v ? `Latest ${v.vo2.toFixed(1)}` : '', empty: 'No VO2 max readings in this period' }),
    chartCard({ title: 'Morning readiness', color: 'var(--recover)', ticks: [0, 50, 100], points: series(range, x => x.readiness?.score), note: mean(x => x.readiness?.score, num), empty: "Your watch doesn't report training readiness for this period" }),
    chartCard({ title: 'Daily stress', color: 'var(--recover)', points: series(range, x => x.stress), note: mean(x => x.stress, num) }),
    chartCard({ title: 'Steps', type: 'bar', color: 'var(--train)', points: series(range, x => x.steps), tickFmt: compact, note: mean(x => x.steps, num), ref: goal ? { v: goal } : null, key: goal ? `Dashed line: your goal today, ${num(goal)} steps` : '' }),
    chartCard({ title: 'Calories burned', type: 'bar', color: 'var(--train)', points: series(range, x => x.cals), tickFmt: compact, note: mean(x => x.cals, num) }),
  ];
}

/* ---------- Friends ---------- */
let friends = null, friendsError = '', friendsLast = '', joinForm = null, confirming = null, friendsTurn = 0, actionFailed = false;
const CHOICES = [['recovery', 'Recovery'], ['sleep', 'Sleep'], ['activity', 'Steps and workouts'], ['heart', 'HRV and resting heart rate']];
async function friendsCall(body) {
  const turn = body ? ++friendsTurn : friendsTurn;
  let error = '', fresh = null;
  try {
    const r = await fetch('/api/friends', body ? { method: 'POST', headers: { 'X-Key': KEY, 'X-Requested-With': 'body', 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers: { 'X-Key': KEY } });
    const out = await r.json();
    if (r.ok) fresh = out;
    error = out.error || '';
  } catch { error = "Can't reach your Mac. Check that it's awake and you're on the same Wi-Fi."; }
  if (!body && turn !== friendsTurn) return;       // a background refresh never overwrites a button you just pressed
  if (body) { friendsTurn++; actionFailed = !!error; if (!error) confirming = null; }
  if (fresh) friends = fresh;
  if (body || error || !actionFailed) friendsError = error;
  const sig = JSON.stringify([friends, friendsError, Math.floor(Date.now() / 60000)]);   // the minute keeps "5 min ago" honest
  if (tab === 'Friends' && (body || (sig !== friendsLast && !$('view').contains(document.activeElement)))) { friendsLast = sig; render(); }
  return !friendsError;
}
const ago = ms => { const m = Math.max(0, Math.floor((Date.now() - ms) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)} days ago`; };
function boxes(chosen, onchange) {
  return h('fieldset', {}, h('legend', { class: 'sub' }, 'What your friends can see'),
    CHOICES.map(([id, label]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: id, checked: chosen.includes(id), onchange }), label)));
}
const ticked = el => [...el.querySelectorAll('input[type=checkbox]')].filter(x => x.checked).map(x => x.name);
function busy(el, on) { el.querySelectorAll('button, input').forEach(x => { x.disabled = on; }); }

function joinCard() {
  if (joinForm) return joinForm;                 // kept, so a refresh never wipes what you're typing
  const invite = h('input', { id: 'invite', type: 'text', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', placeholder: 'https://', required: true });
  const name = h('input', { id: 'myname', type: 'text', autocomplete: 'given-name', maxlength: 24, required: true });
  joinForm = h('form', { class: 'card wide form', onsubmit: async e => {
    e.preventDefault(); busy(joinForm, true);
    const share = ticked(joinForm), done = await friendsCall({ do: 'join', invite: invite.value, name: name.value, share });
    if (joinForm) busy(joinForm, false);
    if (done) { joinForm = null; render(); }
  } },
  h('h2', {}, 'Join a friends group'),
  h('p', { class: 'sub' }, "Everyone in the group sees each other's latest numbers. Nothing is shared until you join."),
  h('label', { for: 'invite' }, 'Invite from a friend'), invite, h('label', { for: 'myname' }, 'Your name'), name,
  boxes(CHOICES.map(c => c[0])), h('button', { class: 'main', type: 'submit' }, 'Join and share'));
  return joinForm;
}
function friendCard(m) {
  const x = m.stats || {}, mine = m.id === friends.me, hasScore = ok(x.readiness);
  const color = LEVELS[x.level] || '--recover', R = 27, C = 2 * Math.PI * R;
  const svg = s('svg', { viewBox: '0 0 64 64', 'aria-hidden': 'true' });
  svg.append(s('circle', { cx: 32, cy: 32, r: R, fill: 'none', stroke: 'var(--line)', 'stroke-width': 6 }));
  if (hasScore && x.readiness > 0) svg.append(s('circle', { cx: 32, cy: 32, r: R, fill: 'none', stroke: `var(${color})`, 'stroke-width': 6, 'stroke-linecap': 'round',
    'stroke-dasharray': `${C * x.readiness / 100} ${C}`, transform: 'rotate(-90 32 32)' }));
  const facts = [ok(x.sleepSecs) && ['Sleep', dur(x.sleepSecs) + (ok(x.sleepScore) ? `, score ${x.sleepScore}` : '')], ok(x.steps) && ['Steps', num(x.steps)],
    ok(x.hrv) && ['HRV', `${x.hrv} ms`], ok(x.rhr) && ['Resting HR', `${x.rhr} bpm`],
    x.workouts?.length > 0 && ['Workout', x.workouts.map(w => `${nice(w.type)}, ${dur(w.secs)}`).join(' · ')]].filter(Boolean);
  const today = new Date(), iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const when = m.stats ? `${x.date && x.date < iso ? `From ${longDay(x.date)}. ` : ''}Watch synced ${ago(x.at)}` : '';
  const remove = friends.owner && !mine && sure(`remove-${m.id}`, 'Remove', `Remove ${m.name}? This also changes the invite.`, { do: 'remove', id: m.id }), asking = confirming === `remove-${m.id}`;
  if (remove && !asking) remove.setAttribute('aria-label', `Remove ${m.name}`);
  return h('section', { class: 'card friend' },
    h('div', { class: 'who' }, h('div', { class: 'mini' }, svg, h('b', {}, hasScore ? String(x.readiness) : '--')),
      h('div', {}, h('h2', {}, m.name + (mine ? ' (you)' : '')),
        h('p', { class: 'sub' }, !m.stats ? 'Nothing shared yet' : hasScore ? `Readiness${x.level ? `: ${x.level.toLowerCase()}` : ''}` : 'No readiness score'),
        when && h('p', { class: 'sub' }, when)), !asking && remove),
    facts.length > 0 && h('dl', {}, facts.map(([k, v]) => h('div', { class: k === 'Workout' ? 'full' : null }, h('dt', {}, k), h('dd', {}, v)))),
    asking && remove);
}
/* A button that asks once more before it acts. */
function sure(id, label, question, body) {
  if (confirming !== id) return h('button', { class: 'quiet', type: 'button', onclick: () => { confirming = id; render(); } }, label);
  const el = h('div', { class: 'sure' }, h('span', {}, question),
    h('button', { class: 'quiet bad', type: 'button', onclick: () => { busy(el, true); friendsCall(body); } }, label),
    h('button', { class: 'quiet', type: 'button', onclick: () => { confirming = null; render(); } }, 'Cancel'));
  return el;
}
function Friends() {
  const err = friendsError && h('p', { class: 'card wide', role: 'alert' }, friendsError);
  if (!friends) return [err || h('p', { class: 'empty wide' }, 'Loading your friends')];
  if (!friends.joined) return [err, joinCard()];
  const list = [...friends.members].sort((a, b) => (b.id === friends.me) - (a.id === friends.me) || (b.stats?.readiness ?? -1) - (a.stats?.readiness ?? -1) || a.name.localeCompare(b.name));
  const manage = h('section', { class: 'card wide form' });
  if (friends.invite) {
    const box = h('input', { id: 'share-invite', type: 'text', readonly: true, value: friends.invite, onfocus: e => e.target.select() });
    const copy = h('button', { class: 'main', type: 'button', onclick: async () => {
      box.focus(); box.setSelectionRange(0, 999);
      let done = false;
      try { await navigator.clipboard.writeText(box.value); done = true; } catch { done = document.execCommand('copy'); }   // plain http has no clipboard API
      copy.textContent = done ? 'Copied' : 'Selected, now copy it';
    } }, 'Copy invite');
    manage.append(h('label', { for: 'share-invite' }, 'Invite friends'), box, copy,
      h('p', { class: 'sub' }, 'They need this app and a Garmin. Anyone with the invite can join and see the group, so only send it to people you trust.'),
      sure('newcode', 'Make a new invite', 'The old invite will stop working. People already in stay in.', { do: 'newcode' }));
  }
  const picks = boxes(friends.share, () => { const share = ticked(picks); busy(picks, true); friendsCall({ do: 'choose', share }); });
  manage.append(picks, sure('leave', 'Leave group', 'Leave? Your numbers are deleted from the group.', { do: 'leave' }));
  return [err, ...list.map(friendCard), list.length < 2 && h('p', { class: 'card empty' }, friends.invite ? 'No friends here yet. Send them your invite.' : 'No one else is here yet'), manage];
}

/* ---------- shell ---------- */
const VIEWS = { Today, Sleep, Training, Trends, Friends };
function render() {
  hideTip();
  pending.length = 0;
  $('heading').textContent = tab;
  $('tabs').replaceChildren(...Object.keys(VIEWS).map(n => h('button', { type: 'button', 'aria-current': n === tab ? 'page' : null,
    onclick: () => { tab = n; confirming = null; actionFailed = false; friendsError = ''; render(); scrollTo(0, 0); if (n === 'Friends') friendsCall(); } }, n)));
  if (!data) return;
  $('view').className = tab.toLowerCase();
  $('view').replaceChildren(...VIEWS[tab]().filter(Boolean));
  draw();
}
function status(offline) {
  const st = data?.status, n = $('notice');
  let msg = '';
  if (offline) msg = "Can't reach your Mac. Check that it's awake and you're on the same Wi-Fi.";
  else if (st.demo) msg = 'Demo data. None of these numbers are yours.';
  else if (st.login) msg = `${st.error}. Run the sign-in command on your Mac to connect it.`;
  else if (st.error) msg = st.error;
  else if (st.phase === 'syncing' && !st.lastSync) msg = `First sync, this takes a few minutes. ${st.text}.`;
  else if (st.failed.length) msg = `Garmin didn't send: ${st.failed.join(', ')}. Everything else is up to date.`;
  else if (data.watchSync && Date.now() - data.watchSync > 3 * 3600e3) msg = `Your watch last synced ${new Date(data.watchSync).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })}. Open Garmin Connect on your phone to update.`;
  n.textContent = msg; n.hidden = !msg;
  $('view').classList.toggle('stale', !!offline);
  if (!st) return;
  const seen = data.watchSync || (st.lastSync ? st.lastSync * 1000 : null);
  const m = seen ? Math.max(0, Math.floor((Date.now() - seen) / 60000)) : null;
  $('sync').textContent = st.phase === 'syncing' ? 'Syncing' : m === null ? 'Sync now' : m < 1 ? 'Watch synced just now' : m < 60 ? `Watch synced ${m} min ago` : `Watch synced ${Math.floor(m / 60)}h ago`;
  $('sync').setAttribute('aria-label', `Sync now. ${$('sync').textContent}`);
}
let timer, last = '';
async function load() {
  clearTimeout(timer);
  try {
    const r = await fetch('/api/data', { headers: { 'X-Key': KEY } });
    if (!r.ok) throw new Error(r.status);
    const next = await r.json(), sig = JSON.stringify([next.days, next.levels, next.hrToday, next.bbToday, next.activities]);
    data = next;
    if (sig !== last) { last = sig; render(); }     // leave the page alone when nothing changed
    status(false);
    if (tab === 'Friends') friendsCall();
  } catch (e) { console.error(e); status(true); }
  timer = setTimeout(load, data?.status.phase === 'syncing' ? 5000 : 60000);
}
$('sync').addEventListener('click', async () => {
  $('sync').textContent = 'Syncing';
  try { await fetch('/api/sync', { method: 'POST', headers: { 'X-Key': KEY, 'X-Requested-With': 'body' } }); } catch { /* load() reports it */ }
  setTimeout(load, 700);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; draw(); } });
render();
load();
