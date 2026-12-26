/**
 * Specialist Agent definitions (Stage 4 + Stage 7 upgrades)
 * ---------------------------------------------------------
 * 9 initial agent definitions registered. Executable now: business-analytics,
 * market-research, supplier-intelligence. Others remain registered/planned.
 * No ChiiTech frontend/routes/DB/auth globals. No provider lock-in.
 */
const AgentFramework = (typeof module !== 'undefined' && module.exports)
  ? require('./agent-framework.cjs')
  : (typeof window !== 'undefined' ? window.AgentFramework : {});
const { PERMISSION, CAPABILITY } = AgentFramework;

function base(id, name, description, capabilities, permissions, status, extra = {}) {
  return {
    id,
    name,
    description,
    version: extra.version || '1.0.0',
    supportedIndustries: extra.supportedIndustries || ['*'],
    supportedBusinessModels: extra.supportedBusinessModels || ['*'],
    capabilities,
    requiredInput: extra.requiredInput || [],
    optionalInput: extra.optionalInput || [],
    inputSchema: extra.inputSchema || { required: extra.requiredInput || [], properties: {} },
    outputSchema: extra.outputSchema || { required: ['summary'], properties: { summary: { type: 'string' } } },
    permissions,
    status, // implemented | registered | planned | unavailable
    requiresModel: !!extra.requiresModel,
    executionMetadata: { owner: 'platform-core', stage: extra.stage || 4, ...(extra.executionMetadata||{}) },
    ...extra,
  };
}

function noResearchEngineResult(objective) {
  return {
    ok: false,
    error: 'RESEARCH_PROVIDER_UNAVAILABLE',
    summary: `Research not executed: no research provider/engine configured for objective "${String(objective||'').slice(0,120)}".`,
    findings: [], suppliers: [], opportunities: [], risks: [], recommendations: [],
    evidenceRegister: [], sources: [],
    confidence: { level: 'none', score: 0, reasons: ['research_provider_unavailable'] },
    limitations: ['No research provider configured.', 'No live retrieval performed.', 'No sources were fetched.'],
  };
}

function evidenceFromSources(sources=[]) {
  return sources.map(s => ({ sourceId: s.sourceId, url: s.url, title: s.title, publisher: s.publisher, publishedDate: s.publishedDate, retrievedAt: s.retrievedAt, verificationStatus: s.verificationStatus, reliability: s.reliability }));
}

function claim(text, sourceIds=[], type='source_reported') { return { text, sourceIds, type, verified: sourceIds.length > 0 }; }

// Executable demo agent (deterministic, no model). Reads context (discovery/bi/growth) only.
const businessAnalyticsAgent = base(
  'business-analytics-agent',
  'Business Analytics Agent',
  'Analyzes company BI/discovery/growth context and returns structured performance insights. Read-only, tenant-scoped.',
  [CAPABILITY.ANALYSIS, CAPABILITY.RECOMMENDATION],
  [PERMISSION.READ_ONLY, PERMISSION.DATA_ANALYSIS],
  'implemented',
  {
    requiredInput: ['question'],
    optionalInput: ['metrics'],
    inputSchema: {
      required: ['question'],
      properties: { question: { type: 'string' }, metrics: { type: 'array' } },
    },
    outputSchema: {
      required: ['summary', 'insights', 'evidence', 'confidence', 'limitations', 'recommendedActions'],
      properties: { summary: { type: 'string' }, insights: { type: 'array' }, evidence: { type: 'array' }, confidence: { type: 'number' }, limitations: { type: 'array' }, recommendedActions: { type: 'array' } },
    },
    async execute({ input, context }) {
      const bi = (context && context.bi && context.bi.verified) ? context.bi.verified : null;
      const disc = (context && context.discovery && context.discovery.verified) ? context.discovery.verified : null;
      const kpis = (bi && bi.performance && Array.isArray(bi.performance.kpis)) ? bi.performance.kpis : [];
      const getKpi = (name) => kpis.find(k => k.name === name);
      const revenue = getKpi('totalRevenue'); const margin = getKpi('grossMargin'); const avgTxn = getKpi('averageTransactionValue');
      const evidence = []; const insights = [];
      if (revenue) { evidence.push({ metric: 'totalRevenue', grossSales: revenue.grossSales, netSales: revenue.netSales, vatTotal: revenue.vatTotal }); insights.push(`Gross sales: ${revenue.grossSales ?? 'N/A'}; net sales: ${revenue.netSales ?? 'N/A'}; VAT: ${revenue.vatTotal ?? 'N/A'}.`); }
      if (margin) { evidence.push({ metric: 'grossMargin', value: margin.value, grossProfit: margin.grossProfit }); insights.push(margin.value === null ? 'Gross margin unavailable (missing cost/revenue base).' : `Gross margin: ${margin.value}% (gross profit ${margin.grossProfit}).`); }
      if (avgTxn) { evidence.push({ metric: 'averageTransactionValue', value: avgTxn.value }); insights.push(`Average transaction value: ${avgTxn.value}.`); }
      if (disc && disc.businessModel) { evidence.push({ metric: 'businessModel', businessModelId: disc.businessModel.businessModelId || disc.businessModel.primaryModel, confidence: disc.businessModel.confidence }); }
      if (disc && disc.industry) { evidence.push({ metric: 'industry', industryId: disc.industry.industryId || disc.industry.primary, confidence: disc.industry.confidence }); }
      const limitations = [];
      if (!bi) limitations.push('BI context missing; financial insights limited.');
      if (!disc) limitations.push('Discovery context missing; classification context limited.');
      if (kpis.length === 0) limitations.push('No KPIs available in BI context.');
      const confidence = Math.max(0.2, Math.min(0.9, 0.4 + (evidence.length * 0.1)));
      return { summary: `Deterministic analytics summary for tenant ${context.tenant.companyId}: ${insights.length} insight(s) generated for question "${String(input.question).slice(0,120)}".`, insights, evidence, confidence, limitations, recommendedActions: margin && typeof margin.value === 'number' && margin.value < 20 ? ['Review pricing/COGS to improve gross margin.', 'Validate expense and cost records for completeness.'] : ['Monitor KPIs trend and validate missing data before major decisions.'] };
    },
  }
);

const marketResearchAgent = base('market-research-agent','Market Research Agent','Researches markets, competitors, customers, pricing, and opportunities using configured research providers. Returns evidence-backed structured findings; no fabricated citations.',[CAPABILITY.RESEARCH,CAPABILITY.ANALYSIS],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.2.0', stage:7,
  requiredInput:['objective'],
  optionalInput:['industry','businessModel','geographicScope','targetMarket','competitors','researchQuestions','maxSources','privacy','page'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, industry:{type:'string'}, businessModel:{type:'string'}, geographicScope:{type:'string'}, targetMarket:{type:'string'}, competitors:{type:'array'}, researchQuestions:{type:'array'}, maxSources:{type:'number'}, privacy:{type:'string'}, page:{type:'number'} } },
  outputSchema:{ required:['summary','industryOverview','competitorLandscape','customerIntelligence','pricingIntelligence','opportunities','risks','recommendations','evidenceRegister','limitations','confidence'], properties:{ summary:{type:'string'}, industryOverview:{type:'object'}, competitorLandscape:{type:'array'}, customerIntelligence:{type:'object'}, pricingIntelligence:{type:'object'}, opportunities:{type:'array'}, risks:{type:'array'}, recommendations:{type:'array'}, evidenceRegister:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'}, findings:{type:'array'} } },
  async execute({ input, context, deps, request }) {
    const researchEngine = (deps && deps.researchEngine) || (request && request.researchEngine) || null;
    const objective = String(input.objective||'').trim();
    if (!researchEngine) return { ...noResearchEngineResult(objective), industryOverview:{}, competitorLandscape:[], customerIntelligence:{}, pricingIntelligence:{}, opportunities:[], risks:[], recommendations:[] };
    const maxSources = Math.min(10, Number(input.maxSources||5));
    const scope = input.geographicScope || (context.company && context.company.location) || null;
    const query = [objective, input.industry, input.businessModel, scope, 'competitor business'].filter(Boolean).join(' ');
    const searchRes = await researchEngine.search({ objective, query, industry:input.industry, businessModel:input.businessModel, geographicScope:scope, targetMarket:input.targetMarket, maxSources, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only', page: input.page || 1 }, {});
    if (!searchRes.ok) {
      return { ok:false, error:searchRes.error.code, summary:`Market research unavailable: ${searchRes.error.code}`, industryOverview:{ status:'unavailable' }, competitorLandscape:[], customerIntelligence:{ status:'unavailable' }, pricingIntelligence:{ status:'unavailable' }, opportunities:[], risks:[{type:'research_unavailable', detail:searchRes.error.message}], recommendations:['Configure a permitted research provider and retry.'], evidenceRegister:[], findings:[], limitations:[searchRes.error.message,'No live retrieval performed.'], confidence:{level:'none',score:0,reasons:[searchRes.error.code]} };
    }
    const sources = searchRes.sources || [];
    const enriched = [];
    for (const s of sources.slice(0, Math.min(5, maxSources))) {
      if (s.url) {
        const fetched = await researchEngine.fetchSource(s.url, { objective, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only' });
        enriched.push(fetched.ok ? fetched.source : { ...s, verificationStatus: s.verificationStatus || 'discovered', fetchError: fetched.error ? fetched.error.message : 'fetch failed' });
      } else { enriched.push(s); }
    }
    const allSources = enriched.length ? enriched : sources;
    const evidenceRegister = evidenceFromSources(allSources);
    const sourceIds = evidenceRegister.map(s=>s.sourceId);
    const classify = (s) => (researchEngine.classifyBusiness ? researchEngine.classifyBusiness({ title:s.title, url:s.url, snippet:s.snippet, extractedContent:s.relevantExtractedContent, publisher:s.publisher, objective, isCompetitorHint:true }) : { roles:['unknown'], primaryRole:'unknown', uncertain:true, confidence:'low', evidence:[], notes:['classification unavailable'] });
    const competitorLandscape = allSources.slice(0,8).map(s => {
      const cls = classify(s);
      return {
        name: s.title || s.publisher || 'Unknown source', url: s.url || null, sourceIds:[s.sourceId],
        observedOffering: s.relevantExtractedContent ? String(s.relevantExtractedContent).slice(0,280) : (s.snippet ? String(s.snippet).slice(0,280) : null),
        pricing: 'unknown', location: scope || 'unknown', businessClassification: cls,
        whyRelevant: `Discovered via live search for "${objective}"${scope?` in/around ${scope}`:''}; public source indicates related products/market. Relevance requires human confirmation.`,
        verificationStatus: s.verificationStatus === 'fetched' ? 'PARTIALLY_VERIFIED' : 'UNVERIFIED',
        notes: 'Competitor/market signal derived only from retrieved public source content; verify before business decision.'
      };
    });
    const findings = allSources.slice(0,8).map(s => {
      const cls = classify(s);
      const extracted = s.relevantExtractedContent ? String(s.relevantExtractedContent).slice(0,300) : (s.snippet ? String(s.snippet).slice(0,300) : null);
      return (researchEngine.buildFinding ? researchEngine.buildFinding({ finding: `Public source found: ${s.title || s.url || 'unknown'} (${cls.primaryRole || 'unknown role'}).`, source: s, extractedEvidence: extracted, verificationStatus: s.verificationStatus === 'fetched' ? 'PARTIALLY_VERIFIED' : 'UNVERIFIED', confidence: s.verificationStatus === 'fetched' ? 'low' : 'very_low', limitations: ['Only publicly accessible content used.','Role/pricing/claims require manual verification.'] }) : { finding: s.title || s.url, sourceTitle: s.title||null, sourceUrl: s.url||null, publisher: s.publisher||null, retrievalDate: s.retrievedAt||null, extractedEvidence: extracted, verificationStatus: s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', confidence:'low', limitations:['Manual verification required.'] });
    });
    const opportunities = allSources.length ? [{ name:'Evidence-backed opportunity review', description:'Review retrieved market sources for underserved segments, pricing gaps, and differentiation.', supportingSourceIds: sourceIds, assumptions:['Sources are relevant to target market.'], risks:['Source may be incomplete or not geographically specific.'], confidence: allSources.length >= 2 ? 'medium' : 'low' }] : [];
    const limitations = [
      'Automated research uses only retrieved public sources; no private/paywalled/logged-in content.',
      'No market-share or financial claims invented.',
      scope ? `Geographic scope limited to provided context: ${scope}.` : 'Geographic scope not specified; relevance may be limited.',
      allSources.length === 0 ? 'No sources retrieved.' : 'Findings require human verification before decisions.'
    ];
    return {
      summary: `Market research completed for "${objective}" with ${allSources.length} source(s) retrieved. Evidence is source-attributed; unverified claims are marked.`,
      industryOverview: { objective, industry: input.industry || null, businessModel: input.businessModel || null, geographicScope: scope, sourceIds, status: allSources.length ? 'evidence_collected' : 'no_evidence' },
      competitorLandscape,
      customerIntelligence: { status: allSources.length ? 'signals_collected' : 'unavailable', demandSignals: [], complaints: [], motivations: [], note: 'Public online signals are not statistically representative unless supported by representative data.' , sourceIds },
      pricingIntelligence: { status: 'limited', observations: [], note: 'No prices invented. Include currency/location/date/product comparability before using any observed price.', sourceIds: [] },
      opportunities,
      risks: [{ type:'evidence_limit', detail:'Public web evidence may be incomplete, biased, or outdated.', sourceIds }],
      recommendations: ['Manually verify top sources.', 'Collect local pricing with currency/date/product specs.', 'Validate opportunities with real customer data.'],
      evidenceRegister,
      findings,
      limitations,
      confidence: researchEngine.assessConfidence ? researchEngine.assessConfidence(allSources, { missingCritical: !scope }) : { level: allSources.length ? 'low':'none', score: allSources.length?0.3:0, reasons:['basic'] }
    };
  }
});

const supplierIntelligenceAgent = base('supplier-intelligence-agent','Supplier Intelligence Agent','Discovers and compares suppliers using configured research providers. Returns evidence-backed shortlist; no verification/fraud claims without evidence.',[CAPABILITY.RESEARCH,CAPABILITY.ANALYSIS,CAPABILITY.RECOMMENDATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.2.0', stage:7,
  requiredInput:['objective'],
  optionalInput:['productRequirements','industry','geographicScope','deliveryLocation','budgetRange','minOrderQuantity','qualityRequirements','maxSources','privacy','page'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, productRequirements:{type:'string'}, industry:{type:'string'}, geographicScope:{type:'string'}, deliveryLocation:{type:'string'}, budgetRange:{type:'string'}, minOrderQuantity:{type:'string'}, qualityRequirements:{type:'string'}, maxSources:{type:'number'}, privacy:{type:'string'}, page:{type:'number'} } },
  outputSchema:{ required:['summary','supplierDiscoveryResults','supplierComparison','pricingComparison','riskAssessment','rankedShortlist','missingInformation','recommendations','evidenceRegister','limitations','confidence'], properties:{ summary:{type:'string'}, supplierDiscoveryResults:{type:'array'}, supplierComparison:{type:'array'}, pricingComparison:{type:'array'}, riskAssessment:{type:'array'}, rankedShortlist:{type:'array'}, missingInformation:{type:'array'}, recommendations:{type:'array'}, evidenceRegister:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'}, findings:{type:'array'} } },
  async execute({ input, context, deps, request }) {
    const researchEngine = (deps && deps.researchEngine) || (request && request.researchEngine) || null;
    const objective = String(input.objective||'').trim();
    if (!researchEngine) return { ...noResearchEngineResult(objective), supplierDiscoveryResults:[], supplierComparison:[], pricingComparison:[], riskAssessment:[], rankedShortlist:[], missingInformation:['Research engine unavailable'], recommendations:['Configure research provider.'] };
    const maxSources = Math.min(10, Number(input.maxSources||5));
    const scope = input.geographicScope || input.deliveryLocation || null;
    const query = [objective, input.productRequirements, input.industry, 'manufacturer wholesaler distributor supplier', scope].filter(Boolean).join(' ');
    const searchRes = await researchEngine.search({ objective, query, industry:input.industry, geographicScope:scope, maxSources, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only', page: input.page || 1 }, {});
    if (!searchRes.ok) {
      return { ok:false, error:searchRes.error.code, summary:`Supplier research unavailable: ${searchRes.error.code}`, supplierDiscoveryResults:[], supplierComparison:[], pricingComparison:[], riskAssessment:[], rankedShortlist:[], missingInformation:['Research provider unavailable'], recommendations:['Configure a permitted research provider and retry.'], evidenceRegister:[], findings:[], limitations:[searchRes.error.message,'No live retrieval performed.'], confidence:{level:'none',score:0,reasons:[searchRes.error.code]} };
    }
    const sources = searchRes.sources || [];
    const enriched = [];
    for (const s of sources.slice(0, Math.min(5, maxSources))) {
      if (s.url) {
        const fetched = await researchEngine.fetchSource(s.url, { objective, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only' });
        enriched.push(fetched.ok ? fetched.source : { ...s, verificationStatus: s.verificationStatus || 'discovered', fetchError: fetched.error ? fetched.error.message : 'fetch failed' });
      } else enriched.push(s);
    }
    const allSources = enriched.length ? enriched : sources;
    const evidenceRegister = evidenceFromSources(allSources);
    const classify = (s) => (researchEngine.classifyBusiness ? researchEngine.classifyBusiness({ title:s.title, url:s.url, snippet:s.snippet, extractedContent:s.relevantExtractedContent, publisher:s.publisher, objective, isPartnerHint:true }) : { roles:['unknown'], primaryRole:'unknown', uncertain:true, confidence:'low', evidence:[], notes:['classification unavailable'] });
    const profiles = allSources.map((s, i) => {
      const cls = classify(s);
      const missing = [];
      if (!s.url) missing.push('official_website');
      if (!s.publisher) missing.push('publisher_identity');
      missing.push('certifications_not_verified','pricing_not_verified','delivery_terms_not_verified','payment_terms_not_verified');
      const riskIndicators = [];
      if (s.verificationStatus !== 'fetched') riskIndicators.push('content_not_fetched');
      if (!s.publishedDate) riskIndicators.push('no_publication_date');
      if (cls.roles.includes('marketplace')) riskIndicators.push('may_be_marketplace_not_direct_supplier');
      if (cls.uncertain) riskIndicators.push('business_role_uncertain');
      const roleScore = (cls.roles.includes('manufacturer')||cls.roles.includes('wholesaler')||cls.roles.includes('distributor')) ? 0.15 : 0;
      return {
        supplierId: `supplier_${i+1}`, name: s.title || s.publisher || `Candidate ${i+1}`, officialWebsite: s.url || null,
        location: scope || 'unknown', contactChannels: [], productsServices: input.productRequirements || objective,
        supplierCategory: cls.primaryRole || 'unverified_candidate',
        businessClassification: cls,
        evidenceSourceIds: [s.sourceId],
        suitabilityScore: Math.round((((s.reliability && s.reliability.score) || 0.3) + roleScore) * 100),
        advantages: ['Public source found', ...(cls.roles.includes('manufacturer')?['Manufacturer signal from evidence']:[]), ...(cls.roles.includes('wholesaler')?['Wholesaler signal from evidence']:[])],
        disadvantages: ['Not independently verified', ...(cls.uncertain?['Role uncertain']:[])],
        missingInformation: missing, riskIndicators,
        confidence: (s.reliability && s.reliability.score) >= 0.6 ? 'medium' : 'low'
      };
    });
    const rankedShortlist = [...profiles].sort((a,b)=>b.suitabilityScore-a.suitabilityScore).map((p, idx) => ({ rank: idx+1, ...p, recommendedVerificationSteps: ['Verify legal business identity', 'Confirm contact details on official website', 'Request quotation and terms in writing', 'Verify certifications with issuer', 'Start with small test order'] }));
    const findings = allSources.map(s => {
      const cls = classify(s);
      const extracted = s.relevantExtractedContent ? String(s.relevantExtractedContent).slice(0,300) : (s.snippet ? String(s.snippet).slice(0,300) : null);
      return (researchEngine.buildFinding ? researchEngine.buildFinding({ finding: `Supplier/market candidate found: ${s.title || s.url || 'unknown'} (${cls.primaryRole || 'unknown role'}).`, source: s, extractedEvidence: extracted, verificationStatus: s.verificationStatus === 'fetched' ? 'PARTIALLY_VERIFIED' : 'UNVERIFIED', confidence: s.verificationStatus === 'fetched' ? 'low' : 'very_low', limitations: ['Candidate not verified.','Contact/pricing/certifications require direct confirmation.'] }) : { finding: s.title||s.url, sourceTitle:s.title||null, sourceUrl:s.url||null, publisher:s.publisher||null, retrievalDate:s.retrievedAt||null, extractedEvidence: extracted, verificationStatus:s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', confidence:'low', limitations:['Manual verification required.'] });
    });
    return {
      summary: `Supplier intelligence completed for "${objective}" with ${allSources.length} source(s) retrieved. Candidates are unverified leads, not verified suppliers.`,
      supplierDiscoveryResults: profiles,
      supplierComparison: profiles.map(p => ({ supplierId:p.supplierId, name:p.name, role:p.supplierCategory, suitabilityScore:p.suitabilityScore, evidenceCompleteness:p.evidenceSourceIds.length, riskIndicatorCount:p.riskIndicators.length })),
      pricingComparison: [],
      riskAssessment: profiles.map(p => ({ supplierId:p.supplierId, name:p.name, indicators:p.riskIndicators, note:'Indicators are warning signals only, not proof of fraud.' })),
      rankedShortlist,
      missingInformation: ['Independent verification not performed', 'Pricing/MOQ/delivery/payment terms require direct confirmation'],
      recommendations: ['Verify top candidates before contact or purchase.', 'Do not send payments based on search results alone.'],
      evidenceRegister,
      findings,
      limitations: ['No automatic supplier contact.', 'No supplier marked verified from web presence alone.', allSources.length===0?'No sources retrieved.':'Public sources may be incomplete.'],
      confidence: researchEngine.assessConfidence ? researchEngine.assessConfidence(allSources, { missingCritical: true }) : { level:'low', score:0.3, reasons:['basic'] }
    };
  }
});

const partnershipOutreachAgent = base('partnership-outreach-agent','Partnership and Outreach Agent','Identifies partners and drafts outreach plans. Actions require approval. (Registered; execution planned.)',[CAPABILITY.RESEARCH,CAPABILITY.COMMUNICATION,CAPABILITY.PLANNING],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS,PERMISSION.EXTERNAL_TOOL,PERMISSION.ACTION_REQUIRES_APPROVAL],'registered',{requiredInput:['objective'],inputSchema:{required:['objective'],properties:{objective:{type:'string'},target:{type:'string'}}},outputSchema:{required:['summary','outreachPlan','confidence','limitations'],properties:{summary:{type:'string'},outreachPlan:{type:'array'}}}});
const marketingAgent = base('marketing-agent','Marketing Agent','Plans campaigns and messaging based on business context. (Registered; execution planned.)',[CAPABILITY.PLANNING,CAPABILITY.RECOMMENDATION,CAPABILITY.COMMUNICATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS,PERMISSION.ACTION_REQUIRES_APPROVAL],'registered',{requiredInput:['objective'],inputSchema:{required:['objective'],properties:{objective:{type:'string'},channel:{type:'string'}}},outputSchema:{required:['summary','campaignPlan','confidence','limitations'],properties:{summary:{type:'string'},campaignPlan:{type:'array'}}}});
const customerEngagementAgent = base('customer-engagement-agent','Customer Engagement Agent','Designs retention/engagement actions from customer signals. (Registered; execution planned.)',[CAPABILITY.ANALYSIS,CAPABILITY.RECOMMENDATION,CAPABILITY.COMMUNICATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS,PERMISSION.ACTION_REQUIRES_APPROVAL],'registered',{requiredInput:['objective'],inputSchema:{required:['objective'],properties:{objective:{type:'string'},segment:{type:'string'}}},outputSchema:{required:['summary','engagementPlan','confidence','limitations'],properties:{summary:{type:'string'},engagementPlan:{type:'array'}}}});
const salesOrderAgent = base('sales-order-management-agent','Sales and Order Management Agent','Supports sales/order workflow analysis and actions. Sensitive actions require approval. (Registered; execution planned.)',[CAPABILITY.ANALYSIS,CAPABILITY.OPERATIONS,CAPABILITY.RECOMMENDATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS,PERMISSION.ACTION_REQUIRES_APPROVAL],'registered',{requiredInput:['objective'],inputSchema:{required:['objective'],properties:{objective:{type:'string'},orderId:{type:'string'}}},outputSchema:{required:['summary','actions','confidence','limitations'],properties:{summary:{type:'string'},actions:{type:'array'}}}});
const inventoryProcurementAgent = base('inventory-procurement-agent','Inventory and Procurement Agent','Analyzes inventory/procurement signals and proposes reorder actions. (Registered; execution planned.)',[CAPABILITY.ANALYSIS,CAPABILITY.OPERATIONS,CAPABILITY.RECOMMENDATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS,PERMISSION.ACTION_REQUIRES_APPROVAL],'registered',{requiredInput:['objective'],inputSchema:{required:['objective'],properties:{objective:{type:'string'},sku:{type:'string'}}},outputSchema:{required:['summary','procurementPlan','confidence','limitations'],properties:{summary:{type:'string'},procurementPlan:{type:'array'}}}});
const documentIntelligenceAgent = base('document-intelligence-agent','Document Intelligence Agent','Extracts and summarizes business documents with tenant isolation. (Registered; execution planned.)',[CAPABILITY.DOCUMENT,CAPABILITY.ANALYSIS],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'registered',{requiredInput:['objective'],inputSchema:{required:['objective'],properties:{objective:{type:'string'},documentType:{type:'string'}}},outputSchema:{required:['summary','extractions','confidence','limitations'],properties:{summary:{type:'string'},extractions:{type:'array'}}}});

const SPECIALIST_AGENT_DEFINITIONS = [
  marketResearchAgent,
  supplierIntelligenceAgent,
  partnershipOutreachAgent,
  marketingAgent,
  customerEngagementAgent,
  salesOrderAgent,
  inventoryProcurementAgent,
  businessAnalyticsAgent,
  documentIntelligenceAgent,
];

function registerSpecialistAgents(registry) {
  const results = [];
  for (const def of SPECIALIST_AGENT_DEFINITIONS) results.push({ id: def.id, ...registry.register(def) });
  return results;
}

const SpecialistAgents = { SPECIALIST_AGENT_DEFINITIONS, registerSpecialistAgents, businessAnalyticsAgent, marketResearchAgent, supplierIntelligenceAgent };
if (typeof module !== 'undefined' && module.exports) module.exports = SpecialistAgents;
if (typeof window !== 'undefined') window.SpecialistAgents = SpecialistAgents;
