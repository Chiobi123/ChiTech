/**
 * SearXNG-compatible search provider adapter (Stage 7).
 * Free/open-source self-hosted search service. No paid API. No key required by default.
 * Only used when configured with a permitted base URL.
 */
function createSearxngProvider(config = {}) {
  const id = config.id || 'searxng';
  const baseUrl = config.baseUrl ? String(config.baseUrl).replace(/\/$/, '') : null;
  const timeoutMs = Number(config.timeoutMs || 10000);
  function isAvailable() { return !!baseUrl && typeof fetch === 'function'; }
  async function search(req = {}, opts = {}) {
    if (!baseUrl) throw new Error('SearXNG baseUrl not configured');
    const q = String(req.query || req.objective || '').trim();
    if (!q) throw new Error('query required');
    const url = new URL(baseUrl + '/search');
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'json');
    if (req.maxResults) url.searchParams.set('pageno', '1');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { try { controller && controller.abort(); } catch {} }, opts.timeoutMs || timeoutMs);
    try {
      const res = await fetch(url.toString(), { method: 'GET', headers: { 'accept': 'application/json' }, signal: controller ? controller.signal : undefined });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
      const data = await res.json();
      const results = Array.isArray(data.results) ? data.results : [];
      return { results: results.slice(0, req.maxResults || 5).map(r => ({ title: r.title || null, url: r.url || r.link || null, snippet: r.content || r.snippet || null, publisher: r.engine || null, publishedDate: r.publishedDate || null, sourceType: 'search_result' })) };
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  }
  return { id, capabilities: () => ['search'], isAvailable, search };
}
module.exports = { createSearxngProvider };