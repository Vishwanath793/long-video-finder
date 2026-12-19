// The stock universe: the Nifty Total Market companies with their industry and market cap (universe.json).
// Used for the sector and size shown next to a stock, and as the list of names the stock count listens for.
import { readFile } from 'node:fs/promises';

const FILE = new URL('./universe.json', import.meta.url);

// Size by market-cap rank, as the Nifty indices split it: 1–100 large, 101–250 mid, 251–500 small, the rest micro.
export const capOf = rank => rank == null ? '' : rank <= 100 ? 'Large' : rank <= 250 ? 'Mid' : rank <= 500 ? 'Small' : 'Micro';

let cache = null;
// { list: [{ symbol, name, industry, mcap (₹ crore or null), rank, cap }], bySymbol }
export async function loadUniverse() {
  if (cache) return cache;
  const list = JSON.parse(await readFile(FILE, 'utf8'));
  for (const s of list) { s.rank = null; s.cap = ''; }
  list.filter(s => s.mcap).sort((a, b) => b.mcap - a.mcap).forEach((s, i) => { s.rank = i + 1; s.cap = capOf(i + 1); });
  return (cache = { list, bySymbol: new Map(list.map(s => [s.symbol, s])) });
}
