/**
 * SearXNG-compatible search provider adapter (Stage 7.1).
 * Free/open-source self-hosted search service. No paid API. No key required by default.
 * Configure with a permitted self-hosted base URL (recommended). Public instances may be rate-limited/blocked.
 */
function sleep(ms){ return new Promise(r=>setTimeout(r, ms)); }
function createSearxngProvider(config = {}) {
  const id = config.id || 'searxng';
  const baseUrl = config.baseUrl ? String(config.baseUrl).replace(/\/$/, '') : null;
  const timeoutMs = Math.min(30000, Math.max(1000, Number(config.timeoutMs || 10000)));
  const minIntervalMs = Math.max(0, Number(config.minIntervalMs || 1000));
  const maxRetries = Math.min(2, Math.max(0, Number(config.maxRetries || 1)));
  const userAgent = config.userAgent || 'ChiiTechResearchBot/1.0 (+business-research; respectful)';
  let lastAt = 0; let queue = Promise.resolve();
  function isAvailable() { return !!baseUrl && typeof fetch === 'function'; }
  async function rateLimit(){ const now=Date.now(); const wait=Math.max(0,(lastAt+minIntervalMs)-now); if(wait>0) await sleep(wait); lastAt=Date.now(); }
  async function search(req = {}, opts = {}) {
    if (!baseUrl) throw new Error('SearXNG baseUrl not configured');
    const q = String(req.query || req.objective || '').trim();
    if (!q) throw new Error('query required');
    const maxResults = Math.min(50, Math.max(1, Number(req.maxResults || 5)));
    const page = Math.max(1, Number(req.page || 1));
    const url = new URL(baseUrl + '/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'json');
    url.searchParams.set('pageno', String(page));
    if (req.language) url.searchParams.set('language', String(req.language));
    if (req.safesearch !== undefined) url.searchParams.set('safesearch', String(req.safesearch));
    const run = async () => {
      let lastErr = null;
      for (let attempt=0; attempt<=maxRetries; attempt++) {
        try {
          await rateLimit();
          const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = setTimeout(() => { try { controller && controller.abort(); } catch {} }, opts.timeoutMs || timeoutMs);
          const res = await fetch(url.toString(), { method: 'GET', headers: { 'accept': 'application/json', 'user-agent': userAgent }, signal: controller ? controller.signal : undefined });
          clearTimeout(timer);
          const bodyText = await res.text();
          if (!res.ok) {
            lastErr = new Error(`SearXNG HTTP ${res.status}`);
            if ((res.status===429 || res.status>=500) && attempt < maxRetries) { await sleep(800*(attempt+1)); continue; }
            throw lastErr;
          }
          let data;
          try { data = JSON.parse(bodyText); } catch { throw new Error('SearXNG returned non-JSON response (possibly blocked)'); }
          const results = Array.isArray(data.results) ? data.results : [];
          return { results: results.slice(0, maxResults).map(r => ({ title: r.title || null, url: r.url || r.link || null, snippet: r.content || r.snippet || null, publisher: r.engine || (r.parsed_url && r.parsed_url[1]) || null, publishedDate: r.publishedDate || null, score: r.score || null, category: r.category || null, sourceType: 'search_result' })), meta:{ provider:id, page, query:q, totalReturned: Math.min(results.length, maxResults), numberOfResults: data.number_of_results || null } };
        } catch (e) {
          lastErr = e;
          const msg = String(e && e.message || e).toLowerCase();
          const retryable = msg.includes('timeout') || msg.includes('abort') || msg.includes('network') || msg.includes('econn');
          if (attempt < maxRetries && retryable) { await sleep(500*(attempt+1)); continue; }
          throw e;
        }
      }
      throw lastErr || new Error('SearXNG search failed');
    };
    const p = queue.then(run, run); queue = p.catch(()=>{}); return p;
  }
  return { id, capabilities: () => ['search'], isAvailable, search, config: { baseUrl, timeoutMs, minIntervalMs, maxRetries } };
}
export { createSearxngProvider };
export default { createSearxngProvider };
