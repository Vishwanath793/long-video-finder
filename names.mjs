// Finds company names in caption words for the stock count on the Calls tab. In order of trust:
//   1. exact watchlist spellings ("एमफेसिस", "halco"),
//   2. NSE symbols and one-word names in English letters ("ITC", "Infosys"), also one letter off ("Swiggi"),
//   3. letters spelled out in Hindi ("एनटीपीसी" = NTPC, "एमएंडएम" = M&M),
//   4. names by sound ("फिनोलेक्स केबल्स" = Finolex Cables): the Nifty Total Market companies, then every other
//      NSE company for names of two or more words. In full, cut short ("मैक्स हेल्थ"), written as more or fewer words
//      ("डीवी लैब"), or by the symbol when it is said as a word ("कैम्स"). The sound keys leave the vowels out, so every
//      such match is checked again with the vowels in: "लेके जाएंगे" is not LIC Housing.
// The rule-based calls check a name against that day's price; here there is no price, so each match says how sure
// it is (3 exact, 2 a full name by sound, 1 a single word or a little-known company by sound) and how alike it sounds
// (`like`, 0 … 1), and the caller decides.
//   5. guessNames: for words that are none of the above, the companies they could be a garbled form of ("बीएएल" for
//      BEL, "God प्रॉपर्टीज" for Godrej Properties). Never a match on their own.
import { loadWatchlist } from './analysis.mjs';
import { loadUniverse } from './universe.mjs';
import { getEquityList } from './prices.mjs';
import { skel, skelEn, skelEnVariants, skelFine, isDev, GENERIC, roman, alike, flaps } from './phonetic.mjs';
import { commonWords, aliasKey } from './rules.mjs';

// ---------- letters spelled out in Hindi ----------
const LETTERS = { 'ए': 'a', 'बी': 'b', 'सी': 'c', 'डी': 'd', 'ई': 'e', 'एफ': 'f', 'जी': 'g', 'एच': 'h', 'आई': 'i', 'जे': 'j',
  'के': 'k', 'एल': 'l', 'एम': 'm', 'एन': 'n', 'ओ': 'o', 'पी': 'p', 'क्यू': 'q', 'आर': 'r', 'एस': 's', 'टी': 't', 'यू': 'u',
  'वी': 'v', 'डब्ल्यू': 'w', 'डब्लू': 'w', 'एक्स': 'x', 'वाई': 'y', 'जेड': 'z', 'एंड': '&' };
const LETTER_NAMES = Object.keys(LETTERS).sort((a, b) => b.length - a.length);

// "एनटीपीसी" -> "ntpc", "एमएंडएम" -> "m&m"; null when the word isn't made only of letter names.
const letterCache = new Map();
export function spelledLetters(word) {
  if (letterCache.has(word)) return letterCache.get(word);
  const w = word.normalize('NFC').replace(/़/g, '');
  const walk = i => {
    if (i === w.length) return '';
    // A letter the captions left in English inside the word: "ओएनgसी", "एमआरपीl".
    if (/[a-z]/i.test(w[i])) { const rest = walk(i + 1); return rest == null ? null : w[i].toLowerCase() + rest; }
    for (const n of LETTER_NAMES) {
      if (!w.startsWith(n, i)) continue;
      const rest = walk(i + n.length);
      if (rest != null) return LETTERS[n] + rest;
    }
    return null;
  };
  let out = w.length <= 24 ? walk(0) : null;
  if (out && (out.replace(/&/g, '').length < 2 || /^&|&$/.test(out))) out = null;
  letterCache.set(word, out);
  return out;
}

// ---------- sound keys ----------
// One word's key is its consonants (phonetic.mjs), with two additions that keep different names apart:
// an "a" in front when the word starts with a vowel sound ("Abbott" vs "Bata"; य counts, as in Union / यूनियन), and
// no final "s", so "टावर" and "Towers", "मोटर" and "Motors" agree.
const shape = (vowelStart, k) => (vowelStart ? 'a' : '') + (k.length > 2 ? k.replace(/s$/, '') : k);
const VOWEL_DEV = /^[अ-औय]/, VOWEL_EN = /^[aeiouy]/i;
// How Hindi writes two English sounds: an anusvara before प / ब / म is "m" ("कंपनी" company, "अंबूजा" Ambuja), and
// the plural of words in -y / -e ends in ज ("इंडस्ट्रीज" Industries, "टेक्नोलॉजीज" Technologies).
// (Not in a short word: "पेज" is Page, not a plural.)
const devSound = w => { const s = flaps(w).replace(/ं(?=[पफबभम])/g, 'म्'); return [...s].length >= 5 ? s.replace(/([ीे])ज$/, '$1') : s; };
const keyCache = new Map();
// A caption word's key. Letters spelled out in Hindi are read as the letters ("आईडीएफसी" like "IDFC").
function wordKey(w) {
  let k = keyCache.get(w);
  if (k === undefined) {
    const letters = isDev(w) ? spelledLetters(w) : null;
    k = letters ? shape(VOWEL_EN.test(letters), skelEn(letters))
      : shape(isDev(w[0]) ? VOWEL_DEV.test(w) : VOWEL_EN.test(w), skel(isDev(w) ? devSound(w) : w));
    keyCache.set(w, k);
  }
  return k;
}
// Every way a name's words may be heard, as lists of word keys: an English word can be said more than one way
// ("Chola" / "Bosch", "Forgings" / "Target", "Music" / "Basic"). At most 16, the plain readings first.
function nameParts(words) {
  let all = [[]];
  for (const w of words) {
    // "Prestige" is written "प्रेस्टीज", which is keyed like a plural in -ies: without its last sound.
    const vs = isDev(w) ? [wordKey(w)] : [...new Set(skelEnVariants(w).flatMap(k => /[gs]e$/.test(w) && /j$/.test(k) && k.length > 3 ? [k, k.slice(0, -1)] : [k]).map(k => shape(VOWEL_EN.test(w), k)))];
    all = all.flatMap(p => vs.map(v => [...p, v])).slice(0, 16);
  }
  return all;
}
const consonants = key => key.replace(/a/g, '').length;
// A closer key (repeated consonants kept) that picks between names whose keys are the same: "ICICI Bank" / "Yes Bank".
const fineOf = words => words.map(w => skelFine((isDev(w) && spelledLetters(w)) || w)).join(' ');
// The caption words' sound keys, for tests and for working out why a name wasn't heard.
export const soundKeys = words => words.map(wordKey);

// ---------- spelled out, vowels included ----------
// The keys above find names fast but can't tell "साथ उन्होंने" from City Union or "लेके जाएंगे" from LIC Housing. Every
// match by sound is therefore checked with the vowels in (phonetic.mjs `alike`). Initials are spelled the way they
// are said, so "आईएक्स" is close to IEX and "फैशन" is nothing like FSN.
const LETTER_SOUND = { a: 'e', b: 'bi', c: 'si', d: 'di', e: 'i', f: 'ef', g: 'ji', h: 'ec', i: 'ai', j: 'je', k: 'ke', l: 'el', m: 'em', n: 'en',
  o: 'o', p: 'pi', q: 'kyu', r: 'ar', s: 'es', t: 'ti', u: 'yu', v: 'vi', w: 'd·blyu', x: 'eks', y: 'vai', z: 'jed', '&': 'end' };
const asLetters = s => [...s.toLowerCase()].map(c => LETTER_SOUND[c] ?? '').join('');
const initials = new Set(); // words written in capitals in company names ("HDFC", "IEX"), filled when the index is built
const readCache = new Map();
// The ways a word may be said, each spelled out: initials letter by letter, a short word in capitals either way.
function readings(w) {
  let r = readCache.get(w);
  if (r) return r;
  if (isDev(w)) r = [roman(w)];
  else {
    const lw = w.toLowerCase().replace(/[^a-z&]/g, '');
    const caps = /^[A-Z&]{2,5}$/.test(w) || initials.has(lw);
    r = !/[aeiouy]/.test(lw) || (caps && lw.length <= 3) ? [asLetters(lw)] : caps ? [roman(lw), asLetters(lw)] : [roman(lw)];
  }
  readCache.set(w, r);
  return r;
}
// Every way a run of words may be said (at most four), and how alike the closest two readings of two runs are.
export function saidAs(words) {
  let all = [''];
  for (const w of words) { const r = readings(w); all = r.length === 1 ? all.map(p => p + r[0]) : all.flatMap(p => r.map(x => p + x)).slice(0, 4); }
  return all;
}
const likeAny = (A, B) => { let best = 0; for (const a of A) for (const b of B) { const s = alike(a, b); if (s > best) best = s; } return best; };
// How alike a caption's words and a name sound (0 … 1), for tests and for working out why a name wasn't heard.
export const likeness = (heard, name) => likeAny(saidAs(heard.split(/\s+/)), saidAs(name.split(/\s+/)));
// A word in English letters that is said letter by letter: no vowel, three letters or fewer, or known initials.
const saidAsLetters = w => /^[a-z&]{2,6}$/.test(w) && (!/[aeiouy]/.test(w) || w.replace(/&/g, '').length <= 3 || initials.has(w));
// Initials heard all day that are no company: "आईटी", "एफआईआई", "सीई" (a call option), "एनबीएफसी".
const NOT_INITIALS = new Set(('it ai pe ce fo fno nfo md ceo cfo cto us uk uae eu ev pm am fm tv ac dc fmcg nbfc psu pse qip ofs agr gst dma ema sma rsi atm mf ' +
  'nav emi kyc upi gmp cpi wpi iip pmi fed ecb usd inr yoy qoq cagr roe roce eps nim npa casa aum arpu btst stbt sl tp cmp vwap oi pcr iv ipo sip etf ' +
  'gdp rbi fii fpi dii sebi nse sgx adr gdr ltp hni qib drhp amc ulip nps epf ppf fd tds itr msme sme mnc bpo lng cng lpg atf pli opec fomc ' +
  'q1 q2 q3 q4 h1 h2 fy ok no go hi tc ps pl bp op tt dd sms fda usfda ipl dp ath hr pr qr api kg km cm vs').split(' '));
// Words heard in most transcripts are everyday Hindi, with two exceptions that are heard that often only because a
// much-discussed company is written that way: a word with English letters inside it ("विp्रो"), and initials ("एचएल").
function everydayWord(ix, w) {
  if (!isDev(w)) return GENERIC.has(w.toLowerCase());
  if (!ix.everyday.has(w)) return false;
  if (/[A-Za-z]/.test(w)) return false;
  const letters = spelledLetters(w);
  return !(letters && letters.length >= 2 && !NOT_INITIALS.has(letters));
}
// How alike a match by sound must be: a name made only of everyday words ("बैंक ऑफ इंडिया"), any other name of
// several words, and a single word. A guess at a garbled name (below) must be at least GUESS.
// A single word with only two consonants to go by ("लोधा", "बॉश") must sound the same.
const LIKE_EVERYDAY = 0.85, LIKE_NAME = 0.66, LIKE_REJOINED = 0.8, LIKE_WORD = 0.7, LIKE_SHORT = 0.9, GUESS = 0.75;

const DROP = new Set(['ltd', 'limited', 'the']);
// Words at the end of a registered name that nobody says on air: "Dabur India", "Aarti Industries".
const CORP_TAIL = new Set(['india', 'industries', 'corporation', 'corp', 'company', 'co', 'enterprises', 'holdings', 'international', 'global', 'group', 'and']);
const nameWords = name => name.toLowerCase().replace(/'s\b/g, 's') // "Divi's" is said as one word
  .replace(/\b([a-z])\s*&\s*([a-z])\b/g, '$1$2') // "L&T", "M&M" are said as letters
  .replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w && !DROP.has(w));
// The name as it is said: without the corporate tail, unless that would leave "Bank of" or only words like "Oil".
function saidWords(all) {
  const said = [...all];
  while (said.length > 1 && CORP_TAIL.has(said.at(-1)) && !['of', 'and'].includes(said.at(-2)) && !said.slice(0, -1).every(w => GENERIC.has(w))) said.pop();
  return said;
}

// Long words that are shortened on air: "Divi's Lab", "Glenmark Pharma", "KPIT Tech", "Chennai Petro".
const SHORT = { laboratories: 'labs', pharmaceuticals: 'pharma', technologies: 'tech', technology: 'tech', petroleum: 'petro',
  lifesciences: 'life', healthcare: 'health', foodworks: 'food', infrastructure: 'infra', fertilisers: 'fert', fertilizers: 'fert' };

// English-letter words that are NSE symbols but usually mean something else in a caption.
const NOT_A_SYMBOL = new Set(['ace', 'clean', 'fact', 'gland', 'idea', 'oil', 'omni', 'rain', 'route', 'star', 'cupid', 'sci', 'ptc', 'max', 'team']);
// Symbols NSE has since changed, still used in the watchlist.
const RENAMED = { LTIM: 'LTM', ICICIPRULI: 'ICICILIFE' };

// As the captions write them, with any dot below a letter dropped first ("निफ़ी").
const INDEX_WORD = /^(निफ्टी|निफ्ट्टी|निफी|निफ्ट|निफ्ट्ट|nifty|सेंसेक्स|ससेक्स|sensex|बैंकनिफ्टी|फिननिफ्टी|मिडकैप|स्मॉलकैप|स्मालकैप)$/i;
const undotted = w => w.normalize('NFD').replace(/़/g, '').normalize('NFC');
const COMMODITY = /^(सोना|सोने|गोल्ड|gold|चांदी|सिल्वर|silver|क्रूड|crude|कच्चा|कच्चे|बुलियन|कॉपर|copper|नेचुरल|जिंक|zinc|एल्युमिनियम|एलुमिनियम|aluminium|बिटकॉइन|bitcoin|डॉलर|रुपया|रुपए)$/i;

// True when two words differ by one letter added, dropped or changed.
function oneLetterOff(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (x, y) => x.slice(i + 1) === y.slice(i + (x.length === y.length ? 1 : 0));
  return a.length >= b.length ? rest(a, b) : rest(b, a);
}

// Keys one sound apart: every key is filed under itself and under itself with one sound left out, so that a lookup
// of a heard key (and of the heard key with one sound left out) finds every name one sound added, dropped or changed.
const cuts = s => { const out = new Set(); for (let k = 0; k < s.length; k++) out.add(s.slice(0, k) + s.slice(k + 1)); return out; };
function fileNear(map, key, value) {
  for (const k of [key, ...cuts(key)]) { if (!map.has(k)) map.set(k, []); map.get(k).push(value); }
}
function nearOf(map, key) {
  const out = new Set(map.get(key) || []);
  for (const k of cuts(key)) for (const v of map.get(k) || []) out.add(v);
  return out;
}

let index = null;
async function nameIndex() {
  if (index) return index;
  const { list: universe, bySymbol } = await loadUniverse();
  const nse = await getEquityList().catch(() => []);
  // Words that are initials: written in capitals in a company's name, or a short symbol.
  for (const s of universe) {
    for (const t of [...s.name.split(/[^A-Za-z]+/), s.symbol]) if (/^[A-Z]{2,5}$/.test(t) && !GENERIC.has(t.toLowerCase())) initials.add(t.toLowerCase());
  }
  const nseNames = new Map(nse.map(c => [c.symbol, c.name.replace(/\s+(Limited|Ltd\.?)$/i, '')]));
  const alias = new Map(), latin = new Map(), sound = new Map(), spellings = [];
  // tier 0 watchlist, 1 Nifty Total Market, 2 the rest of NSE; min = fewest consonants the whole name must have.
  const addSound = (words, item, min) => {
    for (const parts of nameParts(words)) {
      const key = parts.join('');
      if (consonants(key) < min || parts.some(p => !p)) continue;
      if (!sound.has(key)) sound.set(key, []);
      if (!sound.get(key).some(x => x.symbol === item.symbol)) sound.get(key).push({ ...item, parts, fine: fineOf(words), spelled: saidAs(words) });
    }
  };
  const addLatin = (word, item) => {
    if (!latin.has(word)) latin.set(word, item);
    if (word.length >= 6 && /^[a-z]+$/.test(word)) spellings.push({ word, item });
  };

  // A watchlist symbol NSE no longer uses ("TATAMOTORS", "JIO") is matched to the listed company of the same name.
  const byName = new Map();
  for (const [symbol, name] of nseNames) byName.set(nameWords(name).join(' '), { symbol, name });
  for (const s of universe) byName.set(nameWords(s.name).join(' '), s);
  const resolve = s => {
    const symbol = RENAMED[s.symbol] || s.symbol;
    if (bySymbol.has(symbol)) return { symbol, name: bySymbol.get(symbol).name === symbol ? s.name : bySymbol.get(symbol).name };
    if (nseNames.has(symbol)) return { symbol, name: s.name || nseNames.get(symbol) };
    const same = byName.get(nameWords(s.name || '').join(' '));
    return same ? { symbol: same.symbol, name: same.name } : { symbol, name: s.name || symbol };
  };

  // 1. Watchlist: exact spellings, plus their sound for small variations ("इंडस टॉवर्स" for "इंडस टावर").
  const watched = new Set();
  for (const s of await loadWatchlist()) {
    if (s.type === 'ignore') { for (const a of s.aliases) alias.set(aliasKey(a), { ignore: true }); continue; }
    if (s.type === 'index') { for (const a of s.aliases) alias.set(aliasKey(a), { index: true }); continue; }
    const item = { ...resolve(s), tier: 0, prio: 4, mcap: 0 };
    watched.add(item.symbol);
    for (const a of s.aliases) {
      if (!alias.has(aliasKey(a))) alias.set(aliasKey(a), { symbol: item.symbol, name: item.name, sure: 3, how: 'watchlist' });
      if ((s.needsContext || []).includes(a)) continue;
      addSound(a.split(/\s+/), item, 3);
      if (/^[a-z]{6,}$/.test(a)) spellings.push({ word: a, item });
    }
  }

  // 2. Nifty Total Market: symbols in English letters, and names by sound. A name is listened for as it is said
  // ("Dabur" for Dabur India), in full, or by its first two words; the first word alone of a longer name
  // ("Metropolis" for Metropolis Healthcare) only counts when it leads no other company, and is the least sure.
  const firsts = new Map(); // first word -> the companies whose name starts with it
  const pairs = new Map();  // first two words -> how many companies start with them ("Aditya Birla …": five)
  for (const s of universe) {
    const all = nameWords(s.name), w = all[0], pair = saidWords(all).slice(0, 2).join(' ');
    if (!firsts.has(w)) firsts.set(w, []);
    firsts.get(w).push(s);
    pairs.set(pair, (pairs.get(pair) || 0) + 1);
  }
  // "Reliance" alone means Reliance Industries; "Tata" or "Bajaj" alone could be any of several.
  const leads = (w, s) => {
    const g = firsts.get(w) || [];
    if (g.length === 1) return true;
    const top = [...g].sort((a, b) => (b.mcap || 0) - (a.mcap || 0));
    return g.length === 2 && top[0] === s && (s.mcap || 0) >= 5 * (top[1].mcap || 1);
  };
  for (const s of universe) {
    const item = { symbol: s.symbol, name: s.name, mcap: s.mcap || 0, tier: 1 };
    const sym = s.symbol.toLowerCase();
    if (sym.length >= 3 && !NOT_A_SYMBOL.has(sym) && !GENERIC.has(sym)) addLatin(sym, item);
    const all = nameWords(s.name), said = saidWords(all), first = said[0];
    const distinctive = first && !GENERIC.has(first) && !NOT_A_SYMBOL.has(first) && leads(all[0], s);
    // A one-word name in English letters ("Infosys"), or initials written as the name ("EIH").
    if (distinctive && said.length === 1 && (first.length >= 4 || /^[A-Z]{3}\b/.test(s.name))) addLatin(first, item);
    if (all.length >= 2) addSound(all, { ...item, prio: 3 }, 4);
    if (said.length >= 2 && said.length < all.length) addSound(said, { ...item, prio: 2 }, 4);
    if (said.length >= 3 && pairs.get(said.slice(0, 2).join(' ')) === 1) addSound(said.slice(0, 2), { ...item, prio: 1 }, 4);
    const short = said.map(w => SHORT[w] || w);
    if (short.length >= 2 && short.some((w, k) => w !== said[k])) {
      addSound(short, { ...item, prio: 2 }, 4);
      if (short.length >= 3 && pairs.get(said.slice(0, 2).join(' ')) === 1) addSound(short.slice(0, 2), { ...item, prio: 1 }, 4); // "Max Health"
    }
    // "L&T Technology Services" is as often written "LNT …".
    if (/^[a-z]{2}$/.test(first) && /^[A-Za-z]\s*&\s*[A-Za-z]\b/.test(s.name) && said.length >= 2) addSound([first[0] + 'n' + first[1], ...said.slice(1)], { ...item, prio: 2 }, 4);
    // Initials are matched as letters only: "फैशन" is not FSN.
    if (distinctive && !saidAsLetters(first)) addSound([first], { ...item, prio: 0 }, 2);
    // The symbol when it is said as a word: "कैम्स" for CAMS, "इंडिगो" for INDIGO, "सन फार्मा" for SUNPHARMA.
    if (/^[a-z]{4,}$/.test(sym) && /[aeiou]/.test(sym) && !NOT_A_SYMBOL.has(sym) && !GENERIC.has(sym)) addSound([sym], { ...item, prio: 0 }, 2);
  }

  // 3. Every other NSE company, by its full name or first two words only.
  for (const c of nse) {
    if (bySymbol.has(c.symbol) || watched.has(c.symbol)) continue;
    const all = nameWords(c.name);
    if (all.length < 2) continue;
    const item = { symbol: c.symbol, name: nseNames.get(c.symbol), mcap: 0, tier: 2 };
    if (all.length <= 4) addSound(all, { ...item, prio: 3 }, 6);
    if (all.length >= 3 && !GENERIC.has(all[0]) && !GENERIC.has(all[1])) addSound(all.slice(0, 2), { ...item, prio: 1 }, 6);
  }
  for (const list of sound.values()) list.sort((a, b) => a.tier - b.tier || b.prio - a.prio || b.mcap - a.mcap);

  // 4. For guesses at names the captions garbled or cut short: every way a company is said, filed by the key of
  // each of its words, by its whole key give or take a sound, and (initials and short symbols) give or take a letter.
  const forms = new Map(), byWord = new Map(), near = new Map(), lettersNear = new Map(), latinNear = new Map();
  // A first word that several companies share ("Tata", "Torrent") names none of them, and is no garbled Trent either.
  const shared = new Set();
  for (const [w, g] of firsts) if (g.length > 1) for (const k of nameParts([w])) shared.add(k[0]);
  const addForm = (words, item) => {
    words = words.filter(Boolean);
    const id = item.symbol + '|' + words.join(' ');
    if (!words.length || forms.has(id)) return;
    const keys = words.map(wordKey);
    const f = { symbol: item.symbol, name: item.name, tier: item.tier, mcap: item.mcap || 0, words, key: keys.join(''), spelled: saidAs(words) };
    forms.set(id, f);
    if (f.key.length >= 4) fileNear(near, f.key, f);
    // One word in English letters: also findable one letter off ("NACO" for Nalco).
    if (words.length === 1 && /^[a-z]{4,10}$/.test(words[0])) fileNear(latinNear, words[0], f);
    if (words.length > 1) words.forEach((w, k) => {
      if (GENERIC.has(w.toLowerCase()) || consonants(keys[k]) < 3) return;
      if (!byWord.has(keys[k])) byWord.set(keys[k], []);
      byWord.get(keys[k]).push(f);
    });
  };
  const addLetters = (letters, item) => {
    letters = letters.toLowerCase().replace(/[^a-z]/g, '');
    if (letters.length >= 2 && letters.length <= 6) fileNear(lettersNear, letters, { symbol: item.symbol, name: item.name, tier: item.tier, mcap: item.mcap || 0, letters });
  };
  for (const s of await loadWatchlist()) {
    if (s.type === 'ignore' || s.type === 'index') continue;
    const item = { ...resolve(s), tier: 0, mcap: 0 };
    for (const a of s.aliases) {
      if ((s.needsContext || []).includes(a)) continue;
      if (saidAsLetters(a)) addLetters(a, item); else addForm(a.split(/\s+/), item);
    }
  }
  for (const s of universe) {
    const item = { symbol: s.symbol, name: s.name, mcap: s.mcap || 0, tier: 1 };
    const sym = s.symbol.toLowerCase(), all = nameWords(s.name), said = saidWords(all), short = said.map(w => SHORT[w] || w);
    // As a guess even "BSE" and "IDEA" may be the company: a guess needs something else to confirm it.
    if (/^[a-z&]+$/.test(sym) && (!GENERIC.has(sym) || sym === 'bse')) { if (sym.length <= 6) addLetters(sym, item); if (sym.length >= 4) addForm([sym], item); }
    addForm(all, item);
    for (const list of [said, short]) for (let k = 2; k <= list.length; k++) addForm(list.slice(0, k), item);
    if (said[0] && !GENERIC.has(said[0]) && !NOT_A_SYMBOL.has(said[0]) && leads(all[0], s)) { if (saidAsLetters(said[0])) addLetters(said[0], item); else addForm([said[0]], item); }
  }
  for (const c of nse) {
    if (bySymbol.has(c.symbol) || watched.has(c.symbol)) continue;
    const all = nameWords(c.name), item = { symbol: c.symbol, name: nseNames.get(c.symbol), mcap: 0, tier: 2 };
    if (all.length >= 2 && all.length <= 4) addForm(all, item);
    if (all.length >= 3 && !(GENERIC.has(all[0]) && GENERIC.has(all[1]))) addForm(all.slice(0, 2), item);
    const short = all.map(w => SHORT[w] || w); // "Lincoln Pharma"
    if (short.some((w, k) => w !== all[k])) addForm(short.slice(0, 3), item);
  }
  return (index = { alias, latin, sound, spellings, byWord, near, lettersNear, latinNear, shared, everyday: await commonWords() });
}

// Words a name never starts or ends with; without this "में ITC" could sound like some company.
const EDGE_WORD = /^(में|पर|पे|को|का|की|के|से|ने|है|हैं|और|तो|भी|ही|यह|ये|वो|वह|इस|उस|जो|कि|या|एक|हम|आप|मैं|था|थी|थे|हो|कर|लिए|तक|अब|यहां|वहां|जी|नहीं|आज|कल|अगर|लेकिन|क्या|कौन|कैसे|जब|तब|फिर|बहुत|सर|मैम|इसमें|उसमें|इसे|इसको|[₹\d].*)$/;

// A name in English letters with one letter wrong ("Swiggi", "Hidalco"), when only one company is that close.
const spellCache = new Map();
function nearSpelling(ix, word) {
  if (spellCache.has(word)) return spellCache.get(word);
  const close = ix.spellings.filter(s => s.word[0] === word[0] && oneLetterOff(s.word, word));
  const out = close.length && close.every(s => s.item.symbol === close[0].item.symbol) ? close[0].item : null;
  spellCache.set(word, out);
  return out;
}

// The company the caption words toks[i .. i+n) (up to five) name, or null. May also return { ignore } or { index }.
const partCache = new Map();
const aliasPart = w => { let k = partCache.get(w); if (k === undefined) partCache.set(w, k = aliasKey(w)); return k; };
function matchWords(ix, toks, i, n) {
  let exactKey = '';
  for (let k = i; k < i + n; k++) exactKey += aliasPart(toks[k].w);
  const exact = ix.alias.get(exactKey);
  if (exact) return exact;
  if (n === 1) {
    const w = toks[i].w;
    const key = isDev(w) ? spelledLetters(w) : w.toLowerCase().replace(/[^a-z0-9&-]/g, '');
    const hit = key && (ix.latin.get(key) || ix.latin.get(key.replace(/&/g, '')));
    if (hit) return { symbol: hit.symbol, name: hit.name, sure: 3, how: isDev(w) ? 'letters' : 'symbol' };
    if ([...w].length < 3) return null;
  }
  // By sound. Every word must carry some sound of the name.
  if (EDGE_WORD.test(toks[i].w) || EDGE_WORD.test(toks[i + n - 1].w)) return null;
  const heard = [];
  let unusual = 0;
  for (let k = i; k < i + n; k++) {
    const w = toks[k].w, key = wordKey(w);
    if (!key) return null;
    if (!everydayWord(ix, w)) unusual++;
    heard.push(key);
  }
  const key = heard.join('');
  // Word for word ("फ्रॉम टायर्स" is not Force Motors although the sounds run together the same way). Names of well-known
  // companies are everyday words on these channels ("बैंक ऑफ इंडिया", "फोर्स मोटर्स"), so a full name of two or more
  // words is accepted as it is; a single word, a little-known company, or a name written as one word more or fewer
  // ("राम कृष्णा" for Ramkrishna) must contain a word that is not everyday speech.
  // The vowels must agree too. How closely depends on how much else speaks for the name: one made only of everyday
  // words must sound the same, one written as one word more or fewer ("डीवी स्लैब" for DIVISLAB) nearly so.
  const words = toks.slice(i, i + n).map(x => x.w);
  let said = null;
  const fits = [];
  for (const c of ix.sound.get(key) || []) {
    const same = c.parts.length === n;
    if (same ? !(c.parts.every((p, k) => p === heard[k]) && (unusual > 0 || (n > 1 && c.tier <= 1)))
      : !(Math.abs(c.parts.length - n) === 1 && consonants(key) >= 5 && (unusual > 0 || c.tier <= 1))) continue;
    const like = likeAny(said ||= saidAs(words), c.spelled);
    const one = n === 1 || c.parts.length === 1;
    if (like >= (!unusual ? LIKE_EVERYDAY : !same ? LIKE_REJOINED : !one ? LIKE_NAME : consonants(key) < 3 ? LIKE_SHORT : LIKE_WORD)) fits.push({ c, like, one });
  }
  if (fits.length) {
    let f = fits[0];
    if (fits.length > 1) {
      const fine = fineOf(words);
      f = fits.find(x => x.c.tier === f.c.tier && x.c.fine === fine) || fits.filter(x => x.c.tier === f.c.tier && x.like > f.like + 0.1).sort((a, b) => b.like - a.like)[0] || f;
    }
    const c = f.c;
    // One word by sound alone is the least sure, whoever it is ("भर्ती" sounds like Bharti): whoever uses the name
    // decides from what is said around it, and from `like`, how alike the two sound.
    const sure = f.one ? 1 : c.tier <= 1 || consonants(key) >= 8 ? 2 : 1;
    return { symbol: c.symbol, name: c.name, sure, how: 'sound', like: +f.like.toFixed(2) };
  }
  if (n === 1 && /^[A-Za-z]{6,}$/.test(toks[i].w) && !GENERIC.has(toks[i].w.toLowerCase())) {
    const near = nearSpelling(ix, toks[i].w.toLowerCase());
    if (near) return { symbol: near.symbol, name: near.name, sure: 2, how: 'spelling' };
  }
  return null;
}

// ---------- guesses ----------
// What a run of one to three caption words might be, when it is no name the finder knows: initials one letter off
// ("आईएक्स" for IEX, "एचएल" for HAL), a name one sound off ("कोफors" for Coforge, "Astal" for Astral), or a longer name
// cut short or garbled in one of its words ("God प्रॉपर्टीज" for Godrej Properties, "टॉरेंट पार" for Torrent Power).
// Up to four companies, the most alike first. A guess is not a match: the caller must have another reason to
// believe it, such as the levels said with it fitting the company's price.
const guessCache = new Map();
// The letters a caption word spells out: "एचएल", "HL", "ix". Null for a word that is said as a word.
const lettersOf = w => isDev(w) ? (/[^ऀ-ॿ]/.test(w) ? null : spelledLetters(w))
  : /^[A-Za-z&]{2,6}$/.test(w) && (/^[A-Z&]+$/.test(w) || !/[aeiou]/i.test(w) || w.length <= 3) ? w.toLowerCase() : null;
// The letters, when they are not initials heard all day that belong to no company ("आईटी", "एफआईआई").
export const companyInitials = w => { const letters = lettersOf(w); return letters && letters.length >= 2 && !NOT_INITIALS.has(letters) ? letters : null; };
function guessWords(ix, words) {
  const text = words.join(' ');
  if (guessCache.has(text)) return guessCache.get(text);
  const best = new Map();
  const add = (f, like, how) => { if (!(best.get(f.symbol)?.like >= like)) best.set(f.symbol, { symbol: f.symbol, name: f.name, tier: f.tier, mcap: f.mcap, like, how }); };
  const heard = saidAs(words);
  const key = words.map(wordKey).join('');
  if (words.length === 1) {
    const w = words[0];
    const letters = lettersOf(w);
    if (!letters && ix.shared.has(key)) return guessCache.set(text, []).get(text);
    if (letters && !NOT_INITIALS.has(letters)) for (const c of nearOf(ix.lettersNear, letters.replace(/&/g, ''))) {
      const like = alike(asLetters(letters), asLetters(c.letters));
      if (like >= 0.7) add(c, like, 'letters');
    }
    if (/^[A-Za-z]{4,10}$/.test(w)) for (const f of nearOf(ix.latinNear, w.toLowerCase())) {
      const like = likeAny(heard, f.spelled);
      if (like >= 0.7 && f.words[0][0] === w[0].toLowerCase()) add(f, like, 'spelling');
    }
  }
  if (key.length >= 3) for (const f of nearOf(ix.near, key)) {
    const like = likeAny(heard, f.spelled);
    if (like >= GUESS) add(f, like, 'sound');
  }
  if (words.length > 1) {
    const seen = new Set();
    for (const w of words) for (const f of ix.byWord.get(wordKey(w)) || []) {
      if (seen.has(f)) continue;
      seen.add(f);
      const like = likeAny(heard, f.spelled);
      if (like >= GUESS) add(f, like, 'partial');
    }
  }
  const out = [...best.values()].sort((a, b) => b.like - a.like || a.tier - b.tier || b.mcap - a.mcap).slice(0, 4);
  guessCache.set(text, out);
  return out;
}

// Guesses for the caption words in tokens [from, to): [{ pos, len, heard, symbol, name, like, how, sure: 0 }], several
// per place when more than one company is close. Everyday words are not guessed at.
export async function guessNames(toks, from = 0, to = toks.length) {
  const ix = await nameIndex();
  from = Math.max(0, from);
  to = Math.min(toks.length, to);
  const out = [];
  const plain = w => everydayWord(ix, w);
  for (let i = from; i < to; i++) {
    if (EDGE_WORD.test(toks[i].w)) continue;
    for (let n = 1; n <= 3 && i + n <= to; n++) {
      if (EDGE_WORD.test(toks[i + n - 1].w)) continue;
      const words = toks.slice(i, i + n).map(x => x.w);
      if (words.every(plain) || (n === 1 && [...words[0]].length < 2)) continue;
      for (const g of guessWords(ix, words)) out.push({ ...g, like: +g.like.toFixed(2), pos: i, len: n, heard: words.join(' '), sure: 0 });
    }
  }
  return out;
}

// Names said in tokens [from, to) of a rules.mjs token list, in order. Each is
// { symbol, name, sure, how, pos, len, heard }, or { index: true, … } / { commodity: true, … } for what isn't a stock.
// The longest name wins ("सिटी यूनियन बैंक" is City Union Bank, not Union Bank), and phrases the watchlist marks as
// not a stock ("SBI Mutual Fund") hide the company name inside them.
export async function findNames(toks, from = 0, to = toks.length) {
  const ix = await nameIndex();
  from = Math.max(0, from);
  to = Math.min(toks.length, to);
  const cands = [];
  for (let i = from; i < to; i++) {
    for (let n = Math.min(5, to - i); n >= 1; n--) {
      const m = matchWords(ix, toks, i, n);
      if (m) cands.push({ ...m, pos: i, len: n });
    }
    if (INDEX_WORD.test(undotted(toks[i].w))) cands.push({ index: true, pos: i, len: 1 });
    if (COMMODITY.test(toks[i].w)) cands.push({ commodity: true, pos: i, len: 1 });
  }
  // Longest first; a "not a stock" phrase beats a name of the same length; a bare commodity word comes last, so
  // "हिंदुस्तान जिंक" is the company.
  const rank = c => c.ignore ? 0 : c.commodity ? 2 : 1;
  cands.sort((a, b) => b.len - a.len || rank(a) - rank(b) || (b.sure || 0) - (a.sure || 0) || a.pos - b.pos);
  const taken = new Uint8Array(to - from);
  const out = [];
  for (const c of cands) {
    let free = true;
    for (let k = c.pos; k < c.pos + c.len && free; k++) free = !taken[k - from];
    if (!free) continue;
    taken.fill(1, c.pos - from, c.pos + c.len - from);
    if (!c.ignore) out.push({ like: 1, ...c, heard: toks.slice(c.pos, c.pos + c.len).map(x => x.w).join(' ') });
  }
  return out.sort((a, b) => a.pos - b.pos);
}
