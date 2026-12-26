/** Stage 8 Partnership & Marketing agents tests (mocked providers only). */
const path=require('path');
const { createBusinessResearchEngine } = require(path.join(__dirname,'..','chiitech','js','business-research-engine.cjs'));
const F=require(path.join(__dirname,'..','chiitech','js','agent-framework.cjs'));
const SA=require(path.join(__dirname,'..','chiitech','js','specialist-agents.cjs'));
const { registerSpecialistAgents, partnershipOutreachAgent, marketingAgent, createInMemoryOpportunityStore } = SA;
const { createCentralOrchestrator, createInMemoryOrchestratorStore } = require(path.join(__dirname,'..','chiitech','js','central-orchestrator.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}
function mockEngine(){
  const eng=createBusinessResearchEngine();
  eng.registerProvider({id:'mock-search',isAvailable:()=>true,capabilities:()=>['search','fetch'],
    search: async(req)=>({results:[
      {title:'Lagos Distributor Co',url:'https://distributor.example.com',snippet:'Authorized distributor and wholesaler of fashion accessories in Lagos.',publisher:'distributor.example.com'},
      {title:'Naija Packaging Manufacturer',url:'https://pack.example.com',snippet:'Manufacturer of food packaging containers, MOQ 1000 units.',publisher:'pack.example.com'}
    ].slice(0, req.maxResults||5)}),
    fetch: async(url)=>({ok:true,source:{url,title:url.includes('distributor')?'Lagos Distributor Co':'Naija Packaging Manufacturer',relevantExtractedContent:'Public page content about products, wholesale and contact form.',verificationStatus:'fetched',publisher:new URL(url).hostname}})
  });
  return eng;
}
function ctx(tenant='t1',company={}){ return F.createAgentContext({tenant:{companyId:tenant}, company}).context; }

(async()=>{
  section('Registration / contracts');
  await safe('partnership agent contract', async()=>{
    const v=F.validateAgentDefinition(partnershipOutreachAgent);
    ok('partnership valid', v.valid===true, JSON.stringify(v.errors));
    ok('partnership id stable', partnershipOutreachAgent.id==='partnership-outreach-agent');
    ok('partnership implemented', partnershipOutreachAgent.status==='implemented');
    ok('partnership read-only perms', partnershipOutreachAgent.permissions.includes(F.PERMISSION.READ_ONLY) && !partnershipOutreachAgent.permissions.includes(F.PERMISSION.EXTERNAL_TOOL));
  });
  await safe('marketing agent contract', async()=>{
    const v=F.validateAgentDefinition(marketingAgent);
    ok('marketing valid', v.valid===true, JSON.stringify(v.errors));
    ok('marketing id stable', marketingAgent.id==='marketing-agent');
    ok('marketing implemented', marketingAgent.status==='implemented');
  });

  section('Partnership discovery + suitability + drafts + tracking');
  await safe('partnership discovery with mocked provider', async()=>{
    const eng=mockEngine();
    const res=await F.executeAgent(partnershipOutreachAgent,{input:{objective:'Find distributors for fashion accessories in Lagos', industry:'fashion retail', geographicScope:'Lagos, Nigeria', maxSources:2, createRecord:true},context:ctx('t1',{name:'Demo Shop',industry:'fashion retail',location:'Lagos'}),tenantId:'t1'},{ researchEngine: eng, opportunityStore: createInMemoryOpportunityStore() });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('partner discovery results', Array.isArray(o.partnerDiscoveryResults) && o.partnerDiscoveryResults.length===2);
    ok('classification present', !!o.partnerDiscoveryResults[0].businessClassification && Array.isArray(o.partnerDiscoveryResults[0].businessClassification.roles));
    ok('suitability assessments', Array.isArray(o.suitabilityAssessments) && o.suitabilityAssessments.length===2);
    ok('suitability has score/evidence', typeof o.suitabilityAssessments[0].suitabilityScore==='number' && o.suitabilityAssessments[0].evidenceSourceIds.length>0);
    ok('recommendations present', Array.isArray(o.recommendations) && o.recommendations[0].recommendedNextSteps.length>0);
    ok('outreach drafts present', Array.isArray(o.outreachDrafts) && o.outreachDrafts.length>0);
    ok('draft requires approval/not sent', o.outreachDrafts[0].approvalRequired===true && o.outreachDrafts[0].sendStatus==='NOT_SENT');
    ok('no auto send claim', o.summary.toLowerCase().includes('no outreach sent'));
    ok('opportunity records created', Array.isArray(o.opportunityRecords) && o.opportunityRecords.length===2);
    ok('opportunity has id/status/approval', !!o.opportunityRecords[0].opportunityId && o.opportunityRecords[0].status==='identified' && !!o.opportunityRecords[0].approvalStatus);
    ok('storage result ok', o.storageResult && o.storageResult.ok===true && o.storageResult.count===2);
    ok('evidence register', Array.isArray(o.evidenceRegister) && o.evidenceRegister.length>=1);
    ok('findings have required fields', Array.isArray(o.findings) && o.findings[0].sourceUrl && o.findings[0].verificationStatus);
    ok('limitations mention no auto outreach', o.limitations.some(l=>/No automatic outreach/i.test(l)));
  });
  await safe('partnership missing-data/no-engine handling', async()=>{
    const res=await F.executeAgent(partnershipOutreachAgent,{input:{objective:'Find partners'},context:ctx('t1',{}),tenantId:'t1'},{});
    ok('succeeds structurally without engine', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('no evidence when no engine', res.output.evidenceRegister.length===0);
    ok('limitation present', res.output.limitations.some(l=>/unavailable|no live discovery/i.test(l)));
  });

  section('Marketing strategy/campaign/content/KPI');
  await safe('marketing produces strategy, campaign, content drafts', async()=>{
    const eng=mockEngine();
    const res=await F.executeAgent(marketingAgent,{input:{objective:'Increase local customers for a shoe store', industry:'footwear retail', geographicScope:'Lagos', products:['sneakers','bags'], targetCustomers:['young adults']},context:ctx('t1',{name:'Lagos Stride',industry:'footwear retail',location:'Lagos'}),tenantId:'t1'},{ researchEngine: eng });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('audience analysis present', o.audienceAnalysis && Array.isArray(o.audienceAnalysis.potentialCustomerSegments));
    ok('strategy present', o.marketingStrategy && Array.isArray(o.marketingStrategy.marketingObjectives));
    ok('channel recommendations present', Array.isArray(o.marketingStrategy.marketingChannelRecommendations) && o.marketingStrategy.marketingChannelRecommendations.length>0);
    ok('campaign plans present', Array.isArray(o.campaignPlans) && o.campaignPlans.length>0);
    ok('campaign has required fields', !!o.campaignPlans[0].campaignName && !!o.campaignPlans[0].objective && !!o.campaignPlans[0].measurementApproach);
    const planText = JSON.stringify(o.campaignPlans);
    ok('no guaranteed ROI in campaign', !/will\s+guarantee|guaranteed\s+\d+%|guarantee\s+(roi|return|results?)/i.test(planText) && /no guaranteed results or roi/i.test(planText));
    ok('content drafts present', o.contentDrafts && Array.isArray(o.contentDrafts.socialMediaPosts) && o.contentDrafts.socialMediaPosts.length>0);
    ok('content reflects business', JSON.stringify(o.contentDrafts).toLowerCase().includes('lagos') || JSON.stringify(o.contentDrafts).toLowerCase().includes('stride'));
    ok('performance framework when no data', o.performanceAnalysis.status==='no_actual_campaign_data');
    ok('measurement framework has formulas', !!o.performanceAnalysis.measurementFramework && !!o.performanceAnalysis.measurementFramework.formulas);
    ok('evidence register', Array.isArray(o.evidenceRegister));
    ok('limitations mention no auto publishing', o.limitations.some(l=>/No automatic publishing/i.test(l)));
  });
  await safe('marketing KPI analysis with actual data', async()=>{
    const res=await F.executeAgent(marketingAgent,{input:{objective:'Review campaign', industry:'retail', products:['shirts'], campaignData:{reach:1000,impressions:2000,clicks:100,conversions:10,spend:5000,revenue:20000}},context:ctx('t1',{name:'Shop'}),tenantId:'t1'},{ });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const m=res.output.performanceAnalysis;
    ok('actual data analyzed', m.status==='actual_data_analyzed');
    ok('ctr computed', Math.abs(m.metrics.ctr - 5) < 0.001);
    ok('cpa computed', Math.abs(m.metrics.cpa - 500) < 0.001);
    ok('roas computed', Math.abs(m.metrics.roas - 4) < 0.001);
    ok('no fabricated data note', m.notes.some(n=>/No fabricated/i.test(n)));
  });
  await safe('marketing missing data handling', async()=>{
    const res=await F.executeAgent(marketingAgent,{input:{objective:'Market my business'},context:ctx('t1',{}),tenantId:'t1'},{});
    ok('succeeded with missing data', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('limitations mention incomplete profile', res.output.limitations.some(l=>/incomplete|generic|refine/i.test(l)));
  });

  section('Tenant isolation + approval boundaries');
  await safe('tenant mismatch blocked', async()=>{
    const eng=mockEngine();
    const res=await F.executeAgent(partnershipOutreachAgent,{input:{objective:'find partners'},context:ctx('t1'),tenantId:'t2'},{ researchEngine: eng });
    ok('tenant mismatch fails', res.status===F.EXECUTION_STATUS.FAILED, res.status);
  });
  await safe('opportunity store enforces tenant', async()=>{
    const store=createInMemoryOpportunityStore();
    let threw=false; try { await store.save({opportunityId:'x',tenantId:'t2'}, {tenantId:'t1'}); } catch(e){ threw=true; }
    ok('store blocks tenant mismatch', threw===true);
    const saved = await store.save({opportunityId:'x2',tenantId:'t1',name:'p'}, {tenantId:'t1'});
    ok('store saves same tenant', saved.ok===true);
    const listed = await store.list({tenantId:'t1'});
    ok('list scoped', listed.length===1 && listed[0].opportunityId==='x2');
  });

  section('Orchestrator integration');
  await safe('orchestrator selects marketing agent', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const eng=mockEngine();
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, researchEngine:eng, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Create a promotional campaign to grow customers for my Lagos shoe store', context:{company:{location:'Lagos'}}, preferences:{autonomy:'autonomous_read_only', privacy:'local_only'} });
    ok('marketing selected', r.selectedAgents.some(a=>a.agentId==='marketing-agent'), JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
    const t=r.executionPlan.find(x=>x.agentId==='marketing-agent');
    ok('marketing task executed', t && t.executionStatus==='succeeded', t?JSON.stringify({s:t.executionStatus,e:t.error}):'missing');
    ok('output has campaign plan', !!(t && t.result && t.result.output && Array.isArray(t.result.output.campaignPlans)));
  });
  await safe('orchestrator selects partnership agent', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const eng=mockEngine();
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, researchEngine:eng, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Find distributors and strategic partners for my fashion brand', context:{company:{location:'Lagos'}}, preferences:{autonomy:'approval_required', privacy:'local_only'} });
    ok('partnership selected', r.selectedAgents.some(a=>a.agentId==='partnership-outreach-agent'), JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
    const t=r.executionPlan.find(x=>x.agentId==='partnership-outreach-agent');
    ok('awaiting approval in approval_required mode', t && t.executionStatus==='awaiting_approval', t?JSON.stringify({s:t.executionStatus,req:t.requiresApproval}):'missing');
    ok('no auto external action (not executed)', t && t.executionStatus!=='succeeded', t?JSON.stringify({s:t.executionStatus}):'missing');
  });

  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 8 PARTNERSHIP & MARKETING TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
