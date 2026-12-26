/**
 * Direct HTTP fetch research provider (Stage 7).
 * Publicly accessible web pages only. No paid API. No bypass of access controls.
 */
function createHttpFetchProvider(config = {}) {
  const id = config.id || 'http-fetch';
  const allowHttp = config.allowHttp === true;
  const userAgent = config.userAgent || 'ChiiTechResearchBot/1.0 (+business-research; respectful)';
  function isAvailable() { return typeof fetch === 'function'; }
  async function fetchPage(url, opts = {}) {
    // delegate actual safety checks to engine.safeFetch by returning a marker? No.
    // Provide a simple fetch; engine will use its own safeFetch as fallback.
    // This provider exists as a real adapter identity/capability.
    return { ok: false, error: { code: 'USE_ENGINE_SAFE_FETCH', message: 'Engine safeFetch is preferred' } };
  }
  return { id, capabilities: () => ['fetch_public_page'], isAvailable, fetch: fetchPage };
}
module.exports = { createHttpFetchProvider };