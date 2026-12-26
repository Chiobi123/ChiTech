/** Stage 7 Market Research Agent tests (mocked providers only). */
const path=require('path');
const { createBusinessResearchEngine } = require(path.join(__dirname,'..','chiitech','js','business-research-engine.cjs'));
const F=require(path.join(__dirname,'..','chiitech','js','agent-framework.cjs'));
const { marketResearchAgent } = require(path.join(__dirname,'..','chiitech','js','specialist-agents.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}

function mockEngine(){
  const eng=createBusinessResearchEngine();
  eng.registerProvider({id:'mock-search',isAvailable:()=>true,capabilities:()=>['search','fetch'],
    search: async(req)=>({results:[
      {title:'Competitor A fashion store',url:'https://example.com/a',snippet:'Affordable women fashion in Lagos. Dresses from NGN 15000.',publisher:'example.com',publishedDate:'2026-01-01'},
      {title:'Competitor B boutique',url:'https://example.com/b',snippet:'Premium boutique, delivery nationwide.',publisher:'example.com',publishedDate:'2026-02-01'}
    ].slice(0, req.maxResults||5)}),
    fetch: async(url)=>({ok:true,source:{url,title:url.includes('/a')?'Competitor A fashion store':'Competitor B boutique',relevantExtractedContent:'Public page content about products and pricing signals.',verificationStatus:'fetched',publisher:'example.com',publishedDate:'2026-01-01'}})
  });
  return eng;
}

(async()=>{
  section('Agent contract');
  await safe('market research agent is executable and valid', async()=>{
    const v=F.validateAgentDefinition(marketResearchAgent);
    ok('definition valid', v.valid===true, JSON.stringify(v.errors));
    ok('status implemented', marketResearchAgent.status==='implemented');
    ok('stable id', marketResearchAgent.id==='market-research-agent');
  });

  section('Provider unavailable / missing info');
  await safe('returns RESEARCH_PROVIDER_UNAVAILABLE when no engine', async()=>{
    const ctx=F.createAgentContext({tenant:{companyId:'t1'}}).context;
    const res=await F.executeAgent(marketResearchAgent,{input:{objective:'research fashion market'},context:ctx,tenantId:'t1'},{});
    ok('execution succeeded structurally', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('error marked unavailable', res.output.error==='RESEARCH_PROVIDER_UNAVAILABLE', JSON.stringify(res.output.error));
    ok('limitations present', Array.isArray(res.output.limitations) && res.output.limitations.length>0);
  });

  section('Market research with mocked provider');
  await safe('produces evidence-backed report', async()=>{
    const eng=mockEngine();
    const ctx=F.createAgentContext({tenant:{companyId:'t1'}, company:{location:'Lagos'}}).context;
    const res=await F.executeAgent(marketResearchAgent,{input:{objective:'Find opportunities to increase sales for a clothing business', industry:'fashion retail', geographicScope:'Lagos', maxSources:3},context:ctx,tenantId:'t1'},{ researchEngine: eng });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('summary present', typeof o.summary==='string' && o.summary.includes('source'));
    ok('competitorLandscape present', Array.isArray(o.competitorLandscape) && o.competitorLandscape.length>0);
    ok('opportunities present', Array.isArray(o.opportunities));
    ok('risks present', Array.isArray(o.risks));
    ok('evidenceRegister has sources', Array.isArray(o.evidenceRegister) && o.evidenceRegister.length>=1);
    ok('evidence has urls', o.evidenceRegister.every(s=>s.url && s.sourceId));
    ok('confidence object present', o.confidence && typeof o.confidence.score==='number');
    ok('limitations mention verification', o.limitations.some(l=>/verify|verification/i.test(l)));
    ok('pricing intelligence does not invent prices', o.pricingIntelligence.status==='limited');
  });

  section('Tenant isolation / no fake claims');
  await safe('tenant mismatch blocked', async()=>{
    const eng=mockEngine();
    const ctx=F.createAgentContext({tenant:{companyId:'t1'}}).context;
    const res=await F.executeAgent(marketResearchAgent,{input:{objective:'research market'},context:ctx,tenantId:'t2'},{ researchEngine: eng });
    ok('tenant mismatch fails', res.status===F.EXECUTION_STATUS.FAILED, res.status);
  });

  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 7 MARKET RESEARCH AGENT TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
