// Headlines: the rules, with no network and no clock of their own. The reader is server/desk/news.mjs; the panel is in
// src/desk/panels/catalyst-panels.ts. Only the headline, link, time, tickers and source are kept, never the story.
//
// Feeds (each sampled live on 2026-11-13; the samples are in tests/fixtures/news):
//   stn             Stock Trader Network's news feed (JSON): several publishers, tickers given (its X posts are not kept)
//   stocktitan      Stock Titan's feed: press releases, ticker in the link
//   seekingalpha    Seeking Alpha breaking news: ticker in a category tag
//   benzinga        Benzinga's site feed: tickers marked in the story's first lines
//   prnewswire      PR Newswire's feed: press releases, a ticker only when the text spells out "(NASDAQ: ABCD)"
//   financialjuice  FinancialJuice's feed: macro squawk
// A ticker is never guessed from a company's name.
//
// Terms of use, read 2026-11-13. Stock Titan names its RSS feed as an allowed way in; Seeking Alpha's feed says personal,
// non-commercial use; Stock Trader Network allows personal use and says nothing against programs; PR Newswire offers its
// feeds for reader programs. Two are off until Kevin turns them on (`ask`): Benzinga's terms could not be read, and
// FinancialJuice's terms ask for written permission for programs. Each feed is asked once a minute at most.
//
// Alpaca (Kevin, 2026-11-15) is not asked: it sends each headline as it is published, over a connection the desk keeps
// open (server/desk/alpaca-news.mjs). It needs Kevin's own Alpaca keys; its free plan includes news (tested 2026-11-15).
// Alpaca's terms, read 2026-11-15: its content is for personal, non-commercial use and may not be passed on to others.
// So no real Alpaca headline is kept in this repository: the test sample (tests/fixtures/news/alpaca.json) is made up
// in the shape of a real reply. Its headlines make no sound of their own (Kevin, 2026-11-15).

export const NEWS_FEEDS = [
  { id: 'stn', name: 'Stock Trader Network', url: 'https://news.stocktradernetwork.com/api/news-feed/all?limit=80' },
  { id: 'stocktitan', name: 'Stock Titan', url: 'https://www.stocktitan.net/rss' },
  { id: 'seekingalpha', name: 'Seeking Alpha', url: 'https://seekingalpha.com/market_currents.xml' },
  { id: 'benzinga', name: 'Benzinga', url: 'https://www.benzinga.com/feed', ask: 'Off: Benzinga\'s terms of use could not be read (its site refused). Its stories still arrive through Stock Trader Network.' },
  { id: 'prnewswire', name: 'PR Newswire', url: 'https://www.prnewswire.com/rss/news-releases-list.rss' },
  { id: 'financialjuice', name: 'FinancialJuice', url: 'https://www.financialjuice.com/feed.ashx?xy=rss', ask: 'Off: FinancialJuice\'s terms ask for its written permission before a program reads the site, though it links this feed publicly.' },
];

/** The live source beside the asked feeds. */
export const ALPACA_FEED = { id: 'alpaca', name: 'Alpaca (live)' };

/** Index funds: feeds tag general market news with these, so they do not make a headline "about one of Kevin's stocks". */
export const BROAD_FUNDS = ['SPY', 'QQQ', 'IWM', 'DIA', 'VOO', 'VTI'];
/** Whether a story names one of Kevin's stocks (index funds aside). */
export const namesMine = (story, mine) => story.tickers.some(t => mine.has(t) && !BROAD_FUNDS.includes(t));

/** The feeds to ask: every feed with no open question, and those Kevin has switched on. */
export const activeFeeds = (feeds, on = []) => feeds.filter(f => !f.ask || on.includes(f.id));

const NAMED = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };
/** Text out of a feed: CDATA opened, entities decoded (twice-encoded ones too), tags dropped, spaces collapsed. */
export function feedText(s) {
  let t = String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  for (let i = 0; i < 2; i++) t = t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : NAMED[e.toLowerCase()] ?? all);
  return t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
const TICKER = /^[A-Z][A-Z0-9.\-]{0,6}$/;
const tickers = list => [...new Set(list.map(t => String(t || '').trim().toUpperCase()).filter(t => TICKER.test(t)))].slice(0, 8);
/** Tickers a text spells out with a US exchange: "(NASDAQ: ABCD)", "NYSE American: XY". */
export function exchangeTickers(text) {
  return tickers([...String(text || '').matchAll(/\b(?:NASDAQ|Nasdaq|NYSE|NYSE American|NYSE Arca|NYSEAMERICAN|AMEX|OTCQB|OTCQX|OTC|CBOE|Cboe)\s*:\s*([A-Z][A-Z.\-]{0,6})\b/g)].map(m => m[1]));
}
/** Cashtags: "$META". A dollar amount ("$5") is not one. */
export const cashtags = text => tickers([...String(text || '').matchAll(/\$([A-Z]{1,6})\b/g)].map(m => m[1]));

/** The items of an RSS feed, each as its raw block and a field reader. */
function rssItems(xml) {
  return String(xml || '').split(/<item[\s>]/).slice(1).map(raw => {
    const block = raw.split('</item>')[0];
    return { block, raw: tag => (block.match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>')) || [])[1] ?? '', get(tag) { return feedText(this.raw(tag)); } };
  });
}
const item = (feed, name, title, url, at, list, more = {}) => title && url && Number.isFinite(at) ? { feed, name, title, url, at, tickers: tickers(list), press: false, macro: false, ...more } : null;

/** One feed's reply as headlines. A reply that is not the feed gives null (the reader marks the source, keeps the old items). */
export function parseFeed(id, body) {
  const text = String(body || '');
  if (id === 'stn') {
    let j; try { j = JSON.parse(text); } catch { return null; } if (!Array.isArray(j?.items)) return null;
    // Its X posts are left out (Kevin, 2026-11-15): the feed picks those accounts, not Kevin.
    return j.items.filter(x => !x.xUsername).map(x => item('stn', x.source === 'STN' ? 'Stock Trader Network' : String(x.source || 'Stock Trader Network'),
      feedText(x.title), String(x.url || ''), Date.parse(x.publishedAt), String(x.ticker || '').split(',').filter(t => t.trim() !== 'MKT'))).filter(Boolean);
  }
  if (!/<rss[\s>]/.test(text)) return null;
  const items = rssItems(text), at = it => Date.parse(it.get('pubDate'));
  if (id === 'stocktitan') return items.map(it => { const link = it.get('link'); return item(id, 'Stock Titan', it.get('title').replace(/\s*\|\s*[A-Z.\-]+ Stock News$/, ''), link, at(it), [(/\/news\/([A-Z][A-Z0-9.\-]*)\//.exec(link) || [])[1]], { press: true }); }).filter(Boolean);
  if (id === 'seekingalpha') return items.map(it => item(id, 'Seeking Alpha', it.get('title'), it.get('link'), at(it), [...it.block.matchAll(/<category domain="[^"]*\/symbol\/([^"]+)"/g)].map(m => m[1]))).filter(Boolean);
  if (id === 'benzinga') return items.map(it => { // the tickers the story marks in its first two paragraphs
    const html = it.raw('description').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#34;|&quot;/g, '"'), top = html.split('</p>').slice(0, 2).join(' ');
    return item(id, 'Benzinga', it.get('title'), it.get('link'), at(it), [...top.matchAll(/data-ticker="([^"]+)"/g)].map(m => m[1]));
  }).filter(Boolean);
  if (id === 'prnewswire') return items.map(it => { const title = it.get('title'); return item(id, 'PR Newswire', title, it.get('link'), at(it), exchangeTickers(title + ' ' + it.get('description')), { press: true }); }).filter(Boolean);
  if (id === 'financialjuice') return items.map(it => { const title = it.get('title').replace(/^FinancialJuice:\s*/, ''); return item(id, 'FinancialJuice', title, it.get('link'), at(it), cashtags(title), { macro: true }); }).filter(Boolean);
  return null;
}

const TRACKING = /^(utm_|fbclid$|gclid$|ref$|source$|mc_)/i;
/**
 * Alpaca's headlines (a past-headlines reply's `news` list, or live messages) as headlines. The publisher is named
 * with "via Alpaca". Some of its links tell stories apart only by what follows the "?", so those keep it in their key.
 */
export function alpacaItems(list) {
  return (Array.isArray(list) ? list : []).map(x => {
    const url = String(x?.url || ''); if (!/^https?:\/\//i.test(url)) return null;
    const source = String(x.source || '').trim().slice(0, 40), name = (source ? (source.toLowerCase() === 'benzinga' ? 'Benzinga' : source) + ' via ' : '') + 'Alpaca';
    const it = item('alpaca', name, feedText(x.headline), url, Date.parse(x.created_at), Array.isArray(x.symbols) ? x.symbols : []); if (!it) return null;
    let query = ''; try { query = [...new URL(url).searchParams].filter(([k]) => !TRACKING.test(k)).map(([k, v]) => k + '=' + v).join('&'); } catch { /* the key stays the plain link */ }
    return query ? { ...it, key: urlKey(url) + '?' + query.toLowerCase() } : it;
  }).filter(Boolean);
}

/** A link without its tracking tail, as the key for "the same story". */
export function urlKey(url) { try { const u = new URL(url); return (u.host.replace(/^www\./, '') + u.pathname.replace(/\/$/, '')).toLowerCase(); } catch { return String(url || '').toLowerCase(); } }
/** A headline as a key: letters and digits only. Short headlines are not matched this way (too easy to collide). */
export function titleKey(title) { const k = String(title || '').toLowerCase().replace(/\$[a-z]+/g, '').replace(/\(corrected\)|\(updated\)/g, '').replace(/[^a-z0-9]+/g, ''); return k.length >= 30 ? k : ''; }

/**
 * Add headlines to the store ({ byUrl, byTitle } maps of the same story objects). The same story from several feeds is
 * one line: the earliest time, every source named, the tickers together. Returns the stories that were new.
 */
export function mergeNews(store, items, seen, live) {
  const fresh = [];
  for (const it of items) {
    const u = it.key || urlKey(it.url), t = titleKey(it.title), cur = store.byUrl.get(u) || (t ? store.byTitle.get(t) : undefined);
    if (cur) {
      if (!cur.sources.includes(it.name)) { cur.sources.push(it.name); store.changed = true; }
      if (!cur.feeds.includes(it.feed)) cur.feeds.push(it.feed);
      const more = tickers([...cur.tickers, ...it.tickers]); if (more.length !== cur.tickers.length) { cur.tickers = more; store.changed = true; }
      if (it.at < cur.at) { cur.at = it.at; store.changed = true; }
      if (it.press && !cur.press) { cur.press = true; store.changed = true; }
      cur.macro = cur.macro && it.macro;
      store.byUrl.set(u, cur); if (t) store.byTitle.set(t, cur);
      continue;
    }
    const story = { id: u, title: it.title, url: it.url, at: it.at, seen, live, tickers: it.tickers, press: it.press, macro: it.macro, sources: [it.name], feeds: [it.feed] };
    store.byUrl.set(u, story); if (t) store.byTitle.set(t, story); store.changed = true; fresh.push(story);
  }
  return fresh;
}
export const newsStore = () => ({ byUrl: new Map(), byTitle: new Map(), changed: false });
/** Every story once, newest first. */
export const stories = store => [...new Set(store.byUrl.values())].sort((a, b) => b.at - a.at);
/** Drop stories older than `before`. */
export function pruneNews(store, before) {
  for (const m of [store.byUrl, store.byTitle]) for (const [k, s] of m) if (s.at < before) m.delete(k);
}
