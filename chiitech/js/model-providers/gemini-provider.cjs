/**
 * Google Gemini API provider adapter (Stage 11.5).
 * Server-side only. No key embedded. No ChiiTech deps.
 * Uses official Generative Language API endpoint shape.
 */
function createGeminiProvider(config = {}) {
  if (!config || typeof config !== 'object') throw new Error('GeminiProvider config required');
  const id = config.id || 'gemini';
  const apiKey = config.apiKey || null;
  const baseUrl = String(config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
  const defaultModel = config.model || config.defaultModel || null;
  const locality = 'remote';
  const capabilities = Array.isArray(config.capabilities) ? [...config.capabilities] : ['chat','analysis','reasoning','extraction','conversation'];

  function extractText(out) {
    const parts = out?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) return parts.map(p=> (p && typeof p.text==='string') ? p.text : '').join('').trim();
    return '';
  }

  async function generate(request, ctx = {}) {
    const model = request.model || defaultModel;
    if (!model) throw Object.assign(new Error('Gemini provider requires a model id'), { code: 'INVALID_REQUEST' });
    if (!apiKey) throw Object.assign(new Error('Gemini provider requires server-side apiKey configuration'), { code: 'PROVIDER_ERROR', retryable:false });
    const prompt = request.prompt || (Array.isArray(request.messages) ? request.messages.map(m=>`${m.role}: ${m.content}`).join('\n') : '');
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: String(prompt) }] }],
      generationConfig: {
        ...(request.maxTokens ? { maxOutputTokens: Number(request.maxTokens) } : {}),
        ...(request.temperature !== undefined ? { temperature: Number(request.temperature) } : {}),
      }
    };
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = ctx.timeoutMs || 30000;
    const timer = setTimeout(() => { try { controller && controller.abort(); } catch(_){} }, timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined,
      });
      const rawText = await res.text();
      let data = null; try { data = rawText ? JSON.parse(rawText) : null; } catch { data = { raw: rawText }; }
      if (!res.ok) {
        const msg = String(data?.error?.message || data?.error?.status || rawText || `HTTP ${res.status}`).slice(0,300);
        const retryable = [408,409,429,500,502,503,504].includes(res.status);
        const code = res.status === 429 ? 'RATE_LIMITED' : (retryable ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_ERROR');
        const err = new Error(`Gemini error ${res.status}: ${msg}`);
        err.code = code; err.retryable = retryable; err.status = res.status; err.details = { status: res.status };
        throw err;
      }
      const text = extractText(data);
      const usageMeta = data?.usageMetadata || {};
      return {
        ok: true,
        text,
        provider: id,
        model,
        finishReason: data?.candidates?.[0]?.finishReason || 'stop',
        usage: {
          available: true,
          inputTokens: usageMeta.promptTokenCount,
          outputTokens: usageMeta.candidatesTokenCount,
          totalTokens: usageMeta.totalTokenCount,
        },
        warnings: [],
      };
    } catch (e) {
      if (e && e.name === 'AbortError') { const err = new Error('Gemini provider timeout'); err.code='TIMEOUT'; err.retryable=true; throw err; }
      if (e && e.code) throw e;
      const err = new Error(String(e && e.message || e)); err.code='NETWORK_ERROR'; err.retryable=true; throw err;
    } finally { clearTimeout(timer); }
  }

  return { id, locality, capabilities, generate, getConfig: () => ({ id, baseUrl, locality, defaultModel, hasApiKey: !!apiKey }) };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { createGeminiProvider };
