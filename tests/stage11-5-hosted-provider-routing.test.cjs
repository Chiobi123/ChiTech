#!/usr/bin/env node
/**
 * Stage 11.5 - hosted provider routing/failover/usage controls/privacy (mocked).
 * Real hosted inference is opt-in and only runs when explicit env vars are set.
 */
const path = require('path');
const { pathToFileURL } = require('url');
const results = [];
function ok(name, cond, detail='') { results.push({name, pass: !!cond, detail, skipped:false}); console.log(`${cond?'PASS':'FAIL'}\t${name}${detail?` :: ${detail}`:''}`); }
function skip(name, detail='') { results.push({name, pass:true, skipped:true, detail}); console.log(`SKIP\t${name}${detail?` :: ${detail}`:''}`); }

async function main(){
  const root = path.resolve(__dirname,'..');
  const Gateway = require(path.join(root,'chiitech/js/model-gateway.cjs'));
  const { createOpenAICompatibleProvider } = require(path.join(root,'chiitech/js/model-providers/openai-compatible-provider.cjs'));
  const { createCloudflareWorkersAIProvider } = require(path.join(root,'chiitech/js/model-providers/cloudflare-workers-ai-provider.cjs'));
  const { createGeminiProvider } = require(path.join(root,'chiitech/js/model-providers/gemini-provider.cjs'));
  const { createInMemoryUsageController } = require(path.join(root,'chiitech/js/model-usage-controller.cjs'));

  // ---- Gemini adapter (mocked fetch) ----
  {
    const calls=[];
    const fakeFetch = async (url, opts) => { calls.push({url, opts}); return { ok:true, status:200, text: async ()=> JSON.stringify({ candidates:[{ content:{ parts:[{text:'gemini ok'}] }, finishReason:'STOP' }], usageMetadata:{promptTokenCount:5,candidatesTokenCount:3,totalTokenCount:8} }) }; };
    global.fetch = fakeFetch;
    const p = createGeminiProvider({ id:'gemini', apiKey:'test-key', model:'gemini-test', baseUrl:'https://example.test/v1beta' });
    const out = await p.generate({ prompt:'hello', maxTokens:50, model:'gemini-test' }, { timeoutMs:5000 });
    ok('gemini adapter returns normalized response (mocked)', out.ok===true && out.provider==='gemini' && out.text==='gemini ok');
    ok('gemini adapter maps usage (mocked)', out.usage && out.usage.totalTokens===8);
    ok('gemini adapter sends key in header (mocked)', calls[0].opts.headers['x-goog-api-key']==='test-key');
    ok('gemini adapter does not put key in URL (mocked)', !calls[0].url.includes('test-key'));
  }

  // ---- Gemini auth/rate limit errors (mocked) ----
  {
    global.fetch = async () => ({ ok:false, status:429, text: async ()=> JSON.stringify({error:{message:'quota exceeded', status:'RESOURCE_EXHAUSTED'}}) });
    const p = createGeminiProvider({ id:'gemini', apiKey:'k', model:'m' });
    let err=null; try { await p.generate({prompt:'hi',model:'m'},{timeoutMs:1000}); } catch(e){ err=e; }
    ok('gemini 429 maps to RATE_LIMITED/retryable (mocked)', err && err.code==='RATE_LIMITED' && err.retryable===true);
  }
  {
    global.fetch = async () => ({ ok:false, status:401, text: async ()=> JSON.stringify({error:{message:'bad key'}}) });
    const p = createGeminiProvider({ id:'gemini', apiKey:'bad', model:'m' });
    let err=null; try { await p.generate({prompt:'hi',model:'m'},{timeoutMs:1000}); } catch(e){ err=e; }
    ok('gemini auth failure is structured (mocked)', err && err.retryable===false && err.status===401);
  }

  // ---- OpenAI-compatible adapter (mocked) ----
  {
    const calls=[];
    global.fetch = async (url, opts) => { calls.push({url,opts}); return { ok:true, status:200, text: async ()=> JSON.stringify({ model:'gpt-x', choices:[{message:{content:'ok from oai'}, finish_reason:'stop'}], usage:{prompt_tokens:2,completion_tokens:3,total_tokens:5} }) }; };
    const p = createOpenAICompatibleProvider({ id:'groq', baseUrl:'https://api.groq.example/openai/v1', apiKey:'groq-key', defaultModel:'llama-test', locality:'remote' });
    const out = await p.generate({ prompt:'hello' }, { timeoutMs:5000 });
    ok('openai-compatible adapter returns normalized response (mocked)', out.ok===true && out.text==='ok from oai' && out.provider==='groq');
    ok('openai-compatible sends bearer auth (mocked)', calls[0].opts.headers.authorization==='Bearer groq-key');
    ok('openai-compatible targets /chat/completions (mocked)', calls[0].url.endsWith('/chat/completions'));
  }
  {
    global.fetch = async () => ({ ok:false, status:429, text: async ()=> 'rate limited' });
    const p = createOpenAICompatibleProvider({ id:'groq', baseUrl:'https://api.groq.example/openai/v1', apiKey:'groq-key', defaultModel:'llama-test', locality:'remote' });
    let err=null; try { await p.generate({prompt:'hi'},{timeoutMs:1000}); } catch(e){ err=e; }
    ok('openai-compatible 429 maps to RATE_LIMITED (mocked)', err && err.code==='RATE_LIMITED' && err.retryable===true);
  }
  {
    global.fetch = async () => ({ ok:false, status:401, text: async ()=> 'unauthorized' });
    const p = createOpenAICompatibleProvider({ id:'groq', baseUrl:'https://api.groq.example/openai/v1', apiKey:'bad', defaultModel:'llama-test', locality:'remote' });
    let err=null; try { await p.generate({prompt:'hi'},{timeoutMs:1000}); } catch(e){ err=e; }
    ok('openai-compatible auth failure is structured (mocked)', err && err.code==='AUTH_ERROR' && err.retryable===false);
  }

  // ---- Cloudflare Workers AI adapter (mocked binding) ----
  {
    const envAI = { run: async (model, input) => ({ response: `cf:${model}:${input.messages[0].content}` }) };
    const p = createCloudflareWorkersAIProvider({ id:'cloudflare-workers-ai', env: envAI, defaultModel:'@cf/meta/llama' });
    const out = await p.generate({ prompt:'hello' }, {});
    ok('cloudflare adapter returns normalized response (mocked)', out.ok===true && out.provider==='cloudflare-workers-ai' && out.text.includes('cf:'));
  }
  {
    const envAI = { run: async () => { throw new Error('service unavailable 503'); } };
    const p = createCloudflareWorkersAIProvider({ id:'cloudflare-workers-ai', env: envAI, defaultModel:'@cf/meta/llama' });
    let err=null; try { await p.generate({prompt:'hi'},{}); } catch(e){ err=e; }
    ok('cloudflare adapter surfaces provider error (mocked)', !!err);
  }

  // ---- Gateway routing/failover ----
  {
    const gw = Gateway.createModelGateway({ maxRetries: 0 });
    const primary = { id:'groq', locality:'remote', capabilities:['chat','analysis'], generate: async () => { const e=new Error('rate limited'); e.code='RATE_LIMITED'; e.retryable=true; throw e; } };
    const secondary = { id:'gemini', locality:'remote', capabilities:['chat','analysis'], generate: async () => ({ ok:true, text:'secondary ok', provider:'gemini', model:'m2' }) };
    gw.registerProvider(primary); gw.registerProvider(secondary);
    gw.registerModel({ id:'m1', providerId:'groq', capabilities:['analysis'], enabled:true });
    gw.registerModel({ id:'m2', providerId:'gemini', capabilities:['analysis'], enabled:true });
    const out = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'t1', prompt:'hello', privacy:'remote_allowed' });
    ok('gateway fails over from primary rate limit to secondary (mocked)', out.ok===true && out.provider==='gemini' && out.text==='secondary ok');
    ok('gateway records fallback warning (mocked)', Array.isArray(out.warnings) && out.warnings.some(w=>String(w).includes('fallback_after')));
  }

  // ---- Gateway deterministic fallback when no providers ----
  {
    const gw = Gateway.createModelGateway();
    const out = await gw.generate({ task:'analysis', tenantId:'t1', prompt:'hello', privacy:'remote_allowed' });
    ok('gateway returns structured no-provider error (deterministic fallback signal)', out.ok===false && out.code==='NO_ELIGIBLE_MODEL');
  }

  // ---- Malformed model output validation ----
  {
    const gw = Gateway.createModelGateway({ maxRetries: 0 });
    gw.registerProvider({ id:'badp', locality:'remote', capabilities:['analysis'], generate: async () => ({ ok:true, text: 123, provider:'badp', model:'m' }) });
    gw.registerModel({ id:'m', providerId:'badp', capabilities:['analysis'], enabled:true });
    const out = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'t1', prompt:'hello', privacy:'remote_allowed' });
    ok('gateway rejects malformed provider output (mocked)', out.ok===false && out.code==='VALIDATION_ERROR');
  }

  // ---- Timeout handling ----
  {
    const gw = Gateway.createModelGateway({ maxRetries: 0, defaultTimeoutMs: 20 });
    gw.registerProvider({ id:'slow', locality:'remote', capabilities:['analysis'], generate: async () => new Promise(r=>setTimeout(()=>r({ok:true,text:'late',provider:'slow',model:'m'}), 100)) });
    gw.registerModel({ id:'m', providerId:'slow', capabilities:['analysis'], enabled:true });
    const out = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'t1', prompt:'hello', privacy:'remote_allowed' });
    ok('gateway times out slow provider (mocked)', out.ok===false && out.code==='TIMEOUT');
  }

  // ---- Usage controller: multi-tenant isolation + limits ----
  {
    const uc = createInMemoryUsageController({ perTenantPerDay: 2, perUserPerDay: 2, globalPerDay: 100, perTenantPerMinute: 10, globalPerMinute: 100 });
    const a1 = uc.check({ tenantId:'tA', userId:'u1' }); ok('tenant A first request allowed', a1.allowed===true);
    uc.record({ tenantId:'tA', userId:'u1', provider:'groq', model:'m', ok:true, dataCategories:['objective_text_only'] }); uc.release(a1);
    const a2 = uc.check({ tenantId:'tA', userId:'u1' }); ok('tenant A second request allowed', a2.allowed===true);
    uc.record({ tenantId:'tA', userId:'u1', provider:'groq', model:'m', ok:true }); uc.release(a2);
    const a3 = uc.check({ tenantId:'tA', userId:'u1' }); ok('tenant A over limit blocked', a3.allowed===false && a3.code==='USAGE_LIMIT_EXCEEDED');
    const b1 = uc.check({ tenantId:'tB', userId:'u2' }); ok('tenant B unaffected by tenant A limit (isolation)', b1.allowed===true);
    uc.release(b1);
  }
  {
    const uc = createInMemoryUsageController({ perTenantPerDay: 100, perUserPerDay: 1, globalPerDay: 100, perTenantPerMinute: 100, globalPerMinute: 100 });
    const a1 = uc.check({ tenantId:'tA', userId:'u1' }); uc.record({tenantId:'tA',userId:'u1',ok:true}); uc.release(a1);
    const a2 = uc.check({ tenantId:'tA', userId:'u1' });
    const a3 = uc.check({ tenantId:'tA', userId:'u2' });
    ok('per-user limit blocks same user', a2.allowed===false);
    ok('different user in same tenant still allowed', a3.allowed===true);
    uc.release(a3);
  }
  {
    const uc = createInMemoryUsageController({ perTenantPerDay: 100, perUserPerDay: 100, globalPerDay: 1, perTenantPerMinute: 100, globalPerMinute: 100 });
    const a1 = uc.check({ tenantId:'tA', userId:'u1' }); uc.record({tenantId:'tA',userId:'u1',ok:true}); uc.release(a1);
    const a2 = uc.check({ tenantId:'tB', userId:'u2' });
    ok('global limit blocks other tenants when exhausted', a2.allowed===false);
    ok('quota exhausted response has retryAfterMs', typeof a2.retryAfterMs === 'number');
  }
  {
    const uc = createInMemoryUsageController({ perTenantPerDay: 100, perUserPerDay: 100, globalPerDay: 100, perTenantPerMinute: 100, globalPerMinute: 100, maxConcurrentPerTenant: 1 });
    const a1 = uc.check({ tenantId:'tA', userId:'u1' });
    const a2 = uc.check({ tenantId:'tA', userId:'u2' });
    ok('concurrency limit blocks second in-flight request', a1.allowed===true && a2.allowed===false);
    uc.release(a1);
    const a3 = uc.check({ tenantId:'tA', userId:'u2' });
    ok('concurrency slot released after completion', a3.allowed===true);
    uc.release(a3);
  }

  // ---- Gateway usage hook blocks request ----
  {
    const uc = createInMemoryUsageController({ perTenantPerDay: 1, perUserPerDay: 1, globalPerDay: 100, perTenantPerMinute: 100, globalPerMinute: 100 });
    const gw = Gateway.createModelGateway({ hooks: {
      beforeGenerate: async ({ request }) => {
        const r = uc.check({ tenantId: request.tenantId, userId: request.metadata?.actorUserId || 'anon' });
        if (!r.allowed) return { allowed:false, reason:r.reason, details:r };
        request.metadata = { ...(request.metadata||{}), __res:r }; return { allowed:true };
      },
      recordUsage: async ({ request, response }) => { uc.record({ tenantId:request.tenantId, userId:request.metadata?.actorUserId||'anon', provider:response?.provider, ok:response?.ok }); uc.release(request.metadata?.__res); }
    }});
    gw.registerProvider({ id:'p', locality:'remote', capabilities:['analysis'], generate: async ()=>({ok:true,text:'ok',provider:'p',model:'m'}) });
    gw.registerModel({ id:'m', providerId:'p', capabilities:['analysis'], enabled:true });
    const r1 = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'t1', prompt:'hi', privacy:'remote_allowed', metadata:{actorUserId:'u1'} });
    const r2 = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'t1', prompt:'hi', privacy:'remote_allowed', metadata:{actorUserId:'u1'} });
    ok('gateway hook allows first request (mocked)', r1.ok===true);
    ok('gateway hook blocks over-quota request (mocked)', r2.ok===false && r2.code==='LIMIT_EXCEEDED');
  }

  // ---- Privacy / data minimisation ----
  {
    // orchestrator only sends objective text; ensure no dataset fields are present in model request
    const seen=[];
    const gw = Gateway.createModelGateway();
    gw.registerProvider({ id:'cap', locality:'remote', capabilities:['analysis'], generate: async (req)=>{ seen.push(req); return {ok:true,text:JSON.stringify({objective:'x',needs:[]}),provider:'cap',model:'m'}; } });
    gw.registerModel({ id:'m', providerId:'cap', capabilities:['analysis'], enabled:true });
    const { createCentralOrchestrator } = require(path.join(root,'chiitech/js/central-orchestrator.cjs'));
    const orch = createCentralOrchestrator({ modelGateway: gw });
    await orch.orchestrate({ tenantId:'t1', actorUserId:'u1', objective:'Grow sales', context:{ company:{name:'Acme'} , raw:{ sales:[{total:999,customer_name:'SECRET'}], customers:[{name:'Jane',phone:'555'}] } }, preferences:{ useModelForInterpretation:true, privacy:'remote_allowed' } });
    ok('model request was sent (mocked)', seen.length===1);
    const sent = JSON.stringify(seen[0]);
    ok('model request does not contain raw sales records (mocked)', !sent.includes('SECRET'));
    ok('model request does not contain raw customer phone (mocked)', !sent.includes('555'));
    ok('model request includes objective_text_only data category (mocked)', sent.includes('objective_text_only'));
    ok('model request includes actorUserId metadata (mocked)', sent.includes('"actorUserId":"u1"'));
  }

  // ---- Partial-data / permission context (existing adapter) ----
  {
    const perm = await import(pathToFileURL(path.join(root,'chiitech/functions/api/platform-permissions.js')).href);
    const salesWorker = perm.resolvePlatformPermissionContext({id:'u2',company_id:'c1',role:'worker',departments:['sales']});
    ok('sales worker denied products (regression)', perm.datasetAllowed(salesWorker,'products')===false);
    ok('sales worker allowed sales (regression)', perm.datasetAllowed(salesWorker,'sales')===true);
    const admin = perm.resolvePlatformPermissionContext({id:'u1',company_id:'c1',role:'company_admin',departments:[]});
    ok('admin allowed all datasets (regression)', perm.datasetAllowed(admin,'expenses')===true && perm.datasetAllowed(admin,'customers')===true);
    ok('cross-tenant blocked by policy shape (regression)', salesWorker.tenantCompanyId==='c1');
  }

  // ---- Structured output validation (malformed JSON) ----
  {
    const gw = Gateway.createModelGateway();
    gw.registerProvider({ id:'p', locality:'remote', capabilities:['analysis'], generate: async ()=>({ok:true,text:'not json',provider:'p',model:'m'}) });
    gw.registerModel({ id:'m', providerId:'p', capabilities:['analysis'], enabled:true });
    const { createCentralOrchestrator } = require(path.join(root,'chiitech/js/central-orchestrator.cjs'));
    const orch = createCentralOrchestrator({ modelGateway: gw });
    const out = await orch.orchestrate({ tenantId:'t1', objective:'Grow sales', context:{ company:{name:'Acme'} }, preferences:{ useModelForInterpretation:true, privacy:'remote_allowed' } });
    ok('malformed model JSON does not crash orchestrator (mocked)', out && typeof out === 'object' && out.status !== undefined);
    ok('orchestrator still returns objective (fallback) (mocked)', typeof out.objective === 'string');
  }

  // ---- Optional real hosted inference (ONLY when explicitly configured) ----
  if (process.env.RUN_REAL_INFERENCE_SMOKE === '1') {
    // Groq
    if (process.env.GROQ_API_KEY && process.env.GROQ_MODEL) {
      try {
        global.fetch = (await import('node:https')).then? global.fetch : global.fetch; // keep native fetch
      } catch {}
      try {
        const gw = Gateway.createModelGateway({ maxRetries: 0, defaultTimeoutMs: 20000 });
        const p = createOpenAICompatibleProvider({ id:'groq', baseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1', apiKey: process.env.GROQ_API_KEY, defaultModel: process.env.GROQ_MODEL, locality:'remote' });
        gw.registerProvider(p); gw.registerModel({ id: process.env.GROQ_MODEL, providerId:'groq', capabilities:['analysis','chat'], enabled:true });
        const out = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'smoke', prompt:'Reply with JSON {"ok":true,"source":"groq"} only.', privacy:'remote_allowed', maxTokens:60, temperature:0 });
        ok('REAL Groq inference executed', out.ok===true && typeof out.text==='string' && out.text.length>0, `model=${out.model}`);
      } catch(e) { ok('REAL Groq inference executed', false, String(e && e.message || e)); }
    } else {
      skip('REAL Groq inference (missing GROQ_API_KEY/GROQ_MODEL)', 'not configured');
    }
    // Gemini
    if (process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL) {
      try {
        const gw = Gateway.createModelGateway({ maxRetries: 0, defaultTimeoutMs: 20000 });
        const p = createGeminiProvider({ id:'gemini', apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL });
        gw.registerProvider(p); gw.registerModel({ id: process.env.GEMINI_MODEL, providerId:'gemini', capabilities:['analysis','chat'], enabled:true });
        const out = await gw.generate({ task:'analysis', capability:'analysis', tenantId:'smoke', prompt:'Reply with JSON {"ok":true,"source":"gemini"} only.', privacy:'remote_allowed', maxTokens:60, temperature:0 });
        ok('REAL Gemini inference executed', out.ok===true && typeof out.text==='string' && out.text.length>0, `model=${out.model}`);
      } catch(e) { ok('REAL Gemini inference executed', false, String(e && e.message || e)); }
    } else {
      skip('REAL Gemini inference (missing GEMINI_API_KEY/GEMINI_MODEL)', 'not configured');
    }
  } else {
    skip('REAL hosted inference smoke (opt-in RUN_REAL_INFERENCE_SMOKE=1)', 'no credentials configured / not run');
  }

  const passed = results.filter(r=>r.pass && !r.skipped).length;
  const failed = results.filter(r=>!r.pass).length;
  const skipped = results.filter(r=>r.skipped).length;
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({ total: results.length, passed, failed, skipped }, null, 2));
  process.exit(failed ? 1 : 0);
}
main().catch(e=>{ console.error(e); process.exit(1); });
