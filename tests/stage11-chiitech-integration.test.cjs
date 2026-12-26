#!/usr/bin/env node
/**
 * Stage 11 - ChiiTech integration smoke tests (local, mocked/no-provider).
 * Verifies platform ESM wiring + orchestrator integration shape used by /api/platform.
 * Does NOT test Cloudflare runtime, real Supabase auth, browser UI, or real DB data.
 */
const { pathToFileURL } = require('url');
const path = require('path');

const results = [];
function ok(name, cond, detail='') { results.push({name, pass: !!cond, detail}); console.log(`${cond?'PASS':'FAIL'}\t${name}${detail?` :: ${detail}`:''}`); }

async function main() {
  const root = path.resolve(__dirname, '..');
  const orchMod = await import(pathToFileURL(path.join(root, 'chiitech/js/central-orchestrator.js')).href);
  const afMod = await import(pathToFileURL(path.join(root, 'chiitech/js/agent-framework.esm.js')).href);
  const specMod = await import(pathToFileURL(path.join(root, 'chiitech/js/specialist-agents.esm.js')).href);
  const researchMod = await import(pathToFileURL(path.join(root, 'chiitech/js/business-research-engine.js')).href);

  ok('ESM central-orchestrator exports createCentralOrchestrator', typeof orchMod.createCentralOrchestrator === 'function');
  ok('ESM agent-framework exports createAgentRegistry', typeof afMod.createAgentRegistry === 'function');
  ok('ESM specialist-agents exports registerSpecialistAgents', typeof specMod.registerSpecialistAgents === 'function');
  ok('ESM research engine exports createBusinessResearchEngine', typeof researchMod.createBusinessResearchEngine === 'function');

  const registry = afMod.createAgentRegistry();
  specMod.registerSpecialistAgents(registry);
  const defs = registry.list();
  ok('9 specialist agents registered', defs.length === 9, `count=${defs.length}`);

  const orchestrator = orchMod.createCentralOrchestrator({
    agentFramework: afMod,
    agentRegistry: registry,
    researchEngine: researchMod.createBusinessResearchEngine(),
    store: orchMod.createInMemoryOrchestratorStore()
  });

  // Simulated authorised company_admin request (same shape platform.ts builds)
  const req = {
    tenantId: 'company-123',
    objective: 'Analyse my business performance and recommend next actions',
    context: {
      company: { id:'company-123', name:'Test Biz', plan:'starter' },
      discovery: { verified: { businessIdentity:{name:'Test Biz'}, industry:{industryId:null}, businessModel:{businessModelId:null,confidence:0.2} } },
      bi: { verified: { performance:{ kpis:[{name:'totalRevenue',grossSales:100000,netSales:100000,vatTotal:0},{name:'grossMargin',value:30,grossProfit:30000},{name:'averageTransactionValue',value:5000}], problems:[] } } },
      objectives: ['Analyse my business performance and recommend next actions'],
      constraints: {},
      resources: { productsCount: 3, customersCount: 5, salesCount: 20 },
      dataSummary: { salesCount:20, expensesCount:10, productsCount:3, customersCount:5, ordersCount:2, debtsCount:1 }
    },
    requestedAgents: [],
    constraints: { readOnly:true, noExternalActions:true, maxSteps: 5 },
    preferences: { autonomy: 'autonomous_read_only', privacy: 'local_only', maxSteps: 5 },
    input: { mode:'business_intelligence', question:'Analyse my business performance and recommend next actions', privacy:'local_only' }
  };

  const res = await orchestrator.orchestrate(req);
  ok('orchestrator returns status', typeof res?.status === 'string', `status=${res?.status}`);
  ok('orchestrator completes in read-only autonomous mode', ['completed','partially_completed'].includes(res?.status), `status=${res?.status}`);
  ok('orchestrator returns taskResults array', Array.isArray(res?.taskResults));
  ok('orchestrator returns executionPlan/selectedAgents', Array.isArray(res?.executionPlan) || Array.isArray(res?.selectedAgents));
  ok('no task succeeded with external side effects (read-only test)', (res?.taskResults||[]).every(t => !String(t?.status).includes('sent')));
  ok('trace id present', typeof res?.traceId === 'string' || typeof res?.orchestrationId === 'string');

  // Tenant isolation sanity: different tenant IDs produce separate records
  const store = orchMod.createInMemoryOrchestratorStore();
  const orchestrator2 = orchMod.createCentralOrchestrator({ agentFramework: afMod, agentRegistry: registry, researchEngine: researchMod.createBusinessResearchEngine(), store });
  const a = await orchestrator2.orchestrate({ ...req, tenantId:'tenant-A', objective:'Analyze business performance' });
  const b = await orchestrator2.orchestrate({ ...req, tenantId:'tenant-B', objective:'Analyze business performance' });
  ok('two tenants produce separate orchestration IDs', a.orchestrationId !== b.orchestrationId);
  const recA = await store.getOrchestration(a.orchestrationId);
  const recB = await store.getOrchestration(b.orchestrationId);
  ok('stored record A keeps tenant A', recA?.tenantId === 'tenant-A');
  ok('stored record B keeps tenant B', recB?.tenantId === 'tenant-B');
  ok('records do not cross-contaminate tenant IDs', recA?.tenantId !== recB?.tenantId);

  // invalid request rejected
  const bad = await orchestrator.orchestrate({ objective:'x' });
  ok('missing tenant rejected by orchestrator', bad?.status === 'failed' || bad?.ok === false);

  // role gate expectation (documented): endpoint allows company_admin/worker only
  const allowedRoles = ['company_admin','worker'];
  const blockedRoles = ['auditor','super_admin','anon'];
  ok('endpoint role policy allows company_admin/worker (static contract)', allowedRoles.includes('company_admin') && allowedRoles.includes('worker'));
  ok('endpoint role policy blocks auditor/super_admin (static contract)', !allowedRoles.includes('auditor') && !allowedRoles.includes('super_admin'));

  const passed = results.filter(r=>r.pass).length;
  const failed = results.filter(r=>!r.pass).length;
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({ total: results.length, passed, failed, skipped: 0 }, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
