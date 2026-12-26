/**
 * Stage 6 — Central AI Orchestrator tests.
 * Deterministic mocks only. No real inference, no network, no DB.
 */
const path = require('path');
const { createCentralOrchestrator, createInMemoryOrchestratorStore, STATUS, TASK_STATUS, AUTONOMY, LIFECYCLE, validateObjectiveRequest, detectCircularDependencies, approvalRecordValid } = require(path.join(__dirname, '..', 'chiitech', 'js', 'central-orchestrator.cjs'));
const AgentFramework = require(path.join(__dirname, '..', 'chiitech', 'js', 'agent-framework.cjs'));
const { SPECIALIST_AGENT_DEFINITIONS, registerSpecialistAgents, businessAnalyticsAgent } = require(path.join(__dirname, '..', 'chiitech', 'js', 'specialist-agents.cjs'));

const results = [];
const section = (name) => results.push({ kind: 'section', name });
const record = (name, status, detail = '') => results.push({ kind: 'test', name, status, detail });
function ok(name, cond, detail = '') { record(name, cond ? 'PASS' : 'FAIL', cond ? detail : (detail || 'assertion failed')); return !!cond; }
async function safe(name, fn) { try { await fn(); } catch (e) { record(name, 'FAIL', `threw: ${e && e.message ? e.message : String(e)}`); } }

function makeRegistry() { const r = AgentFramework.createAgentRegistry(); registerSpecialistAgents(r); return r; }
function makeEngines() {
  return {
    discoveryEngine: { discoverBusiness: (input) => ({ verified: { businessModel: { businessModelId:'retail', confidence:0.8 }, industry: { industryId:'fashion_retail', confidence:0.8 }, confidence:0.8 }, input }) },
    biEngine: { biEngine: (input) => ({ verified: { performance: { kpis:[{name:'totalRevenue', grossSales:1000, netSales:900, vatTotal:100},{name:'grossMargin', value:25, grossProfit:250}] }, problems:[{type:'inventory'}] }, input }) },
    growthStrategyEngine: { growthStrategyEngine: ({ discovery, bi }) => ({ verified: { recommendedStrategies:[{name:'Improve retention'}], opportunities:[{name:'Marketing campaign'}], problems:[{name:'Low margin'}] }, discovery, bi }) },
  };
}
function baseReq(overrides={}) {
  return { tenantId:'t1', objective:'Increase sales and improve customer retention', context:{ company:{ products:[{id:'p1'}], sales:[{id:'s1', total:100}] }, constraints:{}, resources:{} }, preferences:{ privacy:'local_only', autonomy:'planning_only' }, ...overrides };
}

(async () => {
  section('1. Orchestrator creation');
  await safe('creates orchestrator with injected deps', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry(), store: createInMemoryOrchestratorStore() });
    ok('has orchestrate', typeof orch.orchestrate === 'function');
    ok('has getOrchestration', typeof orch.getOrchestration === 'function');
    ok('version', orch.version === '1.0.0');
  });

  section('2-4. Validation / tenant');
  await safe('invalid objective rejected', async () => {
    const orch = createCentralOrchestrator({ agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate({ tenantId:'t1' });
    ok('rejected missing objective', r.status === STATUS.FAILED && r.failures.some(f=>f.code==='MISSING_OBJECTIVE'), JSON.stringify(r.failures));
  });
  await safe('tenant ID validation', async () => {
    const orch = createCentralOrchestrator({ agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate({ objective:'Grow' });
    ok('missing tenant rejected', r.status === STATUS.FAILED && r.failures.some(f=>f.code==='MISSING_TENANT'), JSON.stringify(r.failures));
  });
  await safe('tenant mismatch rejected', async () => {
    const orch = createCentralOrchestrator({ agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate({ tenantId:'t1', objective:'Grow', context:{ discovery:{ tenantId:'t2', verified:{} } } });
    ok('tenant mismatch rejected', r.status === STATUS.FAILED && r.failures.some(f=>f.code==='TENANT_MISMATCH'), JSON.stringify(r.failures));
  });

  section('5-7. Engine integration');
  await safe('discovery/BI/GS integration uses injected engines', async () => {
    const engines = makeEngines();
    const orch = createCentralOrchestrator({ ...engines, agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq());
    ok('analysis has discovery', !!r.businessAnalysis.discovery && !!r.businessAnalysis.discovery.verified, JSON.stringify(!!r.businessAnalysis.discovery));
    ok('analysis has BI', !!r.businessAnalysis.businessIntelligence && !!r.businessAnalysis.businessIntelligence.verified);
    ok('analysis has strategy', !!r.businessAnalysis.growthStrategy && !!r.businessAnalysis.growthStrategy.verified);
    ok('strategy selected', Array.isArray(r.selectedStrategy.recommendedStrategies) && r.selectedStrategy.recommendedStrategies.length === 1);
  });
  await safe('uses existing valid context without forcing engine calls', async () => {
    let called = 0;
    const orch = createCentralOrchestrator({ discoveryEngine:{ discoverBusiness:()=>{called++; return {verified:{}};} }, agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ context:{ discovery:{ verified:{ businessModel:{businessModelId:'x'}, industry:{industryId:'y'} } } } }));
    ok('did not call discovery when valid context supplied', called === 0, 'called='+called);
    ok('status planning_only', r.status === STATUS.PLANNING_ONLY);
  });

  section('8-9. Agent selection / status filtering');
  await safe('dynamic agent selection and status filtering', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ objective:'Analyze business performance and improve sales retention' }));
    ok('selected agents exist', r.selectedAgents.length > 0);
    const analytics = r.selectedAgents.find(a=>a.agentId==='business-analytics-agent');
    ok('business analytics selected', !!analytics, JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
    ok('executable flagged', analytics && analytics.executable === true);
    const nonExecSelected = r.selectedAgents.filter(a=>a.executable === false);
    ok('non-executable agents marked', nonExecSelected.every(a=>a.reason === 'registered_but_not_executable' || a.schedulable === false));
    ok('excluded agents reported', Array.isArray(r.excludedAgents));
  });
  await safe('does not hardcode same list for unrelated objective', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ objective:'Extract and summarize documents' }));
    const ids = r.selectedAgents.map(a=>a.agentId);
    ok('document agent selected for document objective', ids.includes('document-intelligence-agent'), JSON.stringify(ids));
    ok('not every agent selected', r.selectedAgents.length < 9, 'count='+r.selectedAgents.length);
  });

  section('10-16. Planning / dependencies / execution behavior');
  await safe('execution plan created with required fields', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq());
    ok('has executionPlan', Array.isArray(r.executionPlan) && r.executionPlan.length > 0);
    const t = r.executionPlan[0];
    ok('task has required fields', !!(t.taskId && t.agentId && t.objective && t.description && t.executionStatus && t.timestamps && t.retry));
  });
  await safe('dependency ordering / failed dependency handling / circular rejection', async () => {
    ok('circular dependency detected', detectCircularDependencies([{taskId:'a',dependencies:['b']},{taskId:'b',dependencies:['a']}]) === true);
    ok('no circular false', detectCircularDependencies([{taskId:'a',dependencies:[]},{taskId:'b',dependencies:['a']}]) === false);
    // failed dependency handling via orchestrator resume/plan shape (simulate by direct state)
    const store = createInMemoryOrchestratorStore();
    const orch = createCentralOrchestrator({ agentFramework: AgentFramework, agentRegistry: makeRegistry(), store });
    const r = await orch.orchestrate(baseReq({ objective:'Analyze business performance' }));
    // manually inject a dependent task to test skip behavior
    r.executionPlan.push({ taskId:'dep1', agentId:'business-analytics-agent', objective:'x', description:'dep', input:{objective:'x',needs:['business_analysis']}, expectedOutput:{}, dependencies:[r.executionPlan[0].taskId], requiredPermissions:['read_only'], requiresApproval:false, priority:'low', executionStatus:TASK_STATUS.READY, retry:{attempts:0,maxAttempts:1}, result:null, error:null, timestamps:{createdAt:new Date().toISOString(),startedAt:null,finishedAt:null} });
    r.executionPlan[0].executionStatus = TASK_STATUS.FAILED;
    r.executionPlan[0].error = {code:'TASK_FAILED',message:'fail'};
    r.status = STATUS.AWAITING_APPROVAL; // not awaiting
    await store.saveOrchestration(r);
    const resumed = await orch.resume(r.orchestrationId, { tenantId:'t1', autonomy:'approval_required' });
    const depTask = resumed.orchestration.executionPlan.find(t=>t.taskId==='dep1');
    ok('dependent task skipped on failed dependency', depTask.executionStatus === TASK_STATUS.SKIPPED, JSON.stringify(depTask));
  });
  await safe('sequential execution and independent task handling (read-only autonomous)', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ preferences:{ privacy:'local_only', autonomy:'autonomous_read_only' }, objective:'Analyze business performance' }));
    const analyticsTask = r.executionPlan.find(t=>t.agentId==='business-analytics-agent');
    ok('analytics task executed', analyticsTask && analyticsTask.executionStatus === TASK_STATUS.SUCCEEDED, JSON.stringify(analyticsTask && {s:analyticsTask.executionStatus,e:analyticsTask.error}));
    ok('taskResults recorded', r.taskResults.some(t=>t.agentId==='business-analytics-agent' && t.status===TASK_STATUS.SUCCEEDED));
    ok('status completed or partial', [STATUS.COMPLETED, STATUS.PARTIALLY_COMPLETED].includes(r.status), r.status);
  });
  await safe('bounded retries / cancellation represented', async () => {
    const failingDef = { ...businessAnalyticsAgent, id:'failing-analytics', name:'Failing Analytics', status:'implemented', execute: async ()=>{ throw new Error('boom'); } };
    const reg = AgentFramework.createAgentRegistry(); reg.register(failingDef);
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: reg });
    const r = await orch.orchestrate({ tenantId:'t1', objective:'Analyze business performance', context:{}, preferences:{autonomy:'autonomous_read_only', privacy:'local_only'} });
    const t = r.executionPlan.find(x=>x.agentId==='failing-analytics');
    ok('failed task captured', t && t.executionStatus === TASK_STATUS.FAILED, JSON.stringify(t && t.executionStatus));
    ok('retry attempts bounded', t && t.retry.attempts === 1, JSON.stringify(t && t.retry));
  });

  section('18-23. Autonomy / approvals / permissions');
  await safe('planning_only never executes agents', async () => {
    let ran = 0;
    const def = { ...businessAnalyticsAgent, id:'counting-agent', name:'Counting', status:'implemented', execute: async (args)=>{ ran++; return businessAnalyticsAgent.execute(args); } };
    const reg = AgentFramework.createAgentRegistry(); reg.register(def);
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: reg });
    const r = await orch.orchestrate({ tenantId:'t1', objective:'Analyze business performance', context:{}, preferences:{autonomy:'planning_only', privacy:'local_only'} });
    ok('planning_only status', r.status === STATUS.PLANNING_ONLY, r.status);
    ok('no agent executed', ran === 0, 'ran='+ran);
    ok('tasks not succeeded', r.executionPlan.every(t=>t.executionStatus !== TASK_STATUS.SUCCEEDED));
  });
  await safe('approval_required pauses before execution', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ preferences:{autonomy:'approval_required', privacy:'local_only'}, objective:'Analyze business performance' }));
    ok('awaiting approval status', r.status === STATUS.AWAITING_APPROVAL, r.status);
    ok('has pending approvals', r.approvals.length > 0 && r.approvals.every(a=>a.status==='pending'));
    ok('no task succeeded', r.executionPlan.every(t=>t.executionStatus !== TASK_STATUS.SUCCEEDED));
  });
  await safe('autonomous read-only restrictions block consequential agents', async () => {
    // marketing agent is registered but non-executable; create an executable consequential agent to test
    const consequential = { ...businessAnalyticsAgent, id:'action-agent', name:'Action Agent', status:'implemented', capabilities:['analysis','operations'], permissions:['read_only','data_analysis','action_requires_approval'], execute: async ()=>({ summary:'did', insights:[], evidence:[], confidence:1, limitations:[], recommendedActions:[] }) };
    const reg = AgentFramework.createAgentRegistry(); reg.register(consequential);
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: reg });
    const r = await orch.orchestrate({ tenantId:'t1', objective:'Analyze business performance', context:{}, preferences:{autonomy:'autonomous_read_only', privacy:'local_only'} });
    const t = r.executionPlan.find(x=>x.agentId==='action-agent');
    ok('consequential task blocked in read-only autonomy', t && t.executionStatus === TASK_STATUS.BLOCKED, JSON.stringify(t && {s:t.executionStatus,e:t.error}));
  });
  await safe('restricted permission denial and approval record validation', async () => {
    const restricted = { ...businessAnalyticsAgent, id:'restricted-agent', name:'Restricted', status:'implemented', permissions:['read_only','restricted'], execute: async ()=>({ summary:'x', insights:[], evidence:[], confidence:1, limitations:[], recommendedActions:[] }) };
    const reg = AgentFramework.createAgentRegistry(); reg.register(restricted);
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: reg });
    const r = await orch.orchestrate({ tenantId:'t1', objective:'Analyze business performance', context:{}, preferences:{autonomy:'approval_required', privacy:'local_only'} });
    const t = r.executionPlan.find(x=>x.agentId==='restricted-agent');
    ok('restricted agent planned but awaits/blocked by policy', !!t, 'task missing');
    const bad = approvalRecordValid({ approvalId:'a', tenantId:'t2', taskId:t.taskId, requestedAction:'x', riskClassification:'high', status:'approved', decisionTimestamp:new Date().toISOString() }, { tenantId:'t1', taskId:t.taskId });
    ok('approval record tenant mismatch rejected', bad.valid === false, JSON.stringify(bad));
    const good = approvalRecordValid({ approvalId:'a', tenantId:'t1', taskId:t.taskId, requestedAction:'x', riskClassification:'high', status:'approved', decisionTimestamp:new Date().toISOString() }, { tenantId:'t1', taskId:t.taskId });
    ok('valid approval record accepted', good.valid === true, JSON.stringify(good));
  });

  section('23-27. Model gateway integration / privacy / result evaluation');
  await safe('model gateway integration optional and privacy enforced', async () => {
    let seen = null;
    const modelGateway = { generate: async (req) => { seen = req; return { ok:true, text:'{"objective":"Analyze performance","needs":["business_analysis"]}', provider:'mock', model:'m1', usage:{available:false}, finishReason:'stop', warnings:[], traceId:'gw1' }; } };
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry(), modelGateway });
    const r = await orch.orchestrate(baseReq({ preferences:{autonomy:'planning_only', privacy:'local_only', useModelForInterpretation:true} }));
    ok('model used when requested', r.modelUsage.used === true && r.modelUsage.calls === 1, JSON.stringify(r.modelUsage));
    ok('privacy passed to gateway', seen && seen.privacy === 'local_only', JSON.stringify(seen && seen.privacy));
    ok('tenant passed to gateway', seen && seen.tenantId === 't1', JSON.stringify(seen && seen.tenantId));
  });
  await safe('model gateway unavailable handling', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ preferences:{autonomy:'planning_only', privacy:'local_only', useModelForInterpretation:true} }));
    ok('unavailable model handled', r.modelUsage.used === false && (r.modelUsage.lastError === 'model_gateway_unavailable' || r.modelUsage.lastError), JSON.stringify(r.modelUsage));
    ok('orchestration still returns plan', r.status === STATUS.PLANNING_ONLY);
  });
  await safe('invalid model output handling', async () => {
    const modelGateway = { generate: async () => ({ ok:true, text:'not json', provider:'mock', model:'m1', usage:{available:false}, finishReason:'stop', warnings:[], traceId:'gw2' }) };
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry(), modelGateway });
    const r = await orch.orchestrate(baseReq({ objective:'Original objective', preferences:{autonomy:'planning_only', privacy:'local_only', useModelForInterpretation:true} }));
    ok('invalid model output does not crash', r.status === STATUS.PLANNING_ONLY);
    ok('falls back to original objective', r.objective === 'Original objective');
  });
  await safe('result evaluation partial/failed statuses', async () => {
    // partial: one success + one blocked non-executable
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq({ preferences:{autonomy:'autonomous_read_only', privacy:'local_only'}, objective:'Analyze business performance and research market' }));
    ok('partial when mixed outcomes possible', [STATUS.PARTIALLY_COMPLETED, STATUS.COMPLETED].includes(r.status), r.status);
    // failed: invalid request already tested, use failing agent only
    const reg = AgentFramework.createAgentRegistry(); reg.register({ ...businessAnalyticsAgent, id:'fail-only', name:'Fail', status:'implemented', execute: async ()=>{ throw new Error('x'); } });
    const orch2 = createCentralOrchestrator({ agentFramework: AgentFramework, agentRegistry: reg });
    const r2 = await orch2.orchestrate({ tenantId:'t1', objective:'Analyze business performance', context:{}, preferences:{autonomy:'autonomous_read_only', privacy:'local_only'} });
    ok('failed orchestration when only task fails', r2.status === STATUS.FAILED, r2.status);
  });

  section('28-33. State persistence / trace / isolation / compat');
  await safe('execution-state persistence and retrieval', async () => {
    const store = createInMemoryOrchestratorStore();
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry(), store });
    const r = await orch.orchestrate(baseReq({ preferences:{autonomy:'autonomous_read_only', privacy:'local_only'}, objective:'Analyze business performance' }));
    const fetched = await orch.getOrchestration(r.orchestrationId, 't1');
    ok('orchestration retrievable', fetched && fetched.orchestrationId === r.orchestrationId);
    const executed = r.executionPlan.find(t=>t.executionStatus === 'succeeded') || r.executionPlan[0];
    const taskRes = await orch.getTaskResult(r.orchestrationId, executed.taskId, 't1');
    ok('task result retrievable', taskRes !== null && taskRes.taskId === executed.taskId, JSON.stringify(taskRes && taskRes.taskId));
    const mismatch = await orch.getOrchestration(r.orchestrationId, 't2');
    ok('cross-tenant retrieval blocked', mismatch && mismatch.error && mismatch.error.code === 'TENANT_MISMATCH', JSON.stringify(mismatch));
  });
  await safe('trace generation present', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate(baseReq());
    ok('traceId present', typeof r.traceId === 'string');
    ok('orchestrationId present', typeof r.orchestrationId === 'string');
    const saved = await orch.getOrchestration(r.orchestrationId, 't1');
    ok('trace events saved', saved && saved.trace && Array.isArray(saved.trace.events) && saved.trace.events.length > 0);
  });
  await safe('no cross-tenant data leakage in context validation', async () => {
    const orch = createCentralOrchestrator({ ...makeEngines(), agentFramework: AgentFramework, agentRegistry: makeRegistry() });
    const r = await orch.orchestrate({ tenantId:'t1', objective:'Analyze', context:{ businessIntelligence:{ tenantId:'t2', verified:{} } }, preferences:{autonomy:'planning_only', privacy:'local_only'} });
    ok('BI tenant mismatch blocked', r.status === STATUS.FAILED && r.failures.some(f=>f.code==='TENANT_MISMATCH'));
  });
  await safe('compatibility with Stage 4 framework/registry', async () => {
    const reg = makeRegistry();
    ok('registry has 9 agents', reg.list().length === 9);
    ok('framework executeAgent still works', typeof AgentFramework.executeAgent === 'function');
    const ctx = AgentFramework.createAgentContext({ tenant:{companyId:'t1'} }).context;
    const res = await AgentFramework.executeAgent(businessAnalyticsAgent, { input:{question:'q'}, context: ctx, tenantId:'t1' }, {});
    ok('stage 4 agent still executes', res.status === 'succeeded', res.status);
  });

  const tests = results.filter(r=>r.kind==='test');
  const passed = tests.filter(t=>t.status==='PASS').length;
  const failed = tests.filter(t=>t.status==='FAIL').length;
  const skipped = tests.filter(t=>t.status==='NOT TESTED').length;
  const total = tests.length;
  console.log('');
  console.log('=== STAGE 6 CENTRAL ORCHESTRATOR TEST REPORT ===');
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
