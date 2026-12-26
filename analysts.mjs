// Works out who is speaking when a call is made, from how people are handed the mic on air:
// "कुणाल जी गुड मॉर्निंग", "बताइए राजेश जी", "… के सिद्धार्थ राय मंगला का स्वागत" hand over to that person,
// while "नमस्कार स्वाति जी" or "धन्यवाद अनिल जी" are replies to the person named (they are listening, not speaking).
import { readFile } from 'node:fs/promises';
import { roman, alike } from './phonetic.mjs';

const ALIASES_FILE = new URL('./analysts.json', import.meta.url);

// Words that come before "जी" but aren't names.
const NOT_NAME = new Set(('है हैं में लिए होगा नहीं से आप की का के था थी पर और ट्रेड सर जी हां हाँ नमस्कार बताएं बताइए मंत्री मोदी ' +
  'श बहती सोल ध्वनि क्रिस्पी शिया अच्छा बिल्कुल ठीक धन्यवाद शुक्रिया बहुत आपका आपकी आपके ओके हम तो भी ही यह ये वो वह ' +
  'कि को ने जो सब सभी गुड मॉर्निंग सुप्रभात नमस्ते स्वागत चलिए आइए थैंक यू थैंक्यू मैडम भाई साहब बाबा पापा माता पिता ' +
  'सरकार कंपनी बाजार मार्केट स्टॉक शेयर निफ्टी गवर्नर चेयरमैन सीईओ एमडी डायरेक्टर आज कल अब फिर फरमाइए ट्रेड्स खयाल ख्याल ' +
  'बहदी बती सत सा वाह अरे देवियो सज्जनों दोस्तों साथियों करें वक्त शिकार फरमाइश शित').split(' '));
const isNameWord = w => /^[ऀ-ॿ]{3,}$/.test(w) && !NOT_NAME.has(w);

const HANDOVER_AFTER = /^(गुड|नमस्कार|नमस्ते|सुप्रभात|बताइए|बताएं|बताइये|आपकी|आपके|आपका|आपने|आप|क्या|कैसे|स्वागत|वेलकम|शुरुआत|पहले|आपसे|हमें|हमारे|आइए|जल्दी|फटाफट)/;
const HANDOVER_BEFORE = /^(बताइए|बताएं|बताइये|चलते|बढ़ते|रुख|पास|साथ|स्वागत|आइए|शुरुआत)/;
const REPLY_BEFORE = /^(नमस्कार|धन्यवाद|शुक्रिया|थैंक|थैंक्यू|thank|thanks|बिल्कुल|जी|हां|हाँ|गुड)/i;
const REPLY_AFTER = /^(देखिए|बिल्कुल|धन्यवाद|शुक्रिया|थैंक|थैंक्यू|जैसा|आपने|सही)/;

const clean = w => (w || '').replace(/^[\["'(]+|[\]"'),।!?:;.]+$/g, '');

// Finds handovers in a token list ({ w, t }). Returns [{ pos, t, first, full }].
export function findHandovers(toks) {
  const events = [];
  const full = new Map(); // first name -> full name, from intros in this stream
  for (let i = 0; i < toks.length; i++) {
    const w = clean(toks[i].w);
    // Intro: "… के <first> <last> का स्वागत" or "<first> <last> जी नमस्कार".
    if (/^स्वागत/.test(w) && /^(का|को)$/.test(clean(toks[i - 1]?.w))) {
      const names = [];
      for (let j = i - 2; j >= Math.max(0, i - 5); j--) {
        const n = clean(toks[j].w);
        if (n === 'जी') continue;
        if (!isNameWord(n) || /^(के|की|का|से)$/.test(n)) break;
        names.unshift(n);
      }
      if (names.length) {
        // "सिद्धार्थ राय मंगला": later "सिद्धार्थ जी" or "मंगला जी" both mean this person.
        if (names.length >= 2) for (const n of [names[0], names.at(-1)]) full.set(n, names.slice(0, 3).join(' '));
        events.push({ pos: i, t: toks[i].t, first: names[0], intro: true });
      }
      continue;
    }
    if (w !== 'जी') continue;
    const first = clean(toks[i - 1]?.w);
    if (!isNameWord(first)) continue;
    // Only the word right before जी is taken; the word before that is usually filler ("लेकिन सतीश जी").
    const name = first, start = i - 1;
    const before = clean(toks[start - 1]?.w), after = clean(toks[i + 1]?.w);
    const reply = REPLY_BEFORE.test(before) || REPLY_AFTER.test(after);
    const handover = !reply && (HANDOVER_AFTER.test(after) || HANDOVER_BEFORE.test(before));
    if (handover) events.push({ pos: start, t: toks[start].t, first: name });
  }
  for (const e of events) e.full = full.get(e.first) || e.first;
  return events;
}

// The person handed the mic most recently before token `pos`, within `windowMs`.
export function speakerAt(events, pos, t, windowMs = 4 * 60 * 1000) {
  let best = null;
  for (const e of events) {
    if (e.pos >= pos) break;
    if (t - e.t <= windowMs) best = e;
  }
  return best?.full || null;
}

// Optional analysts.json: [{ "name": "Anil Singhvi", "aliases": ["अनिल सिंघवी", "अनिल"] }] to merge spellings
// and show an English name. Matching ignores spaces.
let aliasMap = null;
export async function canonicalName(name) {
  if (!name) return null;
  if (!aliasMap) {
    aliasMap = new Map();
    try {
      for (const a of JSON.parse(await readFile(ALIASES_FILE, 'utf8')))
        for (const al of [a.name, ...(a.aliases || [])]) aliasMap.set(al.replace(/\s+/g, ''), a.name);
    } catch {}
  }
  return aliasMap.get(name.replace(/\s+/g, '')) || name;
}

// A name said once in Hindi and once in English, or a first name alone, is the same person when it sounds the same
// and no one else fits: "राकेश" and "Rakesh Bansal" on Zee Business are one row, shown in English. `common` is the everyday Hindi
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
  // An everyday word heard as a name once or twice ("करें", "वक्त") is a misheard word, not a person.
  // Saved readings from before a word joined NOT_NAME still carry it, so it is checked here too.
  const misheard = n => !n.includes(' ') && !latin(n) && (NOT_NAME.has(n) || (common.has(n) && chans.get(n).calls < 3));
  return name => {
    if (!name) return null;
    const n = map.get(clean(name)) || clean(name);
    return chans.has(n) && misheard(n) ? null : inEnglish(n);
  };
}

// Names heard in Hindi, written in English letters the way Indian names usually are: "राकेश" Rakesh, "रचना" Rachna,
// "सिद्धार्थ" Siddharth, "वीरेंद्र" Virendra, "शिवांगी" Shivangi. Words already in English letters are kept.
const EN_CONS = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h' };
const EN_NUKTA = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'फ': 'f', 'ड': 'r', 'ढ': 'rh' };
const EN_VOWEL = { 'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऋ': 'ri' };
const EN_SIGN = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ृ': 'ri', 'ॅ': 'e' };
function devToEnglish(word) {
  // Syllables: a consonant (with nukta), then a vowel sign, a virama (no vowel) or the unwritten "a".
  const s = [...word.normalize('NFD')];
  const units = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (EN_CONS[ch]) {
      let sound = EN_CONS[ch];
      if (s[i + 1] === '़') { sound = EN_NUKTA[ch] || sound; i++; }
      const next = s[i + 1];
      if (next === '्') { units.push({ c: sound, v: '', cons: ch }); i++; }
      else if (EN_SIGN[next]) { units.push({ c: sound, v: EN_SIGN[next], cons: ch }); i++; }
      else units.push({ c: sound, v: 'a', schwa: true, cons: ch });
    } else if (EN_VOWEL[ch]) units.push({ c: '', v: EN_VOWEL[ch] });
    else if (ch === 'ं' || ch === 'ँ') units.push({ nasal: true });
    else if (ch === 'ः') units.push({ c: 'h', v: '' });
  }
  // The unwritten "a" is dropped at the end of a word ("राकेश" Rakesh), except after a cluster ("वीरेंद्र" Virendra,
  // but "सिद्धार्थ" Siddharth), and in the middle where Hindi drops it: between vowels on both sides ("रचना" Rachna).
  const syl = units.filter(u => !u.nasal);
  syl.forEach((u, k) => {
    if (!u.schwa) return;
    const prev = syl[k - 1], next = syl[k + 1];
    if (!next) {
      const cluster = prev && prev.v === '' && prev.c;
      if (!cluster || prev.cons === 'र' || syl.length < 2) u.v = '';
    } else if (k > 0 && prev.v && next.c && !next.schwa) u.v = '';
  });
  // व after another consonant is a w ("स्वाति" Swati).
  syl.forEach((u, k) => { if (u.cons === 'व' && k > 0 && syl[k - 1].v === '' && syl[k - 1].c) u.c = 'w'; });
  let out = '';
  for (let k = 0; k < units.length; k++) {
    const u = units[k];
    if (u.nasal) { const n = units.slice(k + 1).find(x => !x.nasal); out += n && /^(p|ph|b|bh|m)$/.test(n.c) ? 'm' : 'n'; continue; }
    out += u.c + u.v;
  }
  return out.replace(/(.)\1\1+/g, '$1$1');
}
export function inEnglish(name) {
  if (!name || !/[ऀ-ॿ]/.test(name)) return name;
  return name.split(/\s+/).map(w => {
    const en = (w.match(/[ऀ-ॿ]+|[^ऀ-ॿ]+/g) || []).map(r => /[ऀ-ॿ]/.test(r) ? devToEnglish(r) : r).join('');
    return en.charAt(0).toUpperCase() + en.slice(1);
  }).join(' ');
}
