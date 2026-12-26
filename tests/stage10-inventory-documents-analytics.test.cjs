/** Stage 10 Inventory, Procurement, Document Intelligence & Analytics tests (mocked). */
const path=require('path');
const F=require(path.join(__dirname,'..','chiitech','js','agent-framework.cjs'));
const SA=require(path.join(__dirname,'..','chiitech','js','specialist-agents.cjs'));
const { registerSpecialistAgents, inventoryProcurementAgent, documentIntelligenceAgent, businessAnalyticsAgent, createInMemoryInventoryStore, createInMemoryProcurementStore, createInMemoryDocumentIntelligenceStore } = SA;
const { createCentralOrchestrator, createInMemoryOrchestratorStore } = require(path.join(__dirname,'..','chiitech','js','central-orchestrator.cjs'));
const { createBusinessResearchEngine } = require(path.join(__dirname,'..','chiitech','js','business-research-engine.cjs'));

const results=[]; const section=(n)=>results.push({kind:'section',n}); const rec=(n,s,d='')=>results.push({kind:'t',n,s,d});
function ok(n,c,d=''){rec(n,c?'PASS':'FAIL',c?d:(d||'assertion failed'));return !!c;}
async function safe(n,fn){try{await fn();}catch(e){rec(n,'FAIL','threw: '+(e&&e.message||e));}}
function ctx(tenant='t1',company={}){ return F.createAgentContext({tenant:{companyId:tenant}, company}).context; }
function mockResearch(){
  const eng=createBusinessResearchEngine();
  eng.registerProvider({id:'mock-search',isAvailable:()=>true,capabilities:()=>['search','fetch'],search:async()=>({results:[{title:'Lagos Packaging Supplier',url:'https://supplier.example.com',snippet:'Wholesale packaging supplier and distributor',publisher:'supplier.example.com'}]}),fetch:async(url)=>({ok:true,source:{url,title:'Lagos Packaging Supplier',relevantExtractedContent:'Supplier of packaging materials. Wholesale and distributor.',verificationStatus:'fetched',publisher:'supplier.example.com'}})});
  return eng;
}

(async()=>{
  section('Contracts');
  await safe('agent contracts valid', async()=>{
    for (const [name,agent,id] of [['inventory',inventoryProcurementAgent,'inventory-procurement-agent'],['document',documentIntelligenceAgent,'document-intelligence-agent'],['analytics',businessAnalyticsAgent,'business-analytics-agent']]){
      const v=F.validateAgentDefinition(agent); ok(`${name} valid`, v.valid===true, JSON.stringify(v.errors)); ok(`${name} id stable`, agent.id===id); ok(`${name} implemented`, agent.status==='implemented');
    }
    ok('inventory read-only', !inventoryProcurementAgent.permissions.includes(F.PERMISSION.EXTERNAL_TOOL));
  });

  section('Inventory analysis & forecasting');
  await safe('detects stock issues and forecasts', async()=>{
    const invStore=createInMemoryInventoryStore(); const procStore=createInMemoryProcurementStore();
    const res=await F.executeAgent(inventoryProcurementAgent,{input:{objective:'Analyse inventory and plan procurement', inventory:[
      {sku:'SKU1',name:'Rice Bag',category:'Food',currentStock:0,reorderLevel:10,unitCost:1000,sellingPrice:1500,salesVelocity:2,stockLocation:'WH-A'},
      {sku:'SKU2',name:'Oil',category:'Food',currentStock:3,reorderLevel:10,maxStockLevel:50,unitCost:2000,sellingPrice:2500,salesVelocity:1},
      {sku:'SKU3',name:'Slow Tea',category:'Food',currentStock:80,maxStockLevel:30,unitCost:500,sellingPrice:700,salesVelocity:0},
    ], createRecord:true}, context:ctx('t1',{name:'Shop'}), tenantId:'t1'}, { inventoryStore:invStore, procurementStore:procStore });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('inventory analysis present', o.inventoryAnalysis && o.inventoryAnalysis.totals.items===3);
    ok('out of stock detected', o.inventoryAnalysis.totals.outOfStock===1);
    ok('low stock detected', o.inventoryAnalysis.totals.lowStock>=1);
    ok('overstock detected', o.inventoryAnalysis.totals.overstocked===1);
    ok('dead stock/slow moving flagged', o.inventoryAnalysis.items.find(i=>i.sku==='SKU3').flags.includes('potential_dead_stock'));
    ok('forecast present', Array.isArray(o.inventoryForecast) && o.inventoryForecast.length===3);
    const f1=o.inventoryForecast.find(f=>f.itemId==='SKU2');
    ok('days remaining estimated', f1.estimatedDaysRemaining===3);
    ok('forecast marked estimate', f1.estimateOnly===true);
    ok('recommendations present', o.inventoryRecommendations.length>0);
    ok('procurement plan present', o.procurementPlan.length>=2);
    ok('procurement no auto order', o.procurementPlan.every(p=>p.approvalRequired===true));
    ok('estimated cost only from supplied data', o.procurementPlan.find(p=>p.sku==='SKU1').estimatedCost > 0);
    ok('storage saved', o.storageResult && o.storageResult.inventory.length===3);
  });
  await safe('missing data handling', async()=>{
    const res=await F.executeAgent(inventoryProcurementAgent,{input:{objective:'check inventory', inventory:[{name:'Unknown item'}]},context:ctx('t1'),tenantId:'t1'},{});
    ok('succeeds with missing data', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    ok('missing info reported', res.output.inventoryAnalysis.items[0].missingInformation.length>0);
  });

  section('Procurement supplier research integration');
  await safe('uses research engine and preserves evidence', async()=>{
    const res=await F.executeAgent(inventoryProcurementAgent,{input:{objective:'Find suppliers and procure packaging', inventory:[{sku:'P1',name:'Packaging Box',category:'Packaging',currentStock:1,reorderLevel:20,unitCost:100,salesVelocity:5}], geographicScope:'Lagos', maxSources:2},context:ctx('t1',{name:'Shop',location:'Lagos'}),tenantId:'t1'},{ researchEngine: mockResearch() });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const p=res.output.procurementPlan[0];
    ok('supplier candidates present', p.recommendedSupplierCandidates.length>0);
    ok('supplier candidate not invented as verified', p.recommendedSupplierCandidates[0].verificationStatus!=='VERIFIED');
    ok('evidence register preserved', Array.isArray(res.output.evidenceRegister) && res.output.evidenceRegister.length>0 && !!res.output.evidenceRegister[0].url);
    ok('no order placed statement', /No orders placed/i.test(res.output.summary));
  });

  section('Document intelligence');
  await safe('extracts, validates, flags issues', async()=>{
    const store=createInMemoryDocumentIntelligenceStore();
    const res=await F.executeAgent(documentIntelligenceAgent,{input:{objective:'Analyse invoice', createRecord:true, document:{name:'inv1.txt',content:`Invoice No: INV-001\nDate: 2026-12-01\nSupplier: Acme Ltd\nSubtotal: NGN 10000\nVAT: NGN 750\nTotal: NGN 10000\nPayment Status: unpaid\nItem A  2  5000  10000`}},context:ctx('t1'),tenantId:'t1'},{ documentIntelligenceStore:store });
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const doc=res.output.documents[0];
    ok('type detected', doc.documentType==='invoice');
    ok('reference extracted', doc.extractedInformation.referenceNumber.value==='INV-001');
    ok('total extracted', doc.extractedInformation.totalAmount.value===10000);
    ok('line item extracted', doc.extractedInformation.lineItems.length===1);
    ok('arithmetic inconsistency flagged', doc.identifiedIssues.some(i=>i.type==='arithmetic_inconsistency'));
    ok('evidence preserved', doc.evidence.length>0);
    ok('human verification required', doc.humanVerificationRequired===true);
    ok('privacy note present', !!doc.privacy && /in-memory/.test(doc.privacy.note));
    ok('storage saved', Array.isArray(res.output.storageResult) && res.output.storageResult.length===1);
  });
  await safe('missing info and duplicate detection', async()=>{
    const res=await F.executeAgent(documentIntelligenceAgent,{input:{objective:'validate', documents:[{name:'a',content:'Invoice No: INV-9\nTotal: NGN 500'},{name:'b',content:'Invoice No: INV-9\nTotal: NGN 500'}]},context:ctx('t1'),tenantId:'t1'},{});
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED);
    ok('duplicate flagged', res.output.documents[0].identifiedIssues.some(i=>i.type==='duplicate_reference'));
    ok('missing date flagged', res.output.documents[0].identifiedIssues.some(i=>i.field==='date'));
  });

  section('Business analytics');
  await safe('calculates metrics and detects problems', async()=>{
    const res=await F.executeAgent(businessAnalyticsAgent,{input:{question:'How is the business doing?', sales:[{total:1000},{total:700}], inventory:[{name:'A',currentStock:0,reorderLevel:5},{name:'B',currentStock:100,maxStockLevel:20}], campaigns:[{spend:1000,revenue:500}], customers:[{id:'c1',visits:2},{id:'c2',visits:1}], customersAtStart:10, customersAtEnd:8, newCustomers:3, procurement:{totalCost:5000}, marketingSpend:1000, conversions:10, leads:100 },context:ctx('t1',{name:'Biz'}),tenantId:'t1'},{});
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED, JSON.stringify(res.errors));
    const o=res.output;
    ok('metrics array present', Array.isArray(o.metrics) && o.metrics.length>=10);
    const gm=o.metrics.find(m=>m.name==='grossProfitMargin');
    ok('metric has formula/inputs/coverage/status', !!gm && !!gm.formula && Array.isArray(gm.requiredInputs) && !!gm.dataCoverage && !!gm.status);
    ok('revenue growth calculated negative', o.metrics.find(m=>m.name==='revenueGrowth').result < 0);
    ok('conversion rate calculated', o.metrics.find(m=>m.name==='conversionRate').result===10);
    ok('problem detection present', Array.isArray(o.problemDetection) && o.problemDetection.some(p=>p.issue==='declining_sales'));
    ok('recommendations prioritized', Array.isArray(o.growthRecommendations) && o.growthRecommendations.length>0);
    ok('cross functional analysis present', !!o.crossFunctionalAnalysis && !!o.crossFunctionalAnalysis.inventory);
    ok('unavailable metric returned null', o.metrics.find(m=>m.name==='inventoryTurnover').result===null);
  });
  await safe('missing data returns unavailable/nulls', async()=>{
    const res=await F.executeAgent(businessAnalyticsAgent,{input:{question:'status'},context:ctx('t1'),tenantId:'t1'},{});
    ok('succeeded', res.status===F.EXECUTION_STATUS.SUCCEEDED);
    ok('null/unavailable metrics present', res.output.metrics.filter(m=>m.status==='unavailable').length >= 5);
  });

  section('Tenant isolation and security');
  await safe('tenant mismatch blocked', async()=>{
    const res1=await F.executeAgent(inventoryProcurementAgent,{input:{objective:'x',inventory:[]},context:ctx('t1'),tenantId:'t2'},{});
    const res2=await F.executeAgent(documentIntelligenceAgent,{input:{objective:'x',document:{content:'Invoice No:1'}},context:ctx('t1'),tenantId:'t2'},{});
    ok('inventory tenant mismatch fails', res1.status===F.EXECUTION_STATUS.FAILED);
    ok('document tenant mismatch fails', res2.status===F.EXECUTION_STATUS.FAILED);
  });
  await safe('store tenant isolation', async()=>{
    const s=createInMemoryDocumentIntelligenceStore();
    let threw=false; try{ await s.save({analysisId:'a1'},{tenantId:'t1'}); await s.list({tenantId:'t2'}).then(r=>{ if(r.length!==0) throw new Error('leak'); }); await s.save({analysisId:'a1',tenantId:'t2'},{tenantId:'t1'}); } catch(e){ threw=true; }
    ok('store blocks cross-tenant/mismatch', threw===true);
  });

  section('Orchestrator integration');
  await safe('selects inventory/procurement and analytics', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, researchEngine: mockResearch(), store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Analyse inventory stock shortages and plan procurement from suppliers', context:{company:{location:'Lagos'}}, preferences:{autonomy:'planning_only', privacy:'local_only'} });
    const ids=r.selectedAgents.map(a=>a.agentId);
    ok('inventory/procurement selected', ids.includes('inventory-procurement-agent'), JSON.stringify(ids));
    ok('supplier intelligence may be selected', ids.includes('supplier-intelligence-agent') || ids.includes('inventory-procurement-agent'), JSON.stringify(ids));
  });
  await safe('selects document intelligence', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Analyse invoice and validate purchase order document', context:{company:{location:'Lagos'}}, preferences:{autonomy:'autonomous_read_only', privacy:'local_only'} });
    const ids=r.selectedAgents.map(a=>a.agentId);
    ok('document agent selected', ids.includes('document-intelligence-agent'), JSON.stringify(ids));
    const t=r.executionPlan.find(x=>x.agentId==='document-intelligence-agent');
    ok('document task executed read-only', t && t.executionStatus==='succeeded', t?JSON.stringify({s:t.executionStatus,e:t.error}):'missing');
  });
  await safe('approval required blocks consequential execution', async()=>{
    const reg=F.createAgentRegistry(); registerSpecialistAgents(reg);
    const orch=createCentralOrchestrator({ agentFramework:F, agentRegistry:reg, store:createInMemoryOrchestratorStore() });
    const r=await orch.orchestrate({ tenantId:'t1', objective:'Plan procurement and reorder stock', context:{company:{location:'Lagos'}}, preferences:{autonomy:'approval_required', privacy:'local_only'} });
    const t=r.executionPlan.find(x=>x.agentId==='inventory-procurement-agent');
    ok('inventory task awaiting approval', t && t.executionStatus==='awaiting_approval', t?JSON.stringify({s:t.executionStatus}):'missing');
  });

  const tests=results.filter(r=>r.kind==='t'); const passed=tests.filter(t=>t.s==='PASS').length; const failed=tests.filter(t=>t.s==='FAIL').length; const skipped=tests.filter(t=>t.s==='NOT TESTED').length;
  console.log('\n=== STAGE 10 INVENTORY/DOCS/ANALYTICS TEST REPORT ===');
  console.log(`Total: ${tests.length}\nPassed: ${passed}\nFailed: ${failed}\nSkipped/Not tested: ${skipped}`);
  for(const r of results){ if(r.kind==='section'){console.log('\n--- '+r.n+' ---'); continue;} console.log(`${r.s}\t${r.n}${r.d?' :: '+r.d:''}`); }
  console.log('\n=== SUMMARY ==='); console.log(JSON.stringify({total:tests.length,passed,failed,skipped},null,2));
  process.exit(failed>0?1:0);
})();
