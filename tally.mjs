// Stock count for the Calls tab: how many times each stock was called a buy or a sell, by whom and on which days.
//
// The free reader works from keywords. A statement counts when a recommending phrase ("खरीदारी की राय", "बेचें",
// "शॉर्ट करें", "कॉल ऑप्शन खरीदने की सलाह", "होल्ड करें") is said next to a company name. The same words in market
// commentary ("एफआईआई की खरीदारी", "बिकवाली हावी", "Maruti ने गाड़ियां बेचीं") carry no recommending phrase and are
// left out, as are questions, "नहीं", earlier calls being recalled ("राय दी थी"), ads, and advice on Nifty, gold or crude.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { loadLibrary, loadSegments, clock } from './subtitles.mjs';
import { getBhav } from './prices.mjs';
import { nonSpeechLines } from './analysis.mjs';
import { findHandovers, speakerAt, canonicalName, inEnglish } from './analysts.mjs';
import { tokens, numOf, isTarget, isStopLoss, levelAt, fitsPrice, timeframeOf, loadRuleResult } from './rules.mjs';
import { findNames, guessNames, companyInitials } from './names.mjs';
import { GENERIC } from './phonetic.mjs';
import { loadUniverse } from './universe.mjs';
import { loadAnalysis } from './ai.mjs';
import { evaluateCall } from './calls.mjs';

const TALLY_VERSION = 7;
// Why a recommending phrase was not counted for any stock. Nothing is dropped silently: each is listed with its reason.
export const MISSED_REASONS = {
  no_name: 'No company name was recognised near it',
  moved_on: 'A company was named earlier, but the talk seemed to have moved on',
  levels_mismatch: "The levels said don't fit the last company named",
  unsure_name: 'More than one company could be meant',
  not_stock: 'About Nifty, an index, a commodity or a fund',
  option_sell: 'An option being sold, not bought',
};
// How alike a loosely matched or guessed name must sound to be believed: standing where a name stands, there with a
// level that fits its price, and away from the phrase with a level that fits.
const LIKE_SLOT = 0.85, LIKE_FITS = 0.75, LIKE_AWAY = 0.9;
// How far back the stock under discussion may have been named: with a target and stop-loss that both fit its price,
// with one level that fits, and with nothing but its being the only company named.
const FAR_BOTH = 240000, FAR_ONE = 150000, FAR_ALONE = 90000;
// Levels this high are Nifty's or Sensex's, not a share price worth mistaking for one.
const INDEX_LEVEL = 15000;
const DIR = new URL('./data/tally/', import.meta.url);
const WATCHLIST = new URL('./watchlist.json', import.meta.url);

// What a statement says to do. The table has one column per group.
export const KINDS = {
  buy: { side: 'bull', column: 'buy', label: 'Buy' },
  call: { side: 'bull', column: 'call', label: 'Call option' },
  sell: { side: 'bear', column: 'sell', label: 'Sell' },
  exit: { side: 'bear', column: 'sell', label: 'Exit' },
  book: { side: 'bear', column: 'sell', label: 'Book profit' },
  avoid: { side: 'bear', column: 'sell', label: 'Avoid' },
  put: { side: 'bear', column: 'put', label: 'Put option' },
  hold: { side: 'hold', column: 'hold', label: 'Hold' },
};

// ---------- recommending phrases ----------
const norm = w => w.normalize('NFC').replace(/़/g, '').toLowerCase().replace(/\.+$/, '');
const ADVICE = /^(राय|सलाह|रिकमेंडेशन|रेकमेंडेशन|रेकमंडेशन|रिकमंडेशन|recommendation)$/;
const FILL = /^(की|का|के|करने|करके|कर|चलने|चलना|ही|भी|तो)$/;
const DO_NOW = /^(करें|कीजिए|कीजिएगा|करिए|करिएगा|करो|करेंगे|करूंगा|करूंगी)$/;
const MUST = /^(है|हैं|चाहिए|होगा|होगी|पड़ेगा|ही)$/;
const CAN = /^(सकते|सकता|सकती)$/;
const GO_ON = /^(चल|चलें|चलिए|चलेंगे|चलना|चलने|चलो|चलूंगा)$/;
const TAKE = /^(लें|लीजिए|लो|लेना|दें|दीजिए|दो|देना|जाएं|जाइए)$/;
const EMPHASIS = /^(ही|भी|तो|जरूर|बिल्कुल)$/;

// How many words after position j complete a recommendation ("… करें", "… की राय", "… करके चलना"), or 0.
function recommends(W, j) {
  const skip = EMPHASIS.test(W[j] || '') ? 1 : 0;
  const a = W[j + skip] || '', b = W[j + skip + 1] || '', c = W[j + skip + 2] || '';
  if (DO_NOW.test(a)) return skip + 1;                                                   // "करें", "कीजिए", "करेंगे"
  if (/^(करना|करनी)$/.test(a) && MUST.test(b)) return skip + 2;                          // "करनी है", "करना चाहिए"
  if (/^(करके|कर)$/.test(a) && (GO_ON.test(b) || CAN.test(b) || TAKE.test(b))) return skip + 2; // "करके चलें", "कर सकते हैं", "कर लें"
  if (/^(करके|कर)$/.test(a) && b === 'के' && GO_ON.test(c)) return skip + 3;             // "कर के चलिए"
  if (/^(की|किया)$/.test(a) && b === 'जा' && CAN.test(c)) return skip + 3;               // "की जा सकती है", "किया जा सकता है"
  for (let k = 0; k <= 3; k++) {                                                         // "की राय", "करने की सलाह", "करके चलने का सलाह"
    const w = W[j + k] || '';
    if (ADVICE.test(w)) return k + 1;
    if (!FILL.test(w)) break;
  }
  return 0;
}

const NOUNS = [
  [/^(खरीदारी|खरीददारी|बाइंग|buying)$/, 'buy'],
  [/^(बाय|buy)$/, 'buy'],
  [/^(लॉन्ग|long)$/, 'buy'],
  [/^(एक्यूमुलेट|अक्यूमुलेट|एकुमुलेट|accumulate|ऐड|एड|add)$/, 'buy'],
  [/^निवेश$/, 'buy'],
  [/^(बिकवाली|सेलिंग|selling)$/, 'sell'],
  [/^(सेल|sell)$/, 'sell'],
  [/^(शॉर्ट|short|शॉर्टिंग|shorting)$/, 'sell'],
  [/^(होल्ड|hold)$/, 'hold'],
  [/^(एग्जिट|exit)$/, 'exit'],
  [/^(अवॉइड|अवॉयड|avoid)$/, 'avoid'],
];
const RATING = /^(रेटिंग|rating|स्टांस|स्टैंस|स्टैंड|स्टैंड्स|स्ट्स|नजरिया)$/;
// "शॉर्ट टर्म", "लॉन्ग रन", "शॉर्ट कवरिंग", "बाय बैक", "सेल ऑफ": the same words, not advice.
const NOT_ADVICE_NEXT = /^(टर्म|term|रन|कवरिंग|कवर|covering|अनवाइंडिंग|बिल्ड|बिल्डअप|वीकेंड|टाइम|पीरियड|सेलिंग|सेलर|सेलर्स|स्क्वीज|बैक|ऑफ|द|the|वे|way)$/;
const POSITION = /^(पोजीशन|पोजीशंस|पोजीशन्स|पोजिशन|पोजिशंस)$/;
// "शॉर्ट्स अवॉइड करना चाहिए" says not to short, which is not advice to stay away from the stock.
const A_TRADE = /^(शॉर्ट|शॉर्ट्स|शॉट|शॉट्स|शॉर्टिंग|लॉन्ग|लॉन्ग्स|ट्रेड|ट्रेडिंग)$/;

// A recommending phrase starting at word i, or null: { act, len } plus
//   weak: only trusted right next to a name, rating: a brokerage rating, inverted: "करें खरीदारी X" (the name follows).
function cueAt(W, i) {
  const w = W[i], next = W[i + 1] || '', prev = W[i - 1] || '';
  for (const [re, act] of NOUNS) {
    if (!re.test(w)) continue;
    if (NOT_ADVICE_NEXT.test(next) || numOf(next) != null) return null;        // "बाय 30%" is the word "by"
    if (/^(गुड|बाय|good|bye)$/.test(prev) && /^(बाय|buy)$/.test(w)) return null;  // "गुड बाय"
    if (act === 'avoid' && [prev, W[i - 2] || '', W[i - 3] || ''].some(x => A_TRADE.test(x))) return null;
    let n = recommends(W, i + 1);
    if (n) return { act, len: 1 + n };
    if (['buy', 'sell', 'hold'].includes(act) && !/^(ऐड|एड|add)$/.test(w)) {
      // "बाय कॉल", "सेल कॉल", "बाय रेटिंग", "बाय का स्टांस", "होल्ड रहेगा"
      // … and "शॉर्ट रहेगा अपोलो हॉस्पिटल", where the name follows.
      if (/^(कॉल|call|रहेगा|रहेगी|रहेंगे)$/.test(next) || RATING.test(next)) return { act, len: 2, rating: RATING.test(next), inverted: /^रहे/.test(next) };
      if (/^(की|का)$/.test(next) && RATING.test(W[i + 2] || '')) return { act, len: 3, rating: true };
    }
    if (/^(खरीदारी|खरीददारी|बिकवाली)$/.test(w)) {
      if (next === 'बनती' && /^(है|हैं)$/.test(W[i + 2] || '')) return { act, len: 3 }; // "खरीदारी बनती है"
      if (/^(का|के)$/.test(next) && /^(मौका|मौके)$/.test(W[i + 2] || '')) return { act, len: 3 };
      if (/^करने$/.test(next) && /^(का|के)$/.test(W[i + 2] || '') && /^(मौका|मौके)$/.test(W[i + 3] || '')) return { act, len: 4 };
    }
    if (DO_NOW.test(prev) && /^(खरीदारी|खरीददारी|बिकवाली|बाय|buy|सेल|sell|होल्ड|hold)$/.test(w)) return { act, len: 1, inverted: true }; // "करें खरीदारी"
    // "लॉन्ग पोजीशन बना सकते हैं", "फ्रेश लॉन्ग पोजीशंस ऐड करने की सलाह"
    if (/^(लॉन्ग|long|शॉर्ट|short)$/.test(w) && POSITION.test(next)) {
      const a = W[i + 2] || '', b = W[i + 3] || '';
      if (/^(बनाएं|बनाइए|बनाओ|लें|लीजिए)$/.test(a)) return { act, len: 3 };
      if (/^(बना|ले)$/.test(a) && CAN.test(b)) return { act, len: 4 };
      if (/^(बनाने|बनानी|बनाना|लेने|ऐड|एड)$/.test(a) && (n = recommends(W, i + 3))) return { act, len: 3 + n };
      if (/^(बनानी|बनाना)$/.test(a) && MUST.test(b)) return { act, len: 4 };
    }
    return null;
  }
  // Verbs: "खरीदें", "बेचिए", "खरीदना है", "खरीदने की सलाह", "खरीद के चलेंगे", "बेच दीजिए".
  const verb = /^खरीद/.test(w) ? 'buy' : /^बेच/.test(w) ? 'sell' : null;
  if (verb) {
    // "खरीदेंगे" / "बेचेंगे" are left out: as often "प्रमोटर बेचेंगे 5% हिस्सा" as advice.
    if (/^(खरीदें|खरीदिए|खरीदिएगा|खरीदो|खरीदूंगा|बेचें|बेचिए|बेचिएगा|बेचो|बेचूंगा)$/.test(w)) return { act: verb, len: 1 };
    if (/^(खरीदना|बेचना)$/.test(w) && MUST.test(next)) return { act: verb, len: 2 };
    if (/^(खरीदा|खरीदी|बेचा|बेची)$/.test(w) && next === 'जा' && CAN.test(W[i + 2] || '')) return { act: verb, len: 3 }; // "खरीदा जा सकता है"
    if (/^(खरीदने|बेचने)$/.test(w)) {
      if (/^(का|के)$/.test(next) && /^(मौका|मौके|समय|वक्त|टाइम)$/.test(W[i + 2] || '')) return { act: verb, len: 3 };
      if (next === 'लायक') return { act: verb, len: 2 };
      for (let k = 1; k <= 3; k++) {
        if (ADVICE.test(W[i + k] || '')) return { act: verb, len: k + 1 };
        if (!FILL.test(W[i + k] || '')) break;
      }
    }
    if (/^(खरीद|बेच)$/.test(w)) {
      if (CAN.test(next) || /^(लें|लीजिए|लो|लेना|दें|दीजिए|दो|देना)$/.test(next)) return { act: verb, len: 2 };
      if (/^(के|कर)$/.test(next) && (GO_ON.test(W[i + 2] || '') || /^निकल/.test(W[i + 2] || ''))) return { act: verb, len: 3 };
    }
    return null;
  }
  // The research desks' way of saying buy / sell: "यहां पर आप रख सकते हैं तेजी", "तेजी की राय", "मंदी का नजरिया".
  // "तेजी" on its own is only commentary.
  if (/^(तेजी|मंदी)$/.test(w)) {
    const act = w === 'तेजी' ? 'buy' : 'sell';
    if (/^(हैं|है)$/.test(prev) && CAN.test(W[i - 2] || '')) return { act, len: 1 };
    const n = recommends(W, i + 1);
    if (n && ADVICE.test(W[i + n])) return { act, len: 1 + n };
    if (/^(का|की)$/.test(next) && /^(नजरिया|व्यू)$/.test(W[i + 2] || '')) return { act, len: 3 };
    return null;
  }
  // "Federal Bank को जोड़ेंगे": add it to the portfolio.
  if (/^(जोडेंगे|जोडें|जोडिए|जोडिएगा)$/.test(w)) return { act: 'buy', len: 1, weak: true };
  if (w === 'जोड' && CAN.test(next)) return { act: 'buy', len: 2, weak: true };
  if (/^(बीटीएसटी|btst)$/.test(w)) return { act: 'buy', len: 1, weak: true };
  if (/^(एसटीबीटी|stbt)$/.test(w)) return { act: 'sell', len: 1, weak: true };
  // "प्रॉफिट बुक करें", "मुनाफावसूली की सलाह"
  if (/^(प्रॉफिट|profit|मुनाफा)$/.test(w) && /^(बुक|बुकिंग|book|वसूल|वसूली)$/.test(next)) {
    const n = recommends(W, i + 2);
    return n ? { act: 'book', len: 2 + n } : null;
  }
  if (/^(मुनाफावसूली)$/.test(w)) { const n = recommends(W, i + 1); return n ? { act: 'book', len: 1 + n } : null; }
  // "दूर रहें", "बने रहें", "निकल जाएं"
  if (w === 'दूर' && /^(रहें|रहिए|रहो)$/.test(next)) return { act: 'avoid', len: 2, weak: true };
  if (w === 'दूर' && /^(रहना|रहने)$/.test(next) && (MUST.test(W[i + 2] || '') || recommends(W, i + 2))) return { act: 'avoid', len: 3, weak: true };
  // "आप बने रहिए हमारे साथ" before a break is not advice to stay invested.
  if (/^(बने|बनी)$/.test(w) && /^(रहें|रहिए|रहिएगा|रहो)$/.test(next) && [W[i + 2], W[i + 3]].some(x => /^(हमारे|हमारी|साथ|सीएनबीसी|आवाज|आवा|आवास|जी|देखते|ब्रेक)$/.test(x || ''))) return null;
  if (/^(बने|बनी)$/.test(w) && /^(रहें|रहिए|रहो)$/.test(next)) return { act: 'hold', len: 2, weak: true };
  if (/^(बने|बनी)$/.test(w) && /^(रहना|रहने)$/.test(next) && (MUST.test(W[i + 2] || '') || recommends(W, i + 2))) return { act: 'hold', len: 3, weak: true };
  if (w === 'निकल' && /^(जाएं|जाइए|जाओ|लें|लीजिए)$/.test(next)) return { act: 'exit', len: 2, weak: true };
  // Brokerage ratings: "आउटपरफॉर्म की रेटिंग", "ओवरवेट रेटिंग"
  const rated = /^(आउटपरफॉर्म|आउटपरफॉर्मेंस|outperform|ओवरवेट|overweight)$/.test(w) ? 'buy'
    : /^(अंडरपरफॉर्म|अंडरपरफॉर्मेंस|underperform|अंडरवेट|underweight|रिड्यूस|reduce)$/.test(w) ? 'sell'
      : /^(न्यूट्रल|neutral)$/.test(w) ? 'hold' : null;
  if (rated) {
    if (RATING.test(next)) return { act: rated, len: 2, rating: true };
    if (/^(की|का)$/.test(next) && RATING.test(W[i + 2] || '')) return { act: rated, len: 3, rating: true };
  }
  return null;
}

const QUESTION = /^(क्या|कब|कहां|क्यों|कैसे|कितना|कौन|कौनसा|या)$/;
const CLAUSE_END = /^(है|हैं|था|थी|थे|होगा|होगी|रहेगा|रहेगी|जी|सर|तो)$/;
const NEGATION = /^(नहीं|ना|मत|न|नॉट|not)$/;
const PAST = /^(थी|था|थे)$/;
// Why a recommending phrase doesn't count: a question, a "नहीं", or an earlier call being recalled.
function discounted(W, i, end) {
  // A question in the same clause ("क्या खरीदें", "होल्ड करें या बेच दें"). In "… पर क्या राय है खरीदारी की राय है" the
  // question ended at "है" and the second half is the answer.
  for (let k = i - 1; k >= Math.max(0, i - 4) && !CLAUSE_END.test(W[k]); k--) if (QUESTION.test(W[k])) return 'question';
  for (let k = end; k < end + 2; k++) if (/^(क्या|या)$/.test(W[k] || '')) return 'question';
  for (let k = Math.max(0, i - 2); k < i; k++) if (NEGATION.test(W[k])) return 'negated';
  for (let k = end; k < end + 2; k++) if (NEGATION.test(W[k] || '')) return 'negated';
  for (let k = end; k < end + 3; k++) if (PAST.test(W[k] || '')) return 'past';
  return null;
}

// The recommending phrases in a piece of text that would count, as [{ act, said }]. For tests, and for checking why a
// sentence was or wasn't read as advice.
export function phrasesIn(text) {
  const words = String(text).split(/\s+/).filter(Boolean), W = words.map(norm), out = [];
  for (let i = 0; i < W.length; i++) {
    const cue = cueAt(W, i);
    if (!cue) continue;
    if (!discounted(W, i, i + cue.len)) out.push({ act: cue.act, said: words.slice(i, i + cue.len).join(' ') });
    i += cue.len - 1;
  }
  return out;
}

// ---------- option trades ----------
const OPTION = /^(ऑप्शन|ऑप्शंस|ऑप्शन्स|option|options)$/;
// 'call' or 'put' when the words in [from, to) name an option: "कॉल ऑप्शन", "1280 का सीई", "500 की पुट", "पुट खरीदें".
// "बाय कॉल" (a buy call) and "कॉल करें" (phone us) are not options.
// Returns { type, strike }: the strike price when it is said, which tells whose option it is.
function optionAt(W, from, to) {
  for (let k = to - 1; k >= Math.max(0, from); k--) {
    const w = W[k], next = W[k + 1] || '', prev = W[k - 1] || '';
    const type = /^(कॉल|call|सीई|ce)$/.test(w) ? 'call' : /^(पुट|put|पीई|pe)$/.test(w) ? 'put' : null;
    if (!type) continue;
    const strike = numOf(prev) ?? (/^(का|की|के|वाला|वाली|वाले)$/.test(prev) ? numOf(W[k - 2] || '') : null);
    if (/^(कॉल|call|पुट|put)$/.test(w) && OPTION.test(next)) return { type, strike };
    if (strike != null) return { type, strike };
    if (/^(कॉल|call|पुट|put)$/.test(w) && /^खरीद/.test(next)) return { type, strike };
  }
  return null;
}

// ---------- who said it ----------
// Brokerage houses whose reports are read out on air. An analyst's own firm ("… के सुमित बगड़िया") is not a report.
const BROKERS = [
  [/^(जेफरीज|जेफ्रीज|जेफरी|जेफरीस|jefferies)$/, 'Jefferies'], [/^(नोमुरा|नोमूरा|नोमोरा|nomura)$/, 'Nomura'],
  [/^(सीएलएसए|clsa)$/, 'CLSA'], [/^(गोल्डमैन|goldman)$/, 'Goldman Sachs'], [/^(यूबीएस|ubs)$/, 'UBS'],
  [/^(एचएसबीसी|hsbc)$/, 'HSBC'], [/^(मैक्वेरी|मैक्वायरी|मैक्वारी|macquarie)$/, 'Macquarie'],
  [/^(बर्नस्टीन|बर्नस्टिन|बनस्टिन|bernstein)$/, 'Bernstein'], [/^(बोफा|bofa)$/, 'BofA'],
  [/^(इन्वेस्टेक|investec)$/, 'Investec'], [/^citi$/, 'Citi'], [/^(स्टैनली|स्टेनली|stanley)$/, 'Morgan Stanley'],
  [/^(जेपीमॉर्गन|jpmorgan)$/, 'JP Morgan'], [/^(ब्रोकरेज|ब्रोकरेजेस|brokerage|brokerages)$/, 'Brokerage'],
];
// The brokerage named in words [from, to), nearest the end first; "… की रिपोर्ट" alone gives 'Brokerage'.
function brokerIn(W, from, to) {
  let report = false;
  for (let k = Math.min(W.length, to) - 1; k >= Math.max(0, from); k--) {
    if (/^(मॉर्गन|morgan)$/.test(W[k])) return /^(जेपी|jp)$/.test(W[k - 1] || '') ? 'JP Morgan' : 'Morgan Stanley';
    if (/^(सिटी|city)$/.test(W[k])) { if (/^(ने|की|का|के|ग्रुप)$/.test(W[k + 1] || '')) return 'Citi'; continue; } // otherwise just "city"
    for (const [re, label] of BROKERS) if (re.test(W[k])) return label;
    if (/^(रिपोर्ट|report)$/.test(W[k])) report = true;
  }
  return report ? 'Brokerage' : null;
}
// The speaker finder takes the word before "जी" for a name; these are words that land there without being one.
const NOT_A_PERSON = /^(रहे|रहा|रही|रहें|रहेंगे|नजर|सहज|बात|सवाल|लेकिन|देखिए|आगे|तरफ|वगैरह|करेंगे|जरूर|मतलब|वाले|वाला|लोग|साथ|सरदार|दोनों|तीनों|सभी)$/;
const person = name => (name && !NOT_A_PERSON.test(name) ? name : null);
// "एचडीएफसी सिक्योरिटीज के …", "मोतीलाल ओसवाल स्टूडियोज", "आनंद राठी की तरफ से पहला स्टॉक है …": the firm someone
// works for or speaks for, not the listed company.
// Likewise a fund house's scheme: "SBI कॉन्ट्रा", "HDFC फ्लेक्सी कैप", "Nippon इंडिया स्मॉल कैप फंड".
const FIRM_NEXT = /^(सिक्योरिटीज|सिक्योरिटी|securities|ब्रोकिंग|broking|स्टूडियो|स्टूडियोज|studios|म्यूचुअल|म्यूच्यूअल|म्यूच्यूल|mutual|कॉन्ट्रा|contra|फ्लेक्सी|flexi|फ्लेक्सीकैप|स्मॉल|स्माल|small|स्मॉलकैप|मिडकैप|मिड|mid|लार्ज|large|लार्जकैप|ब्लूचिप|बैलेंस्ड|हाइब्रिड|मल्टीकैप|मल्टी|फोकस्ड|ईएलएसएस|आर्बिट्राज|लिक्विड|फंड|फंड्स|fund|ईटीएफ|etf)$/;
// Advice on a mutual fund, an ETF or a SIP, not on a share.
const FUND = /^(फंड|फंड्स|fund|funds|ईटीएफ|etf|एसआईपी|sip|म्यूचुअल|म्यूच्यूअल|mutual|एनएफओ|nfo|स्कीम|स्कीम्स)$/;
// Words in English letters that are no company: the channel, social media, web addresses.
const NOT_A_NAME = /^(zee|zeeb|zeebiz|cnbc|awaaz|fno|whatsapp|youtube|facebook|instagram|twitter|telegram|gmail|sms|google|android|app|live|news|\S+\.com|\S+@\S+)$/i;
// Listed companies that are also brokerages: "Kotak की बाय की रेटिंग" is Kotak's rating of some other stock.
const ALSO_BROKERS = new Set(['KOTAKBANK', 'MOTILALOFS', 'NUVAMA', 'JMFINANCIL', 'ANANDRATHI', 'ANGELONE', 'IIFL', 'CHOICEIN', 'GEOJITFSL', 'ICICIBANK', 'HDFCBANK', 'AXISBANK']);
const SPEAKS = /^(बाय|सेल|होल्ड|खरीदारी|बिकवाली|रिपोर्ट|रेटिंग|मुताबिक|अनुसार|पिक|पिक्स)$/;
function isFirm(W, n) {
  const a = W[n.pos + n.len] || '', b = W[n.pos + n.len + 1] || '';
  return FIRM_NEXT.test(a) || (/^(की|के)$/.test(a) && /^(तरफ|ओर)$/.test(b)) ||
    (ALSO_BROKERS.has(n.symbol) && /^(की|के|ने)$/.test(a) && SPEAKS.test(b));
}

// The talk has moved on to something else between words a and b: "दूसरा स्टॉक है …", "आइए अब …", "कैश में …
// फ्यूचर्स में …". An ordinal counts unless it numbers a level ("दूसरा टारगेट").
const ORDINAL = /^(पहला|पहली|दूसरा|दूसरी|दूसरे|तीसरा|तीसरी|चौथा|अगला|अगली|अगले)$/;
const NOT_AN_ITEM = /^(टारगेट|टारगेट्स|स्टॉप|लक्ष्य|एंट्री|सपोर्ट|रेजिस्टेंस|बार|दिन|हफ्ते|महीने|साल|तिमाही|चरण|फेज|हाफ|टुकड़ा|हिस्सा)$/;
const SEGMENT = /^(कैश|फ्यूचर्स|फ्यूचर|वायदा|ऑप्शंस|ऑप्शन|ऑप्शन्स)$/;
function movedOn(W, a, b) {
  for (let k = a; k < b; k++) {
    if (/^(आइए|चलिए|बाकी|अलावा|नेक्स्ट|next)$/.test(W[k])) return true;
    // "X रहेगा तीसरा पिक" names X itself; further on, "दूसरा स्टॉक है …" starts another.
    if (ORDINAL.test(W[k]) && k - a > 3 && !NOT_AN_ITEM.test(W[k + 1] || '')) return true;
    // "X को फ्यूचर्स में Y में बिकवाली": the list has moved to the next kind of trade. "X के फ्यूचर्स में" has not.
    if (SEGMENT.test(W[k]) && W[k + 1] === 'में' && k > a && !/^(के|का|की)$/.test(W[k - 1])) return true;
  }
  return false;
}
// After a name: "… में", "… पर", "… के काउंटर में", "… फ्यूचर्स में", "… को", "… यहां पे".
function objectAfter(W, e) {
  const a = W[e] || '', b = W[e + 1] || '';
  return /^(में|पर|पे|को)$/.test(a) || (/^(के|का|की)$/.test(a) && /^(काउंटर|फ्यूचर|फ्यूचर्स|शेयर|शेयर्स|स्टॉक|लिए)$/.test(b)) ||
    (/^(फ्यूचर|फ्यूचर्स|काउंटर|यहां)$/.test(a) && /^(में|पर|पे)$/.test(b));
}
// Words that mark a name as someone's pick: "मेरा पहला पिक है …", "जो स्टॉक पसंद आ रहा है वह है …".
const PICK = /^(पिक|पिक्स|आईडिया|आइडिया|पसंद|पसंदीदा|फेवरेट)$/;

// ---------- reading one transcript ----------
// Target and stop-loss said in words [from, to), nearest to `at` first.
function levelsIn(toks, from, to, at) {
  const out = [];
  for (let i = Math.max(0, from); i < Math.min(toks.length, to); i++) {
    const slLen = isStopLoss(toks, i);
    const kind = isTarget(toks[i].w) ? 'target' : slLen ? 'sl' : null;
    if (!kind) continue;
    const value = levelAt(toks, i, slLen || 1);
    if (value != null && value >= 5) out.push({ kind, value, pos: i });
    if (slLen === 2) i++;
  }
  return out.sort((a, b) => Math.abs(a.pos - at) - Math.abs(b.pos - at));
}

// The target / stop-loss near a statement that fit this stock's price that day, or null. The call was made at some
// price during the day, so the close, the open and the middle of the day's range are each tried.
function fittingLevels(levels, bar, act, timeframe) {
  if (!bar?.c || !['buy', 'sell'].includes(act)) return null;
  const T = levels.filter(l => l.kind === 'target'), S = levels.filter(l => l.kind === 'sl');
  for (const [t, s] of [[T[0], S[0]], [T[0], S[1]], [T[1], S[0]], [T[0], null], [null, S[0]], [T[1], null], [null, S[1]]]) {
    if (t === undefined || s === undefined || (!t && !s)) continue; // that level wasn't said
    for (const price of [bar.c, bar.o, (bar.h + bar.l) / 2]) {
      if (fitsPrice(price, act, t?.value ?? null, s?.value ?? null, timeframe)) return { target: t?.value ?? null, stop_loss: s?.value ?? null };
    }
  }
  return null;
}

// Every piece of advice read from one transcript by keywords: [{ time, symbol, stock, kind, said, … }].
export const readAdvice = async entry => (await readAdviceDetailed(entry)).advice;
// … and with it every recommending phrase that was not put to a stock:
// missed = [{ time, t, kind, said, reason (a key of MISSED_REASONS), likely, quote, last, maybe }], where `likely` says
// a target or stop-loss was said with it, `last` is the company named before it, and `maybe` lists companies the
// words beside it sound like.
export async function readAdviceDetailed(entry) {
  const toks = tokens(await loadSegments(entry));
  let missed = [];
  const miss = (cue, reason, extra = {}) => missed.push({ time: clock(toks[cue.pos].t), t: toks[cue.pos].t, pos: cue.pos, end: cue.end, kind: cue.act, reason,
    said: toks.slice(cue.pos, cue.end).map(x => x.w).join(' '),
    quote: toks.slice(Math.max(0, cue.pos - 28), Math.min(toks.length, cue.end + 14)).map(x => x.w).join(' '), ...extra });
  const W = toks.map(x => norm(x.w));
  const ads = await nonSpeechLines(entry).catch(() => new Set()); // ads, promos, jingles, sponsor credits
  // A single word matched only by sound that is someone's name ("सुदीप जी", "श्री विक्रम") is that person.
  const aPerson = n => n.sure < 2 && n.len === 1 && (/^(जी|साहब|सर|भाई|मैम|मैडम)$/.test(W[n.pos + 1] || '') || /^(श्री|मिस्टर|डॉक्टर|डॉ)$/.test(W[n.pos - 1] || ''));
  const names = (await findNames(toks)).filter(n => !ads.has(toks[n.pos].seg) && !isFirm(W, n) && !aPerson(n));
  const handovers = findHandovers(toks);
  const bhav = await getBhav(entry.iso).catch(() => null);
  const handoverIn = (a, b) => handovers.some(h => h.pos >= a && h.pos < b);
  // A word in English letters that is no part of a name the finder knew is, more often than not, a company the
  // captions spelled their own way ("ओएनgसी", "son blw"). With one of those said since, the stock named before it
  // is no longer the one under discussion.
  const named = new Uint8Array(toks.length);
  for (const n of names) named.fill(1, n.pos, n.pos + n.len);
  // So are initials that are no company's the finder knows ("बीएल के 405 की कॉल" is BEL's).
  const strange = k => {
    const w = toks[k].w;
    if (named[k] || ads.has(toks[k].seg) || GENERIC.has(w.toLowerCase()) || NOT_A_NAME.test(w)) return false;
    return companyInitials(w) != null || w.replace(/[^A-Za-z]/g, '').length >= 3;
  };
  // … unless it is that very stock, garbled ("गोदरेज प्रॉपर्टीज … God प्रॉपर्टीज 1873 पे आपका बाय कॉल").
  const strangerIn = async (a, b, symbol) => {
    for (let k = a; k < b; k++) {
      if (!strange(k)) continue;
      const same = (await guessNames(toks, Math.max(a, k - 2), Math.min(b, k + 3))).some(g => g.symbol === symbol && g.pos <= k && k < g.pos + g.len);
      if (!same) return true;
    }
    return false;
  };

  // 1. Recommending phrases that count.
  const cues = [];
  for (let i = 0; i < W.length; i++) {
    const cue = cueAt(W, i);
    if (!cue) continue;
    const end = i + cue.len;
    if (!ads.has(toks[i].seg) && !discounted(W, i, end)) cues.push({ ...cue, pos: i, end });
    i = end - 1;
  }

  // 2. Which stock each one is about. In order: the name beside the phrase; the last name said before it, while the
  // talk is still on that stock; a name said right after; and, when no name was recognised, a guess at a garbled or
  // shortened one. What is less than certain (a name matched loosely, a name said a while back, a guess) needs
  // something else to speak for it: where it stands in the sentence, or the levels said fitting its price that day.
  const out = [];
  let ni = 0;
  for (let c = 0; c < cues.length; c++) {
    const cue = cues[c], start = cue.pos, end = cue.end, since = c ? cues[c - 1].end : 0, next = cues[c + 1], T0 = toks[start].t;
    cue.picked = [];
    while (ni < names.length && names[ni].pos + names[ni].len <= start) ni++;
    let ai = ni;
    while (ai < names.length && names[ai].pos < end) ai++;

    const opt = optionAt(W, Math.max(since, start - 12), start + 1);
    let option = opt?.type ?? null, strike = opt?.strike ?? null;
    let levels = option ? [] : levelsIn(toks, start - 40, end + 40, start);
    let timeframe = timeframeOf(W.slice(Math.max(0, start - 40), end + 15));
    // A brokerage's target is a year away, and "मीडियम टर्म" or "लंबे समय के लिए" is not this week either.
    if (timeframe === 'unknown' || timeframe === 'short_term') {
      const around = W.slice(Math.max(0, start - 30), end + 20);
      if (cue.rating || around.some(w => /^(ब्रोकरेज|ब्रोकरेजेस|रिपोर्ट|रिपोर्ट्स|रेटिंग|अपग्रेड|डाउनग्रेड)$/.test(w))) timeframe = 'long_term';
      else if (/मीडियम टर्म|मिड टर्म|लंबे समय|लंबे होराइजन|पोजीशनली|पोजिशनली/.test(around.join(' '))) timeframe = 'positional';
    }
    // A mutual fund, an ETF or a SIP is being advised, not a share.
    if (W.slice(Math.max(since, start - 5), end + 3).some(w => FUND.test(w))) { miss(cue, 'not_stock', { levels: 0 }); continue; }
    // The levels that can be a company's: not those said before its name when another company, or other advice,
    // came in between ("… 2750 का टारगेट. दो और स्टॉक हैं जहां खरीदारी की राय है: एक्यूटास केमिकल …"). Levels leading
    // up to the name are its own: "765 के टारगेट के लिए कैम्स में खरीदारी की राय".
    const levelsFor = n => n.pos >= start ? levels : levels.filter(l => l.pos >= n.pos - 2 ||
      (l.pos >= since && !names.some(o => o.symbol && o.symbol !== n.symbol && o.sure >= 2 && o.pos > l.pos && o.pos < n.pos)));
    const fitOf = (n, tf) => fittingLevels(levelsFor(n), bhav?.[n.symbol], cue.act, tf);
    // Do the levels said here fit this company's price? true, false, or null when that can't be told. For an option
    // it is the strike that must be near the share price: "nestle का 1230 का कॉल ऑप्शन" is not Balrampur's.
    const agrees = (n, tf = timeframe) => {
      const bar = bhav?.[n.symbol];
      if (!bar?.c) return null;
      if (option) return strike == null ? null : Math.abs(strike - bar.c) / bar.c <= 0.15;
      const said = levelsFor(n);
      if (!said.length) return null;
      return ['buy', 'sell'].includes(cue.act) ? !!fitOf(n, tf) : said.some(l => Math.abs(l.value - bar.c) / bar.c <= 0.4);
    };
    const bothFit = n => { const f = fitOf(n, timeframe); return !!f && f.target != null && f.stop_loss != null; };
    // A name heard for certain is believed. A loose match or a guess is believed when the target and stop-loss both
    // fit, when it stands where a name stands ("… में खरीदारी की राय") and sounds the same, or a little less alike
    // with a level that fits. Never when the levels said are plainly some other stock's.
    const believed = (n, slot, tf = timeframe) => {
      if (n.sure >= 2) return true;
      const a = agrees(n, tf);
      if (a === false) return false;
      if (bothFit(n)) return true;
      if (a === true) return n.like >= (slot ? LIKE_FITS : LIKE_AWAY);
      // Nothing but the sound to go by. Initials one letter off ("आरसी" for REC) are too easily something else, and
      // so is a short word; a guess at a name of two or more words may also stand a little before the phrase.
      if (n.how === 'letters') return slot && n.like === 1 && n.heard.length >= 5;
      if (n.sure === 0) return n.like >= LIKE_AWAY && (slot ? [...n.heard].length >= 5 : n.len >= 2 && n.pos < start && start - (n.pos + n.len) <= 30);
      return slot && n.like >= LIKE_SLOT;
    };
    // Where a name stands: "X खरीदें", "X में / पर / को …", "X 594 पे आपका लॉन्ग कॉल".
    const slotBefore = n => {
      const e = n.pos + n.len, gap = start - e;
      return gap === 0 || (gap <= 5 && (objectAfter(W, e) || (numOf(toks[e].w) != null && /^(में|पर|पे)$/.test(W[e + 1] || ''))));
    };
    const slotAfter = n => n.pos - end <= 1 || (n.pos - end <= 6 && objectAfter(W, n.pos + n.len));

    // The name before: a loose match that nothing speaks for ("सुदीप जी", "भर्ती") is passed over.
    let bi = ni - 1;
    while (bi >= 0 && names[bi].symbol && names[bi].sure < 2 && !believed(names[bi], slotBefore(names[bi]))) bi--;
    const before = names[bi], beforeEnd = before ? before.pos + before.len : 0;
    const gapBefore = before ? start - beforeEnd : Infinity;
    const after = names[ai] && (!names[ai].symbol || believed(names[ai], slotAfter(names[ai]))) ? names[ai] : null;
    const gapAfter = after ? after.pos - end : Infinity;

    let picks = [], near = true, why = 'no_name', link = 'beside', last = null;
    if (gapBefore <= 8 && !movedOn(W, beforeEnd, start)) {
      // A name right before the phrase: "ITC पर खरीदारी की राय".
      picks = [before];
      // "X, Y और Z में खरीदारी की सलाह": every name in the list.
      for (let k = bi - 1; k >= 0 && picks.length < 5 && picks[0].symbol; k--) {
        if (picks[0].pos - (names[k].pos + names[k].len) > 2 || !names[k].symbol) break;
        if (names[k].sure < 2 && !bothFit(names[k])) break; // "… नजरिया बनाके पीजी इलेक्ट्रोप्लास्ट में" is one company
        picks.unshift(names[k]);
      }
    } else if (after && ((cue.inverted && gapAfter === 0) || (gapAfter <= 6 && objectAfter(W, after.pos + after.len))) &&
      !movedOn(W, end, after.pos) && !handoverIn(end, after.pos) && !(next && next.pos - (after.pos + after.len) <= 8) &&
      // "… Infosys पर भरोसा है इसलिए बाय की रेटिंग रख रहे हैं, कोफोर्ज पर …": with a company named just before, a name
      // that doesn't follow at once starts the next sentence.
      // that doesn't follow at once starts the next sentence, unless the company before already has its advice
      // ("X में खरीदारी की राय और दूसरी खरीदारी की राय अनिल जी Y में है").
      (gapAfter <= 1 || !(before && before.symbol && before.sure >= 2 && gapBefore <= 20) || (c > 0 && cues[c - 1].pos > before.pos && cues[c - 1].picked.includes(before.symbol)))) {
      // A name right after it: "खरीदारी करनी है Reliance Industries में", "करें खरीदारी नवीन फ्लोरिन". Not when the mic
      // has moved, or when the next phrase follows that name: in "… में खरीदारी करने की सलाह, ऑप्शन में Infosys का
      // पुट ऑप्शन खरीदने की सलाह" Infosys belongs to the second.
      picks = [after];
      link = 'after';
    } else if (!cue.weak) {
      // Else the stock the talk is on: the last one named, unless the talk has moved on since. How far back that may
      // be depends on what else says it is this stock. With a target and stop-loss that both fit its price, four
      // minutes; with one level that fits, two and a half; with no levels said, 45 seconds, or 90 when it is the only
      // company named in that time.
      let cand = null, index = null;
      const lately = new Set(), recent = new Set();
      for (let k = ni - 1; k >= 0 && T0 - toks[names[k].pos].t <= FAR_BOTH; k--) {
        const n = names[k];
        if (!n.symbol) { if (!cand && start - n.pos <= 30) index ??= n; continue; }
        if (n.sure < 2 && !(agrees(n, 'unknown') === true && n.like >= LIKE_AWAY) && !bothFit(n)) continue;
        if (T0 - toks[n.pos].t <= FAR_ALONE) lately.add(n.symbol);
        if (T0 - toks[n.pos].t <= 45000) recent.add(n.symbol);
        cand ??= n;
      }
      if (cand) {
        // A name said some way back gets no benefit of the doubt on far-off targets, unless no other was said since.
        const e = cand.pos + cand.len, gap = start - e, dt = T0 - toks[cand.pos].t;
        let fits = agrees(cand, lately.size === 1 ? timeframe : 'unknown');
        const both = fits && bothFit(cand);
        // "LIC Housing का 390 का कॉल ऑप्शन जो ₹11.75 पे है उसमें ₹8 के स्टॉप लॉस से खरीदारी करेंगे": the levels are the
        // option's premium, far below any share price here, and the option was named a little further back.
        if (fits === false && !option && cue.act === 'buy' && levels.length) {
          const far = optionAt(W, Math.max(since, start - 40), start + 1), bar = bhav?.[cand.symbol];
          if (far && bar?.c && levels.every(l => l.value < bar.c * 0.25)) { option = far.type; strike = far.strike; levels = []; fits = agrees(cand); }
        }
        let moved = movedOn(W, e, start);
        // "X पर राय दें सुदीप जी" is a question about X; a handover well after the name starts something new.
        for (const h of handovers) if (h.pos >= e && h.pos < start && h.pos - e > 12) moved = true;
        // Other advice in between that wasn't about this stock.
        const prev = cues[c - 1];
        const elsewhere = prev && prev.pos > cand.pos && !prev.picked.includes(cand.symbol);
        // The opposite advice on the same stock moments ago: more likely the next stock, whose name wasn't caught.
        const side = KINDS[cue.act].side;
        const flipped = out.some(r => r.symbol === cand.symbol && T0 - r.t <= 90000 && KINDS[r.kind].side !== side && side !== 'hold' && KINDS[r.kind].side !== 'hold');
        // Headlines and lists name several companies in a breath: which one the advice is about can't be told from
        // distance, only from the levels.
        const unknown = !both && await strangerIn(e, start, cand.symbol);
        const close = gap <= 60 && dt <= 45000 && recent.size < 3;
        let ok = flipped ? false
          : both ? !index || start - index.pos > 12
            : fits === true ? !moved && !unknown && !(elsewhere && recent.size > 1) && (close || (dt <= FAR_ONE && lately.size <= 2))
              : fits === null && !moved && !unknown && !elsewhere && !index && cand.sure >= 2 && (close || (gap <= 160 && dt <= FAR_ALONE && lately.size === 1));
        if (ok) { picks = [cand]; near = false; link = 'before'; } else {
          why = fits === false ? 'levels_mismatch' : 'moved_on';
          last = cand;
          // The levels are not the last-named stock's: if they (or the option's strike) fit exactly one of the
          // others just named, a loosely matched name included, it is that one.
          if (fits === false) {
            const fitting = new Map();
            for (let k = ni - 1; k >= 0 && T0 - toks[names[k].pos].t <= FAR_ALONE; k--) {
              const n = names[k];
              if (!n.symbol || n.symbol === cand.symbol || fitting.has(n.symbol)) continue;
              if (option ? agrees(n) === true && (n.sure >= 2 || n.like >= LIKE_FITS) : bothFit(n)) fitting.set(n.symbol, n);
            }
            if (fitting.size === 1) { picks = [...fitting.values()]; near = false; link = 'before'; }
          }
        }
      }
      // A name said after the levels: "… 1710 के टारगेट के लिए ब्लू स्टार", "तो ये रही राय आपके लिए सीडीएसएल पर".
      if (!picks.length) {
        for (let k = ai; k < names.length && names[k].pos - end <= 30 && toks[names[k].pos].t - T0 <= 25000; k++) {
          const n = names[k];
          if (!n.symbol || movedOn(W, end, n.pos)) break;
          const fits = agrees(n);
          const summary = /(^| )(ये|यह|तो) (रहा|रही|रह|रहे|थी|था)( |$)/.test(W.slice(end, n.pos).join(' '));
          // One level alone fits many a stock: then the name must follow closely.
          if (fits === true ? bothFit(n) || (n.pos - end <= 12 && (n.sure >= 2 || n.like >= LIKE_AWAY)) || (summary && n.sure >= 2)
            : fits === null && summary && n.sure >= 2 && !handoverIn(n.pos, n.pos + 12)) {
            picks = [n]; near = false; link = 'after';
            break;
          }
          if (n.sure >= 2) break;
        }
      }
      // No name recognised: a guess at a garbled or shortened one, beside the phrase, or anywhere near it when the
      // levels can confirm it.
      if (!picks.length) {
        const priced = bhav && levels.length > 0;
        const from = Math.max(since, start - (priced ? 45 : 30)), to = end + (priced ? 30 : 7);
        const known = names.filter(n => n.sure >= 2 && n.pos + n.len > from && n.pos < to);
        const ranked = [];
        for (const g of await guessNames(toks, from, to)) {
          if (ads.has(toks[g.pos].seg) || known.some(n => n.pos < g.pos + g.len && g.pos < n.pos + n.len) || isFirm(W, g)) continue;
          if (g.pos < end && g.pos + g.len > start) continue; // the phrase's own words
          const slot = g.pos < start ? slotBefore(g) : slotAfter(g);
          if (!believed(g, slot)) continue;
          ranked.push({ g, rank: (bothFit(g) ? 4 : agrees(g) === true ? 2 : 0) + (slot ? 1 : 0) + g.like + g.len / 100 });
        }
        ranked.sort((a, b) => b.rank - a.rank);
        const top = ranked[0], rival = ranked.find(r => r.g.symbol !== top.g.symbol);
        if (top && !(rival && top.rank - rival.rank < 0.05)) { picks = [top.g]; near = top.g.pos < start ? slotBefore(top.g) : slotAfter(top.g); link = 'guess'; }
        else if (top) why = 'unsure_name';
      }
      // Levels in the tens of thousands are an index's, whatever was or wasn't named.
      if (!picks.length && (levels.some(l => l.value >= INDEX_LEVEL) || index)) why = 'not_stock';
    }
    if (!picks.length) {
      // A phrase that only counts beside a name ("जोड़ेंगे", "बने रहें") and has none is not advice at all.
      if (!cue.weak) miss(cue, why, { levels: levels.length, ...(last ? { last: last.name } : {}) });
      continue;
    }
    if (picks.some(p => !p.symbol)) { miss(cue, 'not_stock', { levels: levels.length }); continue; } // it is about Nifty / gold / crude

    // Selling an option is rare on air and reads the other way round; only option buys are counted.
    if (option && cue.act !== 'buy') { miss(cue, 'option_sell', { levels: 0 }); continue; }
    const kind = option || cue.act;
    const first = Math.min(start, picks[0].pos);
    const broker = brokerIn(W, Math.max(since, first - 12), end + 6) || (cue.rating ? 'Brokerage' : null);
    const analyst = broker ? null : person(await canonicalName(speakerAt(handovers, start, T0)));
    for (const p of picks) {
      // A name said some way back gets no benefit of the doubt on far-off long-term targets.
      const fit = fittingLevels(levelsFor(p), bhav?.[p.symbol], cue.act, near ? timeframe : 'unknown');
      const both = !!fit && fit.target != null && fit.stop_loss != null;
      cue.picked.push(p.symbol);
      const a = Math.max(0, Math.min(start, p.pos) - 6), b = Math.min(toks.length, Math.max(end, p.pos + p.len) + 10);
      out.push({
        time: clock(T0), t: T0, symbol: p.symbol, stock: p.name, heard: p.heard, kind,
        said: toks.slice(start, end).map(x => x.w).join(' '), target: fit?.target ?? null, stop_loss: fit?.stop_loss ?? null,
        timeframe, analyst, broker, sure: p.sure, near, link, from: 'words',
        // Worth a look: the name is a loose match or a guess, or was said a while back, and the levels don't settle it.
        ...((p.sure < 2 || link === 'before' || (link === 'after' && !near)) && !both ? { check: p.sure < 2 ? 'name' : 'far' } : {}),
        quote: toks.slice(b - a > 50 ? Math.max(0, start - 25) : a, b).map(x => x.w).join(' '),
      });
    }
  }

  // 3. Picks named without a buy / sell word: "मैंने इंडिया सीमेंट को चुना है", "मेरा पहला पिक है आरती इंडस्ट्रीज",
  // "जो स्टॉक पसंद आ रहा है वह है डीसीबी बैंक". A buy, unless shorting or selling is what is being picked.
  for (const n of names) {
    // "… को चुना है" and "पिक है …" are places where a name stands: a loose match that sounds the same will do.
    if (!n.symbol || (n.sure < 2 && n.like < LIKE_SLOT)) continue;
    const e = n.pos + n.len, p1 = W[n.pos - 1] || '', p2 = W[n.pos - 2] || '';
    const chosen = (W[e] === 'को' && W[e + 1] === 'चुना') || p1 === 'चुना' || (p2 === 'चुना' && /^(है|हैं)$/.test(p1));
    // ("मार्केट को पसंद नहीं आए … बाकी ओएनजीसी है एनटीपीसी है" picks nothing.)
    const named = /^(है|हैं|रहेगा|होगा|इज|is|मिलेगा)$/.test(p1) &&
      W.slice(Math.max(0, n.pos - 9), n.pos - 1).some((w, k, a) => PICK.test(w) && !NEGATION.test(a[k + 1] || '') && !NEGATION.test(a[k - 1] || ''));
    if (!chosen && !named) continue;
    const around = W.slice(Math.max(0, n.pos - 10), e + 6);
    const act = around.some((w, k) => /^(शॉर्ट|शॉर्टिंग|बिकवाली|सेल|मंदी)$/.test(w) && around[k + 1] !== 'टर्म') ? 'sell' : 'buy';
    const timeframe = timeframeOf(W.slice(Math.max(0, n.pos - 10), e + 40));
    const fit = fittingLevels(levelsIn(toks, n.pos - 10, e + 70, e), bhav?.[n.symbol], act, timeframe);
    out.push({
      time: clock(toks[n.pos].t), t: toks[n.pos].t, symbol: n.symbol, stock: n.name, heard: n.heard, kind: act,
      said: chosen ? 'चुना है' : 'पिक', target: fit?.target ?? null, stop_loss: fit?.stop_loss ?? null, timeframe,
      analyst: person(await canonicalName(speakerAt(handovers, n.pos, toks[n.pos].t))), broker: null, sure: n.sure, near: true, link: 'beside', from: 'words',
      ...(n.sure < 2 && !(fit && fit.target != null && fit.stop_loss != null) ? { check: 'name' } : {}),
      quote: toks.slice(Math.max(0, n.pos - 10), Math.min(toks.length, e + 12)).map(x => x.w).join(' '),
    });
  }

  // 4. Calls the rule-based reader understood (levels, often a buy / sell word) but could not put a company to. The
  // name finder here hears more names, and the price is checked against the day's range, not only its close.
  const rule = bhav ? await loadRuleResult(entry).catch(() => null) : null;
  for (const r of rule?.review || []) {
    if (!['price_mismatch', 'no_stock', 'no_direction'].includes(r.reason) || (r.target == null && r.stop_loss == null)) continue;
    const T = seconds(r.time) * 1000, both = r.target != null && r.stop_loss != null;
    // Names heard for certain first, then (when both levels were said, which few prices fit) loose matches and
    // guesses at garbled names within a minute.
    const by = (a, b) => Math.abs(toks[a.pos].t - T) - Math.abs(toks[b.pos].t - T);
    const around = names.filter(n => n.symbol && toks[n.pos].t >= T - 150000 && toks[n.pos].t <= T + 12000);
    const cands = around.filter(n => n.sure >= 2).sort(by);
    if (both) {
      cands.push(...around.filter(n => n.sure < 2 && n.like >= LIKE_FITS).sort(by));
      let lo = toks.findIndex(x => x.t >= T - 60000), hi = toks.findIndex(x => x.t > T + 12000);
      if (lo >= 0) cands.push(...(await guessNames(toks, lo, hi < 0 ? toks.length : hi)).filter(g => !ads.has(toks[g.pos].seg) && g.like >= LIKE_SLOT).sort((a, b) => b.like - a.like || by(a, b)));
    }
    for (const n of cands) {
      const bar = bhav[n.symbol];
      // One level alone fits many stocks: then the name must be said close by, with buy or sell stated.
      if (!bar || (!both && (!['buy', 'sell'].includes(r.action) || Math.abs(toks[n.pos].t - T) > 60000))) continue;
      const act = both ? (r.target > r.stop_loss ? 'buy' : 'sell') : r.action;
      if (![bar.c, bar.o, (bar.h + bar.l) / 2].some(p => fitsPrice(p, act, r.target, r.stop_loss, r.timeframe || 'unknown'))) continue;
      out.push({ time: r.time, t: T, symbol: n.symbol, stock: n.name, heard: n.heard, kind: act, said: '', target: r.target, stop_loss: r.stop_loss,
        timeframe: r.timeframe || 'unknown', analyst: person(r.analyst), broker: null, sure: n.sure, near: true, link: n.sure ? 'beside' : 'guess', from: 'levels', quote: r.quote });
      break;
    }
  }
  // A phrase within moments of advice that was counted is that advice said again ("… में खरीदारी की राय है, 540 के
  // स्टॉप लॉस से खरीदारी करें"), not something missed.
  missed = missed.filter(m => !out.some(r => Math.abs(r.t - m.t) <= 20000 && KINDS[r.kind].side === KINDS[m.kind].side));
  // What an unassigned phrase might be about: the names heard only loosely, and the guesses, beside it.
  for (const m of missed) {
    if (['no_name', 'moved_on', 'levels_mismatch', 'unsure_name'].includes(m.reason)) {
      const a = Math.max(0, m.pos - 20), b = Math.min(toks.length, m.end + 8), seen = new Map();
      for (const n of names) if (n.symbol && n.pos >= a && n.pos < b) seen.set(n.symbol, { name: n.name, heard: n.heard, like: n.like });
      for (const g of await guessNames(toks, a, b)) if (g.like >= 0.8 && !(seen.get(g.symbol)?.like >= g.like)) seen.set(g.symbol, { name: g.name, heard: g.heard, like: g.like });
      const maybe = [...seen.values()].sort((x, y) => y.like - x.like).slice(0, 3).map(x => ({ name: x.name, heard: x.heard }));
      if (maybe.length) m.maybe = maybe;
    }
    m.likely = m.levels > 0 && m.reason !== 'not_stock' && m.reason !== 'option_sell';
    delete m.pos; delete m.end; delete m.levels;
  }
  return { advice: dedupe(out), missed };
}

// One statement, not several:
//  - the same advice repeated within three minutes ("ITC पर खरीदारी की राय है … ITC पे आपकी बाय कॉल है"),
//  - the same call read out again later in the stream (the morning picks are repeated every hour): same levels, or
//    mostly the same words. It stays one statement, marked as said again.
function dedupe(list) {
  const out = [], last = new Map(), kept = new Map(), wordSets = new Map();
  const wordsOf = r => { if (!wordSets.has(r)) wordSets.set(r, new Set((r.quote || '').split(' '))); return wordSets.get(r); };
  const sameCall = (a, b) => {
    if (a.target != null && a.target === b.target && a.stop_loss === b.stop_loss) return true;
    const A = wordsOf(a), B = wordsOf(b);
    if (A.size < 8 || B.size < 8) return false;
    let n = 0;
    for (const w of A) if (B.has(w)) n++;
    return n / (A.size + B.size - n) >= 0.6;
  };
  for (const r of [...list].sort((a, b) => a.t - b.t)) {
    const key = `${r.symbol || r.stock}|${KINDS[r.kind].column}`;
    const prev = last.get(key);
    if (prev && r.t - prev.seen <= 180000) {
      prev.seen = r.t;
      const first = prev.row;
      first.target ??= r.target;
      first.stop_loss ??= r.stop_loss;
      // The very same statement read twice, from its words and from its levels: keep what each reading knows.
      if (r.t - first.t <= 20000) {
        first.said ||= r.said;
        first.broker ??= r.broker;
        first.analyst = first.broker ? null : first.analyst ?? r.analyst;
      }
      continue;
    }
    const first = (kept.get(key) || []).find(x => sameCall(x, r));
    last.set(key, { seen: r.t, row: first || r });
    if (first) { first.again = (first.again || 1) + 1; continue; }
    if (!kept.has(key)) kept.set(key, []);
    kept.get(key).push(r);
    out.push(r);
  }
  return out;
}

// Cached per transcript; read again when the reader or the watchlist changes.
export const loadAdvice = async entry => (await loadReading(entry)).advice;
// { advice, missed } for one transcript.
export async function loadReading(entry) {
  const sig = `${TALLY_VERSION}|${(await stat(WATCHLIST)).mtimeMs}`;
  // One file per reader version, so an older copy of the app still running can't keep overwriting this one's.
  const file = new URL(`${entry.file}.v${TALLY_VERSION}.json`, DIR);
  try {
    const r = JSON.parse(await readFile(file, 'utf8'));
    if (r.sig === sig && r.missed) return { advice: r.advice, missed: r.missed };
  } catch {}
  const { advice, missed } = await readAdviceDetailed(entry);
  await mkdir(DIR, { recursive: true });
  await writeFile(file, JSON.stringify({ sig, file: entry.file, iso: entry.iso, channel: entry.channel, advice, missed }));
  return { advice, missed };
}

// ---------- one transcript's advice, from the best reading there is ----------
const seconds = time => String(time || '0:0:0').split(':').reduce((a, n) => a * 60 + Number(n), 0);
const sideOf = kind => KINDS[kind]?.side;

function fromAiCall(c) {
  const q = c.quote || '';
  const option = /कॉल ऑप्शन|call option|(^|\s)(CE|सीई)(\s|$)/i.test(q) ? 'call' : /पुट|put option|(^|\s)(PE|पीई)(\s|$)/i.test(q) ? 'put' : null;
  return { time: c.time, t: seconds(c.time) * 1000, symbol: c.symbol || null, stock: c.stock, kind: option && c.action === 'buy' ? option : c.action,
    said: '', entry: c.entry ?? null, target: c.target ?? null, stop_loss: c.stop_loss ?? null, timeframe: c.timeframe || 'unknown',
    analyst: c.analyst || null, broker: null, quote: q, from: 'ai' };
}

// source 'ai': the AI's calls when it has read this transcript. Otherwise, and always for source 'rules', the keyword
// reader together with the rule-based calls (found from target / stop-loss levels and checked against the price).
const NOT_A_STOCK = /\b(nifty|sensex|bankex|vix|gold|silver|crude|copper|zinc|alumini?um|natural gas|bitcoin|dollar|rupee|usd)\b/i;
export async function adviceFor(entry, source = 'ai') {
  const ai = source === 'ai' ? await loadAnalysis(entry) : null;
  // The AI also notes index and commodity calls; this is a count of stocks.
  if (ai) return { reader: 'ai', rows: ai.calls.filter(c => c.stock && KINDS[c.action] && (c.symbol || !NOT_A_STOCK.test(c.stock))).map(fromAiCall), missed: [] };

  const reading = await loadReading(entry);
  let rows = reading.advice.map(r => ({ from: 'words', ...r }));
  const { bySymbol } = await loadUniverse();
  for (const c of (await loadRuleResult(entry)).calls) {
    if (!KINDS[c.action] || !c.symbol) continue;
    const t = seconds(c.time) * 1000, both = c.target != null && c.stop_loss != null;
    // The rule-based calls match a name by the sound of one word and trust the price to confirm it. That is enough
    // for a well-known company with both levels said; otherwise the name finder here must hear the same company.
    const heardToo = c.heard && (await findNames(c.heard.split(/\s+/).map(w => ({ w })))).some(n => n.symbol === c.symbol && n.sure >= 2);
    if (!heardToo && !(bySymbol.has(c.symbol) && both)) continue;

    const same = rows.find(r => r.from === 'words' && r.symbol === c.symbol && Math.abs(r.t - t) <= 150000 && r.kind !== 'call' && r.kind !== 'put');
    if (same) {
      // One statement read both ways. "होल्ड करें, स्टॉप लॉस 810" stays a hold; a buy / sell the two disagree on goes
      // by the levels when both were said (a target above the stop-loss is a buy).
      if (['buy', 'sell'].includes(same.kind) && sideOf(same.kind) !== sideOf(c.action) && both) same.kind = c.action;
      if (sideOf(same.kind) === sideOf(c.action) || !['buy', 'sell'].includes(same.kind)) Object.assign(same, { target: c.target, stop_loss: c.stop_loss, from: 'levels' });
      same.analyst ??= person(c.analyst);
      continue;
    }
    // A keyword statement that put a loosely matched other stock at the very moment of a price-checked call was
    // misheard: the call wins.
    rows = rows.filter(r => r.from !== 'words' || Math.abs(r.t - t) > 30000 || r.symbol === c.symbol || (r.near && r.sure === 3));
    rows.push({ time: c.time, t, symbol: c.symbol, stock: bySymbol.get(c.symbol)?.name || c.stock.replace(/\s+(Limited|Ltd\.?)$/i, ''), heard: c.heard,
      kind: c.action, said: '', target: c.target, stop_loss: c.stop_loss, timeframe: c.timeframe, analyst: person(c.analyst), broker: null,
      quote: c.quote, from: 'levels' });
  }
  // A phrase the keyword reader could not place, where a price-checked call was found from the levels, is not missed.
  const missed = reading.missed.filter(m => !rows.some(r => r.from === 'levels' && Math.abs(r.t - m.t) <= 30000));
  return { reader: 'words', rows: dedupe(rows), missed };
}

// ---------- the count ----------
// A transcript is read the first time it is counted (a second or two each); the page shows how far along that is.
let progress = null;
export const tallyProgress = () => progress;

const viewOf = (bull, bear) => {
  if (!bull && !bear) return 'hold';
  const share = bull / (bull + bear);
  return share >= 0.8 ? 'buy' : share >= 0.6 ? 'mostly buy' : share > 0.4 ? 'mixed' : share > 0.2 ? 'mostly sell' : 'sell';
};

// Per-stock count of advice over the chosen transcripts.
//   source: 'ai' (AI calls where the AI has read the transcript, keywords elsewhere) or 'rules' (keywords everywhere).
//   symbol: when given, also returns every statement for that stock in `items` ('*' = all stocks).
//   review: when set, also returns the phrases that were not counted in `review.items`, narrowed by `reason`
//   ('likely' = those said with a target or stop-loss, a key of MISSED_REASONS, or 'all'), newest first.
export async function stockTally({ from, to, channel, source = 'ai', symbol = '', review = '', reason = 'likely' } = {}) {
  const lib = (await loadLibrary()).filter(e => (!from || e.iso >= from) && (!to || e.iso <= to) && (!channel || e.channel === channel))
    .sort((a, b) => a.iso.localeCompare(b.iso) || a.channel.localeCompare(b.channel));
  const { bySymbol } = await loadUniverse();
  const coverage = { transcripts: lib.length, ai: 0, words: 0, days: new Set(lib.map(e => e.iso)).size, failed: [] };
  const all = [], notCounted = [];
  const mine = progress = { done: 0, total: lib.length };
  for (const e of lib) {
    try {
      const got = await adviceFor(e, source);
      coverage[got.reader]++;
      for (const r of got.rows) all.push({ e, r });
      for (const m of got.missed) notCounted.push({ e, m });
    } catch (err) { coverage.failed.push(`${e.iso} ${e.channel}: ${err.message}`); }
    mine.done++;
    await new Promise(setImmediate); // let the page ask how far along this is
  }
  if (progress === mine) progress = null;
  // Who counts as an expert: a name heard giving advice at least twice in the period. A name heard once is as often
  // a viewer asking a question ("आशा जी बताएं") as an analyst.
  const spoke = new Map();
  for (const { r } of all) if (r.analyst) spoke.set(r.analyst, (spoke.get(r.analyst) || 0) + 1);

  const stocks = new Map(), items = [];
  // check = statements whose company is less than certain (matched loosely, guessed, or named a while before).
  const totals = { statements: 0, buy: 0, sell: 0, hold: 0, call: 0, put: 0, check: 0 };
  for (const { e, r } of all) {
    const key = r.symbol || 'name:' + r.stock.toLowerCase();
    if (!stocks.has(key)) {
      const u = bySymbol.get(r.symbol);
      stocks.set(key, { key, symbol: r.symbol || '', name: u && u.name !== u.symbol ? u.name : r.stock, industry: u?.industry || '', cap: u?.cap || '', mcap: u?.mcap ?? null,
        buy: 0, sell: 0, hold: 0, call: 0, put: 0, check: 0, experts: new Set(), brokers: new Set(), channels: {}, dates: new Set(),
        last: null, targetHit: 0, slHit: 0, moves: [] });
    }
    const s = stocks.get(key), column = KINDS[r.kind].column;
    s[column]++;
    totals[column]++;
    totals.statements++;
    if (r.check) { s.check++; totals.check++; }
    if (r.analyst && spoke.get(r.analyst) >= 2) s.experts.add(r.analyst);
    if (r.broker) s.brokers.add(r.broker);
    s.channels[e.channel] = (s.channels[e.channel] || 0) + 1;
    s.dates.add(e.iso);
    if (!s.last || e.iso > s.last.iso || (e.iso === s.last.iso && r.t >= s.last.t)) s.last = { iso: e.iso, t: r.t, kind: r.kind, target: r.target, stop_loss: r.stop_loss };

    // What the price did afterwards, for plain buy / sell advice on a listed stock.
    let result = null;
    if (r.symbol && (r.kind === 'buy' || r.kind === 'sell')) {
      const ev = await evaluateCall({ symbol: r.symbol, action: r.kind, entry: r.entry ?? null, target: r.target, stop_loss: r.stop_loss,
        timeframe: r.timeframe, time: r.time }, e.iso).catch(() => null);
      if (ev?.entryUsed) {
        result = { status: ev.status, hitOn: ev.hitOn, d5: ev.returns[5] ?? null, now: ev.returnNow ?? null };
        if (ev.status === 'target_hit') s.targetHit++;
        if (ev.status === 'sl_hit') s.slHit++;
        if (ev.returnNow != null) s.moves.push(ev.returnNow);
      }
    }
    if (symbol && (symbol === '*' || symbol === key)) {
      const sec = Math.floor(r.t / 1000);
      items.push({ key, iso: e.iso, date: e.date, channel: e.channel, time: r.time, link: `${e.url}&t=${Math.max(0, sec - 5)}s`,
        symbol: r.symbol || '', stock: s.name, kind: r.kind, label: KINDS[r.kind].label, said: r.said, heard: r.heard || '',
        analyst: inEnglish(r.analyst), broker: r.broker, target: r.target, stop_loss: r.stop_loss, timeframe: r.timeframe, quote: r.quote,
        from: r.from, again: r.again || 1, check: r.check || '', result });
    }
  }

  const rows = [...stocks.values()].map(s => {
    const bull = s.buy + s.call, bear = s.sell + s.put;
    return { key: s.key, symbol: s.symbol, name: s.name, industry: s.industry, cap: s.cap, mcap: s.mcap,
      buy: s.buy, sell: s.sell, hold: s.hold, call: s.call, put: s.put, total: bull + bear + s.hold, net: bull - bear, view: viewOf(bull, bear), check: s.check,
      experts: [...new Set([...s.experts].map(inEnglish))].sort(), brokers: [...s.brokers].sort(), channels: s.channels, days: s.dates.size,
      first: [...s.dates].sort()[0], last: s.last.iso, lastKind: s.last.kind, lastTarget: s.last.target, lastStopLoss: s.last.stop_loss,
      targetHit: s.targetHit, slHit: s.slHit,
      avgMove: s.moves.length ? +(s.moves.reduce((a, b) => a + b, 0) / s.moves.length).toFixed(2) : null, moves: s.moves.length };
  }).sort((a, b) => (b.buy + b.call) - (a.buy + a.call) || b.total - a.total || a.name.localeCompare(b.name));

  items.sort((a, b) => b.iso.localeCompare(a.iso) || a.channel.localeCompare(b.channel) || a.time.localeCompare(b.time, undefined, { numeric: true }));

  // What was not counted, and why.
  const rv = { reasons: MISSED_REASONS, counts: {}, total: notCounted.length, likely: 0 };
  for (const { m } of notCounted) { rv.counts[m.reason] = (rv.counts[m.reason] || 0) + 1; if (m.likely) rv.likely++; }
  if (review) {
    const wanted = notCounted.filter(({ m }) => reason === 'all' ? true : reason === 'likely' || !reason ? m.likely : m.reason === reason)
      .sort((a, b) => b.e.iso.localeCompare(a.e.iso) || a.e.channel.localeCompare(b.e.channel) || a.m.t - b.m.t);
    rv.matching = wanted.length;
    rv.items = wanted.slice(0, 300).map(({ e, m }) => ({ iso: e.iso, date: e.date, channel: e.channel, time: m.time, link: `${e.url}&t=${Math.max(0, Math.floor(m.t / 1000) - 5)}s`,
      kind: m.kind, label: KINDS[m.kind].label, said: m.said, reason: m.reason, likely: !!m.likely, last: m.last || '', maybe: m.maybe || [], quote: m.quote }));
    rv.shown = rv.items.length;
  }
  return { source, from, to, stocks: rows, totals: { ...totals, stocks: rows.length }, coverage, items: symbol ? items : undefined, review: rv };
}
