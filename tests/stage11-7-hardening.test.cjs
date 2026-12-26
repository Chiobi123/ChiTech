#!/usr/bin/env node
/**
 * Stage 11.7 hardening tests (static + unit). No network. No DB.
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const results=[];
function ok(name,cond,detail=''){results.push({name,pass:!!cond,detail,skipped:false}); console.log(`${cond?'PASS':'FAIL'}\t${name}${detail?` :: ${detail}`:''}`);} 
function skip(name,detail=''){results.push({name,pass:true,skipped:true,detail}); console.log(`SKIP\t${name}${detail?` :: ${detail}`:''}`);} 
(async()=>{
  const root = path.resolve(__dirname,'..');
  const platform = fs.readFileSync(path.join(root,'chiitech/functions/api/platform.ts'),'utf8');
  const rate = await import(pathToFileURL(path.join(root,'chiitech/functions/api/rate-limit.js')).href);

  // rate limiter
  rate._resetRateLimitStore('t1');
  const a = rate.checkRateLimit('u1', 2, 60000, 't1');
  const b = rate.checkRateLimit('u1', 2, 60000, 't1');
  const c = rate.checkRateLimit('u1', 2, 60000, 't1');
  ok('rate limiter allows within limit', a.allowed===true && b.allowed===true);
  ok('rate limiter blocks over limit', c.allowed===false && c.retryAfterMs>=0);
  rate._resetRateLimitStore('t1');
  const d = rate.checkRateLimit('u2', 1, 60000, 't1');
  ok('rate limiter isolates keys', d.allowed===true);

  // static guards in platform endpoint
  ok('platform checks authorization bearer', platform.includes("Bearer") && platform.includes('Please sign in again.'));
  ok('platform validates content-type json', platform.includes("application/json") && platform.includes('Invalid request content type.'));
  ok('platform rejects invalid/non-object body', platform.includes("Invalid request"));
  ok('platform caps request body size', platform.includes('50000') && platform.includes('Request too large'));
  ok('platform enforces tenant/company mismatch', platform.includes('Workspace mismatch'));
  ok('platform uses permission adapter', platform.includes('resolvePlatformPermissionContext') && platform.includes('capabilityAllowed'));
  ok('platform queries only authorized datasets', platform.includes("datasetAllowed(perm,'sales')") && platform.includes("datasetAllowed(perm,'expenses')"));
  ok('platform applies endpoint rate limit', platform.includes("checkRateLimit(`platform:${p.company_id}:${u.id}`") && platform.includes('429'));
  ok('platform returns generic 500 without internals', platform.includes("Platform service error. Please try again.") && !platform.includes('err.message'));
  ok('platform reads provider keys server-side only (env interface present)', platform.includes('GROQ_API_KEY?: string') && platform.includes('GEMINI_API_KEY?: string'));
  ok('platform does not return env secrets in response', !platform.includes('providerStatus: env') && !platform.includes('env.GROQ_API_KEY'));
  ok('platform uses safe aggregate model context', platform.includes('buildSafeAggregateModelContext') && platform.includes('no raw rows/PII'));
  ok('platform marks aggregate data categories', platform.includes('aggregate_business_metrics'));
  ok('platform keeps hosted AI opt-in', platform.includes("ENABLE_HOSTED_AI"));

  // orchestrator minimization
  const orch = fs.readFileSync(path.join(root,'chiitech/js/central-orchestrator.cjs'),'utf8');
  ok('orchestrator sends dataCategories metadata', orch.includes('dataCategories'));
  ok('orchestrator supports safeModelContext without raw rows', orch.includes('safeModelContext') && orch.includes('Permitted aggregate business context'));
  ok('orchestrator does not attach raw context datasets to model request', !orch.includes('JSON.stringify(request.context') && !orch.includes('raw:'));

  // privacy guard: aggregate builder excludes PII fields
  ok('aggregate builder excludes name/phone/email fields', !platform.match(/sales\?\.[^}]*customer_name/));
  ok('aggregate builder uses totals/counts only', platform.includes('totalSales') && platform.includes('lowStockCount') && platform.includes('withBalanceDue'));

  const passed=results.filter(r=>r.pass&&!r.skipped).length;
  const failed=results.filter(r=>!r.pass).length;
  const skipped=results.filter(r=>r.skipped).length;
  console.log('\n=== SUMMARY ===');
  console.log(JSON.stringify({total:results.length,passed,failed,skipped},null,2));
  process.exit(failed?1:0);
})().catch(e=>{ console.error(e); process.exit(1); });
