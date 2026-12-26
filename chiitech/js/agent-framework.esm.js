/**
 * Specialist AI Agent Framework (Stage 4 foundation)
 * --------------------------------------------------
 * Independent, reusable core. No ChiiTech frontend/routes/DB/auth globals.
 * Deterministic validation/execution lifecycle; model calls go through an
 * optional injected gateway interface (no provider lock-in, no paid API required).
 */

const FRAMEWORK_VERSION = '1.0.0';

const EXECUTION_STATUS = Object.freeze({
  PENDING: 'pending',
  VALIDATING: 'validating',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  BLOCKED: 'blocked', // permission/approval/input blocked
});

const PERMISSION = Object.freeze({
  READ_ONLY: 'read_only',
  DATA_ANALYSIS: 'data_analysis',
  EXTERNAL_TOOL: 'external_tool',
  ACTION_REQUIRES_APPROVAL: 'action_requires_approval',
  RESTRICTED: 'restricted',
});

const CAPABILITY = Object.freeze({
  ANALYSIS: 'analysis',
  RECOMMENDATION: 'recommendation',
  RESEARCH: 'research',
  PLANNING: 'planning',
  DOCUMENT: 'document',
  COMMUNICATION: 'communication',
  OPERATIONS: 'operations',
});

function nowIso() { return new Date().toISOString(); }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isNonEmptyStr(v) { return typeof v === 'string' && v.trim().length > 0; }
function arrOfStr(v) { return Array.isArray(v) && v.every(isNonEmptyStr); }

function makeError(code, message, details) {
  return { code, message, details: details || null };
}

function validateAgentDefinition(def) {
  const errors = [];
  if (!isObj(def)) return { valid: false, errors: [makeError('INVALID_DEFINITION','Agent definition must be an object')] };
  if (!isNonEmptyStr(def.id)) errors.push(makeError('MISSING_FIELD','id is required'));
  if (!isNonEmptyStr(def.name)) errors.push(makeError('MISSING_FIELD','name is required'));
  if (!isNonEmptyStr(def.description)) errors.push(makeError('MISSING_FIELD','description is required'));
  if (!isNonEmptyStr(def.version)) errors.push(makeError('MISSING_FIELD','version is required'));
  if (!Array.isArray(def.supportedIndustries)) errors.push(makeError('MISSING_FIELD','supportedIndustries must be an array'));
  if (!Array.isArray(def.supportedBusinessModels)) errors.push(makeError('MISSING_FIELD','supportedBusinessModels must be an array'));
  if (!Array.isArray(def.capabilities) || def.capabilities.length === 0) errors.push(makeError('MISSING_FIELD','capabilities must be a non-empty array'));
  if (!isObj(def.inputSchema)) errors.push(makeError('MISSING_FIELD','inputSchema must be an object'));
  if (def.inputSchema && !Array.isArray(def.inputSchema.required)) errors.push(makeError('MISSING_FIELD','inputSchema.required must be an array'));
  if (!isObj(def.outputSchema)) errors.push(makeError('MISSING_FIELD','outputSchema must be an object'));
  if (!Array.isArray(def.permissions) || def.permissions.length === 0) errors.push(makeError('MISSING_FIELD','permissions must be a non-empty array'));
  const allowedPerms = new Set(Object.values(PERMISSION));
  (def.permissions||[]).forEach(p => { if (!allowedPerms.has(p)) errors.push(makeError('INVALID_PERMISSION','Unknown permission: '+p,{permission:p})); });
  if (def.execute !== undefined && typeof def.execute !== 'function') errors.push(makeError('INVALID_EXECUTE','execute must be a function when provided'));
  if (def.status && !['implemented','registered','planned','unavailable'].includes(def.status)) errors.push(makeError('INVALID_STATUS','status must be implemented|registered|planned|unavailable'));
  return { valid: errors.length === 0, errors };
}

function createAgentRegistry() {
  const agents = new Map();
  return {
    register(def) {
      const v = validateAgentDefinition(def);
      if (!v.valid) return { ok: false, errors: v.errors };
      if (agents.has(def.id)) return { ok: false, errors: [makeError('DUPLICATE_AGENT','Agent already registered',{id:def.id})] };
      const frozen = Object.freeze({ ...def, capabilities: [...(def.capabilities||[])], permissions: [...(def.permissions||[])], supportedIndustries: [...(def.supportedIndustries||[])], supportedBusinessModels: [...(def.supportedBusinessModels||[])] });
      agents.set(def.id, frozen);
      return { ok: true, agent: frozen };
    },
    get(id) { return agents.get(id) || null; },
    list() { return Array.from(agents.values()); },
    findByCapability(capability) {
      return Array.from(agents.values()).filter(a => (a.capabilities||[]).includes(capability));
    },
    findByIndustry(industry) {
      const needle = String(industry||'').toLowerCase();
      return Array.from(agents.values()).filter(a => (a.supportedIndustries||[]).some(i => i === '*' || String(i).toLowerCase() === needle));
    },
    has(id) { return agents.has(id); },
    size() { return agents.size; },
  };
}

function createAgentContext(input = {}) {
  const errors = [];
  const tenant = isObj(input.tenant) ? input.tenant : {};
  const tenantId = tenant.companyId || tenant.tenantId || input.companyId || null;
  if (!isNonEmptyStr(String(tenantId || ''))) errors.push(makeError('MISSING_TENANT','tenant.companyId (or tenantId) is required for tenant isolation'));
  const ctx = {
    contextVersion: '1.0.0',
    tenant: { companyId: String(tenantId || ''), workspaceName: tenant.workspaceName || null },
    actor: isObj(input.actor) ? { id: input.actor.id || null, role: input.actor.role || null, name: input.actor.name || null } : null,
    discovery: input.discovery || null,
    bi: input.bi || null,
    growthStrategy: input.growthStrategy || null,
    objectives: Array.isArray(input.objectives) ? input.objectives : [],
    constraints: isObj(input.constraints) ? input.constraints : {},
    resources: isObj(input.resources) ? input.resources : {},
    company: isObj(input.company) ? input.company : {},
    metadata: isObj(input.metadata) ? input.metadata : {},
    createdAt: nowIso(),
  };
  // tenant isolation marker: context is bound to a single tenant
  Object.defineProperty(ctx, '__tenantId', { value: String(tenantId || ''), enumerable: false, configurable: false });
  return { valid: errors.length === 0, errors, context: ctx };
}

function validateContextForExecution(context, request = {}) {
  const errors = [];
  if (!isObj(context)) return { valid: false, errors: [makeError('INVALID_CONTEXT','context must be an object')] };
  if (!isObj(context.tenant) || !isNonEmptyStr(context.tenant.companyId)) errors.push(makeError('MISSING_TENANT','context.tenant.companyId is required'));
  const reqTenant = request.tenantId || request.companyId || (isObj(request.tenant) ? (request.tenant.companyId || request.tenant.tenantId) : null);
  if (reqTenant && String(reqTenant) !== String(context.tenant.companyId)) {
    errors.push(makeError('TENANT_MISMATCH','Request tenant does not match context tenant',{requestTenant:String(reqTenant),contextTenant:String(context.tenant.companyId)}));
  }
  return { valid: errors.length === 0, errors };
}

function validateAgentInput(def, input) {
  const errors = [];
  if (!isObj(def)) return { valid: false, errors: [makeError('INVALID_DEFINITION','agent definition missing')] };
  const schema = def.inputSchema || {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (input === undefined || input === null) {
    if (required.length > 0) errors.push(makeError('INVALID_INPUT','input is required'));
    return { valid: errors.length === 0, errors };
  }
  if (!isObj(input)) return { valid: false, errors: [makeError('INVALID_INPUT','input must be an object')] };
  for (const field of required) {
    if (!(field in input) || input[field] === undefined || input[field] === null || (typeof input[field] === 'string' && input[field].trim() === '')) {
      errors.push(makeError('MISSING_INPUT_FIELD','Missing required input field: '+field,{field}));
    }
  }
  const props = isObj(schema.properties) ? schema.properties : {};
  for (const [key, rule] of Object.entries(props)) {
    if (!(key in input) || input[key] === undefined || input[key] === null) continue;
    if (rule.type === 'string' && typeof input[key] !== 'string') errors.push(makeError('INVALID_INPUT_TYPE', key+' must be a string',{field:key}));
    if (rule.type === 'number' && typeof input[key] !== 'number') errors.push(makeError('INVALID_INPUT_TYPE', key+' must be a number',{field:key}));
    if (rule.type === 'boolean' && typeof input[key] !== 'boolean') errors.push(makeError('INVALID_INPUT_TYPE', key+' must be a boolean',{field:key}));
    if (rule.type === 'array' && !Array.isArray(input[key])) errors.push(makeError('INVALID_INPUT_TYPE', key+' must be an array',{field:key}));
    if (rule.type === 'object' && !isObj(input[key])) errors.push(makeError('INVALID_INPUT_TYPE', key+' must be an object',{field:key}));
  }
  return { valid: errors.length === 0, errors };
}

function validateAgentOutput(def, output) {
  const errors = [];
  if (!isObj(output)) return { valid: false, errors: [makeError('INVALID_OUTPUT','output must be an object')] };
  const schema = def && def.outputSchema ? def.outputSchema : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (!(field in output)) errors.push(makeError('MISSING_OUTPUT_FIELD','Missing required output field: '+field,{field}));
  }
  return { valid: errors.length === 0, errors };
}

function checkPermissions(def, request = {}) {
  const errors = [];
  const granted = Array.isArray(request.grantedPermissions) ? request.grantedPermissions : [];
  const needsApproval = (def.permissions||[]).includes(PERMISSION.ACTION_REQUIRES_APPROVAL);
  const needsExternal = (def.permissions||[]).includes(PERMISSION.EXTERNAL_TOOL);
  const needsRestricted = (def.permissions||[]).includes(PERMISSION.RESTRICTED);
  if (needsRestricted && !granted.includes(PERMISSION.RESTRICTED)) {
    errors.push(makeError('PERMISSION_DENIED','Restricted permission not granted',{required:PERMISSION.RESTRICTED}));
  }
  if (needsExternal && !granted.includes(PERMISSION.EXTERNAL_TOOL)) {
    errors.push(makeError('PERMISSION_DENIED','External tool permission not granted',{required:PERMISSION.EXTERNAL_TOOL}));
  }
  if (needsApproval) {
    if (!request.approval || request.approval.approved !== true) {
      errors.push(makeError('APPROVAL_REQUIRED','Action requires explicit approval before execution',{required:'approval.approved=true'}));
    }
  }
  // capability check
  if (Array.isArray(request.requiredCapabilities)) {
    for (const cap of request.requiredCapabilities) {
      if (!(def.capabilities||[]).includes(cap)) errors.push(makeError('CAPABILITY_NOT_SUPPORTED','Agent does not support capability: '+cap,{capability:cap}));
    }
  }
  return { valid: errors.length === 0, errors, needsApproval, needsExternal, needsRestricted };
}

async function executeAgent(def, request = {}, deps = {}) {
  const startedAt = nowIso();
  const trace = [];
  const log = (step, status, detail) => trace.push({ step, status, at: nowIso(), detail: detail || null });
  const base = {
    agentId: def && def.id || null,
    agentName: def && def.name || null,
    agentVersion: def && def.version || null,
    status: EXECUTION_STATUS.PENDING,
    startedAt,
    finishedAt: null,
    trace,
  };

  log('validate_definition', 'start');
  const defVal = validateAgentDefinition(def);
  if (!defVal.valid) {
    log('validate_definition', 'fail', defVal.errors);
    return { ...base, status: EXECUTION_STATUS.FAILED, finishedAt: nowIso(), errors: defVal.errors, output: null };
  }
  log('validate_definition', 'ok');

  if (def.status === 'planned' || def.status === 'unavailable') {
    log('availability', 'blocked', def.status);
    return { ...base, status: EXECUTION_STATUS.BLOCKED, finishedAt: nowIso(), errors: [makeError('AGENT_UNAVAILABLE','Agent is not executable',{status:def.status})], output: null };
  }
  if (typeof def.execute !== 'function') {
    log('availability', 'blocked', 'no execute');
    return { ...base, status: EXECUTION_STATUS.BLOCKED, finishedAt: nowIso(), errors: [makeError('NOT_IMPLEMENTED','Agent has no executable implementation')], output: null };
  }

  base.status = EXECUTION_STATUS.VALIDATING;
  log('validate_context', 'start');
  const ctxVal = validateContextForExecution(request.context, request);
  if (!ctxVal.valid) {
    log('validate_context', 'fail', ctxVal.errors);
    return { ...base, status: EXECUTION_STATUS.FAILED, finishedAt: nowIso(), errors: ctxVal.errors, output: null };
  }
  log('validate_context', 'ok');

  log('validate_input', 'start');
  const inVal = validateAgentInput(def, request.input);
  if (!inVal.valid) {
    log('validate_input', 'fail', inVal.errors);
    return { ...base, status: EXECUTION_STATUS.FAILED, finishedAt: nowIso(), errors: inVal.errors, output: null };
  }
  log('validate_input', 'ok');

  log('check_permissions', 'start');
  const permVal = checkPermissions(def, request);
  if (!permVal.valid) {
    log('check_permissions', 'blocked', permVal.errors);
    return { ...base, status: EXECUTION_STATUS.BLOCKED, finishedAt: nowIso(), errors: permVal.errors, output: null };
  }
  log('check_permissions', 'ok');

  // model gateway is optional and injected; framework never calls a provider directly.
  // Stage 5 compatibility: accepts any gateway object exposing generate(request) -> response/promise.
  const modelGateway = deps.modelGateway || null;
  if (def.requiresModel && !modelGateway) {
    log('model_gateway', 'blocked');
    return { ...base, status: EXECUTION_STATUS.BLOCKED, finishedAt: nowIso(), errors: [makeError('MODEL_GATEWAY_REQUIRED','Agent requires a model gateway but none was provided')], output: null };
  }
  if (modelGateway && typeof modelGateway.generate !== 'function') {
    log('model_gateway', 'invalid');
    return { ...base, status: EXECUTION_STATUS.FAILED, finishedAt: nowIso(), errors: [makeError('INVALID_MODEL_GATEWAY','modelGateway.generate(request) is required')], output: null };
  }

  base.status = EXECUTION_STATUS.RUNNING;
  log('execute', 'start');
  try {
    const output = await def.execute({
      input: request.input || {},
      context: request.context,
      request,
      modelGateway,
      deps, // forward-compatible: researchEngine and other injected deps
      framework: { version: FRAMEWORK_VERSION },
    });
    log('execute', 'ok');
    log('validate_output', 'start');
    const outVal = validateAgentOutput(def, output);
    if (!outVal.valid) {
      log('validate_output', 'fail', outVal.errors);
      return { ...base, status: EXECUTION_STATUS.FAILED, finishedAt: nowIso(), errors: outVal.errors, output };
    }
    log('validate_output', 'ok');
    return {
      ...base,
      status: EXECUTION_STATUS.SUCCEEDED,
      finishedAt: nowIso(),
      errors: [],
      output,
      metadata: {
        tenantId: request.context.tenant.companyId,
        usedModelGateway: !!modelGateway,
        frameworkVersion: FRAMEWORK_VERSION,
      },
    };
  } catch (err) {
    log('execute', 'error', { message: String(err && err.message || err) });
    return {
      ...base,
      status: EXECUTION_STATUS.FAILED,
      finishedAt: nowIso(),
      errors: [makeError('EXECUTION_ERROR','Agent execution failed',{message:String(err && err.message || err)})],
      output: null,
    };
  }
}

const AgentFramework = {
  FRAMEWORK_VERSION,
  EXECUTION_STATUS,
  PERMISSION,
  CAPABILITY,
  validateAgentDefinition,
  createAgentRegistry,
  createAgentContext,
  validateContextForExecution,
  validateAgentInput,
  validateAgentOutput,
  checkPermissions,
  executeAgent,
};

export { FRAMEWORK_VERSION, EXECUTION_STATUS, PERMISSION, CAPABILITY, validateAgentDefinition, createAgentRegistry, createAgentContext, validateContextForExecution, validateAgentInput, validateAgentOutput, checkPermissions, executeAgent };
export default AgentFramework;
if (typeof window !== 'undefined') window.AgentFramework = AgentFramework;
