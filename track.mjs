// Long-run track record: every finished call in the library, compared with what the market did over the same days,
// after trading costs, with a test of whether an analyst's record is long and steady enough to be more than luck.
import { loadLibrary } from './subtitles.mjs';
import { loadAnalysis } from './ai.mjs';
import { loadRuleResult, commonWords } from './rules.mjs';
import { callRows } from './calls.mjs';
import { getBhav } from './prices.mjs';
import { loadUniverse } from './universe.mjs';
import { roman, alike } from './phonetic.mjs';

// Index ETFs in the NSE bhavcopy, one per stock size, used as "the market" for that stock.
export const BENCHMARKS = {
  Large: { symbol: 'NIFTYBEES', name: 'Nifty 50' },
  Mid: { symbol: 'MID150BEES', name: 'Nifty Midcap 150' },
  Small: { symbol: 'HDFCSML250', name: 'Nifty Smallcap 250' },
};
const benchOf = cap => BENCHMARKS[cap] || BENCHMARKS.Small; // micro caps and stocks outside the list: small caps

// Round-trip costs in % of the trade: STT, stamp duty, exchange and SEBI fees, GST and a little slippage.
export const DEFAULT_COSTS = { held: 0.3, sameDay: 0.15 };
export const DEFAULT_MIN_CALLS = 20;
const FINISHED = new Set(['target_hit', 'sl_hit', 'expired', 'closed_eod']);

const round = (v, d = 2) => v == null || !Number.isFinite(v) ? null : +v.toFixed(d);
const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

// Readings for every transcript: the AI's where it has read the stream (source 'ai'), else the free reader's.
async function readings({ channel, source }) {
  const lib = (await loadLibrary()).filter(e => !channel || e.channel === channel);
  const out = [];
  let ai = 0;
  for (const entry of lib) {
    const a = source === 'ai' ? await loadAnalysis(entry) : null;
    if (a) ai++;
    out.push({ entry, analysis: a || await loadRuleResult(entry), by: a ? 'ai' : 'rules' });
  }
  return { results: out, ai, rules: out.length - ai };
}

// The call days are read once and kept for 10 minutes; costs and the minimum only change the arithmetic.
const cache = new Map();
async function loadRows({ channel = '', source = 'ai', fresh = false }) {
  const key = `${source}|${channel}`;
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < 10 * 60e3) return hit;
  const { results, ai, rules } = await readings({ channel, source });
  const rows = await callRows(results);
  const { bySymbol } = await loadUniverse();
  for (const r of rows) r.cap = bySymbol.get(r.symbol)?.cap || 'Micro';
  await addBenchmark(rows);
  const val = { at: Date.now(), rows, transcripts: results.length, ai, rules,
    days: [...new Set(results.map(r => r.entry.iso))].sort() };
  cache.set(key, val);
  return val;
}

// What the size's index did between the call's entry and exit: from the open for a pre-market call, else from that
// day's close, to the close of the day the call was closed.
async function addBenchmark(rows) {
  for (const r of rows) {
    const e = r.eval;
    if (!['buy', 'sell'].includes(r.action) || e.realized == null || !e.exitOn) continue;
    const b = benchOf(r.cap);
    const day0 = (await getBhav(r.iso).catch(() => null))?.[b.symbol];
    const day1 = (await getBhav(e.exitOn).catch(() => null))?.[b.symbol];
    const start = e.preMarket ? day0?.o : day0?.c;
    if (!start || !day1) continue;
    r.bench = { symbol: b.symbol, name: b.name, ret: round((day1.c - start) / start * 100) };
  }
}

// A name said once in Hindi and once in English, or a first name alone, is the same person when it sounds the same
// and no one else fits: "राकेश" and "Rakesh Bansal" on Zee Business are one row. `common` is the everyday Hindi
// words, so that a name read with the words before it ("बेहद पसंद सुमित") is just the name.
export function personNamer(rows, common = new Set()) {
  // A leading everyday word stays only if it is also a name given on its own several times ("सिद्धार्थ राय मंगला").
  const alone = new Map();
  for (const r of rows) if (r.analyst && !r.analyst.includes(' ')) alone.set(r.analyst, (alone.get(r.analyst) || 0) + 1);
  const clean = name => {
    const w = name.split(/\s+/);
    while (w.length > 1 && common.has(w[0]) && (alone.get(w[0]) || 0) < 5) w.shift();
    return w.join(' ');
  };
  const chans = new Map();
  for (const r of rows) if (r.analyst) {
    const n = clean(r.analyst);
    if (!chans.has(n)) chans.set(n, { calls: 0, channels: new Set() });
    const c = chans.get(n); c.calls++; c.channels.add(r.channel);
  }
  const names = [...chans.keys()];
  const shares = (a, b) => [...chans.get(a).channels].some(ch => chans.get(b).channels.has(ch));
  // Two names alone must sound nearly the same ("आशा" is not "आशीष"); a first name next to a full one a little less.
  const sounds = (a, b, min = 0.9) => alike(roman(a), roman(b)) >= min;
  const latin = n => !/[ऀ-ॿ]/.test(n);
  const words = n => n.split(/\s+/);
  const fulls = names.filter(n => words(n).length > 1);
  const map = new Map();
  // Full names spelled in both scripts.
  for (const n of fulls) {
    const same = fulls.find(f => f !== n && latin(f) && !latin(n) && words(f).length === words(n).length && sounds(f, n, 0.85) && shares(f, n));
    map.set(n, same || n);
  }
  // A first or last name alone joins the one full name it belongs to.
  for (const n of names.filter(n => words(n).length === 1)) {
    const fit = [...new Set(fulls.map(f => map.get(f)))].filter(f => shares(f, n) && (sounds(words(f)[0], n, 0.8) || sounds(words(f).at(-1), n, 0.8)));
    if (fit.length === 1) map.set(n, fit[0]);
  }
  // Single names left over: the same name in two scripts is one person, shown in English where there is one.
  const left = names.filter(n => !map.has(n)).sort((a, b) => Number(latin(b)) - Number(latin(a)) || chans.get(b).calls - chans.get(a).calls);
  for (const n of left) map.set(n, left.find(o => map.get(o) === o && o !== n && shares(o, n) && sounds(o, n)) || n);
  return name => (name ? map.get(clean(name)) || clean(name) : null);
}

// The arithmetic, separate from the reading so it can be tested: rows carry eval (realized, status, exitOn, iso) and
// bench (index return over the same days).
export function scoreTrack(rows, { costHeld = DEFAULT_COSTS.held, costSameDay = DEFAULT_COSTS.sameDay, minCalls = DEFAULT_MIN_CALLS, common } = {}) {
  const tradable = rows.filter(r => ['buy', 'sell'].includes(r.action) && r.eval?.realized != null);
  const running = tradable.filter(r => !FINISHED.has(r.eval.status)).length;
  // A same-day call made during market hours is priced at that day's close and closed at the same close: with daily
  // prices there is nothing to judge.
  const blindSpot = r => r.eval.exitOn === r.iso && !r.eval.preMarket;
  const sameDay = tradable.filter(r => FINISHED.has(r.eval.status) && blindSpot(r)).length;
  const done = tradable.filter(r => FINISHED.has(r.eval.status) && r.bench && !blindSpot(r));
  const noIndex = tradable.filter(r => FINISHED.has(r.eval.status) && !r.bench && !blindSpot(r)).length;
  const nameOf = personNamer(done, common);

  const calls = done.map(r => {
    const dir = r.action === 'buy' ? 1 : -1;
    const sameDay = r.eval.exitOn === r.iso;
    const cost = sameDay ? costSameDay : costHeld;
    // A buy has to beat the index; a sell has to fall more than the index (or rise less).
    const vsIndex = round(r.eval.realized - dir * r.bench.ret);
    return { ...r, person: nameOf(r.analyst) || '(not named)', cost, vsIndex, net: round(vsIndex - cost), afterCosts: round(r.eval.realized - cost) };
  }).sort((a, b) => a.iso.localeCompare(b.iso) || a.time.localeCompare(b.time, undefined, { numeric: true }));

  // Earlier and later half of the period, split at the middle call, for "does it last?".
  const splitIso = calls.length ? calls[Math.floor(calls.length / 2)].iso : null;
  const stats = cs => {
    const xs = cs.map(c => c.net), n = xs.length, m = mean(xs);
    const sd = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) : null;
    const se = sd != null ? sd / Math.sqrt(n) : null;
    const decided = cs.filter(c => ['target_hit', 'sl_hit'].includes(c.eval.status));
    return {
      calls: n,
      hitRate: decided.length ? Math.round(100 * decided.filter(c => c.eval.status === 'target_hit').length / decided.length) : null,
      avgReturn: round(mean(cs.map(c => c.eval.realized))), avgIndex: round(mean(cs.map(c => c.vsIndex))),
      avgNet: round(m), beatRate: n ? Math.round(100 * xs.filter(x => x > 0).length / n) : null,
      low: se != null ? round(m - 2 * se) : null, high: se != null ? round(m + 2 * se) : null, t: se ? round(m / se) : null,
    };
  };
  const verdictOf = s => s.calls < minCalls ? 'few' : s.t >= 2 ? 'beats' : s.t <= -2 ? 'trails' : 'unclear';

  const groups = new Map();
  for (const c of calls) {
    if (!groups.has(c.person)) groups.set(c.person, []);
    groups.get(c.person).push(c);
  }
  const people = [...groups].filter(([name]) => name !== '(not named)').map(([name, cs]) => {
    const s = stats(cs);
    const early = cs.filter(c => c.iso < splitIso), late = cs.filter(c => c.iso >= splitIso);
    return { name, channels: [...new Set(cs.map(c => c.channel))], spellings: [...new Set(cs.map(c => c.analyst))], first: cs[0].iso, last: cs.at(-1).iso,
      ...s, verdict: verdictOf(s), early: { calls: early.length, avgNet: round(mean(early.map(c => c.net))) },
      late: { calls: late.length, avgNet: round(mean(late.map(c => c.net))) }, callList: cs };
  });
  // Ranked by the low end of the likely range, so a long steady record beats a short lucky one.
  const ranked = people.filter(p => p.calls >= minCalls).sort((a, b) => b.low - a.low || b.avgNet - a.avgNet);
  ranked.forEach((p, i) => { p.rank = i + 1; });
  const few = people.filter(p => p.calls < minCalls).sort((a, b) => b.calls - a.calls);

  // Does beating the index in the earlier half carry on into the later half?
  const both = people.filter(p => p.early.calls >= 5 && p.late.calls >= 5);
  const wonEarly = both.filter(p => p.early.avgNet > 0), lostEarly = both.filter(p => p.early.avgNet <= 0);
  const lasts = { people: both.length, splitIso, wonEarly: wonEarly.length, wonAgain: wonEarly.filter(p => p.late.avgNet > 0).length,
    lostEarly: lostEarly.length, wonLater: lostEarly.filter(p => p.late.avgNet > 0).length };

  const byChannel = [...new Set(calls.map(c => c.channel))].sort().map(ch => ({ name: ch, ...stats(calls.filter(c => c.channel === ch)) }));
  const unnamed = groups.get('(not named)')?.length || 0;
  return { settings: { costHeld, costSameDay, minCalls }, finished: calls.length, running, noIndex, sameDay, unnamed,
    overall: stats(calls), byChannel, lasts, people: ranked, few,
    counts: { beats: ranked.filter(p => p.verdict === 'beats').length, trails: ranked.filter(p => p.verdict === 'trails').length,
      unclear: ranked.filter(p => p.verdict === 'unclear').length },
    calls };
}

// The plain-language summary above the table.
export function trackVerdict(t) {
  const pct = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v ?? 0).toFixed(2) + '%';
  const out = [];
  if (!t.finished) return ['No finished calls with prices yet. Calls count once they hit their target or stop-loss, or after 20 trading days.'];
  out.push(`Following every call: ${pct(t.overall.avgReturn)} a call on average, ${pct(t.overall.avgIndex)} compared with the index over the same days, ` +
    `and ${pct(t.overall.avgNet)} after costs. ${t.overall.beatRate}% of calls beat the index after costs.`);
  const { beats, trails, unclear } = t.counts, n = t.people.length;
  if (!n) out.push(`No one has ${t.settings.minCalls} or more finished calls yet, so no one can be judged. The list below shows who is closest.`);
  else {
    out.push(`${n} people have ${t.settings.minCalls} or more finished calls. ${beats} beat the index by more than luck would explain, ${trails} trailed it, ` +
      `and for ${unclear} the record can't be told apart from luck yet.`);
    const top = t.people[0];
    out.push(`Steadiest record: ${top.name} (${top.channels.join(', ')}), ${top.calls} calls, ${pct(top.avgNet)} a call after costs compared with the index ` +
      `(likely between ${pct(top.low)} and ${pct(top.high)}).`);
  }
  const L = t.lasts;
  if (L.people >= 4) out.push(`Does it last? Of the ${L.wonEarly} people who beat the index before ${L.splitIso}, ${L.wonAgain} also beat it afterwards; ` +
    `of the ${L.lostEarly} who didn't, ${L.wonLater} did afterwards. ${L.wonEarly && L.lostEarly && L.wonAgain / L.wonEarly > L.wonLater / L.lostEarly + 0.15
      ? 'So past winners did better than past losers.' : 'So past results said little about later ones.'}`);
  if (t.running) out.push(`${t.running} calls are still running (under 20 trading days, neither level hit) and are left out until they finish.`);
  if (t.sameDay) out.push(`${t.sameDay} intraday calls made during market hours are left out: with daily prices only, they would be bought and sold at the same close.`);
  if (t.unnamed) out.push(`${t.unnamed} finished calls could not be tied to a person; they count in "Following every call" only.`);
  return out;
}

export async function trackRecord({ channel = '', source = 'ai', costHeld, costSameDay, minCalls, fresh } = {}) {
  const num = (v, d) => v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v);
  const base = await loadRows({ channel, source, fresh: fresh === true || fresh === '1' });
  const t = scoreTrack(base.rows, { costHeld: num(costHeld, DEFAULT_COSTS.held), costSameDay: num(costSameDay, DEFAULT_COSTS.sameDay),
    minCalls: Math.max(2, num(minCalls, DEFAULT_MIN_CALLS)), common: await commonWords() });
  // Only what the page shows of each call (not its price path), to keep the answer small.
  const slim = c => ({ iso: c.iso, time: c.time, channel: c.channel, stock: c.stock, symbol: c.symbol, cap: c.cap, action: c.action,
    entry: c.entry ?? c.eval.entryUsed, target: c.target, stop_loss: c.stop_loss, quote: c.quote, link: c.link, analyst: c.analyst,
    status: c.eval.status, exitOn: c.eval.exitOn, realized: c.eval.realized, index: c.bench.name, indexRet: c.bench.ret,
    vsIndex: c.vsIndex, cost: c.cost, net: c.net });
  for (const p of [...t.people, ...t.few]) p.callList = p.callList.map(slim);
  const { calls, ...rest } = t;
  return { ...rest, verdict: trackVerdict(t), source, channel, transcripts: base.transcripts, readByAi: base.ai, readByRules: base.rules,
    from: base.days[0] || null, to: base.days.at(-1) || null, tradingDays: base.days.length, benchmarks: BENCHMARKS };
}
