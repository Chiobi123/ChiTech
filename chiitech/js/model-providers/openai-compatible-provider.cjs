/**
 * OpenAI-compatible model provider adapter (Stage 5).
 * Works with local or remote OpenAI-compatible chat-completions endpoints when configured.
 * No assumptions about installed services/models. No downloads. No secrets embedded.
 */
function createOpenAICompatibleProvider(config = {}) {
  if (!config || typeof config !== 'object') throw new Error('OpenAICompatibleProvider config required');
  const id = config.id || 'openai-compatible';
  const baseUrl = String(config.baseUrl || '').replace(/\/$/, '');
  if (!baseUrl) throw new Error('OpenAICompatibleProvider requires config.baseUrl');
  // Locality must be explicit; default remote for safety (remote endpoints must NOT be treated as local by API shape alone).
  const locality = config.locality === 'local' ? 'local' : (config.locality === 'remote' ? 'remote' : (config.locality === 'hybrid' ? 'hybrid' : 'remote'));
  const capabilities = Array.isArray(config.capabilities) ? [...config.capabilities] : ['chat', 'analysis', 'reasoning', 'extraction', 'conversation'];
  const defaultModel = config.model || config.defaultModel || null;
  const apiKey = config.apiKey || null; // optional; injected server-side
  const defaultHeaders = (config.headers && typeof config.headers === 'object') ? config.headers : {};

  function classify(status, bodyText) {
    if (status === 401 || status === 403) return { code: 'AUTH_ERROR', retryable: false };
    if (status === 404) return { code: 'MODEL_NOT_FOUND', retryable: false };
    if (status === 408) return { code: 'TIMEOUT', retryable: true };
    if (status === 429) return { code: 'RATE_LIMITED', retryable: true };
    if (status >= 500) return { code: 'PROVIDER_UNAVAILABLE', retryable: true };
    if (/context|too many tokens|token limit/i.test(bodyText || '')) return { code: 'CONTEXT_LIMIT', retryable: false };
    return { code: 'PROVIDER_ERROR', retryable: false };
  }

  async function generate(request, ctx = {}) {
    const model = request.model || defaultModel;
    if (!model) { const e = new Error('OpenAI-compatible provider requires a model'); e.code = 'INVALID_REQUEST'; e.retryable = false; throw e; }
    const messages = Array.isArray(request.messages) ? request.messages : (request.prompt ? [{ role: 'user', content: String(request.prompt) }] : []);
    const body = {
      model,
      messages,
      temperature: request.temperature ?? 0.25,
      ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
      ...(config.extraBody && typeof config.extraBody === 'object' ? config.extraBody : {}),
    };
    const headers = { 'content-type': 'application/json', ...defaultHeaders };
    if (apiKey) headers['authorization'] = `Bearer ${apiKey}`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = Number.isFinite(ctx.timeoutMs) ? ctx.timeoutMs : (Number.isFinite(config.timeoutMs) ? config.timeoutMs : 30000);
    let timer = null;
    const onAbort = () => { try { if (controller) controller.abort(); } catch (_) {} };
    if (ctx.signal) {
      if (ctx.signal.aborted) onAbort();
      else try { ctx.signal.addEventListener('abort', onAbort, { once: true }); } catch (_) {}
    }
    timer = setTimeout(() => { onAbort(); }, Math.max(1, timeoutMs));
    let res;
    try {
      res = await fetch(baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal: controller ? controller.signal : undefined });
    } catch (e) {
      clearTimeout(timer);
      const err = new Error('OpenAI-compatible request failed: ' + String(e && e.message || e));
      err.code = (e && e.name === 'AbortError') ? 'TIMEOUT' : 'NETWORK_ERROR';
      err.retryable = true;
      throw err;
    }
    clearTimeout(timer);
    const rawText = await res.text();
    let data = null;
    try { data = JSON.parse(rawText); } catch (_) {}
    if (!res.ok) {
      const cls = classify(res.status, rawText);
      const err = new Error('OpenAI-compatible provider error: ' + res.status);
      err.code = cls.code; err.retryable = cls.retryable; err.details = { status: res.status, body: data || rawText.slice(0, 500) };
      throw err;
    }
    const choice = data && data.choices && data.choices[0];
    const text = choice && choice.message ? String(choice.message.content || '') : (data && typeof data.response === 'string' ? data.response : '');
    return {
      ok: true,
      text,
      provider: id,
      model: (data && data.model) ? data.model : model,
      finishReason: choice && choice.finish_reason ? choice.finish_reason : 'stop',
      usage: {
        available: !!(data && data.usage),
        inputTokens: data && data.usage ? data.usage.prompt_tokens : undefined,
        outputTokens: data && data.usage ? data.usage.completion_tokens : undefined,
        totalTokens: data && data.usage ? data.usage.total_tokens : undefined,
      },
      warnings: [],
    };
  }

  return { id, locality, capabilities, generate, getConfig: () => ({ id, baseUrl, locality, defaultModel, hasApiKey: !!apiKey }) };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createOpenAICompatibleProvider };
if (typeof window !== 'undefined') window.OpenAICompatibleModelProvider = { createOpenAICompatibleProvider };
