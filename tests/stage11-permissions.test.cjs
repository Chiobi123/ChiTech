#!/usr/bin/env node
/**
 * Stage 11.2 - Permission-aware integration tests (local/static logic).
 * Covers adapter decisions used by /api/platform. No real DB, no browser, no prod.
 */
const { pathToFileURL } = require('url');
const path = require('path');

const results = [];
function ok(name, cond, detail='') { results.push({name, pass: !!cond, detail}); console.log(`${cond?'PASS':'FAIL'}\t${name}${detail?` :: ${detail}`:''}`); }

async function main() {
  const root = path.resolve(__dirname, '..');
  const perm = await import(pathToFileURL(path.join(root, 'chiitech/functions/api/platform-permissions.js')).href);
  const { resolvePlatformPermissionContext, capabilityAllowed, datasetAllowed, filterRequestedAgents } = perm;

  // Company administrator
  const admin = resolvePlatformPermissionContext({ id:'u1', company_id:'c1', role:'company_admin', departments:[] });
  ok('company_admin can use platform', admin.canUsePlatform === true);
  ok('company_admin gets all datasets', ['sales','expenses','products','customers','orders','debts'].every(d=>admin.allowedDatasets.includes(d)));
  ok('company_admin can run sales_analysis', capabilityAllowed(admin,'sales_analysis'));
  ok('company_admin can run inventory_procurement', capabilityAllowed(admin,'inventory_procurement'));
  ok('company_admin can run general', capabilityAllowed(admin,'general'));

  // Sales worker
  const salesWorker = resolvePlatformPermissionContext({ id:'u2', company_id:'c1', role:'worker', departments:['sales'] });
  ok('sales worker can use platform', salesWorker.canUsePlatform === true);
  ok('sales worker gets sales dataset only (+none else except maybe none)', datasetAllowed(salesWorker,'sales') === true);
  ok('sales worker denied products dataset', datasetAllowed(salesWorker,'products') === false);
  ok('sales worker denied customers dataset', datasetAllowed(salesWorker,'customers') === false);
  ok('sales worker denied expenses dataset', datasetAllowed(salesWorker,'expenses') === false);
  ok('sales worker can run sales_analysis', capabilityAllowed(salesWorker,'sales_analysis'));
  ok('sales worker cannot run inventory_procurement', capabilityAllowed(salesWorker,'inventory_procurement') === false);
  ok('sales worker cannot run customer_engagement', capabilityAllowed(salesWorker,'customer_engagement') === false);
  ok('sales worker can run market_research (no internal dataset required)', capabilityAllowed(salesWorker,'market_research') === true);

  // Inventory worker
  const invWorker = resolvePlatformPermissionContext({ id:'u3', company_id:'c1', role:'worker', departments:['products'] });
  ok('inventory worker gets products dataset', datasetAllowed(invWorker,'products') === true);
  ok('inventory worker denied sales dataset', datasetAllowed(invWorker,'sales') === false);
  ok('inventory worker can run inventory_procurement', capabilityAllowed(invWorker,'inventory_procurement') === true);
  ok('inventory worker can run supplier_intelligence', capabilityAllowed(invWorker,'supplier_intelligence') === true);
  ok('inventory worker cannot run sales_analysis', capabilityAllowed(invWorker,'sales_analysis') === false);

  // Worker without relevant access
  const noDeptWorker = resolvePlatformPermissionContext({ id:'u4', company_id:'c1', role:'worker', departments:[] });
  ok('worker with no departments cannot use platform', noDeptWorker.canUsePlatform === false);
  ok('worker with no departments gets no datasets', noDeptWorker.allowedDatasets.length === 0);
  ok('worker with no departments cannot run business_analytics', capabilityAllowed(noDeptWorker,'business_analytics') === false);

  // Unauthorised role
  const auditor = resolvePlatformPermissionContext({ id:'u5', company_id:'c1', role:'auditor', departments:[] });
  ok('auditor cannot use platform endpoint', auditor.canUsePlatform === false);
  ok('auditor gets no datasets', auditor.allowedDatasets.length === 0);
  const superAdmin = resolvePlatformPermissionContext({ id:'u6', company_id:'platform', role:'super_admin', departments:[] });
  ok('super_admin cannot use platform endpoint', superAdmin.canUsePlatform === false);
  ok('super_admin gets no company datasets', superAdmin.allowedDatasets.length === 0);
  const unknown = resolvePlatformPermissionContext({ id:'u7', company_id:'c1', role:'hacker', departments:['all'] });
  ok('unknown role cannot use platform', unknown.canUsePlatform === false);

  // Cross-company request (endpoint logic simulation)
  function simulateEndpoint(profile, bodyCompanyId) {
    if (!profile || !profile.company_id || profile.active !== true || profile.deleted_at) return {status:403,error:'inactive'};
    if (bodyCompanyId && bodyCompanyId !== profile.company_id) return {status:403,error:'workspace_mismatch'};
    const ctx = resolvePlatformPermissionContext(profile);
    if (!ctx.canUsePlatform) return {status:403,error:'not_authorised'};
    return {status:200,ctx};
  }
  const cross = simulateEndpoint({id:'u1',company_id:'c1',role:'company_admin',active:true,departments:[]}, 'c2');
  ok('cross-company request rejected', cross.status === 403 && cross.error === 'workspace_mismatch');
  const same = simulateEndpoint({id:'u1',company_id:'c1',role:'company_admin',active:true,departments:[]}, 'c1');
  ok('same-company request allowed for admin', same.status === 200);

  // Mixed-capability objective / requested agents filtering
  const mixed = filterRequestedAgents(['sales-order-management-agent','inventory-procurement-agent','market-research-agent'], salesWorker, 'general');
  ok('mixed objective: sales worker keeps sales agent', mixed.allowed.includes('sales-order-management-agent'));
  ok('mixed objective: sales worker blocks inventory agent', mixed.blocked.some(x=>x.agent==='inventory-procurement-agent'));
  ok('mixed objective: sales worker keeps market-research (no dataset required)', mixed.allowed.includes('market-research-agent'));
  ok('mixed objective: blocked reasons returned', mixed.blocked.length >= 1);

  // Dataset query plan simulation (only authorised datasets queried)
  function queryPlan(ctx) {
    const plan = {};
    for (const ds of ['sales','expenses','products','customers','orders','debts']) {
      plan[ds] = datasetAllowed(ctx, ds) ? 'query' : 'skip_denied';
    }
    return plan;
  }
  const planSales = queryPlan(salesWorker);
  ok('sales worker query plan queries sales only', planSales.sales === 'query');
  ok('sales worker query plan skips products', planSales.products === 'skip_denied');
  ok('sales worker query plan skips customers', planSales.customers === 'skip_denied');
  ok('sales worker query plan skips expenses', planSales.expenses === 'skip_denied');
  const planAdmin = queryPlan(admin);
  ok('admin query plan queries all datasets', Object.values(planAdmin).every(v=>v==='query'));

  // Capability/data-scope: worker with all depts
  const allWorker = resolvePlatformPermissionContext({ id:'u8', company_id:'c1', role:'worker', departments:['all'] });
  ok('worker with all depts can use platform', allWorker.canUsePlatform === true);
  ok('worker with all depts gets all datasets', ['sales','expenses','products','customers','orders','debts'].every(d=>allWorker.allowedDatasets.includes(d)));

  const passed = results.filter(r=>r.pass).length;
  const failed = results.filter(r=>!r.pass).length;
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({ total: results.length, passed, failed, skipped: 0 }, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
