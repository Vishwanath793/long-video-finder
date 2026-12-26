# Long Video Finder

Finds the long daily streams of Zee Business (First Trade) and CNBC Awaaz, downloads their subtitles,
and lets you search them and count stock mentions. Needs only Node.js; no API key, no packages.

## Start
Double-click `start.bat` (or run `node server.mjs`) and open http://localhost:3000.

## Tabs
Analyst names are shown in English letters everywhere ("राकेश" is Rakesh, "स्वाति" Swati), and one person's spellings
are merged ("राकेश" and "Rakesh Bansal"). Everyday words misheard as a name ("करें", "वक्त") are left as not named.
All tabs share one date range: it starts on today, and changing From or To on one tab changes it on every tab.
- **Find & download**: pick dates. "Find + download subtitles" saves `.srt`, `.txt` and searchable `.json`
  files to `data/transcripts/`. NSE holidays and weekends are skipped. "Today" fills both dates. A saved video only
  counts as "already in library" if it is at least Min hours long; shorter ones are replaced when the full stream is found.
  "Add videos by URL" downloads the subtitles of any pasted YouTube links (date from the title, else the publish date,
  unless you pick one); these are never replaced by the automatic search.
- **Members-only**: transcripts of any YouTube video, including members-only videos of channels you've joined. Just
  paste the URLs. Setup is one-time: double-click `memberssetup.bat` (it needs Python 3.11+). Then click **Sign in to
  YouTube**: a separate Chrome (or Edge) window opens with this app's own profile (`datayoutube-browser`, separate from
  your normal Chrome). Sign in with the account that has the membership, and close the window. After that, each download
  briefly opens that profile hidden, refreshes and reads the YouTube cookies, gives them to yt-dlp in a temporary file,
  and deletes the file when the job ends. Cookie values are never logged. **Switch account** removes the profile.
  Language: Native prefers uploaded subtitles, then the original-language auto track such as `hi-orig`. **List
  languages** shows every caption track. **Download** saves a clean `.srt`, a `.txt` with no timestamps or rolling
  repeats, and a `.json`. They go to `data/transcripts/` and the Library (named `<upload date>_<channel>_<id>_<lang>`),
  so Search, Stock mentions and Calls include them. These entries don't count as a channel's daily stream. HTTP 429 is
  retried with backoff. Members-only, rate-limit and no-caption errors come with the fix. For videos without captions,
  optional Whisper speech-to-text runs on the CPU: `members.venvScriptspip install -r membersequirements-whisper.txt`.
  **Advanced** offers other sign-in sources (a `cookies.txt` file, Firefox, or nothing for public videos), **Check
  sign-in**, and **Update yt-dlp**, which fixes most breakages after YouTube changes.
- **Library**: every saved transcript with SRT, TXT, YouTube and DownSub links.
- **Search**: any English or Hindi phrase, or a stock (RELIANCE, जियो…). Each hit links to that second of the video.
- **Stock mentions**: mentions per stock, per channel and per day. Click a name to read every mention.
  What counts as a mention:
  - **Ads, show promos and sponsor credits are skipped.** Two consecutive caption lines that air word-for-word on 3+
    days are a recorded block, and lines with "प्रायोजक" or "प्रेजेंट्स" are sponsor credits.
  - **Jingles are skipped.** A line that is one name sung 3+ times ("Jio Jio Jio") doesn't count.
  - **Repeats collapse.** The same name said again within 10 seconds is one mention.
  - **Some names need context.** Names that are also everyday words (`needsContext`, e.g. "जियो") count only near a
    business word.
  - **Some phrases are blocked.** An entry with `"type": "ignore"` lists phrases that contain a stock name but aren't the
    stock ("SBI Mutual Fund", "ICICI Pru", "आईटीसी क्लेम"). Longer names win, so they block the shorter one.

  Edit `watchlist.json` (or the editor on that tab) to add stocks and their English and Hindi spellings. **Improve
  accuracy** on that tab suggests spellings that captions use for a stock, and NSE companies that are discussed but not
  tracked. Each suggestion shows how often it occurs, how often a business word is nearby, and an example line. Check
  the example before you click Add, because sound-alikes include real words ("टैक्स" sounds like TCS).
- **Source switch (Calls and Summaries)**: "Built-in rules (free)" needs no API key. It finds calls said with a target
  or stop-loss ("टारगेट", "स्टॉप लॉस"), matches the stock against the NSE list by sound, and keeps it only if that
  day's NSE price fits the levels. Its summary gives the overall tone, the most discussed stocks with their tone, and the calls.
  It can't name the analyst and misses calls given without levels. "Claude AI" catches more and names analysts.
  How the rules read a call:
  - **Direction.** Buy/sell words, brokerage ratings (outperform, overweight), accumulate, BTST/STBT and hold.
    "शॉर्ट टर्म" (short term) and "बाय 30%" ("by") are not directions. With no direction word, the stock's price
    decides: a target above that day's close is a buy.
  - **Prices.** Read with words in between ("2410 तक का टारगेट", "582 का लगाना है आपको स्टॉप लॉस", "210 से बढ़ाकर
    260" → 260). A level far from the call's other levels starts a new call.
  - **Stock.** The closest fitting name, said before or right after the levels. Exact watchlist spellings and
    mixed-script captions ("Vedanता") count, and a longer name wins over the shorter one inside it ("सिटी यूनियन बैंक").
  - **Nothing is dropped silently.** Every call-like statement that isn't turned into a call appears under **Needs
    review** on the Calls tab, with a ▶ link, the quote and the reason. The reasons are: Nifty/Bank Nifty levels,
    commodity, options trade (premium levels), an earlier call being talked about, a promo or re-aired segment, levels
    shown on screen, no price understood, no buy/sell said, no stock recognised, or levels that don't fit the stock's
    price. "Likely calls" (a buy/sell said with both a target and a stop-loss) are listed first.
- **Calls** has two views of the same dates, channel and source.
  - **Stock count** (the view it opens on): one row per stock with how many times it was called a **Buy**, a **Sell**
    (sell, exit, book profit, avoid) or a **Hold**, and how many **Call** and **Put** option buys were advised on it.
    Also the overall view (Buy … Sell), the experts and brokerage reports behind it, the channels, on how many days,
    the last statement with its target and stop-loss, and what the price did afterwards. Click a stock to read every
    statement and open the video at that moment. Filter by name, size, sector, buy or sell side, option trades and
    "said at least N times"; sort by any column; download the table or every statement as CSV.
    The free reader works from keywords:
    - **What counts.** A recommending phrase next to a company name: "खरीदारी की राय", "खरीदें", "बाय करें", "ऐड करेंगे",
      "बिकवाली की सलाह", "बेचें", "शॉर्ट करेंगे", "होल्ड करें", "एग्जिट करें", "प्रॉफिट बुक करें", "अवॉइड करें", brokerage
      ratings ("बाय की रेटिंग", "आउटपरफॉर्म"), "रख सकते हैं तेजी", and picks ("मैंने … को चुना है", "मेरा पहला पिक है …").
      "कॉल ऑप्शन / पुट ऑप्शन खरीदने की सलाह" and "1280 का सीई" count under Call and Put.
    - **What doesn't.** The same words as commentary ("एफआईआई की खरीदारी", "बिकवाली हावी", "प्रमोटर बेचेंगे 5% हिस्सा"),
      questions, "नहीं", earlier calls being recalled ("राय दी थी"), ads, and advice on Nifty, gold or crude.
    - **Company names.** Matched by watchlist spelling, NSE symbol, letters spelled in Hindi ("एनटीपीसी", also with a
      letter left in English: "ओएनgसी"), and by sound against the 751 Nifty Total Market companies in `universe.json`
      (which also gives the sector, and the size by market-cap rank: 1–100 large, 101–250 mid, 251–500 small, the rest
      micro) and the rest of NSE. A match by sound must also sound alike with the vowels in, so "लेके जाएंगे" is no
      longer LIC Housing. Partial names count: a name cut short ("मैक्स हेल्थ"), written as more or fewer words
      ("डीवी लैब", "हेल्थ केयर"), or said by its symbol ("कैम्स"). One word matched only by sound ("लुपिन") is a loose
      match: it counts where a name stands in the sentence ("लुपिन पर खरीदारी की राय"), or when the levels fit.
    - **Garbled names are guessed.** Where no name is recognised, the words beside the phrase are compared with every
      company: initials one letter off ("बीएएल" for BEL), a name one sound off ("Astal"), a longer name with one word
      garbled or cut ("God प्रॉपर्टीज", "Bharat Fort", "टॉरेंट पार"). A guess is counted only when something confirms
      it: the target and stop-loss fit that company's price that day, or it sounds the same and stands where a name
      stands.
    - **Which stock.** The name right before the phrase, else right after it, else the stock the talk is on: the last
      one named, unless the talk has moved on (a new item, the mic handed over, another company or an unrecognised
      English-letter word said since). How far back that may be depends on what confirms it: four minutes when the
      target and stop-loss both fit its price, two and a half with one level that fits, 45 seconds with no levels (90
      when it is the only company named). Levels that fit another company just named go to that one. For an option
      it is the strike that must be near the share price ("1230 का कॉल ऑप्शन" is Nestle's, not Balrampur's).
    - **To check.** A statement whose company was matched loosely, guessed, or named a while before, and not confirmed
      by both levels, is counted but marked "to check" in the table and in its details.
    - **Not counted.** Nothing is dropped silently. Every recommending phrase that was not put to a stock is listed
      under the table with its reason (no company recognised; a company named earlier but the talk had moved on; the
      levels don't fit the last company named; Nifty, a commodity or a fund), a ▶ link, the last company named and
      what the words beside it sound like. "Likely calls" are those said with a target or stop-loss. When a name there
      is spelled a new way, add the spelling to the watchlist and it is counted from then on.
    - **Repeats.** The same advice within three minutes, or read out again later that day, is one statement.
    - **Levels.** A target and stop-loss are attached when they fit the stock's price that day, and the rule-based
      calls found from levels are merged in.
    - **Source.** With "AI", transcripts the AI has read are counted from its calls and the rest by the free reader;
      the line above the table says how many of each. "Built-in rules" uses the free reader throughout.
    - **How good it is.** Against a hand-built database of 8 streams (19–23 Oct 2026) the free reader finds about
      half the buy and sell calls (far fewer of the "hold" opinions), and 19 in 20 statements it shows are on a stock
      that database also has a view on that day (4 in 5 with the same view). That was measured before names were
      matched partially and guessed. On the 28 streams of 26 Oct – 13 Nov 2026 those changes took the count from 1,276
      statements on 331 stocks to 1,767 on 463, and cut the recommending phrases left without a stock from 3,401 to
      1,893 (482 of them about Nifty, commodities or funds). Of the added statements checked by hand, about 4 in 5
      were on the right stock. What is still missed is mostly names garbled beyond recognition and stocks named long
      before the advice; those are in the Not counted list, adding spellings to the watchlist helps, and AI reads more.
  - **Every call**: each call (buy/sell, entry, target, stop-loss, analyst, timestamp), checked against NSE daily
    prices: target hit, stop-loss hit or open, plus 1/5/20-day returns and scorecards by analyst and channel.
    Filter by **Action** and **Analyst** (most calls first, with "(not named)" for calls no one could be tied to), or
    click an analyst's name in the list or the scorecard to see only theirs. One person's spellings are merged
    ("राकेश" and "Rakesh Bansal"); hover a name to see how it was heard. The CSV has both.
  "Analyse missing transcripts" shows the exact token count and estimated cost before anything runs.
- **Analyst report**: pick a year and ISO week (or dates). It downloads missing transcripts, finds each call and
  who made it (the person last handed the mic: "कुणाल जी गुड मॉर्निंग", "… का स्वागत"), checks each call on NSE
  daily prices, and ranks analysts by average return per call (₹10,000 a call; exit at target/stop-loss, else the
  close on day 20). Pre-market calls are priced at the day's open, later ones at the close. Shows a verdict, a mini
  chart per call, and lets you download that week's TXT files. Merge name spellings in `analysts.json`.
- **Track record**: every finished call in the library (not the dates on the other tabs), compared with what the
  market did over the same days and after trading costs, to show whose advice is worth following.
  - **Finished calls only**: target or stop-loss hit, or 20 trading days passed (intraday: that day's close). Calls
    still running are left out, and so are intraday calls made during market hours: with daily prices they would be
    bought and sold at the same close.
  - **Compared with the index for the stock's size**: Nifty 50 (NIFTYBEES) for large caps, Nifty Midcap 150
    (MID150BEES) for mid caps, Nifty Smallcap 250 (HDFCSML250) for the rest, from the same NSE price files. A buy has
    to rise more than the index, a sell to fall more.
  - **After costs**: round-trip STT, stamp duty, fees, GST and slippage; 0.3% for calls held overnight and 0.15% for
    same-day ones by default. Change them to your broker's.
  - **More than luck?** Each person's likely range of average return after costs, from their average and how much
    their calls vary (about 95% sure). "Beats the index" or "Trails the index" when the whole range is above or below
    zero; "Can't tell from luck" otherwise; "Too few calls" under the minimum (20 by default). Ranked by the low end
    of the range, so a long steady record beats a short lucky one. Calls on the same days move together, so this is
    a lower bar, not proof.
  - **Does it last?** Calls are split at the middle date; each person's earlier and later half are shown, and the
    verdict says whether those who beat the index earlier also did later.
  - **Names**: the same person in Hindi and English, or a first name alone, is merged when it sounds the same on the
    same channel, and everyday words read with a name ("बेहद पसंद सुमित") are dropped. Open a row to see the spellings.
  - **Source**: AI readings where the AI has read the stream, the free reader elsewhere. Download the people or every
    call as CSV.
- **AI summaries**: market view, key points, top picks and news for each stream, with timestamp links.
- **Settings**: your Claude API key (stored only in `data/settings.json`), the model, and whether the daily run
  should analyse new transcripts automatically.
- **Daily auto-run**: turns on a Windows scheduled task (Mon–Fri, default 20:30) that runs `run-daily.bat`.
  It collects that day and retries any missing day from the last 10. Logs go to `data/daily.log`.

## Command line
- `node cli.mjs 2026-10-16 [2026-10-20]`: print links only.
- `node daily.mjs`: run the daily collection once.

## Files
`finder.mjs` YouTube search · `subtitles.mjs` caption download · `holidays.mjs` NSE holidays ·
`collector.mjs` find + download + daily job · `analysis.mjs` search, mentions and watchlist suggestions · `phonetic.mjs` sound-alike keys ·
`tally.mjs` stock count (keyword reader, per-stock totals, the Not counted list) · `track.mjs` long-run track record against the index · `names.mjs` company names in captions, partial matches and guesses · `universe.mjs` + `universe.json` the 751 stocks with sector and market cap · `scheduler.mjs` Task Scheduler ·
`server.mjs` + `index.html` web app · `ytbrowser.mjs` the app's YouTube sign-in profile · `members.mjs` runs the Python helper in `members/` (`app/bridge.py` speaks JSON lines;
`app/core/` holds the cookie check, yt-dlp captions, cleanup and Whisper; `members\.venv\Scripts\python -m pytest` runs its 59 tests;
`python -m app.cli -h` is a command-line version).

## Tests
`npx playwright test` runs 95 tests: the core logic (prices, holidays, rule calls, speaker detection, call checking,
search), every tab clicked through in a real browser, 7 for Members-only (its Python helper and sign-in are mocked),
7 for mention accuracy (ads, jingles, repeats, misspellings, sister companies, and the suggestion helpers), 6 for
rule-based calls (real misread statements, options/commodities/promos, and the Needs review list), 19 for the
stock count (company names in captions, which phrases are advice, real statements from saved streams, the per-stock
totals, and the table with its filters, details and CSV downloads), and 14 for names and linking (garbled and
shortened names, guesses, which stock a statement is about, options by strike, and the Not counted list), and 8 for the track record and analysts (the index comparison, costs, the luck test,
earlier and later halves, name merging, the tab, the real library, and the Analyst filter on the Calls tab). They are safe to run any time:
AI analysis, settings, watchlist saves and the Windows task are intercepted, and cost boxes get "Not now".
After a run, `npx playwright show-report test-report` opens the HTML report.
