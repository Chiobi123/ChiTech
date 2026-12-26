/** Storage interface contract (documentation + in-memory impl). */
export function createInMemoryLeadStore() {
  const byTenant = new Map();
  const key = (tenantId) => { if(!byTenant.has(tenantId)) byTenant.set(tenantId, new Map()); return byTenant.get(tenantId); };
  return {
    async upsertLead(tenantId, lead) { const m=key(String(tenantId)); m.set(String(lead.id), {...lead, tenantId:String(tenantId)}); return m.get(String(lead.id)); },
    async getLead(tenantId, id) { return key(String(tenantId)).get(String(id)) || null; },
    async listLeads(tenantId) { return Array.from(key(String(tenantId)).values()); },
    async _dump() { return Object.fromEntries(Array.from(byTenant.entries()).map(([k,v])=>[k, Array.from(v.values())])); }
  };
}
