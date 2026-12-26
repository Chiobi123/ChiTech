/** Stage 9 Customer Engagement & Sales agents tests (mocked/no paid deps). */
const path=require('path');
const F=require(path.join(__dirname,'..','chiitech','js','agent-framework.cjs'));
const SA=require(path.join(__dirname,'..','chiitech','js','specialist-agents.cjs'));
const { registerSpecialistAgents, customerEngagementAgent, salesOrderAgent, createInMemoryEngagementStore, createInMemorySalesStore } = SA;
const { createCentralOrchestrator, createInMemoryOrchestratorStore } = require(path.join(__dirname,'..','chiitech','js','central-orchestrator.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}
function ctx(tenant='t1',company={}){ return F.createAgentContext({tenant:{companyId:tenant}, company}).context; }

(async()=>{
  section('Registration / contracts');
  await safe('customer engagement contract', async()=>{
    const v=F.validateAgentDefinition(customerEngagementAgent);
    ok('engagement valid', v.valid===true, JSON.stringify(v.errors));
    ok('engagement id stable', customerEngagementAgent.id==='customer-engagement-agent');
    ok('engagement implemented', customerEngagementAgent.status==='implemented');
    ok('engagement read-only perms', customerEngagementAgent.permissions.includes(F.PERMISSION.READ_ONLY) && !customerEngagementAgent.permissions.includes(F.PERMISSION.EXTERNAL_TOOL));
  });
  await safe('sales agent contract', async()=>{
    const v=F.validateAgentDefinition(salesOrderAgent);
    ok('sales valid', v.valid===true, JSON.stringify(v.errors));
    ok('sales id stable', salesOrderAgent.id==='sales-order-management-agent');
    ok('sales implemented', salesOrderAgent.status==='implemented');
    ok('sales read-only perms', salesOrderAgent.permissions.includes(F.PERMISSION.READ_ONLY) && !salesOrderAgent.permissions.includes(F.PERMISSION.EXTERNAL_TOOL));
  });

  section('Customer engagement');
  await safe('segmentation, enquiry analysis, drafts, tracking', async()=>{
    const store=createInMemoryEngagementStore();
    const res=await F.executeAgent(customerEngagementAgent,{input:{
      objective:'Understand customers and respond to enquiries',
      businessName:'Lagos Stride',
      products:[{name:'Sneakers',price:25000}],
      customers:[{id:'c1',name:'Ada',totalSpent:200000,visits:12,daysSinceLastPurchase:5},{id:'c2',name:'Bola',totalSpent:0,visits:1,daysSinceLastPurchase:90}],
      enquiries:[
        {id:'e1',customerRef:'c1',message:'My order is late, this is urgent. Where is it?',channel:'whatsapp'},
        {id:'e2',customerRef:'c2',message:'How much are your sneakers?',channel:'instagram'}
      ],
      orders:[{id:'o1',status:'processing'}],
      createRecord:true
    },context:ctx('t1',{name:'Lagos Stride'}),tenantId:'t1'},{ customerEngagementStore: store });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('segments present', Array.isArray(o.customerSegments) && o.customerSegments.length===2);
    ok('loyal segment detected', o.customerSegments.find(s=>s.customerRef==='c1').segment==='loyal_high_value');
    ok('inactive segment detected', o.customerSegments.find(s=>s.customerRef==='c2').segment==='inactive');
    ok('enquiry analysis present', o.enquiryAnalysis.length===2);
    const complaint=o.enquiryAnalysis.find(e=>e.enquiryId==='e1');
    ok('complaint categorised', complaint.category==='complaint' && complaint.priority==='high');
    ok('intent detected', !!complaint.intent);
    ok('requires human intervention', complaint.requiresHumanIntervention===true);
    const q=o.enquiryAnalysis.find(e=>e.enquiryId==='e2');
    ok('product question categorised', q.category==='product_question');
    ok('response drafts present', o.responseDrafts.length===2);
    ok('draft not sent', o.responseDrafts.every(d=>d.sendStatus==='NOT_SENT' && d.approvalRequired===true));
    ok('no invented price in draft', !/₦|N25|25000/.test(o.responseDrafts.find(d=>d.enquiryId==='e2').draft));
    ok('follow ups present', o.followUpRecommendations.length===2);
    ok('follow up has timing', !!o.followUpRecommendations[0].recommendedTiming);
    ok('interaction records present', o.interactionRecords.length===2);
    ok('record has required fields', !!o.interactionRecords[0].interactionId && !!o.interactionRecords[0].tenantId && !!o.interactionRecords[0].interactionCategory && !!o.interactionRecords[0].approvalStatus);
    ok('storage saved', o.storageResult && o.storageResult.interactions.length===2);
    const listed = await store.listInteractions({tenantId:'t1'});
    ok('store list scoped', listed.length===2);
  });
  await safe('missing data handling', async()=>{
    const res=await F.executeAgent(customerEngagementAgent,{input:{objective:'help with customers'},context:ctx('t1',{}),tenantId:'t1'},{ });
    ok('succeeded with missing data', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('limitations present', res.output.limitations.length>0);
  });
  await safe('tenant isolation', async()=>{
    const res=await F.executeAgent(customerEngagementAgent,{input:{objective:'x'},context:ctx('t1',{}),tenantId:'t2'},{ });
    ok('tenant mismatch fails', res.status===F.EXECUTION_STATUS.FAILED, res.status);
  });

  section('Sales management');
  await safe('leads, pipeline, opportunities, metrics, forecast, order assistance', async()=>{
    const store=createInMemorySalesStore();
    const res=await F.executeAgent(salesOrderAgent,{input:{
      objective:'Manage leads and improve sales conversion',
      products:[{id:'p1',name:'Basic Plan',category:'Software',price:15000,stock:10},{id:'p2',name:'Pro Plan',category:'Software',price:45000,stock:5}],
      leads:[{id:'l1',name:'SME A',source:'instagram',notes:'asked for quote, ready to buy',pipelineStage:'New lead',budget:50000},{id:'l2',name:'SME B',source:'walk-in',notes:'just browsing',pipelineStage:'Contacted'}],
      customers:[{id:'c1',name:'SME A',purchasedProducts:[{name:'Basic Plan',category:'Software'}]}],
      sales:[{id:'s1',customerId:'c1',total:15000,date:'2026-10-01'},{id:'s2',customerId:'c1',total:18000,date:'2026-11-01'},{id:'s3',customerId:'c2',total:21000,date:'2026-12-01'}],
      orders:[{id:'o1',customerId:'c1',status:'pending',total:15000}],
      createRecord:true
    },context:ctx('t1',{name:'SaaS Co'}),tenantId:'t1'},{ salesStore: store });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('lead analysis present', o.leadAnalysis.length===2);
    const hot=o.leadAnalysis.find(l=>l.leadId==='l1');
    ok('high intent lead prioritised', hot.leadQuality==='high' && hot.recommendedPriority==='high');
    ok('pipeline recommendations present', o.pipelineRecommendations.length===2);
    ok('pipeline recommendation is recommendation only', o.pipelineRecommendations.every(p=>p.recommendationOnly===true && p.requiresApprovalToMove===true));
    ok('sales opportunities present', Array.isArray(o.salesOpportunities) && o.salesOpportunities.length>0);
    ok('recommendation only known products', JSON.stringify(o.salesOpportunities).includes('Pro Plan'));
    ok('no unknown product invented', !JSON.stringify(o.salesOpportunities).includes('Enterprise Ultra'));
    ok('metrics calculated', o.salesMetrics.totalSales===54000 && o.salesMetrics.salesCount===3);
    ok('avg order value', Math.abs(o.salesMetrics.averageOrderValue-18000)<0.01);
    ok('forecast present with limitations', o.forecast.status==='indicative_forecast' && o.forecast.limitations.length>0);
    const ftxt = JSON.stringify(o.forecast).toLowerCase();
    ok('forecast no guarantee', !/will guarantee|guaranteed revenue|guaranteed future/.test(ftxt) && /not a guarantee/.test(ftxt));
    ok('order assistance present', Array.isArray(o.orderAssistance.ordersReviewed) && o.orderAssistance.ordersReviewed.length===1);
    ok('order draft not sent', o.orderAssistance.orderResponseDrafts[0].sendStatus==='NOT_SENT');
    ok('prohibited actions listed', o.orderAssistance.prohibitedActions.includes('confirm_payments') && o.orderAssistance.prohibitedActions.includes('modify_inventory'));
    ok('storage saved', o.storageResult && o.storageResult.leads.length===2);
  });
  await safe('missing data and forecast unavailable', async()=>{
    const res=await F.executeAgent(salesOrderAgent,{input:{objective:'sales status', sales:[{total:1000}]},context:ctx('t1',{}),tenantId:'t1'},{ });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('forecast unavailable', res.output.forecast.status==='unavailable');
    ok('no fabricated forecast', res.output.forecast.nextPeriodEstimate===null);
  });
  await safe('tenant isolation and no unauthorised stage move', async()=>{
    const res=await F.executeAgent(salesOrderAgent,{input:{objective:'x'},context:ctx('t1',{}),tenantId:'t2'},{ });
    ok('tenant mismatch fails', res.status===F.EXECUTION_STATUS.FAILED, res.status);
    const store=createInMemorySalesStore();
    await store.saveLead({leadId:'l1',name:'A'},{tenantId:'t1'});
    let threw=false; try { await store.updateLeadStage('l1','Contacted',{tenantId:'t1',approved:false}); } catch(e){ threw=/approval_required/.test(String(e.message)); }
    ok('store blocks unapproved stage move', threw===true);
    let threwTenant=false; try { await store.listLeads({tenantId:'t2'}); const okList = (await store.listLeads({tenantId:'t2'})).length===0; threwTenant = !okList; } catch(e){ threwTenant=true; }
    ok('store list tenant scoped', (await store.listLeads({tenantId:'t2'})).length===0);
  });

  section('Orchestrator integration');
  await safe('selects customer engagement agent', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Respond to customer complaints and improve customer retention', context:{company:{location:'Lagos'}}, preferences:{autonomy:'autonomous_read_only', privacy:'local_only'} });
    ok('engagement selected', r.selectedAgents.some(a=>a.agentId==='customer-engagement-agent'), JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
    const t=r.executionPlan.find(x=>x.agentId==='customer-engagement-agent');
    ok('engagement task executed', t && t.executionStatus==='succeeded', t?JSON.stringify({s:t.executionStatus,e:t.error}):'missing');
  });
  await safe('selects sales agent and enforces approval mode', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Manage sales leads and improve sales pipeline conversion', context:{company:{location:'Lagos'}}, preferences:{autonomy:'approval_required', privacy:'local_only'} });
    ok('sales selected', r.selectedAgents.some(a=>a.agentId==='sales-order-management-agent'), JSON.stringify(r.selectedAgents.map(a=>a.agentId)));
    const t=r.executionPlan.find(x=>x.agentId==='sales-order-management-agent');
    ok('sales awaiting approval', t && t.executionStatus==='awaiting_approval', t?JSON.stringify({s:t.executionStatus,req:t.requiresApproval}):'missing');
  });
  await safe('multi-agent coordination (customer growth)', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Improve customer growth and sales leads for my business', context:{company:{location:'Lagos'}}, preferences:{autonomy:'planning_only', privacy:'local_only'} });
    const ids=r.selectedAgents.map(a=>a.agentId);
    ok('includes sales or engagement', ids.includes('sales-order-management-agent') || ids.includes('customer-engagement-agent') || ids.includes('marketing-agent'), JSON.stringify(ids));
    ok('no unintended external actions in planning mode', r.executionPlan.every(t=>t.executionStatus!=='succeeded'), JSON.stringify(r.executionPlan.map(t=>({id:t.agentId,s:t.executionStatus}))));
  });

  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 9 CUSTOMER ENGAGEMENT & SALES TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
