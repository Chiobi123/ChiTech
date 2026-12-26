/**
 * Central AI Orchestrator (Stage 6) - independent core.
 * Dependency-injected. No ChiiTech auth/DB/routes/frontend globals.
 */
const { createInMemoryOrchestratorStore } = require('./orchestrator-store.cjs');

const ORCH_VERSION = '1.0.0';
const LIFECYCLE = Object.freeze({
  RECEIVE_OBJECTIVE: 'RECEIVE_OBJECTIVE',
  VALIDATE_CONTEXT: 'VALIDATE_CONTEXT',
  ANALYSE_BUSINESS: 'ANALYSE_BUSINESS',
  IDENTIFY_BUSINESS_NEEDS: 'IDENTIFY_BUSINESS_NEEDS',
  SELECT_STRATEGY: 'SELECT_STRATEGY',
  IDENTIFY_REQUIRED_AGENTS: 'IDENTIFY_REQUIRED_AGENTS',
  BUILD_EXECUTION_PLAN: 'BUILD_EXECUTION_PLAN',
  VALIDATE_PERMISSIONS: 'VALIDATE_PERMISSIONS',
  REQUEST_APPROVAL_WHEN_REQUIRED: 'REQUEST_APPROVAL_WHEN_REQUIRED',
  EXECUTE_APPROVED_TASKS: 'EXECUTE_APPROVED_TASKS',
  EVALUATE_RESULTS: 'EVALUATE_RESULTS',
  HANDLE_FAILURES: 'HANDLE_FAILURES',
  GENERATE_FINAL_REPORT: 'GENERATE_FINAL_REPORT',
});
const STATUS = Object.freeze({
  COMPLETED: 'completed',
  PARTIALLY_COMPLETED: 'partially_completed',
  AWAITING_APPROVAL: 'awaiting_approval',
  PLANNING_ONLY: 'planning_only',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});
const TASK_STATUS = Object.freeze({
  PENDING: 'pending', READY: 'ready', BLOCKED: 'blocked', AWAITING_APPROVAL: 'awaiting_approval',
  RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed', CANCELLED: 'cancelled', SKIPPED: 'skipped'
});
const AUTONOMY = Object.freeze({ PLANNING_ONLY: 'planning_only', APPROVAL_REQUIRED: 'approval_required', AUTONOMOUS_READ_ONLY: 'autonomous_read_only' });

function nowIso(clock) { return (clock && typeof clock.now === 'function') ? new Date(clock.now()).toISOString() : new Date().toISOString(); }
function uid(prefix='id') { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,10)}`; }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isNonEmptyStr(v) { return typeof v === 'string' && v.trim().length > 0; }
function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function err(code, message, details=null) { return { code, message, details }; }

function normalizeAutonomy(v) {
  if (!v) return AUTONOMY.APPROVAL_REQUIRED;
  const s = String(v).toLowerCase();
  if (s === AUTONOMY.PLANNING_ONLY) return AUTONOMY.PLANNING_ONLY;
  if (s === AUTONOMY.AUTONOMOUS_READ_ONLY) return AUTONOMY.AUTONOMOUS_READ_ONLY;
  if (s === AUTONOMY.APPROVAL_REQUIRED) return AUTONOMY.APPROVAL_REQUIRED;
  return null;
}

function validateObjectiveRequest(req) {
  const errors = [];
  if (!isObj(req)) return { valid:false, errors:[err('INVALID_REQUEST','Objective request must be an object')] };
  if (!isNonEmptyStr(req.tenantId)) errors.push(err('MISSING_TENANT','tenantId is required'));
  if (!isNonEmptyStr(req.objective)) errors.push(err('MISSING_OBJECTIVE','objective is required'));
  if (req.context !== undefined && !isObj(req.context)) errors.push(err('INVALID_CONTEXT','context must be an object'));
  if (req.preferences !== undefined && !isObj(req.preferences)) errors.push(err('INVALID_PREFERENCES','preferences must be an object'));
  const autonomy = normalizeAutonomy(req.preferences && req.preferences.autonomy);
  if (req.preferences && req.preferences.autonomy && !autonomy) errors.push(err('INVALID_AUTONOMY','autonomy must be planning_only|approval_required|autonomous_read_only'));
  const privacy = req.preferences && req.preferences.privacy;
  if (privacy !== undefined && !['local_only','remote_allowed'].includes(String(privacy))) errors.push(err('INVALID_PRIVACY','privacy must be local_only|remote_allowed'));
  return { valid: errors.length === 0, errors, autonomy: autonomy || AUTONOMY.APPROVAL_REQUIRED, privacy: privacy || 'local_only' };
}

function assertTenantMatch(expectedTenantId, label, value) {
  if (!value) return null;
  const found = typeof value === 'string' ? value : (value.tenantId || value.companyId || (value.tenant && (value.tenant.tenantId || value.tenant.companyId)));
  if (found && String(found) !== String(expectedTenantId)) return err('TENANT_MISMATCH', `${label} tenant mismatch`, { expected: String(expectedTenantId), found: String(found) });
  return null;
}

function validateContext(req, tenantId) {
  const errors = [];
  const ctx = isObj(req.context) ? req.context : {};
  const checks = [
    ['context.company', ctx.company],
    ['context.discovery', ctx.discovery],
    ['context.businessIntelligence', ctx.businessIntelligence],
    ['context.growthStrategy', ctx.growthStrategy],
  ];
  for (const [label, value] of checks) {
    if (value !== undefined && value !== null && !isObj(value)) { errors.push(err('INVALID_CONTEXT', `${label} must be an object`)); continue; }
    const m = assertTenantMatch(tenantId, label, value);
    if (m) errors.push(m);
  }
  if (ctx.constraints !== undefined && !isObj(ctx.constraints)) errors.push(err('INVALID_CONTEXT','context.constraints must be an object'));
  if (ctx.resources !== undefined && !isObj(ctx.resources)) errors.push(err('INVALID_CONTEXT','context.resources must be an object'));
  return { valid: errors.length === 0, errors, context: ctx };
}

function hasValidDiscovery(ctx) { const d = ctx.discovery; return isObj(d) && (isObj(d.verified) || isObj(d.businessIdentity) || isObj(d.industry)); }
function hasValidBI(ctx) { const b = ctx.businessIntelligence; return isObj(b) && (isObj(b.verified) || isObj(b.performance) || isObj(b.kpis)); }
function hasValidStrategy(ctx) { const s = ctx.growthStrategy; return isObj(s) && (isObj(s.verified) || Array.isArray(s.recommendedStrategies) || Array.isArray(s.opportunities)); }

function detectNeeds(objective, analysis) {
  const text = String(objective || '').toLowerCase();
  const needs = new Set();
  const add = (n) => needs.add(n);
  if (/sales|revenue|sell|conversion|orders?|lead|pipeline|upsell|cross-sell|deal|prospect|close rate/.test(text)) add('sales_growth');
  if (/retain|retention|churn|customer|loyalty|repeat purchase|enquir|complaint|feedback|support|respond|follow-?up|engagement/.test(text)) add('customer_retention');
  if (/market|competitor|research|demand|opportunit|industry|benchmark/.test(text)) add('market_research');
  if (/supplier|vendor|wholesale|sourcing|procure from|manufacturer|distributor|quotation|quote|compare supplier/.test(text)) add('supplier_intelligence');
  if (/procure|inventory|stock|reorder|restock|shortage|overstock|out of stock|stockout|purchase order|po\b|replenish/.test(text)) add('inventory_procurement');
  if (/partner|outreach|collaborat|distributor|reseller|affiliate|alliance|strategic partner/.test(text)) add('partnership_outreach');
  if (/\bmarketing\b|campaign|ads|promotion|promotional|brand|audience|leads?|customer growth|acquisition|content|social media/.test(text)) add('marketing');
  if (/document|invoice|receipt|report|extract|purchase order|quotation|contract|delivery note|validate document/.test(text)) add('document_intelligence');
  if (/analy|insight|kpi|performance|profit|margin|strategy|inefficien|profitability|operational/.test(text)) add('business_analysis');
  // from analysis gaps (conservative)
  const problems = (((analysis || {}).businessIntelligence || {}).verified || (analysis || {}).businessIntelligence || {}).problems;
  if (Array.isArray(problems) && problems.some(p => /stock|inventory/i.test(JSON.stringify(p)))) add('inventory_procurement');
  if (needs.size === 0) add('business_analysis');
  return Array.from(needs);
}

const NEED_TO_CAPABILITIES = {
  business_analysis: ['analysis'],
  market_research: ['research'],
  supplier_intelligence: ['research','analysis'],
  partnership_outreach: ['communication','planning'],
  marketing: ['planning','communication'],
  customer_retention: ['analysis','communication','recommendation'],
  sales_growth: ['analysis','operations','recommendation'],
  inventory_procurement: ['analysis','operations'],
  document_intelligence: ['document','analysis'],
};

function scoreAgentForNeeds(agent, needs, context) {
  let score = 0;
  const matchedNeeds = [];
  const hay = `${agent.id} ${agent.name} ${agent.description}`.toLowerCase();
  for (const need of needs) {
    const caps = NEED_TO_CAPABILITIES[need] || [];
    const hasCap = caps.some(c => (agent.capabilities||[]).includes(c));
    let domainMatch = false;
    if (need === 'market_research' && /market research|competitor|benchmark/.test(hay)) domainMatch = true;
    if (need === 'supplier_intelligence' && /supplier intelligence|supplier|sourcing/.test(hay)) domainMatch = true;
    if (need === 'inventory_procurement' && /inventory|procurement/.test(hay)) domainMatch = true;
    if (need === 'sales_growth' && /sales|order management|lead|pipeline|deal/.test(hay)) domainMatch = true;
    if (need === 'customer_retention' && /customer engagement|retention|churn|loyalty/.test(hay)) domainMatch = true;
    if (need === 'marketing' && /marketing/.test(hay)) domainMatch = true;
    if (need === 'partnership_outreach' && /partnership|outreach/.test(hay)) domainMatch = true;
    if (need === 'document_intelligence' && /document intelligence|document extraction|document/.test(hay)) domainMatch = true;
    if (need === 'business_analysis' && /business analytics|analytics|analyzes company|business intelligence/.test(hay)) domainMatch = true;
    // Require domain relevance + capability for all needs (prevents broad "analyse/performance" objectives from selecting every analysis-capable agent).
    const relevant = domainMatch && hasCap;
    if (relevant) { score += domainMatch ? 3 : 1; matchedNeeds.push(need); }
  }
  // industry/model compatibility (wildcard supported)
  const disc = (context && context.discovery && context.discovery.verified) ? context.discovery.verified : (context && context.discovery) || {};
  const industryId = ((disc.industry||{}).industryId || (disc.industry||{}).primary || '').toLowerCase();
  const modelId = ((disc.businessModel||{}).businessModelId || (disc.businessModel||{}).primaryModel || '').toLowerCase();
  const supportsIndustry = !industryId || (agent.supportedIndustries||[]).includes('*') || (agent.supportedIndustries||[]).map(x=>String(x).toLowerCase()).includes(industryId);
  const supportsModel = !modelId || (agent.supportedBusinessModels||[]).includes('*') || (agent.supportedBusinessModels||[]).map(x=>String(x).toLowerCase()).includes(modelId);
  if (!supportsIndustry) score -= 100;
  if (!supportsModel) score -= 100;
  return { score, matchedNeeds: Array.from(new Set(matchedNeeds)), supportsIndustry, supportsModel };
}

function selectAgents({ registry, needs, context, autonomy }) {
  const all = registry && typeof registry.list === 'function' ? registry.list() : [];
  const selected = [];
  const excluded = [];
  for (const agent of all) {
    const { score, matchedNeeds, supportsIndustry, supportsModel } = scoreAgentForNeeds(agent, needs, context);
    const base = { agentId: agent.id, name: agent.name, status: agent.status, capabilities: agent.capabilities || [], permissions: agent.permissions || [] };
    if (!supportsIndustry || !supportsModel) { excluded.push({ ...base, reason: 'incompatible_industry_or_business_model', matchedNeeds }); continue; }
    if (score <= 0) { excluded.push({ ...base, reason: 'not_relevant_to_objective', matchedNeeds }); continue; }
    const executable = agent.status === 'implemented' && typeof agent.execute === 'function';
    const readOnlyOnly = (agent.permissions||[]).every(p => p === 'read_only' || p === 'data_analysis');
    const requiresApproval = (agent.permissions||[]).includes('action_requires_approval') || (agent.permissions||[]).includes('external_tool') || (agent.permissions||[]).includes('restricted');
    let schedulable = executable;
    let scheduleReason = executable ? 'executable_match' : 'registered_but_not_executable';
    if (executable && autonomy === AUTONOMY.AUTONOMOUS_READ_ONLY && !readOnlyOnly) { schedulable = false; scheduleReason = 'blocked_by_autonomy_read_only'; }
    selected.push({ ...base, executable, schedulable, requiresApproval, readOnlyOnly, matchedNeeds, score, reason: scheduleReason });
  }
  selected.sort((a,b) => b.score - a.score || String(a.agentId).localeCompare(String(b.agentId)));
  // ensure deterministic minimal pick: keep relevant ones, but mark non-executable clearly
  return { selected, excluded };
}

function buildExecutionPlan({ objective, tenantId, selectedAgents, autonomy, clock }) {
  const tasks = [];
  for (const a of selectedAgents) {
    if (!a.matchedNeeds.length) continue;
    const requiresApproval = a.requiresApproval || autonomy === AUTONOMY.APPROVAL_REQUIRED;
    const task = {
      taskId: uid('task'),
      agentId: a.agentId,
      objective,
      description: `Execute ${a.name} for needs: ${a.matchedNeeds.join(', ')}`,
      input: { question: objective, objective, needs: a.matchedNeeds },
      expectedOutput: { type: 'structured_agent_output' },
      dependencies: [],
      requiredPermissions: a.permissions || [],
      requiresApproval: !!requiresApproval,
      priority: a.score >= 4 ? 'high' : 'medium',
      executionStatus: TASK_STATUS.PENDING,
      retry: { attempts: 0, maxAttempts: 1 },
      result: null,
      error: null,
      timestamps: { createdAt: nowIso(clock), startedAt: null, finishedAt: null },
    };
    // non-executable agents are planned but not runnable
    if (!a.executable) {
      task.executionStatus = TASK_STATUS.BLOCKED;
      task.error = err('AGENT_NOT_EXECUTABLE', 'Agent is registered but not executable', { agentId: a.agentId, status: a.status });
    } else if (!a.schedulable) {
      task.executionStatus = TASK_STATUS.BLOCKED;
      task.error = err('AUTONOMY_BLOCKED', 'Agent not permitted under current autonomy level', { agentId: a.agentId, autonomy });
    } else if (autonomy === AUTONOMY.PLANNING_ONLY) {
      task.executionStatus = TASK_STATUS.PENDING; // planned only, not run
    } else if (task.requiresApproval && autonomy === AUTONOMY.APPROVAL_REQUIRED) {
      task.executionStatus = TASK_STATUS.AWAITING_APPROVAL;
    } else if (task.requiresApproval && autonomy === AUTONOMY.AUTONOMOUS_READ_ONLY) {
      task.executionStatus = TASK_STATUS.BLOCKED;
      task.error = err('APPROVAL_REQUIRED', 'Read-only autonomy cannot execute approval-required task', { agentId: a.agentId });
    } else {
      task.executionStatus = TASK_STATUS.READY;
    }
    tasks.push(task);
  }
  return tasks;
}

function detectCircularDependencies(tasks) {
  const map = new Map(tasks.map(t => [t.taskId, t]));
  const visiting = new Set();
  const visited = new Set();
  function dfs(id) {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const t = map.get(id);
    for (const dep of (t && t.dependencies) || []) {
      if (!map.has(dep)) continue;
      if (dfs(dep)) return true;
    }
    visiting.delete(id); visited.add(id); return false;
  }
  for (const t of tasks) if (dfs(t.taskId)) return true;
  return false;
}


function validatePlan(tasks) {
  const errors = [];
  const ids = new Set();
  for (const t of tasks) {
    if (!isNonEmptyStr(t.taskId)) errors.push(err('INVALID_TASK','taskId required'));
    if (ids.has(t.taskId)) errors.push(err('DUPLICATE_TASK_ID','duplicate taskId',{taskId:t.taskId}));
    ids.add(t.taskId);
    if (!isNonEmptyStr(t.agentId)) errors.push(err('INVALID_TASK','agentId required',{taskId:t.taskId}));
    if (!Array.isArray(t.dependencies)) errors.push(err('INVALID_TASK','dependencies must be array',{taskId:t.taskId}));
  }
  for (const t of tasks) for (const dep of (t.dependencies||[])) if (!ids.has(dep)) errors.push(err('MISSING_DEPENDENCY','dependency not found',{taskId:t.taskId,dependency:dep}));
  if (detectCircularDependencies(tasks)) errors.push(err('CIRCULAR_DEPENDENCY','circular task dependency detected'));
  return { valid: errors.length === 0, errors };
}

function depsSatisfied(task, taskMap) {
  return (task.dependencies||[]).every(depId => {
    const dep = taskMap.get(depId);
    return dep && dep.executionStatus === TASK_STATUS.SUCCEEDED;
  });
}
function depsFailed(task, taskMap) {
  return (task.dependencies||[]).some(depId => {
    const dep = taskMap.get(depId);
    return dep && [TASK_STATUS.FAILED, TASK_STATUS.CANCELLED, TASK_STATUS.SKIPPED, TASK_STATUS.BLOCKED].includes(dep.executionStatus);
  });
}

function approvalRecordValid(approval, { tenantId, taskId }) {
  if (!isObj(approval)) return { valid:false, reason:'approval must be an object' };
  if (!isNonEmptyStr(approval.approvalId)) return { valid:false, reason:'approvalId required' };
  if (!isNonEmptyStr(approval.tenantId) || String(approval.tenantId) !== String(tenantId)) return { valid:false, reason:'approval tenant mismatch' };
  if (!isNonEmptyStr(approval.taskId) || String(approval.taskId) !== String(taskId)) return { valid:false, reason:'approval task mismatch' };
  if (!isNonEmptyStr(approval.requestedAction)) return { valid:false, reason:'requestedAction required' };
  if (!['low','medium','high','critical'].includes(String(approval.riskClassification||''))) return { valid:false, reason:'riskClassification must be low|medium|high|critical' };
  if (!['approved','rejected','pending'].includes(String(approval.status||''))) return { valid:false, reason:'status must be approved|rejected|pending' };
  if (!isNonEmptyStr(approval.decisionTimestamp)) return { valid:false, reason:'decisionTimestamp required' };
  if (approval.expiresAt && isNaN(Date.parse(approval.expiresAt))) return { valid:false, reason:'expiresAt invalid' };
  if (approval.expiresAt && Date.parse(approval.expiresAt) < Date.now()) return { valid:false, reason:'approval expired' };
  return { valid:true };
}

async function maybeCallModelGateway(modelGateway, request, { privacy, tenantId, traceId, actorUserId }) {
  if (!modelGateway || typeof modelGateway.generate !== 'function') return { used:false, ok:false, reason:'model_gateway_unavailable' };
  try {
    const dataCategories = Array.isArray(request && request.dataCategories) ? request.dataCategories : (request && request.safeModelContext ? ['objective_text_only','aggregate_business_metrics'] : ['objective_text_only']);
    const safeCtx = request && request.safeModelContext ? `\n\nPermitted aggregate business context (no raw records/PII): ${JSON.stringify(request.safeModelContext).slice(0,4000)}` : '';
    const res = await modelGateway.generate({
      ...request,
      prompt: String(request.prompt || '') + safeCtx,
      tenantId,
      privacy,
      metadata: { ...(request && request.metadata || {}), actorUserId: actorUserId || null, dataCategories, internalDatasetsSent: [] }
    });
    if (!res || res.ok !== true) return { used:true, ok:false, error: res || { message:'unknown model error' } };
    return { used:true, ok:true, result: res };
  } catch (e) {
    return { used:true, ok:false, error: { message: String(e && e.message || e) } };
  }
}

function safeJsonParse(text) { try { return { ok:true, value: JSON.parse(text) }; } catch (e) { return { ok:false, error: String(e && e.message || e) }; } }

function createCentralOrchestrator(config = {}) {
  if (!isObj(config)) throw new Error('createCentralOrchestrator: config must be an object');
  const discoveryEngine = config.discoveryEngine || null;
  const biEngine = config.biEngine || null;
  const growthStrategyEngine = config.growthStrategyEngine || null;
  const agentFramework = config.agentFramework || null;
  const agentRegistry = config.agentRegistry || null;
  const modelGateway = config.modelGateway || null;
  const researchEngine = config.researchEngine || null; // Stage 7
  const logger = typeof config.logger === 'function' ? config.logger : null;
  const clock = config.clock || null;
  const store = config.store || createInMemoryOrchestratorStore();

  function log(event, data) { if (logger) try { logger({ at: nowIso(clock), event, data }); } catch (_) {} }
  function makeTrace(traceId, orchestrationId) { return { traceId, orchestrationId, events: [] }; }
  function pushEvent(trace, type, data) { trace.events.push({ at: nowIso(clock), type, data: data || null }); log(type, { traceId: trace.traceId, orchestrationId: trace.orchestrationId, ...(data||{}) }); }

  async function runEngines(ctx, tenantId, trace) {
    const analysis = { discovery: ctx.discovery || null, businessIntelligence: ctx.businessIntelligence || null, growthStrategy: ctx.growthStrategy || null, notes: [], missing: [] };
    // Discovery
    if (!hasValidDiscovery(ctx)) {
      if (discoveryEngine && typeof discoveryEngine.discoverBusiness === 'function' && isObj(ctx.company) && (Array.isArray(ctx.company.products) || Array.isArray(ctx.company.sales))) {
        pushEvent(trace,'analysis.discovery.start',{});
        analysis.discovery = discoveryEngine.discoverBusiness(ctx.company);
        pushEvent(trace,'analysis.discovery.done',{ok:true});
      } else {
        analysis.missing.push('discovery');
        analysis.notes.push('Discovery not available/provided; missing company data or engine.');
      }
    }
    // BI
    if (!hasValidBI(ctx)) {
      if (biEngine && typeof biEngine.biEngine === 'function' && isObj(ctx.company)) {
        pushEvent(trace,'analysis.bi.start',{});
        analysis.businessIntelligence = biEngine.biEngine(ctx.company);
        pushEvent(trace,'analysis.bi.done',{ok:true});
      } else {
        analysis.missing.push('businessIntelligence');
        analysis.notes.push('BI not available/provided.');
      }
    }
    // Strategy
    if (!hasValidStrategy(ctx)) {
      if (growthStrategyEngine && typeof growthStrategyEngine.growthStrategyEngine === 'function') {
        pushEvent(trace,'analysis.strategy.start',{});
        analysis.growthStrategy = growthStrategyEngine.growthStrategyEngine({
          discovery: analysis.discovery, bi: analysis.businessIntelligence, goals: ctx.objectives || [], constraints: ctx.constraints || {}, resources: ctx.resources || {}, context: ctx.company || {}
        });
        pushEvent(trace,'analysis.strategy.done',{ok:true});
      } else {
        analysis.missing.push('growthStrategy');
        analysis.notes.push('Growth Strategy not available/provided.');
      }
    }
    return analysis;
  }

  async function orchestrate(request) {
    const traceId = uid('trace');
    const orchestrationId = uid('orch');
    const trace = makeTrace(traceId, orchestrationId);
    const startedAt = nowIso(clock);
    pushEvent(trace,'lifecycle.RECEIVE_OBJECTIVE',{tenantId:request && request.tenantId});

    const v = validateObjectiveRequest(request);
    if (!v.valid) {
      const report = { orchestrationId, tenantId: request && request.tenantId || null, objective: request && request.objective || null, status: STATUS.FAILED, lifecycle: [LIFECYCLE.RECEIVE_OBJECTIVE, LIFECYCLE.VALIDATE_CONTEXT], businessAnalysis:null, selectedStrategy:null, selectedAgents:[], excludedAgents:[], executionPlan:[], taskResults:[], approvals:[], failures:v.errors, recommendations:['Provide valid tenantId and objective.'], modelUsage:{used:false}, traceId, createdAt: startedAt, completedAt: nowIso(clock) };
      await store.saveOrchestration({ ...report, trace });
      return report;
    }
    const tenantId = String(request.tenantId);
    const autonomy = v.autonomy;
    const privacy = v.privacy;
    pushEvent(trace,'lifecycle.VALIDATE_CONTEXT',{tenantId});
    const cv = validateContext(request, tenantId);
    if (!cv.valid) {
      const report = { orchestrationId, tenantId, objective: request.objective, status: STATUS.FAILED, lifecycle: [LIFECYCLE.RECEIVE_OBJECTIVE, LIFECYCLE.VALIDATE_CONTEXT], businessAnalysis:null, selectedStrategy:null, selectedAgents:[], excludedAgents:[], executionPlan:[], taskResults:[], approvals:[], failures:cv.errors, recommendations:['Fix tenant/context mismatch or invalid context shape.'], modelUsage:{used:false}, traceId, createdAt: startedAt, completedAt: nowIso(clock) };
      await store.saveOrchestration({ ...report, trace });
      return report;
    }

    // optional model objective interpretation (non-mandatory)
    let modelUsage = { used:false, calls:0, provider:null, model:null, traceIds:[] };
    let interpretedObjective = request.objective;
    if (request.preferences && request.preferences.useModelForInterpretation === true) {
      pushEvent(trace,'model.interpret.start',{privacy});
      const mr = await maybeCallModelGateway(modelGateway, { task:'analysis', capability:'analysis', prompt:`Extract business objective and key needs as JSON {"objective":"","needs":[]}. Objective: ${request.objective}`, maxTokens:200, temperature:0, safeModelContext: request.safeModelContext || null, dataCategories: request.safeModelContext ? ['objective_text_only','aggregate_business_metrics'] : ['objective_text_only'] }, { privacy, tenantId, traceId, actorUserId: request.actorUserId || (request.input && request.input.actorUserId) || null });
      modelUsage.used = modelUsage.used || mr.used;
      if (mr.ok) {
        modelUsage.calls++; modelUsage.provider = mr.result.provider; modelUsage.model = mr.result.model; modelUsage.traceIds.push(mr.result.traceId);
        const parsed = safeJsonParse(mr.result.text);
        if (parsed.ok && isObj(parsed.value) && typeof parsed.value.objective === 'string') interpretedObjective = parsed.value.objective;
        pushEvent(trace,'model.interpret.done',{ok:true});
      } else {
        pushEvent(trace,'model.interpret.failed',{reason: mr.reason || (mr.error && mr.error.message) || 'unknown'});
        modelUsage.lastError = mr.error || mr.reason || 'unavailable';
        modelUsage.reason = mr.reason || null;
      }
    }

    pushEvent(trace,'lifecycle.ANALYSE_BUSINESS',{});
    const analysis = await runEngines(cv.context, tenantId, trace);
    pushEvent(trace,'lifecycle.IDENTIFY_BUSINESS_NEEDS',{});
    const needs = detectNeeds(interpretedObjective, analysis);
    pushEvent(trace,'lifecycle.SELECT_STRATEGY',{});
    const gs = (analysis.growthStrategy && analysis.growthStrategy.verified) ? analysis.growthStrategy.verified : analysis.growthStrategy;
    const selectedStrategy = isObj(gs) ? {
      recommendedStrategies: Array.isArray(gs.recommendedStrategies) ? gs.recommendedStrategies.slice(0,5) : [],
      opportunities: Array.isArray(gs.opportunities) ? gs.opportunities.slice(0,5) : [],
      problems: Array.isArray(gs.problems) ? gs.problems.slice(0,5) : [],
      notes: Array.isArray(gs.notes) ? gs.notes.slice(0,5) : [],
      source: hasValidStrategy(cv.context) ? 'context' : (growthStrategyEngine ? 'engine' : 'unavailable')
    } : { recommendedStrategies: [], opportunities: [], problems: [], notes: [], source: 'unavailable' };

    pushEvent(trace,'lifecycle.IDENTIFY_REQUIRED_AGENTS',{needs});
    const { selected, excluded } = (agentRegistry && typeof agentRegistry.list === 'function')
      ? selectAgents({ registry: agentRegistry, needs, context: { discovery: analysis.discovery, businessIntelligence: analysis.businessIntelligence, growthStrategy: analysis.growthStrategy, company: cv.context.company }, autonomy })
      : { selected: [], excluded: [] };
    if (!agentRegistry) excluded.push({ agentId: null, reason: 'agent_registry_not_injected' });

    pushEvent(trace,'lifecycle.BUILD_EXECUTION_PLAN',{selectedCount:selected.length});
    const executionPlan = buildExecutionPlan({ objective: request.objective, tenantId, selectedAgents: selected, autonomy, clock });
    const planValidation = validatePlan(executionPlan);
    if (!planValidation.valid) {
      const report = { orchestrationId, tenantId, objective: request.objective, status: STATUS.FAILED, lifecycle: [LIFECYCLE.RECEIVE_OBJECTIVE,LIFECYCLE.VALIDATE_CONTEXT,LIFECYCLE.ANALYSE_BUSINESS,LIFECYCLE.IDENTIFY_BUSINESS_NEEDS,LIFECYCLE.SELECT_STRATEGY,LIFECYCLE.IDENTIFY_REQUIRED_AGENTS,LIFECYCLE.BUILD_EXECUTION_PLAN], businessAnalysis:analysis, selectedStrategy, selectedAgents:selected, excludedAgents:excluded, executionPlan, taskResults:[], approvals:[], failures:planValidation.errors, recommendations:['Fix execution plan validation errors.'], modelUsage, traceId, createdAt: startedAt, completedAt: nowIso(clock) };
      await store.saveOrchestration({ ...report, trace });
      return report;
    }

    pushEvent(trace,'lifecycle.VALIDATE_PERMISSIONS',{});
    const approvals = [];
    for (const task of executionPlan) {
      if (task.requiresApproval && task.executionStatus === TASK_STATUS.AWAITING_APPROVAL) {
        approvals.push({ approvalId: uid('apr'), tenantId, taskId: task.taskId, requestedAction: `Execute agent ${task.agentId} for objective`, riskClassification: 'medium', status: 'pending', decisionTimestamp: nowIso(clock), expiresAt: null });
      }
    }

    let finalStatus = STATUS.PLANNING_ONLY;
    const taskResults = [];
    const failures = [];

    if (autonomy === AUTONOMY.PLANNING_ONLY) {
      pushEvent(trace,'lifecycle.REQUEST_APPROVAL_WHEN_REQUIRED',{mode:'planning_only'});
      for (const t of executionPlan) { if (t.executionStatus === TASK_STATUS.READY || t.executionStatus === TASK_STATUS.AWAITING_APPROVAL) t.executionStatus = TASK_STATUS.PENDING; }
      finalStatus = STATUS.PLANNING_ONLY;
    } else {
      // execute eligible tasks
      pushEvent(trace,'lifecycle.REQUEST_APPROVAL_WHEN_REQUIRED',{pendingApprovals:approvals.filter(a=>a.status==='pending').length});
      if (approvals.some(a => a.status === 'pending')) {
        finalStatus = STATUS.AWAITING_APPROVAL;
      }
      pushEvent(trace,'lifecycle.EXECUTE_APPROVED_TASKS',{});
      const taskMap = new Map(executionPlan.map(t => [t.taskId, t]));
      // execute only READY tasks in deterministic order (no unsafe parallelism)
      for (const task of executionPlan) {
        if (task.executionStatus === TASK_STATUS.AWAITING_APPROVAL) continue;
        if (task.executionStatus === TASK_STATUS.BLOCKED) { failures.push(task.error || err('TASK_BLOCKED','Task blocked',{taskId:task.taskId})); continue; }
        if (task.executionStatus !== TASK_STATUS.READY) continue;
        if (depsFailed(task, taskMap)) { task.executionStatus = TASK_STATUS.SKIPPED; task.error = err('DEPENDENCY_FAILED','Dependency failed',{taskId:task.taskId}); failures.push(task.error); continue; }
        if (!depsSatisfied(task, taskMap)) { task.executionStatus = TASK_STATUS.BLOCKED; task.error = err('DEPENDENCY_NOT_READY','Dependencies not satisfied',{taskId:task.taskId}); failures.push(task.error); continue; }
        const agentDef = agentRegistry.get(task.agentId);
        if (!agentDef) { task.executionStatus = TASK_STATUS.FAILED; task.error = err('AGENT_NOT_FOUND','Agent not found',{agentId:task.agentId}); failures.push(task.error); continue; }
        // permission/autonomy enforcement
        const perms = agentDef.permissions || [];
        const hasConsequential = perms.some(p => ['action_requires_approval','external_tool','restricted'].includes(p));
        if (autonomy === AUTONOMY.AUTONOMOUS_READ_ONLY && hasConsequential) { task.executionStatus = TASK_STATUS.BLOCKED; task.error = err('AUTONOMY_BLOCKED','Consequential agent blocked in autonomous_read_only',{agentId:task.agentId}); failures.push(task.error); continue; }
        // build agent context (tenant-isolated)
        if (!agentFramework || typeof agentFramework.createAgentContext !== 'function' || typeof agentFramework.executeAgent !== 'function') {
          task.executionStatus = TASK_STATUS.FAILED; task.error = err('FRAMEWORK_NOT_INJECTED','Agent framework not injected'); failures.push(task.error); continue;
        }
        const ctxObj = agentFramework.createAgentContext({ tenant: { companyId: tenantId }, company: cv.context.company || {}, discovery: analysis.discovery, bi: analysis.businessIntelligence, growthStrategy: analysis.growthStrategy, objectives: [request.objective], constraints: cv.context.constraints || {}, resources: cv.context.resources || {} });
        if (!ctxObj.valid) { task.executionStatus = TASK_STATUS.FAILED; task.error = err('CONTEXT_INVALID','Agent context invalid', ctxObj.errors); failures.push(task.error); continue; }
        task.executionStatus = TASK_STATUS.RUNNING; task.timestamps.startedAt = nowIso(clock);
        pushEvent(trace,'task.start',{taskId:task.taskId, agentId:task.agentId});
        const execRes = await agentFramework.executeAgent(agentDef, {
          input: task.input,
          context: ctxObj.context,
          tenantId,
          grantedPermissions: autonomy === AUTONOMY.AUTONOMOUS_READ_ONLY ? ['read_only','data_analysis'] : (request.grantedPermissions || []),
          approval: task.requiresApproval ? undefined : { approved: true, approvalId: 'not-required', tenantId, taskId: task.taskId },
        }, { modelGateway: modelGateway || null, researchEngine: researchEngine || null });
        task.timestamps.finishedAt = nowIso(clock);
        task.retry.attempts += 1;
        task.result = execRes;
        if (execRes && execRes.status === 'succeeded') {
          task.executionStatus = TASK_STATUS.SUCCEEDED;
          pushEvent(trace,'task.success',{taskId:task.taskId, agentId:task.agentId});
        } else {
          // bounded retry once for runtime execution_error only
          if (execRes && execRes.status === 'failed' && task.retry.attempts < task.retry.maxAttempts + 0) {
            // no extra retries by default (maxAttempts=1)
          }
          task.executionStatus = (execRes && execRes.status === 'blocked') ? TASK_STATUS.BLOCKED : TASK_STATUS.FAILED;
          task.error = (execRes && execRes.errors && execRes.errors[0]) || err('TASK_FAILED','Task failed',{taskId:task.taskId});
          failures.push(task.error);
          pushEvent(trace,'task.failure',{taskId:task.taskId, agentId:task.agentId, error:task.error});
        }
        await store.saveTaskResult(orchestrationId, task.taskId, { taskId: task.taskId, agentId: task.agentId, status: task.executionStatus, result: task.result, error: task.error, timestamps: task.timestamps });
        taskResults.push({ taskId: task.taskId, agentId: task.agentId, status: task.executionStatus, result: task.result, error: task.error, timestamps: task.timestamps });
      }
      // collect results for non-executed tasks into taskResults for visibility
      for (const task of executionPlan) {
        if (!taskResults.find(r => r.taskId === task.taskId)) {
          taskResults.push({ taskId: task.taskId, agentId: task.agentId, status: task.executionStatus, result: task.result, error: task.error, timestamps: task.timestamps });
        }
      }
      pushEvent(trace,'lifecycle.EVALUATE_RESULTS',{});
      const succeeded = executionPlan.filter(t => t.executionStatus === TASK_STATUS.SUCCEEDED).length;
      const failed = executionPlan.filter(t => [TASK_STATUS.FAILED].includes(t.executionStatus)).length;
      const blocked = executionPlan.filter(t => [TASK_STATUS.BLOCKED, TASK_STATUS.SKIPPED, TASK_STATUS.CANCELLED].includes(t.executionStatus)).length;
      const awaiting = executionPlan.filter(t => t.executionStatus === TASK_STATUS.AWAITING_APPROVAL).length;
      if (awaiting > 0) finalStatus = STATUS.AWAITING_APPROVAL;
      else if (succeeded > 0 && (failed > 0 || blocked > 0)) finalStatus = STATUS.PARTIALLY_COMPLETED;
      else if (succeeded > 0 && failed === 0 && blocked === 0) finalStatus = STATUS.COMPLETED;
      else if (failed > 0) finalStatus = STATUS.FAILED;
      else finalStatus = STATUS.PARTIALLY_COMPLETED;
      if (failures.length) pushEvent(trace,'lifecycle.HANDLE_FAILURES',{count:failures.length});
    }

    pushEvent(trace,'lifecycle.GENERATE_FINAL_REPORT',{status:finalStatus});
    const recommendations = [];
    if (analysis.missing.length) recommendations.push(`Missing analysis inputs: ${analysis.missing.join(', ')}`);
    const nonExec = selected.filter(a => !a.executable);
    if (nonExec.length) recommendations.push('Some selected agents are registered but not executable yet; implement them before autonomous execution.');
    if (finalStatus === STATUS.AWAITING_APPROVAL) recommendations.push('Review pending approvals; no approval-required tasks were executed.');
    if (finalStatus === STATUS.PLANNING_ONLY) recommendations.push('Planning-only run produced an execution plan; no agents were executed.');
    if (recommendations.length === 0) recommendations.push('Review task outputs and proceed with next approved actions.');

    const report = {
      orchestrationId,
      tenantId,
      objective: request.objective,
      status: finalStatus,
      lifecycle: Object.values(LIFECYCLE),
      businessAnalysis: analysis,
      selectedStrategy,
      selectedAgents: selected,
      excludedAgents: excluded,
      executionPlan,
      taskResults,
      approvals,
      failures,
      recommendations,
      modelUsage,
      traceId,
      createdAt: startedAt,
      completedAt: nowIso(clock),
    };
    await store.saveOrchestration({ ...report, trace });
    return report;
  }

  async function getOrchestration(orchestrationId, tenantId) {
    const rec = await store.getOrchestration(orchestrationId);
    if (!rec) return null;
    if (tenantId && String(rec.tenantId) !== String(tenantId)) return { error: err('TENANT_MISMATCH','Orchestration tenant mismatch') };
    return rec;
  }
  async function getTaskResult(orchestrationId, taskId, tenantId) {
    const rec = await getOrchestration(orchestrationId, tenantId);
    if (!rec || rec.error) return rec;
    const t = await store.getTaskResult(orchestrationId, taskId);
    if (!t) return null;
    return t;
  }

  async function submitApproval({ orchestrationId, tenantId, taskId, approval }) {
    const rec = await getOrchestration(orchestrationId, tenantId);
    if (!rec) return { ok:false, error: err('NOT_FOUND','Orchestration not found') };
    if (rec.error) return { ok:false, error: rec.error };
    const v = approvalRecordValid(approval, { tenantId, taskId });
    if (!v.valid) return { ok:false, error: err('INVALID_APPROVAL', v.reason) };
    const task = (rec.executionPlan||[]).find(t => t.taskId === taskId);
    if (!task) return { ok:false, error: err('NOT_FOUND','Task not found') };
    if (task.executionStatus !== TASK_STATUS.AWAITING_APPROVAL) return { ok:false, error: err('INVALID_STATE','Task is not awaiting approval') };
    // append approval
    rec.approvals = Array.isArray(rec.approvals) ? rec.approvals : [];
    rec.approvals.push(clone(approval));
    if (approval.status === 'approved') {
      task.executionStatus = TASK_STATUS.READY;
    } else if (approval.status === 'rejected') {
      task.executionStatus = TASK_STATUS.CANCELLED;
      task.error = err('APPROVAL_REJECTED','Approval rejected',{taskId});
    } else {
      task.executionStatus = TASK_STATUS.AWAITING_APPROVAL;
    }
    rec.status = rec.executionPlan.some(t => t.executionStatus === TASK_STATUS.AWAITING_APPROVAL) ? STATUS.AWAITING_APPROVAL : STATUS.PARTIALLY_COMPLETED;
    await store.saveOrchestration(rec);
    return { ok:true, orchestration: rec };
  }

  async function resume(orchestrationId, { tenantId, autonomy = AUTONOMY.APPROVAL_REQUIRED } = {}) {
    const rec = await getOrchestration(orchestrationId, tenantId);
    if (!rec) return { ok:false, error: err('NOT_FOUND','Orchestration not found') };
    if (rec.error) return { ok:false, error: rec.error };
    if (normalizeAutonomy(autonomy) === AUTONOMY.PLANNING_ONLY) return { ok:false, error: err('PLANNING_ONLY','Planning-only cannot execute tasks') };
    // execute READY tasks that were approved
    const trace = rec.trace || makeTrace(rec.traceId || uid('trace'), rec.orchestrationId);
    const taskResults = rec.taskResults || [];
    const failures = rec.failures || [];
    const taskMap = new Map((rec.executionPlan||[]).map(t => [t.taskId, t]));
    for (const task of (rec.executionPlan||[])) {
      if (task.executionStatus !== TASK_STATUS.READY) continue;
      if (depsFailed(task, taskMap)) { task.executionStatus = TASK_STATUS.SKIPPED; task.error = err('DEPENDENCY_FAILED','Dependency failed',{taskId:task.taskId}); failures.push(task.error); continue; }
      const agentDef = agentRegistry && agentRegistry.get(task.agentId);
      if (!agentDef) { task.executionStatus = TASK_STATUS.FAILED; task.error = err('AGENT_NOT_FOUND','Agent not found',{agentId:task.agentId}); failures.push(task.error); continue; }
      const perms = agentDef.permissions || [];
      const hasConsequential = perms.some(p => ['action_requires_approval','external_tool','restricted'].includes(p));
      if (normalizeAutonomy(autonomy) === AUTONOMY.AUTONOMOUS_READ_ONLY && hasConsequential) { task.executionStatus = TASK_STATUS.BLOCKED; task.error = err('AUTONOMY_BLOCKED','Consequential agent blocked in autonomous_read_only',{agentId:task.agentId}); failures.push(task.error); continue; }
      if (!agentFramework || typeof agentFramework.createAgentContext !== 'function') { task.executionStatus = TASK_STATUS.FAILED; task.error = err('FRAMEWORK_NOT_INJECTED','Agent framework not injected'); failures.push(task.error); continue; }
      const ctxObj = agentFramework.createAgentContext({ tenant: { companyId: tenantId }, company: (rec.businessAnalysis && rec.businessAnalysis.company) || {}, discovery: rec.businessAnalysis && rec.businessAnalysis.discovery, bi: rec.businessAnalysis && rec.businessAnalysis.businessIntelligence, growthStrategy: rec.businessAnalysis && rec.businessAnalysis.growthStrategy, objectives: [rec.objective], constraints: {}, resources: {} });
      if (!ctxObj.valid) { task.executionStatus = TASK_STATUS.FAILED; task.error = err('CONTEXT_INVALID','Agent context invalid', ctxObj.errors); failures.push(task.error); continue; }
      task.executionStatus = TASK_STATUS.RUNNING; task.timestamps.startedAt = nowIso(clock);
      const execRes = await agentFramework.executeAgent(agentDef, {
        input: task.input,
        context: ctxObj.context,
        tenantId,
        grantedPermissions: normalizeAutonomy(autonomy) === AUTONOMY.AUTONOMOUS_READ_ONLY ? ['read_only','data_analysis'] : ['read_only','data_analysis'],
        approval: { approved: true, approvalId: (rec.approvals||[]).find(a=>a.taskId===task.taskId && a.status==='approved')?.approvalId || 'approved', tenantId, taskId: task.taskId },
      }, { modelGateway: modelGateway || null, researchEngine: researchEngine || null });
      task.timestamps.finishedAt = nowIso(clock);
      task.retry.attempts = (task.retry.attempts||0) + 1;
      task.result = execRes;
      if (execRes && execRes.status === 'succeeded') { task.executionStatus = TASK_STATUS.SUCCEEDED; }
      else { task.executionStatus = (execRes && execRes.status === 'blocked') ? TASK_STATUS.BLOCKED : TASK_STATUS.FAILED; task.error = (execRes && execRes.errors && execRes.errors[0]) || err('TASK_FAILED','Task failed',{taskId:task.taskId}); failures.push(task.error); }
      await store.saveTaskResult(orchestrationId, task.taskId, { taskId: task.taskId, agentId: task.agentId, status: task.executionStatus, result: task.result, error: task.error, timestamps: task.timestamps });
      const idx = taskResults.findIndex(r => r.taskId === task.taskId);
      const recRes = { taskId: task.taskId, agentId: task.agentId, status: task.executionStatus, result: task.result, error: task.error, timestamps: task.timestamps };
      if (idx >= 0) taskResults[idx] = recRes; else taskResults.push(recRes);
    }
    // recompute status
    const plan = rec.executionPlan || [];
    const succeeded = plan.filter(t => t.executionStatus === TASK_STATUS.SUCCEEDED).length;
    const failed = plan.filter(t => t.executionStatus === TASK_STATUS.FAILED).length;
    const blocked = plan.filter(t => [TASK_STATUS.BLOCKED, TASK_STATUS.SKIPPED, TASK_STATUS.CANCELLED].includes(t.executionStatus)).length;
    const awaiting = plan.filter(t => t.executionStatus === TASK_STATUS.AWAITING_APPROVAL).length;
    let status = STATUS.PARTIALLY_COMPLETED;
    if (awaiting > 0) status = STATUS.AWAITING_APPROVAL;
    else if (succeeded > 0 && failed === 0 && blocked === 0) status = STATUS.COMPLETED;
    else if (succeeded > 0) status = STATUS.PARTIALLY_COMPLETED;
    else if (failed > 0) status = STATUS.FAILED;
    rec.taskResults = taskResults; rec.failures = failures; rec.status = status; rec.completedAt = nowIso(clock); rec.trace = trace;
    await store.saveOrchestration(rec);
    return { ok:true, orchestration: rec };
  }

  return { version: ORCH_VERSION, LIFECYCLE, STATUS, TASK_STATUS, AUTONOMY, orchestrate, getOrchestration, getTaskResult, submitApproval, resume, _store: store };
}

module.exports = { createCentralOrchestrator, createInMemoryOrchestratorStore, ORCH_VERSION, LIFECYCLE, STATUS, TASK_STATUS, AUTONOMY, validateObjectiveRequest, validatePlan, detectCircularDependencies, approvalRecordValid };
