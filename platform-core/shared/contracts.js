/**
 * Platform core contracts (Stage 12.1 foundation). Independent, no ChiiTech deps.
 */
export const APPROVAL_MODE = Object.freeze({
  PLANNING_ONLY: 'planning_only',
  DRAFT_APPROVAL_REQUIRED: 'draft_approval_required',
  LIMITED_AUTHORIZED_AUTOMATION: 'limited_authorized_automation',
  APPROVED_AUTONOMOUS: 'approved_autonomous',
});

export function createTenantContext({ tenantId, actorId, roles=[], capabilities=[], allowedDatasets=[] } = {}) {
  return {
    tenantId: String(tenantId||''),
    actorId: String(actorId||''),
    roles: Array.isArray(roles)?roles.map(String):[],
    capabilities: Array.isArray(capabilities)?capabilities.map(String):[],
    allowedDatasets: Array.isArray(allowedDatasets)?allowedDatasets.map(String):[],
  };
}

export function assertTenantContext(ctx) {
  if (!ctx || !ctx.tenantId || !ctx.actorId) throw Object.assign(new Error('Invalid tenant context'), { code:'INVALID_TENANT_CONTEXT' });
  return ctx;
}
