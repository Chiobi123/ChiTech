/**
 * Normalizes orchestrator/agent outputs into a structured business report.
 * Deterministic. No invented facts.
 */
function asText(v){ if (v == null) return ''; if (typeof v === 'string') return v.trim(); return String(v.summary || v.title || v.text || v.description || v.message || '').trim(); }
function ensureArray(v){ return Array.isArray(v) ? v : (v ? [v] : []); }
function dedupe(arr, key){ const s=new Set(); return arr.filter(x=>{ const k=String((x&&x[key])||'').toLowerCase(); if(!k||s.has(k)) return false; s.add(k); return true; }); }

function normalizeRecommendation(item, ctx){
  const base = (item && typeof item === 'object') ? item : { title: String(item) };
  const title = asText(base.title || base.summary || base.text || base);
  if (!title) return null;
  return {
    title,
    businessProblem: asText(base.businessProblem || base.problem) || (ctx.defaultProblem || 'Performance gap identified from available data.'),
    supportingEvidence: asText(base.supportingEvidence || base.evidence) || (ctx.evidenceHint || 'Based on available authorised business records; see data coverage.'),
    whyRelevant: asText(base.whyRelevant || base.reason || base.rationale) || 'Relevant to the selected objective and current data signals.',
    suggestedActions: ensureArray(base.suggestedActions || base.actions || base.steps).map(asText).filter(Boolean).slice(0,5),
    requiredResources: ensureArray(base.requiredResources || base.resources).map(asText).filter(Boolean),
    expectedOutcome: asText(base.expectedOutcome || base.outcome) || 'Not estimated from current data.',
    risksAndUncertainties: ensureArray(base.risksAndUncertainties || base.risks).map(asText).filter(Boolean),
    successMeasure: asText(base.successMeasure || base.kpi || base.measure) || 'Track the related KPI weekly using your records.',
    priority: asText(base.priority) || undefined,
    confidence: typeof base.confidence === 'number' ? base.confidence : undefined,
    type: 'recommendation'
  };
}
function normalizeFinding(item, kind='finding'){
  const base = (item && typeof item === 'object') ? item : { summary: String(item) };
  const summary = asText(base.summary || base.title || base.text || base);
  if (!summary) return null;
  return { type: kind, summary, evidence: asText(base.evidence) || undefined, confidence: typeof base.confidence==='number'?base.confidence:undefined };
}

export function normalizePlatformReport(payload){
  if (!payload || typeof payload !== 'object') return payload;
  const readiness = payload.readiness;
  const mode = payload.mode || 'general';
  const company = payload.tenant?.companyName || 'This business';
  const result = payload.result || {};
  const orch = result.orchestration || result.result || result;
  const tasks = Array.isArray(orch.taskResults) ? orch.taskResults : [];
  const ctx = {
    defaultProblem: `Improve ${mode.replace(/_/g,' ')} outcomes for ${company}.`,
    evidenceHint: readiness ? `Data readiness ${readiness.readinessScore}/100; missing required: ${(readiness.selectedAnalysis?.missingRequired||[]).join(', ')||'none'}.` : 'Based on available authorised business records.'
  };

  let findings=[]; let recommendations=[]; let opportunities=[]; let risks=[]; let strengths=[]; let weaknesses=[]; let drafts=[]; let approvals=[]; let evidence=[]; let kpis=[];
  for (const t of tasks) {
    const o = t.output || t.result?.output || {};
    findings.push(...ensureArray(o.findings).map(x=>normalizeFinding(x,'finding')).filter(Boolean));
    strengths.push(...ensureArray(o.strengths).map(x=>normalizeFinding(x,'strength')).filter(Boolean));
    weaknesses.push(...ensureArray(o.weaknesses).map(x=>normalizeFinding(x,'weakness')).filter(Boolean));
    risks.push(...ensureArray(o.risks).map(x=>normalizeFinding(x,'risk')).filter(Boolean));
    opportunities.push(...ensureArray(o.opportunities).map(x=>normalizeFinding(x,'opportunity')).filter(Boolean));
    recommendations.push(...ensureArray(o.recommendations).map(x=>normalizeRecommendation(x,ctx)).filter(Boolean));
    drafts.push(...ensureArray(o.drafts));
    approvals.push(...ensureArray(o.approvalRequiredActions));
    evidence.push(...ensureArray(o.evidence));
    evidence.push(...ensureArray(o.sources));
    if (Array.isArray(o.kpis)) kpis.push(...o.kpis);
  }

  if (readiness) {
    const missingReq = (readiness.missingDatasets||[]).filter(d=>d.requiredForThisAnalysis).map(d=>d.label);
    if (missingReq.length) weaknesses.push({ type:'weakness', summary:`Missing required data for ${mode}: ${missingReq.join(', ')}.`, evidence:'Data readiness assessment.' });
    (readiness.dataQualityWarnings||[]).filter(w=>w.requiredForThisAnalysis).slice(0,5).forEach(w=>{
      risks.push({ type:'risk', summary:`Data quality risk (${w.dataset}): ${w.concern}`, evidence:'Data readiness assessment.' });
    });
    if ((readiness.availableDatasets||[]).length) {
      findings.push({ type:'finding', summary:`Available datasets: ${(readiness.availableDatasets||[]).map(d=>`${d.label} (${d.recordCount ?? '?'} records)`).join(', ')}.`, evidence:'Data readiness assessment.' });
    }
  }

  if (recommendations.length === 0) {
    const missingReq = (readiness?.selectedAnalysis?.missingRequired||[]);
    if (missingReq.length) {
      recommendations.push(normalizeRecommendation({
        title: `Capture missing data for ${mode.replace(/_/g,' ')}`,
        businessProblem: `Analysis confidence is limited because required data is missing: ${missingReq.join(', ')}.`,
        supportingEvidence: readiness?.readinessSummary || 'Data readiness assessment.',
        whyRelevant: 'Without these records the system cannot calculate reliable metrics or trends.',
        suggestedActions: missingReq.map(m=>`Record ${m.toLowerCase()} consistently for the last 30-90 days.`).concat(['Re-run this analysis after data is captured.']),
        requiredResources: ['Staff time for record entry', 'Existing ChiiTech modules'],
        expectedOutcome: 'Higher data readiness and more specific findings on next run.',
        risksAndUncertainties: ['If records are incomplete, conclusions will remain limited.'],
        successMeasure: `Raise data readiness score above 75/100 for ${mode}.`,
        priority: 'high'
      }, ctx));
    } else {
      recommendations.push(normalizeRecommendation({
        title: `Review ${mode.replace(/_/g,' ')} results and pick one measurable action`,
        businessProblem: `No specific agent recommendation was returned for ${mode.replace(/_/g,' ')}.`,
        supportingEvidence: readiness?.readinessSummary || 'Available authorised records.',
        whyRelevant: 'A focused action with a measurable KPI prevents generic effort.',
        suggestedActions: ['Choose one metric to improve this week.', 'Assign an owner and due date.', 'Re-run analysis after new records are added.'],
        requiredResources: ['Owner', 'Weekly review time'],
        expectedOutcome: 'A measurable next step with clear accountability.',
        risksAndUncertainties: ['Outcome depends on execution and data quality.'],
        successMeasure: 'One completed action with before/after metric.',
        priority: 'medium'
      }, ctx));
    }
  }

  findings = dedupe(findings,'summary');
  recommendations = dedupe(recommendations,'title');
  risks = dedupe(risks,'summary');
  opportunities = dedupe(opportunities,'summary');
  strengths = dedupe(strengths,'summary');
  weaknesses = dedupe(weaknesses,'summary');

  payload.report = {
    executiveSummary: asText(orch.summary || result.summary || result.message) || `${company}: ${mode.replace(/_/g,' ')} analysis completed with available authorised data.`,
    overallBusinessHealth: { status: readiness ? (readiness.readinessScore>=75?'good':readiness.readinessScore>=45?'partial':'limited') : 'unknown', dataReadinessScore: readiness?.readinessScore ?? null, note: 'Health reflects data readiness/confidence for this analysis, not guaranteed business success.' },
    keyPerformanceIndicators: kpis,
    majorFindings: findings,
    strengths,
    weaknessesAndRisks: [...weaknesses, ...risks],
    growthOpportunities: opportunities,
    recommendedActions: recommendations,
    supportingEvidence: evidence.slice(0,20),
    dataCoverageAndLimitations: { dataCoverage: payload.dataCoverage || null, readiness: readiness || null, limitations: payload.limitations || [] }
  };

  // enrich task outputs so existing UI/report consumers can see them
  if (tasks.length === 0) {
    const task = { agentId: 'platform-report', status: 'completed', output: { findings, recommendations, risks, opportunities, strengths, weaknesses, evidence: evidence.slice(0,10), drafts, approvalRequiredActions: approvals, confidence: readiness ? Math.min(0.9, Math.max(0.3, readiness.readinessScore/100)) : 0.4 } };
    result.taskResults = [task];
    if (result.orchestration) result.orchestration.taskResults = result.taskResults;
  } else {
    const t0 = tasks[0]; const o0 = t0.output || (t0.result && t0.result.output) || null;
    if (o0) {
      if (!Array.isArray(o0.findings) || o0.findings.length===0) o0.findings = findings;
      if (!Array.isArray(o0.recommendations) || o0.recommendations.length===0) o0.recommendations = recommendations;
      if (!Array.isArray(o0.risks) || o0.risks.length===0) o0.risks = risks;
      if (!Array.isArray(o0.opportunities) || o0.opportunities.length===0) o0.opportunities = opportunities;
      if (!Array.isArray(o0.strengths) || o0.strengths.length===0) o0.strengths = strengths;
      if (!Array.isArray(o0.weaknesses) || o0.weaknesses.length===0) o0.weaknesses = weaknesses;
    }
  }
  return payload;
}
