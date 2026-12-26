import { assertTenantContext } from '../../shared/contracts.js';

export const LEAD_STAGE = Object.freeze({
  DISCOVERED:'discovered', UNVERIFIED:'unverified', VERIFIED:'verified', QUALIFIED:'qualified',
  AWAITING_APPROVAL:'awaiting_approval', CONTACTED:'contacted', RESPONDED:'responded', INTERESTED:'interested',
  NEGOTIATING:'negotiating', CONVERTED:'converted', LOST:'lost', REJECTED:'rejected'
});

function nowIso(){ return new Date().toISOString(); }
function uid(){ return 'lead_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,8); }

export function normalizeLead(input={}, tenantId='') {
  const name = String(input.businessName || input.name || '').trim();
  return {
    id: String(input.id || uid()),
    tenantId: String(tenantId),
    businessName: name,
    website: input.website ? String(input.website) : null,
    industry: input.industry ? String(input.industry) : null,
    location: input.location ? String(input.location) : null,
    productsOrServices: Array.isArray(input.productsOrServices)?input.productsOrServices.map(String).slice(0,20):[],
    publicContactChannels: Array.isArray(input.publicContactChannels)?input.publicContactChannels.slice(0,10):[],
    sourceUrl: input.sourceUrl ? String(input.sourceUrl) : null,
    sourceType: String(input.sourceType || 'unknown'),
    discoveredAt: input.discoveredAt || nowIso(),
    evidence: Array.isArray(input.evidence)?input.evidence.slice(0,20):[],
    confidence: Number.isFinite(Number(input.confidence)) ? Math.max(0,Math.min(1,Number(input.confidence))) : 0,
    verificationStatus: input.verificationStatus || 'unverified',
    stage: Object.values(LEAD_STAGE).includes(input.stage) ? input.stage : LEAD_STAGE.DISCOVERED,
    score: input.score ?? null,
    scoreReasons: Array.isArray(input.scoreReasons)?input.scoreReasons.slice(0,20):[],
    assignedTo: input.assignedTo || null,
    notes: Array.isArray(input.notes)?input.notes.slice(0,50):[],
    followUpAt: input.followUpAt || null,
    activity: Array.isArray(input.activity)?input.activity.slice(0,100):[],
    createdAt: input.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

export function scoreLead(lead, criteria={}) {
  // Configurable, explainable scoring. No invented facts.
  const reasons=[]; let score=0;
  const w = { relevance:30, industry:15, geography:10, evidence:15, contactability:10, commercial:20 };
  const cfg = { ...w, ...(criteria.weights||{}) };
  if (lead.businessName) { score += Math.min(cfg.relevance, 10); reasons.push('Has identified business name.'); }
  if (Array.isArray(lead.productsOrServices) && lead.productsOrServices.length) { score += Math.min(cfg.relevance, 20); reasons.push('Products/services evidence present.'); }
  if (lead.industry && (!criteria.targetIndustries || criteria.targetIndustries.includes(lead.industry))) { score += cfg.industry; reasons.push('Industry matches or is known.'); }
  if (lead.location && (!criteria.targetLocations || criteria.targetLocations.some(l=>String(lead.location).toLowerCase().includes(String(l).toLowerCase())))) { score += cfg.geography; reasons.push('Geography matches target.'); }
  if (lead.sourceUrl) { score += 5; reasons.push('Source URL recorded.'); }
  if (Array.isArray(lead.evidence) && lead.evidence.length) { score += Math.min(cfg.evidence, lead.evidence.length*5); reasons.push(`Evidence items: ${lead.evidence.length}.`); }
  if (Array.isArray(lead.publicContactChannels) && lead.publicContactChannels.length) { score += cfg.contactability; reasons.push('Public contact channel available.'); }
  else reasons.push('No verified public contact channel recorded.');
  if (criteria.minCommercialSignal && lead.confidence >= 0.7) { score += cfg.commercial; reasons.push('High confidence signal.'); }
  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, scoreReasons: reasons, qualified: score >= Number(criteria.qualificationThreshold ?? 60) };
}

export async function upsertLead({ tenantContext, store, leadInput }) {
  const ctx = assertTenantContext(tenantContext);
  if (!leadInput || typeof leadInput !== 'object') throw Object.assign(new Error('leadInput required'), { code:'INVALID_INPUT' });
  const normalized = normalizeLead(leadInput, ctx.tenantId);
  if (!normalized.businessName) throw Object.assign(new Error('businessName required'), { code:'INVALID_INPUT' });
  // duplicate detection by website or name+location
  const existing = await store.listLeads(ctx.tenantId);
  const dup = existing.find(l => l.id !== normalized.id && ((normalized.website && l.website && l.website===normalized.website) || (l.businessName.toLowerCase()===normalized.businessName.toLowerCase() && (l.location||'')===(normalized.location||''))));
  if (dup) {
    const merged = { ...dup, ...normalized, id: dup.id, createdAt: dup.createdAt, activity: [...(dup.activity||[]), { at: nowIso(), type:'duplicate_merged', by: ctx.actorId }] };
    return { lead: await store.upsertLead(ctx.tenantId, merged), duplicateOf: dup.id };
  }
  normalized.activity = [...(normalized.activity||[]), { at: nowIso(), type:'upserted', by: ctx.actorId }];
  return { lead: await store.upsertLead(ctx.tenantId, normalized), duplicateOf: null };
}

export async function transitionLead({ tenantContext, store, leadId, toStage, note }) {
  const ctx = assertTenantContext(tenantContext);
  const lead = await store.getLead(ctx.tenantId, leadId);
  if (!lead) throw Object.assign(new Error('Lead not found'), { code:'NOT_FOUND' });
  if (!Object.values(LEAD_STAGE).includes(toStage)) throw Object.assign(new Error('Invalid stage'), { code:'INVALID_STAGE' });
  const updated = { ...lead, stage: toStage, updatedAt: nowIso(), activity: [...(lead.activity||[]), { at: nowIso(), type:'stage_changed', from: lead.stage, to: toStage, by: ctx.actorId, note: note||null }] };
  return store.upsertLead(ctx.tenantId, updated);
}
