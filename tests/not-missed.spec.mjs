// Stock count, second pass: company names the captions garble or cut short, which stock a recommendation is about when
// its name isn't beside it, and the list of recommending phrases that were not counted. Reads saved transcripts and
// that day's NSE prices; nothing here spends money or changes settings.
import { test, expect } from '@playwright/test';
import { loadLibrary } from '../subtitles.mjs';
import { findNames, guessNames, likeness } from '../names.mjs';
import { adviceFor, stockTally, KINDS, MISSED_REASONS } from '../tally.mjs';

const sec = t => t.split(':').reduce((a, n) => a * 60 + Number(n), 0);
const words = text => text.split(' ').map((w, i) => ({ w, t: i * 400, seg: 0 }));
const said = async text => (await findNames(words(text))).map(n => n.index ? 'INDEX' : n.commodity ? 'COMMODITY' : n.symbol);
const guessed = async text => [...new Set((await guessNames(words(text))).map(g => g.symbol))];
// What the count reads, and what it leaves uncounted, within `within` seconds of a moment in a saved stream.
async function around(iso, channel, time, within = 20) {
  const e = (await loadLibrary()).find(x => x.iso === iso && x.channel === channel && !x.source);
  const { rows, missed } = await adviceFor(e, 'rules');
  const close = r => Math.abs(sec(r.time) - sec(time)) <= within;
  return { rows: rows.filter(close), missed: missed.filter(close) };
}
const calls = r => r.rows.map(x => `${x.kind} ${x.symbol}`);

test.describe('company names the captions garble or cut short', () => {
  test('a match by sound must sound alike with the vowels in', async () => {
    expect(likeness('लुपिन', 'lupin')).toBeGreaterThan(0.95);
    expect(likeness('कोफors', 'coforge')).toBeGreaterThan(0.75);
    expect(likeness('भारतीयों', 'britannia')).toBeLessThan(0.7);
    // These share their consonants with City Union Bank, LIC Housing Finance, SBI Life, KRN and FSN (Nykaa).
    for (const text of ['साथ उन्होंने कहा', 'लेके जाएंगे', 'सुबह ले लीजिए', 'करनी होती है', 'फैशन में']) expect(await said(text), text).toEqual([]);
  });

  test('names cut short, run together, in mixed script, and short ones', async () => {
    expect(await said('मैक्स हेल्थ केयर')).toEqual(['MAXHEALTH']);      // "Healthcare" written as two words
    expect(await said('मैक्स हेल्थ का')).toEqual(['MAXHEALTH']);        // … and cut short
    expect(await said('डीवी लैब में')).toEqual(['DIVISLAB']);
    expect(await said('JSW Infra जिसमें')).toEqual(['JSWINFRA']);       // not JSW Steel
    expect(await said('पेज Industries के')).toEqual(['PAGEIND']);       // not PI Industries
    expect(await said('ओएनgसी शॉर्ट')).toEqual(['ONGC']);               // a letter left in English
    expect(await said('एमआरपीl पर')).toEqual(['MRPL']);
    expect(await said('शिपिंग कॉरपोरेशन ऑफ इंडिया')).toEqual(['SCI']); // "-tion" is written शन
    expect(await said('लोधा पे')).toEqual(['LODHA']);                   // two consonants, but the same sound
    expect(await said('निफ़ी में खरीदारी')).toEqual(['INDEX']);
  });

  test('guesses at garbled names, the closest first', async () => {
    expect((await guessed('God प्रॉपर्टीज में'))[0]).toBe('GODREJPROP');
    expect((await guessed('टॉरेंट पार में')).slice(0, 2)).toEqual(['TORNTPOWER', 'TORNTPHARM']);
    expect((await guessed('आईआईएफ Finance'))[0]).toBe('IIFL');
    expect((await guessed('Bharat Fort में'))[0]).toBe('BHARATFORG');
    expect((await guessed('राम सिल्क मिल्स में'))[0]).toBe('SIYSIL');   // Siyaram Silk Mills, not in the Nifty Total Market
    expect((await guessed('बीएएल में'))[0]).toBe('BEL');                // initials one letter off
    expect(await guessed('यहां पर खरीदारी')).toEqual([]);               // everyday words are not guessed at
  });
});

test.describe('which stock a recommendation is about', () => {
  test('the stock under discussion, named a while before, when the levels fit its price', async () => {
    // "सीडीएसएल पर पॉजिटिव है … (50 words) … करंट लेवल्स पे खरीदारी करेंगे और 1390 का स्टॉप लॉस लगा लेंगे"
    const r = await around('2026-11-12', 'CNBC Awaaz', '1:06:23');
    expect(r.rows.map(x => [x.kind, x.symbol, x.stop_loss, x.link])).toContainEqual(['buy', 'CDSL', 1390, 'before']);
  });

  test('a garbled name, guessed and confirmed by the target and stop-loss', async () => {
    // "… सो यहां पे बाय की रेकमेंडेशन रहेगी 1824 के आसपास चल रहा है" after "Bharat Fort"
    const forge = await around('2026-11-04', 'Zee Business', '6:52:48', 5);
    expect(forge.rows.map(x => [x.kind, x.symbol, x.target, x.stop_loss, x.link])).toContainEqual(['buy', 'BHARATFORG', 1880, 1747, 'guess']);
    // "RK 4G में भी खरीदारी राय है ₹750 के स्टॉप लॉस से"
    const rk = await around('2026-11-12', 'Zee Business', '1:51:30', 5);
    expect(rk.rows.map(x => [x.kind, x.symbol, x.target, x.stop_loss])).toContainEqual(['buy', 'RKFORGE', 777, 750]);
  });

  test('levels that lead up to a name are that stock\'s, and settle a loose match', async () => {
    // "₹765 ₹775 के टारगेट के लिए कैंप्स में भी खरीदारी की राय": CAMS at ₹750, not Campus Activewear at ₹270.
    const r = await around('2026-11-13', 'Zee Business', '1:55:27', 15);
    expect(r.rows.map(x => [x.kind, x.symbol, x.target, x.stop_loss])).toContainEqual(['buy', 'CAMS', 765, 730]);
    expect(calls(r)).not.toContain('buy CAMPUS');
  });

  test('an option belongs to the stock whose price its strike is near', async () => {
    // "nसle का ₹1230 का कॉल ऑप्शन जो ₹28 पे ट्रेड हो रहा है उसमें ₹19 के स्टॉप लॉस से खरीदारी करनी है", after Balrampur Chini
    expect(calls(await around('2026-11-03', 'CNBC Awaaz', '6:29:39', 10))).toEqual(['call NESTLEIND']);
    // "Jio financial के ऑप्शन में … 210 वाला कॉल ऑप्शन जो ₹6.90 पे ट्रेड हो रहा है उसमें ₹4.90 के स्टॉप लॉस से खरीदारी करनी है"
    expect(calls(await around('2026-11-02', 'CNBC Awaaz', '1:13:21', 5))).toEqual(['call JIOFIN']);
  });

  test('a company the finder now knows is not passed over for the one named before it', async () => {
    // "ओएनgसी शॉर्ट करना चाहिए … 227 का जो लेवल है … उसके नीचे फिसलता है तो जरूर शॉर्ट करना चाहिए", after Oil India
    const r = await around('2026-11-05', 'Zee Business', '2:43:40', 30);
    expect(calls(r)).toContain('sell ONGC');
    expect(calls(r)).not.toContain('sell OIL');
    // "पेज Industries … शॉर्ट टर्म के लिए अवॉइड करना चाहिए"
    expect(calls(await around('2026-11-12', 'Zee Business', '7:37:27', 5))).toEqual(['avoid PAGEIND']);
  });

  test('advice on a mutual fund scheme is not advice on the bank it is named after', async () => {
    // "SBI कॉन्ट्रा को स्विच करके आप … इंडिया कॉन्ट्रा फंड में निवेश करें"
    const r = await around('2026-11-11', 'CNBC Awaaz', '7:45:27', 10);
    expect(r.rows).toEqual([]);
    expect(r.missed.map(m => m.reason)).toEqual(['not_stock']);
  });

  test('a statement resting on less than a certain name says so', async () => {
    const e = (await loadLibrary()).find(x => x.iso === '2026-11-04' && x.channel === 'Zee Business' && !x.source);
    const { rows } = await adviceFor(e, 'rules');
    const byWords = rows.filter(r => r.from === 'words');
    expect(byWords.length).toBeGreaterThan(40);
    for (const r of byWords) {
      expect(['beside', 'before', 'after', 'guess'], r.link).toContain(r.link);
      if (r.check) expect(['name', 'far']).toContain(r.check);
      // A guess, or a name matched loosely, is either confirmed by both levels or marked to check.
      if (r.sure < 2 && !(r.target != null && r.stop_loss != null)) expect(r.check, `${r.time} ${r.symbol}`).toBe('name');
    }
  });
});

test.describe('nothing is dropped silently', () => {
  test('every recommending phrase that is not counted is listed with a reason', async () => {
    const e = (await loadLibrary()).find(x => x.iso === '2026-11-12' && x.channel === 'Zee Business' && !x.source);
    const { rows, missed } = await adviceFor(e, 'rules');
    expect(rows.length).toBeGreaterThan(40);
    expect(missed.length).toBeGreaterThan(20);
    for (const m of missed) {
      expect(MISSED_REASONS[m.reason], m.reason).toBeTruthy();
      expect(KINDS[m.kind], m.kind).toBeTruthy();
      expect(m.time).toMatch(/^\d+:\d\d:\d\d$/);
      expect(m.quote.length).toBeGreaterThan(10);
      expect(typeof m.likely).toBe('boolean');
    }
    // "निफ़ी 24,975 25,125 इस रेंज में आए तो दो टुकड़ों में खरीदिए": the index, however the captions spell it.
    const nifty = missed.filter(m => Math.abs(sec(m.time) - sec('1:32:06')) <= 60);
    expect(nifty.length).toBeGreaterThan(0);
    for (const m of nifty) expect(m.reason).toBe('not_stock');
  });

  test('the count returns them: totals by reason, and the list on request', async () => {
    const range = { from: '2026-11-11', to: '2026-11-13', source: 'rules' };
    const t = await stockTally(range);
    expect(t.review.items).toBeUndefined();
    expect(t.review.total).toBe(Object.values(t.review.counts).reduce((a, b) => a + b, 0));
    expect(t.review.likely).toBeGreaterThan(0);
    expect(t.review.likely).toBeLessThan(t.review.total);

    const likely = (await stockTally({ ...range, review: '1', reason: 'likely' })).review;
    expect(likely.matching).toBe(t.review.likely);
    expect(likely.items).toHaveLength(Math.min(300, likely.matching));
    for (const i of likely.items) {
      expect(i.likely).toBe(true);
      expect(i.link).toMatch(/youtube\.com\/watch\?v=.+&t=\d+s$/);
      expect(likely.reasons[i.reason]).toBeTruthy();
    }
    const index = (await stockTally({ ...range, review: '1', reason: 'not_stock' })).review;
    expect(index.matching).toBe(t.review.counts.not_stock);
    expect(new Set(index.items.map(i => i.reason))).toEqual(new Set(['not_stock']));
  });
});

test.describe('Not counted (Calls tab)', () => {
  let errors;
  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/ai/analyze', r => r.fulfill({ json: { started: 0 } })); // never spend money
  });
  test.afterEach(() => expect(errors, 'no errors in the page').toEqual([]));

  const review = { reasons: { no_name: 'No company name was recognised near it', moved_on: 'A company was named earlier, but the talk seemed to have moved on',
    not_stock: 'About Nifty, an index, a commodity or a fund' }, counts: { no_name: 2, not_stock: 1 }, total: 3, likely: 1 };
  const base = { source: 'rules', coverage: { transcripts: 2, ai: 0, words: 2, days: 1, failed: [] }, totals: { stocks: 1, statements: 1, buy: 1, sell: 0, hold: 0, call: 0, put: 0, check: 0 },
    stocks: [{ key: 'ITC', symbol: 'ITC', name: 'ITC', industry: 'Fast Moving Consumer Goods', cap: 'Large', mcap: 320656, buy: 1, sell: 0, hold: 0, call: 0, put: 0, total: 1, net: 1,
      view: 'buy', check: 0, experts: [], brokers: [], channels: { 'Zee Business': 1 }, days: 1, first: '2026-11-12', last: '2026-11-12', lastKind: 'buy', lastTarget: null,
      lastStopLoss: null, targetHit: 0, slHit: 0, avgMove: null, moves: 0 }] };
  const row = (extra = {}) => ({ iso: '2026-11-12', date: '12 November 2026', channel: 'Zee Business', time: '1:51:30', link: 'https://www.youtube.com/watch?v=Y2sHR9t_Cz4&t=6685s',
    kind: 'buy', label: 'Buy', said: 'खरीदारी राय', reason: 'no_name', likely: true, last: 'Karnataka Bank', maybe: [{ name: 'Ramkrishna Forgings', heard: 'RK 4G' }],
    quote: 'RK 4G में भी खरीदारी राय है ₹750 के स्टॉप लॉस से खरीदारी करें', ...extra });

  test('says how many phrases were not counted and lists them by reason', async ({ page }) => {
    const asked = [];
    await page.route('**/api/tally?*', r => {
      const p = new URL(r.request().url()).searchParams;
      if (!p.get('review')) return r.fulfill({ json: { ...base, review } });
      asked.push(p.get('reason'));
      const items = p.get('reason') === 'not_stock' ? [row({ reason: 'not_stock', likely: false, last: '', maybe: [], said: 'खरीदिए', quote: 'निफ़ी 24,975 25,125 इस रेंज में आए तो दो टुकड़ों में खरीदिए' })] : [row()];
      r.fulfill({ json: { ...base, review: { ...review, matching: items.length, shown: items.length, items } } });
    });
    await page.goto('/');
    await page.locator('#tabs button[data-tab="calls"]').click();
    await expect(page.locator('#nOut')).toBeVisible();
    await expect(page.locator('#nNote')).toContainText('3 more recommending phrases');
    await expect(page.locator('#nReason option')).toHaveText(['Likely calls (1)', 'No company recognised (2)', 'Nifty, commodities, funds (1)', 'Everything (3)']);
    await expect(page.locator('#nTable tr')).toHaveCount(0); // fetched only when asked for

    await page.click('#nShow');
    const first = page.locator('#nTable tbody tr').first();
    await expect(first).toContainText('No company name was recognised near it');
    await expect(first).toContainText('Last named: Karnataka Bank');
    await expect(first).toContainText('Sounds like: Ramkrishna Forgings (“RK 4G”)');
    await expect(first.locator('a')).toHaveAttribute('href', /youtube\.com\/watch\?v=Y2sHR9t_Cz4&t=6685s$/);
    await expect(page.locator('#nStatus')).toHaveText('Showing 1 of 1, newest first.');

    await page.selectOption('#nReason', 'not_stock');
    await expect(page.locator('#nTable tbody tr').first()).toContainText('About Nifty, an index, a commodity or a fund');
    expect(asked).toEqual(['likely', 'not_stock']);
  });

  test('stays out of the way when everything was counted, or an older server sends no list', async ({ page }) => {
    await page.route('**/api/tally?*', r => r.fulfill({ json: base }));
    await page.goto('/');
    await page.locator('#tabs button[data-tab="calls"]').click();
    await expect(page.locator('#tTable tbody tr').first()).toBeVisible();
    await expect(page.locator('#nOut')).toBeHidden();
  });
});
