// Stock count on the Calls tab: the keyword reader (which phrases are advice, which company they are about), the
// per-stock count, and the table in the browser. Reads saved transcripts; nothing here spends money or changes settings.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { loadLibrary } from '../subtitles.mjs';
import { findNames, spelledLetters } from '../names.mjs';
import { phrasesIn, adviceFor, stockTally, KINDS } from '../tally.mjs';
import { loadUniverse, capOf } from '../universe.mjs';
import { skelEn } from '../phonetic.mjs';

const sec = t => t.split(':').reduce((a, n) => a * 60 + Number(n), 0);
const said = async text => (await findNames(text.split(' ').map((w, i) => ({ w, t: i * 400, seg: 0 }))))
  .map(n => n.index ? 'INDEX' : n.commodity ? 'COMMODITY' : n.symbol);
// What the count reads within a minute of a moment in a saved stream.
async function near(iso, channel, time) {
  const e = (await loadLibrary()).find(x => x.iso === iso && x.channel === channel && !x.source);
  const { rows } = await adviceFor(e, 'rules');
  return rows.filter(r => Math.abs(sec(r.time) - sec(time)) <= 60);
}

test.describe('stock list', () => {
  test('the Nifty Total Market companies with sector and size by market cap', async () => {
    const { list, bySymbol } = await loadUniverse();
    expect(list.length).toBeGreaterThanOrEqual(750);
    expect(list.length).toBeLessThan(800);
    expect(new Set(list.map(s => s.symbol)).size).toBe(list.length);
    expect(list.every(s => s.name && s.industry)).toBe(true);
    expect(list.some(s => /^DUMMY/.test(s.symbol))).toBe(false);
    expect(bySymbol.get('RELIANCE')).toMatchObject({ name: 'Reliance Industries', industry: 'Oil Gas & Consumable Fuels', rank: 1, cap: 'Large' });
    expect(bySymbol.get('PFC').cap).toBe('Mid'); // rank 101
    expect([capOf(100), capOf(101), capOf(250), capOf(251), capOf(501), capOf(null)]).toEqual(['Large', 'Mid', 'Mid', 'Small', 'Micro', '']);
  });
});

test.describe('company names in captions', () => {
  test('watchlist spellings, symbols, spelled letters and names by sound', async () => {
    expect(await said('ITC पर खरीदारी')).toEqual(['ITC']);
    expect(await said('एनटीपीसी में')).toEqual(['NTPC']);
    expect(spelledLetters('एमएंडएम')).toBe('m&m');
    expect(spelledLetters('खरीदारी')).toBeNull();
    expect(await said('एथर एनर्जी को खरीदने')).toEqual(['ATHERENERG']);
    expect(await said('फिनोलेक्स केबल्स पर')).toEqual(['FINCABLES']);
    expect(await said('टिप्स म्यूजिक')).toEqual(['TIPSMUSIC']);       // "Music" is said with a z
    expect(await said('अंबूजा सीमेंट')).toEqual(['AMBUJACEM']);       // the anusvara before ब is an m
    expect(await said('आरती इंडस्ट्रीज')).toEqual(['AARTIIND']);      // "Industries" ends in ज
    expect(await said('Hidalco को')).toEqual(['HINDALCO']);           // one letter off
  });

  test('names made of everyday words, and the longest name wins', async () => {
    expect(await said('बैंक ऑफ इंडिया')).toEqual(['BANKINDIA']);
    expect(await said('बैंक ऑफ')).toEqual([]);
    expect(await said('साउथ इंडियन बैंक')).toEqual(['SOUTHBANK']);    // not Indian Bank
    expect(await said('टाटा मोटर्स')).toEqual(['TMCV']);              // the watchlist's old symbol, now listed as TMCV
  });

  test('what is not a company', async () => {
    expect(await said('कल इंडिया में')).toEqual([]);                  // "tomorrow India", not Coal India
    expect(await said('इस बैंक')).toEqual([]);
    expect(await said('निफ्टी में खरीदारी')).toEqual(['INDEX']);
    expect(await said('सोने में खरीदारी')).toEqual(['COMMODITY']);
    expect(await said('SBI म्यूचुअल फंड')).toEqual([]);               // a fund, not the bank
    expect(skelEn('reliance')).toBe('rlns');                          // the shared sound key is unchanged
  });
});

test.describe('recommending phrases', () => {
  const acts = text => phrasesIn(text).map(p => p.act);
  test('advice in its usual forms', () => {
    expect(phrasesIn('ITC पर खरीदारी की राय है')).toEqual([{ act: 'buy', said: 'खरीदारी की राय' }]);
    expect(acts('करें खरीदारी नवीन फ्लोरिन')).toEqual(['buy']);
    expect(acts('खरीद के चलेंगे टारगेट रखेंगे')).toEqual(['buy']);
    expect(acts('यहां पर आप रख सकते हैं तेजी')).toEqual(['buy']);
    expect(acts('Federal Bank को जोड़ेंगे')).toEqual(['buy']);
    expect(acts('लॉन्ग पोजीशन बना सकते हैं')).toEqual(['buy']);
    expect(acts('इसको शॉर्ट करेंगे')).toEqual(['sell']);
    expect(acts('बिकवाली की सलाह रहेगी')).toEqual(['sell']);
    expect(acts('बेच दीजिए')).toEqual(['sell']);
    expect(acts('यहां प्रॉफिट बुक करें')).toEqual(['book']);
    expect(acts('एग्जिट कर लें')).toEqual(['exit']);
    expect(acts('इसे अवॉइड करें')).toEqual(['avoid']);
    expect(acts('होल्ड करके चलें')).toEqual(['hold']);
    expect(acts('बाय की रेटिंग रखी है')).toEqual(['buy']);
  });

  test('the same words that are not advice', () => {
    for (const text of ['एफआईआई की खरीदारी देखने को मिली', 'बिकवाली हावी रही', 'Maruti ने गाड़ियां बेचीं', 'शॉर्ट टर्म के लिए अच्छा है',
      'गुड बाय', 'बाय 30% की ग्रोथ', 'प्रमोटर बेचेंगे 5% हिस्सा', 'तेजी देखने को मिली', 'सेल ने देश के निर्माणों को']) expect(acts(text), text).toEqual([]);
  });

  test('questions, "नहीं" and earlier calls being recalled do not count', () => {
    expect(acts('अब क्या खरीदें')).toEqual([]);
    expect(acts('होल्ड करें या बेच दें')).toEqual([]);
    expect(acts('अभी बेचना नहीं है')).toEqual([]);
    expect(acts('कल खरीदारी की राय दी थी')).toEqual([]);
    expect(acts('शॉट्स कंप्लीटली अवॉयड करना चाहिए')).toEqual([]);     // "avoid shorting" is not "avoid the stock"
    expect(acts('पर क्या राय है खरीदारी की राय है')).toEqual(['buy']); // the answer after the question counts
  });
});

test.describe('reading saved streams', () => {
  test('buy, call option and put option, each on the stock named beside it', async () => {
    // "… फ्यूचर्स में Colgate में करें खरीदारी, ऑप्शंस में आज एमसीएक्स की कॉल ऑप्शन खरीदने की सलाह"
    const rows = await near('2026-11-04', 'Zee Business', '0:59:00');
    const got = rows.map(r => `${r.kind} ${r.symbol}`);
    expect(got).toEqual(expect.arrayContaining(['buy COLPAL', 'call MCX', 'put INFY']));
    // The morning picks are read out again an hour later: one statement, marked as said twice.
    expect(rows.find(r => r.symbol === 'MCX' && r.kind === 'call').again).toBeGreaterThanOrEqual(2);
  });

  test('"प्रमोटर बेचेंगे 5.5% हिस्सा" is news, not a sell call on the stock named before it', async () => {
    expect((await near('2026-11-04', 'Zee Business', '1:05:25')).filter(r => KINDS[r.kind].side === 'bear')).toEqual([]);
  });

  test('"ऐड करेंगे" with levels that fit the day\'s price, and a pick named by "चुना है"', async () => {
    // "Halco रहेगा तीसरा पिक … इसको ऐड करेंगे … स्टॉप लॉस रहेगा 893 का और 960 के टारगेट"
    const cnbc = await near('2026-10-19', 'CNBC Awaaz', '0:17:20');
    expect(cnbc.map(r => [r.kind, r.symbol, r.target, r.stop_loss])).toContainEqual(['buy', 'HINDALCO', 960, 893]);
    expect(cnbc.map(r => `${r.kind} ${r.symbol}`)).toContain('buy ATHERENERG');
    // "फंडामेंटल तौर पे मैंने इंडिया सीमेंट को चुना है"
    expect((await near('2026-10-19', 'Zee Business', '0:49:24')).map(r => `${r.kind} ${r.symbol}`)).toContain('buy INDIACEM');
  });

  test('every statement has a time, a known kind, a symbol and words to check it by', async () => {
    const e = (await loadLibrary()).find(x => x.iso === '2026-11-04' && x.channel === 'CNBC Awaaz' && !x.source);
    const { reader, rows } = await adviceFor(e, 'rules');
    expect(reader).toBe('words');
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) {
      expect(r.time).toMatch(/^\d+:\d\d:\d\d$/);
      expect(KINDS[r.kind], r.kind).toBeTruthy();
      expect(r.symbol).toBeTruthy();
      expect(r.quote.length).toBeGreaterThan(10);
    }
  });
});

test.describe('the count', () => {
  test('per stock: buy / sell / hold / call / put, sector, size, experts, days and price check', async () => {
    const t = await stockTally({ from: '2026-11-02', to: '2026-11-12', source: 'rules', symbol: 'ITC' });
    // Every transcript of those days, including videos added by URL.
    const saved = (await loadLibrary()).filter(e => e.iso >= '2026-11-02' && e.iso <= '2026-11-12').length;
    expect(saved).toBeGreaterThanOrEqual(16);
    expect(t.coverage).toMatchObject({ transcripts: saved, words: saved, ai: 0, days: 8 });
    expect(t.totals.buy).toBeGreaterThan(300);
    expect(t.totals.statements).toBe(t.totals.buy + t.totals.sell + t.totals.hold + t.totals.call + t.totals.put);
    expect(t.totals.stocks).toBe(t.stocks.length);
    const itc = t.stocks.find(s => s.symbol === 'ITC');
    expect(itc).toMatchObject({ name: 'ITC', industry: 'Fast Moving Consumer Goods', cap: 'Large', view: 'buy' });
    expect(itc.buy).toBeGreaterThanOrEqual(8);
    expect(itc.days).toBeGreaterThanOrEqual(3);
    expect(Object.keys(itc.channels)).toEqual(expect.arrayContaining(['CNBC Awaaz', 'Zee Business']));
    expect(itc.total).toBe(itc.buy + itc.sell + itc.hold + itc.call + itc.put);
    // The statements behind the row.
    expect(t.items.length).toBe(itc.total);
    expect(t.items.every(i => i.key === 'ITC' && /&t=\d+s$/.test(i.link))).toBe(true);
    // Sorted by buy-side count.
    expect(t.stocks[0].buy + t.stocks[0].call).toBeGreaterThanOrEqual(t.stocks[5].buy + t.stocks[5].call);
  });

  test('source AI: the AI\'s calls where it has read the stream, keywords elsewhere, no index rows', async () => {
    const t = await stockTally({ from: '2026-10-16', to: '2026-10-16', source: 'ai' });
    expect(t.coverage.ai).toBeGreaterThanOrEqual(1);
    expect(t.coverage.ai + t.coverage.words).toBe(t.coverage.transcripts);
    expect(t.stocks.some(s => /nifty|sensex/i.test(s.name))).toBe(false);
    const rules = await stockTally({ from: '2026-10-16', to: '2026-10-16', source: 'rules' });
    expect(rules.coverage.ai).toBe(0);
  });
});

// ---------------------------------------------------------------- the Calls tab
test.describe('Stock count (Calls tab)', () => {
  let errors;
  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/api/ai/analyze', r => r.fulfill({ json: { started: 0 } })); // never spend money
  });
  test.afterEach(() => expect(errors, 'no errors in the page').toEqual([]));

  const stock = (extra = {}) => ({ key: 'ITC', symbol: 'ITC', name: 'ITC', industry: 'Fast Moving Consumer Goods', cap: 'Large', mcap: 320656,
    buy: 5, sell: 1, hold: 2, call: 1, put: 0, total: 9, net: 5, view: 'buy', check: 2, experts: ['Anil Singhvi', 'Kunal Saraogi'], brokers: ['Jefferies'],
    channels: { 'Zee Business': 6, 'CNBC Awaaz': 3 }, days: 3, first: '2026-11-03', last: '2026-11-12', lastKind: 'buy', lastTarget: 297, lastStopLoss: 280,
    targetHit: 2, slHit: 1, avgMove: 1.88, moves: 6, ...extra });
  const mocked = {
    source: 'rules', totals: { stocks: 3, statements: 16, buy: 8, sell: 5, hold: 2, call: 1, put: 0, check: 3 },
    coverage: { transcripts: 4, ai: 0, words: 4, days: 2, failed: [] },
    stocks: [stock(),
      stock({ key: 'INFY', symbol: 'INFY', name: 'Infosys', industry: 'Information Technology', buy: 1, sell: 4, hold: 0, call: 0, put: 2, total: 7, net: -5, view: 'sell', check: 1,
        experts: [], brokers: [], lastKind: 'put', lastTarget: null, lastStopLoss: null, targetHit: 0, slHit: 0, avgMove: null }),
      stock({ key: 'name:zetwerk', symbol: '', name: 'Zetwerk', industry: '', cap: '', buy: 2, sell: 0, hold: 0, call: 0, put: 0, total: 2, net: 2, days: 1, check: 0 })],
  };
  const item = { key: 'ITC', iso: '2026-11-12', date: '12 November 2026', channel: 'CNBC Awaaz', time: '0:07:02', link: 'https://www.youtube.com/watch?v=tbzj-w534s8&t=417s',
    symbol: 'ITC', stock: 'ITC', kind: 'buy', label: 'Buy', said: 'खरीदारी की राय', analyst: 'Rakesh Bansal', broker: null, target: 297, stop_loss: 280,
    timeframe: 'short_term', quote: '297 के टारगेट के लिए ITC पर खरीदारी की राय है', from: 'levels', again: 2, check: 'far', result: { status: 'target_hit', hitOn: '2026-11-13', d5: null, now: 3.2 } };

  async function openMocked(page) {
    const asked = [];
    await page.route('**/api/tally?*', r => {
      const u = new URL(r.request().url());
      asked.push(Object.fromEntries(u.searchParams));
      r.fulfill({ json: u.searchParams.get('symbol') ? { ...mocked, items: [item] } : mocked });
    });
    await page.goto('/');
    await page.locator('#tabs button[data-tab="calls"]').click();
    await expect(page.locator('#tTable tbody tr').first()).toBeVisible();
    return asked;
  }

  test('opens on the count, with a row per stock and its columns', async ({ page }) => {
    const asked = await openMocked(page);
    await expect(page.locator('#cView button.on')).toHaveText('Stock count');
    await expect(page.locator('#cCallsView')).toBeHidden();
    expect(asked[0].source).toBe('ai'); // AI stays the default source
    await expect(page.locator('#tStatus')).toContainText('3 stocks, 16 statements: 8 buy, 5 sell, 2 hold, 1 call option, 0 put option');
    await expect(page.locator('#tStatus')).toContainText('The AI has not read these yet');
    await expect(page.locator('#tStatus')).toContainText('3 of the statements are marked "to check"');
    await expect(page.locator('#tTable thead th')).toHaveText(['#', 'Stock', 'Buy', 'Sell', 'Hold', 'Call', 'Put', 'View', 'Experts', 'Channels', 'Days', 'Last said', 'After the call']);
    const itc = page.locator('#tTable tbody tr').first();
    await expect(itc).toContainText('ITC');
    await expect(itc).toContainText('Fast Moving Consumer Goods · Large cap · 2 to check');
    await expect(itc.locator('td.n')).toHaveText(['5', '1', '2', '1', '·']);
    await expect(itc).toContainText('2 + 1 brokerage');
    await expect(itc).toContainText('Zee 6 · CNBC 3');
    await expect(itc).toContainText('3 of 2');
    await expect(itc).toContainText('target 297 · SL 280');
    await expect(itc).toContainText('2 hit target');
    await expect(page.locator('#tTable tbody tr').nth(1)).toContainText('Not in the Nifty Total Market list'); // Zetwerk, second by buy calls
  });

  test('sorting, filters and "said at least"', async ({ page }) => {
    await openMocked(page);
    const names = () => page.locator('#tTable tbody [data-open]').allTextContents();
    expect(await names()).toEqual(['ITC', 'Zetwerk', 'Infosys']); // most buy calls first
    await page.click('#tTable th[data-sort="sell"]');
    expect(await names()).toEqual(['Infosys', 'ITC', 'Zetwerk']);
    await page.click('#tTable th[data-sort="name"]');
    expect(await names()).toEqual(['Infosys', 'ITC', 'Zetwerk']);
    await page.click('#tTable th[data-sort="name"]');
    expect(await names()).toEqual(['Zetwerk', 'ITC', 'Infosys']);
    await page.fill('#tFind', 'inf');
    expect(await names()).toEqual(['Infosys']);
    await page.fill('#tFind', '');
    await page.selectOption('#tSide', 'options');
    expect(await names()).toEqual(['ITC', 'Infosys']);
    await page.selectOption('#tSide', '');
    await page.selectOption('#tSector', 'Information Technology');
    expect(await names()).toEqual(['Infosys']);
    await page.selectOption('#tSector', '');
    await page.fill('#tMin', '8');
    expect(await names()).toEqual(['ITC']);
    await page.fill('#tMin', '99');
    await expect(page.locator('#tTable')).toContainText('No stock matches these filters.');
  });

  test('a stock opens to its statements, with the moment on YouTube', async ({ page }) => {
    const asked = await openMocked(page);
    await page.click('#tTable [data-open="ITC"]');
    const detail = page.locator('#tTable [data-detail="ITC"]');
    await expect(detail.locator('tbody tr')).toHaveCount(1);
    expect(asked.at(-1).symbol).toBe('ITC');
    await expect(detail).toContainText('Rakesh Bansal');
    await expect(detail).toContainText('खरीदारी की राय');
    await expect(detail).toContainText('said 2 times that day');
    await expect(detail).toContainText('Check ▶: the company was named a while before this');
    await expect(detail).toContainText('Target hit');
    await expect(detail.locator('a')).toHaveAttribute('href', /watch\?v=tbzj-w534s8&t=417s$/);
    await page.click('#tTable [data-open="ITC"]');
    await expect(page.locator('#tTable [data-detail]')).toHaveCount(0);
  });

  test('CSV downloads of the table and of every statement', async ({ page }) => {
    const asked = await openMocked(page);
    await page.fill('#cFrom', '2026-11-02');
    await page.fill('#cTo', '2026-11-12');
    const grab = async click => {
      const [d] = await Promise.all([page.waitForEvent('download'), click()]);
      return { name: d.suggestedFilename(), text: (await readFile(await d.path())).toString() };
    };
    const table = await grab(() => page.click('#tCsv'));
    expect(table.name).toBe('stock_count_2026-11-02_2026-11-12.csv');
    expect(table.text.split('\r\n')[0]).toContain('"Stock","NSE symbol","Sector","Size"');
    expect(table.text).toContain('"ITC","ITC","Fast Moving Consumer Goods","Large","320656","5","1","2","1","0","5","Buy"');
    const all = await grab(() => page.click('#tCsvAll'));
    expect(all.name).toBe('stock_statements_2026-11-02_2026-11-12.csv');
    expect(asked.at(-1).symbol).toBe('*');
    expect(all.text).toContain('"2026-11-12","0:07:02","CNBC Awaaz","ITC","ITC","Buy","खरीदारी की राय","Rakesh Bansal"');
  });

  test('"Every call" shows the list of calls; the choice of view is remembered', async ({ page }) => {
    await openMocked(page);
    await page.route('**/api/calls?*', r => r.fulfill({ json: { calls: [], scorecard: { byAnalyst: [], byChannel: [] }, review: null } }));
    await page.click('#cView [data-view="calls"]');
    await expect(page.locator('#cStocksView')).toBeHidden();
    await expect(page.locator('#cStatus')).toContainText(/No AI calls yet|not been read by the AI/);
    await expect(page.locator('#cActionWrap')).toBeVisible();
    await page.reload();
    await expect(page.locator('#tab-calls')).toBeVisible(); // the tab is remembered too
    await expect(page.locator('#cView button.on')).toHaveText('Every call');
    await page.click('#cView [data-view="stocks"]');
    await expect(page.locator('#tTable tbody tr').first()).toBeVisible();
    await expect(page.locator('#cActionWrap')).toBeHidden();
  });

  test('real data: a day read by the free keyword reader', async ({ page }) => {
    await page.goto('/');
    await page.locator('#tabs button[data-tab="calls"]').click();
    await page.fill('#cFrom', '2026-11-04');
    await page.fill('#cTo', '2026-11-04');
    await page.selectOption('#cSource', 'rules');
    await expect(page.locator('#tStatus')).toContainText('From 2 transcripts over 1 day. Read by the free keyword reader.');
    expect(await page.locator('#tTable tbody tr').count()).toBeGreaterThan(20);
    await page.locator('#tTable tbody [data-open]').first().click();
    await expect(page.locator('#tTable tr.detail tbody tr').first()).toBeVisible();
    await expect(page.locator('#tTable tr.detail a').first()).toHaveAttribute('href', /youtube\.com\/watch\?v=.+&t=\d+s$/);
    await expect(page.locator('#cAnalyze')).toBeHidden(); // nothing to pay for with the free reader
  });
});
