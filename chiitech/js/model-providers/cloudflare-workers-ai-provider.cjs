/**
 * Cloudflare Workers AI provider adapter (Stage 5).
 * Server-side adapter for env.AI.run binding. No ChiiTech auth/DB/quota/prompt logic.
 * Remote hosted provider (not local).
 */
function createCloudflareWorkersAIProvider(config = {}) {
  if (!config || typeof config !== 'object') throw new Error('CloudflareWorkersAIProvider config required');
  const id = config.id || 'cloudflare-workers-ai';
  const env = config.env || config.binding || null; // expects { run(model, input) }
  const run = config.run || (env && typeof env.run === 'function' ? env.run.bind(env) : null);
  if (typeof run !== 'function') throw new Error('CloudflareWorkersAIProvider requires config.run or config.env.AI.run/env.run');
  const locality = 'remote'; // Cloudflare Workers AI is remote hosted
  const capabilities = Array.isArray(config.capabilities) ? [...config.capabilities] : ['chat', 'analysis', 'reasoning', 'extraction', 'conversation'];
  const defaultModel = config.model || config.defaultModel || null;

  function extractText(out) {
    return String(out?.response || out?.result?.response || out?.choices?.[0]?.message?.content || '').trim();
  }

  async function generate(request, ctx = {}) {
    const model = request.model || defaultModel;
    if (!model) { const e = new Error('CloudflareWorkersAIProvider requires a model'); e.code = 'INVALID_REQUEST'; e.retryable = false; throw e; }
    const messages = Array.isArray(request.messages) ? request.messages : (request.prompt ? [{ role: 'user', content: String(request.prompt) }] : []);
    const input = {
      messages,
      max_tokens: request.maxTokens || 650,
      temperature: request.temperature ?? 0.25,
    };
    // Abort/timeout handled by gateway; also respect signal if caller wants.
    if (ctx.signal && ctx.signal.aborted) { const e = new Error('Aborted'); e.code = 'ABORTED'; e.retryable = false; throw e; }
    let out;
    try {
      out = await run(model, input);
    } catch (e) {
      const msg = String(e && e.message || e);
      const err = new Error('Cloudflare Workers AI error: ' + msg);
      err.code = /429|rate.?limit|capacity|neurons/i.test(msg) ? 'RATE_LIMITED' : 'PROVIDER_ERROR';
      err.retryable = /429|rate.?limit|capacity|neurons|temporar|timeout/i.test(msg);
      err.details = { message: msg };
      throw err;
    }
    const text = extractText(out);
    if (!text) { const e = new Error('Cloudflare Workers AI returned empty response'); e.code = 'PROVIDER_ERROR'; e.retryable = true; throw e; }
    return {
      ok: true,
      text,
      provider: id,
      model,
      finishReason: out?.finish_reason || 'stop',
      usage: { available: false }, // CF neuron usage is not exposed consistently; do not invent
      warnings: [],
    };
  }

  return { id, locality, capabilities, generate };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createCloudflareWorkersAIProvider };
if (typeof window !== 'undefined') window.CloudflareWorkersAIModelProvider = { createCloudflareWorkersAIProvider };
