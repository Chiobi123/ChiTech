/**
 * Stage 5 — Model Gateway tests.
 * Mock adapter tests only (no real inference, no network, no paid APIs).
 */
const path = require('path');
const GW = require(path.join(__dirname, '..', 'chiitech', 'js', 'model-gateway.cjs'));
const { createMockProvider } = require(path.join(__dirname, '..', 'chiitech', 'js', 'model-providers', 'mock-provider.cjs'));
const { createOpenAICompatibleProvider } = require(path.join(__dirname, '..', 'chiitech', 'js', 'model-providers', 'openai-compatible-provider.cjs'));
const { createCloudflareWorkersAIProvider } = require(path.join(__dirname, '..', 'chiitech', 'js', 'model-providers', 'cloudflare-workers-ai-provider.cjs'));
const AgentFramework = require(path.join(__dirname, '..', 'chiitech', 'js', 'agent-framework.cjs'));
const { businessAnalyticsAgent } = require(path.join(__dirname, '..', 'chiitech', 'js', 'specialist-agents.cjs'));

const results = [];
const section = (name) => results.push({ kind: 'section', name });
const record = (name, status, detail = '') => results.push({ kind: 'test', name, status, detail });
function ok(name, cond, detail = '') { record(name, cond ? 'PASS' : 'FAIL', cond ? detail : (detail || 'assertion failed')); return !!cond; }
function skip(name, detail) { record(name, 'NOT TESTED', detail); }
async function safe(name, fn) { try { await fn(); } catch (e) { record(name, 'FAIL', `threw: ${e && e.message ? e.message : String(e)}`); } }

(async () => {
  section('Gateway initialization / config');
  await safe('creates gateway with valid config', async () => {
    const gw = GW.createModelGateway({});
    ok('has generate', typeof gw.generate === 'function');
    ok('has registerProvider', typeof gw.registerProvider === 'function');
    ok('version set', gw.version === GW.GATEWAY_VERSION);
  });
  await safe('rejects invalid config', async () => {
    let threw = false; try { GW.createModelGateway('bad'); } catch (e) { threw = true; }
    ok('invalid config throws', threw);
  });

  section('Provider registration');
  await safe('registers provider and rejects duplicate/invalid', async () => {
    const gw = GW.createModelGateway();
    const p = createMockProvider({ id: 'mock1' });
    const r1 = gw.registerProvider(p);
    ok('register provider ok', r1.ok === true, JSON.stringify(r1.error||null));
    const r2 = gw.registerProvider(p);
    ok('duplicate provider rejected', r2.ok === false && r2.error.code === GW.ERR.DUPLICATE_PROVIDER, JSON.stringify(r2.error));
    const r3 = gw.registerProvider({ id: 'bad' });
    ok('invalid provider rejected (no generate)', r3.ok === false, JSON.stringify(r3.error));
    ok('listProviders shows provider', gw.listProviders().length === 1 && gw.listProviders()[0].id === 'mock1');
  });

  section('Model registration');
  await safe('registers model and rejects duplicate/invalid/missing provider', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id: 'mock1' }));
    const m1 = gw.registerModel({ id: 'm1', providerId: 'mock1', capabilities: ['chat'] });
    ok('register model ok', m1.ok === true, JSON.stringify(m1.error||null));
    const dup = gw.registerModel({ id: 'm1', providerId: 'mock1' });
    ok('duplicate model rejected', dup.ok === false && dup.error.code === GW.ERR.DUPLICATE_MODEL, JSON.stringify(dup.error));
    const badProv = gw.registerModel({ id: 'm2', providerId: 'nope' });
    ok('missing provider rejected', badProv.ok === false && badProv.error.code === GW.ERR.PROVIDER_NOT_FOUND, JSON.stringify(badProv.error));
    const bad = gw.registerModel({ id: '' });
    ok('invalid model rejected', bad.ok === false, JSON.stringify(bad.error));
  });

  section('Model discovery / capability matching / selection');
  await safe('lists and selects models by capability/privacy/provider', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id: 'local-mock', locality: 'local', capabilities: ['chat','analysis'] }));
    gw.registerProvider(createMockProvider({ id: 'remote-mock', locality: 'remote', capabilities: ['chat','analysis'] }));
    gw.registerModel({ id: 'local-m', providerId: 'local-mock', capabilities: ['chat','analysis'] });
    gw.registerModel({ id: 'remote-m', providerId: 'remote-mock', capabilities: ['chat','analysis'] });
    gw.registerModel({ id: 'remote-extract', providerId: 'remote-mock', capabilities: ['extraction'] });
    ok('listModels all', gw.listModels().length === 3);
    ok('listModels by capability', gw.listModels({ capability: 'extraction' }).length === 1);
    const localOnly = gw.selectModels({ task:'chat', tenantId:'t1', capability:'chat', privacy: GW.PRIVACY.LOCAL_ONLY });
    ok('local_only selects local only', localOnly.length === 1 && localOnly[0].providerId === 'local-mock', JSON.stringify(localOnly));
    const remoteAllowed = gw.selectModels({ task:'chat', tenantId:'t1', capability:'chat', privacy: GW.PRIVACY.REMOTE_ALLOWED });
    ok('remote_allowed includes both (local first)', remoteAllowed.length === 2 && remoteAllowed[0].providerId === 'local-mock', JSON.stringify(remoteAllowed));
    const byProvider = gw.selectModels({ task:'chat', tenantId:'t1', capability:'chat', provider:'remote-mock', privacy: GW.PRIVACY.REMOTE_ALLOWED });
    ok('preferred provider filter', byProvider.length === 1 && byProvider[0].providerId === 'remote-mock', JSON.stringify(byProvider));
  });

  section('Request/response validation');
  await safe('rejects invalid request', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id: 'mock1' }));
    gw.registerModel({ id: 'm1', providerId: 'mock1', capabilities: ['chat'] });
    const r = await gw.generate({ task: 'chat' });
    ok('invalid request rejected', r.ok === false && r.code === GW.ERR.INVALID_REQUEST, JSON.stringify(r));
  });
  await safe('rejects invalid provider response shape', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider({ id: 'badp', locality:'local', capabilities:['chat'], generate: async () => ({ ok:true, text: 123 }) });
    gw.registerModel({ id: 'm1', providerId: 'badp', capabilities: ['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('invalid response rejected', r.ok === false && r.code === GW.ERR.VALIDATION_ERROR, JSON.stringify(r));
  });

  section('Mock provider execution (deterministic, no network)');
  await safe('mock provider returns deterministic response', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id: 'mock1', locality:'local', responseText: 'hello deterministic' }));
    gw.registerModel({ id: 'm1', providerId: 'mock1', capabilities: ['chat'] });
    const r1 = await gw.generate({ task:'chat', tenantId:'t1', prompt:'ping', capability:'chat', privacy:GW.PRIVACY.LOCAL_ONLY });
    const r2 = await gw.generate({ task:'chat', tenantId:'t1', prompt:'ping', capability:'chat', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('mock response ok', r1.ok === true && r1.text === 'hello deterministic', JSON.stringify(r1));
    ok('deterministic same text', r2.text === r1.text, r2.text);
    ok('usage present', r1.usage && r1.usage.available === true, JSON.stringify(r1.usage));
    ok('traceId present', typeof r1.traceId === 'string' && r1.traceId.startsWith('gw_'));
  });

  section('Provider errors / timeout / retry / fallback');
  await safe('returns provider error when not retryable', async () => {
    const gw = GW.createModelGateway({ maxRetries: 2 });
    const p = createMockProvider({ id: 'mock1', locality:'local', failFor: () => true, failureCode:'AUTH_ERROR', retryable:false, failureMessage:'bad auth' });
    gw.registerProvider(p);
    gw.registerModel({ id: 'm1', providerId: 'mock1', capabilities: ['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('non-retryable error returned', r.ok === false && r.code === 'AUTH_ERROR', JSON.stringify(r));
    ok('no retries on non-retryable', p.getCallCount() === 1, 'calls='+p.getCallCount());
  });
  await safe('retries retryable errors up to limit then fails', async () => {
    const gw = GW.createModelGateway({ maxRetries: 2 });
    const p = createMockProvider({ id: 'mock1', locality:'local', failFor: () => true, failureCode:'TEMPORARY_ERROR', retryable:true, failureMessage:'temp' });
    gw.registerProvider(p);
    gw.registerModel({ id: 'm1', providerId: 'mock1', capabilities: ['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('retryable eventually fails', r.ok === false, JSON.stringify(r));
    ok('retry count bounded (1 + maxRetries)', p.getCallCount() === 3, 'calls='+p.getCallCount());
  });
  await safe('falls back to next provider after retryable failure', async () => {
    const gw = GW.createModelGateway({ maxRetries: 0 });
    const bad = createMockProvider({ id: 'bad', locality:'local', failFor: () => true, failureCode:'TEMPORARY_ERROR', retryable:true, failureMessage:'temp' });
    const good = createMockProvider({ id: 'good', locality:'local', responseText: 'fallback ok' });
    gw.registerProvider(bad); gw.registerProvider(good);
    gw.registerModel({ id: 'm-bad', providerId: 'bad', capabilities: ['chat'] });
    gw.registerModel({ id: 'm-good', providerId: 'good', capabilities: ['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('fallback succeeded', r.ok === true && r.text === 'fallback ok', JSON.stringify(r));
    ok('fallback used second provider', r.provider === 'good', r.provider);
    ok('warnings record fallback', Array.isArray(r.warnings) && r.warnings.some(w=>String(w).includes('fallback_after')), JSON.stringify(r.warnings));
  });
  await safe('timeout produces timeout error', async () => {
    const gw = GW.createModelGateway({ defaultTimeoutMs: 20, maxRetries: 0 });
    const slow = createMockProvider({ id: 'slow', locality:'local', latencyMs: 100, responseText:'late' });
    gw.registerProvider(slow); gw.registerModel({ id:'m1', providerId:'slow', capabilities:['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('timeout returns error', r.ok === false && r.code === GW.ERR.TIMEOUT, JSON.stringify(r));
  });

  section('Privacy / local-only');
  await safe('local_only never falls back to remote provider', async () => {
    const gw = GW.createModelGateway({ maxRetries: 0 });
    const remote = createMockProvider({ id: 'remote', locality:'remote', responseText:'remote answer' });
    gw.registerProvider(remote);
    gw.registerModel({ id:'m-remote', providerId:'remote', capabilities:['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'secret', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('local_only blocks remote', r.ok === false && r.code === GW.ERR.PRIVACY_BLOCKED, JSON.stringify(r));
    ok('remote provider was not called', remote.getCallCount() === 0, 'calls='+remote.getCallCount());
  });

  section('Tenant context / limits / usage hooks');
  await safe('missing tenantId rejected', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id: 'mock1', locality:'local' }));
    gw.registerModel({ id:'m1', providerId:'mock1', capabilities:['chat'] });
    const r = await gw.generate({ task:'chat', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('missing tenant rejected', r.ok === false && r.code === GW.ERR.INVALID_REQUEST, JSON.stringify(r));
  });
  await safe('maxRequestsPerTenant limit enforced', async () => {
    const gw = GW.createModelGateway({ maxRequestsPerTenant: 1 });
    gw.registerProvider(createMockProvider({ id: 'mock1', locality:'local', responseText:'ok' }));
    gw.registerModel({ id:'m1', providerId:'mock1', capabilities:['chat'] });
    const r1 = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    const r2 = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi2', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('first request allowed', r1.ok === true, JSON.stringify(r1));
    ok('second blocked by tenant limit', r2.ok === false && r2.code === GW.ERR.LIMIT_EXCEEDED, JSON.stringify(r2));
  });
  await safe('beforeGenerate budget hook can block', async () => {
    const gw = GW.createModelGateway({ hooks: { beforeGenerate: async () => ({ allowed:false, reason:'quota exhausted', details:{remaining:0} }) } });
    gw.registerProvider(createMockProvider({ id: 'mock1', locality:'local', responseText:'ok' }));
    gw.registerModel({ id:'m1', providerId:'mock1', capabilities:['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('hook blocked request', r.ok === false && r.code === GW.ERR.LIMIT_EXCEEDED, JSON.stringify(r));
  });
  await safe('recordUsage hook called', async () => {
    let recorded = null;
    const gw = GW.createModelGateway({ hooks: { recordUsage: async (x) => { recorded = x; } } });
    gw.registerProvider(createMockProvider({ id: 'mock1', locality:'local', responseText:'ok', usage:{available:true,inputTokens:3,outputTokens:4,totalTokens:7} }));
    gw.registerModel({ id:'m1', providerId:'mock1', capabilities:['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('request succeeded', r.ok === true);
    ok('usage recorded', recorded && recorded.provider === 'mock1' && recorded.response.usage.totalTokens === 7, JSON.stringify(recorded && recorded.response && recorded.response.usage));
  });
  await safe('missing usage metadata reported as unavailable (not invented)', async () => {
    const gw = GW.createModelGateway();
    const rawProvider = { id:'raw', locality:'local', capabilities:['chat'], generate: async () => ({ ok:true, text:'ok', provider:'raw', model:'m1' }) }; // no usage
    gw.registerProvider(rawProvider);
    gw.registerModel({ id:'m1', providerId:'raw', capabilities:['chat'] });
    const r = await gw.generate({ task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY });
    ok('response ok', r.ok === true);
    ok('usage unavailable when missing', r.usage && r.usage.available === false, JSON.stringify(r.usage));
    ok('no invented cost', !('cost' in r.usage), JSON.stringify(r.usage));
  });

  section('OpenAI-compatible adapter mapping (mocked fetch, no network)');
  await safe('maps request and normalizes response', async () => {
    const originalFetch = global.fetch;
    const calls = [];
    global.fetch = async (url, opts) => {
      calls.push({ url, opts: { ...opts, body: JSON.parse(opts.body) } });
      return { ok:true, status:200, text: async () => JSON.stringify({ model:'gpt-test', choices:[{ message:{ content:'mapped ok' }, finish_reason:'stop' }], usage:{ prompt_tokens:5, completion_tokens:2, total_tokens:7 } }) };
    };
    try {
      const p = createOpenAICompatibleProvider({ id:'oai', baseUrl:'http://localhost:11434/v1', model:'llama-test', locality:'local' });
      const r = await p.generate({ task:'chat', tenantId:'t1', prompt:'hello', maxTokens:55, temperature:0.2, model:'llama-test' }, {});
      ok('mapped response ok', r.ok === true && r.text === 'mapped ok', JSON.stringify(r));
      ok('usage mapped', r.usage.totalTokens === 7, JSON.stringify(r.usage));
      ok('called correct endpoint', calls[0].url === 'http://localhost:11434/v1/chat/completions', calls[0].url);
      ok('mapped body model/messages/max_tokens', calls[0].opts.body.model === 'llama-test' && calls[0].opts.body.max_tokens === 55 && calls[0].opts.body.messages[0].content === 'hello', JSON.stringify(calls[0].opts.body));
      ok('provider locality is local as configured', p.locality === 'local');
    } finally { global.fetch = originalFetch; }
  });
  await safe('remote locality is not treated as local by API shape', async () => {
    const p = createOpenAICompatibleProvider({ id:'oai-remote', baseUrl:'https://example.com/v1', model:'x' });
    ok('default/remote stays remote', p.locality === 'remote', p.locality);
  });

  section('Cloudflare Workers AI adapter mapping (mocked binding, no network)');
  await safe('maps request and normalizes response', async () => {
    const calls = [];
    const p = createCloudflareWorkersAIProvider({ id:'cf', env: { run: async (model, input) => { calls.push({ model, input }); return { response: 'cf ok' }; } } });
    const r = await p.generate({ task:'chat', tenantId:'t1', model:'@cf/test', messages:[{role:'user',content:'hi'}], maxTokens:123, temperature:0.1 }, {});
    ok('cf response mapped', r.ok === true && r.text === 'cf ok', JSON.stringify(r));
    ok('cf run called with model/input', calls[0].model === '@cf/test' && calls[0].input.max_tokens === 123 && calls[0].input.messages[0].content === 'hi', JSON.stringify(calls[0]));
    ok('cf locality remote', p.locality === 'remote');
    ok('cf usage marked unavailable (not invented)', r.usage.available === false, JSON.stringify(r.usage));
  });

  section('Stage 4 compatibility (modelGateway.generate)');
  await safe('executeAgent works with formal gateway generate(request)', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id:'mock1', locality:'local', responseText:'gateway says hi' }));
    gw.registerModel({ id:'m1', providerId:'mock1', capabilities:['chat','analysis'] });
    const modelAgent = { ...businessAnalyticsAgent, id:'model-needed-demo', requiresModel:true, async execute({ modelGateway }) {
      const r = await modelGateway.generate({ task:'chat', tenantId:'t1', prompt:'hello', capability:'chat', privacy:GW.PRIVACY.LOCAL_ONLY });
      return { summary: r.text, insights:[], evidence:[{metric:'gateway',ok:r.ok}], confidence:0.9, limitations:[], recommendedActions:[] };
    }};
    const ctx = AgentFramework.createAgentContext({ tenant: { companyId: 't1' } }).context;
    const res = await AgentFramework.executeAgent(modelAgent, { input:{ question:'x' }, context: ctx, tenantId:'t1' }, { modelGateway: gw });
    ok('model-required agent succeeds with gateway', res.status === AgentFramework.EXECUTION_STATUS.SUCCEEDED, JSON.stringify({status:res.status, errors:res.errors}));
    ok('agent used gateway output', res.output && res.output.summary === 'gateway says hi', JSON.stringify(res.output));
    ok('metadata usedModelGateway true', res.metadata.usedModelGateway === true);
  });
  await safe('existing deterministic agent still works without gateway', async () => {
    const ctx = AgentFramework.createAgentContext({ tenant: { companyId: 't1' } }).context;
    const res = await AgentFramework.executeAgent(businessAnalyticsAgent, { input:{ question:'status' }, context: ctx, tenantId:'t1' }, {});
    ok('deterministic agent still succeeds', res.status === AgentFramework.EXECUTION_STATUS.SUCCEEDED, JSON.stringify({status:res.status, errors:res.errors}));
  });
  await safe('invalid gateway object rejected by Stage 4 guard', async () => {
    const modelAgent = { ...businessAnalyticsAgent, id:'model-needed-bad', requiresModel:true };
    const ctx = AgentFramework.createAgentContext({ tenant: { companyId: 't1' } }).context;
    const res = await AgentFramework.executeAgent(modelAgent, { input:{ question:'x' }, context: ctx, tenantId:'t1' }, { modelGateway: { nope:true } });
    ok('invalid gateway rejected', res.status === AgentFramework.EXECUTION_STATUS.FAILED, JSON.stringify({status:res.status, errors:res.errors}));
    ok('error code INVALID_MODEL_GATEWAY', res.errors.some(e=>e.code==='INVALID_MODEL_GATEWAY'), JSON.stringify(res.errors));
  });

  section('Original context/request immutability');
  await safe('generate does not mutate request object', async () => {
    const gw = GW.createModelGateway();
    gw.registerProvider(createMockProvider({ id:'mock1', locality:'local', responseText:'ok' }));
    gw.registerModel({ id:'m1', providerId:'mock1', capabilities:['chat'] });
    const req = { task:'chat', tenantId:'t1', prompt:'hi', privacy:GW.PRIVACY.LOCAL_ONLY, metadata:{a:1} };
    const before = JSON.stringify(req);
    await gw.generate(req);
    ok('request unchanged after generate', JSON.stringify(req) === before);
  });

  // summary
  const tests = results.filter(r=>r.kind==='test');
  const passed = tests.filter(t=>t.status==='PASS').length;
  const failed = tests.filter(t=>t.status==='FAIL').length;
  const skipped = tests.filter(t=>t.status==='NOT TESTED').length;
  const total = tests.length;
  console.log('');
  console.log('=== STAGE 5 MODEL GATEWAY TEST REPORT ===');
  console.log('Total: ' + total);
  console.log('Passed: ' + passed);
  console.log('Failed: ' + failed);
  console.log('Skipped/Not tested: ' + skipped);
  for (const r of results) {
    if (r.kind === 'section') { console.log('\\n--- ' + r.name + ' ---'); continue; }
    console.log(r.status + '\t' + r.name + (r.detail ? ' :: ' + r.detail : ''));
  }
  console.log('\\n=== SUMMARY ===');
  console.log(JSON.stringify({ total, passed, failed, skipped }, null, 2));
  process.exit(failed > 0 ? 1 : 0);
})();
