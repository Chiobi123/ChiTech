/**
 * Independent AI Model Gateway (Stage 5 core)
 * -------------------------------------------
 * No ChiiTech auth/DB/routes/frontend/globals. No provider lock-in. No paid deps.
 * Providers are injected adapters with a stable generate() interface.
 */
const GATEWAY_VERSION = '1.0.0';

const PRIVACY = Object.freeze({ LOCAL_ONLY: 'local_only', REMOTE_ALLOWED: 'remote_allowed' });
const ERR = Object.freeze({
  INVALID_CONFIG: 'INVALID_CONFIG',
  INVALID_REQUEST: 'INVALID_REQUEST',
  PROVIDER_NOT_FOUND: 'PROVIDER_NOT_FOUND',
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  NO_ELIGIBLE_MODEL: 'NO_ELIGIBLE_MODEL',
  DUPLICATE_PROVIDER: 'DUPLICATE_PROVIDER',
  DUPLICATE_MODEL: 'DUPLICATE_MODEL',
  PRIVACY_BLOCKED: 'PRIVACY_BLOCKED',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  TIMEOUT: 'TIMEOUT',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
});

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isNonEmptyStr(v) { return typeof v === 'string' && v.trim().length > 0; }
function nowIso() { return new Date().toISOString(); }
function mkTraceId() { return 'gw_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); }
function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function gatewayError(code, message, opts = {}) {
  return { ok: false, code, message, retryable: !!opts.retryable, provider: opts.provider || null, model: opts.model || null, details: opts.details || null, traceId: opts.traceId || null };
}

function validateProvider(p) {
  const errors = [];
  if (!isObj(p)) return ['provider must be an object'];
  if (!isNonEmptyStr(p.id)) errors.push('provider.id is required');
  if (typeof p.generate !== 'function') errors.push('provider.generate must be a function');
  if (p.capabilities !== undefined && !Array.isArray(p.capabilities)) errors.push('provider.capabilities must be an array when provided');
  if (p.locality !== undefined && !['local', 'remote', 'hybrid', 'unknown'].includes(p.locality)) errors.push('provider.locality must be local|remote|hybrid|unknown');
  return errors;
}

function validateModel(m) {
  const errors = [];
  if (!isObj(m)) return ['model must be an object'];
  if (!isNonEmptyStr(m.id)) errors.push('model.id is required');
  if (!isNonEmptyStr(m.providerId)) errors.push('model.providerId is required');
  if (m.capabilities !== undefined && !Array.isArray(m.capabilities)) errors.push('model.capabilities must be an array when provided');
  if (m.enabled !== undefined && typeof m.enabled !== 'boolean') errors.push('model.enabled must be boolean when provided');
  if (m.contextWindow !== undefined && (!Number.isFinite(m.contextWindow) || m.contextWindow <= 0)) errors.push('model.contextWindow must be positive number');
  if (m.maxOutputTokens !== undefined && (!Number.isFinite(m.maxOutputTokens) || m.maxOutputTokens <= 0)) errors.push('model.maxOutputTokens must be positive number');
  return errors;
}

function normalizeUsage(usage) {
  if (!isObj(usage)) return { available: false };
  const out = { available: true };
  for (const k of ['inputTokens', 'outputTokens', 'totalTokens', 'estimatedNeurons', 'latencyMs']) {
    if (usage[k] !== undefined) {
      const n = Number(usage[k]);
      if (Number.isFinite(n) && n >= 0) out[k] = n;
    }
  }
  // cost is never invented
  if (usage.cost !== undefined) out.cost = usage.cost; // caller-provided only
  if (usage.currency !== undefined) out.currency = usage.currency;
  return out;
}

function validateRequest(req) {
  const errors = [];
  if (!isObj(req)) return { valid: false, errors: ['request must be an object'] };
  if (!isNonEmptyStr(req.task)) errors.push('request.task is required');
  if (!isNonEmptyStr(req.tenantId)) errors.push('request.tenantId is required');
  const hasMessages = Array.isArray(req.messages) && req.messages.length > 0;
  const hasPrompt = isNonEmptyStr(req.prompt);
  if (!hasMessages && !hasPrompt) errors.push('request.messages or request.prompt is required');
  if (hasMessages) {
    req.messages.forEach((m, i) => {
      if (!isObj(m) || !isNonEmptyStr(m.role) || !isNonEmptyStr(m.content)) errors.push(`request.messages[${i}] must have role and content`);
    });
  }
  if (req.privacy !== undefined && !Object.values(PRIVACY).includes(req.privacy)) errors.push('request.privacy must be local_only|remote_allowed');
  if (req.maxTokens !== undefined && (!Number.isFinite(Number(req.maxTokens)) || Number(req.maxTokens) <= 0)) errors.push('request.maxTokens must be a positive number');
  if (req.temperature !== undefined && (!Number.isFinite(Number(req.temperature)) || Number(req.temperature) < 0 || Number(req.temperature) > 2)) errors.push('request.temperature must be between 0 and 2');
  if (req.capability !== undefined && !isNonEmptyStr(req.capability)) errors.push('request.capability must be a string when provided');
  return { valid: errors.length === 0, errors };
}

function validateResponse(res) {
  const errors = [];
  if (!isObj(res)) return { valid: false, errors: ['response must be an object'] };
  if (res.ok !== true) errors.push('provider response.ok must be true');
  if (typeof res.text !== 'string') errors.push('provider response.text must be a string');
  if (!isNonEmptyStr(res.provider)) errors.push('provider response.provider is required');
  if (!isNonEmptyStr(res.model)) errors.push('provider response.model is required');
  if (res.usage !== undefined && !isObj(res.usage)) errors.push('provider response.usage must be an object when provided');
  return { valid: errors.length === 0, errors };
}

function normalizeResponse(res, traceId, warnings = []) {
  return {
    ok: true,
    text: String(res.text || ''),
    provider: String(res.provider),
    model: String(res.model),
    usage: normalizeUsage(res.usage),
    finishReason: res.finishReason || 'stop',
    warnings: [...warnings, ...(Array.isArray(res.warnings) ? res.warnings : [])],
    traceId,
  };
}

function isRetryableError(err) {
  if (!err) return false;
  if (err.retryable === true) return true;
  const code = String(err.code || '');
  return ['TIMEOUT', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED', 'NETWORK_ERROR', 'TEMPORARY_ERROR'].includes(code);
}

function providerIsLocal(provider) { return provider && provider.locality === 'local'; }
function providerAllowsRemote(provider) { return !provider || provider.locality !== 'local'; }

function createModelGateway(config = {}) {
  if (!isObj(config)) throw new Error('createModelGateway: config must be an object');
  const providers = new Map();
  const models = new Map();
  const traces = [];
  const defaultTimeoutMs = Number.isFinite(config.defaultTimeoutMs) ? config.defaultTimeoutMs : 30000;
  const maxRetries = Number.isFinite(config.maxRetries) ? Math.max(0, Math.min(5, config.maxRetries)) : 1;
  const maxRequestsPerTenant = Number.isFinite(config.maxRequestsPerTenant) ? config.maxRequestsPerTenant : null;
  const tenantCounts = new Map();
  const hooks = isObj(config.hooks) ? config.hooks : {};
  const logger = typeof config.logger === 'function' ? config.logger : null;

  function log(traceId, event, data) {
    const entry = { at: nowIso(), traceId, event, data: data || null };
    traces.push(entry);
    if (traces.length > 200) traces.shift();
    if (logger) try { logger(entry); } catch (_) {}
  }

  function registerProvider(provider) {
    const errors = validateProvider(provider);
    if (errors.length) return { ok: false, error: gatewayError(ERR.INVALID_CONFIG, 'Invalid provider', { details: errors }) };
    if (providers.has(provider.id)) return { ok: false, error: gatewayError(ERR.DUPLICATE_PROVIDER, `Provider already registered: ${provider.id}`, { provider: provider.id }) };
    const frozen = Object.freeze({ ...provider, capabilities: Array.isArray(provider.capabilities) ? [...provider.capabilities] : [] });
    providers.set(provider.id, frozen);
    return { ok: true, provider: frozen };
  }

    function registerModel(model) {
    const errors = validateModel(model);
    if (errors.length) return { ok: false, error: gatewayError(ERR.INVALID_CONFIG, 'Invalid model', { details: errors }) };
    if (models.has(model.id)) return { ok: false, error: gatewayError(ERR.DUPLICATE_MODEL, `Model already registered: ${model.id}`, { model: model.id }) };
    if (!providers.has(model.providerId)) return { ok: false, error: gatewayError(ERR.PROVIDER_NOT_FOUND, `Provider not found for model: ${model.providerId}`, { provider: model.providerId, model: model.id }) };
    const frozen = Object.freeze({ ...model, capabilities: Array.isArray(model.capabilities) ? [...model.capabilities] : [], enabled: model.enabled !== false });
    models.set(model.id, frozen);
    return { ok: true, model: frozen };
  }

  function listProviders() { return Array.from(providers.values()).map(p => ({ id: p.id, locality: p.locality || 'unknown', capabilities: [...(p.capabilities || [])] })); }
  function listModels(filter = {}) {
    return Array.from(models.values())
      .filter(m => filter.capability ? ((m.capabilities || []).includes(filter.capability) || (m.capabilities || []).includes('*') || (m.capabilities || []).length === 0) : true)
      .filter(m => filter.providerId ? m.providerId === filter.providerId : true)
      .filter(m => filter.enabledOnly ? m.enabled !== false : true)
      .map(m => ({ id: m.id, providerId: m.providerId, capabilities: [...(m.capabilities || [])], enabled: m.enabled !== false, locality: (providers.get(m.providerId) || {}).locality || 'unknown' }));
  }
  function getProvider(id) { return providers.get(id) || null; }
  function getModel(id) { return models.get(id) || null; }

  function selectModels(request) {
    const cap = request.capability || request.task;
    const privacy = request.privacy || PRIVACY.REMOTE_ALLOWED;
    const preferredProvider = request.provider;
    const preferredModel = request.model;
    let candidates = listModels({ enabledOnly: true });
    if (cap) candidates = candidates.filter(m => (m.capabilities || []).includes(cap) || (m.capabilities || []).includes('*') || (m.capabilities || []).length === 0);
    if (preferredModel) candidates = candidates.filter(m => m.id === preferredModel);
    if (preferredProvider) candidates = candidates.filter(m => m.providerId === preferredProvider);
    if (privacy === PRIVACY.LOCAL_ONLY) {
      candidates = candidates.filter(m => (providers.get(m.providerId) || {}).locality === 'local');
    }
    candidates.sort((a, b) => {
      const la = (providers.get(a.providerId) || {}).locality === 'local' ? 0 : 1;
      const lb = (providers.get(b.providerId) || {}).locality === 'local' ? 0 : 1;
      if (la !== lb) return la - lb;
      return String(a.id).localeCompare(String(b.id));
    });
    return candidates;
  }

  async function generate(request) {
    const traceId = mkTraceId();
    const req = isObj(request) ? clone(request) : request;
    const warnings = [];
    log(traceId, 'request.received', { task: req && req.task, tenantId: req && req.tenantId, capability: req && req.capability, privacy: req && req.privacy });

    const v = validateRequest(req);
    if (!v.valid) {
      const err = gatewayError(ERR.INVALID_REQUEST, 'Invalid gateway request', { details: v.errors, traceId });
      log(traceId, 'request.invalid', err);
      return err;
    }

    const privacy = req.privacy || PRIVACY.REMOTE_ALLOWED;
    if (maxRequestsPerTenant) {
      const count = tenantCounts.get(req.tenantId) || 0;
      if (count >= maxRequestsPerTenant) {
        const err = gatewayError(ERR.LIMIT_EXCEEDED, 'Tenant request limit exceeded', { details: { limit: maxRequestsPerTenant }, traceId });
        log(traceId, 'limit.exceeded', err);
        return err;
      }
      tenantCounts.set(req.tenantId, count + 1);
    }

    if (typeof hooks.beforeGenerate === 'function') {
      try {
        const hookResult = await hooks.beforeGenerate({ request: clone(req), traceId, privacy });
        if (hookResult && hookResult.allowed === false) {
          const err = gatewayError(ERR.LIMIT_EXCEEDED, hookResult.reason || 'Request blocked by usage/budget control', { details: hookResult.details || null, traceId, retryable: false });
          log(traceId, 'budget.blocked', err);
          return err;
        }
      } catch (e) {
        const err = gatewayError(ERR.PROVIDER_ERROR, 'beforeGenerate hook failed', { details: String(e && e.message || e), traceId, retryable: false });
        log(traceId, 'hook.error', err);
        return err;
      }
    }

    const candidates = selectModels(req);
    log(traceId, 'models.selected', { count: candidates.length, candidates: candidates.map(c => ({ model: c.id, provider: c.providerId })) });
    if (!candidates.length) {
      const err = gatewayError(privacy === PRIVACY.LOCAL_ONLY ? ERR.PRIVACY_BLOCKED : ERR.NO_ELIGIBLE_MODEL,
        privacy === PRIVACY.LOCAL_ONLY ? 'No local model/provider available for local_only request' : 'No eligible model/provider available',
        { details: { capability: req.capability || req.task, privacy }, traceId, retryable: false });
      log(traceId, 'models.none', err);
      return err;
    }

    let lastError = null;
    for (const candidate of candidates) {
      const provider = providers.get(candidate.providerId);
      const model = models.get(candidate.id);
      if (!provider || !model) continue;
      if (privacy === PRIVACY.LOCAL_ONLY && provider.locality !== 'local') {
        log(traceId, 'privacy.blocked', { provider: provider.id, model: model.id });
        lastError = gatewayError(ERR.PRIVACY_BLOCKED, 'Provider not allowed for local_only request', { provider: provider.id, model: model.id, traceId, retryable: false });
        continue;
      }
      const maxAttempts = 1 + maxRetries;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        log(traceId, 'provider.attempt', { provider: provider.id, model: model.id, attempt: attempt + 1 });
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutMs = Number.isFinite(req.timeoutMs) ? Number(req.timeoutMs) : defaultTimeoutMs;
        let timer = null;
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => {
            const e = new Error('Gateway timeout'); e.code = ERR.TIMEOUT; e.retryable = true;
            if (controller) try { controller.abort(); } catch (_) {}
            reject(e);
          }, Math.max(1, timeoutMs));
        });
        try {
          const providerReq = {
            task: req.task,
            messages: Array.isArray(req.messages) ? clone(req.messages) : undefined,
            prompt: req.prompt,
            tenantId: req.tenantId,
            capability: req.capability || req.task,
            privacy,
            maxTokens: req.maxTokens,
            temperature: req.temperature,
            metadata: isObj(req.metadata) ? clone(req.metadata) : {},
            model: model.providerModelId || model.id,
            modelId: model.id,
            traceId,
          };
          const raw = await Promise.race([
            provider.generate(providerReq, { signal: controller ? controller.signal : undefined, timeoutMs, model, providerMeta: { id: provider.id, locality: provider.locality || 'unknown' } }),
            timeoutPromise,
          ]);
          clearTimeout(timer);
          const normalized = { ...(isObj(raw) ? raw : {}), provider: raw && raw.provider ? raw.provider : provider.id, model: raw && raw.model ? raw.model : (model.providerModelId || model.id) };
          const rv = validateResponse(normalized);
          if (!rv.valid) {
            lastError = gatewayError(ERR.VALIDATION_ERROR, 'Invalid provider response', { provider: provider.id, model: model.id, details: rv.errors, traceId, retryable: false });
            log(traceId, 'response.invalid', lastError);
            break;
          }
          const response = normalizeResponse(normalized, traceId, warnings);
          log(traceId, 'provider.success', { provider: provider.id, model: model.id, attempt: attempt + 1 });
          if (typeof hooks.recordUsage === 'function') {
            try { await hooks.recordUsage({ request: clone(req), response: clone(response), traceId, provider: provider.id, model: model.id }); } catch (e) { warnings.push('usage_record_hook_failed'); log(traceId, 'usage.record_failed', { message: String(e && e.message || e) }); }
          }
          response.warnings = [...response.warnings, ...warnings.filter(w => !response.warnings.includes(w))];
          return response;
        } catch (e) {
          clearTimeout(timer);
          const errCode = e && e.code === ERR.TIMEOUT ? ERR.TIMEOUT : (e && e.code ? String(e.code) : ERR.PROVIDER_ERROR);
          const retryable = !!(e && e.retryable) || errCode === ERR.TIMEOUT;
          lastError = gatewayError(errCode, String(e && e.message || e || 'Provider error'), { provider: provider.id, model: model.id, traceId, retryable, details: e && e.details || null });
          log(traceId, 'provider.error', { provider: provider.id, model: model.id, attempt: attempt + 1, code: errCode, retryable });
          if (!retryable) break;
          if (attempt >= maxAttempts - 1) break;
          warnings.push(`retry:${provider.id}:${model.id}:attempt_${attempt + 1}`);
        }
      }
      if (lastError) warnings.push(`fallback_after:${candidate.providerId}:${candidate.id}:${lastError.code}`);
    }

  const err = lastError || gatewayError(ERR.NO_ELIGIBLE_MODEL, 'No eligible model/provider available', { traceId, retryable: false });
  if (!err.traceId) err.traceId = traceId;
  log(traceId, 'request.failed', err);
  return err;
}

  return {
    version: GATEWAY_VERSION,
    registerProvider,
    registerModel,
    listProviders,
    listModels,
    getProvider,
    getModel,
    selectModels,
    generate,
    getTrace(traceId) { return traces.filter(t => t.traceId === traceId); },
    _debug: { traces, tenantCounts },
  };
}

const ModelGateway = { GATEWAY_VERSION, PRIVACY, ERR, createModelGateway, validateRequest, validateResponse, normalizeUsage, validateProvider, validateModel };
export { GATEWAY_VERSION, PRIVACY, ERR, createModelGateway, validateRequest, validateResponse, normalizeUsage, validateProvider, validateModel };
export default ModelGateway;

