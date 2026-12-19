// Sound-alike keys: consonant skeletons shared by Devanagari and English spellings, so "रिलायंस" and "reliance"
// (or a caption's "suzzlon" and "suzlon") get the same key. Used by the rule-based calls and the watchlist helpers.
const DEV = {
  'क': 'k', 'ख': 'k', 'ग': 'g', 'घ': 'g', 'च': 'c', 'छ': 'c', 'ज': 'j', 'झ': 'j', 'ट': 't', 'ठ': 't', 'त': 't', 'थ': 't',
  'ड': 'd', 'ढ': 'd', 'द': 'd', 'ध': 'd', 'ण': 'n', 'न': 'n', 'ञ': 'n', 'ङ': 'n', 'ं': 'n', 'ँ': 'n', 'प': 'p', 'फ': 'f',
  'ब': 'b', 'भ': 'b', 'म': 'm', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v', 'श': 's', 'ष': 's', 'स': 's',
};
const collapse = s => s.replace(/(.)\1+/g, '$1');
// ड़ and ढ़ are an "r" sound ("टीटागढ़" is Titagarh); every other dot below a letter changes nothing here.
export const flaps = word => word.normalize('NFD').replace(/[डढ]़/g, 'र').replace(/़/g, '');
export function skelDev(word, fine = false) {
  let out = '';
  for (const ch of flaps(word)) out += DEV[ch] || '';
  return fine ? out : collapse(out);
}
function enSkeleton(word, softG, chAsCh, fine = false, sAsZ = false) {
  let s = word.toLowerCase().replace(/[^a-z]/g, '');
  s = s.replace(/tion/g, 'shn'); // "Corporation" is कॉरपोरेशन
  if (softG) s = s.replace(/dg(?=[eiy])/g, 'j').replace(/g(?=[eiy])/g, 'j'); // "Edge" is एज
  if (sAsZ) s = s.replace(/(?<=[aeioun])s(?=[aeiouy])/g, 'j');
  s = s.replace(/ph/g, 'f').replace(/sch/g, 's').replace(/ch/g, chAsCh ? '1' : 'c').replace(/sh/g, 's').replace(/th/g, 't').replace(/kh/g, 'k')
    .replace(/gh/g, 'g').replace(/dh/g, 'd').replace(/bh/g, 'b').replace(/ck/g, 'k').replace(/x/g, 'ks')
    .replace(/q/g, 'k').replace(/z/g, 'j').replace(/w/g, 'v').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/1/g, 'c');
  s = s.replace(/[aeiouhy]/g, '');
  return fine ? s : collapse(s);
}
export function skelEn(word) {
  return enSkeleton(word, false, false);
}
// Every way an English spelling may be said, and so written in Hindi: "ch" as in Chola (च) or Bosch (क),
// "g" as in Energy (ज) or Target (ग), "s" as in Music (ज़) or Basic (स). The plain reading comes first.
export function skelEnVariants(word) {
  const out = new Set();
  for (const z of [false, true]) for (const ch of [false, true]) for (const g of [false, true]) out.add(enSkeleton(word, g, ch, false, z));
  return [...out];
}
export const isDev = w => /[ऀ-ॿ]/.test(w);
// Captions mix scripts inside one word ("Vedanता" for Vedanta, "adानी" for Adani): key each script run and join.
export const skel = w => {
  const runs = w.match(/[ऀ-ॿ]+|[^ऀ-ॿ]+/g) || [];
  return runs.length > 1 ? runs.map(r => isDev(r) ? skelDev(r) : skelEn(r)).join('') : isDev(w) ? skelDev(w) : skelEn(w);
};
// The same sounds with a repeated consonant kept, to tell apart names whose keys are the same ("ICICI" and "Yes").
export const skelFine = w => (w.match(/[ऀ-ॿ]+|[^ऀ-ॿ]+/g) || []).map(r => isDev(r) ? skelDev(r, true) : enSkeleton(r, false, false, true)).join('');

// Words too generic to identify a company on their own.
export const GENERIC = new Set(('bank india power finance financial capital steel energy motors motor infra infrastructure tech technologies technology ' +
  'global life gold market share shares stock new best good small max big first one star city general national international united ' +
  'industries limited ltd company corporation services service solutions systems system products product enterprises holdings ' +
  'investments investment securities trust fund insurance health healthcare pharma pharmaceuticals chemicals chemical cement ' +
  'textiles textile foods food agro green power paper sugar auto oil gas petro metals metal mining housing realty estate ' +
  'electric electricals engineering projects construction media entertainment communications networks digital data software ' +
  'logistics shipping airlines hotels resorts retail fashion jewellers consumer home building materials labs hospitals ' +
  'container containers fertilisers fertilizers fertiliser fertilizer electronics electronic precision solar restaurant restaurants ' +
  'diamond diamonds engineers engineer fashion brands brand wheels ' +
  'the and of for with at in on to from by bse nse ipo sip etf gdp rbi fii dii ceo us usa sebi it ai').split(' '));

// ---------- how alike two names sound, vowels included ----------
// The consonant keys above find candidates fast but call "भारतीयों" and "Britannia" the same. This spells both scripts
// out in one rough alphabet (vowels kept, "·" for the unwritten Hindi "a" that may or may not be said) and counts the
// edits between them, so that "लुपिन" is Lupin, "कैम्स" is CAMS and "कोफors" is close to Coforge.
const ROM = { ...DEV, 'य': 'y', 'ह': 'h' };
const ROM_VOWEL = { 'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ए': 'e', 'ऐ': 'e', 'ओ': 'o', 'औ': 'o', 'ऑ': 'o', 'ऍ': 'e', 'ऋ': 'r' };
const ROM_SIGN = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'e', 'ो': 'o', 'ौ': 'o', 'ॉ': 'o', 'ॅ': 'e', 'ृ': 'r' };
function romanDev(word) {
  const s = [...flaps(word)];
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], next = s[i + 1];
    if (ROM_VOWEL[ch]) out += ROM_VOWEL[ch];
    else if (ROM_SIGN[ch]) out += ROM_SIGN[ch];
    else if (ch === 'ं' || ch === 'ँ') out += /[पफबभम]/.test(next || '') ? 'm' : 'n';
    else if (ROM[ch]) out += ROM[ch] + (next && !ROM_SIGN[next] && next !== '्' ? '·' : '');
  }
  return out;
}
function romanEn(word) {
  let s = word.toLowerCase().replace(/[^a-z]/g, '');
  s = s.replace(/tion/g, 'san').replace(/sch/g, 's').replace(/tch/g, '1').replace(/ch/g, '1').replace(/ph/g, 'f').replace(/sh/g, 's').replace(/th/g, 't')
    .replace(/kh/g, 'k').replace(/gh/g, 'g').replace(/dh/g, 'd').replace(/bh/g, 'b').replace(/ck/g, 'k').replace(/x/g, 'ks').replace(/qu?/g, 'k')
    .replace(/ee|ea|ie(?=.)/g, 'i').replace(/oo|ou/g, 'u').replace(/ai|ay|ey/g, 'e').replace(/au|aw/g, 'o')
    .replace(/z/g, 'j').replace(/w/g, 'v').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/1/g, 'c')
    .replace(/(?<=.)y(?![aeiou])/g, 'i').replace(/(?<=[^aeiou])e$/, '').replace(/(.)\1+/g, '$1');
  return s;
}
// One spelling for either script, script runs inside a word included ("विp्रो", "Vedanता").
export const roman = text => String(text).split(/\s+/).map(w => (w.match(/[ऀ-ॿ]+|[^ऀ-ॿ]+/g) || []).map(r => isDev(r) ? romanDev(r) : romanEn(r)).join('')).join('');

const IS_VOWEL = c => 'aeiou·'.includes(c);
// Sounds the captions swap freely: व / ब, ज / ग (soft g) / z / s, च / क / स, फ / प, ट / ड.
const ALIKE = new Set(['vb', 'bv', 'jg', 'gj', 'js', 'sj', 'ck', 'kc', 'cs', 'sc', 'fp', 'pf', 'td', 'dt', 'kg', 'gk', 'cj', 'jc', 'yi', 'iy', 'vu', 'uv']);
const weight = c => c === '·' ? 0.05 : c === 'h' ? 0.25 : IS_VOWEL(c) ? 0.4 : c === 'y' ? 0.3 : 1;
const swap = (a, b) => a === b ? 0 : IS_VOWEL(a) && IS_VOWEL(b) ? (a === '·' || b === '·' ? 0.15 : 0.25) : ALIKE.has(a + b) ? 0.5 : 1;
// 1 = the same sounds, 0 = nothing alike. Both arguments are roman() spellings. A plural "s" is not held against
// either ("अपोलो हॉस्पिटल" for Apollo Hospitals).
export function alike(a, b) {
  if (a === b) return 1;
  const A = a.replace(/s$/, ''), B = b.replace(/s$/, '');
  return (A !== a || B !== b) && A.length > 2 && B.length > 2 ? Math.max(edits(a, b), edits(A, B)) : edits(a, b);
}
function edits(a, b) {
  if (a === b) return 1;
  let prev = [0], total = 0, other = 0;
  for (let j = 0; j < b.length; j++) { prev.push(prev[j] + weight(b[j])); other += weight(b[j]); }
  for (let i = 0; i < a.length; i++) {
    const w = weight(a[i]), row = [prev[0] + w];
    total += w;
    for (let j = 0; j < b.length; j++) row.push(Math.min(prev[j] + swap(a[i], b[j]), prev[j + 1] + w, row[j] + weight(b[j])));
    prev = row;
  }
  const most = Math.max(total, other);
  return most ? Math.max(0, 1 - prev[b.length] / most) : 0;
}
// How alike a caption's words and a name sound, whatever the scripts and wherever the spaces fall.
export const soundsLike = (heard, name) => alike(roman(heard), roman(name));
