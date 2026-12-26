/**
 * DuckDuckGo HTML search provider (Stage 7.1).
 * $0, no API key, no install. Uses public HTML endpoint; parse-only, respectful.
 * Limitations: automated use may be rate-limited/blocked; ToS should be reviewed for production.
 * Not a permanent exclusive dependency - injectable/configurable like other providers.
 */
function sleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
function decodeDdgUrl(href){
  try {
    const s = String(href||'');
    const m = s.match(/[?&]uddg=([^&]+)/);
    if (m) return decodeURIComponent(m[1]);
    if (s.startsWith('//')) return 'https:' + s;
    if (s.startsWith('http://') || s.startsWith('https://')) return s;
    return null;
  } catch { return null; }
}
function stripTags(html=''){
  return String(html).replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
}
function parseResults(html='', maxResults=5){
  const out = [];
  // Match result blocks
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
  let m;
  while ((m = re.exec(html)) && out.length < maxResults) {
    const url = decodeDdgUrl(m[1]);
    const title = stripTags(m[2]).slice(0,200);
    const snippet = stripTags(m[3] || m[4] || '').slice(0,500);
    if (!url || !/^https?:\/\//i.test(url)) continue;
    let publisher = null; try { publisher = new URL(url).hostname; } catch {}
    out.push({ title: title || null, url, snippet: snippet || null, publisher, publishedDate: null, sourceType: 'search_result' });
  }
  // fallback: looser pattern
  if (out.length === 0) {
    const re2 = /<h2[^>]*class="[^"]*result__title[^"]*"[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = re2.exec(html)) && out.length < maxResults) {
      const url = decodeDdgUrl(m[1]); const title = stripTags(m[2]).slice(0,200);
      if (!url || !/^https?:\/\//i.test(url)) continue;
      let publisher=null; try{publisher=new URL(url).hostname;}catch{}
      out.push({ title:title||null, url, snippet:null, publisher, publishedDate:null, sourceType:'search_result' });
    }
  }
  return out;
}

function createDuckDuckGoProvider(config = {}) {
  const id = config.id || 'duckduckgo-html';
  const baseUrl = String(config.baseUrl || 'https://html.duckduckgo.com/html/').trim();
  const timeoutMs = Math.min(30000, Math.max(1000, Number(config.timeoutMs || 12000)));
  const minIntervalMs = Math.max(0, Number(config.minIntervalMs || 1500));
  const maxRetries = Math.min(2, Math.max(0, Number(config.maxRetries || 1)));
  const userAgent = config.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  let lastAt = 0;
  let queue = Promise.resolve();

  function isAvailable() { return !!baseUrl && typeof fetch === 'function'; }
  async function rateLimit() {
    const now = Date.now();
    const wait = Math.max(0, (lastAt + minIntervalMs) - now);
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
  }
  async function doFetch(url, opts) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { try { controller && controller.abort(); } catch {} }, opts.timeoutMs || timeoutMs);
    try {
      const res = await fetch(url, { method:'GET', redirect:'follow', headers:{ 'accept':'text/html,application/xhtml+xml', 'user-agent': userAgent, 'accept-language':'en-US,en;q=0.9' }, signal: controller ? controller.signal : undefined });
      clearTimeout(timer);
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (e) { clearTimeout(timer); throw e; }
  }
  async function search(req = {}, opts = {}) {
    if (!baseUrl) throw new Error('DuckDuckGo baseUrl not configured');
    const q = String(req.query || req.objective || '').trim();
    if (!q) throw new Error('query required');
    const maxResults = Math.min(20, Math.max(1, Number(req.maxResults || 5)));
    const page = Math.max(1, Number(req.page || 1));
    const sOffset = (page - 1) * 30; // DDG uses s offset
    const u = new URL(baseUrl);
    u.searchParams.set('q', q);
    if (sOffset > 0) u.searchParams.set('s', String(sOffset));

    const run = async () => {
      let lastErr = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          await rateLimit();
          const r = await doFetch(u.toString(), { timeoutMs: opts.timeoutMs || timeoutMs });
          if (r.status === 202 || r.status === 429 || r.status === 403) {
            lastErr = new Error(`DuckDuckGo blocked/rate-limited (HTTP ${r.status})`);
            if (attempt < maxRetries) { await sleep(800 * (attempt + 1)); continue; }
            throw lastErr;
          }
          if (!r.ok) throw new Error(`DuckDuckGo HTTP ${r.status}`);
          const text = r.text || '';
          if (/anomaly-modal|captcha|unusual traffic/i.test(text) && !/result__a/.test(text)) {
            throw new Error('DuckDuckGo returned anti-bot/captcha page');
          }
          const results = parseResults(text, maxResults);
          return { results, meta: { provider: id, page, query: q, totalReturned: results.length } };
        } catch (e) {
          lastErr = e;
          const msg = String(e && e.message || e).toLowerCase();
          const retryable = msg.includes('timeout') || msg.includes('abort') || msg.includes('network') || msg.includes('econn') || msg.includes('429');
          if (attempt < maxRetries && retryable) { await sleep(500 * (attempt + 1)); continue; }
          throw e;
        }
      }
      throw lastErr || new Error('DuckDuckGo search failed');
    };
    // serialize to respect rate limit
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  return { id, capabilities: () => ['search'], isAvailable, search, config: { baseUrl, timeoutMs, minIntervalMs, maxRetries } };
}

export { createDuckDuckGoProvider, parseResults, decodeDdgUrl };
export default { createDuckDuckGoProvider, parseResults, decodeDdgUrl };
