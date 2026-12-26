/**
 * Mock model provider (Stage 5) - deterministic, no network, no paid services.
 */
function createMockProvider(config = {}) {
  const id = config.id || 'mock';
  const locality = config.locality || 'local';
  const capabilities = Array.isArray(config.capabilities) ? [...config.capabilities] : ['*'];
  const responses = Array.isArray(config.responses) ? [...config.responses] : null;
  let callCount = 0;
  const calls = [];

  async function generate(request, ctx = {}) {
    callCount++;
    calls.push({ request: JSON.parse(JSON.stringify(request)), at: new Date().toISOString() });
    if (config.latencyMs) await new Promise(r => setTimeout(r, config.latencyMs));
    if (ctx.signal && ctx.signal.aborted) {
      const e = new Error('Aborted'); e.code = 'ABORTED'; e.retryable = false; throw e;
    }
    if (typeof config.failFor === 'function' && config.failFor(request)) {
      const e = new Error(config.failureMessage || 'Mock provider failure'); e.code = config.failureCode || 'PROVIDER_ERROR'; e.retryable = !!config.retryable; e.details = config.failureDetails || null; throw e;
    }
    if (config.failTimes && callCount <= config.failTimes) {
      const e = new Error(config.failureMessage || 'Mock transient failure'); e.code = config.failureCode || 'TEMPORARY_ERROR'; e.retryable = config.retryable !== false; throw e;
    }
    if (config.timeout) {
      await new Promise((_, reject) => setTimeout(() => { const e = new Error('Mock timeout'); e.code = 'TIMEOUT'; e.retryable = true; reject(e); }, config.timeoutMs || 50));
    }
    const text = typeof config.responseText === 'function' ? config.responseText(request, callCount)
      : (responses ? (responses[(callCount - 1) % responses.length]) : (config.responseText || `mock:${request.task || 'task'}:${(request.prompt || (request.messages||[]).map(m=>m.content).join(' ')).slice(0, 80)}`));
    return {
      ok: true,
      text: String(text),
      provider: id,
      model: request.model || 'mock-model',
      finishReason: 'stop',
      usage: config.usage !== undefined ? config.usage : { available: true, inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      warnings: config.warnings || [],
    };
  }

  return { id, locality, capabilities, generate, _calls: calls, getCallCount: () => callCount };
}

if (typeof module !== 'undefined' && module.exports) export { createMockModelProvider };
export default { createMockModelProvider };
if (typeof window !== 'undefined') window.MockModelProvider = { createMockProvider };
