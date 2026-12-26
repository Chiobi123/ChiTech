/**
 * Business Research Engine (Stage 7) - independent, provider-injected.
 * No ChiiTech deps. No paid APIs. No fake citations.
 */
const RESEARCH_VERSION = '1.0.0';
const RESEARCH_ERR = Object.freeze({
  INVALID_REQUEST: 'INVALID_REQUEST',
  PROVIDER_UNAVAILABLE: 'RESEARCH_PROVIDER_UNAVAILABLE',
  INVALID_PROVIDER: 'INVALID_PROVIDER',
  DUPLICATE_PROVIDER: 'DUPLICATE_PROVIDER',
  SSRF_BLOCKED: 'SSRF_BLOCKED',
  INVALID_URL: 'INVALID_URL',
  FETCH_FAILED: 'FETCH_FAILED',
  TIMEOUT: 'TIMEOUT',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  UNSUPPORTED_CONTENT: 'UNSUPPORTED_CONTENT',
  CANCELLED: 'CANCELLED',
});
function isObj(v){ return v!==null && typeof v==='object' && !Array.isArray(v); }
function isNonEmptyStr(v){ return typeof v==='string' && v.trim().length>0; }
function nowIso(){ return new Date().toISOString(); }
function clone(v){ return v==null?v:JSON.parse(JSON.stringify(v)); }
function uid(p='src'){ return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`; }
function normUrl(u){ try { const x=new URL(String(u)); x.hash=''; return x.toString(); } catch { return String(u||''); } }

function isPrivateIp(hostname){
  const h = String(hostname||'').toLowerCase().trim();
  if(!h) return true;
  if(['localhost','127.0.0.1','::1','0.0.0.0'].includes(h)) return true;
  if(h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  // IPv4 literal
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if(m){
    const parts=m.slice(1).map(Number); if(parts.some(n=>n<0||n>255)) return true;
    const [a,b]=parts;
    if(a===10) return true;
    if(a===127) return true;
    if(a===0) return true;
    if(a===169 && b===254) return true;
    if(a===172 && b>=16 && b<=31) return true;
    if(a===192 && b===168) return true;
    if(a===100 && b>=64 && b<=127) return true; // CGNAT
    if(a===192 && b===0) return true;
    if(a>=224) return true; // multicast/reserved
  }
  // IPv6 literal
  if(h.includes(':')){
    if(h==='::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h.startsWith('::ffff:127.')) return true;
  }
  return false;
}

function validateUrl(input, { allowHttp=false } = {}){
  let url;
  try { url = new URL(String(input)); } catch { return { ok:false, code:RESEARCH_ERR.INVALID_URL, reason:'Invalid URL' }; }
  if(!['https:', ...(allowHttp?['http:']:[])].includes(url.protocol)) return { ok:false, code:RESEARCH_ERR.INVALID_URL, reason:'Only https URLs are allowed' };
  if(url.username || url.password) return { ok:false, code:RESEARCH_ERR.INVALID_URL, reason:'URL credentials not allowed' };
  if(isPrivateIp(url.hostname)) return { ok:false, code:RESEARCH_ERR.SSRF_BLOCKED, reason:'Private/loopback host blocked' };
  return { ok:true, url: url.toString(), hostname: url.hostname, protocol: url.protocol };
}

function stripHtml(html=''){
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi,' ')
    .replace(/<style[\s\S]*?<\/style>/gi,' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi,' ')
    .replace(/<[^>]+>/g,' ')
    .replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'")
    .replace(/\s+/g,' ').trim();
}

function extractTitle(html=''){
  const m = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? stripHtml(m[1]).slice(0,200) : null;
}

function validateResearchRequest(req){
  const errors=[];
  if(!isObj(req)) return { valid:false, errors:['request must be object'] };
  if(!isNonEmptyStr(req.objective) && !isNonEmptyStr(req.query)) errors.push('objective or query is required');
  if(req.maxSources !== undefined && (!Number.isFinite(Number(req.maxSources)) || Number(req.maxSources) <= 0)) errors.push('maxSources must be positive number');
  if(req.maxResults !== undefined && (!Number.isFinite(Number(req.maxResults)) || Number(req.maxResults) <= 0)) errors.push('maxResults must be positive number');
  if(req.privacy && !['local_only','remote_allowed'].includes(req.privacy)) errors.push('privacy invalid');
  return { valid: errors.length===0, errors, value: {
    objective: String(req.objective || req.query || '').trim(),
    query: String(req.query || req.objective || '').trim(),
    industry: req.industry || null,
    businessModel: req.businessModel || null,
    geographicScope: req.geographicScope || req.location || null,
    targetMarket: req.targetMarket || null,
    researchQuestions: Array.isArray(req.researchQuestions)?req.researchQuestions.filter(isNonEmptyStr).slice(0,20):[],
    requiredEvidence: Array.isArray(req.requiredEvidence)?req.requiredEvidence.filter(isNonEmptyStr).slice(0,20):[],
    depth: req.depth || 'basic',
    timeSensitivity: req.timeSensitivity || null,
    privacy: req.privacy || 'local_only',
    maxSources: Math.min(20, Number(req.maxSources || req.maxResults || 5)),
    timeoutMs: Math.min(30000, Math.max(1000, Number(req.timeoutMs || 10000))),
    maxBytes: Math.min(2_000_000, Math.max(10000, Number(req.maxBytes || 500_000))),
    tenantId: req.tenantId || null,
  }};
}

function assessSourceQuality(source){
  const reasons=[];
  let score = 0.4;
  if(source.url && source.url.startsWith('https://')) { score += 0.1; reasons.push('https'); }
  if(source.publisher) { score += 0.1; reasons.push('publisher_present'); }
  if(source.publishedDate) { score += 0.1; reasons.push('date_present'); }
  if(source.relevantExtractedContent && source.relevantExtractedContent.length > 200) { score += 0.1; reasons.push('substantive_content'); }
  if(source.verificationStatus === 'fetched') { score += 0.1; reasons.push('content_fetched'); }
  if(/wikipedia\.org|\.gov|\.edu/i.test(source.url||'')) { score += 0.05; reasons.push('institutional_domain_signal'); }
  return { score: Math.max(0, Math.min(1, Number(score.toFixed(2)))), reasons };
}

function dedupeSources(sources){
  const seen = new Set(); const out=[];
  for(const s of sources){
    const key = normUrl(s.url || '') || `${s.title||''}|${s.publisher||''}`;
    if(seen.has(key)) continue;
    seen.add(key); out.push(s);
  }
  return out;
}

function createBusinessResearchEngine(config={}){
  const providers = new Map();
  const logger = typeof config.logger==='function'?config.logger:null;
  const allowHttp = config.allowHttp === true; // default false
  function log(event,data){ if(logger) try{logger({at:nowIso(),event,data});}catch{} }

  function registerProvider(provider){
    if(!isObj(provider) || !isNonEmptyStr(provider.id)) return { ok:false, error:{code:RESEARCH_ERR.INVALID_PROVIDER, message:'provider.id required'} };
    if(typeof provider.search !== 'function' && typeof provider.fetch !== 'function') return { ok:false, error:{code:RESEARCH_ERR.INVALID_PROVIDER, message:'provider.search or provider.fetch required'} };
    if(providers.has(provider.id)) return { ok:false, error:{code:RESEARCH_ERR.DUPLICATE_PROVIDER, message:`duplicate provider: ${provider.id}`} };
    providers.set(provider.id, provider);
    return { ok:true, provider:{id:provider.id, capabilities: typeof provider.capabilities==='function'?provider.capabilities(): (provider.capabilities||[]) } };
  }
  function listProviders(){ return Array.from(providers.values()).map(p=>({ id:p.id, capabilities: typeof p.capabilities==='function'?p.capabilities():(p.capabilities||[]), available: typeof p.isAvailable==='function'?!!p.isAvailable():true })); }
  function getProvider(id){ return providers.get(id)||null; }

  async function safeFetch(url, opts={}){
    const v = validateUrl(url,{allowHttp});
    if(!v.ok) return { ok:false, error:{code:v.code,message:v.reason,url:String(url)} };
    const timeoutMs = Math.min(30000, Math.max(1000, Number(opts.timeoutMs||10000)));
    const maxBytes = Math.min(2_000_000, Math.max(10000, Number(opts.maxBytes||500_000)));
    const controller = typeof AbortController!=='undefined' ? new AbortController() : null;
    const timer = setTimeout(()=>{ try{controller && controller.abort();}catch{} }, timeoutMs);
    try {
      const res = await fetch(v.url, { method:'GET', redirect:'manual', signal: controller?controller.signal:undefined, headers:{ 'accept':'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8', 'user-agent': opts.userAgent || 'ChiiTechResearchBot/1.0 (+business-research; respectful)' } });
      clearTimeout(timer);
      if([301,302,303,307,308].includes(res.status)){
        const loc = res.headers.get('location');
        if(!loc) return { ok:false, error:{code:RESEARCH_ERR.FETCH_FAILED,message:'Redirect without location',url:v.url} };
        const next = new URL(loc, v.url).toString();
        const rv = validateUrl(next,{allowHttp});
        if(!rv.ok) return { ok:false, error:{code:rv.code,message:`Redirect blocked: ${rv.reason}`,url:v.url,redirectTo:next} };
        if((opts.redirectDepth||0) >= 2) return { ok:false, error:{code:RESEARCH_ERR.FETCH_FAILED,message:'Too many redirects',url:v.url} };
        return safeFetch(rv.url, { ...opts, redirectDepth:(opts.redirectDepth||0)+1 });
      }
      if(!res.ok) return { ok:false, error:{code:RESEARCH_ERR.FETCH_FAILED,message:`HTTP ${res.status}`,url:v.url,status:res.status} };
      const ct = String(res.headers.get('content-type')||'').toLowerCase();
      if(ct && !(ct.includes('text/html')||ct.includes('application/json')||ct.includes('text/plain')||ct.includes('application/xml')||ct.includes('text/xml'))) {
        return { ok:false, error:{code:RESEARCH_ERR.UNSUPPORTED_CONTENT,message:`Unsupported content-type: ${ct}`,url:v.url,contentType:ct} };
      }
      const text = await res.text();
      if(text.length > maxBytes) return { ok:false, error:{code:RESEARCH_ERR.LIMIT_EXCEEDED,message:'Response too large',url:v.url,maxBytes,actualBytes:text.length} };
      return { ok:true, url:v.url, status:res.status, contentType:ct, text };
    } catch(e) {
      clearTimeout(timer);
      const msg = String(e && e.message || e);
      return { ok:false, error:{code: msg.toLowerCase().includes('abort') ? RESEARCH_ERR.TIMEOUT : RESEARCH_ERR.FETCH_FAILED, message: msg, url:v.url} };
    }
  }

  function normalizeSource(raw={}, defaults={}){
    const url = raw.url ? normUrl(raw.url) : null;
    const source = {
      sourceId: raw.sourceId || uid('src'),
      title: raw.title || null,
      url,
      publisher: raw.publisher || raw.source || null,
      publishedDate: raw.publishedDate || raw.date || null,
      retrievedAt: raw.retrievedAt || nowIso(),
      sourceType: raw.sourceType || defaults.sourceType || 'web',
      relevantExtractedContent: raw.relevantExtractedContent || raw.snippet || raw.content || null,
      relevantClaims: Array.isArray(raw.relevantClaims)?raw.relevantClaims.slice(0,20):[],
      geographicRelevance: raw.geographicRelevance || defaults.geographicRelevance || null,
      reliability: raw.reliability || null,
      verificationStatus: raw.verificationStatus || (raw.relevantExtractedContent ? 'fetched' : 'discovered'),
      rawMeta: raw.rawMeta || undefined,
    };
    source.reliability = source.reliability || assessSourceQuality(source);
    return source;
  }

  async function search(request, opts={}){
    const v = validateResearchRequest(request);
    if(!v.valid) return { ok:false, error:{code:RESEARCH_ERR.INVALID_REQUEST,message:'Invalid research request',details:v.errors} };
    const req = v.value;
    const page = Math.max(1, Number(request.page || opts.page || 1));
    const available = Array.from(providers.values()).filter(p => typeof p.search==='function' && (typeof p.isAvailable!=='function' || p.isAvailable()));
    const preferred = opts.providerId ? available.filter(p=>p.id===opts.providerId) : available;
    if(!preferred.length) return { ok:false, error:{code:RESEARCH_ERR.PROVIDER_UNAVAILABLE,message:'No research search provider configured/available. Configure a permitted provider (e.g. self-hosted SearXNG baseUrl or another free provider).',details:{providerId:opts.providerId||null,availableProviders:listProviders()}} };
    const provider = preferred[0];
    log('search.start',{provider:provider.id,query:req.query,page});
    try {
      const result = await provider.search({ query:req.query, objective:req.objective, maxResults:req.maxSources, geographicScope:req.geographicScope, tenantId:req.tenantId, page }, { timeoutMs:req.timeoutMs });
      const items = Array.isArray(result) ? result : (Array.isArray(result && result.results) ? result.results : []);
      const sources = dedupeSources(items.slice(0, req.maxSources).map(item => normalizeSource(item, { sourceType:'search_result', geographicRelevance:req.geographicScope })));
      const meta = (!Array.isArray(result) && result && result.meta) ? result.meta : { provider: provider.id, page, totalReturned: sources.length };
      return { ok:true, provider: provider.id, query:req.query, page, sources, meta, limitations: sources.length===0?['No search results returned.']:[] };
    } catch(e) {
      const msg = String(e&&e.message||e);
      const code = /blocked|rate|captcha|429|403/i.test(msg) ? RESEARCH_ERR.PROVIDER_UNAVAILABLE : RESEARCH_ERR.FETCH_FAILED;
      return { ok:false, error:{code, message: msg, provider:provider.id, details:{page,query:req.query}} };
    }
  }

  async function fetchSource(url, opts={}){
    const v = validateResearchRequest({ objective: opts.objective || 'fetch source', query: opts.query || url, maxSources:1, timeoutMs:opts.timeoutMs, maxBytes:opts.maxBytes, privacy:opts.privacy||'local_only', tenantId:opts.tenantId });
    if(!v.valid) return { ok:false, error:{code:RESEARCH_ERR.INVALID_REQUEST,message:'Invalid fetch request',details:v.errors} };
    const req = v.value;
    // prefer provider.fetch when available
    const available = Array.from(providers.values()).filter(p => typeof p.fetch==='function' && (typeof p.isAvailable!=='function' || p.isAvailable()));
    const provider = opts.providerId ? available.find(p=>p.id===opts.providerId) : available[0];
    if(provider){
      try {
        const r = await provider.fetch(url, { timeoutMs:req.timeoutMs, maxBytes:req.maxBytes, tenantId:req.tenantId });
        if(r && r.ok && r.source) return { ok:true, provider:provider.id, source: normalizeSource(r.source, { sourceType:'web_page' }) };
        if(r && r.ok) {
          const content = r.text || r.content || '';
          return { ok:true, provider:provider.id, source: normalizeSource({ url:r.url||url, title:r.title||extractTitle(content), relevantExtractedContent: stripHtml(content).slice(0,5000), verificationStatus:'fetched', sourceType:'web_page' }) };
        }
        // fall through to safeFetch if provider declined
        if(r && r.error) return { ok:false, error:r.error };
      } catch(e) {
        return { ok:false, error:{code:RESEARCH_ERR.FETCH_FAILED,message:String(e&&e.message||e),provider:provider.id} };
      }
    }
    // built-in safe fetch (direct public retrieval)
    const fetched = await safeFetch(url, { timeoutMs:req.timeoutMs, maxBytes:req.maxBytes });
    if(!fetched.ok) return fetched;
    const content = fetched.contentType.includes('application/json') ? fetched.text.slice(0,5000) : stripHtml(fetched.text).slice(0,5000);
    const title = fetched.contentType.includes('text/html') ? extractTitle(fetched.text) : null;
    return { ok:true, provider: 'built-in-safe-fetch', source: normalizeSource({ url:fetched.url, title, relevantExtractedContent: content, verificationStatus:'fetched', sourceType:'web_page', publisher: (()=>{try{return new URL(fetched.url).hostname;}catch{return null;}})() }) };
  }

  function buildEvidenceRegister(sources=[]){
    return sources.map(s => ({
      sourceId: s.sourceId, url: s.url, title: s.title, publisher: s.publisher, publishedDate: s.publishedDate, retrievedAt: s.retrievedAt, verificationStatus: s.verificationStatus, reliability: s.reliability
    }));
  }

  function assessConfidence(sources=[], { conflictingClaims=false, missingCritical=false }={}){
    if(!sources.length) return { level:'none', score:0, reasons:['no_sources'] };
    const avg = sources.reduce((t,s)=>t+(s.reliability?.score||0),0)/sources.length;
    let score = avg;
    const reasons = [`average_source_quality=${avg.toFixed(2)}`];
    if(sources.length >= 3) { score += 0.1; reasons.push('multiple_sources'); }
    if(conflictingClaims) { score -= 0.15; reasons.push('conflicting_claims'); }
    if(missingCritical) { score -= 0.15; reasons.push('missing_critical_information'); }
    score = Math.max(0, Math.min(1, Number(score.toFixed(2))));
    const level = score >= 0.75 ? 'high' : score >= 0.5 ? 'medium' : score >= 0.25 ? 'low' : 'very_low';
    return { level, score, reasons };
  }

  function classifyBusiness(input = {}) {
    const text = [input.title, input.url, input.snippet, input.extractedContent, input.publisher, ...(input.signals||[])].filter(Boolean).join(' ').toLowerCase();
    const url = String(input.url||'').toLowerCase();
    const roles = new Set();
    const evidence = [];
    const has = (re) => re.test(text);
    const add = (role, reason) => { roles.add(role); evidence.push({ role, reason }); };

    if (has(/\b(manufacturer|factory|oem|production facility|we manufacture|our factory|made in our)\b/)) add('manufacturer','manufacturer/factory terms found');
    if (has(/\b(wholesale|wholesaler|bulk order|moq|minimum order|trade price)\b/)) add('wholesaler','wholesale/bulk/MOQ terms found');
    if (has(/\b(distributor|distribution|authorized distributor|dealership network)\b/)) add('distributor','distributor terms found');
    if (has(/\b(retail|shop now|add to cart|buy now|store|online store|retail price|checkout)\b/)) add('retailer','retail/storefront/cart terms found');
    if (has(/\b(marketplace|multi-vendor|vendors|seller marketplace|buy from sellers)\b/) || /jumia\.|konga\.|amazon\.|ebay\.|alibaba\.|etsy\.|takealot\./.test(url)) add('marketplace','marketplace/multi-vendor platform signal');
    if (has(/\b(agency|services|consulting|we offer services|book a service)\b/)) add('service_provider','service-offering terms found');
    if (input.isCompetitorHint || has(/\b(similar brand|competitor|alternative to)\b/)) add('competitor','competitor/comparable signal');
    if (input.isPartnerHint) add('potential_business_partner','partner objective signal');

    // context hints
    if ((input.objective||'').toLowerCase().includes('supplier') && (roles.has('manufacturer')||roles.has('wholesaler')||roles.has('distributor'))) add('potential_business_partner','matches supplier objective');
    if ((input.objective||'').toLowerCase().includes('competitor') && roles.size>0) add('competitor','matches competitor objective');

    const roleList = Array.from(roles);
    const uncertain = roleList.length === 0;
    if (uncertain) evidence.push({ role:'unknown', reason:'insufficient evidence to classify role' });
    // confidence based on evidence
    const confidence = roleList.length === 0 ? 'low' : (evidence.length >= 2 ? 'medium' : 'low');
    return {
      roles: roleList,
      primaryRole: roleList[0] || 'unknown',
      uncertain,
      confidence,
      evidence,
      notes: uncertain ? ['Classification uncertain: insufficient public evidence. Manual verification required.'] : ['Roles inferred from public page/search evidence; a business may have multiple roles.']
    };
  }

  function buildFinding({ finding, source, extractedEvidence, verificationStatus, confidence, limitations=[] }) {
    const src = source || {};
    const vs = ['VERIFIED','PARTIALLY_VERIFIED','UNVERIFIED','UNAVAILABLE'].includes(String(verificationStatus||'').toUpperCase())
      ? String(verificationStatus).toUpperCase()
      : (src.verificationStatus === 'fetched' ? 'PARTIALLY_VERIFIED' : src.verificationStatus === 'discovered' ? 'UNVERIFIED' : 'UNAVAILABLE');
    return {
      finding: String(finding||'').trim(),
      sourceTitle: src.title || null,
      sourceUrl: src.url || null,
      publisher: src.publisher || null,
      retrievalDate: src.retrievedAt || null,
      extractedEvidence: extractedEvidence || (src.relevantExtractedContent ? String(src.relevantExtractedContent).slice(0,300) : null),
      verificationStatus: vs,
      confidence: confidence || (vs==='VERIFIED'?'medium':vs==='PARTIALLY_VERIFIED'?'low':'very_low'),
      limitations: Array.isArray(limitations) ? limitations : [String(limitations)]
    };
  }

  return { version: RESEARCH_VERSION, RESEARCH_ERR, registerProvider, listProviders, getProvider, validateUrl, validateResearchRequest, normalizeSource, dedupeSources, assessSourceQuality, assessConfidence, buildEvidenceRegister, search, fetchSource, safeFetch, stripHtml, extractTitle, classifyBusiness, buildFinding };
}

export { createBusinessResearchEngine, RESEARCH_ERR, validateUrl, stripHtml, extractTitle, validateResearchRequest };
export default { createBusinessResearchEngine, RESEARCH_ERR, validateUrl, stripHtml, extractTitle, validateResearchRequest };
