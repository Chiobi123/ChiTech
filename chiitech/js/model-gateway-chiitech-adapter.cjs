/**
 * ChiiTech adapter boundary for Model Gateway (Stage 5).
 * -----------------------------------------------------
 * Keeps ChiiTech-specific concerns OUT of the gateway core.
 * This module does NOT import Supabase, auth, routes, DB, or frontend globals.
 * Callers pass already-resolved tenant/auth/quota/context data.
 */

function buildChiiTechGatewayRequest(input = {}) {
  const {
    tenantId, // required (company/workspace id)
    task = 'chat',
    prompt,
    messages,
    capability,
    privacy = 'remote_allowed',
    maxTokens,
    temperature,
    metadata = {},
  } = input;
  if (!tenantId || typeof tenantId !== 'string') throw new Error('tenantId is required');
  const req = {
    task,
    tenantId,
    capability: capability || task,
    privacy,
    metadata: { ...metadata, source: 'chiitech' },
  };
  if (Array.isArray(messages)) req.messages = messages;
  if (typeof prompt === 'string') req.prompt = prompt;
  if (maxTokens !== undefined) req.maxTokens = maxTokens;
  if (temperature !== undefined) req.temperature = temperature;
  return req;
}

/**
 * Creates a beforeGenerate hook that delegates to a caller-provided quota/budget checker.
 * The checker may call Supabase RPC /reserve_ai_quota etc. outside core.
 * checker({request, traceId, privacy}) -> { allowed: boolean, reason?, details? }
 */
function createQuotaBudgetHook(checker) {
  if (typeof checker !== 'function') throw new Error('checker function required');
  return async (ctx) => {
    const r = await checker(ctx);
    if (!r || r.allowed === true) return { allowed: true };
    return { allowed: false, reason: r.reason || 'Quota/budget denied', details: r.details || null };
  };
}

/**
 * Maps gateway result to a ChiiTech-safe response shape (no internal secrets).
 */
function mapGatewayResultToChiiTech(result) {
  if (!result) return { ok: false, error: 'Empty gateway result' };
  if (result.ok) {
    return {
      answer: result.text,
      model: result.model,
      provider: result.provider,
      traceId: result.traceId,
      usage: result.usage || { available: false },
      warnings: result.warnings || [],
    };
  }
  return {
    error: result.message || 'AI request failed',
    code: result.code || 'PROVIDER_ERROR',
    retryable: !!result.retryable,
    traceId: result.traceId || null,
  };
}

module.exports = { buildChiiTechGatewayRequest, createQuotaBudgetHook, mapGatewayResultToChiiTech };
