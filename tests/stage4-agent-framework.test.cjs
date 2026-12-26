/**
 * Stage 4 Specialist Agent Framework tests.
 * No DB, no paid APIs, no production data.
 */
const path = require('path');
const F = require(path.join(__dirname, '..', 'chiitech', 'js', 'agent-framework.cjs'));
const { SPECIALIST_AGENT_DEFINITIONS, registerSpecialistAgents, businessAnalyticsAgent } = require(path.join(__dirname, '..', 'chiitech', 'js', 'specialist-agents.cjs'));
const { discoverBusiness } = require(path.join(__dirname, '..', 'chiitech', 'js', 'discovery.cjs'));
const { biEngine } = require(path.join(__dirname, '..', 'chiitech', 'js', 'bi-engine.cjs'));
const { growthStrategyEngine } = require(path.join(__dirname, '..', 'chiitech', 'js', 'growth-strategy-engine.cjs'));

const results = [];
const section = (name) => results.push({ kind: 'section', name });
const record = (name, status, detail = '') => results.push({ kind: 'test', name, status, detail });
function ok(name, cond, detail = '') { record(name, cond ? 'PASS' : 'FAIL', cond ? detail : (detail || 'assertion failed')); return !!cond; }
function skip(name, detail) { record(name, 'NOT TESTED', detail); }
async function safe(name, fn) { try { await fn(); } catch (e) { record(name, 'FAIL', `threw: ${e && e.message ? e.message : String(e)}`); } }

(async () => {
  section('Agent contract validation');
  await safe('validates a correct definition', async () => {
    const v = F.validateAgentDefinition(businessAnalyticsAgent);
    ok('definition valid', v.valid === true, 'errors='+JSON.stringify(v.errors));
  });
  await safe('rejects invalid definition', async () => {
    const v = F.validateAgentDefinition({ id: '', name: 'x' });
    ok('invalid definition rejected', v.valid === false, 'valid='+v.valid);
    ok('invalid definition has errors', Array.isArray(v.errors) && v.errors.length > 0, 'errors='+JSON.stringify(v.errors));
  });

  section('Registry');
  await safe('registers agents and prevents duplicates', async () => {
    const reg = F.createAgentRegistry();
    const r1 = reg.register(businessAnalyticsAgent);
    ok('register ok', r1.ok === true, 'err='+JSON.stringify(r1.errors));
    const r2 = reg.register(businessAnalyticsAgent);
    ok('duplicate rejected', r2.ok === false, 'ok='+r2.ok);
    ok('duplicate error code', r2.errors[0].code === 'DUPLICATE_AGENT', 'code='+JSON.stringify(r2.errors[0]));
  });
  await safe('retrieves and lists agents', async () => {
    const reg = F.createAgentRegistry();
    registerSpecialistAgents(reg);
    ok('registry size 9', reg.size() === 9, 'size='+reg.size());
    const got = reg.get('business-analytics-agent');
    ok('get by id works', !!got && got.name === 'Business Analytics Agent', 'got='+JSON.stringify(got && got.name));
    ok('get missing returns null', reg.get('nope') === null, 'expected null');
    ok('list returns all', reg.list().length === 9, 'len='+reg.list().length);
  });
  await safe('discovers by capability and industry', async () => {
    const reg = F.createAgentRegistry();
    registerSpecialistAgents(reg);
    const analysis = reg.findByCapability(F.CAPABILITY.ANALYSIS);
    ok('findByCapability returns matches', analysis.length >= 2, 'len='+analysis.length);
    ok('findByCapability includes business analytics', analysis.some(a=>a.id==='business-analytics-agent'), 'ids='+analysis.map(a=>a.id).join(','));
    const comms = reg.findByCapability(F.CAPABILITY.COMMUNICATION);
    ok('communication capability discovered', comms.some(a=>a.id==='customer-engagement-agent'), 'ids='+comms.map(a=>a.id).join(','));
    const ind = reg.findByIndustry('retail');
    ok('industry wildcard matches', ind.length === 9, 'len='+ind.length);
  });

  section('Context + tenant isolation');
  await safe('creates valid tenant-scoped context', async () => {
    const r = F.createAgentContext({ tenant: { companyId: 'co-1', workspaceName: 'A' }, actor: { id:'u1', role:'company_admin' } });
    ok('context valid', r.valid === true, 'errors='+JSON.stringify(r.errors));
    ok('context has tenant companyId', r.context.tenant.companyId === 'co-1', 'tenant='+JSON.stringify(r.context.tenant));
    ok('context version set', r.context.contextVersion === '1.0.0', 'v='+r.context.contextVersion);
  });
  await safe('rejects missing tenant and mismatched tenant', async () => {
    const missing = F.createAgentContext({});
    ok('missing tenant invalid', missing.valid === false, 'valid='+missing.valid);
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const mismatch = F.validateContextForExecution(ctx, { tenantId: 'co-2' });
    ok('tenant mismatch rejected', mismatch.valid === false, 'valid='+mismatch.valid);
    ok('tenant mismatch error code', mismatch.errors[0].code === 'TENANT_MISMATCH', 'code='+mismatch.errors[0].code);
    const okSame = F.validateContextForExecution(ctx, { tenantId: 'co-1' });
    ok('same tenant accepted', okSame.valid === true, 'errors='+JSON.stringify(okSame.errors));
  });

  section('Input/output/permission validation');
  await safe('validates input schema', async () => {
    const bad = F.validateAgentInput(businessAnalyticsAgent, {});
    ok('missing required input rejected', bad.valid === false, 'valid='+bad.valid);
    const badType = F.validateAgentInput(businessAnalyticsAgent, { question: 123 });
    ok('wrong input type rejected', badType.valid === false, 'valid='+badType.valid);
    const good = F.validateAgentInput(businessAnalyticsAgent, { question: 'How is margin?' });
    ok('valid input accepted', good.valid === true, 'errors='+JSON.stringify(good.errors));
  });
  await safe('validates output schema', async () => {
    const bad = F.validateAgentOutput(businessAnalyticsAgent, { summary: 'x' });
    ok('missing output fields rejected', bad.valid === false, 'valid='+bad.valid);
    const good = F.validateAgentOutput(businessAnalyticsAgent, { summary:'x', insights:[], evidence:[], confidence:0.5, limitations:[], recommendedActions:[] });
    ok('valid output accepted', good.valid === true, 'errors='+JSON.stringify(good.errors));
  });
  await safe('enforces permission/approval boundaries', async () => {
    const restricted = { ...businessAnalyticsAgent, id:'restricted-test', permissions:[F.PERMISSION.READ_ONLY, F.PERMISSION.RESTRICTED] };
    const p1 = F.checkPermissions(restricted, { grantedPermissions: [F.PERMISSION.READ_ONLY] });
    ok('restricted denied without grant', p1.valid === false, 'valid='+p1.valid);
    const p2 = F.checkPermissions(restricted, { grantedPermissions: [F.PERMISSION.RESTRICTED] });
    ok('restricted allowed with grant', p2.valid === true, 'errors='+JSON.stringify(p2.errors));

    const needsApproval = { ...businessAnalyticsAgent, id:'approval-test', permissions:[F.PERMISSION.READ_ONLY, F.PERMISSION.ACTION_REQUIRES_APPROVAL] };
    const a1 = F.checkPermissions(needsApproval, { grantedPermissions: [] });
    ok('approval required blocks without approval', a1.valid === false, 'valid='+a1.valid);
    const a2 = F.checkPermissions(needsApproval, { approval: { approved: true } });
    ok('approval allows when approved', a2.valid === true, 'errors='+JSON.stringify(a2.errors));
  });

  section('Execution lifecycle');
  await safe('executes implemented agent successfully', async () => {
    const reg = F.createAgentRegistry();
    registerSpecialistAgents(reg);
    const agent = reg.get('business-analytics-agent');
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const res = await F.executeAgent(agent, { input: { question: 'How is the business doing?' }, context: ctx, tenantId: 'co-1' });
    ok('status succeeded', res.status === F.EXECUTION_STATUS.SUCCEEDED, 'status='+res.status+' errors='+JSON.stringify(res.errors));
    ok('has trace', Array.isArray(res.trace) && res.trace.length >= 4, 'trace='+res.trace.length);
    ok('trace contains validate/execute/output', res.trace.some(t=>t.step==='validate_input') && res.trace.some(t=>t.step==='execute') && res.trace.some(t=>t.step==='validate_output'), 'steps='+res.trace.map(t=>t.step).join(','));
    ok('output has summary', !!res.output && typeof res.output.summary === 'string', 'output='+JSON.stringify(res.output));
    ok('metadata tenant scoped', res.metadata && res.metadata.tenantId === 'co-1', 'meta='+JSON.stringify(res.metadata));
  });
  await safe('blocks planned/unimplemented agent', async () => {
    const reg = F.createAgentRegistry();
    const planned = { id:'planned-demo-agent', name:'Planned Demo', description:'planned', version:'1.0.0', supportedIndustries:['*'], supportedBusinessModels:['*'], capabilities:[F.CAPABILITY.ANALYSIS], requiredInput:['objective'], optionalInput:[], inputSchema:{required:['objective'],properties:{objective:{type:'string'}}}, outputSchema:{required:['summary'],properties:{summary:{type:'string'}}}, permissions:[F.PERMISSION.READ_ONLY], status:'planned' };
    reg.register(planned);
    const agent = reg.get('planned-demo-agent');
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const res = await F.executeAgent(agent, { input: { objective: 'extract invoice' }, context: ctx, tenantId: 'co-1' });
    ok('planned agent blocked', res.status === F.EXECUTION_STATUS.BLOCKED, 'status='+res.status);
    ok('blocked reason present', res.errors.some(e=>e.code==='AGENT_UNAVAILABLE' || e.code==='NOT_IMPLEMENTED'), 'errors='+JSON.stringify(res.errors));
  });
  await safe('fails on invalid input and tenant mismatch', async () => {
    const agent = businessAnalyticsAgent;
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const badInput = await F.executeAgent(agent, { input: {}, context: ctx, tenantId: 'co-1' });
    ok('invalid input fails', badInput.status === F.EXECUTION_STATUS.FAILED, 'status='+badInput.status);
    const mismatch = await F.executeAgent(agent, { input: { question: 'x' }, context: ctx, tenantId: 'co-2' });
    ok('tenant mismatch fails/blocked', mismatch.status === F.EXECUTION_STATUS.FAILED, 'status='+mismatch.status);
    ok('tenant mismatch error', mismatch.errors.some(e=>e.code==='TENANT_MISMATCH'), 'errors='+JSON.stringify(mismatch.errors));
  });
  await safe('handles execution error gracefully', async () => {
    const badAgent = { ...businessAnalyticsAgent, id:'boom-agent', async execute(){ throw new Error('boom'); } };
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const res = await F.executeAgent(badAgent, { input: { question: 'x' }, context: ctx, tenantId: 'co-1' });
    ok('execution error returns failed', res.status === F.EXECUTION_STATUS.FAILED, 'status='+res.status);
    ok('execution error captured', res.errors.some(e=>e.code==='EXECUTION_ERROR'), 'errors='+JSON.stringify(res.errors));
  });

  section('Model-provider independence');
  await safe('works without model gateway (no provider required)', async () => {
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const res = await F.executeAgent(businessAnalyticsAgent, { input: { question: 'status' }, context: ctx, tenantId: 'co-1' }, {});
    ok('succeeds without gateway', res.status === F.EXECUTION_STATUS.SUCCEEDED, 'status='+res.status);
    ok('metadata shows no gateway used', res.metadata.usedModelGateway === false, 'meta='+JSON.stringify(res.metadata));
  });
  await safe('accepts injected model gateway interface (mock)', async () => {
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const mockGateway = { generate: async () => ({ text: 'mock' }) };
    const res = await F.executeAgent(businessAnalyticsAgent, { input: { question: 'status' }, context: ctx, tenantId: 'co-1' }, { modelGateway: mockGateway });
    ok('succeeds with mock gateway', res.status === F.EXECUTION_STATUS.SUCCEEDED, 'status='+res.status);
    ok('metadata shows gateway used', res.metadata.usedModelGateway === true, 'meta='+JSON.stringify(res.metadata));
  });
  await safe('blocks model-required agent when gateway missing', async () => {
    const modelAgent = { ...businessAnalyticsAgent, id:'model-needed', requiresModel:true };
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-1' } }).context;
    const res = await F.executeAgent(modelAgent, { input: { question: 'x' }, context: ctx, tenantId: 'co-1' }, {});
    ok('blocked when gateway missing', res.status === F.EXECUTION_STATUS.BLOCKED, 'status='+res.status);
    ok('blocked reason is MODEL_GATEWAY_REQUIRED', res.errors.some(e=>e.code==='MODEL_GATEWAY_REQUIRED'), 'errors='+JSON.stringify(res.errors));
  });

  section('Compatibility with Discovery/BI/GS outputs');
  await safe('executes using real engine outputs as context', async () => {
    const input = {
      products:[{id:'p1',name:'Basic Monthly Plan',category:'Software Subscription',price:15000,cost:1000,stock:0},{id:'p2',name:'Professional Monthly Plan',category:'Software Subscription',price:45000,cost:2000,stock:0}],
      customers:[{id:'c1',name:'SME A',totalSpent:60000,visits:4}],
      sales:[{id:'s1',customerId:'c1',total:16125,subtotal:15000,vat:1125,status:'completed',date:'2026-12-01',items:[{name:'Basic Monthly Plan',qty:1,price:15000}]}],
      expenses:[{id:'e1',category:'Cloud Hosting',amount:5000,date:'2026-12-01'}]
    };
    const discovery = discoverBusiness(input);
    const bi = biEngine(input);
    const growthStrategy = growthStrategyEngine({ discovery, bi, goals:[], constraints:{}, resources:{}, context:'test' });
    const ctx = F.createAgentContext({ tenant: { companyId: 'co-saas-1' }, discovery, bi, growthStrategy, objectives:['grow MRR'], constraints:{ budget:'low' }, resources:{ team:1 } }).context;
    ok('context from engines valid', !!ctx.discovery && !!ctx.bi && !!ctx.growthStrategy, 'missing engine outputs');
    const res = await F.executeAgent(businessAnalyticsAgent, { input: { question: 'What is performance?' }, context: ctx, tenantId: 'co-saas-1' });
    ok('engine-context execution succeeded', res.status === F.EXECUTION_STATUS.SUCCEEDED, 'status='+res.status+' errors='+JSON.stringify(res.errors));
    ok('evidence includes revenue/margin', res.output.evidence.some(e=>e.metric==='totalRevenue') && res.output.evidence.some(e=>e.metric==='grossMargin'), 'evidence='+JSON.stringify(res.output.evidence));
    ok('tenant metadata preserved', res.metadata.tenantId === 'co-saas-1', 'tenant='+res.metadata.tenantId);
  });

  section('Registry contains all 9 initial specialist definitions');
  await safe('all 9 registered with required statuses', async () => {
    const reg = F.createAgentRegistry();
    registerSpecialistAgents(reg);
    const ids = reg.list().map(a=>a.id).sort();
    const expected = ['business-analytics-agent','customer-engagement-agent','document-intelligence-agent','inventory-procurement-agent','market-research-agent','marketing-agent','partnership-outreach-agent','sales-order-management-agent','supplier-intelligence-agent'];
    ok('all 9 present', JSON.stringify(ids) === JSON.stringify(expected), 'ids='+JSON.stringify(ids));
    const implemented = reg.list().filter(a=>a.status==='implemented');
    const registered = reg.list().filter(a=>a.status==='registered');
    // Stages 7-10 implement all 9 specialist agents.
    ok('business-analytics-agent implemented', implemented.some(a=>a.id==='business-analytics-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('market-research-agent implemented (Stage 7)', implemented.some(a=>a.id==='market-research-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('supplier-intelligence-agent implemented (Stage 7)', implemented.some(a=>a.id==='supplier-intelligence-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('partnership-outreach-agent implemented (Stage 8)', implemented.some(a=>a.id==='partnership-outreach-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('marketing-agent implemented (Stage 8)', implemented.some(a=>a.id==='marketing-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('customer-engagement-agent implemented (Stage 9)', implemented.some(a=>a.id==='customer-engagement-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('sales-order-management-agent implemented (Stage 9)', implemented.some(a=>a.id==='sales-order-management-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('inventory-procurement-agent implemented (Stage 10)', implemented.some(a=>a.id==='inventory-procurement-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('document-intelligence-agent implemented (Stage 10)', implemented.some(a=>a.id==='document-intelligence-agent'), 'implemented='+implemented.map(a=>a.id).join(','));
    ok('no remaining planned agents among the 9', registered.length === 0, 'registered='+registered.map(a=>a.id).join(','));
  });

  // summary
  const tests = results.filter(r=>r.kind==='test');
  const passed = tests.filter(t=>t.status==='PASS').length;
  const failed = tests.filter(t=>t.status==='FAIL').length;
  const skipped = tests.filter(t=>t.status==='NOT TESTED').length;
  const total = tests.length;
  console.log('');
  console.log('=== STAGE 4 AGENT FRAMEWORK TEST REPORT ===');
  console.log('Total: ' + total);
  console.log('Passed: ' + passed);
  console.log('Failed: ' + failed);
  console.log('Skipped/Not tested: ' + skipped);
  for (const r of results) {
    if (r.kind === 'section') { console.log('\n--- ' + r.name + ' ---'); continue; }
    console.log(r.status + '\t' + r.name + (r.detail ? ' :: ' + r.detail : ''));
  }
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({ total, passed, failed, skipped }, null, 2));
  process.exit(failed > 0 ? 1 : 0);
})();
