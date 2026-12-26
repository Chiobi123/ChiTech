/** Stage 7 Supplier Intelligence Agent tests (mocked providers only). */
const path=require('path');
const { createBusinessResearchEngine } = require(path.join(__dirname,'..','chiitech','js','business-research-engine.cjs'));
const F=require(path.join(__dirname,'..','chiitech','js','agent-framework.cjs'));
const { supplierIntelligenceAgent } = require(path.join(__dirname,'..','chiitech','js','specialist-agents.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}

function mockEngine(){
  const eng=createBusinessResearchEngine();
  eng.registerProvider({id:'mock-search',isAvailable:()=>true,capabilities:()=>['search','fetch'],
    search: async(req)=>({results:[
      {title:'Lagos Fabrics Wholesale',url:'https://supplier-a.example.com',snippet:'Wholesale fabrics, MOQ 50 yards.',publisher:'supplier-a.example.com'},
      {title:'Abuja Textile Supply',url:'https://supplier-b.example.com',snippet:'Textiles and delivery nationwide.',publisher:'supplier-b.example.com'}
    ].slice(0, req.maxResults||5)}),
    fetch: async(url)=>({ok:true,source:{url,title:url.includes('supplier-a')?'Lagos Fabrics Wholesale':'Abuja Textile Supply',relevantExtractedContent:'Supplier page with product categories and contact form.',verificationStatus:'fetched',publisher:new URL(url).hostname}})
  });
  return eng;
}

(async()=>{
  section('Agent contract');
  await safe('supplier intelligence agent is executable and valid', async()=>{
    const v=F.validateAgentDefinition(supplierIntelligenceAgent);
    ok('definition valid', v.valid===true, JSON.stringify(v.errors));
    ok('status implemented', supplierIntelligenceAgent.status==='implemented');
    ok('stable id', supplierIntelligenceAgent.id==='supplier-intelligence-agent');
  });

  section('Provider unavailable');
  await safe('returns RESEARCH_PROVIDER_UNAVAILABLE when no engine', async()=>{
    const ctx=F.createAgentContext({tenant:{companyId:'t1'}}).context;
    const res=await F.executeAgent(supplierIntelligenceAgent,{input:{objective:'find fabric suppliers'},context:ctx,tenantId:'t1'},{});
    ok('execution succeeded structurally', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('error marked unavailable', res.output.error==='RESEARCH_PROVIDER_UNAVAILABLE', JSON.stringify(res.output.error));
  });

  section('Supplier research with mocked provider');
  await safe('produces evidence-backed shortlist', async()=>{
    const eng=mockEngine();
    const ctx=F.createAgentContext({tenant:{companyId:'t1'}}).context;
    const res=await F.executeAgent(supplierIntelligenceAgent,{input:{objective:'Find reliable wholesale suppliers for fabrics', productRequirements:'cotton fabrics', geographicScope:'Lagos', maxSources:3},context:ctx,tenantId:'t1'},{ researchEngine: eng });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('summary present', typeof o.summary==='string');
    ok('discovery results present', Array.isArray(o.supplierDiscoveryResults) && o.supplierDiscoveryResults.length>0);
    ok('comparison present', Array.isArray(o.supplierComparison));
    ok('risk assessment present', Array.isArray(o.riskAssessment) && o.riskAssessment.length>0);
    ok('ranked shortlist present', Array.isArray(o.rankedShortlist) && o.rankedShortlist.length>0);
    ok('shortlist has verification steps', o.rankedShortlist[0].recommendedVerificationSteps.length>0);
    ok('not marked verified', o.summary.toLowerCase().includes('unverified'));
    ok('evidence register has sources', Array.isArray(o.evidenceRegister) && o.evidenceRegister.length>=1);
    ok('risk note not fraud claim', o.riskAssessment[0].note.toLowerCase().includes('not proof of fraud'));
    ok('limitations mention no automatic contact', o.limitations.some(l=>/no automatic supplier contact/i.test(l)));
  });

  section('Tenant isolation');
  await safe('tenant mismatch blocked', async()=>{
    const eng=mockEngine();
    const ctx=F.createAgentContext({tenant:{companyId:'t1'}}).context;
    const res=await F.executeAgent(supplierIntelligenceAgent,{input:{objective:'find suppliers'},context:ctx,tenantId:'t2'},{ researchEngine: eng });
    ok('tenant mismatch fails', res.status===F.EXECUTION_STATUS.FAILED, res.status);
  });

  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 7 SUPPLIER INTELLIGENCE AGENT TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
