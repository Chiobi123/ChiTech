/** Stage 7 integration tests (mocked). */
const path=require('path');
const { createCentralOrchestrator, createInMemoryOrchestratorStore, STATUS } = require(path.join(__dirname,'..','chiitech','js','central-orchestrator.cjs'));
const { createBusinessResearchEngine } = require(path.join(__dirname,'..','chiitech','js','business-research-engine.cjs'));
const F=require(path.join(__dirname,'..','chiitech','js','agent-framework.cjs'));
const { registerSpecialistAgents, marketResearchAgent, supplierIntelligenceAgent } = require(path.join(__dirname,'..','chiitech','js','specialist-agents.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}
function makeRegistry(){const r=F.createAgentRegistry(); registerSpecialistAgents(r); return r;}
function mockResearchEngine(){ const eng=createBusinessResearchEngine(); eng.registerProvider({id:'mock',isAvailable:()=>true,capabilities:()=>['search','fetch'],search:async(req)=>({results:[{title:'Result 1',url:'https://example.com/1',snippet:'Useful public info',publisher:'example.com'}]}),fetch:async(url)=>({ok:true,source:{url,title:'Result 1',relevantExtractedContent:'Public page content',verificationStatus:'fetched',publisher:'example.com'}})}); return eng; }

(async()=>{
  section('Stage 4 registration / executable');
  await safe('both agents registered and executable', async()=>{
    const reg=makeRegistry();
    const m=reg.get('market-research-agent'); const s=reg.get('supplier-intelligence-agent');
    ok('market registered', !!m && m.status==='implemented');
    ok('supplier registered', !!s && s.status==='implemented');
  });

  section('Stage 6 orchestrator selection + integration');
  await safe('orchestrator selects market research agent dynamically', async()=>{
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:makeRegistry(), researchEngine:mockResearchEngine(), store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Find opportunities to increase sales for a clothing business', context:{ company:{location:'Lagos'} }, preferences:{ autonomy:'approval_required', privacy:'local_only' } });
    ok('market research agent selected', r.selectedAgents.some(a=>a.agentId==='market-research-agent'), JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
    ok('plan includes market research task', r.executionPlan.some(t=>t.agentId==='market-research-agent'));
    ok('no automatic external action (awaiting approval)', r.status===STATUS.AWAITING_APPROVAL || r.status===STATUS.PLANNING_ONLY || r.status===STATUS.PARTIALLY_COMPLETED, r.status);
  });
  await safe('orchestrator selects supplier intelligence agent dynamically', async()=>{
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:makeRegistry(), researchEngine:mockResearchEngine(), store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Find reliable wholesale suppliers for fabrics', context:{}, preferences:{ autonomy:'approval_required', privacy:'local_only' } });
    ok('supplier agent selected', r.selectedAgents.some(a=>a.agentId==='supplier-intelligence-agent'), JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
  });
  await safe('autonomous read-only executes research agent with mock provider', async()=>{
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:makeRegistry(), researchEngine:mockResearchEngine(), store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Research market competitors for clothing business', context:{ company:{location:'Lagos'} }, preferences:{ autonomy:'autonomous_read_only', privacy:'local_only' } });
    const t=r.executionPlan.find(x=>x.agentId==='market-research-agent');
    ok('market task executed', !!t && t.executionStatus==='succeeded', JSON.stringify(t && {s:t.executionStatus,e:t.error}));
    ok('evidence register in output', !!(t && t.result && t.result.output && Array.isArray(t.result.output.evidenceRegister)));
  });
  await safe('provider unavailable yields no fake success claim', async()=>{
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:makeRegistry(), researchEngine:createBusinessResearchEngine() /* no providers */, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Research market competitors for clothing business', context:{}, preferences:{ autonomy:'autonomous_read_only', privacy:'local_only' } });
    const t=r.executionPlan.find(x=>x.agentId==='market-research-agent');
    ok('task ran but output reports unavailable', !!t && t.executionStatus==='succeeded' && t.result.output.error==='RESEARCH_PROVIDER_UNAVAILABLE', JSON.stringify(t && t.result && t.result.output && t.result.output.error));
  });

  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 7 INTEGRATION TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
