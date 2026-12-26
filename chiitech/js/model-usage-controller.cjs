/**
 * In-memory multi-tenant AI usage controller (Stage 11.5).
 * Testable abstraction. NOT sufficient for multi-instance production deployment.
 * No ChiiTech deps. No persistence. No secrets.
 */
function now() { return Date.now(); }
function dayKey(ts=now()) { return new Date(ts).toISOString().slice(0,10); }
function minKey(ts=now()) { const d=new Date(ts); d.setUTCSeconds(0,0); return d.toISOString(); }

function createInMemoryUsageController(config = {}) {
  const limits = {
    perTenantPerDay: num(config.perTenantPerDay, 200),
    perUserPerDay: num(config.perUserPerDay, 60),
    globalPerDay: num(config.globalPerDay, 1000),
    perTenantPerMinute: num(config.perTenantPerMinute, 20),
    globalPerMinute: num(config.globalPerMinute, 60),
    maxConcurrentPerTenant: num(config.maxConcurrentPerTenant, 2),
    maxConcurrentGlobal: num(config.maxConcurrentGlobal, 10),
  };
  const state = { days: new Map(), minutes: new Map(), inflight: { global: 0, tenant: new Map() }, events: [] };
  function num(v,d){ const n=Number(v); return Number.isFinite(n)&&n>=0 ? n : d; }
  function bucket(map, key) { if(!map.has(key)) map.set(key, new Map()); return map.get(key); }
  function inc(map, key, field) { const b=bucket(map,key); b.set(field,(b.get(field)||0)+1); return b.get(field); }
  function get(map,key,field){ return (map.get(key)||new Map()).get(field)||0; }

  function snapshot(tenantId, userId, ts=now()) {
    const dk=dayKey(ts), mk=minKey(ts);
    return {
      day: dk, minute: mk,
      tenantDay: get(state.days,dk,`tenant:${tenantId}`),
      userDay: get(state.days,dk,`user:${tenantId}:${userId}`),
      globalDay: get(state.days,dk,'global'),
      tenantMinute: get(state.minutes,mk,`tenant:${tenantId}`),
      globalMinute: get(state.minutes,mk,'global'),
      tenantInflight: state.inflight.tenant.get(String(tenantId))||0,
      globalInflight: state.inflight.global,
      limits: { ...limits }
    };
  }

  function check(input = {}) {
    const tenantId = String(input.tenantId||'');
    const userId = String(input.userId||'anonymous');
    const ts = now();
    if (!tenantId) return { allowed:false, code:'USAGE_LIMIT_EXCEEDED', reason:'tenantId required for usage control', retryAfterMs:null, snapshot: snapshot('unknown','unknown',ts) };
    const s = snapshot(tenantId, userId, ts);
    const over = [];
    if (limits.maxConcurrentGlobal && s.globalInflight >= limits.maxConcurrentGlobal) over.push({scope:'global',type:'concurrency',limit:limits.maxConcurrentGlobal,current:s.globalInflight});
    if (limits.maxConcurrentPerTenant && s.tenantInflight >= limits.maxConcurrentPerTenant) over.push({scope:'tenant',type:'concurrency',limit:limits.maxConcurrentPerTenant,current:s.tenantInflight});
    if (limits.globalPerMinute && s.globalMinute >= limits.globalPerMinute) over.push({scope:'global',type:'minute',limit:limits.globalPerMinute,current:s.globalMinute});
    if (limits.perTenantPerMinute && s.tenantMinute >= limits.perTenantPerMinute) over.push({scope:'tenant',type:'minute',limit:limits.perTenantPerMinute,current:s.tenantMinute});
    if (limits.globalPerDay && s.globalDay >= limits.globalPerDay) over.push({scope:'global',type:'day',limit:limits.globalPerDay,current:s.globalDay});
    if (limits.perTenantPerDay && s.tenantDay >= limits.perTenantPerDay) over.push({scope:'tenant',type:'day',limit:limits.perTenantPerDay,current:s.tenantDay});
    if (limits.perUserPerDay && s.userDay >= limits.perUserPerDay) over.push({scope:'user',type:'day',limit:limits.perUserPerDay,current:s.userDay});
    if (over.length) {
      const retryAfterMs = over.some(o=>o.type==='minute') ? 60000 : over.some(o=>o.type==='concurrency') ? 1000 : 3600000;
      return { allowed:false, code:'USAGE_LIMIT_EXCEEDED', reason:'Provider usage limit exceeded', retryAfterMs, exceeded: over, snapshot: s };
    }
    // reserve concurrency
    state.inflight.global += 1;
    state.inflight.tenant.set(String(tenantId), (state.inflight.tenant.get(String(tenantId))||0)+1);
    return { allowed:true, reservationId: `res_${ts}_${Math.random().toString(36).slice(2,8)}`, tenantId: String(tenantId), userId: String(userId), snapshot: s };
  }

  function release(reservation) {
    if (!reservation || reservation.released) return;
    const tenantId = String(reservation.tenantId||'');
    state.inflight.global = Math.max(0, state.inflight.global - 1);
    state.inflight.tenant.set(tenantId, Math.max(0, (state.inflight.tenant.get(tenantId)||0)-1));
    reservation.released = true;
  }

  function record(input = {}) {
    const tenantId = String(input.tenantId||'');
    const userId = String(input.userId||'anonymous');
    const ts = now();
    const dk=dayKey(ts), mk=minKey(ts);
    inc(state.days,dk,'global'); inc(state.days,dk,`tenant:${tenantId}`); inc(state.days,dk,`user:${tenantId}:${userId}`);
    inc(state.minutes,mk,'global'); inc(state.minutes,mk,`tenant:${tenantId}`);
    const evt = { at: new Date(ts).toISOString(), tenantId, userId, provider: input.provider||null, model: input.model||null, ok: !!input.ok, dataCategories: Array.isArray(input.dataCategories)?input.dataCategories:[] };
    state.events.push(evt); if (state.events.length>500) state.events.shift();
    return evt;
  }

  function stats() {
    return { limits:{...limits}, inflight:{ global:state.inflight.global, tenants: Array.from(state.inflight.tenant.entries()).map(([tenantId,n])=>({tenantId,n})) }, events: state.events.length };
  }

  return { check, release, record, snapshot, stats, _state: state };
}

module.exports = { createInMemoryUsageController };
