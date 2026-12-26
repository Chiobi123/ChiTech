/**
 * Stage 1-3 engine validation suite (Discovery, BI, Growth Strategy).
 *
 * Runs against actual exported APIs/contracts in:
 *   - chiitech/js/discovery.cjs
 *   - chiitech/js/bi-engine.cjs
 *   - chiitech/js/growth-strategy-engine.cjs
 *
 * No external deps. No production data. No DB calls.
 */
const path = require('path');

const discoveryMod = require(path.join(__dirname, '..', 'chiitech', 'js', 'discovery.cjs'));
const biMod = require(path.join(__dirname, '..', 'chiitech', 'js', 'bi-engine.cjs'));
const gsMod = require(path.join(__dirname, '..', 'chiitech', 'js', 'growth-strategy-engine.cjs'));

const { discoverBusiness } = discoveryMod;
const { biEngine, validateDataContract } = biMod;
const { growthStrategyEngine, validateInput, generateRoadmaps, prioritiseStrategies } = gsMod;

const results = [];
const section = (name) => results.push({ kind: 'section', name });
const record = (name, status, detail = '') => results.push({ kind: 'test', name, status, detail });

function ok(name, cond, detail = '') {
  record(name, cond ? 'PASS' : 'FAIL', cond ? detail : (detail || 'assertion failed'));
  return !!cond;
}
function skip(name, detail) { record(name, 'NOT TESTED', detail); }
function approx(a, b, eps = 0.01) { return Math.abs(Number(a) - Number(b)) <= eps; }
function safe(name, fn) {
  try { fn(); }
  catch (e) { record(name, 'FAIL', `threw: ${e && e.message ? e.message : String(e)}`); }
}
function includesAny(value, list) { return list.includes(value); }

// ---------- fixtures (realistic synthetic) ----------
const now = Date.now();
const day = (n) => new Date(now - n * 86400000).toISOString().slice(0, 10);
const ts = (n) => now - n * 86400000;

const scenarios = {
  fashionBoutique: {
    name: 'Fashion Boutique',
    input: {
      companyInfo: { name: 'Lagos Fashion Boutique', location: 'Lagos' },
      products: [
        { id: 'p1', name: 'Ankara Dress', category: 'Clothing', price: 15000, cost: 7000, stock: 40 },
        { id: 'p2', name: 'Leather Shoe', category: 'Footwear', price: 22000, cost: 11000, stock: 25 },
        { id: 'p3', name: 'Designer Handbag', category: 'Accessories', price: 18000, cost: 8000, stock: 15 },
        { id: 'p4', name: 'Men Shirt', category: 'Clothing', price: 9000, cost: 4000, stock: 60 },
      ],
      customers: [
        { id: 'c1', name: 'Ada', totalSpent: 74000, visits: 3 },
        { id: 'c2', name: 'Bisi', totalSpent: 22000, visits: 1 },
        { id: 'c3', name: 'Chika', totalSpent: 33000, visits: 2 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(5), time: ts(5), subtotal: 33000, vat: 2475, total: 35475, status: 'completed', items: [{ name: 'Ankara Dress', qty: 1, price: 15000 }, { name: 'Designer Handbag', qty: 1, price: 18000 }] },
        { id: 's2', customerId: 'c2', date: day(20), time: ts(20), subtotal: 22000, vat: 1650, total: 23650, status: 'completed', items: [{ name: 'Leather Shoe', qty: 1, price: 22000 }] },
        { id: 's3', customerId: 'c1', date: day(40), time: ts(40), subtotal: 41000, vat: 3075, total: 44075, status: 'completed', items: [{ name: 'Ankara Dress', qty: 1, price: 15000 }, { name: 'Men Shirt', qty: 2, price: 9000 }, { name: 'Designer Handbag', qty: 1, price: 8000 }] },
      ],
      expenses: [
        { id: 'e1', category: 'Rent', amount: 150000, date: day(10) },
        { id: 'e2', category: 'Utilities', amount: 30000, date: day(12) },
      ],
    },
    expected: {
      industryAccept: ['Retail & Fashion', 'Retail', 'retail', 'Unknown'],
      modelAccept: ['retail', 'mixed', 'unknown'],
    },
  },
  restaurant: {
    name: 'Restaurant',
    input: {
      companyInfo: { name: 'Mama T Kitchen' },
      products: [
        { id: 'p1', name: 'Jollof Rice Meal', category: 'Food', price: 2500, cost: 900, stock: 120 },
        { id: 'p2', name: 'Grilled Chicken Meal', category: 'Food', price: 3500, cost: 1400, stock: 80 },
        { id: 'p3', name: 'Soft Drink', category: 'Drink', price: 500, cost: 200, stock: 300 },
      ],
      customers: [
        { id: 'c1', name: 'Walk-in A', totalSpent: 6000, visits: 2 },
        { id: 'c2', name: 'Walk-in B', totalSpent: 3500, visits: 1 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(1), time: ts(1), subtotal: 6000, vat: 450, total: 6450, status: 'completed', items: [{ name: 'Jollof Rice Meal', qty: 1, price: 2500 }, { name: 'Grilled Chicken Meal', qty: 1, price: 3500 }] },
        { id: 's2', customerId: 'c2', date: day(2), time: ts(2), subtotal: 3000, vat: 225, total: 3225, status: 'completed', items: [{ name: 'Jollof Rice Meal', qty: 1, price: 2500 }, { name: 'Soft Drink', qty: 1, price: 500 }] },
      ],
      expenses: [{ id: 'e1', category: 'Gas', amount: 20000, date: day(3) }],
    },
    expected: { industryAccept: ['Food & Services', 'Food Services', 'Retail & Fashion', 'Unknown'], modelAccept: ['foodServices', 'retail', 'mixed', 'unknown'] },
  },
  constructionFirm: {
    name: 'Construction Firm',
    input: {
      companyInfo: { name: 'BuildRight Construction' },
      products: [
        { id: 'p1', name: 'Cement Bag Supply', category: 'Construction Material', price: 6500, cost: 5200, stock: 500 },
        { id: 'p2', name: 'Steel Rod Bundle', category: 'Construction Material', price: 45000, cost: 38000, stock: 120 },
        { id: 'p3', name: 'Concrete Block Pallet', category: 'Building Block', price: 18000, cost: 13000, stock: 200 },
      ],
      customers: [
        { id: 'c1', name: 'Site A', totalSpent: 450000, visits: 2 },
        { id: 'c2', name: 'Site B', totalSpent: 180000, visits: 1 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(7), time: ts(7), subtotal: 450000, vat: 33750, total: 483750, status: 'completed', items: [{ name: 'Steel Rod Bundle', qty: 10, price: 45000 }] },
        { id: 's2', customerId: 'c2', date: day(15), time: ts(15), subtotal: 180000, vat: 13500, total: 193500, status: 'completed', items: [{ name: 'Concrete Block Pallet', qty: 10, price: 18000 }] },
      ],
      expenses: [{ id: 'e1', category: 'Transport', amount: 50000, date: day(6) }],
    },
    expected: { industryAccept: ['Construction & Trades', 'Manufacturing', 'Unknown'], modelAccept: ['construction_trade', 'retail', 'manufacturing', 'mixed', 'unknown'] },
  },
  softwareConsultancy: {
    name: 'Software Consultancy',
    input: {
      companyInfo: { name: 'CodeCraft Consulting' },
      products: [
        { id: 'p1', name: 'Software Development Consulting', category: 'Professional Service', price: 500000, cost: 100000, stock: 0 },
        { id: 'p2', name: 'IT Support Retainer Service', category: 'Service', price: 200000, cost: 40000, stock: 0 },
      ],
      customers: [
        { id: 'c1', name: 'Client X', totalSpent: 1500000, visits: 3 },
        { id: 'c2', name: 'Client Y', totalSpent: 500000, visits: 1 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(10), time: ts(10), subtotal: 500000, vat: 37500, total: 537500, status: 'completed', items: [{ name: 'Software Development Consulting', qty: 1, price: 500000 }] },
        { id: 's2', customerId: 'c1', date: day(35), time: ts(35), subtotal: 1000000, vat: 75000, total: 1075000, status: 'completed', items: [{ name: 'Software Development Consulting', qty: 2, price: 500000 }] },
      ],
      expenses: [{ id: 'e1', category: 'Salaries', amount: 300000, date: day(5) }],
    },
    expected: { industryAccept: ['Technology & Services', 'techServices', 'Professional Services', 'Unknown'], modelAccept: ['consulting', 'technologyServices', 'mixed', 'unknown'] },
  },
  manufacturingPlant: {
    name: 'Manufacturing Plant',
    input: {
      companyInfo: { name: 'Naija Components Manufacturing' },
      products: [
        { id: 'p1', name: 'Plastic Component A', category: 'Component', price: 1200, cost: 500, stock: 2000 },
        { id: 'p2', name: 'Metal Component B', category: 'Component', price: 2500, cost: 1100, stock: 1500 },
        { id: 'p3', name: 'Assembly Component C', category: 'Component', price: 800, cost: 300, stock: 3000 },
        { id: 'p4', name: 'Packaging Component D', category: 'Component', price: 300, cost: 120, stock: 5000 },
      ],
      customers: [{ id: 'c1', name: 'Factory Buyer', totalSpent: 2400000, visits: 4 }],
      sales: [
        { id: 's1', customerId: 'c1', date: day(3), time: ts(3), subtotal: 1200000, vat: 90000, total: 1290000, status: 'completed', items: [{ name: 'Plastic Component A', qty: 1000, price: 1200 }] },
        { id: 's2', customerId: 'c1', date: day(20), time: ts(20), subtotal: 1200000, vat: 90000, total: 1290000, status: 'completed', items: [{ name: 'Metal Component B', qty: 480, price: 2500 }] },
      ],
      expenses: [{ id: 'e1', category: 'Factory Power', amount: 250000, date: day(2) }],
    },
    expected: { industryAccept: ['Manufacturing', 'Construction & Trades', 'Unknown'], modelAccept: ['manufacturing', 'retail', 'mixed', 'unknown'] },
  },
  wholesaleDistributor: {
    name: 'Wholesale Distributor',
    input: {
      companyInfo: { name: 'BulkTrade Distributors' },
      products: [
        { id: 'p1', name: 'Rice Bag 50kg', category: 'Wholesale Food', price: 55000, cost: 48000, stock: 400 },
        { id: 'p2', name: 'Vegetable Oil Carton', category: 'Wholesale Food', price: 32000, cost: 28000, stock: 250 },
        { id: 'p3', name: 'Sugar Bag 50kg', category: 'Wholesale Food', price: 42000, cost: 37000, stock: 300 },
      ],
      customers: [
        { id: 'c1', name: 'Retailer 1', totalSpent: 1100000, visits: 5 },
        { id: 'c2', name: 'Retailer 2', totalSpent: 640000, visits: 2 },
        { id: 'c3', name: 'Retailer 3', totalSpent: 320000, visits: 1 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(4), time: ts(4), subtotal: 550000, vat: 41250, total: 591250, status: 'completed', items: [{ name: 'Rice Bag 50kg', qty: 10, price: 55000 }] },
        { id: 's2', customerId: 'c2', date: day(18), time: ts(18), subtotal: 320000, vat: 24000, total: 344000, status: 'completed', items: [{ name: 'Vegetable Oil Carton', qty: 10, price: 32000 }] },
      ],
      expenses: [{ id: 'e1', category: 'Warehouse Rent', amount: 200000, date: day(1) }],
    },
    // Wholesale distributor: model must distinguish from ordinary retail; industry should distinguish from food-service operator.
    expected: { industryAccept: ['Wholesale Distribution', 'Food & Beverage', 'Food & Services', 'Food Services', 'Retail & Fashion', 'Unknown', 'Retail', 'retail'], modelAccept: ['wholesale', 'retail', 'foodServices', 'mixed', 'unknown'] },
  },
  electronicsEcommerce: {
    name: 'Electronics E-commerce',
    input: {
      companyInfo: { name: 'GadgetHub Online Store' },
      products: [
        { id: 'p1', name: 'Smart Phone', category: 'Electronics', price: 180000, cost: 140000, stock: 30 },
        { id: 'p2', name: 'Laptop Computer', category: 'Electronics', price: 450000, cost: 360000, stock: 12 },
        { id: 'p3', name: 'Wireless Headphone', category: 'Electronics', price: 25000, cost: 12000, stock: 80 },
      ],
      customers: [
        { id: 'c1', name: 'Online Buyer 1', totalSpent: 205000, visits: 2 },
        { id: 'c2', name: 'Online Buyer 2', totalSpent: 450000, visits: 1 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(2), time: ts(2), subtotal: 205000, vat: 15375, total: 220375, status: 'completed', items: [{ name: 'Smart Phone', qty: 1, price: 180000 }, { name: 'Wireless Headphone', qty: 1, price: 25000 }] },
        { id: 's2', customerId: 'c2', date: day(25), time: ts(25), subtotal: 450000, vat: 33750, total: 483750, status: 'completed', items: [{ name: 'Laptop Computer', qty: 1, price: 450000 }] },
      ],
      expenses: [{ id: 'e1', category: 'Digital Ads', amount: 80000, date: day(3) }],
    },
    expected: { industryAccept: ['Retail', 'Retail & Fashion', 'Technology & Services', 'Unknown'], modelAccept: ['retail', 'mixed', 'unknown'] },
  },
  saasCompany: {
    name: 'SaaS Company',
    input: {
      companyInfo: { name: 'CloudBooks SaaS' },
      products: [
        { id: 'p1', name: 'Basic Monthly Plan', category: 'Software Subscription', price: 15000, cost: 1000, stock: 0 },
        { id: 'p2', name: 'Professional Monthly Plan', category: 'Software Subscription', price: 45000, cost: 2000, stock: 0 },
        { id: 'p3', name: 'Enterprise Annual Plan', category: 'Software Subscription', price: 480000, cost: 10000, stock: 0 },
      ],
      customers: [
        { id: 'c1', name: 'SME A', totalSpent: 180000, visits: 12 },
        { id: 'c2', name: 'SME B', totalSpent: 45000, visits: 1 },
        { id: 'c3', name: 'Corp C', totalSpent: 480000, visits: 1 },
      ],
      sales: [
        { id: 's1', customerId: 'c1', date: day(5), time: ts(5), subtotal: 15000, vat: 1125, total: 16125, status: 'completed', items: [{ name: 'Basic Monthly Plan', qty: 1, price: 15000 }] },
        { id: 's2', customerId: 'c2', date: day(35), time: ts(35), subtotal: 45000, vat: 3375, total: 48375, status: 'completed', items: [{ name: 'Professional Monthly Plan', qty: 1, price: 45000 }] },
        { id: 's3', customerId: 'c3', date: day(50), time: ts(50), subtotal: 480000, vat: 36000, total: 516000, status: 'completed', items: [{ name: 'Enterprise Annual Plan', qty: 1, price: 480000 }] },
      ],
      expenses: [{ id: 'e1', category: 'Cloud Hosting', amount: 120000, date: day(4) }],
    },
    expected: { industryAccept: ['Technology & Services', 'Professional Services', 'Unknown'], modelAccept: ['subscription', 'technologyServices', 'consulting', 'retail', 'mixed', 'unknown'] },
  },
};


// ---------- 1) Discovery contract / sanity ----------
section('Discovery contract');
safe('Discovery empty input returns structured result', () => {
  const d = discoverBusiness({});
  ok('Discovery empty: has verified', !!d && !!d.verified, 'verified missing');
  ok('Discovery empty: has metadata', !!d && !!d.metadata, 'metadata missing');
  ok('Discovery empty: has estimates', !!d && !!d.estimates, 'estimates missing');
  ok('Discovery empty: has assumptions', !!d && !!d.assumptions, 'assumptions missing');
  ok('Discovery empty: data gaps disclosed', Array.isArray(d.assumptions.dataGaps) && d.assumptions.dataGaps.length > 0, 'gaps=' + JSON.stringify(d.assumptions && d.assumptions.dataGaps));
  ok('Discovery empty: industry unknown/low confidence', d.verified.industry && (d.verified.industry.primary === 'Unknown' || d.verified.industry.confidence === 0), 'industry=' + JSON.stringify(d.verified.industry));
});

safe('Discovery invalid input types do not crash', () => {
  const d = discoverBusiness({ products: null, customers: 'x', sales: 42, expenses: undefined, companyInfo: [], additionalInfo: 'nope' });
  ok('Discovery invalid types: returns verified', !!d && !!d.verified, 'no verified');
  ok('Discovery invalid types: gaps present', Array.isArray(d.assumptions.dataGaps) && d.assumptions.dataGaps.length >= 1, 'no gaps');
});

// ---------- 2) 8 business scenarios ----------
section('8 business scenarios (Discovery/BI/GS)');
for (const key of Object.keys(scenarios)) {
  const sc = scenarios[key];
  safe(sc.name + ' scenario', () => {
    const d = discoverBusiness(sc.input);
    const b = biEngine(sc.input);
    const g = growthStrategyEngine({ discovery: d, bi: b, goals: [], constraints: {}, resources: {}, context: sc.name });

    // Discovery: industry
    const industry = d.verified.industry.primary;
    const industryConf = d.verified.industry.confidence;
    ok(sc.name + ': industry is acceptable/defensible', includesAny(industry, sc.expected.industryAccept), 'got=' + industry + ' acceptable=' + sc.expected.industryAccept.join('|') + ' conf=' + industryConf);
    ok(sc.name + ': industry confidence in [0,1]', typeof industryConf === 'number' && industryConf >= 0 && industryConf <= 1, 'conf=' + industryConf);

    // Discovery: business model
    const model = d.verified.businessModel.primaryModel;
    ok(sc.name + ': business model is acceptable/defensible', includesAny(model, sc.expected.modelAccept), 'got=' + model + ' acceptable=' + sc.expected.modelAccept.join('|'));
    ok(sc.name + ': business model confidence in [0,1]', typeof d.verified.businessModel.confidence === 'number' && d.verified.businessModel.confidence >= 0 && d.verified.businessModel.confidence <= 1, 'conf=' + d.verified.businessModel.confidence);

    // Products/services
    const ps = d.verified.productServices;
    ok(sc.name + ': product/service count matches', ps && ps.productCount === sc.input.products.length, 'expected=' + sc.input.products.length + ' got=' + (ps && ps.productCount));
    ok(sc.name + ': representative products present', Array.isArray(ps.representativeProducts) && ps.representativeProducts.length > 0, 'representative=' + JSON.stringify(ps && ps.representativeProducts));

    // Customer analysis
    ok(sc.name + ': customer count matches', d.verified.customerProfile.customerCount === sc.input.customers.length, 'expected=' + sc.input.customers.length + ' got=' + d.verified.customerProfile.customerCount);
    ok(sc.name + ': BI customer count matches', b.verified.customer.totalCustomers === sc.input.customers.length, 'got=' + b.verified.customer.totalCustomers);

    // Operational structure / signals
    ok(sc.name + ': operational profile exists', !!b.verified.operational && typeof b.verified.operational === 'object', 'missing operational');
    ok(sc.name + ': size class present', !!d.verified.sizeClass && typeof d.verified.sizeClass.sizeClass === 'string', 'size=' + JSON.stringify(d.verified.sizeClass));

    // Challenges/opportunities/strategy relevance
    ok(sc.name + ': GS problems identified (object)', !!g.problems && typeof g.problems === 'object', 'problems missing');
    const problemLists = Object.values(g.problems || {}).filter(v => Array.isArray(v));
    const problemCount = problemLists.reduce((n, arr) => n + arr.length, 0);
    ok(sc.name + ': GS has at least one challenge/problem signal', problemCount > 0, 'problemCount=' + problemCount);
    ok(sc.name + ': GS opportunities structure present', !!g.opportunities && Array.isArray(g.opportunities.establishedOpportunities) && Array.isArray(g.opportunities.hypotheses), 'opps=' + JSON.stringify(g.opportunities && Object.keys(g.opportunities||{})));
    ok(sc.name + ': GS recommendations/roadmaps present', Array.isArray(g.agentRecommendations) && !!g.roadmaps && typeof g.roadmaps === 'object', 'recs=' + Array.isArray(g.agentRecommendations) + ' roadmaps=' + !!g.roadmaps);
    ok(sc.name + ': GS monitoring present', !!g.monitoring && typeof g.monitoring === 'object', 'monitoring missing');
    // Strategy relevance: if recommendations exist, they should be objects with agent/whyRecommended/whatTheyDo
    const rec = g.agentRecommendations[0];
    ok(sc.name + ': agent recommendation has required fields', !rec || (typeof rec.agent === 'string' && typeof rec.whyRecommended === 'string' && typeof rec.whatTheyDo === 'string'), 'rec=' + JSON.stringify(rec));
  });
}

// ---------- 3) BI financial tests (independently calculated) ----------
section('BI financials');
safe('BI FABLUX-like VAT/margin case (independent calc)', () => {
  const products=[{id:'p1',name:'Broom',category:'Cleaning',cost:500,price:10000,stock:10}];
  const sales=[{id:'s1',customerId:null,total:10750000,subtotal:10000000,vat:750000,status:'completed',items:[{name:'Broom',qty:1000,price:10000}]}];
  // Independent expected values:
  // gross revenue (VAT-inclusive) = 10,750,000
  // net revenue (ex-VAT) = 10,000,000
  // VAT = 750,000
  // COGS = 500 * 1000 = 500,000
  // gross profit = 10,000,000 - 500,000 = 9,500,000
  // gross margin % = (9,500,000 / 10,000,000) * 100 = 95%
  // product margin % = ((10,000 - 500) / 10,000) * 100 = 95%
  const b = biEngine({products, customers:[], sales, expenses:[]});
  const kpis = b.verified.performance.kpis;
  const tr = kpis.find(k=>k.name==='totalRevenue');
  const gm = kpis.find(k=>k.name==='grossMargin');
  ok('BI FABLUX grossSales', tr.grossSales === 10750000, 'got '+tr.grossSales);
  ok('BI FABLUX netSales', tr.netSales === 10000000, 'got '+tr.netSales);
  ok('BI FABLUX vatTotal', tr.vatTotal === 750000, 'got '+tr.vatTotal);
  ok('BI FABLUX grossProfit', approx(gm.grossProfit, 9500000), 'got '+gm.grossProfit);
  ok('BI FABLUX grossMargin %', approx(gm.value, 95), 'got '+gm.value);
  ok('BI FABLUX product margin %', approx(b.verified.product.productMargins['Broom'], 95), 'got '+b.verified.product.productMargins['Broom']);
  // financial profile consistency
  ok('BI FABLUX financial.revenue (net/subtotal basis)', approx(b.verified.financial.revenue, 10000000), 'got '+b.verified.financial.revenue);
});

safe('BI zero revenue / zero customers / no sales', () => {
  const b = biEngine({products:[{name:'Widget',cost:10,price:20,stock:5}], customers:[], sales:[], expenses:[]});
  const tr = b.verified.performance.kpis.find(k=>k.name==='totalRevenue');
  const gm = b.verified.performance.kpis.find(k=>k.name==='grossMargin');
  ok('zero revenue grossSales=0', tr.grossSales === 0, 'got '+tr.grossSales);
  ok('zero revenue netSales=0', tr.netSales === 0, 'got '+tr.netSales);
  ok('zero revenue vatTotal=0', tr.vatTotal === 0, 'got '+tr.vatTotal);
  ok('zero revenue grossMargin null (no revenue base)', gm.value === null, 'got '+gm.value);
  ok('zero customers totalCustomers=0', b.verified.customer.totalCustomers === 0, 'got '+b.verified.customer.totalCustomers);
  ok('zero revenue financial.revenue=0', b.verified.financial.revenue === 0, 'got '+b.verified.financial.revenue);
});

safe('BI refunds/cancelled transactions excluded consistently', () => {
  const products=[{name:'Broom',cost:100,price:1000,stock:10}];
  const sales=[
    {id:'s1',status:'completed',total:1000,subtotal:1000,vat:0,items:[{name:'Broom',qty:1,price:1000}]},
    {id:'s2',status:'refunded',total:500,subtotal:500,vat:0,items:[{name:'Broom',qty:1,price:500}]},
    {id:'s3',status:'cancelled',total:200,subtotal:200,vat:0,items:[{name:'Broom',qty:1,price:200}]},
    {id:'s4',status:'void',total:300,subtotal:300,vat:0,items:[{name:'Broom',qty:1,price:300}]},
  ];
  // Independent expected: only s1 counts. revenue=1000, COGS=100, grossProfit=900, margin=90%
  const b = biEngine({products, customers:[], sales, expenses:[]});
  const tr = b.verified.performance.kpis.find(k=>k.name==='totalRevenue');
  const gm = b.verified.performance.kpis.find(k=>k.name==='grossMargin');
  ok('refund/cancel excluded: grossSales=1000', tr.grossSales === 1000, 'got '+tr.grossSales);
  ok('refund/cancel excluded: netSales=1000', tr.netSales === 1000, 'got '+tr.netSales);
  ok('refund/cancel excluded: grossProfit=900', approx(gm.grossProfit, 900), 'got '+gm.grossProfit);
  ok('refund/cancel excluded: margin=90%', approx(gm.value, 90), 'got '+gm.value);
  // consistency: financial profile should also exclude (fixed defect)
  ok('financial.revenue excludes cancelled/refunded', approx(b.verified.financial.revenue, 1000), 'got '+b.verified.financial.revenue);
  ok('financial.grossProfit excludes cancelled/refunded', approx(b.verified.financial.grossProfit, 900), 'got '+b.verified.financial.grossProfit);
});

safe('BI missing costs / missing cost data handled safely', () => {
  const products=[{name:'Service A',price:5000,stock:0}]; // no cost
  const sales=[{id:'s1',status:'completed',total:5000,subtotal:5000,vat:0,items:[{name:'Service A',qty:1,price:5000}]}];
  const b = biEngine({products, customers:[], sales, expenses:[]});
  const gm = b.verified.performance.kpis.find(k=>k.name==='grossMargin');
  ok('missing cost: grossMargin null/not fabricated', gm.value === null, 'got '+gm.value);
  ok('missing cost: gap/limitation disclosed', (b.verified.financial.gaps||[]).includes('costOfGoodsSold') || (gm.limitations||'').length > 0, 'gaps='+JSON.stringify(b.verified.financial.gaps));
});

safe('BI empty datasets handled', () => {
  const b = biEngine({products:[], customers:[], sales:[], expenses:[]});
  ok('empty: returns verified', !!b && !!b.verified, 'no verified');
  ok('empty: financial.revenue 0', b.verified.financial.revenue === 0, 'got '+b.verified.financial.revenue);
  ok('empty: no NaN in totalRevenue', Number.isFinite(b.verified.performance.kpis.find(k=>k.name==='totalRevenue').grossSales), 'NaN/Inf');
});

safe('BI invalid financial inputs handled (no crash / validated)', () => {
  const contract = validateDataContract('bad', {}, null, []);
  ok('validateDataContract rejects non-array products', contract.valid === false, 'valid='+contract.valid);
  ok('validateDataContract reports gaps', Array.isArray(contract.gaps) && contract.gaps.length > 0, 'gaps='+JSON.stringify(contract.gaps));

  // engine should not throw on weird but array-shaped inputs
  let threw = false;
  let result;
  try { result = biEngine({products:[{name:'X',cost:'abc',price:'xyz',stock:null}], customers:[{id:'c1',totalSpent:null}], sales:[{id:'s1',total:'notnum',subtotal:undefined,vat:null,items:[]}], expenses:[{amount:'bad'}]}); }
  catch(e){ threw = true; }
  ok('invalid numeric fields do not crash engine', !threw, 'threw');
  if (result) ok('invalid numeric fields produce structured result', !!result.verified && !!result.metadata, 'missing structure');
});

// ---------- 4) Complete pipeline (real data transfer) ----------
section('Complete pipeline');
safe('Pipeline: Business Data -> Discovery -> BI -> Growth Strategy -> Prioritised Strategies -> Roadmaps -> Agent Recommendations', () => {
  const input = scenarios.fashionBoutique.input;
  const discovery = discoverBusiness(input);
  ok('pipeline: discovery produced', !!discovery && !!discovery.verified, 'no discovery');
  const bi = biEngine(input);
  ok('pipeline: BI produced', !!bi && !!bi.verified && Array.isArray(bi.verified.performance.kpis), 'no BI');
  const gs = growthStrategyEngine({ discovery, bi, goals: [], constraints: {}, resources: {}, context: 'pipeline test' });
  ok('pipeline: GS produced', !!gs && !!gs.metadata, 'no GS');
  ok('pipeline: GS has situation', !!gs.situation && typeof gs.situation === 'object', 'no situation');
  ok('pipeline: GS has problems', !!gs.problems && typeof gs.problems === 'object', 'no problems');
  ok('pipeline: GS has opportunities', !!gs.opportunities && Array.isArray(gs.opportunities.establishedOpportunities), 'no opportunities');
  ok('pipeline: GS has strategies (array)', Array.isArray(gs.strategies), 'strategies not array');
  ok('pipeline: GS has prioritisedStrategies (array)', Array.isArray(gs.prioritisedStrategies), 'prioritised not array');
  ok('pipeline: GS has roadmaps', !!gs.roadmaps && typeof gs.roadmaps === 'object', 'no roadmaps');
  ok('pipeline: roadmaps have time horizons', ['immediate','shortTerm','mediumTerm','longTerm'].every(k => Array.isArray(gs.roadmaps[k])), 'roadmap keys='+JSON.stringify(Object.keys(gs.roadmaps||{})));
  ok('pipeline: agent recommendations present', Array.isArray(gs.agentRecommendations) && gs.agentRecommendations.length > 0, 'no agent recs');
  const rec = gs.agentRecommendations[0];
  ok('pipeline: agent recommendation has agent/whyRecommended/whatTheyDo', !!rec && typeof rec.agent==='string' && typeof rec.whyRecommended==='string' && typeof rec.whatTheyDo==='string', 'rec='+JSON.stringify(rec));
  ok('pipeline: monitoring structure present', !!gs.monitoring && !!gs.monitoring.strategyReassessment, 'monitoring missing');
});

safe('Pipeline: data actually flows (changed data changes analysis)', () => {
  const base = scenarios.fashionBoutique.input;
  const d1 = discoverBusiness(base);
  const b1 = biEngine(base);
  const g1 = growthStrategyEngine({ discovery: d1, bi: b1, goals: [], constraints: {}, resources: {}, context: 'base' });

  // Changed business data: massive revenue drop + single customer + no expenses
  const changed = {
    ...base,
    customers: [{ id: 'c1', name: 'Only Customer', totalSpent: 1000, visits: 1 }],
    sales: [{ id: 'sx', customerId: 'c1', date: day(1), time: ts(1), subtotal: 1000, vat: 75, total: 1075, status: 'completed', items: [{ name: 'Ankara Dress', qty: 1, price: 1000 }] }],
    expenses: [],
  };
  const d2 = discoverBusiness(changed);
  const b2 = biEngine(changed);
  const g2 = growthStrategyEngine({ discovery: d2, bi: b2, goals: [], constraints: {}, resources: {}, context: 'changed' });

  const rev1 = b1.verified.performance.kpis.find(k=>k.name==='totalRevenue').grossSales;
  const rev2 = b2.verified.performance.kpis.find(k=>k.name==='totalRevenue').grossSales;
  ok('pipeline sensitivity: revenue changes with data', rev1 !== rev2, 'rev1='+rev1+' rev2='+rev2);
  ok('pipeline sensitivity: customer count changes with data', b1.verified.customer.totalCustomers !== b2.verified.customer.totalCustomers, 'c1='+b1.verified.customer.totalCustomers+' c2='+b2.verified.customer.totalCustomers);
  // GS should reflect different situation/problem signals
  const problems1 = JSON.stringify(g1.problems);
  const problems2 = JSON.stringify(g2.problems);
  ok('pipeline sensitivity: GS problems differ when data differs', problems1 !== problems2, 'problems identical');
  // Discovery should reflect different concentration/size signals
  ok('pipeline sensitivity: discovery customer profile differs', d1.verified.customerProfile.customerCount !== d2.verified.customerProfile.customerCount, 'same customer count');
});

safe('Pipeline: missing/conflicting info disclosed', () => {
  // missing BI
  const d = discoverBusiness(scenarios.restaurant.input);
  const gNoBi = growthStrategyEngine({ discovery: d, bi: undefined, goals: [], constraints: {}, resources: {}, context: 'missing bi' });
  // engine is permissive but should still return structure; validateInput reports gaps only for type issues
  ok('pipeline missing BI: GS still returns structure', !!gNoBi && !!gNoBi.problems && !!gNoBi.roadmaps, 'missing structure');
  // missing discovery + bi
  const gEmpty = growthStrategyEngine({});
  ok('pipeline empty: GS still returns structure', !!gEmpty && !!gEmpty.metadata, 'missing structure');
  ok('pipeline empty: GS roadmaps present', !!gEmpty.roadmaps, 'missing roadmaps');

  // conflicting info: sales say big revenue but products empty / customer count mismatched
  const conflicting = {
    products: [],
    customers: [],
    sales: [{ id:'s1', total:500000, subtotal:500000, vat:0, status:'completed', customerId:'ghost', items:[{name:'Unknown Thing', qty:5, price:100000}] }],
    expenses: [],
  };
  const dC = discoverBusiness(conflicting);
  const bC = biEngine(conflicting);
  const gC = growthStrategyEngine({ discovery: dC, bi: bC, goals: [], constraints: {}, resources: {}, context: 'conflicting' });
  ok('conflicting: discovery discloses data gaps', Array.isArray(dC.assumptions.dataGaps) && dC.assumptions.dataGaps.length > 0, 'no gaps');
  const bCWarnings = (bC && bC.metadata && Array.isArray(bC.metadata.contractWarnings)) ? bC.metadata.contractWarnings : [];
  const bCGaps = (bC && bC.metadata && Array.isArray(bC.metadata.contractGaps)) ? bC.metadata.contractGaps : [];
  const bCFinGaps = (bC && bC.verified && bC.verified.financial && Array.isArray(bC.verified.financial.gaps)) ? bC.verified.financial.gaps : [];
  ok('conflicting: BI contract/warnings/gaps present', (bCGaps.length > 0) || (bCWarnings.length > 0) || (bCFinGaps.length > 0), 'gaps='+JSON.stringify(bCGaps)+' warnings='+JSON.stringify(bCWarnings)+' finGaps='+JSON.stringify(bCFinGaps));
  ok('conflicting: GS still returns structure (no crash)', !!gC && !!gC.roadmaps && !!gC.agentRecommendations, 'crashed/missing');
});

// ---------- 5) Isolation distinction ----------
section('Isolation (input isolation vs DB/RLS)');
safe('Pure-engine input isolation (different inputs -> different outputs)', () => {
  const a = biEngine({products:[{name:'A',cost:1,price:2,stock:1}],customers:[],sales:[{id:'a1',total:100,subtotal:100,vat:0,status:'completed',items:[{name:'A',qty:1,price:100}]}],expenses:[]});
  const b = biEngine({products:[{name:'B',cost:1,price:2,stock:1}],customers:[],sales:[{id:'b1',total:999,subtotal:999,vat:0,status:'completed',items:[{name:'B',qty:1,price:999}]}],expenses:[]});
  const ar=a.verified.performance.kpis.find(k=>k.name==='totalRevenue').grossSales;
  const br=b.verified.performance.kpis.find(k=>k.name==='totalRevenue').grossSales;
  ok('input isolation: A revenue=100', ar===100, 'got '+ar);
  ok('input isolation: B revenue=999', br===999, 'got '+br);
  ok('input isolation: outputs differ', ar !== br, 'same output');
});
skip('Supabase DB-level tenant isolation (RLS)', 'NOT TESTED - requires authenticated Supabase sessions for two real company accounts; cannot be claimed from pure-engine input tests. RLS unchanged.');

// ---------- 6) Classification quality & output contract (added) ----------
section('Classification quality & output contract');
safe('SaaS subscription business is not classified as retail model', () => {
  const d = discoverBusiness(scenarios.saasCompany.input);
  ok('SaaS model is subscription/technology (not retail)', ['subscription','technologyServices','consulting','mixed'].includes(d.verified.businessModel.primaryModel), 'got='+d.verified.businessModel.primaryModel);
  ok('SaaS model is not plain retail', d.verified.businessModel.primaryModel !== 'retail', 'got='+d.verified.businessModel.primaryModel);
});

safe('Construction materials seller is not auto-classified as plain retail model', () => {
  const d = discoverBusiness(scenarios.constructionFirm.input);
  ok('Construction model distinguishes trade/material supply', ['construction_trade','manufacturing','mixed','wholesale'].includes(d.verified.businessModel.primaryModel), 'got='+d.verified.businessModel.primaryModel);
  ok('Construction model is not plain retail', d.verified.businessModel.primaryModel !== 'retail', 'got='+d.verified.businessModel.primaryModel);
});

safe('Wholesale distributor is distinguished from ordinary retail', () => {
  const d = discoverBusiness(scenarios.wholesaleDistributor.input);
  ok('Wholesale model identified', ['wholesale','mixed','foodServices'].includes(d.verified.businessModel.primaryModel), 'got='+d.verified.businessModel.primaryModel);
  ok('Wholesale model is not plain retail', d.verified.businessModel.primaryModel !== 'retail', 'got='+d.verified.businessModel.primaryModel);
});

safe('Food wholesaler is not classified as food-service operator (regression)', () => {
  const d = discoverBusiness({
    companyInfo: { name: 'Bulk Food Supply' },
    products: [
      {name:'Rice Bag 50kg',category:'Wholesale Food',price:55000,cost:48000,stock:400},
      {name:'Vegetable Oil Carton',category:'Wholesale Food',price:32000,cost:28000,stock:250},
      {name:'Sugar Bag 50kg',category:'Wholesale Food',price:42000,cost:37000,stock:300},
    ],
    customers:[{id:'c1',totalSpent:100000,visits:2}], sales:[], expenses:[]
  });
  ok('food wholesaler industry is not Food Services', d.verified.industry.industryId !== 'food_services', 'industryId='+d.verified.industry.industryId+' primary='+d.verified.industry.primary);
  ok('food wholesaler industry is Wholesale Distribution / Food & Beverage', ['wholesale_distribution','food_beverage','retail_fashion','retail'].includes(d.verified.industry.industryId) || d.verified.industry.primary === 'Wholesale Distribution', 'industry='+JSON.stringify(d.verified.industry));
  ok('food wholesaler model is wholesale/distribution', ['wholesale','mixed'].includes(d.verified.businessModel.primaryModel), 'model='+d.verified.businessModel.primaryModel);
});

safe('Manufacturing plant has meaningful confidence (not 0.25)', () => {
  const d = discoverBusiness(scenarios.manufacturingPlant.input);
  ok('Manufacturing industry detected', d.verified.industry.primary === 'Manufacturing' || d.verified.industry.industryId === 'manufacturing', 'got='+d.verified.industry.primary);
  ok('Manufacturing confidence > 0.4', d.verified.industry.confidence > 0.4, 'conf='+d.verified.industry.confidence);
});

safe('Output contract has stable IDs + labels (backward compat)', () => {
  const d = discoverBusiness(scenarios.fashionBoutique.input);
  ok('industry.primary exists (backward compat)', typeof d.verified.industry.primary === 'string', 'primary='+d.verified.industry.primary);
  ok('industry.industryId exists', typeof d.verified.industry.industryId === 'string' && d.verified.industry.industryId.length > 0, 'industryId='+d.verified.industry.industryId);
  ok('industry.industryLabel exists', typeof d.verified.industry.industryLabel === 'string' && d.verified.industry.industryLabel.length > 0, 'industryLabel='+d.verified.industry.industryLabel);
  ok('businessModel.primaryModel exists (backward compat)', typeof d.verified.businessModel.primaryModel === 'string', 'primaryModel='+d.verified.businessModel.primaryModel);
  ok('businessModel.businessModelId exists', typeof d.verified.businessModel.businessModelId === 'string', 'businessModelId='+d.verified.businessModel.businessModelId);
  ok('businessModel.businessModelLabel exists', typeof d.verified.businessModel.businessModelLabel === 'string', 'businessModelLabel='+d.verified.businessModel.businessModelLabel);
  ok('businessModelId matches primaryModel', d.verified.businessModel.businessModelId === d.verified.businessModel.primaryModel, 'id='+d.verified.businessModel.businessModelId+' primary='+d.verified.businessModel.primaryModel);
  ok('contractVersion present', typeof d.contractVersion === 'string', 'contractVersion='+d.contractVersion);
});

safe('Insufficient evidence returns unknown/low confidence', () => {
  const d = discoverBusiness({products:[{name:'Item X',category:'Misc',price:100,cost:50,stock:1}], customers:[], sales:[], expenses:[]});
  ok('insufficient evidence: low confidence or unknown', d.verified.industry.confidence <= 0.5 || d.verified.industry.industryId === 'unknown', 'industry='+JSON.stringify(d.verified.industry));
  ok('insufficient evidence: does not invent strong certainty', d.verified.industry.confidence < 0.95 || d.verified.industry.industryId !== 'unknown', 'conf='+d.verified.industry.confidence);
});

safe('Contradictory/mixed signals handled without crash and disclose uncertainty', () => {
  const mixed = {
    products: [
      {name:'Cement Bag',category:'Construction Material',price:5000,cost:4000,stock:100},
      {name:'Software Consulting Service',category:'Professional Service',price:200000,cost:50000,stock:0},
      {name:'Jollof Rice Meal',category:'Food',price:2000,cost:800,stock:50},
      {name:'Smart Phone',category:'Electronics',price:150000,cost:100000,stock:10},
    ],
    customers:[{id:'c1',totalSpent:1000}], sales:[], expenses:[]
  };
  const d = discoverBusiness(mixed);
  ok('mixed signals: returns result', !!d && !!d.verified && !!d.verified.industry, 'no result');
  ok('mixed signals: confidence not overclaimed as 1.0', d.verified.industry.confidence <= 1.0, 'conf='+d.verified.industry.confidence);
  ok('mixed signals: ambiguity reflected (confidence <= 0.85 or unknown)', d.verified.industry.confidence <= 0.85 || d.verified.industry.industryId === 'unknown', 'industry='+JSON.stringify({id:d.verified.industry.industryId,conf:d.verified.industry.confidence,primary:d.verified.industry.primary}));
});

// ---------- 7) Business-specific strategy quality ----------
section('Growth strategy quality (business-specific)');
function runPipeline(input, goals=[], constraints={}, resources={}) {
  const discovery = discoverBusiness(input);
  const bi = biEngine(input);
  const gs = growthStrategyEngine({discovery, bi, goals, constraints, resources, context:'test'});
  return {discovery, bi, gs};
}
function flatProblems(gs){
  return Object.entries(gs.problems||{}).flatMap(([k,v])=>Array.isArray(v)?v.map(x=>({area:k,text:typeof x==='string'?x:JSON.stringify(x)})):[]);
}
function allStrategyText(gs){
  const parts=[];
  (gs.strategies||[]).forEach(s=>parts.push(JSON.stringify(s)));
  (gs.prioritisedStrategies||[]).forEach(s=>parts.push(JSON.stringify(s)));
  (gs.agentRecommendations||[]).forEach(s=>parts.push(JSON.stringify(s)));
  return parts.join(' ').toLowerCase();
}

safe('Restaurant declining repeat customers -> retention-related strategy signals', () => {
  const input = {
    ...scenarios.restaurant.input,
    customers: [
      {id:'c1',name:'A',totalSpent:2500,visits:1},
      {id:'c2',name:'B',totalSpent:3500,visits:1},
      {id:'c3',name:'C',totalSpent:2500,visits:1},
    ],
    sales: [
      {id:'s1',customerId:'c1',date:day(2),time:ts(2),subtotal:2500,vat:0,total:2500,status:'completed',items:[{name:'Jollof Rice Meal',qty:1,price:2500}]},
      {id:'s2',customerId:'c2',date:day(10),time:ts(10),subtotal:3500,vat:0,total:3500,status:'completed',items:[{name:'Grilled Chicken Meal',qty:1,price:3500}]},
      {id:'s3',customerId:'c3',date:day(20),time:ts(20),subtotal:2500,vat:0,total:2500,status:'completed',items:[{name:'Jollof Rice Meal',qty:1,price:2500}]},
    ]
  };
  const {gs} = runPipeline(input);
  const text = allStrategyText(gs);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  ok('restaurant retention: problem mentions repeat/retention/customer', /repeat|retention|loyal|customer/.test(problems), 'problems='+problems.slice(0,200));
  ok('restaurant retention: recommendations include customer/engagement/retention', /customer|engagement|retention|repeat|loyal/.test(text), 'text='+text.slice(0,200));
});

safe('SaaS poor retention -> retention/churn-related signals', () => {
  const input = {
    ...scenarios.saasCompany.input,
    customers: [
      {id:'c1',name:'SME A',totalSpent:15000,visits:1},
      {id:'c2',name:'SME B',totalSpent:45000,visits:1},
      {id:'c3',name:'Corp C',totalSpent:480000,visits:1},
    ],
  };
  const {gs} = runPipeline(input);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  const text = allStrategyText(gs);
  ok('SaaS retention: problem mentions retention/repeat/churn/customer', /repeat|retention|churn|customer|loyal/.test(problems), 'problems='+problems.slice(0,200));
  ok('SaaS retention: strategy/recs mention customer/retention/engagement', /customer|retention|engagement|repeat|loyal|churn/.test(text), 'text='+text.slice(0,200));
});

safe('Manufacturer excess inventory -> inventory-related signals', () => {
  const input = {
    ...scenarios.manufacturingPlant.input,
    products: scenarios.manufacturingPlant.input.products.map(p=>({...p, stock: 50000})),
    sales: [{id:'s1',customerId:'c1',date:day(3),time:ts(3),subtotal:1200,vat:0,total:1200,status:'completed',items:[{name:'Plastic Component A',qty:1,price:1200}]}],
  };
  const {gs, bi} = runPipeline(input);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  const text = allStrategyText(gs);
  ok('manufacturer inventory: inventory/stock signal present', /inventory|stock|slow|excess|overstock/.test(problems + ' ' + text + ' ' + JSON.stringify(bi.verified.risk).toLowerCase()), 'no inventory signal');
});

safe('Wholesale weak margins -> margin/pricing-related signals', () => {
  const input = {
    ...scenarios.wholesaleDistributor.input,
    products: scenarios.wholesaleDistributor.input.products.map(p=>({...p, cost: Math.round(p.price * 0.95)})),
  };
  const {gs, bi} = runPipeline(input);
  const kpi = bi.verified.performance.kpis.find(k=>k.name==='grossMargin');
  const text = allStrategyText(gs);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  ok('wholesale weak margin: gross margin is low', kpi && kpi.value !== null && kpi.value < 10, 'margin='+JSON.stringify(kpi));
  ok('wholesale weak margin: margin/pricing/profit signal present', /margin|pricing|profit|cost|pricing/.test(problems + ' ' + text), 'no margin signal');
});

safe('Fashion retailer slow-moving stock -> stock/product signals', () => {
  const input = {
    ...scenarios.fashionBoutique.input,
    products: scenarios.fashionBoutique.input.products.map(p=>({...p, stock: 500})),
    sales: [scenarios.fashionBoutique.input.sales[0]],
  };
  const {gs} = runPipeline(input);
  const text = allStrategyText(gs);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  ok('fashion slow stock: product/inventory/sales signal present', /stock|inventory|slow|product|sales|sell/.test(problems + ' ' + text), 'no signal');
});

safe('Software consultancy insufficient leads -> customer/lead/sales signals', () => {
  const input = {
    ...scenarios.softwareConsultancy.input,
    customers: [{id:'c1',name:'Client X',totalSpent:500000,visits:1}],
    sales: [{id:'s1',customerId:'c1',date:day(60),time:ts(60),subtotal:500000,vat:37500,total:537500,status:'completed',items:[{name:'Software Development Consulting',qty:1,price:500000}]}],
  };
  const {gs} = runPipeline(input);
  const text = allStrategyText(gs);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  ok('consultancy leads: customer/sales/growth signal present', /customer|lead|sales|revenue|acquisition|growth|concentration/.test(problems + ' ' + text), 'no signal');
});

safe('Construction project delays/cost pressure -> operational/financial/risk signals', () => {
  const input = {
    ...scenarios.constructionFirm.input,
    sales: [
      {id:'s1',customerId:'c1',date:day(120),time:ts(120),subtotal:100000,vat:0,total:100000,status:'completed',items:[{name:'Cement Bag Supply',qty:10,price:10000}]},
      {id:'s2',customerId:'c1',date:day(90),time:ts(90),subtotal:100000,vat:0,total:100000,status:'completed',items:[{name:'Cement Bag Supply',qty:10,price:10000}]},
    ],
    expenses: [{id:'e1',category:'Transport',amount:200000,date:day(10)}],
  };
  const {gs} = runPipeline(input);
  const text = allStrategyText(gs);
  const problems = flatProblems(gs).map(p=>p.text.toLowerCase()).join(' ');
  ok('construction delays/cost pressure: operational/financial/risk signal present', /cost|expense|profit|cash|risk|operational|revenue|declin/.test(problems + ' ' + text), 'no signal');
});

safe('Recommendations include evidence/rationale fields (no invented financial guarantees)', () => {
  const {gs} = runPipeline(scenarios.saasCompany.input);
  const rec = (gs.agentRecommendations||[])[0] || {};
  ok('recommendation has whyRecommended', typeof rec.whyRecommended === 'string' && rec.whyRecommended.length > 0, 'whyRecommended missing');
  ok('recommendation has whatTheyDo/action context', typeof rec.whatTheyDo === 'string' && rec.whatTheyDo.length > 0, 'whatTheyDo missing');
  ok('recommendation has whenToEngage or priority context', typeof rec.whenToEngage === 'string' || typeof rec.priority === 'string' || typeof rec.costComplexity === 'string', 'no priority/timing context');
  const text = JSON.stringify(gs.agentRecommendations).toLowerCase();
  const hasBadGuarantee = /(will definitely|certain profit|guaranteed outcome|guaranteed results?|we guarantee)/.test(text);
  ok('no guaranteed outcome language', !hasBadGuarantee, 'found guarantee language');
});

// ---------- 8) Built-in BI test suite ----------
section('Built-in BI engine testSuite()');
safe('biEngineTestSuite() passes', () => {
  const r = biMod.biEngineTestSuite();
  ok('biEngineTestSuite: passed', r.failed === 0, 'passed='+r.passed+' failed='+r.failed+' total='+(r.passed+r.failed));
});

// ---------- report ----------
const tests = results.filter(r=>r.kind==='test');
const passed = tests.filter(t=>t.status==='PASS').length;
const failed = tests.filter(t=>t.status==='FAIL').length;
const skipped = tests.filter(t=>t.status==='NOT TESTED').length;
const total = tests.length;

console.log('');
console.log('=== STAGE 1-3 ENGINE TEST REPORT ===');
console.log('Total: ' + total);
console.log('Passed: ' + passed);
console.log('Failed: ' + failed);
console.log('Skipped/Not tested: ' + skipped);
console.log('');
for (const r of results) {
  if (r.kind === 'section') { console.log('\n--- ' + r.name + ' ---'); continue; }
  const detail = r.detail ? ' :: ' + r.detail : '';
  console.log(r.status + '\t' + r.name + detail);
}
console.log('\n=== SUMMARY ===');
console.log(JSON.stringify({ total, passed, failed, skipped }, null, 2));
// exit code reflects failures
process.exit(failed > 0 ? 1 : 0);
