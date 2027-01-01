/**
 * Reusable data-readiness assessment for ChiiTech AI platform.
 * Pure, deterministic, no DB access. Works on already-permitted dataset summaries.
 */

export const DATASET_DEFS = [
  { key: 'sales', label: 'Sales', requiredFor: ['business_intelligence','growth_strategy','sales_analysis','business_analytics','marketing','customer_engagement','general'] },
  { key: 'expenses', label: 'Expenses', requiredFor: ['business_intelligence','growth_strategy','business_analytics','general'] },
  { key: 'products', label: 'Products', requiredFor: ['business_discovery','inventory_procurement','supplier_intelligence','sales_analysis','business_analytics','marketing','general'] },
  { key: 'customers', label: 'Customers', requiredFor: ['business_discovery','customer_engagement','sales_analysis','marketing','business_analytics','general'] },
  { key: 'orders', label: 'Orders', requiredFor: ['sales_analysis','inventory_procurement','customer_engagement','business_analytics','general'] },
  { key: 'debts', label: 'Debts', requiredFor: ['business_intelligence','business_analytics','general'] },
  { key: 'documents', label: 'Business documents', requiredFor: ['document_intelligence'] },
  { key: 'market_research', label: 'Market research evidence', requiredFor: ['market_research','partnership_outreach','growth_strategy'] },
];

const MIN_RECORDS = { sales: 5, expenses: 3, products: 3, customers: 3, orders: 3, debts: 1, documents: 1, market_research: 1 };
const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

function daysSpan(rows, dateKey){
  const times = (rows||[]).map(r => Date.parse(r?.[dateKey] || r?.time || r?.placed_at || r?.created_at || r?.date || r?.due_date || '')).filter(Number.isFinite);
  if (!times.length) return null;
  const min = Math.min(...times), max = Math.max(...times);
  return { earliest: new Date(min).toISOString().slice(0,10), latest: new Date(max).toISOString().slice(0,10), days: Math.max(0, Math.round((max-min)/86400000)) };
}

function countMissingFields(rows, fields){
  if (!rows || !rows.length) return { missing: 0, total: 0, ratio: 0 };
  let missing = 0; let total = 0;
  for (const r of rows.slice(0, 50)) {
    for (const f of fields) {
      total++;
      const v = r?.[f];
      if (v === null || v === undefined || String(v).trim() === '' || (typeof v === 'number' && !Number.isFinite(v))) missing++;
    }
  }
  return { missing, total, ratio: total ? missing/total : 0 };
}

function qualityFor(key, rows, denied){
  if (denied) return { status: 'denied', concerns: ['Not authorised for this dataset (RLS/permissions).'], coverage: null };
  const count = Array.isArray(rows) ? rows.length : 0;
  if (count === 0) return { status: 'unavailable', concerns: ['No records found for the selected period/scope.'], coverage: null };
  const concerns = [];
  const min = MIN_RECORDS[key] || 1;
  if (count < min) concerns.push(`Only ${count} record(s) available; at least ${min} recommended for reliable analysis.`);
  const checks = {
    sales: { dateKey:'time', fields:['total','time'], numeric:['total'] },
    expenses: { dateKey:'time', fields:['amount','time','category'], numeric:['amount'] },
    products: { dateKey:'created_at', fields:['name','price'], numeric:['price','stock'] },
    customers: { dateKey:'last_purchase', fields:['name'], numeric:['total_spent'] },
    orders: { dateKey:'placed_at', fields:['total','status'], numeric:['total'] },
    debts: { dateKey:'due_date', fields:['amount','status'], numeric:['amount'] },
  }[key];
  let coverage = null;
  if (checks) {
    coverage = daysSpan(rows, checks.dateKey);
    const miss = countMissingFields(rows, checks.fields);
    if (miss.ratio > 0.2) concerns.push(`Missing key fields in ~${Math.round(miss.ratio*100)}% of sampled records.`);
    for (const nf of (checks.numeric||[])) {
      const bad = rows.slice(0,50).filter(r => r?.[nf] !== undefined && r?.[nf] !== null && r?.[nf] !== '' && !Number.isFinite(Number(r[nf]))).length;
      if (bad > 0) concerns.push(`Non-numeric values found in '${nf}'.`);
    }
    if (key === 'sales' || key === 'expenses' || key === 'orders') {
      if (!coverage || coverage.days < 7) concerns.push('Date coverage is under 7 days; trend analysis may be weak.');
    }
  }
  if (key === 'products') {
    const names = rows.map(r=>String(r?.name||'').trim().toLowerCase()).filter(Boolean);
    const dup = names.length - new Set(names).size;
    if (dup > 0) concerns.push(`${dup} possible duplicate product name(s).`);
    const zeroPrice = rows.filter(r => n(r?.price) <= 0).length;
    if (zeroPrice > 0) concerns.push(`${zeroPrice} product(s) missing a valid selling price.`);
  }
  if (key === 'sales') {
    const zero = rows.filter(r => n(r?.total) <= 0).length;
    if (zero > 0) concerns.push(`${zero} sale record(s) with zero/missing total.`);
  }
  if (key === 'expenses') {
    const zero = rows.filter(r => n(r?.amount) <= 0).length;
    if (zero > 0) concerns.push(`${zero} expense record(s) with zero/missing amount.`);
  }
  const status = count === 0 ? 'unavailable' : (concerns.length > 0 || count < min ? 'insufficient' : 'available');
  return { status, concerns, coverage };
}

export function assessDataReadiness(input = {}){
  const mode = String(input.mode || 'general');
  const datasets = input.datasets || {};
  const deniedList = new Set([...(input.permission?.deniedDatasets||[]), ...Object.keys(datasets).filter(k=>datasets[k]?.denied)]);
  const hasDocumentInput = !!input.hasDocumentInput;
  const hasResearchEvidence = !!input.hasResearchEvidence;

  const perDataset = {};
  for (const def of DATASET_DEFS) {
    const key = def.key;
    let rows = [];
    let denied = deniedList.has(key);
    if (key === 'documents') { rows = hasDocumentInput ? [{type:'document_input'}] : []; denied = false; }
    else if (key === 'market_research') { rows = hasResearchEvidence ? [{type:'research_evidence'}] : []; denied = false; }
    else { const ds = datasets[key] || {}; rows = Array.isArray(ds.rows) ? ds.rows : []; denied = denied || !!ds.denied; }
    const q = qualityFor(key, rows, denied);
    const count = (key === 'documents' || key === 'market_research') ? (rows.length ? 1 : 0) : rows.length;
    perDataset[key] = {
      key, label: def.label,
      available: q.status === 'available',
      status: q.status, // available | insufficient | unavailable | denied
      recordCount: denied ? null : count,
      completeness: denied ? null : (q.status === 'available' ? 'good' : (q.status === 'insufficient' ? 'partial' : 'none')),
      relevantDateCoverage: q.coverage || null,
      dataQualityConcerns: q.concerns,
      requiredForThisAnalysis: def.requiredFor.includes(mode),
    };
  }

  const required = DATASET_DEFS.filter(d => d.requiredFor.includes(mode)).map(d=>d.key);
  const requiredPresent = required.filter(k => perDataset[k].status === 'available' || perDataset[k].status === 'insufficient');
  const requiredGood = required.filter(k => perDataset[k].status === 'available');
  const missingDatasets = DATASET_DEFS.filter(d => perDataset[d.key].status === 'unavailable').map(d => ({ key:d.key, label:d.label, requiredForThisAnalysis: d.requiredFor.includes(mode) }));
  const deniedDatasets = DATASET_DEFS.filter(d => perDataset[d.key].status === 'denied').map(d => ({ key:d.key, label:d.label, requiredForThisAnalysis: d.requiredFor.includes(mode) }));
  const insufficientDatasets = DATASET_DEFS.filter(d => perDataset[d.key].status === 'insufficient').map(d => ({ key:d.key, label:d.label, requiredForThisAnalysis: d.requiredFor.includes(mode), concerns: perDataset[d.key].dataQualityConcerns }));
  const dataQualityWarnings = Object.values(perDataset).flatMap(d => (d.dataQualityConcerns||[]).map(c => ({ dataset:d.label, key:d.key, concern:c, requiredForThisAnalysis:d.requiredForThisAnalysis })));

  const requiredCoverageScore = required.length ? (requiredPresent.length / required.length) : 1;
  const requiredQualityScore = required.length ? (requiredGood.length / required.length) : 1;
  const overallAvail = DATASET_DEFS.filter(d => ['available','insufficient'].includes(perDataset[d.key].status)).length / DATASET_DEFS.length;
  const readinessScore = Math.round((requiredCoverageScore * 50 + requiredQualityScore * 30 + overallAvail * 20));

  const allModes = Array.from(new Set(DATASET_DEFS.flatMap(d=>d.requiredFor)));
  const analysesThatCanRunReliably = [];
  const analysesThatRequireAdditionalInformation = [];
  for (const m of allModes) {
    const req = DATASET_DEFS.filter(d=>d.requiredFor.includes(m)).map(d=>d.key);
    const good = req.filter(k=>perDataset[k].status==='available').length;
    const present = req.filter(k=>['available','insufficient'].includes(perDataset[k].status)).length;
    if (req.length === 0 || good === req.length) analysesThatCanRunReliably.push(m);
    else analysesThatRequireAdditionalInformation.push({ mode:m, reason: present >= Math.ceil(req.length/2) ? 'Some required datasets are missing or insufficient.' : 'Most required datasets are missing or unavailable.', available:good, required:req.length });
  }

  const selectedMissingRequired = required.filter(k => ['unavailable','denied'].includes(perDataset[k].status)).map(k => perDataset[k].label);
  const canRunSelected = required.length === 0 || requiredPresent.length >= Math.max(1, Math.ceil(required.length / 2));

  return {
    readinessScore,
    scoreExplanation: 'Score = 50% required-dataset coverage + 30% required-dataset quality + 20% overall dataset availability. Measures data readiness only, not business success.',
    mode,
    canRunSelected,
    selectedAnalysis: { mode, requiredDatasets: required.map(k=>perDataset[k].label), missingRequired: selectedMissingRequired, sufficient: selectedMissingRequired.length === 0 },
    availableDatasets: Object.values(perDataset).filter(d=>d.status==='available').map(d=>({ key:d.key, label:d.label, recordCount:d.recordCount, relevantDateCoverage:d.relevantDateCoverage })),
    missingDatasets,
    deniedDatasets,
    insufficientDatasets,
    dataQualityWarnings,
    analysesThatCanRunReliably,
    analysesThatRequireAdditionalInformation,
    datasets: perDataset,
    notes: [
      'Missing data is reported as missing; it is never treated as zero.',
      'Readiness score reflects data coverage/quality only, not business performance.',
    ]
  };
}

export function buildReadinessSummary(readiness){
  if (!readiness) return 'No readiness assessment available.';
  const r = readiness;
  const missing = (r.missingDatasets||[]).filter(d=>d.requiredForThisAnalysis).map(d=>d.label);
  const denied = (r.deniedDatasets||[]).filter(d=>d.requiredForThisAnalysis).map(d=>d.label);
  const parts = [`Data readiness ${r.readinessScore}/100 for '${r.mode}'.`];
  if (missing.length) parts.push(`Missing required data: ${missing.join(', ')}.`);
  if (denied.length) parts.push(`Permission-denied required data: ${denied.join(', ')}.`);
  if (!missing.length && !denied.length) parts.push('Required datasets are present.');
  return parts.join(' ');
}
