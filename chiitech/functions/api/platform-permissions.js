/**
 * ChiiTech -> Platform permission adapter (Stage 11.2).
 * ChiiTech-side only. Platform core must not import this.
 * Translates authenticated ChiiTech profile/role/departments into a generic
 * permission context and dataset/capability access decisions.
 */

const ALL_DATASETS = ['sales','expenses','products','customers','orders','debts'];
const ALL_CAPABILITIES = ['business_discovery','business_intelligence','growth_strategy','market_research','supplier_intelligence','partnership_outreach','marketing','customer_engagement','sales_analysis','inventory_procurement','document_intelligence','business_analytics','general'];

function normRole(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'company_admin' || r === 'worker' || r === 'auditor' || r === 'super_admin') return r;
  return 'unknown';
}
function normDepts(v) {
  if (!Array.isArray(v)) return [];
  return v.map(x => String(x || '').toLowerCase().trim()).filter(Boolean);
}
function hasDept(depts, dept) {
  return depts.includes('all') || depts.includes(dept);
}

function datasetsForProfile(role, depts) {
  if (role === 'super_admin') return [];
  if (role === 'auditor') return [];
  if (role === 'company_admin') return [...ALL_DATASETS];
  if (role === 'worker') {
    const out = [];
    if (hasDept(depts,'sales')) out.push('sales');
    if (hasDept(depts,'expenses')) out.push('expenses');
    if (hasDept(depts,'products')) out.push('products');
    if (hasDept(depts,'customers')) out.push('customers');
    if (hasDept(depts,'orders')) out.push('orders');
    if (hasDept(depts,'expenses') || hasDept(depts,'customers')) out.push('debts');
    return Array.from(new Set(out));
  }
  return [];
}

const CAPABILITY_REQUIRED_DATASETS = {
  business_discovery: ['products','customers','sales','expenses'],
  business_intelligence: ['sales','expenses','products','customers','orders','debts'],
  growth_strategy: ['sales','expenses','products','customers','orders'],
  market_research: [],
  supplier_intelligence: ['products'],
  partnership_outreach: ['customers','sales','products'],
  marketing: ['customers','sales','products'],
  customer_engagement: ['customers'],
  sales_analysis: ['sales'],
  inventory_procurement: ['products'],
  document_intelligence: [],
  business_analytics: ['sales','expenses','products','customers','orders','debts'],
  general: [],
};

export function resolvePlatformPermissionContext(profile) {
  const role = normRole(profile?.role);
  const departments = normDepts(profile?.departments);
  const allowedDatasets = datasetsForProfile(role, departments);
  const deniedDatasets = ALL_DATASETS.filter(d => !allowedDatasets.includes(d));
  const reasons = [];

  let canUsePlatform = false;
  if (role === 'company_admin') { canUsePlatform = true; }
  else if (role === 'worker') {
    canUsePlatform = departments.length > 0;
    if (!canUsePlatform) reasons.push('Worker has no assigned departments.');
  } else if (role === 'auditor') {
    canUsePlatform = false; reasons.push('Auditor access uses the Auditor Command Center, not the platform analysis endpoint.');
  } else if (role === 'super_admin') {
    canUsePlatform = false; reasons.push('Super administrator cannot access company business data through this endpoint.');
  } else {
    reasons.push('Unsupported role.');
  }

  const allowedCapabilities = [];
  const deniedCapabilities = [];
  for (const cap of ALL_CAPABILITIES) {
    if (!canUsePlatform) { deniedCapabilities.push(cap); continue; }
    const required = CAPABILITY_REQUIRED_DATASETS[cap];
    if (required.length === 0) { allowedCapabilities.push(cap); continue; }
    const hasAny = required.some(d => allowedDatasets.includes(d));
    if (hasAny) allowedCapabilities.push(cap);
    else { deniedCapabilities.push(cap); reasons.push(`Capability ${cap} requires one of: ${required.join(', ')}.`); }
  }

  return {
    actorUserId: String(profile?.id || ''),
    tenantCompanyId: String(profile?.company_id || ''),
    role,
    departments,
    readOnly: true,
    tenantBound: true,
    canUsePlatform,
    allowedDatasets,
    deniedDatasets,
    allowedCapabilities,
    deniedCapabilities,
    reasons: Array.from(new Set(reasons)),
  };
}

export function capabilityAllowed(ctx, capability) {
  return ctx.allowedCapabilities.includes(capability);
}

export function datasetAllowed(ctx, dataset) {
  return ctx.allowedDatasets.includes(dataset);
}

export function requestedAgentsForMode(mode) {
  const map = {
    business_discovery: ['business-analytics-agent'],
    business_intelligence: ['business-analytics-agent'],
    growth_strategy: ['business-analytics-agent'],
    market_research: ['market-research-agent'],
    supplier_intelligence: ['supplier-intelligence-agent'],
    partnership_outreach: ['partnership-outreach-agent'],
    marketing: ['marketing-agent'],
    customer_engagement: ['customer-engagement-agent'],
    sales_analysis: ['sales-order-management-agent'],
    inventory_procurement: ['inventory-procurement-agent'],
    document_intelligence: ['document-intelligence-agent'],
    business_analytics: ['business-analytics-agent'],
    general: [],
  };
  return map[mode] || [];
}

export function filterRequestedAgents(requested, ctx, mode) {
  const agentRules = {
    'business-analytics-agent': { cap: 'business_analytics', datasets: ['sales','expenses','products','customers','orders','debts'] },
    'market-research-agent': { cap: 'market_research', datasets: [] },
    'supplier-intelligence-agent': { cap: 'supplier_intelligence', datasets: ['products'] },
    'partnership-outreach-agent': { cap: 'partnership_outreach', datasets: ['customers','sales','products'] },
    'marketing-agent': { cap: 'marketing', datasets: ['customers','sales','products'] },
    'customer-engagement-agent': { cap: 'customer_engagement', datasets: ['customers'] },
    'sales-order-management-agent': { cap: 'sales_analysis', datasets: ['sales'] },
    'inventory-procurement-agent': { cap: 'inventory_procurement', datasets: ['products'] },
    'document-intelligence-agent': { cap: 'document_intelligence', datasets: [] },
  };
  const allowed = [];
  const blocked = [];
  for (const a of requested) {
    const rule = agentRules[a];
    if (!rule) { blocked.push({agent:a, reason:'Unknown or unsupported agent.'}); continue; }
    if (!capabilityAllowed(ctx, rule.cap)) { blocked.push({agent:a, reason:`Not authorised for capability ${rule.cap}.`}); continue; }
    if (rule.datasets.length > 0 && !rule.datasets.some(d => datasetAllowed(ctx, d))) {
      blocked.push({agent:a, reason:`Not authorised for required datasets: ${rule.datasets.join(', ')}.`}); continue;
    }
    allowed.push(a);
  }
  if (requested.length === 0) {
    const def = requestedAgentsForMode(mode);
    for (const a of def) {
      const rule = agentRules[a];
      if (!rule) continue;
      if (!capabilityAllowed(ctx, rule.cap)) { blocked.push({agent:a, reason:`Not authorised for capability ${rule.cap}.`}); continue; }
      if (rule.datasets.length > 0 && !rule.datasets.some(d => datasetAllowed(ctx, d))) { blocked.push({agent:a, reason:`Not authorised for required datasets: ${rule.datasets.join(', ')}.`}); continue; }
      allowed.push(a);
    }
  }
  return { allowed: Array.from(new Set(allowed)), blocked };
}
