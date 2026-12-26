// Track record tab: calls compared with the index after costs, the luck test, name merging, and the page.
// The arithmetic tests use made-up calls; the last test reads the real library (no money is spent).
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { scoreTrack, trackVerdict, personNamer, BENCHMARKS } from '../track.mjs';
import { inEnglish } from '../analysts.mjs';

// A finished call: realized is what following it made, bench what the index did over the same days.
const call = (o = {}) => ({ action: 'buy', analyst: 'Kunal', channel: 'Zee Business', iso: '2026-11-02', time: '0:30:00', stock: 'X', symbol: 'X',
  ...o, eval: { status: 'target_hit', realized: 2, exitOn: '2026-11-05', preMarket: true, ...o.eval }, bench: o.bench === null ? undefined : { symbol: 'NIFTYBEES', name: 'Nifty 50', ret: 1, ...o.bench } });

test.describe('the arithmetic', () => {
  test('a buy must beat the index, a sell must fall more than it, after costs', () => {
    const t = scoreTrack([
      call({ eval: { realized: 5 }, bench: { ret: 2 } }),                                   // bought: +5% while the index rose 2%
      call({ action: 'sell', eval: { realized: 4 }, bench: { ret: -1 } }),                   // sold: the stock fell 4%, the index 1%
      call({ eval: { realized: 1, exitOn: '2026-11-02', status: 'closed_eod' }, bench: { ret: 0.5 } }), // pre-market, closed the same day
    ], { costHeld: 0.3, costSameDay: 0.1, minCalls: 2 });
    const [buy, sell, sameDay] = t.people[0].callList;
    expect([buy.vsIndex, buy.cost, buy.net]).toEqual([3, 0.3, 2.7]);
    expect([sell.vsIndex, sell.net]).toEqual([3, 2.7]);
    expect([sameDay.vsIndex, sameDay.cost, sameDay.net]).toEqual([0.5, 0.1, 0.4]);
    expect(t.overall).toMatchObject({ calls: 3, avgReturn: 3.33, avgNet: 1.93, beatRate: 100, hitRate: 100 });
  });

  test('running calls, same-close intraday calls and calls without an index price are left out', () => {
    const t = scoreTrack([
      call(),
      call({ eval: { status: 'open' } }),
      call({ eval: { status: 'closed_eod', exitOn: '2026-11-02', preMarket: false } }),
      call({ bench: null }),
      call({ action: 'hold' }),
    ], { minCalls: 1 });
    expect([t.finished, t.running, t.sameDay, t.noIndex]).toEqual([1, 1, 1, 1]);
  });

  test('more than luck: a long steady record beats the index, a short one is too few to judge', () => {
    const steady = Array.from({ length: 30 }, (_, i) => call({ analyst: 'Steady', iso: `2026-11-${String(i % 28 + 1).padStart(2, '0')}`, eval: { realized: 2 + (i % 3) * 0.5 }, bench: { ret: 0 } }));
    const noisy = Array.from({ length: 30 }, (_, i) => call({ analyst: 'Noisy', eval: { realized: i % 2 ? 12 : -10 }, bench: { ret: 0 } }));
    const lucky = Array.from({ length: 3 }, () => call({ analyst: 'Lucky', eval: { realized: 15 }, bench: { ret: 0 } }));
    const losing = Array.from({ length: 25 }, (_, i) => call({ analyst: 'Losing', eval: { realized: -3 - (i % 4) }, bench: { ret: 0 } }));
    const t = scoreTrack([...steady, ...noisy, ...lucky, ...losing], { minCalls: 20 });
    const by = Object.fromEntries([...t.people, ...t.few].map(p => [p.name, p]));
    expect(by.Steady.verdict).toBe('beats');
    expect(by.Noisy.verdict).toBe('unclear');
    expect(by.Losing.verdict).toBe('trails');
    expect(by.Lucky.verdict).toBe('few');
    expect(by.Lucky.rank).toBeUndefined();
    // Ranked by the low end of the range: steady first, even though Lucky's average is the highest.
    expect(t.people.map(p => p.name)).toEqual(['Steady', 'Noisy', 'Losing']);
    expect(by.Steady.low).toBeGreaterThan(0);
    expect(t.counts).toEqual({ beats: 1, trails: 1, unclear: 1 });
    expect(trackVerdict(t).join(' ')).toContain('3 people have 20 or more finished calls. 1 beat the index by more than luck would explain, 1 trailed it');
  });

  test('earlier and later half: does beating the index last?', () => {
    const half = (name, early, late) => [
      ...Array.from({ length: 6 }, () => call({ analyst: name, iso: '2026-10-01', eval: { realized: early }, bench: { ret: 0 } })),
      ...Array.from({ length: 6 }, () => call({ analyst: name, iso: '2026-12-01', eval: { realized: late }, bench: { ret: 0 } })),
    ];
    const t = scoreTrack([...half('A', 2, 1), ...half('B', 2, -1), ...half('C', -2, -1), ...half('D', -2, 1)], { minCalls: 5 });
    expect(t.lasts).toMatchObject({ people: 4, splitIso: '2026-12-01', wonEarly: 2, wonAgain: 1, lostEarly: 2, wonLater: 1 });
    expect(t.people.find(p => p.name === 'A')).toMatchObject({ early: { calls: 6, avgNet: 1.7 }, late: { calls: 6, avgNet: 0.7 } });
    expect(trackVerdict(t).join(' ')).toContain('So past results said little about later ones.');
  });
});

test.describe('one person, several spellings', () => {
  test('Hindi names are written in English letters', () => {
    const names = { 'राकेश': 'Rakesh', 'रचना': 'Rachna', 'सिद्धार्थ': 'Siddharth', 'वीरेंद्र': 'Virendra', 'शिवांगी': 'Shivangi', 'चंदन': 'Chandan',
      'सतपुते': 'Satpute', 'मंगला': 'Mangla', 'अक्षय': 'Akshay', 'विश्वास': 'Vishwas', 'बगड़िया': 'Bagriya', 'सिद्धार्थ राय मंगला': 'Siddharth Ray Mangla',
      'Anil Singhvi': 'Anil Singhvi' };
    for (const [hi, en] of Object.entries(names)) expect(inEnglish(hi), hi).toBe(en);
    expect(inEnglish(null)).toBeNull();
  });

  test('Hindi and English, first names, and words read with the name', () => {
    const rows = [
      ...['राकेश', 'Rakesh Bansal', 'Rakesh'].map(analyst => ({ analyst, channel: 'Zee Business' })),
      ...['आशा', 'आशीष', 'Ashish'].map(analyst => ({ analyst, channel: 'CNBC Awaaz' })),
      ...['सुमित', 'बेहद पसंद सुमित'].map(analyst => ({ analyst, channel: 'Zee Business' })),
      { analyst: 'कुणाल', channel: 'Zee Business' }, { analyst: 'कुणाल', channel: 'CNBC Awaaz' },
    ];
    rows.push(...['करें', 'वक्त', 'सुमित', 'सुमित'].map(analyst => ({ analyst, channel: 'Zee Business' })), { analyst: 'स्वाति', channel: 'Zee Business' });
    const nameOf = personNamer(rows, new Set(['बेहद', 'पसंद', 'सुमित', 'वक्त']));
    expect(['राकेश', 'Rakesh'].map(nameOf)).toEqual(['Rakesh Bansal', 'Rakesh Bansal']);
    expect(nameOf('आशीष')).toBe('Ashish');
    expect(nameOf('आशा')).toBe('Asha');                 // Asha is not Ashish, and is written in English
    expect(nameOf('बेहद पसंद सुमित')).toBe('Sumit');      // "really like Sumit" is Sumit
    expect(nameOf('स्वाति')).toBe('Swati');
    expect(nameOf('करें')).toBeNull();                   // "do", not a name
    expect(nameOf('वक्त')).toBeNull();                   // an everyday word heard as a name only once
    expect(nameOf(null)).toBeNull();
  });
});

const mock = {
  settings: { costHeld: 0.3, costSameDay: 0.15, minCalls: 20 }, finished: 60, running: 4, noIndex: 0, sameDay: 2, unnamed: 3,
  source: 'ai', channel: '', transcripts: 12, readByAi: 2, readByRules: 10, from: '2026-10-01', to: '2026-12-01', tradingDays: 10, benchmarks: BENCHMARKS,
  overall: { calls: 60, hitRate: 50, avgReturn: 0.5, avgIndex: 0.1, avgNet: -0.2, beatRate: 45, low: -0.9, high: 0.5, t: -0.6 },
  byChannel: [{ name: 'Zee Business', calls: 60, hitRate: 50, avgReturn: 0.5, avgIndex: 0.1, avgNet: -0.2, beatRate: 45, low: -0.9, high: 0.5, t: -0.6 }],
  lasts: { people: 0 }, counts: { beats: 1, trails: 0, unclear: 0 },
  verdict: ['Following every call: +0.50% a call on average.', 'Steadiest record: Kunal.'],
  people: [{ rank: 1, name: 'Kunal', channels: ['Zee Business'], spellings: ['कुणाल', 'Kunal'], first: '2026-10-01', last: '2026-12-01', calls: 50, hitRate: 60,
    avgReturn: 1.5, avgIndex: 1, avgNet: 0.7, beatRate: 60, low: 0.1, high: 1.3, t: 2.3, verdict: 'beats',
    early: { calls: 25, avgNet: 0.9 }, late: { calls: 25, avgNet: 0.5 },
    callList: [{ iso: '2026-11-02', time: '0:30:00', channel: 'Zee Business', stock: 'Infosys', symbol: 'INFY', cap: 'Large', action: 'buy', entry: 1500,
      target: 1560, stop_loss: 1470, quote: 'इंफोसिस खरीदें', link: 'https://www.youtube.com/watch?v=x&t=1795s', analyst: 'Kunal', status: 'target_hit',
      exitOn: '2026-11-05', realized: 4, index: 'Nifty 50', indexRet: 1.2, vsIndex: 2.8, cost: 0.3, net: 2.5 }] }],
  few: [{ name: 'Neha', channels: ['Zee Business'], spellings: ['नेहा'], first: '2026-11-02', last: '2026-11-03', calls: 3, hitRate: 100, avgReturn: 5,
    avgIndex: 4, avgNet: 3.7, beatRate: 100, low: 1, high: 6, t: 3, verdict: 'few', early: { calls: 0, avgNet: null }, late: { calls: 3, avgNet: 3.7 }, callList: [] }],
};

test.describe('Track record tab', () => {
  test('verdict, ranking, a person\'s calls, too-few list, channels and CSV (intercepted)', async ({ page }) => {
    let asked = null;
    await page.route('**/api/track?*', route => { asked = new URL(route.request().url()).searchParams; route.fulfill({ json: mock }); });
    await page.goto('/');
    await page.click('#tabs [data-tab="track"]');
    await expect(page.locator('#trStatus')).toContainText('12 transcripts over 10 days (1 Oct 2026 – 1 Dec 2026). 2 read by AI, 10 by the free reader. 60 finished calls');
    expect(Object.fromEntries(asked)).toMatchObject({ source: 'ai', costHeld: '0.3', costSameDay: '0.15', minCalls: '20' });
    await expect(page.locator('#trVerdict li')).toHaveCount(2);
    const row = page.locator('#trTable tbody tr').first();
    await expect(row).toContainText('Kunal');
    await expect(row).toContainText('Beats the index');
    await expect(row).toContainText('+0.1% to +1.3%');
    await page.click('#trTable [data-tr]');
    const detail = page.locator('#trTable tr.detail');
    await expect(detail).toContainText('Spellings merged: कुणाल, Kunal');
    await expect(detail).toContainText('Infosys');
    await expect(detail).toContainText('Nifty 50 +1.2%');
    await expect(detail.locator('a[href*="t=1795s"]')).toBeVisible();
    await expect(page.locator('#trFewSum')).toHaveText('1 people with fewer than 20 finished calls (too few to judge)');
    await expect(page.locator('#trChan tbody tr')).toHaveCount(2);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#trCsvAll')]);
    const csv = await readFile(await dl.path(), 'utf8');
    expect(csv).toContain('"Kunal","2026-11-02","0:30:00","Zee Business","Infosys","INFY","Large","buy"');
    // Changing the costs asks again with them.
    await page.fill('#trHeld', '0.5');
    await page.click('#trGo');
    await expect.poll(() => asked.get('costHeld')).toBe('0.5');
  });

  test('real library: every finished call is compared with an index for its size', async ({ request }) => {
    test.setTimeout(600_000);
    const t = await (await request.get('/api/track?source=rules', { timeout: 600_000 })).json();
    expect(t.finished).toBeGreaterThan(1000);
    expect(t.overall.calls).toBe(t.finished);
    const names = new Set(Object.values(BENCHMARKS).map(b => b.name));
    const calls = [...t.people, ...t.few].flatMap(p => p.callList);
    expect(calls.length).toBeGreaterThan(500);
    expect(calls.every(c => names.has(c.index) && c.indexRet != null && c.net != null)).toBe(true);
    expect(calls.filter(c => c.cap === 'Large').every(c => c.index === 'Nifty 50')).toBe(true);
    expect(t.people.every(p => p.calls >= 20 && p.rank)).toBe(true);
    expect(t.verdict[0]).toMatch(/^Following every call: /);
  });
});

test.describe('Calls tab: filter by analyst', () => {
  test('pick an analyst, combine with the action, click a name to show only theirs (intercepted)', async ({ page }) => {
    const c = (person, analyst, action, stock) => ({ person, analyst, action, stock, symbol: stock.toUpperCase(), iso: '2026-11-03', date: '3 November 2026',
      time: '0:40:00', channel: 'Zee Business', quote: 'q', link: 'https://www.youtube.com/watch?v=x&t=1s', timeframe: 'short_term', target: 110, stop_loss: 95,
      eval: { status: 'open', returns: {}, entryUsed: 100 } });
    const calls = [c('Rakesh Bansal', 'राकेश', 'buy', 'Infy'), c('Rakesh Bansal', 'Rakesh Bansal', 'sell', 'Tcs'), c('Kunal', 'कुणाल', 'buy', 'Itc'),
      c(null, null, 'buy', 'Sbin')];
    await page.route('**/api/calls?*', r => r.fulfill({ json: { calls, review: null, scorecard: {
      byAnalyst: [{ name: 'Rakesh Bansal', calls: 2, targetHit: 0, slHit: 0, hitRate: null }, { name: 'Kunal', calls: 1, targetHit: 0, slHit: 0, hitRate: null }],
      byChannel: [{ name: 'Zee Business', calls: 4, targetHit: 0, slHit: 0, hitRate: null }] } } }));
    await page.route('**/api/tally?*', r => r.fulfill({ json: { stocks: [], totals: { stocks: 0, statements: 0 }, coverage: { transcripts: 0, ai: 0, words: 0, days: 0, failed: [] } } }));
    await page.route('**/api/ai/pending?*', r => r.fulfill({ json: { pending: [] } }));
    await page.goto('/');
    await page.click('#tabs [data-tab="calls"]');
    await expect(page.locator('#cAnalystWrap')).toBeHidden();          // not on the stock count
    await page.click('#cView [data-view="calls"]');
    await expect(page.locator('#cAnalyst option')).toHaveText(['All (2 named)', 'Rakesh Bansal (2)', 'Kunal (1)', '(not named) (1)']);
    await page.selectOption('#cAnalyst', 'Rakesh Bansal');
    await expect(page.locator('#cTable tbody tr')).toHaveCount(2);      // both spellings
    await expect(page.locator('#cStatus')).toContainText('2 calls by Rakesh Bansal');
    await expect(page.locator('#cTable [title="Heard as राकेश"]')).toHaveText('Rakesh Bansal');
    await page.selectOption('#cAction', 'sell');
    await expect(page.locator('#cTable tbody tr')).toHaveCount(1);
    await expect(page.locator('#cTable')).toContainText('Tcs');
    await page.selectOption('#cAction', '');
    await page.selectOption('#cAnalyst', '(not named)');
    await expect(page.locator('#cTable')).toContainText('Sbin');
    await expect(page.locator('#cTable tbody tr')).toHaveCount(1);
    await page.selectOption('#cAnalyst', '');
    await page.click('#scAnalyst [data-analyst="Kunal"]');              // a name in the scorecard
    await expect(page.locator('#cAnalyst')).toHaveValue('Kunal');
    await expect(page.locator('#cTable tbody tr')).toHaveCount(1);
    await page.click('#cTable [data-analyst="Kunal"]');                 // clicking it again shows everyone
    await expect(page.locator('#cAnalyst')).toHaveValue('');
    await expect(page.locator('#cTable tbody tr')).toHaveCount(4);
  });
});
