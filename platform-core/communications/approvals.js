import { assertTenantContext, APPROVAL_MODE } from '../shared/contracts.js';
function nowIso(){ return new Date().toISOString(); }
function uid(){ return 'apr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,8); }

export const APPROVAL_STATUS = Object.freeze({ PENDING:'pending', APPROVED:'approved', REJECTED:'rejected', CANCELLED:'cancelled', SENT:'sent', FAILED:'failed' });

export function createCommunicationDraft(input={}) {
  return {
    id: String(input.id || uid()),
    tenantId: String(input.tenantId || ''),
    channel: String(input.channel || 'email'), // email/facebook/instagram/whatsapp/etc
    provider: input.provider ? String(input.provider) : null,
    to: input.to ? String(input.to) : null, // public business contact/channel id only
    subject: input.subject ? String(input.subject) : null,
    body: String(input.body || ''),
    reason: String(input.reason || ''),
    relatedLeadId: input.relatedLeadId || null,
    relatedRecordType: input.relatedRecordType || null,
    agentId: input.agentId || null,
    status: APPROVAL_STATUS.PENDING,
    approvalMode: input.approvalMode || APPROVAL_MODE.DRAFT_APPROVAL_REQUIRED,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    history: [{ at: nowIso(), type:'draft_created', by: input.actorId || null }]
  };
}

export function createInMemoryApprovalStore(){
  const byTenant = new Map();
  const key = (tenantId) => { if(!byTenant.has(tenantId)) byTenant.set(tenantId, new Map()); return byTenant.get(tenantId); };
  return {
    async save(tenantId, draft){ key(String(tenantId)).set(draft.id, { ...draft, tenantId:String(tenantId) }); return draft; },
    async get(tenantId, id){ return key(String(tenantId)).get(String(id)) || null; },
    async list(tenantId){ return Array.from(key(String(tenantId)).values()); }
  };
}

export async function submitDraft({ tenantContext, store, draftInput }) {
  const ctx = assertTenantContext(tenantContext);
  if (!draftInput || typeof draftInput !== 'object') throw Object.assign(new Error('draftInput required'), { code:'INVALID_INPUT' });
  if (!String(draftInput.body||'').trim()) throw Object.assign(new Error('body required'), { code:'INVALID_INPUT' });
  const draft = createCommunicationDraft({ ...draftInput, tenantId: ctx.tenantId, actorId: ctx.actorId });
  // default safety: external comms require approval
  if (draft.approvalMode !== APPROVAL_MODE.PLANNING_ONLY) draft.status = APPROVAL_STATUS.PENDING;
  await store.save(ctx.tenantId, draft);
  return draft;
}

export async function decideDraft({ tenantContext, store, draftId, decision, actorId, note }) {
  const ctx = assertTenantContext(tenantContext);
  const draft = await store.get(ctx.tenantId, draftId);
  if (!draft) throw Object.assign(new Error('Draft not found'), { code:'NOT_FOUND' });
  const next = ({ approve: APPROVAL_STATUS.APPROVED, reject: APPROVAL_STATUS.REJECTED, cancel: APPROVAL_STATUS.CANCELLED })[decision];
  if (!next) throw Object.assign(new Error('Invalid decision'), { code:'INVALID_DECISION' });
  const updated = { ...draft, status: next, updatedAt: nowIso(), history:[...(draft.history||[]), { at: nowIso(), type:`${decision}d`, by: actorId || ctx.actorId, note: note||null }] };
  await store.save(ctx.tenantId, updated);
  return updated;
}
