#!/usr/bin/env node
const path = require('path');
const { pathToFileURL } = require('url');
const results=[];
function ok(name,cond,detail=''){results.push({name,pass:!!cond,detail,skipped:false}); console.log(`${cond?'PASS':'FAIL'}\t${name}${detail?` :: ${detail}`:''}`);} 
(async()=>{
  const root = path.resolve(__dirname,'..');
  const contracts = await import(pathToFileURL(path.join(root,'platform-core/shared/contracts.js')).href);
  const lead = await import(pathToFileURL(path.join(root,'platform-core/agents/lead-generation/lead-pipeline.js')).href);
  const approvals = await import(pathToFileURL(path.join(root,'platform-core/communications/approvals.js')).href);
  const accounts = await import(pathToFileURL(path.join(root,'platform-core/communications/account-registry.js')).href);
  const { createInMemoryLeadStore } = await import(pathToFileURL(path.join(root,'platform-core/storage/interfaces/lead-store.js')).href);

  // contracts
  const ctx = contracts.createTenantContext({ tenantId:'t1', actorId:'u1', roles:['admin'] });
  ok('tenant context created', ctx.tenantId==='t1' && ctx.actorId==='u1');
  let threw=false; try { contracts.assertTenantContext({}); } catch(e){ threw=e.code==='INVALID_TENANT_CONTEXT'; }
  ok('invalid tenant context rejected', threw);

  // lead store isolation
  const store = createInMemoryLeadStore();
  await store.upsertLead('t1',{id:'l1', businessName:'A'});
  await store.upsertLead('t2',{id:'l2', businessName:'B'});
  const t1 = await store.listLeads('t1');
  const t2 = await store.listLeads('t2');
  ok('lead store isolates tenants', t1.length===1 && t1[0].businessName==='A' && t2.length===1 && t2[0].businessName==='B');

  // lead upsert + duplicate
  const r1 = await lead.upsertLead({ tenantContext:ctx, store, leadInput:{ businessName:'Acme', website:'https://acme.test', sourceUrl:'https://example.com/acme', evidence:[{url:'https://example.com/acme'}] } });
  ok('lead upsert creates lead', r1.lead.businessName==='Acme' && r1.duplicateOf===null);
  const r2 = await lead.upsertLead({ tenantContext:ctx, store, leadInput:{ businessName:'Acme', website:'https://acme.test' } });
  ok('duplicate lead detected by website', r2.duplicateOf===r1.lead.id);

  // scoring
  const scored = lead.scoreLead({ businessName:'Acme', website:'https://acme.test', sourceUrl:'https://x', evidence:[{url:'https://x'}], publicContactChannels:[{type:'email',value:'sales@acme.test'}], industry:'retail', location:'Lagos', confidence:0.8 }, { targetIndustries:['retail'], targetLocations:['Lagos'], minCommercialSignal:true });
  ok('lead scoring returns score/reasons', typeof scored.score==='number' && scored.score>0 && scored.scoreReasons.length>0);
  ok('lead scoring explains qualification', typeof scored.qualified==='boolean');

  // transition
  const moved = await lead.transitionLead({ tenantContext:ctx, store, leadId:r1.lead.id, toStage: lead.LEAD_STAGE.QUALIFIED, note:'fit' });
  ok('lead stage transition works', moved.stage==='qualified');

  // approvals
  const apStore = approvals.createInMemoryApprovalStore();
  const draft = await approvals.submitDraft({ tenantContext:ctx, store: apStore, draftInput:{ channel:'email', to:'sales@acme.test', body:'Hello', reason:'outreach', agentId:'lead-generation-agent' } });
  ok('draft created pending approval', draft.status==='pending' && draft.tenantId==='t1');
  const approved = await approvals.decideDraft({ tenantContext:ctx, store: apStore, draftId:draft.id, decision:'approve' });
  ok('draft can be approved', approved.status==='approved');
  ok('draft history recorded', approved.history.length>=2);

  // no fake connected accounts
  const providers = accounts.listSupportedProviders();
  ok('providers listed as not connected by default', providers.length>=5 && providers.every(p=>p.status==='not_connected'));
  ok('providers marked unimplemented/not connected honestly', providers.find(p=>p.id==='gmail').implemented===false);
  const status = accounts.getProviderStatus('gmail', null);
  ok('missing connection returns not connected', status.status==='not_connected' && status.connection===null);

  const passed=results.filter(r=>r.pass&&!r.skipped).length;
  const failed=results.filter(r=>!r.pass).length;
  const skipped=results.filter(r=>r.skipped).length;
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({total:results.length,passed,failed,skipped},null,2));
  process.exit(failed?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
