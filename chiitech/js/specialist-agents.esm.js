/**
 * Specialist Agent definitions (Stage 4 + Stage 7 upgrades)
 * ---------------------------------------------------------
 * 9 initial agent definitions registered. Executable now: business-analytics,
 * market-research, supplier-intelligence. Others remain registered/planned.
 * No ChiiTech frontend/routes/DB/auth globals. No provider lock-in.
 */
import * as AgentFrameworkImport from './agent-framework.esm.js';
const AgentFramework = AgentFrameworkImport;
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

function rec({title,businessProblem,supportingEvidence,whyRelevant,suggestedActions=[],requiredResources=[],expectedOutcome,risksAndUncertainties=[],successMeasure,priority,confidence}){
  return {
    title: String(title||'').trim(),
    businessProblem: String(businessProblem||'').trim(),
    supportingEvidence: String(supportingEvidence||'').trim(),
    whyRelevant: String(whyRelevant||'').trim(),
    suggestedActions: (Array.isArray(suggestedActions)?suggestedActions:[suggestedActions]).map(x=>String(x).trim()).filter(Boolean),
    requiredResources: (Array.isArray(requiredResources)?requiredResources:[requiredResources]).map(x=>String(x).trim()).filter(Boolean),
    expectedOutcome: String(expectedOutcome||'Not estimable from current data.').trim(),
    risksAndUncertainties: (Array.isArray(risksAndUncertainties)?risksAndUncertainties:[risksAndUncertainties]).map(x=>String(x).trim()).filter(Boolean),
    successMeasure: String(successMeasure||'').trim(),
    ...(priority?{priority}:{}),
    ...(typeof confidence==='number'?{confidence}:{})
  };
}
function asFinding(text, evidence, kind='observed_fact'){ return { type:kind, summary:String(text||'').trim(), evidence: evidence||undefined }; }


// Executable demo agent (deterministic, no model). Reads context (discovery/bi/growth) only.
const businessAnalyticsAgent = base(
  'business-analytics-agent',
  'Business Analytics Agent',
  'Analyzes company BI/discovery/growth context and supplied operational data; returns evidence-based metrics, problem detection, and prioritized recommendations. Read-only, tenant-scoped.',
  [CAPABILITY.ANALYSIS, CAPABILITY.RECOMMENDATION],
  [PERMISSION.READ_ONLY, PERMISSION.DATA_ANALYSIS],
  'implemented',
  {
    version:'1.1.0', stage:10,
    requiredInput: ['question'],
    optionalInput: ['metrics','sales','inventory','marketing','procurement','customers','campaigns'],
    inputSchema: {
      required: ['question'],
      properties: { question: { type: 'string' }, metrics: { type: 'array' }, sales:{type:'array'}, inventory:{type:'array'}, marketing:{type:'object'}, procurement:{type:'object'}, customers:{type:'array'}, campaigns:{type:'array'} },
    },
    outputSchema: {
      required: ['summary', 'insights', 'evidence', 'confidence', 'limitations', 'recommendedActions'],
      properties: { summary: { type: 'string' }, insights: { type: 'array' }, evidence: { type: 'array' }, confidence: { type: 'number' }, limitations: { type: 'array' }, recommendedActions: { type: 'array' }, metrics:{type:'array'}, problemDetection:{type:'array'}, crossFunctionalAnalysis:{type:'object'}, growthRecommendations:{type:'array'} },
    },
    async execute({ input, context, deps }) {
      const bi = (context && context.bi && context.bi.verified) ? context.bi.verified : ((context && context.businessIntelligence && context.businessIntelligence.verified) ? context.businessIntelligence.verified : null);
      const disc = (context && context.discovery && context.discovery.verified) ? context.discovery.verified : null;
      const gs = (context && context.growthStrategy && (context.growthStrategy.verified || context.growthStrategy.recommendedStrategies)) ? (context.growthStrategy.verified || context.growthStrategy) : null;
      const kpis = (bi && bi.performance && Array.isArray(bi.performance.kpis)) ? bi.performance.kpis : [];
      const getKpi = (name) => kpis.find(k => k.name === name);
      const revenue = getKpi('totalRevenue'); const margin = getKpi('grossMargin'); const avgTxn = getKpi('averageTransactionValue');
      const evidence = []; const insights = [];
      if (revenue) { evidence.push({ metric: 'totalRevenue', grossSales: revenue.grossSales, netSales: revenue.netSales, vatTotal: revenue.vatTotal }); insights.push(`Gross sales: ${revenue.grossSales ?? 'N/A'}; net sales: ${revenue.netSales ?? 'N/A'}; VAT: ${revenue.vatTotal ?? 'N/A'}.`); }
      if (margin) { evidence.push({ metric: 'grossMargin', value: margin.value, grossProfit: margin.grossProfit }); insights.push(margin.value === null ? 'Gross margin unavailable (missing cost/revenue base).' : `Gross margin: ${margin.value}% (gross profit ${margin.grossProfit}).`); }
      if (avgTxn) { evidence.push({ metric: 'averageTransactionValue', value: avgTxn.value }); insights.push(`Average transaction value: ${avgTxn.value}.`); }
      if (disc && disc.businessModel) { evidence.push({ metric: 'businessModel', businessModelId: disc.businessModel.businessModelId || disc.businessModel.primaryModel, confidence: disc.businessModel.confidence }); }
      if (disc && disc.industry) { evidence.push({ metric: 'industry', industryId: disc.industry.industryId || disc.industry.primary, confidence: disc.industry.confidence }); }

      const sales = asArr(input.sales);
      const inventory = asArr(input.inventory);
      const customers = asArr(input.customers);
      const campaigns = asArr(input.campaigns).length ? asArr(input.campaigns) : (input.marketing ? asArr(input.marketing.campaigns) : []);
      const procurement = (input.procurement && typeof input.procurement==='object') ? input.procurement : {};

      const metric = (name, formula, requiredInputs, result, dataCoverage, limitations, evidenceRef=[]) => ({ name, formula, requiredInputs, result, dataCoverage, limitations, evidence: evidenceRef, status: result===null || result===undefined ? 'unavailable' : 'calculated' });
      const metrics = [];
      // revenue/sales growth
      const salesTotals = sales.map(s=>num(s.total ?? s.amount ?? s.revenue)).filter(v=>v!=null);
      const revGrowth = (salesTotals.length>=2 && salesTotals[0]!==0) ? ((salesTotals[salesTotals.length-1]-salesTotals[0])/Math.abs(salesTotals[0]))*100 : null;
      metrics.push(metric('revenueGrowth','((latest_period_sales - earliest_period_sales) / abs(earliest_period_sales)) * 100',['sales[].total/amount/revenue (>=2 periods)'], round2(revGrowth), {available:salesTotals.length, required:2}, salesTotals.length<2?['Need at least 2 sales periods/records.']:[]));
      metrics.push(metric('salesGrowth','same as revenueGrowth for supplied sales totals',['sales[].total/amount/revenue (>=2 periods)'], round2(revGrowth), {available:salesTotals.length, required:2}, salesTotals.length<2?['Need at least 2 sales periods/records.']:[]));
      const aov = salesTotals.length ? (salesTotals.reduce((a,b)=>a+b,0)/salesTotals.length) : (avgTxn ? num(avgTxn.value) : null);
      metrics.push(metric('averageOrderValue','sum(order_totals)/count(orders)',['sales[].total or BI averageTransactionValue'], round2(aov), {available:salesTotals.length || (avgTxn?1:0), required:1}, (!salesTotals.length && !avgTxn)?['No sales totals or BI AOV.']:[]));
      const conv = (input.conversions!=null && input.leads!=null) ? pct(num(input.conversions), num(input.leads)) : (input.marketing && input.marketing.conversions!=null && input.marketing.leads!=null ? pct(num(input.marketing.conversions), num(input.marketing.leads)) : null);
      metrics.push(metric('conversionRate','(conversions / leads) * 100',['conversions','leads'], round2(conv), {available:(input.conversions!=null&&input.leads!=null)?2:0, required:2}, conv==null?['Conversions and leads not supplied.']:[]));
      const repeatRate = customers.length ? pct(customers.filter(c=> (num(c.visits)||num(c.ordersCount)||0) > 1).length, customers.length) : null;
      metrics.push(metric('repeatPurchaseRate','(customers_with_>1_purchase / total_customers) * 100',['customers[].visits/ordersCount'], round2(repeatRate), {available:customers.length, required:1}, customers.length?[]:['No customer records supplied.']));
      const retained = (input.customersAtStart!=null && input.customersAtEnd!=null && input.newCustomers!=null) ? pct((num(input.customersAtEnd)-num(input.newCustomers)), num(input.customersAtStart)) : null;
      metrics.push(metric('customerRetentionRate','((customers_at_end-new_customers)/customers_at_start)*100',['customersAtStart','customersAtEnd','newCustomers'], round2(retained), {available:[input.customersAtStart,input.customersAtEnd,input.newCustomers].filter(v=>v!=null).length, required:3}, retained==null?['Retention inputs not supplied.']:[]));
      const inventoryTurns = (input.cogs!=null && input.averageInventoryValue!=null && num(input.averageInventoryValue)!==0) ? (num(input.cogs)/num(input.averageInventoryValue)) : null;
      metrics.push(metric('inventoryTurnover','cogs / average_inventory_value',['cogs','averageInventoryValue'], round2(inventoryTurns), {available:[input.cogs,input.averageInventoryValue].filter(v=>v!=null).length, required:2}, inventoryTurns==null?['COGS or average inventory value not supplied.']:[]));
      const stockoutRate = inventory.length ? pct(inventory.filter(i=> (num(i.currentStock ?? i.stock) ?? 0) <= 0).length, inventory.length) : null;
      metrics.push(metric('stockoutRate','(out_of_stock_items / total_inventory_items) * 100',['inventory[].currentStock/stock'], round2(stockoutRate), {available:inventory.length, required:1}, inventory.length?[]:['No inventory records supplied.']));
      const grossMarginMetric = margin && margin.value!=null ? num(margin.value) : ((input.revenue!=null && input.cogs!=null && num(input.revenue)!==0) ? ((num(input.revenue)-num(input.cogs))/num(input.revenue))*100 : null);
      metrics.push(metric('grossProfitMargin','((revenue-cogs)/revenue)*100',['revenue/netSales','cogs/grossProfit'], round2(grossMarginMetric), {available:(grossMarginMetric!=null)?1:0, required:2}, grossMarginMetric==null?['Revenue/COGS missing.']:[] , margin? [{source:'bi.grossMargin', value: margin.value}] : []));
      const procurementCost = (procurement.totalCost!=null) ? num(procurement.totalCost) : (asArr(procurement.items).length ? asArr(procurement.items).reduce((s,x)=>s+(num(x.totalCost)||((num(x.unitCost)||0)*(num(x.quantity)||0))),0) : null);
      metrics.push(metric('procurementCosts','sum(procurement item costs)',['procurement.totalCost or procurement.items[]'], round2(procurementCost), {available: procurementCost!=null?1:0, required:1}, procurementCost==null?['Procurement cost inputs not supplied.']:[]));
      const marketingSpend = campaigns.reduce((s,c)=>s+(num(c.spend ?? c.cost)||0),0);
      const marketingRevenue = campaigns.reduce((s,c)=>s+(num(c.revenue ?? c.attributedRevenue)||0),0);
      const marketingRoi = (campaigns.length && marketingSpend>0) ? ((marketingRevenue-marketingSpend)/marketingSpend)*100 : null;
      metrics.push(metric('marketingROI','((attributed_revenue-marketing_spend)/marketing_spend)*100',['campaigns[].spend/cost','campaigns[].revenue/attributedRevenue'], round2(marketingRoi), {available:campaigns.length, required:2}, marketingRoi==null?['Campaign spend/revenue not supplied.']:[]));
      const cacSpend = (input.marketingSpend!=null) ? num(input.marketingSpend) : (campaigns.length?marketingSpend:null);
      const newCustomers = (input.newCustomers!=null) ? num(input.newCustomers) : null;
      const cac = (cacSpend!=null && newCustomers!=null && newCustomers>0) ? (cacSpend/newCustomers) : null;
      metrics.push(metric('customerAcquisitionCost','marketing_spend / new_customers',['marketingSpend','newCustomers'], round2(cac), {available:[cacSpend,newCustomers].filter(v=>v!=null).length, required:2}, cac==null?['Marketing spend or new customers not supplied.']:[]));
      const supplierPerf = asArr(procurement.supplierPerformance);
      const supplierOnTime = supplierPerf.length ? pct(supplierPerf.filter(s=>num(s.onTimeRate)>=90 || s.onTime===true).length, supplierPerf.length) : null;
      metrics.push(metric('supplierPerformanceOnTimeRate','(suppliers_meeting_on_time_threshold / suppliers_evaluated)*100',['procurement.supplierPerformance[]'], round2(supplierOnTime), {available:supplierPerf.length, required:1}, supplierPerf.length?[]:['Supplier performance records not supplied.']));

      const problems = [];
      if (typeof revGrowth==='number' && revGrowth < 0) problems.push({ issue:'declining_sales', severity:'high', evidence:[{metric:'revenueGrowth', value:revGrowth}], explanation:'Sales/revenue trend is negative across supplied records.' });
      if (typeof retained==='number' && retained < 60) problems.push({ issue:'low_customer_retention', severity:'high', evidence:[{metric:'customerRetentionRate', value:retained}], explanation:'Retention is below 60% based on supplied customer counts.' });
      if (inventory.length && inventory.some(i=> (num(i.currentStock ?? i.stock)||0) > (num(i.maxStockLevel)||Infinity) && num(i.maxStockLevel)!=null)) problems.push({ issue:'excessive_inventory', severity:'medium', evidence:[{metric:'stockoutRate', value:stockoutRate}], explanation:'Some items exceed max stock level.' });
      if (typeof stockoutRate==='number' && stockoutRate > 20) problems.push({ issue:'frequent_stock_shortages', severity:'high', evidence:[{metric:'stockoutRate', value:stockoutRate}], explanation:'More than 20% of tracked items are out of stock.' });
      if (typeof procurementCost==='number' && typeof (revenue?.netSales ?? revenue?.grossSales) === 'number' && procurementCost > (num(revenue.netSales ?? revenue.grossSales)||0)) problems.push({ issue:'high_procurement_costs', severity:'medium', evidence:[{metric:'procurementCosts', value:procurementCost}], explanation:'Procurement costs exceed recorded sales in supplied data.' });
      if (typeof marketingRoi==='number' && marketingRoi < 0) problems.push({ issue:'poor_campaign_performance', severity:'medium', evidence:[{metric:'marketingROI', value:marketingRoi}], explanation:'Marketing ROI is negative from supplied campaign data.' });
      if (supplierPerf.length){ const topShare = null; const names = supplierPerf.map(s=>s.supplierId||s.name).filter(Boolean); const counts={}; names.forEach(n=>counts[n]=(counts[n]||0)+1); const max = Math.max(0,...Object.values(counts)); if (names.length>=3 && max/names.length > 0.6) problems.push({issue:'supplier_concentration', severity:'medium', evidence:[{metric:'supplierPerformanceOnTimeRate', value:supplierOnTime}], explanation:'A single supplier dominates supplied supplier records (>60%).'}); }
      if (typeof grossMarginMetric==='number' && grossMarginMetric < 20) problems.push({ issue:'low_margin', severity:'medium', evidence:[{metric:'grossProfitMargin', value:grossMarginMetric}], explanation:'Gross margin is below 20%.' });

      const growthRecommendations = [];
      const lowStock = inventory.filter(i=>{ const c=num(i.currentStock ?? i.stock); const r=num(i.reorderLevel ?? i.minimumStockLevel ?? i.minStockLevel); return c!=null && r!=null && c<=r; }).length;
      const overStock = inventory.filter(i=>{ const c=num(i.currentStock ?? i.stock); const m=num(i.maxStockLevel); return c!=null && m!=null && c>m; }).length;
      if (lowStock>0 && (typeof revGrowth!=='number' || revGrowth>=0)) growthRecommendations.push({ action:'replenishment_recommendation', priority:'high', confidence:0.7, reason:'Low inventory exists with non-declining or unknown demand; restock to avoid lost sales.', evidence:[{lowStockItems:lowStock, revenueGrowth:revGrowth}] });
      if (overStock>0 && (typeof revGrowth==='number' && revGrowth < 0)) growthRecommendations.push({ action:'stock_reduction_strategy', priority:'high', confidence:0.72, reason:'High inventory combined with declining sales increases holding risk.', evidence:[{overStockItems:overStock, revenueGrowth:revGrowth}] });
      if (typeof retained==='number' && retained < 60) growthRecommendations.push({ action:'customer_engagement_strategy', priority:'high', confidence:0.75, reason:'Low retention indicates need for follow-up/retention campaigns.', evidence:[{customerRetentionRate:retained}] });
      if (typeof marketingRoi==='number' && marketingRoi < 0) growthRecommendations.push({ action:'marketing_optimisation', priority:'medium', confidence:0.68, reason:'Negative marketing ROI suggests targeting/offer/channel review.', evidence:[{marketingROI:marketingRoi}] });
      if (problems.some(p=>p.issue==='supplier_concentration')) growthRecommendations.push({ action:'supplier_diversification', priority:'medium', confidence:0.66, reason:'Supplier concentration increases disruption risk.', evidence:[{supplierRecords:supplierPerf.length}] });
      if (lowStock>0 && typeof stockoutRate==='number' && stockoutRate>20) growthRecommendations.push({ action:'procurement_and_partnership_opportunities', priority:'high', confidence:0.7, reason:'Frequent shortages suggest need for faster replenishment and alternative suppliers/partners.', evidence:[{stockoutRate, lowStockItems:lowStock}] });
      if (gs && asArr(gs.recommendedStrategies).length) growthRecommendations.push({ action:'review_growth_strategy_engine_recommendations', priority:'medium', confidence:0.6, reason:'Existing Growth Strategy Engine recommendations are available for alignment.', evidence:[{strategyCount:asArr(gs.recommendedStrategies).length}] });
      growthRecommendations.sort((a,b)=> (b.priority==='high'?2:1)-(a.priority==='high'?2:1) || (b.confidence||0)-(a.confidence||0));

      const limitations = [];
      if (!bi) limitations.push('BI context missing; financial insights limited.');
      if (!disc) limitations.push('Discovery context missing; classification context limited.');
      if (kpis.length === 0) limitations.push('No KPIs available in BI context.');
      if (!sales.length) limitations.push('No sales records supplied for trend analysis.');
      if (!inventory.length) limitations.push('No inventory records supplied.');
      if (!campaigns.length) limitations.push('No campaign records supplied for marketing ROI.');
      const coverageCount = metrics.filter(m=>m.status==='calculated').length;
      const confidence = Math.max(0.2, Math.min(0.95, 0.35 + (coverageCount * 0.04) + (evidence.length * 0.03)));
      return { summary: `Deterministic analytics summary for tenant ${context.tenant.companyId}: ${coverageCount} metric(s) calculated, ${problems.length} issue(s) detected for "${String(input.question).slice(0,120)}".`, insights, evidence, confidence, limitations, recommendedActions: growthRecommendations.length ? growthRecommendations.map(r=>r.action.replace(/_/g,' ')) : (margin && typeof margin.value === 'number' && margin.value < 20 ? ['Review pricing/COGS to improve gross margin.', 'Validate expense and cost records for completeness.'] : ['Monitor KPIs trend and validate missing data before major decisions.']), metrics, problemDetection: problems, crossFunctionalAnalysis:{ sales:{count:sales.length, revenueGrowth:round2(revGrowth)}, inventory:{count:inventory.length, stockoutRate:round2(stockoutRate), lowStock, overStock}, marketing:{campaignCount:campaigns.length, marketingROI:round2(marketingRoi)}, procurement:{supplierRecords:supplierPerf.length, procurementCosts:round2(procurementCost)}, customers:{count:customers.length, repeatPurchaseRate:round2(repeatRate), retentionRate:round2(retained)} }, growthRecommendations };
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
    const evidenceSummary = allSources.length ? `${allSources.length} public source(s) retrieved (${allSources.filter(s=>s.verificationStatus==='fetched').length} fetched).` : 'No public sources retrieved.';
    const recommendations = [
      rec({ title: 'Verify top market sources before acting', businessProblem: `Market decision for "${objective}" is based on limited public evidence.`, supportingEvidence: evidenceSummary, whyRelevant: 'Unverified public sources can be outdated or irrelevant to the target market.', suggestedActions: ['Open the top evidence sources and confirm they match your industry/location.', 'Discard sources that are not direct competitors or relevant market signals.'], requiredResources: ['Staff time (15-30 min)', 'Source links in evidence register'], expectedOutcome: 'A confirmed shortlist of relevant market signals.', risksAndUncertainties: ['Public web evidence may be incomplete or biased.'], successMeasure: 'At least 2 sources verified as relevant with notes recorded.', priority: 'high', confidence: allSources.length ? 0.6 : 0.2 }),
      rec({ title: 'Collect local pricing evidence (currency/date/product)', businessProblem: 'Pricing intelligence is limited; no prices were invented.', supportingEvidence: `Pricing observations: 0 (no comparable verified prices). Scope: ${scope || 'not specified'}.`, whyRelevant: 'Pricing decisions without local comparable prices risk under/over-pricing.', suggestedActions: ['Collect 3-5 competitor prices with currency, date, product spec, and location.', 'Record them in a simple sheet and re-run analysis.'], requiredResources: ['Market visit/calls', 'Spreadsheet or notes'], expectedOutcome: 'Comparable price range grounded in real local evidence.', risksAndUncertainties: ['Prices vary by spec, location, and date.'], successMeasure: '3+ comparable price points captured with dates and currency.', priority: 'medium', confidence: 0.5 }),
      rec({ title: 'Validate opportunity with real customer data', businessProblem: 'Customer demand signals are not statistically representative.', supportingEvidence: evidenceSummary + ' No internal customer survey/sales-segment evidence provided.', whyRelevant: 'Prevents investing in an opportunity not supported by actual customers.', suggestedActions: ['Ask 5-10 existing/prospective customers about the need and price sensitivity.', 'Compare responses with sales records after 2-4 weeks.'], requiredResources: ['Customer contact list', 'Simple survey/script'], expectedOutcome: 'Evidence-backed go/no-go decision for the opportunity.', risksAndUncertainties: ['Small sample may not represent the full market.'], successMeasure: 'At least 5 customer responses recorded and linked to a decision.', priority: 'medium', confidence: 0.4 })
    ];
    const assumptions = ['Retrieved public sources are relevant to the stated objective and scope.', 'No private/paywalled data was used.'];
    const unknowns = [scope ? null : 'Geographic scope not specified.', 'Competitor pricing (no verified comparable prices).', 'Actual customer demand/segments (no representative survey data).', 'Market size/share (not calculated; no reliable data provided).'].filter(Boolean);
    return {
      summary: `Market research completed for "${objective}" with ${allSources.length} source(s) retrieved. Evidence is source-attributed; unverified claims are marked.`,
      industryOverview: { objective, industry: input.industry || null, businessModel: input.businessModel || null, geographicScope: scope, sourceIds, status: allSources.length ? 'evidence_collected' : 'no_evidence' },
      competitorLandscape,
      customerIntelligence: { status: allSources.length ? 'signals_collected' : 'unavailable', demandSignals: [], complaints: [], motivations: [], note: 'Public online signals are not statistically representative unless supported by representative data.' , sourceIds },
      pricingIntelligence: { status: 'limited', observations: [], note: 'No prices invented. Include currency/location/date/product comparability before using any observed price.', sourceIds: [] },
      opportunities,
      risks: [{ type:'evidence_limit', detail:'Public web evidence may be incomplete, biased, or outdated.', sourceIds }],
      recommendations,
      evidenceRegister,
      findings,
      assumptions,
      unknowns,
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
      recommendations: [
        rec({ title:'Verify top supplier candidates before contact or purchase', businessProblem:`Supplier options for "${objective}" are based on public evidence only.`, supportingEvidence:`${allSources.length} source(s) retrieved; ${rankedShortlist.length} candidate(s) shortlisted.`, whyRelevant:'Prevents fraud, wrong fit, or bad pricing decisions.', suggestedActions:['Verify identity, registration, and official contacts.', 'Request written quotation with currency/date/spec/MOQ/delivery terms.', 'Confirm delivery location and after-sales terms.'], requiredResources:['Phone/email', 'Supplier checklist'], expectedOutcome:'Verified shortlist safe for human outreach.', risksAndUncertainties:['Public listings may be inaccurate or fraudulent.','Prices/availability may have changed.'], successMeasure:'At least 1 supplier verified with a written quotation.', priority:'high', confidence: allSources.length?0.6:0.2 }),
        rec({ title:'Do not commit payment from search results alone', businessProblem:'Search results do not prove legitimacy, stock, or final price.', supportingEvidence:'No independent verification performed by system.', whyRelevant:'Protects business from procurement/payment risk.', suggestedActions:['Use human approval before any purchase.', 'Start with small test order after verification.'], requiredResources:['Approval owner', 'Procurement policy'], expectedOutcome:'Reduced procurement/payment risk.', risksAndUncertainties:['Supplier may fail delivery or quality checks.'], successMeasure:'Zero unverified supplier payments.', priority:'high', confidence:0.8 })
      ],
      assumptions: ['Retrieved sources may represent supplier candidates but are not verified.', 'No prices were invented.'],
      unknowns: [scope ? null : 'Delivery/geographic scope not specified.', 'Verified pricing, MOQ, lead time, and availability.', 'Supplier legitimacy/registration.'].filter(Boolean),
      evidenceRegister,
      findings,
      limitations: ['No automatic supplier contact.', 'No supplier marked verified from web presence alone.', allSources.length===0?'No sources retrieved.':'Public sources may be incomplete.'],
      confidence: researchEngine.assessConfidence ? researchEngine.assessConfidence(allSources, { missingCritical: true }) : { level:'low', score:0.3, reasons:['basic'] }
    };
  }
});


function uid(prefix='id'){ return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`; }
function asArr(v){ return Array.isArray(v)?v:[]; }
function pickCompany(context,input){ const c=(context&&context.company)||{}; return { name: input.businessName||c.name||null, industry: input.industry||c.industry||null, businessModel: input.businessModel||c.businessModel||null, location: input.geographicScope||c.location||null, products: input.products||c.products||c.productsSold||[], targetCustomers: input.targetCustomers||c.targetCustomers||[] }; }

const partnershipOutreachAgent = base('partnership-outreach-agent','Partnership and Outreach Agent','Discovers partnership opportunities, analyzes fit, drafts outreach for human review, and tracks opportunities via injected store. No automatic external communication.',[CAPABILITY.RESEARCH,CAPABILITY.COMMUNICATION,CAPABILITY.PLANNING,CAPABILITY.ANALYSIS],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.0.0', stage:8,
  requiredInput:['objective'],
  optionalInput:['industry','businessModel','geographicScope','products','targetCustomers','partnershipType','maxSources','privacy','opportunityStore','createRecord','approvalStatus'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, industry:{type:'string'}, businessModel:{type:'string'}, geographicScope:{type:'string'}, products:{type:'array'}, targetCustomers:{type:'array'}, partnershipType:{type:'string'}, maxSources:{type:'number'}, privacy:{type:'string'}, createRecord:{type:'boolean'}, approvalStatus:{type:'string'} } },
  outputSchema:{ required:['summary','partnerDiscoveryResults','suitabilityAssessments','recommendations','outreachDrafts','opportunityRecords','evidenceRegister','limitations','confidence'], properties:{ summary:{type:'string'}, partnerDiscoveryResults:{type:'array'}, suitabilityAssessments:{type:'array'}, recommendations:{type:'array'}, outreachDrafts:{type:'array'}, opportunityRecords:{type:'array'}, evidenceRegister:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'} } },
  async execute({ input, context, deps, request }){
    const researchEngine = (deps && deps.researchEngine) || (request && request.researchEngine) || null;
    const store = (deps && deps.opportunityStore) || input.opportunityStore || null;
    const objective = String(input.objective||'').trim();
    const company = pickCompany(context,input);
    const maxSources = Math.min(10, Number(input.maxSources||5));
    const scope = company.location || null;
    let sources=[]; let searchError=null;
    if (researchEngine) {
      const query = [objective, company.industry, (company.products||[]).slice(0,4).join(' '), input.partnershipType, scope, 'partner distributor reseller wholesaler manufacturer association'].filter(Boolean).join(' ');
      const searchRes = await researchEngine.search({ objective, query, industry:company.industry, geographicScope:scope, maxSources, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only', page:1 }, {});
      if (searchRes.ok) {
        for (const s of (searchRes.sources||[]).slice(0, Math.min(5,maxSources))) {
          if (s.url) { const f = await researchEngine.fetchSource(s.url, { objective, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only' }); sources.push(f.ok?f.source:{...s, verificationStatus:s.verificationStatus||'discovered', fetchError:f.error?f.error.message:'fetch failed'}); }
          else sources.push(s);
        }
      } else { searchError = searchRes.error; }
    }
    const evidenceRegister = evidenceFromSources(sources);
    const classify = (s)=> researchEngine && researchEngine.classifyBusiness ? researchEngine.classifyBusiness({title:s.title,url:s.url,snippet:s.snippet,extractedContent:s.relevantExtractedContent,publisher:s.publisher,objective,isPartnerHint:true}) : {roles:['unknown'],primaryRole:'unknown',uncertain:true,confidence:'low',evidence:[],notes:['classification unavailable']};
    const partnerDiscoveryResults = sources.map((s,i)=>{
      const cls = classify(s);
      return { partnerId:`partner_${i+1}`, name:s.title||s.publisher||`Candidate ${i+1}`, website:s.url||null, location: scope||'unknown', businessClassification:cls, partnershipTypeCandidates: [input.partnershipType || (cls.roles.includes('distributor')?'distribution':cls.roles.includes('manufacturer')?'manufacturing_supply':cls.roles.includes('wholesaler')?'wholesale_supply':'strategic_partner')], evidenceSourceIds:[s.sourceId], verificationStatus: s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED' };
    });
    const suitabilityAssessments = partnerDiscoveryResults.map(p=>{
      const rel = (p.businessClassification.roles||[]).some(r=>['manufacturer','wholesaler','distributor','retailer','service_provider','potential_business_partner'].includes(r));
      const geo = scope ? 'unknown_match' : 'unknown';
      const score = Math.max(0, Math.min(100, (p.verificationStatus==='PARTIALLY_VERIFIED'?55:35) + (rel?15:0)));
      return { partnerId:p.partnerId, name:p.name, suitabilityScore:score, industryCompatibility:{status:'unknown', note:'Based on public evidence only; confirm industry fit directly.'}, productServiceCompatibility:{status: rel?'possible':'unknown', note:'Inferred from public role signals; no claim of actual fit.'}, geographicRelevance:{status:geo, note: scope?`Target scope ${scope}; partner location not independently verified.`:'No geographic scope provided.'}, customerOverlap:{status:'unknown', note:'No verified customer data.'}, complementaryCapabilities:{status:rel?'possible':'unknown', note:'Needs direct confirmation.'}, potentialMutualBenefits:['Possible market/access or supply complement - hypothesis only, not verified.'], risks:['No evidence of partner interest.','Public information may be incomplete or outdated.','Role/identity not independently verified.'], evidenceSourceIds:p.evidenceSourceIds, confidence: p.verificationStatus==='PARTIALLY_VERIFIED'?'low':'very_low' };
    });
    const recommendations = suitabilityAssessments.map(a=>({ partnerId:a.partnerId, name:a.name, recommendedPartnershipType: (partnerDiscoveryResults.find(p=>p.partnerId===a.partnerId)||{}).partnershipTypeCandidates?.[0] || 'strategic_partner', reason:'Selected from public evidence signals; not a verified fit.', potentialMutualBenefits:a.potentialMutualBenefits, suggestedCollaborationModel:'Start with introductory conversation and small pilot after verification.', risks:a.risks, recommendedNextSteps:['Verify identity and official contacts.','Confirm business fit and interest directly.','Prepare human-reviewed outreach.'], approvalRequiredForOutreach:true }));
    const outreachDrafts = partnerDiscoveryResults.slice(0,3).map(p=>({ partnerId:p.partnerId, name:p.name, status:'draft_for_human_review', approvalRequired:true, sendStatus:'NOT_SENT', proposalDraft:`Subject: Partnership exploration with ${company.name||'our business'}\n\nHello ${p.name||'team'},\n\nWe are ${company.name||'a business'} (${company.industry||'our industry'}) operating in ${scope||'our market'}. Based on publicly available information, we believe there may be a potential ${ (p.partnershipTypeCandidates||[])[0] || 'partnership'} fit.\n\nWe would value a brief conversation to confirm whether collaboration could be mutually useful. This message is a draft and should be reviewed/approved before sending.\n\nRegards,\n${company.name||'[Your business name]'}`, introductionMessageDraft:`Hi ${p.name||'there'} — ${company.name||'our business'} is exploring possible ${ (p.partnershipTypeCandidates||[])[0]||'partnership'} opportunities. Would you be open to a short introductory call? (Draft, not sent.)`, emailDraft:`Subject: Introductory partnership discussion\n\nDear ${p.name||'team'},\n\nI’m reaching out from ${company.name||'our business'}. After reviewing publicly available information, we think there may be a complementary fit. If appropriate, may we schedule a short call to explore this?\n\nBest regards,\n${company.name||'[Name]'}`, followUpDraft:`Hello ${p.name||'team'}, following up on my earlier draft message regarding a possible partnership discussion. Please ignore if not relevant. (Draft, not sent.)`, meetingRequestDraft:`Proposed meeting: 15-20 minute introductory call to confirm fit, scope, and next steps. No commitment implied.` }));
    const opportunityRecords = partnerDiscoveryResults.map((p,i)=>{ const a=suitabilityAssessments[i]; return { opportunityId: uid('opp'), businessPartnerDetails:{ name:p.name, website:p.website, location:p.location, classification:p.businessClassification }, partnershipType:(p.partnershipTypeCandidates||[])[0]||'strategic_partner', suitabilityAssessment:{ score:a.suitabilityScore, confidence:a.confidence }, evidence: (p.evidenceSourceIds||[]).map(id=>({sourceId:id})), status:'identified', recommendedNextAction:'Human review and verify before outreach', approvalStatus: input.approvalStatus || 'pending_human_approval', createdAt: new Date().toISOString(), tenantId: context.tenant.companyId }; });
    let stored = null;
    if (store && typeof store.saveMany === 'function' && input.createRecord === true) {
      try { stored = await store.saveMany(opportunityRecords, { tenantId: context.tenant.companyId }); } catch(e) { stored = { ok:false, error:String(e&&e.message||e) }; }
    } else if (store && typeof store.save === 'function' && input.createRecord === true) {
      stored = []; for (const rec of opportunityRecords) { try { stored.push(await store.save(rec, { tenantId: context.tenant.companyId })); } catch(e) { stored.push({ok:false,error:String(e&&e.message||e)}); } }
    }
    const limitations = ['No automatic outreach/messages sent.','No claim of partner interest without evidence.','Public evidence may be incomplete; identity/fit/contact require verification.', ...(searchError?[`Research provider error: ${searchError.code||searchError.message}`]:[]), ...(!researchEngine?['Research engine unavailable; no live discovery performed.']:[]) ];
    const findings = sources.map(s=> researchEngine && researchEngine.buildFinding ? researchEngine.buildFinding({ finding:`Potential partner candidate: ${s.title||s.url||'unknown'}.`, source:s, extractedEvidence: s.relevantExtractedContent?String(s.relevantExtractedContent).slice(0,300):(s.snippet||null), verificationStatus: s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', confidence: s.verificationStatus==='fetched'?'low':'very_low', limitations:['Candidate not verified; no confirmed partner interest.'] }) : { finding:s.title||s.url, sourceTitle:s.title||null, sourceUrl:s.url||null, publisher:s.publisher||null, retrievalDate:s.retrievedAt||null, extractedEvidence:(s.relevantExtractedContent||s.snippet||'').slice(0,300), verificationStatus:s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', confidence:'low', limitations:['Manual verification required.'] });
    return {
      summary: `Partnership analysis completed for "${objective}". ${partnerDiscoveryResults.length} candidate(s) discovered from ${sources.length} source(s). No outreach sent; drafts require human review/approval.`,
      partnerDiscoveryResults, suitabilityAssessments, recommendations, outreachDrafts, opportunityRecords,
      storageResult: stored,
      evidenceRegister, findings, limitations,
      confidence: researchEngine && researchEngine.assessConfidence ? researchEngine.assessConfidence(sources,{missingCritical:true}) : {level:'low',score:0.2,reasons:['no_research_engine_or_limited_evidence']}
    };
  }
});

const marketingAgent = base('marketing-agent','Marketing Agent','Researches market/audience, produces evidence-aware marketing strategy, campaign plans, and content drafts. No automatic publishing or ad spend.',[CAPABILITY.PLANNING,CAPABILITY.RECOMMENDATION,CAPABILITY.COMMUNICATION,CAPABILITY.RESEARCH,CAPABILITY.ANALYSIS],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.0.0', stage:8,
  requiredInput:['objective'],
  optionalInput:['industry','businessModel','geographicScope','products','targetCustomers','budget','campaignData','maxSources','privacy'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, industry:{type:'string'}, businessModel:{type:'string'}, geographicScope:{type:'string'}, products:{type:'array'}, targetCustomers:{type:'array'}, budget:{type:'object'}, campaignData:{type:'object'}, maxSources:{type:'number'}, privacy:{type:'string'} } },
  outputSchema:{ required:['summary','audienceAnalysis','marketingStrategy','campaignPlans','contentDrafts','performanceAnalysis','evidenceRegister','limitations','confidence'], properties:{ summary:{type:'string'}, audienceAnalysis:{type:'object'}, marketingStrategy:{type:'object'}, campaignPlans:{type:'array'}, contentDrafts:{type:'object'}, performanceAnalysis:{type:'object'}, evidenceRegister:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'} } },
  async execute({ input, context, deps, request }){
    const researchEngine = (deps && deps.researchEngine) || (request && request.researchEngine) || null;
    const objective = String(input.objective||'').trim();
    const company = pickCompany(context,input);
    const maxSources = Math.min(10, Number(input.maxSources||4));
    const scope = company.location || null;
    let sources=[]; let searchError=null;
    if (researchEngine) {
      const query = [objective, company.industry, (company.products||[]).slice(0,4).join(' '), scope, 'market customers competitors'].filter(Boolean).join(' ');
      const searchRes = await researchEngine.search({ objective, query, industry:company.industry, geographicScope:scope, maxSources, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only', page:1 }, {});
      if (searchRes.ok) {
        for (const s of (searchRes.sources||[]).slice(0, Math.min(4,maxSources))) {
          if (s.url) { const f = await researchEngine.fetchSource(s.url, { objective, tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only' }); sources.push(f.ok?f.source:{...s, verificationStatus:s.verificationStatus||'discovered', fetchError:f.error?f.error.message:'fetch failed'}); }
          else sources.push(s);
        }
      } else { searchError = searchRes.error; }
    }
    const evidenceRegister = evidenceFromSources(sources);
    const sourceIds = evidenceRegister.map(s=>s.sourceId);
    const hasBiz = !!(company.industry || (company.products||[]).length || scope);
    const audienceAnalysis = {
      potentialCustomerSegments: [
        { segment:'Primary local buyers', characteristics: (company.targetCustomers&&company.targetCustomers.length)?company.targetCustomers:['Customers near the business location with need for the product/service'], evidenceStatus: (company.targetCustomers&&company.targetCustomers.length)?'provided_by_business':'assumption', sourceIds:[] },
        { segment:'Value/price-sensitive buyers', characteristics:['Compare options before buying','Respond to clear pricing/offers'], evidenceStatus:'assumption', sourceIds:[] }
      ],
      customerNeedsAndProblems: [ {need:`Reliable access to ${(company.products||[]).slice(0,3).join(', ')||'offered products/services'}`, evidenceStatus:'inferred_from_business_profile'}, {need:'Trustworthy seller and clear offer', evidenceStatus:'general_assumption'} ],
      buyingMotivations: ['Convenience','Price/value clarity','Trust/quality signals','Proximity or delivery'],
      geographicAudienceOpportunities: scope ? [{location:scope, opportunity:'Focus initial campaigns on local audience before broad expansion', evidenceStatus:'inferred_from_business_profile'}] : [{location:'unspecified', opportunity:'Define target geography before paid promotion', evidenceStatus:'missing_data'}],
      limitations:['Segments are starting hypotheses unless backed by customer/market data.']
    };
    const marketingStrategy = {
      marketingObjectives: [`Increase qualified leads/customers for ${company.name||'the business'}`, 'Improve local awareness in target market', 'Build repeat purchase/retention'],
      positioningRecommendation: `Position ${company.name||'the business'} as a reliable ${company.industry||'local'} option for ${(company.products||[]).slice(0,3).join(', ')||'its target customers'}${scope?` in ${scope}`:''}.`,
      valuePropositions: [ `Relevant offer: ${(company.products||[]).slice(0,3).join(', ')||'products/services matched to customer need'}`, 'Clear communication and trustworthy service', 'Local market relevance' ],
      marketingChannelRecommendations: [ {channel:'WhatsApp/phone', why:'Direct local conversations and follow-up', fit:'small/local business'}, {channel:'Instagram/Facebook', why:'Visual promotion and local discovery', fit:'retail/food/services'}, {channel:'Google Business/Profile/Maps', why:'Local intent capture', fit:'local services/retail'} ],
      customerAcquisitionStrategies: ['Publish clear product/service offers with CTA','Use local-targeted posts/ads (if approved/budgeted)','Ask satisfied customers for referrals/reviews'],
      retentionStrategies: ['Follow up after purchase/service','Offer repeat-customer incentives','Collect feedback and resolve complaints quickly'],
      campaignRecommendations: ['Local awareness + offer campaign','Customer testimonial/review drive','Repeat-customer promotion']
    };
    const budget = input.budget || {};
    const campaignPlans = [{
      campaignName:`${company.name||'Business'} Local Awareness Starter`,
      objective: objective || 'Increase local awareness and inquiries',
      targetAudience: audienceAnalysis.potentialCustomerSegments[0],
      marketingChannels:['Instagram/Facebook','WhatsApp'],
      coreMessage:`Get ${(company.products||[])[0]||'quality products/services'} from ${company.name||'us'}${scope?` in ${scope}`:''}.`,
      contentRequirements:['Product/service photos','Clear offer','Contact/CTA','Business location/hours'],
      campaignDuration:'14 days (suggested pilot)',
      recommendedActivities:['Publish 3-5 posts','Share customer proof/testimonials if available','Respond to inquiries quickly','Track leads manually'],
      suggestedBudgetRange: budget.range || (budget.amount ? String(budget.amount) : 'Not enough budget data; start with organic posts or a small test budget only if approved.'),
      expectedKPIs:['Reach','Impressions','Engagement','Inquiries','Conversions'],
      measurementApproach:'Track baseline metrics before campaign; record inquiries/conversions manually or via analytics tools.',
      risksAndAssumptions:['No guaranteed results or ROI.','Performance depends on offer, creative, audience, and execution.','Assumes business can fulfill demand.']
    }];
    const contentDrafts = {
      socialMediaPosts: [
        `Looking for ${(company.products||[])[0]||'a reliable option'}${scope?` in ${scope}`:''}? ${company.name||'We'} has you covered. Message us today. #${(company.industry||'business').replace(/[^a-z0-9]+/ig,'')}`,
        `Quality ${(company.products||[]).slice(0,2).join(' & ')||'products/services'} from ${company.name||'our business'}. DM/WhatsApp us to order or learn more.`
      ],
      advertisingCopy: `Need ${(company.products||[])[0]||'this service'}${scope?` in ${scope}`:''}? Choose ${company.name||'our business'} for reliable service and clear value. Contact us today.`,
      productPromotionalDescription: `${company.name||'Our business'} offers ${(company.products||[]).slice(0,4).join(', ')||'quality products/services'} for ${ (company.targetCustomers||[])[0] || 'customers'}${scope?` in ${scope}`:''}.`,
      emailMarketingDraft: `Subject: Discover ${company.name||'our latest offer'}\n\nHello,\n\nWe’re offering ${(company.products||[]).slice(0,2).join(', ')||'great products/services'}${scope?` for customers in ${scope}`:''}. Reply to this email or contact us to learn more.\n\nThanks,\n${company.name||'Team'}`,
      campaignHeadlines: [`${company.name||'Your local choice'}${scope?` in ${scope}`:''}`, `Better ${(company.products||[])[0]||'service'}, made simple`],
      callsToAction: ['Message us today','Book now','Order now','Learn more'],
      contentCalendar: [ {day:'Day 1', content:'Intro offer post'}, {day:'Day 3', content:'Product/service highlight'}, {day:'Day 7', content:'Testimonial/social proof (if available)'}, {day:'Day 10', content:'FAQ/objection handling'}, {day:'Day 14', content:'Last-call CTA'} ]
    };
    const cd = input.campaignData;
    let performanceAnalysis;
    if (cd && typeof cd === 'object' && Object.keys(cd).length > 0) {
      const reach = Number(cd.reach); const impressions = Number(cd.impressions); const engagement = Number(cd.engagement); const clicks = Number(cd.clicks); const conversions = Number(cd.conversions); const spend = Number(cd.spend ?? cd.cost); const revenue = Number(cd.revenue);
      const ctr = (Number.isFinite(clicks) && Number.isFinite(impressions) && impressions>0) ? (clicks/impressions)*100 : null;
      const cpc = (Number.isFinite(spend) && Number.isFinite(clicks) && clicks>0) ? (spend/clicks) : null;
      const cpa = (Number.isFinite(spend) && Number.isFinite(conversions) && conversions>0) ? (spend/conversions) : null;
      const roas = (Number.isFinite(revenue) && Number.isFinite(spend) && spend>0) ? (revenue/spend) : null;
      performanceAnalysis = { status:'actual_data_analyzed', providedData: cd, metrics:{ reach:Number.isFinite(reach)?reach:null, impressions:Number.isFinite(impressions)?impressions:null, engagement:Number.isFinite(engagement)?engagement:null, clicks:Number.isFinite(clicks)?clicks:null, conversions:Number.isFinite(conversions)?conversions:null, spend:Number.isFinite(spend)?spend:null, revenue:Number.isFinite(revenue)?revenue:null, ctr, cpc, cpa, roas }, notes:['Metrics computed only from supplied data; missing metrics are null.','No fabricated campaign results.'] };
    } else {
      performanceAnalysis = { status:'no_actual_campaign_data', message:'No actual campaign data supplied. Use this measurement framework; do not assume campaign ran.', measurementFramework:{ baseline:['record current inquiries/sales before campaign'], track:['reach','impressions','engagement','clicks','inquiries','conversions','spend','revenue'], formulas:{ ctr:'clicks / impressions * 100', cpa:'spend / conversions', roas:'revenue / spend' }, reviewCadence:'weekly during campaign, full review at end' } };
    }
    const limitations = ['No automatic publishing, ad spend, or external messaging.','No guaranteed results or ROI.', ...(!hasBiz?['Business profile incomplete; strategy is generic and should be refined.']:[]), ...(searchError?[`Research provider error: ${searchError.code||searchError.message}`]:[]), ...(!researchEngine?['Research engine unavailable; no live market web research performed.']:[]), ...(sources.length===0?'No live web sources retrieved.':[]) ].filter(Boolean);
    const findings = sources.map(s=> researchEngine && researchEngine.buildFinding ? researchEngine.buildFinding({ finding:`Market/competitor source: ${s.title||s.url||'unknown'}.`, source:s, extractedEvidence: s.relevantExtractedContent?String(s.relevantExtractedContent).slice(0,300):(s.snippet||null), verificationStatus: s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', confidence:'low', limitations:['Public source only; verify before decisions.'] }) : { finding:s.title||s.url, sourceTitle:s.title||null, sourceUrl:s.url||null, publisher:s.publisher||null, retrievalDate:s.retrievedAt||null, extractedEvidence:(s.relevantExtractedContent||s.snippet||'').slice(0,300), verificationStatus:s.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', confidence:'low', limitations:['Manual verification required.'] });
    return {
      summary: `Marketing plan prepared for "${objective}" (${company.name||'business'}${scope?`, ${scope}`:''}). ${sources.length} source(s) used. Drafts/plans only; no publishing or spend performed.`,
      audienceAnalysis, marketingStrategy, campaignPlans, contentDrafts, performanceAnalysis,
      evidenceRegister, findings, limitations,
      confidence: researchEngine && researchEngine.assessConfidence ? researchEngine.assessConfidence(sources,{missingCritical: !hasBiz}) : {level: hasBiz?'low':'very_low', score: hasBiz?0.3:0.15, reasons:['deterministic_plan','limited_evidence']}
    };
  }
});

function normStr(v){ return String(v==null?'':v).trim(); }
function lower(v){ return normStr(v).toLowerCase(); }
function num(v){ const n=Number(v); return Number.isFinite(n)?n:null; }
function avg(arr){ const n=arr.filter(x=>Number.isFinite(x)); return n.length? n.reduce((a,b)=>a+b,0)/n.length : null; }
function pct(n,d){ return (Number.isFinite(n)&&Number.isFinite(d)&&d!==0)? (n/d)*100 : null; }
function round2(v){ return Number.isFinite(v)? Math.round(v*100)/100 : null; }

function createInMemoryEngagementStore(){
  const rows={ interactions:[], followUps:[] };
  const checkTenant=(tenantId,record)=>{ if(!tenantId) throw new Error('tenantId required'); if(record && record.tenantId && String(record.tenantId)!==String(tenantId)) throw new Error('tenant_mismatch'); };
  return {
    async saveInteraction(record,{tenantId}={}){ checkTenant(tenantId,record); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.interactionId) row.interactionId=uid('int'); if(rows.interactions.some(r=>r.interactionId===row.interactionId && r.tenantId===row.tenantId)) throw new Error('duplicate_interaction'); rows.interactions.push(row); return {ok:true, record:{...row}}; },
    async listInteractions({tenantId, customerRef}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.interactions.filter(r=>r.tenantId===String(tenantId) && (!customerRef || r.customerRef===customerRef)).map(r=>({...r})); },
    async saveFollowUp(record,{tenantId}={}){ checkTenant(tenantId,record); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.followUpId) row.followUpId=uid('fup'); rows.followUps.push(row); return {ok:true, record:{...row}}; },
    async listFollowUps({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.followUps.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); }
  };
}

function createInMemorySalesStore(){
  const rows={ leads:[], opportunities:[], followUps:[] };
  const checkTenant=(tenantId,record)=>{ if(!tenantId) throw new Error('tenantId required'); if(record && record.tenantId && String(record.tenantId)!==String(tenantId)) throw new Error('tenant_mismatch'); };
  const stages=['New lead','Contact pending','Contacted','Interested','Negotiation','Converted','Lost'];
  return {
    stages: stages.slice(),
    async saveLead(record,{tenantId}={}){ checkTenant(tenantId,record); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.leadId) row.leadId=uid('lead'); if(rows.leads.some(r=>r.leadId===row.leadId && r.tenantId===row.tenantId)) throw new Error('duplicate_lead'); row.pipelineStage = row.pipelineStage || 'New lead'; rows.leads.push(row); return {ok:true, record:{...row}}; },
    async updateLeadStage(leadId, newStage,{tenantId, approved=false, evidence=null}={}){ if(!tenantId) throw new Error('tenantId required'); if(!approved) throw new Error('approval_required'); if(!stages.includes(newStage)) throw new Error('invalid_stage'); const row=rows.leads.find(r=>r.leadId===leadId && r.tenantId===String(tenantId)); if(!row) throw new Error('not_found'); row.pipelineStage=newStage; row.stageHistory = asArr(row.stageHistory).concat([{to:newStage,at:new Date().toISOString(),evidence:evidence||null,approved:true}]); row.updatedAt=new Date().toISOString(); return {ok:true, record:{...row}}; },
    async listLeads({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.leads.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); },
    async saveOpportunity(record,{tenantId}={}){ checkTenant(tenantId,record); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.opportunityId) row.opportunityId=uid('sopp'); rows.opportunities.push(row); return {ok:true, record:{...row}}; },
    async listOpportunities({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.opportunities.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); },
    async saveFollowUp(record,{tenantId}={}){ checkTenant(tenantId,record); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.followUpId) row.followUpId=uid('sfup'); rows.followUps.push(row); return {ok:true, record:{...row}}; },
    async listFollowUps({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.followUps.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); }
  };
}

function classifyEnquiry(text){
  const t=lower(text);
  let category='general_enquiry'; let intent='information'; let urgency='normal'; let priority='medium';
  if(/complain|bad|angry|refund|wrong|broken|late|delay|missing|not working|terrible/.test(t)) { category='complaint'; intent='resolve_issue'; priority='high'; }
  else if(/order|delivery|tracking|ship|dispatch/.test(t)) { category='order_related'; intent='order_status_or_issue'; }
  else if(/price|cost|how much|quote/.test(t)) { category='product_question'; intent='pricing_information'; }
  else if(/available|stock|have|sell|offer|service/.test(t)) { category='product_or_service_question'; intent='availability_or_fit'; }
  else if(/thank|great|appreciate/.test(t)) { category='feedback_positive'; intent='acknowledgement'; priority='low'; }
  else if(/feedback|suggest/.test(t)) { category='feedback'; intent='feedback'; priority='low'; }
  if(/urgent|asap|now|immediately|today|angry|legal/.test(t)) { urgency='high'; priority='high'; }
  if(category==='complaint') { urgency = /urgent|asap|now|immediately/.test(t)?'high':'medium'; }
  const requiresHuman = category==='complaint' || /refund|cancel|payment|legal|chargeback/.test(t);
  return { category, intent, urgency, priority, requiresHuman };
}

function segmentCustomer(c){
  const total = num(c.totalSpent) || 0; const visits = num(c.visits) || num(c.ordersCount) || 0; const daysSince = num(c.daysSinceLastPurchase);
  if (daysSince!=null && daysSince>60) return 'inactive';
  if (total>=100000 || visits>=10) return 'loyal_high_value';
  if (visits>=3 || total>0) return 'returning';
  if (visits<=1 && total<=0) return 'new_or_prospect';
  return 'general';
}

const customerEngagementAgent = base('customer-engagement-agent','Customer Engagement Agent','Analyzes customer enquiries/records, drafts responses/follow-ups, and tracks interactions via injected store. No automatic messaging.',[CAPABILITY.ANALYSIS,CAPABILITY.RECOMMENDATION,CAPABILITY.COMMUNICATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.0.0', stage:9,
  requiredInput:['objective'],
  optionalInput:['enquiries','customers','businessName','products','policies','orders','createRecord','approvalStatus'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, enquiries:{type:'array'}, customers:{type:'array'}, businessName:{type:'string'}, products:{type:'array'}, policies:{type:'object'}, orders:{type:'array'}, createRecord:{type:'boolean'}, approvalStatus:{type:'string'} } },
  outputSchema:{ required:['summary','customerSegments','enquiryAnalysis','responseDrafts','followUpRecommendations','interactionRecords','limitations','confidence'], properties:{ summary:{type:'string'}, customerSegments:{type:'array'}, enquiryAnalysis:{type:'array'}, responseDrafts:{type:'array'}, followUpRecommendations:{type:'array'}, interactionRecords:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'} } },
  async execute({ input, context, deps }){
    const store = (deps && deps.customerEngagementStore) || input.customerEngagementStore || null;
    const company = pickCompany(context,input);
    const customers = asArr(input.customers).map(c=>({ ...c, segment: segmentCustomer(c), segmentEvidence: { totalSpent:c.totalSpent??null, visits:c.visits??c.ordersCount??null, daysSinceLastPurchase:c.daysSinceLastPurchase??null } }));
    const enquiries = asArr(input.enquiries);
    const orders = asArr(input.orders);
    const enquiryAnalysis = (enquiries.length?enquiries:[{customerRef:'unknown', message: input.message || input.objective || 'No enquiry text provided'}]).map((e,idx)=>{
      const cls = classifyEnquiry(e.message || e.text || e.subject || '');
      const cust = customers.find(c=>c.id===e.customerRef || c.customerRef===e.customerRef || c.name===e.customerName) || null;
      const order = orders.find(o=>o.id===e.orderId) || null;
      return { enquiryId: e.id || `enq_${idx+1}`, customerRef: e.customerRef || e.customerId || cust?.id || null, channel: e.channel || 'unspecified', category: cls.category, intent: cls.intent, urgency: cls.urgency, priority: cls.priority, requiresHumanIntervention: cls.requiresHuman, summary: normStr(e.message||e.text||e.subject).slice(0,240) || 'No message text supplied.', knownOrderStatus: order ? (order.status || 'unknown') : null, customerSegment: cust?.segment || null };
    });
    const responseDrafts = enquiryAnalysis.map(a=>{
      const cname = (customers.find(c=>c.id===a.customerRef)?.name) || 'there';
      const biz = company.name || 'our team';
      let draft='';
      if (a.category==='complaint') draft = `Hi ${cname}, thank you for letting us know. I’m sorry for the inconvenience. We take this seriously and would like to review what happened. ${a.knownOrderStatus?`I can see the order status is currently recorded as "${a.knownOrderStatus}".`:''} Please share any relevant details so a team member can assist you. (Draft for human review; not sent.)`;
      else if (a.category==='order_related') draft = `Hi ${cname}, thanks for reaching out to ${biz}. ${a.knownOrderStatus?`The current order status we have on record is "${a.knownOrderStatus}".`:'I don’t have confirmed order details in the information provided.'} If you share the order reference, a team member can confirm the next step. (Draft for human review; not sent.)`;
      else if (a.category==='product_question' || a.category==='product_or_service_question') draft = `Hi ${cname}, thanks for your interest in ${biz}. I can help with general information based on what we have on record, but I won’t guess prices/specs/policies that aren’t provided. Please tell us which product/service you mean and we’ll confirm the details. (Draft for human review; not sent.)`;
      else if (a.category==='feedback_positive') draft = `Hi ${cname}, thank you so much for your kind feedback. We really appreciate your support and look forward to serving you again. (Draft for human review; not sent.)`;
      else draft = `Hi ${cname}, thank you for contacting ${biz}. We’ve received your message and a team member can assist further. (Draft for human review; not sent.)`;
      return { enquiryId:a.enquiryId, customerRef:a.customerRef, channel:a.channel, category:a.category, draft, approvalRequired:true, sendStatus:'NOT_SENT', doNotInvent:['prices','product specs','policies','delivery dates','order details not supplied'] };
    });
    const followUpRecommendations = customers.map(c=>{
      const inactive = c.segment==='inactive';
      const returning = c.segment==='returning' || c.segment==='loyal_high_value';
      return { customerRef: c.id || c.customerRef || c.name || null, segment:c.segment, reason: inactive?'No recent purchase/activity based on supplied data.': returning?'Returning/loyal customer suitable for retention follow-up.':'New/prospect customer may need onboarding follow-up.', recommendedTiming: inactive?'within 3-7 days': returning?'after next purchase or within 14 days':'within 24-48 hours after enquiry', recommendedAction: inactive?'Send reactivation check-in (draft for approval).': returning?'Send appreciation/retention offer review (draft for approval).':'Send helpful follow-up answering enquiry (draft for approval).', followUpDraft: `Hi ${c.name||'there'}, just checking in from ${company.name||'our team'}. We appreciate you and are here if you need any help. (Draft for human review; not sent.)`, approvalRequired:true, sendStatus:'NOT_SENT' };
    });
    const interactionRecords = enquiryAnalysis.map((a,idx)=>({ interactionId: uid('int'), tenantId: context.tenant.companyId, customerRef: a.customerRef, interactionCategory: a.category, customerIntent: a.intent, summary: a.summary, priority: a.priority, recommendedResponse: (responseDrafts[idx]||{}).draft || null, followUpRecommendation: (followUpRecommendations.find(f=>f.customerRef===a.customerRef)||{}).recommendedAction || 'Review and respond manually if needed.', approvalStatus: input.approvalStatus || 'pending_human_approval', interactionStatus: 'drafted' }));
    let storageResult = null;
    if (store && input.createRecord===true) {
      storageResult = { interactions:[], followUps:[] };
      for (const rec of interactionRecords) { try { storageResult.interactions.push(await store.saveInteraction(rec,{tenantId:context.tenant.companyId})); } catch(e){ storageResult.interactions.push({ok:false,error:String(e&&e.message||e)}); } }
      for (const f of followUpRecommendations.slice(0,10)) { try { storageResult.followUps.push(await store.saveFollowUp({ ...f, tenantId: context.tenant.companyId }, {tenantId:context.tenant.companyId})); } catch(e){ storageResult.followUps.push({ok:false,error:String(e&&e.message||e)}); } }
    }
    const limitations = ['No messages sent automatically.','No invented product specs/prices/policies/delivery dates/order details.','Customer insights are limited to supplied records.', ...(customers.length===0?['No customer records supplied; segmentation is limited.']:[]), ...(enquiries.length===0?['No structured enquiries supplied; used objective/message fallback.']:[]) ];
    return { summary:`Customer engagement analysis complete for ${company.name||'business'}. ${customers.length} customer(s) segmented, ${enquiryAnalysis.length} enquiry item(s) analysed. Drafts require human review; nothing sent.`, customerSegments:customers.map(c=>({customerRef:c.id||c.customerRef||c.name||null,name:c.name||null,segment:c.segment,evidence:c.segmentEvidence})), enquiryAnalysis, responseDrafts, followUpRecommendations, interactionRecords, storageResult, limitations, confidence:{ level: (customers.length||enquiries.length)?'medium':'low', score: (customers.length||enquiries.length)?0.65:0.35, reasons:['deterministic_rules','based_on_supplied_data_only'] } };
  }
});

const salesOrderAgent = base('sales-order-management-agent','Sales and Order Management Agent','Analyzes leads/sales/orders from supplied data, recommends pipeline actions, and produces forecasts with limits. No automatic financial/order actions.',[CAPABILITY.ANALYSIS,CAPABILITY.OPERATIONS,CAPABILITY.RECOMMENDATION],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.0.0', stage:9,
  requiredInput:['objective'],
  optionalInput:['leads','sales','orders','products','customers','pipeline','budget','createRecord','approvalStatus'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, leads:{type:'array'}, sales:{type:'array'}, orders:{type:'array'}, products:{type:'array'}, customers:{type:'array'}, pipeline:{type:'array'}, createRecord:{type:'boolean'}, approvalStatus:{type:'string'} } },
  outputSchema:{ required:['summary','leadAnalysis','pipelineRecommendations','salesOpportunities','salesMetrics','forecast','orderAssistance','limitations','confidence'], properties:{ summary:{type:'string'}, leadAnalysis:{type:'array'}, pipelineRecommendations:{type:'array'}, salesOpportunities:{type:'array'}, salesMetrics:{type:'object'}, forecast:{type:'object'}, orderAssistance:{type:'object'}, limitations:{type:'array'}, confidence:{type:'object'} } },
  async execute({ input, context, deps }){
    const store = (deps && deps.salesStore) || input.salesStore || null;
    const company = pickCompany(context,input);
    const leads = asArr(input.leads);
    const sales = asArr(input.sales);
    const orders = asArr(input.orders);
    const products = asArr(input.products);
    const customers = asArr(input.customers);

    const leadAnalysis = leads.map((l,idx)=>{
      const text = lower([l.notes,l.status,l.interest,l.source,l.lastContact].join(' '));
      let score = 30;
      if (num(l.budget)!=null) score+=15;
      if (lower(l.intent).includes('buy') || /buy|purchase|quote|pricing|ready/.test(text)) score+=25;
      if (/interested|demo|call|meeting/.test(text)) score+=15;
      if (/not interested|lost|no budget/.test(text)) score-=20;
      score = Math.max(0, Math.min(100, score));
      const quality = score>=70?'high':score>=45?'medium':'low';
      const stage = l.pipelineStage || l.stage || 'New lead';
      return { leadId:l.id||l.leadId||`lead_${idx+1}`, name:l.name||l.company||null, source:l.source||null, pipelineStage:stage, leadQuality:quality, leadScore:score, purchaseIntent: score>=70?'high':score>=45?'possible':'unclear', recommendedPriority: score>=70?'high':score>=45?'medium':'low', nextFollowUp: score>=70?'within 24 hours':score>=45?'within 2-3 days':'nurture weekly', evidence:{ providedFields:Object.keys(l||{}).slice(0,12), notes:l.notes||null } };
    });
    const pipelineRecommendations = leadAnalysis.map(l=>{
      const current=l.pipelineStage;
      let recommended=current; let reason='No stage change recommended without supporting evidence or approved action.';
      if (current==='New lead') { recommended='Contact pending'; reason='New lead should be queued for contact (recommendation only).'; }
      else if (current==='Contact pending' && l.purchaseIntent!=='unclear') { recommended='Contacted'; reason='If contact attempt completed and logged, move to Contacted (requires approved action/evidence).'; }
      else if (current==='Contacted' && l.leadQuality!=='low') { recommended='Interested'; reason='If interest confirmed, move to Interested (requires evidence).'; }
      else if (current==='Interested' && l.leadQuality==='high') { recommended='Negotiation'; reason='High-intent lead may enter negotiation after confirmation.'; }
      return { leadId:l.leadId, currentStage:current, recommendedStage:recommended, recommendationOnly:true, requiresApprovalToMove:true, reason };
    });

    const productIndex = products.map(p=>({id:p.id||p.sku||p.name, name:p.name||p.id||'product', category:p.category||null, price:num(p.price), stock:num(p.stock)}));
    const salesOpportunities = (customers.length?customers:leads).slice(0,10).map((c,idx)=>{
      const bought = asArr(c.purchasedProducts||c.items);
      const boughtCats = new Set(bought.map(x=>lower(x.category||x.name)));
      const relevant = productIndex.filter(p=>!boughtCats.has(lower(p.name)) && (p.stock==null || p.stock>0)).slice(0,2);
      const crossSell = relevant[0] ? { product: relevant[0].name, reason:'Related product not recorded as purchased; verify need before offering.' } : null;
      const upsell = relevant[1] ? { product: relevant[1].name, reason:'Higher/additional option may fit if customer need confirmed.' } : null;
      return { opportunityId:`sop_${idx+1}`, customerOrLead: c.name || c.id || c.leadId || `record_${idx+1}`, recommendedProducts: relevant.map(p=>p.name), crossSell, upsell, salesStrategy: crossSell||upsell ? 'Confirm need, recommend only stocked/known products, and follow up with approved draft.' : 'Insufficient product/customer match data; collect needs first.', why: 'Recommendation based only on supplied products/customer records; no unknown products suggested.' };
    }).filter(o=>o.recommendedProducts.length>0 || leads.length>0);

    const totalSales = sales.reduce((s,x)=>s + (num(x.total) ?? num(x.amount) ?? num(x.revenue) ?? 0), 0);
    const salesCount = sales.length;
    const avgOrderValue = salesCount ? totalSales/salesCount : null;
    const convertedLeads = leads.filter(l=>lower(l.pipelineStage||l.stage)==='converted' || lower(l.status)==='converted').length;
    const leadConversion = leads.length ? pct(convertedLeads, leads.length) : null;
    const repeatCustomers = (()=>{ const counts={}; sales.forEach(s=>{ const k=s.customerId||s.customerRef||s.customer; if(!k) return; counts[k]=(counts[k]||0)+1; }); return Object.values(counts).filter(v=>v>1).length; })();
    const salesMetrics = { totalSales: round2(totalSales), salesCount, averageOrderValue: round2(avgOrderValue), leadCount: leads.length, convertedLeads, leadConversionRate: round2(leadConversion), repeatCustomers: repeatCustomers || 0, revenue: round2(totalSales), available: { totalSales: salesCount>0 || sales.some(s=>s.total!=null||s.amount!=null), averageOrderValue: salesCount>0, conversionRate: leads.length>0, repeatPurchases: sales.length>0 } };

    let forecast;
    if (salesCount >= 3) {
      const vals = sales.map(s=>num(s.total) ?? num(s.amount) ?? num(s.revenue) ?? 0);
      const recent = vals.slice(-3);
      const avgRecent = avg(recent);
      const trend = vals[vals.length-1] - vals[0];
      forecast = { status:'indicative_forecast', method:'simple_recent_average', nextPeriodEstimate: round2(avgRecent), trend: trend>0?'up':trend<0?'down':'flat', assumptions:['Uses supplied historical sales values only.','Assumes recent average is roughly informative.','Does not account for seasonality, stockouts, campaigns, or market shocks.'], limitations:['Not a guarantee of future revenue.','Insufficient for high-confidence forecasting.'], confidence:{level:'low', score:0.45} };
    } else {
      forecast = { status:'unavailable', reason:'Insufficient historical sales data for forecast (need at least 3 sales records).', nextPeriodEstimate:null, assumptions:[], limitations:['No forecast fabricated.'], confidence:{level:'none', score:0} };
    }

    const orderAssistance = {
      ordersReviewed: orders.map(o=>({ orderId:o.id||o.orderId||null, customerRef:o.customerId||o.customerRef||null, status:o.status||'unknown', issueSignals: [(!o.status?'missing_status':null), (o.total==null && o.amount==null?'missing_total':null)].filter(Boolean), recommendedAction: !o.status ? 'Verify order status with human/system of record.' : 'Provide status update draft only; do not alter order.' })),
      orderResponseDrafts: orders.slice(0,5).map(o=>({ orderId:o.id||o.orderId||null, draft:`Hi, regarding order ${o.id||o.orderId||'[reference]'}, the current status on record is "${o.status||'unknown'}". We can confirm further details after human review. (Draft, not sent; no order/payment changes.)`, approvalRequired:true, sendStatus:'NOT_SENT' })),
      salesSummary: { totalSales: salesMetrics.totalSales, salesCount: salesMetrics.salesCount, averageOrderValue: salesMetrics.averageOrderValue },
      prohibitedActions:['create_real_orders','confirm_payments','issue_refunds','cancel_orders','modify_inventory','change_delivery_status','make_financial_commitments']
    };

    let storageResult=null;
    if (store && input.createRecord===true) {
      storageResult={leads:[],opportunities:[],followUps:[]};
      for (const l of leadAnalysis.slice(0,50)) { try { storageResult.leads.push(await store.saveLead({...l, tenantId:context.tenant.companyId},{tenantId:context.tenant.companyId})); } catch(e){ storageResult.leads.push({ok:false,error:String(e&&e.message||e)}); } }
      for (const o of salesOpportunities.slice(0,50)) { try { storageResult.opportunities.push(await store.saveOpportunity({...o, tenantId:context.tenant.companyId},{tenantId:context.tenant.companyId})); } catch(e){ storageResult.opportunities.push({ok:false,error:String(e&&e.message||e)}); } }
    }

    const limitations=['No automatic contact, order, payment, refund, cancellation, inventory, or delivery changes.','Metrics/forecasts use supplied data only; missing values reported unavailable.', ...(salesCount<3?['Forecast unavailable/low confidence due to insufficient sales history.']:[]), ...(products.length===0?['No product catalog supplied; product recommendations limited.']:[]) ];
    return { summary:`Sales analysis complete for ${company.name||'business'}. ${leads.length} lead(s), ${sales.length} sale(s), ${orders.length} order(s) analysed. No financial/order actions taken.`, leadAnalysis, pipelineRecommendations, salesOpportunities, salesMetrics, forecast, orderAssistance, storageResult, limitations, confidence:{ level: (salesCount||leads.length)?'medium':'low', score:(salesCount||leads.length)?0.62:0.3, reasons:['deterministic_calculations','supplied_data_only'] } };
  }
});

function createInMemoryInventoryStore(){ const rows=[]; return {
  async save(record,{tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); if(record?.tenantId && String(record.tenantId)!==String(tenantId)) throw new Error('tenant_mismatch'); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.recordId) row.recordId=uid('inv'); if(rows.some(r=>r.recordId===row.recordId && r.tenantId===row.tenantId)) throw new Error('duplicate_inventory_record'); rows.push(row); return {ok:true,record:{...row}}; },
  async list({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); }
};}
function createInMemoryProcurementStore(){ const rows=[]; return {
  async save(record,{tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); if(record?.tenantId && String(record.tenantId)!==String(tenantId)) throw new Error('tenant_mismatch'); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.recommendationId) row.recommendationId=uid('proc'); rows.push(row); return {ok:true,record:{...row}}; },
  async list({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); }
};}
function createInMemoryDocumentIntelligenceStore(){ const rows=[]; return {
  async save(record,{tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); if(record?.tenantId && String(record.tenantId)!==String(tenantId)) throw new Error('tenant_mismatch'); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.analysisId) row.analysisId=uid('doc'); if(rows.some(r=>r.analysisId===row.analysisId && r.tenantId===row.tenantId)) throw new Error('duplicate_document_analysis'); rows.push(row); return {ok:true,record:{...row}}; },
  async list({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); }
};}
function createInMemoryAnalyticsReportStore(){ const rows=[]; return {
  async save(record,{tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); if(record?.tenantId && String(record.tenantId)!==String(tenantId)) throw new Error('tenant_mismatch'); const row={...record, tenantId:String(tenantId), savedAt:new Date().toISOString()}; if(!row.reportId) row.reportId=uid('rpt'); rows.push(row); return {ok:true,record:{...row}}; },
  async list({tenantId}={}){ if(!tenantId) throw new Error('tenantId required'); return rows.filter(r=>r.tenantId===String(tenantId)).map(r=>({...r})); }
};}

const inventoryProcurementAgent = base('inventory-procurement-agent','Inventory and Procurement Agent','Analyzes inventory, forecasts replenishment needs, and prepares procurement/supplier recommendations. Read-only planning; no auto ordering/payments.',[CAPABILITY.ANALYSIS,CAPABILITY.OPERATIONS,CAPABILITY.RECOMMENDATION,CAPABILITY.RESEARCH],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.0.0', stage:10,
  requiredInput:['objective'],
  optionalInput:['inventory','salesHistory','products','suppliers','supplierCandidates','maxSources','geographicScope','createRecord','privacy'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, inventory:{type:'array'}, salesHistory:{type:'array'}, products:{type:'array'}, suppliers:{type:'array'}, supplierCandidates:{type:'array'}, maxSources:{type:'number'}, geographicScope:{type:'string'}, createRecord:{type:'boolean'}, privacy:{type:'string'} } },
  outputSchema:{ required:['summary','inventoryAnalysis','inventoryForecast','inventoryRecommendations','procurementPlan','evidenceRegister','limitations','confidence'], properties:{ summary:{type:'string'}, inventoryAnalysis:{type:'object'}, inventoryForecast:{type:'array'}, inventoryRecommendations:{type:'array'}, procurementPlan:{type:'array'}, evidenceRegister:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'} } },
  async execute({ input, context, deps, request }){
    const researchEngine = (deps && deps.researchEngine) || (request && request.researchEngine) || null;
    const inventoryStore = (deps && deps.inventoryStore) || null;
    const procurementStore = (deps && deps.procurementStore) || null;
    const items = asArr(input.inventory).length ? asArr(input.inventory) : asArr(input.products);
    const salesHistory = asArr(input.salesHistory);
    const suppliers = asArr(input.suppliers);
    const objective = String(input.objective||'').trim();

    const analysis = items.map((it, idx)=>{
      const name = it.name || it.productName || it.sku || `item_${idx+1}`;
      const sku = it.sku || it.productId || it.id || null;
      const stock = num(it.currentStock ?? it.stock ?? it.quantityOnHand);
      const min = num(it.minimumStockLevel ?? it.minStockLevel ?? it.reorderLevel);
      const max = num(it.maxStockLevel);
      const reorder = num(it.reorderLevel ?? it.minimumStockLevel ?? it.minStockLevel);
      const cost = num(it.unitCost ?? it.cost);
      const price = num(it.sellingPrice ?? it.price);
      const avgDailySales = num(it.salesVelocity ?? it.avgDailySales ?? it.dailySales);
      const lastRestock = it.lastRestockDate || null;
      const expiry = it.expiryDate || it.expiresAt || null;
      const evidence = [];
      const flags = [];
      const missing = [];
      if (stock==null) missing.push('currentStock');
      if (reorder==null) missing.push('reorderLevel/minimumStockLevel');
      if (avgDailySales==null) missing.push('salesVelocity');
      if (stock!=null && stock<=0) { flags.push('out_of_stock'); evidence.push('currentStock <= 0'); }
      if (stock!=null && reorder!=null && stock>0 && stock<=reorder) { flags.push('low_stock'); evidence.push('currentStock <= reorderLevel'); }
      if (stock!=null && max!=null && stock>max) { flags.push('overstocked'); evidence.push('currentStock > maxStockLevel'); }
      if (stock!=null && avgDailySales!=null && avgDailySales===0 && stock>0) { flags.push('potential_dead_stock'); evidence.push('salesVelocity is 0 with positive stock'); }
      if (avgDailySales!=null && avgDailySales>= (num(it.fastMovingThreshold)||10)) { flags.push('fast_moving'); evidence.push(`salesVelocity ${avgDailySales} >= fast threshold`); }
      if (avgDailySales!=null && avgDailySales>0 && avgDailySales <= (num(it.slowMovingThreshold)||1)) { flags.push('slow_moving'); evidence.push(`salesVelocity ${avgDailySales} <= slow threshold`); }
      if (expiry) { const days = Math.ceil((new Date(expiry).getTime() - Date.now())/(1000*60*60*24)); if (Number.isFinite(days) && days <= 30) { flags.push('approaching_expiry'); evidence.push(`expiry in ${days} day(s)`); } }
      if (stock!=null && stock<0) { flags.push('inventory_inconsistency'); evidence.push('negative stock value'); }
      if (price!=null && cost!=null && price < cost) { flags.push('inventory_inconsistency'); evidence.push('sellingPrice < unitCost'); }
      return { itemId: sku || `item_${idx+1}`, name, sku, category: it.category||null, currentStock:stock, minimumStockLevel:min, maximumStockLevel:max, reorderLevel:reorder, unitCost:cost, sellingPrice:price, supplierReference: it.supplierReference||it.supplierId||null, stockLocation: it.stockLocation||it.location||null, lastRestockDate:lastRestock, salesVelocity:avgDailySales, expiryDate:expiry, flags, evidence, missingInformation:missing };
    });

    const totals = { items:analysis.length, outOfStock:analysis.filter(a=>a.flags.includes('out_of_stock')).length, lowStock:analysis.filter(a=>a.flags.includes('low_stock')).length, overstocked:analysis.filter(a=>a.flags.includes('overstocked')).length, slowMoving:analysis.filter(a=>a.flags.includes('slow_moving')).length, fastMoving:analysis.filter(a=>a.flags.includes('fast_moving')).length, deadStock:analysis.filter(a=>a.flags.includes('potential_dead_stock')).length, inconsistencies:analysis.filter(a=>a.flags.includes('inventory_inconsistency')).length };
    const concentration = (()=>{ const totalUnits = analysis.reduce((s,a)=>s+(num(a.currentStock)||0),0); const top = analysis.map(a=>({name:a.name, units:num(a.currentStock)||0})).sort((a,b)=>b.units-a.units)[0]; return (top && totalUnits>0) ? { topItem: top.name, share: round2((top.units/totalUnits)*100), risk: (top.units/totalUnits)>0.5 ? 'high' : 'low' } : { topItem:null, share:null, risk:'unknown' }; })();

    const inventoryForecast = analysis.map(a=>{
      const stock=num(a.currentStock); const vel=num(a.salesVelocity);
      const daysRemaining = (stock!=null && vel!=null && vel>0) ? (stock/vel) : null;
      const depletionDate = (daysRemaining!=null) ? new Date(Date.now() + daysRemaining*24*60*60*1000).toISOString().slice(0,10) : null;
      const reorderQty = (stock!=null && vel!=null) ? Math.max(0, Math.ceil((vel*30) - stock)) : (stock!=null && a.reorderLevel!=null && stock<=a.reorderLevel ? Math.max(0, Math.ceil((a.reorderLevel*2)-stock)) : null);
      return { itemId:a.itemId, name:a.name, currentStock:stock, salesVelocity:vel, estimatedDaysRemaining: round2(daysRemaining), estimatedStockoutDate: depletionDate, estimatedReplenishmentQuantity: reorderQty, estimateOnly:true, assumptions:['Uses supplied salesVelocity/currentStock only.','No seasonality/promotions/lead-time variability modeled.'], evidence:a.evidence };
    });

    const needs = analysis.filter(a=>a.flags.includes('out_of_stock') || a.flags.includes('low_stock') || (inventoryForecast.find(f=>f.itemId===a.itemId && f.estimatedDaysRemaining!=null && f.estimatedDaysRemaining<=14)));
    const procurementPlan = [];
    for (const a of needs.slice(0,8)){
      const f = inventoryForecast.find(x=>x.itemId===a.itemId) || {};
      const urgency = a.flags.includes('out_of_stock') ? 'critical' : (f.estimatedDaysRemaining!=null && f.estimatedDaysRemaining<=7 ? 'high' : 'medium');
      const qty = f.estimatedReplenishmentQuantity ?? (a.reorderLevel!=null ? Math.max(1, Math.ceil(a.reorderLevel*2 - (num(a.currentStock)||0))) : null);
      let supplierCandidates = suppliers.filter(s=>!s.productCategory || !a.category || lower(s.productCategory)===lower(a.category) || asArr(s.products).some(p=>lower(p).includes(lower(a.category||a.name||'')))).slice(0,3).map(s=>({ name:s.name||s.supplierName||'supplier', website:s.website||s.url||null, location:s.location||null, evidence:'supplied_supplier_record', verificationStatus:'UNVERIFIED' }));
      let evidenceRegisterLocal = [];
      // optional live supplier research via Stage 7.1 engine
      if (researchEngine && supplierCandidates.length===0 && /supplier|procure|source|reorder|buy/.test(lower(objective))) {
        try {
          const q = [a.name, a.category, 'wholesale supplier distributor', input.geographicScope || context.company?.location || ''].filter(Boolean).join(' ');
          const sr = await researchEngine.search({ objective:`Find suppliers for ${a.name}`, query:q, maxSources: Math.min(3, Number(input.maxSources||3)), tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only' }, {});
          if (sr.ok) {
            const srcs = (sr.sources||[]).slice(0,2);
            for (const s of srcs) {
              let en=s; if (s.url) { const fr = await researchEngine.fetchSource(s.url, { tenantId: context.tenant.companyId, privacy: input.privacy || 'local_only' }); if (fr.ok) en=fr.source; }
              const cls = researchEngine.classifyBusiness ? researchEngine.classifyBusiness({title:en.title,url:en.url,snippet:en.snippet,extractedContent:en.relevantExtractedContent,publisher:en.publisher,objective,isPartnerHint:true}) : {primaryRole:'unknown',roles:[]};
              supplierCandidates.push({ name:en.title||en.publisher||'candidate', website:en.url||null, location:input.geographicScope||'unknown', businessClassification:cls, evidence:'public_web_source', verificationStatus: en.verificationStatus==='fetched'?'PARTIALLY_VERIFIED':'UNVERIFIED', sourceId:en.sourceId });
              evidenceRegisterLocal.push({ sourceId:en.sourceId, url:en.url, title:en.title, publisher:en.publisher, retrievedAt:en.retrievedAt, verificationStatus:en.verificationStatus });
            }
          }
        } catch(e) { /* honest fallback below */ }
      }
      procurementPlan.push({ product:a.name, sku:a.sku, requiredQuantity: qty, reasonForProcurement: a.flags.includes('out_of_stock') ? 'Item is out of stock.' : a.flags.includes('low_stock') ? 'Item is at/below reorder level.' : 'Forecast indicates potential stockout risk.', priority:urgency, recommendedSupplierCandidates:supplierCandidates, evidence:[...a.evidence, ...(f.estimatedDaysRemaining!=null?[`estimatedDaysRemaining=${round2(f.estimatedDaysRemaining)}`]:[])], estimatedCost: (qty!=null && a.unitCost!=null) ? round2(qty*a.unitCost) : null, estimatedCostNote: (qty!=null && a.unitCost!=null)?'Estimated from supplied unitCost * requiredQuantity only.':'Unavailable: missing quantity or unitCost.', risks:[supplierCandidates.length===0?'No verified supplier candidates available.':'Supplier candidates not independently verified.','Price/availability/delivery must be confirmed.'], approvalRequired:true, recommendedNextAction:'Human review, confirm supplier/price/availability, then approve purchase action in a future controlled workflow.', evidenceRegister:evidenceRegisterLocal });
    }

    const inventoryRecommendations = [];
    if (totals.outOfStock>0 || totals.lowStock>0) inventoryRecommendations.push({ action:'restock_priority_items', priority:'high', reason:`${totals.outOfStock} out-of-stock and ${totals.lowStock} low-stock item(s) detected.`, evidence:[{outOfStock:totals.outOfStock,lowStock:totals.lowStock}] });
    if (totals.overstocked>0) inventoryRecommendations.push({ action:'reduce_overstock', priority:'medium', reason:`${totals.overstocked} item(s) exceed max stock level.`, evidence:[{overstocked:totals.overstocked}] });
    if (totals.slowMoving>0) inventoryRecommendations.push({ action:'monitor_slow_moving_products', priority:'medium', reason:`${totals.slowMoving} slow-moving item(s) detected.`, evidence:[{slowMoving:totals.slowMoving}] });
    if (totals.deadStock>0) inventoryRecommendations.push({ action:'review_dead_stock', priority:'medium', reason:`${totals.deadStock} potential dead-stock item(s) detected.`, evidence:[{deadStock:totals.deadStock}] });
    if (totals.inconsistencies>0) inventoryRecommendations.push({ action:'fix_inventory_inconsistencies', priority:'high', reason:`${totals.inconsistencies} inventory inconsistency(ies) detected.`, evidence:[{inconsistencies:totals.inconsistencies}] });
    if (concentration.risk==='high') inventoryRecommendations.push({ action:'reduce_stock_concentration_risk', priority:'medium', reason:`Top item holds ${concentration.share}% of units.`, evidence:[concentration] });
    if (analysis.some(a=>a.missingInformation.length)) inventoryRecommendations.push({ action:'improve_inventory_data_quality', priority:'medium', reason:'Some items are missing reorder/velocity/stock fields.', evidence:[{itemsWithMissingData:analysis.filter(a=>a.missingInformation.length).length}] });
    if (inventoryRecommendations.length===0) inventoryRecommendations.push({ action:'monitor_inventory', priority:'low', reason:'No critical inventory issues detected from supplied data.', evidence:[] });

    const evidenceRegister = procurementPlan.flatMap(p=>asArr(p.evidenceRegister));
    let storageResult=null;
    if (input.createRecord===true) {
      storageResult={inventory:[],procurement:[]};
      if (inventoryStore) for (const a of analysis) { try { storageResult.inventory.push(await inventoryStore.save({type:'inventory_analysis_item',...a,tenantId:context.tenant.companyId},{tenantId:context.tenant.companyId})); } catch(err){ storageResult.inventory.push({ok:false,error:String(err&&err.message||err)}); } }
      if (procurementStore) for (const p of procurementPlan) { try { storageResult.procurement.push(await procurementStore.save({...p,tenantId:context.tenant.companyId},{tenantId:context.tenant.companyId})); } catch(err){ storageResult.procurement.push({ok:false,error:String(err&&err.message||err)}); } }
    }

    const limitations=['No inventory records modified.','No orders placed and no payments made.','Forecasts are estimates only, not guarantees.', ...(!items.length?['No inventory records supplied.']:[]), ...(researchEngine?[]:['Research engine unavailable; supplier research not performed.']), 'Supplier prices/availability/delivery/certifications/contacts not invented.'];
    return {
      summary:`Inventory/procurement analysis complete for "${objective}". ${analysis.length} item(s) analysed; ${procurementPlan.length} procurement recommendation(s) prepared. No orders placed.`,
      inventoryAnalysis:{ totals, concentration, items:analysis },
      inventoryForecast,
      inventoryRecommendations,
      procurementPlan,
      evidenceRegister,
      storageResult,
      limitations,
      confidence:{ level: items.length? (analysis.some(a=>a.salesVelocity!=null)?'medium':'low'):'low', score: items.length? (analysis.some(a=>a.salesVelocity!=null)?0.68:0.5):0.25, reasons:['deterministic_rules','supplied_data_only', ...(analysis.some(a=>a.salesVelocity!=null)?['sales_velocity_available']:['sales_velocity_missing'])] }
    };
  }
});

const documentIntelligenceAgent = base('document-intelligence-agent','Document Intelligence Agent','Extracts structured business information from supplied document content, validates inconsistencies, and returns evidence-backed reports. Tenant-scoped; no external transmission.',[CAPABILITY.DOCUMENT,CAPABILITY.ANALYSIS],[PERMISSION.READ_ONLY,PERMISSION.DATA_ANALYSIS],'implemented',{
  version:'1.0.0', stage:10,
  requiredInput:['objective'],
  optionalInput:['document','documents','documentType','content','text'],
  inputSchema:{ required:['objective'], properties:{ objective:{type:'string'}, document:{type:'object'}, documents:{type:'array'}, documentType:{type:'string'}, content:{type:'string'}, text:{type:'string'} } },
  outputSchema:{ required:['summary','documents','extractions','limitations','confidence'], properties:{ summary:{type:'string'}, documents:{type:'array'}, extractions:{type:'array'}, limitations:{type:'array'}, confidence:{type:'object'} } },
  async execute({ input, context, deps }){
    const store = (deps && deps.documentIntelligenceStore) || null;
    const docs = asArr(input.documents).length ? asArr(input.documents) : (input.document ? [input.document] : [{ documentType: input.documentType, content: input.content || input.text || '', name: input.name || 'document_1' }]);
    const reports = [];

    function makeField(name, value, evidence, confidence='medium', verificationStatus='extracted'){
      const has = value!==null && value!==undefined && String(value).trim()!=='';
      return { field:name, value: has?value:null, evidence: has ? String(evidence||'').slice(0,240) : null, confidence: has?confidence:'low', verificationStatus: has?verificationStatus:'missing' };
    }
    function findLine(text, re){ const m=String(text||'').match(re); return m ? { value:(m[1]||m[0]).trim(), evidence:m[0].trim() } : null; }
    function money(v){ if(v==null) return null; const n=Number(String(v).replace(/[^0-9.\-]/g,'')); return Number.isFinite(n)?n:null; }

    for (let i=0;i<docs.length;i++){
      const d=docs[i]||{};
      const content = String(d.content || d.text || d.body || '').slice(0,20000); // bounded, no giant logs
      const lowerC = lower(content);
      const detectedType = d.documentType || ( /invoice/.test(lowerC)?'invoice' : /receipt/.test(lowerC)?'receipt' : /purchase order|\bpo\b/.test(lowerC)?'purchase_order' : /delivery note|waybill/.test(lowerC)?'delivery_note' : /quotation|quote/.test(lowerC)?'supplier_quotation' : /contract|agreement/.test(lowerC)?'contract' : /catalog/.test(lowerC)?'product_catalogue' : /inventory|stock list/.test(lowerC)?'inventory_record' : /financial|profit|loss|statement/.test(lowerC)?'financial_summary' : /report/.test(lowerC)?'business_report' : 'unknown');
      const ref = findLine(content, /\b(?:invoice|receipt|po|purchase order|reference|ref|document)\s*(?:no\.?|number|#)?\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\-\/]{1,40})/i);
      const date = findLine(content, /\b(?:date|issued|invoice date)\s*[:\-]?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
      const due = findLine(content, /\b(?:due date|payment due)\s*[:\-]?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4})/i);
      const total = findLine(content, /\b(?:grand total|total amount|amount due|total)\s*[:\-]?\s*([A-Z]{0,3}\s*[\d,]+(?:\.\d{1,2})?)/i);
      const subtotal = findLine(content, /\b(?:subtotal|sub-total)\s*[:\-]?\s*([A-Z]{0,3}\s*[\d,]+(?:\.\d{1,2})?)/i);
      const tax = findLine(content, /\b(?:vat|tax)\s*[:\-]?\s*([A-Z]{0,3}\s*[\d,]+(?:\.\d{1,2})?)/i);
      const discount = findLine(content, /\b(?:discount)\s*[:\-]?\s*([A-Z]{0,3}\s*[\d,]+(?:\.\d{1,2})?)/i);
      const supplier = findLine(content, /\b(?:supplier|vendor|from)\s*[:\-]\s*([A-Za-z0-9&.,'()\- ]{2,60})/i);
      const customer = findLine(content, /\b(?:customer|bill to|to)\s*[:\-]\s*([A-Za-z0-9&.,'()\- ]{2,60})/i);
      const payment = findLine(content, /\b(?:payment status|status)\s*[:\-]\s*(paid|unpaid|partially paid|pending|overdue)/i);
      const currency = findLine(content, /\b(NGN|USD|EUR|GBP|KES|GHS|ZAR)\b/);
      // line items: simple patterns "name qty x price" or "name ... 2 ... 5000"
      const lineItems=[];
      const lines = content.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
      for (const ln of lines){
        const m = ln.match(/^(.{2,40}?)\s{2,}(\d{1,6})\s{1,}[x@]?\s*([\d,]+(?:\.\d{1,2})?)\s{1,}([\d,]+(?:\.\d{1,2})?)$/i);
        if (m) lineItems.push({ description:m[1].trim(), quantity:money(m[2]), unitPrice:money(m[3]), lineTotal:money(m[4]), evidence:ln.slice(0,200), confidence:'medium', verificationStatus:'extracted' });
      }

      const fields = {
        documentType: makeField('documentType', detectedType, detectedType, 'medium', d.documentType?'supplied':'inferred'),
        referenceNumber: makeField('referenceNumber', ref?.value, ref?.evidence),
        date: makeField('date', date?.value, date?.evidence),
        dueDate: makeField('dueDate', due?.value, due?.evidence),
        supplier: makeField('supplier', supplier?.value, supplier?.evidence),
        customer: makeField('customer', customer?.value, customer?.evidence),
        currency: makeField('currency', currency?.value, currency?.evidence),
        subtotal: makeField('subtotal', money(subtotal?.value), subtotal?.evidence),
        tax: makeField('tax', money(tax?.value), tax?.evidence),
        discount: makeField('discount', money(discount?.value), discount?.evidence),
        totalAmount: makeField('totalAmount', money(total?.value), total?.evidence),
        paymentStatus: makeField('paymentStatus', payment?.value, payment?.evidence)
      };

      const issues=[];
      if (!fields.referenceNumber.value) issues.push({ type:'missing_required_information', field:'referenceNumber', severity:'medium', message:'Document reference number missing.' });
      if (!fields.date.value) issues.push({ type:'missing_required_information', field:'date', severity:'low', message:'Document date missing.' });
      if (!fields.totalAmount.value) issues.push({ type:'missing_required_information', field:'totalAmount', severity:'medium', message:'Total amount missing.' });
      const sub = fields.subtotal.value; const tx=fields.tax.value||0; const disc=fields.discount.value||0; const tot=fields.totalAmount.value;
      if (sub!=null && tot!=null) {
        const expected = round2(sub + tx - disc);
        if (Math.abs(expected - tot) > 0.05) issues.push({ type:'arithmetic_inconsistency', severity:'high', message:`Subtotal/tax/discount does not match total (expected ${expected}, found ${tot}).`, evidence:{subtotal:sub,tax:tx,discount:disc,total:tot,expected} });
      }
      for (const li of lineItems){ if (li.quantity!=null && li.unitPrice!=null && li.lineTotal!=null){ const exp=round2(li.quantity*li.unitPrice); if (Math.abs(exp-li.lineTotal)>0.05) issues.push({ type:'arithmetic_inconsistency', severity:'high', message:`Line item total mismatch for "${li.description}" (expected ${exp}, found ${li.lineTotal}).`, evidence:{lineItem:li.description,expected:exp,actual:li.lineTotal} }); } }
      // duplicate refs within supplied batch
      if (fields.referenceNumber.value) {
        const dupCount = docs.filter(x=> String(x.content||x.text||'').toLowerCase().includes(String(fields.referenceNumber.value).toLowerCase())).length;
        if (dupCount>1) issues.push({ type:'duplicate_reference', severity:'high', message:'Duplicate document reference detected in supplied batch.', evidence:{referenceNumber:fields.referenceNumber.value} });
      }
      if (lineItems.some(li=>li.quantity!=null && li.quantity<0)) issues.push({ type:'inconsistent_quantity', severity:'high', message:'Negative quantity detected.' });
      if (fields.totalAmount.value!=null && fields.totalAmount.value<0) issues.push({ type:'suspicious_discrepancy', severity:'high', message:'Negative total amount detected.' });
      if (lowerC.includes('total') && !fields.totalAmount.value) issues.push({ type:'suspicious_discrepancy', severity:'medium', message:'Total label found but amount not extracted.' });

      const sensitiveWarning = /bank|account|iban|card|password|secret|api key/.test(lowerC);
      const report = {
        documentId: d.id || d.documentId || `doc_${i+1}`,
        documentName: d.name || d.filename || `document_${i+1}`,
        documentType: detectedType,
        summary:`${detectedType} analysed. ${Object.values(fields).filter(f=>f.value!=null).length} field(s) extracted, ${issues.length} issue(s) flagged.`,
        extractedInformation: { ...fields, lineItems },
        validationResults: { issueCount: issues.length, issues, isValid: issues.filter(x=>x.severity==='high').length===0 },
        identifiedIssues: issues,
        evidence: Object.values(fields).filter(f=>f.evidence).map(f=>({field:f.field, evidence:f.evidence})).concat(lineItems.map(li=>({field:'lineItem', evidence:li.evidence}))),
        confidence: { level: issues.some(i=>i.severity==='high') ? 'medium':'high', score: issues.some(i=>i.severity==='high')?0.6:0.78, reasons:['deterministic_extraction','confidence_per_field'] },
        recommendedNextSteps: issues.length ? ['Human review required before approval/payment/posting.','Verify flagged fields against original document.'] : ['Human review recommended before financial or legal action.'],
        humanVerificationRequired: true,
        privacy: { sensitiveContentSignal: sensitiveWarning, note:'Document content was processed in-memory for extraction; avoid unnecessary logging and do not transmit externally without explicit approval/configuration.' }
      };
      reports.push(report);
    }

    let storageResult=null;
    if (input.createRecord===true && store) {
      storageResult=[]; for (const r of reports) { try { storageResult.push(await store.save(r,{tenantId:context.tenant.companyId})); } catch(err){ storageResult.push({ok:false,error:String(err&&err.message||err)}); } }
    }

    const limitations=['Extraction is deterministic/pattern-based from supplied content; scanned/OCR text quality may reduce accuracy.','No automatic fraud accusations.','No external document transmission.','Human verification required before consequential actions.'];
    return { summary:`Document intelligence completed for ${reports.length} document(s). ${reports.reduce((s,r)=>s+r.identifiedIssues.length,0)} issue(s) flagged.`, documents:reports, extractions:reports.map(r=>({documentId:r.documentId, fields:r.extractedInformation})), storageResult, limitations, confidence:{ level: reports.length? 'medium':'low', score: reports.length?0.7:0.2, reasons:['deterministic_extraction'] } };
  }
});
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

function createInMemoryOpportunityStore() {
  const rows = [];
  return {
    async save(record, { tenantId } = {}) {
      if (!record || !tenantId) throw new Error('tenantId and record required');
      if (record.tenantId && String(record.tenantId) !== String(tenantId)) throw new Error('tenant_mismatch');
      const row = { ...record, tenantId: String(tenantId), savedAt: new Date().toISOString() };
      rows.push(row);
      return { ok:true, record: row };
    },
    async saveMany(records, { tenantId } = {}) {
      const out = []; for (const r of asArr(records)) out.push(await this.save(r,{tenantId}));
      return { ok:true, count: out.length, records: out.map(x=>x.record) };
    },
    async list({ tenantId } = {}) {
      if (!tenantId) throw new Error('tenantId required');
      return rows.filter(r => String(r.tenantId) === String(tenantId)).map(r=>({ ...r }));
    }
  };
}

const SpecialistAgents = { SPECIALIST_AGENT_DEFINITIONS, registerSpecialistAgents, businessAnalyticsAgent, marketResearchAgent, supplierIntelligenceAgent, partnershipOutreachAgent, marketingAgent, customerEngagementAgent, salesOrderAgent, inventoryProcurementAgent, documentIntelligenceAgent, createInMemoryOpportunityStore, createInMemoryEngagementStore, createInMemorySalesStore, createInMemoryInventoryStore, createInMemoryProcurementStore, createInMemoryDocumentIntelligenceStore, createInMemoryAnalyticsReportStore };
export { SPECIALIST_AGENT_DEFINITIONS, registerSpecialistAgents, businessAnalyticsAgent, marketResearchAgent, supplierIntelligenceAgent, partnershipOutreachAgent, marketingAgent, customerEngagementAgent, salesOrderAgent, inventoryProcurementAgent, documentIntelligenceAgent, createInMemoryOpportunityStore, createInMemoryEngagementStore, createInMemorySalesStore, createInMemoryInventoryStore, createInMemoryProcurementStore, createInMemoryDocumentIntelligenceStore, createInMemoryAnalyticsReportStore };
export default SpecialistAgents;
