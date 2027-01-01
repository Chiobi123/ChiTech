import { createCentralOrchestrator, createInMemoryOrchestratorStore } from '../../js/central-orchestrator.js';
import * as AgentFramework from '../../js/agent-framework.esm.js';
import { registerSpecialistAgents } from '../../js/specialist-agents.esm.js';
import { createBusinessResearchEngine } from '../../js/business-research-engine.js';
import { createDuckDuckGoProvider } from '../../js/research-providers/duckduckgo-provider.js';
import { createSearxngProvider } from '../../js/research-providers/searxng-provider.js';
import { createModelGateway } from '../../js/model-gateway.esm.js';
import { createOpenAICompatibleProvider } from '../../js/model-providers/openai-compatible-provider.js';
import { createCloudflareWorkersAIProvider } from '../../js/model-providers/cloudflare-workers-ai-provider.js';
import { createGeminiProvider } from '../../js/model-providers/gemini-provider.js';
import { createInMemoryUsageController } from '../../js/model-usage-controller.js';
import { resolvePlatformPermissionContext, capabilityAllowed, datasetAllowed, filterRequestedAgents } from './platform-permissions.js';
import { checkRateLimit } from './rate-limit.js';
import { assessDataReadiness, buildReadinessSummary } from '../../js/data-readiness.js';
import { normalizePlatformReport } from '../../js/platform-report-normalizer.js';

interface Env {
  AI?: { run: (model:string,input:Record<string,unknown>)=>Promise<any> };
  SEARXNG_BASE_URL?: string;
  LOCAL_LLM_BASE_URL?: string;
  LOCAL_LLM_MODEL?: string;
  LOCAL_LLM_API_KEY?: string;
  CF_AI_MODEL?: string;
  ENABLE_HOSTED_AI?: string;
  AI_PRIMARY_PROVIDER?: string;
  AI_SECONDARY_PROVIDER?: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  GROQ_BASE_URL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_BASE_URL?: string;
  AI_TIMEOUT_MS?: string;
  AI_MAX_RETRIES?: string;
  AI_PER_TENANT_PER_DAY?: string;
  AI_PER_USER_PER_DAY?: string;
  AI_GLOBAL_PER_DAY?: string;
  AI_PER_TENANT_PER_MINUTE?: string;
  AI_GLOBAL_PER_MINUTE?: string;
}
interface Ctx { request:Request; env:Env; }
const SB="https://qmypqghktxlscibgxgxo.supabase.co";
const KEY="sb_publishable_TTO8Oaxa7Gwoa6lUDz8hZQ_RDCQmhc0";
const cutoff=new Date(Date.now()-365*86400000).toISOString();
const json=(x:unknown,s=200,extraHeaders:Record<string,string>={})=>new Response(JSON.stringify(x),{status:s,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...extraHeaders}});


const n=(x:unknown)=>Number.isFinite(Number(x))?Number(x):0;

async function sb(path:string,token:string,init:RequestInit={}){
 const h=new Headers(init.headers||{});h.set("apikey",KEY);h.set("authorization","Bearer "+token);h.set("accept","application/json");
 return fetch(SB+path,{...init,headers:h});
}
async function rows(table:string,select:string,token:string,filters:Record<string,string>={}){
 const q=new URLSearchParams({select,...filters});const r=await sb("/rest/v1/"+table+"?"+q,token);
 if(!r.ok)return {rows:[],available:false,error:r.status};const d=await r.json();return {rows:Array.isArray(d)?d:[],available:true};
}

const ALLOWED_OBJECTIVES = new Set(['business_discovery','business_intelligence','growth_strategy','market_research','supplier_intelligence','partnership_outreach','marketing','customer_engagement','sales_analysis','inventory_procurement','document_intelligence','business_analytics','general']);

function sanitizeObjective(v:unknown){
 const s=String(v||'').trim().slice(0,500);
 return s || 'Analyze my business and recommend next actions';
}
function sanitizeMode(v:unknown){
 const s=String(v||'general').trim().toLowerCase();
 return ALLOWED_OBJECTIVES.has(s) ? s : 'general';
}

const _usageControllers: any = (globalThis as any).__chiitechUsageControllers || ((globalThis as any).__chiitechUsageControllers = new Map());
function getUsageController(env:Env) {
  const key = 'default';
  if (!_usageControllers.has(key)) {
    _usageControllers.set(key, createInMemoryUsageController({
      perTenantPerDay: Number(env.AI_PER_TENANT_PER_DAY || 200),
      perUserPerDay: Number(env.AI_PER_USER_PER_DAY || 60),
      globalPerDay: Number(env.AI_GLOBAL_PER_DAY || 1000),
      perTenantPerMinute: Number(env.AI_PER_TENANT_PER_MINUTE || 20),
      globalPerMinute: Number(env.AI_GLOBAL_PER_MINUTE || 60),
      maxConcurrentPerTenant: 2,
      maxConcurrentGlobal: 10,
    }));
  }
  return _usageControllers.get(key);
}

function buildResearchEngine(env:Env) {
  const engine = createBusinessResearchEngine();
  try { engine.registerProvider(createDuckDuckGoProvider({})); } catch {}
  const searx = String(env?.SEARXNG_BASE_URL || '').trim();
  if (searx) { try { engine.registerProvider(createSearxngProvider({ baseUrl: searx })); } catch {} }
  return engine;
}

type ModelInfo = { gateway:any; models:any[]; primary:string|null; secondary:string|null; hostedEnabled:boolean; usageController:any; privacyNote:string };
function buildModelGateway(env:Env, usageController:any): ModelInfo {
  const timeoutMs = Math.max(1000, Number(env.AI_TIMEOUT_MS || 30000));
  const maxRetries = Math.max(0, Math.min(2, Number(env.AI_MAX_RETRIES || 1)));
  const gateway = createModelGateway({
    defaultTimeoutMs: timeoutMs,
    maxRetries,
    hooks: {
      beforeGenerate: async ({ request }: any) => {
        const tenantId = String(request?.tenantId || '');
        const userId = String(request?.metadata?.actorUserId || 'anonymous');
        const reservation = usageController.check({ tenantId, userId });
        if (!reservation.allowed) return { allowed:false, reason: reservation.reason, details: { code: reservation.code, retryAfterMs: reservation.retryAfterMs, exceeded: reservation.exceeded } };
        (request.metadata ||= {}).__reservation = reservation;
        return { allowed:true };
      },
      recordUsage: async ({ request, response }: any) => {
        const tenantId = String(request?.tenantId || '');
        const userId = String(request?.metadata?.actorUserId || 'anonymous');
        const reservation = request?.metadata?.__reservation;
        usageController.record({ tenantId, userId, provider: response?.provider || null, model: response?.model || null, ok: !!response?.ok, dataCategories: request?.metadata?.dataCategories || ['objective_text_only'] });
        usageController.release(reservation);
      }
    }
  });
  const models:any[] = [];
  const hostedEnabled = String(env?.ENABLE_HOSTED_AI || '').toLowerCase() === 'true';
  const primary = String(env?.AI_PRIMARY_PROVIDER || 'groq').toLowerCase().trim() || 'groq';
  const secondary = String(env?.AI_SECONDARY_PROVIDER || 'cloudflare').toLowerCase().trim() || 'cloudflare';

  function registerLocal() {
    const localBase = String(env?.LOCAL_LLM_BASE_URL || '').trim();
    const localModel = String(env?.LOCAL_LLM_MODEL || '').trim();
    if (!localBase || !localModel) return;
    try {
      const p = createOpenAICompatibleProvider({ id:'local-openai-compatible', baseUrl: localBase, locality:'local', defaultModel: localModel, apiKey: env?.LOCAL_LLM_API_KEY || null });
      gateway.registerProvider(p);
      gateway.registerModel({ id: localModel, providerId:'local-openai-compatible', capabilities:['chat','analysis','reasoning','extraction','conversation'], enabled:true });
      models.push({ id: localModel, provider:'local-openai-compatible', locality:'local', hosted:false });
    } catch {}
  }
  function registerGroq() {
    if (!hostedEnabled) return;
    const key = String(env?.GROQ_API_KEY || '').trim();
    const model = String(env?.GROQ_MODEL || '').trim();
    if (!key || !model) return;
    const baseUrl = String(env?.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').trim();
    try {
      const p = createOpenAICompatibleProvider({ id:'groq', baseUrl, locality:'remote', defaultModel: model, apiKey: key });
      gateway.registerProvider(p);
      gateway.registerModel({ id: model, providerId:'groq', capabilities:['chat','analysis','reasoning','extraction','conversation'], enabled:true });
      models.push({ id:model, provider:'groq', locality:'remote', hosted:true });
    } catch {}
  }
  function registerGemini() {
    if (!hostedEnabled) return;
    const key = String(env?.GEMINI_API_KEY || '').trim();
    const model = String(env?.GEMINI_MODEL || '').trim();
    if (!key || !model) return;
    const baseUrl = String(env?.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').trim();
    try {
      const p = createGeminiProvider({ id:'gemini', baseUrl, defaultModel: model, apiKey: key });
      gateway.registerProvider(p);
      gateway.registerModel({ id: model, providerId:'gemini', capabilities:['chat','analysis','reasoning','extraction','conversation'], enabled:true });
      models.push({ id:model, provider:'gemini', locality:'remote', hosted:true });
    } catch {}
  }
  function registerCloudflare() {
    if (!hostedEnabled) return;
    const cfModel = String(env?.CF_AI_MODEL || '').trim();
    if (!env?.AI || typeof env.AI.run !== 'function' || !cfModel) return;
    try {
      const p = createCloudflareWorkersAIProvider({ id:'cloudflare-workers-ai', env: env.AI, defaultModel: cfModel });
      gateway.registerProvider(p);
      gateway.registerModel({ id: cfModel, providerId:'cloudflare-workers-ai', capabilities:['chat','analysis','reasoning','extraction','conversation'], enabled:true });
      models.push({ id: cfModel, provider:'cloudflare-workers-ai', locality:'remote', hosted:true });
    } catch {}
  }

  const order = [primary, secondary, 'groq','cloudflare','gemini','local'].filter((v,i,a)=>v && a.indexOf(v)===i);
  for (const name of order) {
    if (name==='groq') registerGroq();
    else if (name==='gemini') registerGemini();
    else if (name==='cloudflare' || name==='cloudflare-workers-ai') registerCloudflare();
    else if (name==='local') registerLocal();
  }
  if (!models.some(m=>m.provider==='local-openai-compatible')) registerLocal();

  const privacyNote = hostedEnabled
    ? 'Hosted AI enabled by server config. Only objective text (no raw dataset rows/secrets) is sent to model providers. Tenant/user limits applied.'
    : 'Hosted AI disabled. No external hosted model provider registered. Local configured provider may be used when available; otherwise deterministic fallback.';
  return { gateway, models, primary, secondary, hostedEnabled, usageController, privacyNote };
}

function providerStatus(env:Env, researchEngine:any, modelInfo:ModelInfo, usageSnapshot?:any) {
  const providers = typeof researchEngine?.listProviders === 'function' ? researchEngine.listProviders() : [];
  const hostedModels = (modelInfo?.models||[]).filter((m:any)=>m.hosted);
  const localModels = (modelInfo?.models||[]).filter((m:any)=>!m.hosted);
  return {
    research: {
      available: providers.some((p:any)=>p && p.available),
      providers: providers.map((p:any)=>({ id:p.id, available: !!p.available, capabilities: p.capabilities||[] })),
      mode: providers.some((p:any)=>p && p.available) ? 'live_research_available' : 'live_research_unavailable',
    },
    inference: {
      available: Array.isArray(modelInfo?.models) && modelInfo.models.length > 0,
      hostedEnabled: !!modelInfo?.hostedEnabled,
      mode: hostedModels.length > 0 ? 'hosted_ai_available' : (localModels.length > 0 ? 'local_model_configured' : 'deterministic_fallback_active'),
      activeMode: hostedModels.length > 0 ? 'hosted_primary_with_fallback' : (localModels.length > 0 ? 'local_model' : 'deterministic_fallback'),
      primary: modelInfo?.primary || null,
      secondary: modelInfo?.secondary || null,
      configuredProviders: (modelInfo?.models||[]).map((m:any)=>({ provider:m.provider, locality:m.locality, hosted: !!m.hosted })),
      modelCount: (modelInfo?.models||[]).length,
    },
    usage: usageSnapshot ? {
      day: usageSnapshot.day, tenantDay: usageSnapshot.tenantDay, userDay: usageSnapshot.userDay, globalDay: usageSnapshot.globalDay,
      limits: usageSnapshot.limits,
      note: 'In-memory counters only (test/single-instance). Persistent store required before multi-instance production.'
    } : { note: 'In-memory counters only (test/single-instance). Persistent store required before multi-instance production.' },
    privacy: {
      note: modelInfo?.privacyNote || 'Only objective text/aggregates sent to model providers when enabled. No raw dataset rows/secrets.',
      dataCategoriesSentToModel: modelInfo?.models?.length ? ['objective_text_only','aggregate_business_metrics'] : ['none'],
      internalDatasetsSent: [],
      internalRecordsSent: false,
    }
  };
}

function buildPromptFromMode(mode:string, question:string){
 const q=sanitizeObjective(question);
 const map:Record<string,string>={
  business_discovery:`Analyze this business and explain what kind of business it is, its model, and key signals. ${q}`,
  business_intelligence:`Analyze business performance, KPIs, strengths, weaknesses and risks. ${q}`,
  growth_strategy:`Generate growth strategy recommendations with priorities and evidence. ${q}`,
  market_research:`Research market and competitors relevant to this business. ${q}`,
  supplier_intelligence:`Find and compare supplier options relevant to this business. ${q}`,
  partnership_outreach:`Identify partnership opportunities and prepare outreach drafts. ${q}`,
  marketing:`Create a marketing strategy and campaign plan for this business. ${q}`,
  customer_engagement:`Analyze customer enquiries/retention and draft responses/follow-ups. ${q}`,
  sales_analysis:`Analyze leads, sales pipeline and sales performance. ${q}`,
  inventory_procurement:`Analyze inventory and prepare procurement recommendations. ${q}`,
  document_intelligence:`Analyze supplied business document information and flag issues. ${q}`,
  business_analytics:`Provide cross-functional business analytics and operational recommendations. ${q}`,
  general:q
 };
 return map[mode] || q;
}

function buildContext(company:any, profile:any, data:any, requestInput:any){
 const allowed = (k:string)=> data?.[k]?.denied !== true;
 const sales=allowed('sales') ? (data.sales?.rows||[]) : [];
 const expenses=allowed('expenses') ? (data.expenses?.rows||[]) : [];
 const products=allowed('products') ? (data.products?.rows||[]) : [];
 const customers=allowed('customers') ? (data.customers?.rows||[]) : [];
 const orders=allowed('orders') ? (data.orders?.rows||[]) : [];
 const debts=allowed('debts') ? (data.debts?.rows||[]) : [];
 const salesTotal = sales.reduce((t:any,r:any)=>t+n(r.total),0);
 const costTotal = sales.reduce((t:any,r:any)=>t+n(r.cost),0);
 const expenseTotal = expenses.reduce((t:any,r:any)=>t+n(r.amount),0);
 const grossProfit = salesTotal-costTotal;
 const grossMargin = salesTotal>0 ? (grossProfit/salesTotal)*100 : null;
 const productNames = allowed('products') ? products.slice(0,10).map((p:any)=>p?.name).filter(Boolean) : [];
 const deniedDatasets = ['sales','expenses','products','customers','orders','debts'].filter(k=>!allowed(k));
 return {
  tenant: { companyId: company.id },
  company: { id: company.id, name: company.name, plan: company.plan, products: productNames },
  discovery: { verified: { businessIdentity: { name: company.name }, industry: { industryId: null }, businessModel: { businessModelId: null, confidence: 0.2 } } },
  bi: { verified: { performance: { kpis: [
    ...(allowed('sales') ? [
      { name:'totalRevenue', grossSales:salesTotal, netSales:salesTotal, vatTotal:sales.reduce((t:any,r:any)=>t+n(r.vat),0) },
      { name:'grossMargin', value:grossMargin, grossProfit },
      { name:'averageTransactionValue', value: sales.length? salesTotal/sales.length : 0 }
    ] : []),
    ...(allowed('expenses') ? [{ name:'totalExpenses', value: expenseTotal }] : [])
  ], problems: [] } } },
  objectives: [sanitizeObjective(requestInput?.objective || requestInput?.question)],
  constraints: { deniedDatasets },
  resources: {
    productsCount: allowed('products') ? products.length : null,
    customersCount: allowed('customers') ? customers.length : null,
    salesCount: allowed('sales') ? sales.length : null,
    ordersCount: allowed('orders') ? orders.length : null
  },
  dataSummary: {
    salesCount: allowed('sales') ? sales.length : 'denied',
    expensesCount: allowed('expenses') ? expenses.length : 'denied',
    productsCount: allowed('products') ? products.length : 'denied',
    customersCount: allowed('customers') ? customers.length : 'denied',
    ordersCount: allowed('orders') ? orders.length : 'denied',
    debtsCount: allowed('debts') ? debts.length : 'denied',
    coverageNote:'Latest 365 days, capped records, RLS-scoped. Denied datasets were not queried.'
  },
  raw: {
    sales: allowed('sales') ? sales.slice(0,100) : [],
    expenses: allowed('expenses') ? expenses.slice(0,100) : [],
    products: allowed('products') ? products.slice(0,100) : [],
    customers: allowed('customers') ? customers.slice(0,100) : [],
    orders: allowed('orders') ? orders.slice(0,100) : [],
    debts: allowed('debts') ? debts.slice(0,50) : []
  }
 };
}

export const onRequestOptions = async () => new Response(null,{status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST,OPTIONS","access-control-allow-headers":"content-type,authorization"}});

export const onRequestPost = async (ctx:Ctx) => {
 const {request, env} = ctx;
 if(request.method!=="POST") return json({error:"POST only."},405);
 const auth=request.headers.get("authorization")||""; if(!/^Bearer\s+\S+/i.test(auth)) return json({error:"Please sign in again."},401);
 const token=auth.replace(/^Bearer\s+/i,"").trim();
 const ct = String(request.headers.get('content-type')||'').toLowerCase();
 if (ct && !ct.includes('application/json')) return json({error:'Invalid request content type.'},415);
 let b:any; try{ b=await request.json(); } catch { return json({error:"Invalid request."},400); }
 if (!b || typeof b !== 'object' || Array.isArray(b)) return json({error:"Invalid request."},400);
 if (JSON.stringify(b).length > 50000) return json({error:"Request too large."},413);

 const ur=await sb("/auth/v1/user",token); if(!ur.ok) return json({error:"Your session has expired. Sign in again."},401);
 const u=await ur.json();
 const pp=await rows("profiles","id,company_id,email,name,role,departments,active,deleted_at",token,{id:"eq."+u.id,limit:"1"});
 const p=pp.rows[0];
 if(!p||!p.company_id||p.active!==true||p.deleted_at) return json({error:"This account cannot run platform analysis for this workspace."},403);
 if(b.company_id && b.company_id!==p.company_id) return json({error:"Workspace mismatch."},403);

 const cr=await rows("companies","id,name,plan,created_at,deleted_at",token,{id:"eq."+p.company_id,limit:"1"});
 const c=cr.rows[0]; if(!c||c.deleted_at) return json({error:"Your workspace is unavailable."},403);

 const rl = checkRateLimit(`platform:${p.company_id}:${u.id}`, 30, 60_000, 'platform-api');
 if (!rl.allowed) return json({ ok:false, error:'Rate limit exceeded. Please wait before retrying.', retryAfterMs: rl.retryAfterMs }, 429, { 'retry-after': String(Math.ceil(rl.retryAfterMs/1000)) });

 const perm = resolvePlatformPermissionContext(p);
 if (!perm.canUsePlatform) return json({error:"This account is not authorised to use the platform analysis endpoint.", permissionContext:{ role:perm.role, allowedDatasets:perm.allowedDatasets, allowedCapabilities:perm.allowedCapabilities, reasons:perm.reasons }},403);

 const mode=sanitizeMode(b?.mode);
 const question=sanitizeObjective(b?.question || b?.objective);
 if (!capabilityAllowed(perm, mode)) {
  return json({
   ok:false, error:"You do not have permission for this capability.", mode,
   tenant:{companyId:c.id, companyName:c.name}, actor:{userId:u.id, role:p.role},
   permissionContext:{ role:perm.role, departments:perm.departments, allowedDatasets:perm.allowedDatasets, allowedCapabilities:perm.allowedCapabilities, reasons:perm.reasons },
   limitations:[`Capability '${mode}' is not permitted for this account's authorised datasets/departments.`]
  },403);
 }

 const requestedAgentsRaw = Array.isArray(b?.agents) ? b.agents.filter((x:any)=>typeof x==='string').slice(0,5) : [];
 const agentGate = filterRequestedAgents(requestedAgentsRaw, perm, mode as any);
 const requestedAgents = agentGate.allowed;

 // read-only authorized data (only datasets the actor is permitted to access)
 const f="eq."+p.company_id, cut="gte."+cutoff;
 const denied = (name:string) => ({rows:[], available:false, denied:true, reason:`Not authorised for ${name} dataset.`});
 const [sales,expenses,products,customers,orders,debts] = await Promise.all([
  datasetAllowed(perm,'sales') ? rows("sales","time,total,cost,vat,discount,payment,customer_name,items,invoice_no",token,{company_id:f,time:cut,order:"time.desc",limit:"200"}) : Promise.resolve(denied('sales')),
  datasetAllowed(perm,'expenses') ? rows("expenses","time,category,note,amount,flag,reason,logged_by",token,{company_id:f,time:cut,order:"time.desc",limit:"200"}) : Promise.resolve(denied('expenses')),
  datasetAllowed(perm,'products') ? rows("products","name,category,cost,price,stock,reorder",token,{company_id:f,order:"name.asc",limit:"200"}) : Promise.resolve(denied('products')),
  datasetAllowed(perm,'customers') ? rows("customers","name,total_spent,balance_due,last_purchase,visits,tier",token,{company_id:f,order:"total_spent.desc",limit:"200"}) : Promise.resolve(denied('customers')),
  datasetAllowed(perm,'orders') ? rows("orders","channel,customer_name,items,total,status,placed_at",token,{company_id:f,order:"placed_at.desc",limit:"100"}) : Promise.resolve(denied('orders')),
  datasetAllowed(perm,'debts') ? rows("debts","direction,party,amount,due_date,status,note",token,{company_id:f,order:"created_at.desc",limit:"100"}) : Promise.resolve(denied('debts')),
 ]);
 const data = { sales,expenses,products,customers,orders,debts };

 const readiness = assessDataReadiness({
  mode,
  datasets: data,
  permission: { deniedDatasets: perm.deniedDatasets },
  hasDocumentInput: mode === 'document_intelligence' && String(question||'').trim().length > 20,
  hasResearchEvidence: false
 });
 const readinessSummary = buildReadinessSummary(readiness);

 if (String(b?.action||'').toLowerCase() === 'readiness') {
  return json({
   ok:true, service:'chiitech-platform-integration', stage:'11.5', mode, status:'readiness',
   tenant:{ companyId:c.id, companyName:c.name }, actor:{ userId:u.id, role:p.role },
   request:{ question, mode, action:'readiness' },
   permissionContext:{ role:perm.role, departments:perm.departments, readOnly:true, tenantBound:true, allowedDatasets:perm.allowedDatasets, deniedDatasets:perm.deniedDatasets, allowedCapabilities:perm.allowedCapabilities },
   dataCoverage:{ sales: sales.available===true, expenses: expenses.available===true, products: products.available===true, customers: customers.available===true, orders: orders.available===true, debts: debts.available===true, denied: perm.deniedDatasets, note:'RLS-scoped, read-only, capped records. Only authorised datasets were queried.' },
   readiness,
   readinessSummary,
   limitations:[ 'Read-only readiness check. No external actions executed.', ...perm.deniedDatasets.map(d=>`Dataset '${d}' was not queried because this account is not authorised for it.`) ]
  });
 }

 const input = { objective: buildPromptFromMode(mode, question), question, mode, maxSources: Math.min(3, Number(b?.maxSources||2)||2), privacy: 'local_only' };

 function buildSafeAggregateModelContext(data:any){
  // Permission-filtered aggregates only. No names, phones, emails, addresses, notes, raw rows, secrets.
  const agg:any = { note:'Aggregates only; no raw records/PII.', datasetsIncluded: [] as string[], datasetsDenied: [] as string[] };
  const add = (k:string, v:any) => { agg[k]=v; agg.datasetsIncluded.push(k); };
  const denied = (k:string) => { agg.datasetsDenied.push(k); };
  if (data.sales?.denied) denied('sales'); else {
    const rows=data.sales?.rows||[]; const total=rows.reduce((t:number,r:any)=>t+n(r.total),0); const cost=rows.reduce((t:number,r:any)=>t+n(r.cost),0);
    add('sales', { count: rows.length, totalSales: total, totalCost: cost, grossProfit: total-cost, avgSale: rows.length? total/rows.length:0 });
  }
  if (data.expenses?.denied) denied('expenses'); else { const rows=data.expenses?.rows||[]; add('expenses', { count: rows.length, total: rows.reduce((t:number,r:any)=>t+n(r.amount),0) }); }
  if (data.products?.denied) denied('products'); else { const rows=data.products?.rows||[]; const low=rows.filter((r:any)=>n(r.stock)<=n(r.reorder)&&n(r.reorder)>0).length; add('products', { count: rows.length, lowStockCount: low }); }
  if (data.customers?.denied) denied('customers'); else { const rows=data.customers?.rows||[]; const owing=rows.filter((r:any)=>n(r.balance_due)>0).length; add('customers', { count: rows.length, withBalanceDue: owing }); }
  if (data.orders?.denied) denied('orders'); else { const rows=data.orders?.rows||[]; add('orders', { count: rows.length, pending: rows.filter((r:any)=>String(r.status||'').toLowerCase().includes('pending')).length }); }
  if (data.debts?.denied) denied('debts'); else { const rows=data.debts?.rows||[]; add('debts', { count: rows.length, overdue: rows.filter((r:any)=>String(r.status||'').toLowerCase().includes('overdue')).length, total: rows.reduce((t:number,r:any)=>t+n(r.amount),0) }); }
  return agg;
 }
 const safeModelContext = buildSafeAggregateModelContext(data);

 const framework = AgentFramework;
 const registry = framework.createAgentRegistry();
 registerSpecialistAgents(registry);
 const researchEngine = buildResearchEngine(env);
 const usageController = getUsageController(env);
 const modelInfo = buildModelGateway(env, usageController);
 const modelGateway = (modelInfo.models.length > 0) ? modelInfo.gateway : null;
 const orchestrator = createCentralOrchestrator({ agentFramework: framework, agentRegistry: registry, researchEngine, modelGateway, store: createInMemoryOrchestratorStore() });

 const permissionLimitations = [
  ...perm.deniedDatasets.map(d=>`Dataset '${d}' was not queried because this account is not authorised for it.`),
  ...agentGate.blocked.map(x=>`Agent '${x.agent}' was not run: ${x.reason}`)
 ];

 const usageSnapshot = usageController.snapshot(p.company_id, u.id);
 const statusInfo = providerStatus(env, researchEngine, modelInfo, usageSnapshot);

 const orchReq = {
  tenantId: p.company_id,
  actorUserId: u.id,
  objective: input.objective,
  context: { ...buildContext(c,p,data,input), readiness, readinessSummary },
  requestedAgents,
  safeModelContext,
  constraints: { readOnly:true, noExternalActions:true, maxSteps: 5 },
  preferences: { autonomy: 'autonomous_read_only', privacy: 'local_only', maxSteps: 5, useModelForInterpretation: false },
  input: { ...input, actorUserId: u.id }
 };

 const result = await orchestrator.orchestrate(orchReq);

 const status = result?.status || 'unknown';
 const ok = ['completed','partially_completed','planning_only'].includes(status);
 const quotaExhausted = !!(result?.modelUsage?.lastError && (String(result.modelUsage.lastError.code||'').includes('LIMIT') || String(result.modelUsage.lastError.message||'').toLowerCase().includes('quota') || String(result.modelUsage.lastError.message||'').toLowerCase().includes('limit')));
 if (quotaExhausted) {
  statusInfo.inference.quotaExhausted = true;
  statusInfo.inference.activeMode = 'quota_exhausted_deterministic_fallback';
 }
 const responsePayload = normalizePlatformReport({
  ok,
  service: 'chiitech-platform-integration',
  stage: '11.5',
  mode,
  status,
  tenant: { companyId: c.id, companyName: c.name },
  actor: { userId: u.id, role: p.role },
  request: { question, mode },
  permissionContext: {
    role: perm.role,
    departments: perm.departments,
    readOnly: true,
    tenantBound: true,
    allowedDatasets: perm.allowedDatasets,
    deniedDatasets: perm.deniedDatasets,
    allowedCapabilities: perm.allowedCapabilities
  },
  dataCoverage: {
    sales: sales.available === true, expenses: expenses.available === true, products: products.available === true,
    customers: customers.available === true, orders: orders.available === true, debts: debts.available === true,
    denied: perm.deniedDatasets,
    note:'RLS-scoped, read-only, capped records. Only authorised datasets were queried.'
  },
  readiness,
  readinessSummary,
  providerStatus: statusInfo,
  result,
  limitations: [
   'Read-only integration. No external actions executed.',
   'No autonomous emails/messages/orders/payments/inventory changes.',
   statusInfo.research.available ? 'Live web research providers are configured (server-side). Evidence and retrieval status are shown per source.' : 'No live web research provider is currently reachable/configured; research agents may use deterministic fallback or report unavailable.',
   statusInfo.inference.mode === 'hosted_ai_available' ? 'Hosted AI provider configured (server-side, explicit opt-in). Output remains decision support.' : (statusInfo.inference.mode === 'local_model_configured' ? 'Local model provider configured (server-side). Output remains decision support.' : 'No model provider configured; deterministic fallback active.'),
   quotaExhausted ? 'Provider quota/usage limit reached; deterministic fallback was used for this request.' : 'Provider usage controls active (per-tenant/per-user/global, in-memory).',
   'Only objective text + permission-filtered aggregate metrics (no raw rows/PII/secrets) are sent to model providers when enabled.',
   'Results are decision support and require human review.',
   'Execution history/usage persistence is in-memory/test-only in this stage (no production schema changes).',
   ...permissionLimitations,
   ...((readiness?.selectedAnalysis?.missingRequired||[]).length ? [`Missing required data for selected analysis: ${readiness.selectedAnalysis.missingRequired.join(', ')}.`] : [])
  ]
 });
 return json(responsePayload);
};

export const onRequest = async (ctx:Ctx) => {
 if (ctx.request.method === 'OPTIONS') return onRequestOptions();
 try { return await onRequestPost(ctx); } catch { return json({ok:false,error:'Platform service error. Please try again.'},500); }
};
