/* ChiiTech Growth Strategy Engine
 * ====================================
 * Deterministic, rule-based engine for generating business growth strategies.
 * Combines outputs from Business Discovery Engine and Business Intelligence Engine
 * with business goals, constraints, resources and context.
 *
 * Independently testable. No ChiiTech runtime dependencies.
 * Data passed as plain JS objects; no Supabase/client calls within engine.
 *
 * Dependency direction:
 *   Independent Engines → ChiiTech Integration → ChiiTech Application
 *   This engine does NOT import ChiiTech frontend, auth or database modules.
 */

/* ============================================================ */
/* INPUT CONTRACT AND VALIDATION                                */

/** Standardised input contract for the Growth Strategy Engine.
 * All fields are optional — the engine degrades gracefully when data is missing.
 * Returns {valid, gaps, warnings}.
 */
function validateInput({
  discovery,
  bi,
  goals,
  constraints,
  resources,
  context
} = {}) {
  const gaps = [];
  const warnings = [];

  // discovery: output from Business Discovery Engine
  if (discovery !== undefined && typeof discovery !== 'object') {
    gaps.push('discovery');
    warnings.push('discovery must be an object or undefined');
  }
  if (discovery && discovery.verified && discovery.verified.industry) {
    // Basic sanity: industry should have a primary label
    if (discovery.verified.industry.primary === undefined) {
      gaps.push('discovery.verified.industry.primary');
      warnings.push('discovery industry primary label missing');
    }
  }

  // bi: output from Business Intelligence Engine
  if (bi !== undefined && typeof bi !== 'object') {
    gaps.push('bi');
    warnings.push('bi must be an object or undefined');
  }
  if (bi && bi.verified && bi.verified.kpis) {
    // Basic sanity: kpis should be an array
    if (!Array.isArray(bi.verified.kpis)) {
      gaps.push('bi.verified.kpis');
      warnings.push('bi kpis must be an array');
    }
  }

  // goals: business goals object
  if (goals !== undefined && typeof goals !== 'object') {
    gaps.push('goals');
    warnings.push('goals must be an object or undefined');
  }

  // constraints: business constraints object
  if (constraints !== undefined && typeof constraints !== 'object') {
    gaps.push('constraints');
    warnings.push('constraints must be an object or undefined');
  }

  // resources: available resources object
  if (resources !== undefined && typeof resources !== 'object') {
    gaps.push('resources');
    warnings.push('resources must be an object or undefined');
  }

  // context: business context string
  if (context !== undefined && typeof context !== 'string') {
    gaps.push('context');
    warnings.push('context must be a string or undefined');
  }

  const valid = gaps.length === 0;

  return {
    valid,
    gaps,
    warnings,
  };
}

/* ============================================================ */
/* BUSINESS SITUATION ASSESSMENT                                */

/** Assess the current business situation using Discovery and BI outputs.
 * Returns {condition, strengths, weaknesses, growthBarriers,
 *   operationalChallenges, opportunities}.
 */
function assessBusinessSituation({ discovery, bi } = {}) {
  const condition = {
    overall: 'unknown',
    revenueStatus: 'unknown',
    customerHealth: 'unknown',
    productHealth: 'unknown',
    financialHealth: 'unknown',
  };

  const strengths = [];
  const weaknesses = [];
  const growthBarriers = [];
  const operationalChallenges = [];
  const opportunities = [];
  const warnings = [];

  // Assess from Discovery output
  if (discovery && discovery.verified) {
    const industry = discovery.verified.industry.primary || 'Unknown';
    const businessModel = discovery.verified.businessModel.primaryModel || 'unknown';
    const sizeClass = discovery.verified.sizeClass.sizeClass || 'unknown';

    // Revenue-related strengths/weaknesses
    if (discovery.verified.industry.primary) {
      strengths.push(`Operating in ${industry} industry with established ${businessModel} model`);
    }

    // Size assessment
    if (sizeClass === 'micro') {
      weaknesses.push('Micro business: limited scale may constrain growth initiatives');
      growthBarriers.push('Limited resource base for expansion');
    } else if (sizeClass === 'small') {
      strengths.push('Small business: agile decision-making and pivot capability');
      growthBarriers.push('Small customer base and revenue stream constraints');
    } else if (sizeClass === 'medium') {
      strengths.push('Medium business: established market presence and operational capacity');
    }

    // Product diversity assessment
    const productDiversity = discovery.verified.productDiversity;
    if (productDiversity && productDiversity.diversity === 'high') {
      strengths.push('High product diversity: reduced reliance on single product lines');
    } else if (productDiversity && productDiversity.diversity === 'low') {
      weaknesses.push('Low product diversity: concentrated risk on few product lines');
      growthBarriers.push('Limited product portfolio for cross-selling and upselling');
    }
  }

  // Assess from BI output
  if (bi && bi.verified) {
    const kpis = bi.verified.kpis || [];

    // Revenue KPI assessment
    const revenueKpi = kpis.find(k => k.name === 'totalRevenue');
    if (revenueKpi) {
      const revenue = revenueKpi.value;
      if (revenue && revenue > 0) {
        condition.revenueStatus = 'active';
        strengths.push(`Generating revenue of ₦${revenue.toLocaleString('en-NG')}`);
      } else {
        weaknesses.push('No revenue recorded: sales data may be missing or zero-baseline');
        growthBarriers.push('Zero or missing revenue: cannot assess growth potential');
      }
    }

    // Customer KPI assessment
    const repeatKpi = kpis.find(k => k.name === 'repeatPurchaseRate');
    if (repeatKpi) {
      const rate = repeatKpi.value;
      if (rate !== undefined && rate > 0.5) {
        strengths.push('Strong repeat purchase rate: ' + Math.round(rate * 100) + '% of customers return');
      } else if (rate !== undefined && rate > 0) {
        weaknesses.push('Low repeat purchase rate: ' + Math.round(rate * 100) + '% of customers return');
        growthBarriers.push('Customer retention: high churn or one-time purchase pattern');
      }
    }

    // Gross margin KPI assessment
    const grossMarginKpi = kpis.find(k => k.name === 'grossMargin');
    if (grossMarginKpi && grossMarginKpi.value !== null) {
      const margin = grossMarginKpi.value;
      if (margin > 0.25) {
        strengths.push('Healthy gross margin: ' + Math.round(margin * 100) + '% profit after COGS');
      } else if (margin > 0) {
        weaknesses.push('Thin gross margin: ' + Math.round(margin * 100) + '% profit after COGS');
        growthBarriers.push('Low profitability constrains reinvestment for growth');
      }
    }

    // Customer concentration assessment
    const custHhiKpi = kpis.find(k => k.name === 'customerConcentrationHHI');
    if (custHhiKpi) {
      const hhi = custHhiKpi.value;
      if (hhi > 0.25) {
        weaknesses.push('High customer concentration: top customer risk');
        growthBarriers.push('Customer concentration: loss of single customer would significantly impact revenue');
      } else if (hhi > 0.15) {
        warnings.push('Moderate customer concentration: monitor top customer dependency');
      }
    }

    // Repeat purchase rate from customer profile
    const repeatRate = bi.verified.customer?.repeatPurchaseRate;
    if (repeatRate !== undefined) {
      const ratePct = Math.round(repeatRate * 100);
      if (ratePct > 50) {
        strengths.push('High customer loyalty: ' + ratePct + '% repeat purchase rate');
      } else if (ratePct > 0) {
        weaknesses.push('Low customer loyalty: ' + ratePct + '% repeat purchase rate');
        growthBarriers.push('Customer retention: ' + ratePct + '% of customers make repeat purchases');
      }
    }
  }

  // If we have insufficient data for a full assessment
  const dataAvailability = (!discovery || !discovery.verified) && (!bi || !bi.verified);
  if (dataAvailability) {
    weaknesses.push('Insufficient data: no Discovery or Business Intelligence engine outputs available');
    warnings.push('Cannot assess business situation without Discovery or BI engine data');
  }

  return {
    condition,
    strengths,
    weaknesses,
    growthBarriers,
    operationalChallenges,
    opportunities,
    warnings,
  };
}

/* ============================================================ */
/* PROBLEM IDENTIFICATION                                         */

/** Identify business problems supported by evidence from Discovery and BI outputs.
 * Returns {revenueProblems, customerProblems, marketingProblems,
 *   productProblems, inventoryProblems, operationalProblems,
 *   financialRisks, marketPositioningProblems}.
 */
function identifyProblems({ discovery, bi } = {}) {
  const revenueProblems = [];
  const customerProblems = [];
  const marketingProblems = [];
  const productProblems = [];
  const inventoryProblems = [];
  const operationalProblems = [];
  const financialRisks = [];
  const marketPositioningProblems = [];

  // Revenue problems from BI
  if (bi && bi.verified) {
    const revenueKpi = bi.verified.kpis?.find(k => k.name === 'totalRevenue');
    const grossMarginKpi = bi.verified.kpis?.find(k => k.name === 'grossMargin');

    if (revenueKpi && revenueKpi.value === 0) {
      revenueProblems.push('Zero revenue recorded: sales data may be missing, all transactions voided, or business has no sales activity');
    } else if (revenueKpi && revenueKpi.value && revenueKpi.value > 0) {
      // Check for thin margins as indirect revenue problem
      const marginKpi = bi.verified.kpis?.find(k => k.name === 'grossMargin');
      if (marginKpi && marginKpi.value !== null && marginKpi.value < 0.1) {
        revenueProblems.push('Revenue with very thin gross margin (' + Math.round(marginKpi.value * 100) + '%): high volume needed for profitability');
      }
    }

    // Customer concentration as revenue problem
    const custHhiKpi = bi.verified.kpis?.find(k => k.name === 'customerConcentrationHHI');
    if (custHhiKpi && custHhiKpi.value > 0.25) {
      revenueProblems.push('High customer concentration: top customer contributes significant revenue share, loss would cause major impact');
    }

    // Repeat purchase rate issues
    const repeatKpi = bi.verified.kpis?.find(k => k.name === 'repeatPurchaseRate');
    if (repeatKpi && repeatKpi.value !== undefined && repeatKpi.value < 0.2) {
      revenueProblems.push('Low repeat purchase rate: ' + Math.round(repeatKpi.value * 100) + '% of customers make repeat purchases, indicating one-time buyer pattern');
    }
  }

  // Customer problems from BI
  if (bi && bi.verified && bi.verified.customer) {
    const customer = bi.verified.customer;
    if (customer.repeatPurchaseRate !== undefined) {
      const rate = customer.repeatPurchaseRate;
      if (rate !== undefined && rate < 0.2) {
        customerProblems.push('Low customer retention: ' + Math.round(rate * 100) + '% of customers make repeat purchases');
      }
    }
    if (customer.totalCustomers !== undefined && customer.totalCustomers < 5) {
      customerProblems.push('Very small customer base: ' + customer.totalCustomers + ' customers limits growth potential and market reach');
    }
    if (customer.averageSpending !== undefined && customer.averageSpending > 0) {
      // High average spending with low customer count = concentration risk
      if ((bi.verified.kpis?.find(k => k.name === 'customerConcentrationHHI')?.value || 0) > 0.25) {
        customerProblems.push('Small high-spending customer base: ' + customer.totalCustomers + ' customers with high average spending but concentrated revenue');
      }
    }
  }

  // Product problems from BI
  if (bi && bi.verified && bi.verified.product) {
    const product = bi.verified.product;
    if (product.costDataCoverage !== undefined && product.costDataCoverage < 30) {
      productProblems.push('Limited cost data coverage: ' + product.costDataCoverage + '% of products have cost records, preventing accurate margin analysis');
    }
    if (product.lowStock && product.lowStock.length > 0) {
      productProblems.push(product.lowStock.length + ' product(s) below reorder level: inventory risk and potential stockouts');
    }
    if (product.bestSelling && product.bestSelling.length > 0) {
      // Check if best-selling products are few
      if (product.bestSelling.length < 3 && product.productMargins && Object.keys(product.productMargins).length > 0) {
        productProblems.push('Few best-selling products: revenue concentration on limited product range');
      }
    }
  }

  // Inventory problems
  if (bi && bi.verified && bi.verified.operational) {
    const operational = bi.verified.operational;
    if (operational.outstandingItems && operational.outstandingItems.length > 0) {
      inventoryProblems.push(operational.outstandingItems.length + ' product(s) at or below reorder level: inventory depletion risk');
    }
    if (operational.replenishmentIndicators) {
      const hasReorderAlert = operational.replenishmentIndicators.some(i => i.toLowerCase().includes('reorder') || i.toLowerCase().includes('stockout'));
      if (hasReorderAlert) {
        inventoryProblems.push('Replenishment alerts active: products require immediate attention');
      }
    }
  }

  // Operational problems
  if (bi && bi.verified && bi.verified.risk) {
    const risk = bi.verified.risk;
    if (risk.riskLevels) {
      const lowCount = Object.values(risk.riskLevels).filter(v => v === 'low').length;
      const totalCount = Object.values(risk.riskLevels).length;
      if (totalCount > 0 && lowCount < totalCount) {
        operationalProblems.push(totalCount - lowCount + ' risk area(s) identified: ' + Object.entries(risk.riskLevels).filter(([k, v]) => v !== 'low').map(([k]) => k).join(', '));
      }
    }
    if (risk.incompleteRecords && risk.incompleteRecords.length > 0) {
      operationalProblems.push(risk.incompleteRecords.length + ' incomplete data item(s): ' + risk.incompleteRecords.map(r => r.description || r.area).join('; '));
    }
  }

  // Financial risks
  if (bi && bi.verified && bi.verified.risk) {
    const risk = bi.verified.risk;
    if (risk.riskLevels) {
      if (risk.riskLevels.revenueConcentration && risk.riskLevels.revenueConcentration !== 'low') {
        financialRisks.push('Revenue concentration risk: ' + risk.riskLevels.revenueConcentration + ' concentration level');
      }
      if (risk.riskLevels.customerConcentration && risk.riskLevels.customerConcentration !== 'low') {
        financialRisks.push('Customer concentration risk: ' + risk.riskLevels.customerConcentration + ' concentration level');
      }
    }
    if (risk.decliningSales) {
      financialRisks.push('Declining sales detected: ' + risk.decliningSales);
    }
    if (risk.expenseAnomalies && risk.expenseAnomalies.length > 0) {
      financialRisks.push(risk.expenseAnomalies.length + ' expense anomaly(s): flagged records require review');
    }
  }

  // Market positioning problems (from Discovery industry analysis)
  if (discovery && discovery.verified && discovery.verified.industry) {
    const industry = discovery.verified.industry.primary;
    // Simple heuristics based on industry
    const industryLower = industry.toLowerCase();
    if (industryLower.includes('retail') || industryLower.includes('fashion')) {
      if (!discovery.verified.businessModel.primaryModel || discovery.verified.businessModel.primaryModel === 'unknown') {
        marketPositioningProblems.push('Unclear business model: retail fashion business model not explicitly classified');
      }
    }
  }

  return {
    revenueProblems,
    customerProblems,
    marketingProblems,
    productProblems,
    inventoryProblems,
    operationalProblems,
    financialRisks,
    marketPositioningProblems,
  };
}

/* ============================================================ */
/* OPPORTUNITY IDENTIFICATION                                    */

/** Identify growth opportunities from Discovery and BI outputs.
 * Distinguishes established opportunities from hypotheses.
 * Returns {establishedOpportunities, hypotheses}.
 */
function identifyOpportunities({ discovery, bi, goals, constraints } = {}) {
  const establishedOpportunities = [];
  const hypotheses = [];

  // Helper: add established opportunity
  const addEstablished = (title, evidence, recommendation, resourcesNeeded, difficulty, dependencies, risks, successIndicators) => {
    establishedOpportunities.push({
      title,
      evidence,
      recommendation,
      resourcesNeeded,
      difficulty,
      dependencies,
      risks,
      successIndicators,
      type: 'established',
    });
  };

  // Helper: add hypothesis
  const addHypothesis = (title, evidence, recommendation, resourcesNeeded, difficulty, dependencies, risks, successIndicators) => {
    hypotheses.push({
      title,
      evidence,
      recommendation,
      resourcesNeeded,
      difficulty,
      dependencies,
      risks,
      successIndicators,
      type: 'hypothesis',
    });
  };

  // From BI: Revenue growth opportunities
  if (bi && bi.verified) {
    const revenueKpi = bi.verified.kpis?.find(k => k.name === 'totalRevenue');
    const grossMarginKpi = bi.verified.kpis?.find(k => k.name === 'grossMargin');
    const repeatKpi = bi.verified.kpis?.find(k => k.name === 'repeatPurchaseRate');
    const concentrationKpi = bi.verified.kpis?.find(k => k.name === 'customerConcentrationHHI');

    // Opportunity: Increase average transaction value
    if (revenueKpi && revenueKpi.value > 0) {
      addEstablished(
        'Increase average transaction value',
        'Current revenue of ₦' + revenueKpi.value.toLocaleString('en-NG') + ' across ' + (bi.verified.sales?.volume || 0) + ' transactions',
        'Implement product bundling, premium tier offerings, or strategic add-on sales at checkout',
        'Low: product bundles require minimal development; premium tiers require offer design',
        'Low to Medium',
        'Existing product catalog, checkout system',
        'Potential revenue increase without additional customer acquisition',
        ['Average transaction value increase of 10-20% would translate to proportional revenue growth']
      );
    }

    // Opportunity: Improve repeat purchase rate
    if (repeatKpi && repeatKpi.value !== undefined) {
      const rate = repeatKpi.value;
      if (rate !== undefined && rate > 0 && rate < 0.5) {
        addEstablished(
          'Improve customer repeat purchase rate',
          'Current repeat purchase rate of ' + Math.round(rate * 100) + '%: ' + (rate > 0.2 ? 'Room for improvement' : 'Significant retention opportunity'),
          'Implement loyalty program, post-purchase follow-up, or subscription model for recurring orders',
          'Medium: loyalty program design and implementation; subscription model requires offer structure',
          'Medium',
          'Customer data, loyalty platform, email/SMS capability',
          'Improved customer lifetime value and predictable recurring revenue',
          ['Repeat purchase rate increase of 15-25% would significantly improve revenue stability']
        );
      }
    }

    // Opportunity: Reduce customer concentration
    if (concentrationKpi && concentrationKpi.value > 0.15 && concentrationKpi.value <= 0.25) {
      addEstablished(
        'Diversify customer base',
        'Moderate customer concentration (HHI: ' + concentrationKpi.value.toFixed(4) + '): ' + (concentrationKpi.value > 0.2 ? 'high' : 'moderate') + ' dependency risk',
        'Implement targeted marketing to new customer segments, referral programs, or geographic expansion',
        'Medium: marketing campaign development and launch',
        'Medium',
        'Marketing budget, customer segments data, channels',
        'Reduced revenue concentration risk and more stable revenue stream',
        ['Customer concentration HHI reduction to below 0.15 would indicate successful diversification']
      );
    }

    // Opportunity: Improve gross margin
    if (grossMarginKpi && grossMarginKpi.value !== null && grossMarginKpi.value > 0) {
      if (grossMarginKpi.value < 0.4) {
        addEstablished(
          'Improve gross margin',
          'Current gross margin of ' + Math.round(grossMarginKpi.value * 100) + '%: room for improvement in profitability',
          'Optimize product pricing, reduce COGS through supplier negotiation, or streamline operations',
          'Medium: pricing review requires market research; supplier negotiation requires procurement effort; streamlining requires operational analysis',
          'Medium',
          'Product cost data, market pricing data, operational processes',
          'Improved profitability and reinvestment capacity for growth',
          ['Gross margin improvement of 10 percentage points would significantly increase operating capacity']
        );
      }
    }
  }

  // From Discovery: Industry-specific opportunities
  if (discovery && discovery.verified) {
    const industry = discovery.verified.industry.primary;
    const industryLower = industry.toLowerCase();
    const businessModel = discovery.verified.businessModel.primaryModel || 'unknown';

    // Retail/e-commerce opportunities
    if (industryLower.includes('retail') || industryLower.includes('fashion') || industryLower.includes('e-commerce')) {
      if (businessModel === 'retail' || businessModel === 'e-commerce') {
        addEstablished(
          'Expand product catalog',
          'Current product range limited: ' + (discovery.verified.productDiversity?.diversity || 'unknown') + ' diversity detected',
          'Add complementary product lines, seasonal collections, or supplier diversification',
          'Medium: supplier research and onboarding; product design and listing',
          'Medium',
          'Product sourcing channels, design resources, supplier relationships',
          'Increased average order value and customer retention through broader selection',
          ['Product catalog expansion to 2x current size would increase average order value']
        );

        addHypothesis(
          'Launch online storefront',
          'Current sales channel(s) identified: ' + (discovery.verified.businessModel.primaryModel || 'not specified'),
          'Move from physical/wholesale to omnichannel with dedicated e-commerce platform',
          'High: e-commerce platform development, payment integration, logistics setup',
          'High',
          'E-commerce platform, payment gateway, logistics partner, digital marketing',
          'New sales channel reaching broader market',
          ['Online store launch followed by 3-month growth trajectory would expand customer reach']
        );
      }
    }

    // Manufacturing opportunities
    if (industryLower.includes('manufacturing') || industryLower.includes('production')) {
      addEstablished(
        'Optimize production efficiency',
        'Manufacturing/operation data available with ' + (discovery.verified.businessModel.primaryModel || 'not specified') + ' model',
        'Analyze production workflow, reduce waste, implement lean manufacturing principles',
        'Low to Medium: workflow analysis and waste reduction workshops',
        'Low',
        'Production data, workflow observation, lean manufacturing expertise',
        'Reduced per-unit costs and increased throughput',
        ['10% production efficiency improvement would directly increase margin']
      );

      addHypothesis(
        'Expand product line',
        'Current product offerings identified',
        'Introduce new product variants or related product categories',
        'Medium: product development, tooling, quality assurance',
        'Medium',
        'Product design, manufacturing capability, quality systems',
        'Additional revenue streams from new product categories',
        ['Successful product line extension would tap adjacent customer segments']
      );
    }

    // SaaS/Technology opportunities
    if (industryLower.includes('technology') || industryLower.includes('saas') || industryLower.includes('consulting')) {
      addEstablished(
        'Implement subscription pricing',
        'Current business model: ' + businessModel,
        'Transition or optimize recurring revenue model with tiered subscription plans',
        'Low to Medium: pricing model redesign, customer communication',
        'Low',
        'Current customer base, pricing research, communication channels',
        'Predictable recurring revenue and improved customer lifetime value',
        ['Subscription transition would improve revenue predictability by 30-40%']
      );

      addHypothesis(
        'Digital transformation initiative',
        'Current operational model assessed',
        'Implement digital tools, automation, or customer self-service portals',
        'High: software selection, employee training, process reengineering',
        'High',
        'Software solutions, training resources, change management',
        'Increased operational efficiency and competitive advantage',
        ['Digital transformation would reduce operational costs by 20-30% over 12 months']
      );
    }
  }

  // From goals/constraints if provided
  if (goals) {
    if (goals.includes && goals.includes('revenue growth')) {
      // Check if we already have a revenue growth opportunity
      const existing = establishedOpportunities.find(o => o.title.includes('revenue growth'));
      if (!existing) {
        addEstablished(
          'Revenue growth strategy',
          'Business goal: revenue growth',
          'Develop comprehensive revenue growth plan based on all available data',
          'Medium: strategy development, cross-functional alignment',
          'Medium',
          'All available business data, cross-functional team',
          'Measurable revenue growth in next planning period',
          ['Strategy documented with quarterly targets and KPIs']
        );
      }
    }

    if (goals.includes && goals.includes('customer acquisition')) {
      const existing = establishedOpportunities.find(o => o.title.includes('customer acquisition'));
      if (!existing) {
        addEstablished(
          'Customer acquisition campaign',
          'Business goal: customer acquisition',
          'Develop targeted acquisition campaigns based on ideal customer profile',
          'Medium: campaign development, media buying, creative production',
          'Medium',
          'Marketing budget, customer persona data, acquisition channels',
          'Measurable customer acquisition and growth in customer base',
          ['Campaign launch with defined target CAC and conversion rates']
        );
      }
    }

    if (goals.includes && goals.includes('inventory optimisation')) {
      const existing = establishedOpportunities.find(o => o.title.includes('inventory'));
      if (!existing) {
        addEstablished(
          'Inventory optimisation',
          'Business goal: inventory optimisation',
          'Implement just-in-time inventory, safety stock recalibration, or demand forecasting',
          'Medium: inventory system analysis, forecasting model development',
          'Medium',
          'Inventory records, sales history, demand forecasting tools',
          'Reduced carrying costs and improved cash flow',
          ['Inventory carrying cost reduction of 15-20% while maintaining service level']
        );
      }
    }
  }

  // Default opportunities when data is very limited
  if (!establishedOpportunities.length && !hypotheses.length) {
    addHypothesis(
      'Baseline growth assessment',
      'Insufficient data for specific opportunity identification',
      'Conduct comprehensive business assessment to identify growth levers and improvement areas',
      'Low: business assessment and data gap analysis',
      'Low',
      'Business data collection and assessment',
      'Identified growth opportunities and prioritized action areas',
      ['Assessment report with prioritized growth levers']
    );
  }

  return {
    establishedOpportunities,
    hypotheses,
  };
}

/* ============================================================ */
/* STRATEGY GENERATION                                            */

/** Generate a growth strategy for a specific opportunity.
 * Returns {title, problemOrOpportunity, supportingEvidence,
 *   recommendedAction, reasonForRecommendation, expectedImpact,
 *   requiredResources, implementationDifficulty, dependencies,
 *   potentialRisks, successIndicators}.
 */
function generateStrategy( opportunity, discovery, bi, goals, constraints, resources ) {
  // Extract key information from the opportunity
  const title = opportunity.title;
  const type = opportunity.type;

  // Build supporting evidence from available data
  const evidenceParts = [];
  if (discovery && discovery.verified) {
    evidenceParts.push('Discovery: ' + discovery.verified.industry.primary + ' industry, ' + discovery.verified.businessModel.primaryModel + ' model, ' + discovery.verified.sizeClass.sizeClass + ' business');
    if (discovery.verified.productDiversity) {
      evidenceParts.push('Product diversity: ' + discovery.verified.productDiversity.diversity);
    }
  }
  if (bi && bi.verified) {
    const kpis = bi.verified.kpis || [];
    const kpiDescriptions = kpis.filter(k => k.value !== null && k.value !== undefined).map(k => k.name + ': ' + (k.value === undefined ? 'N/A' : (typeof k.value === 'number' ? '₦' + k.value.toLocaleString('en-NG') : k.value)));
    if (kpiDescriptions.length > 0) {
      evidenceParts.push('BI KPIs: ' + kpiDescriptions.join(', '));
    }
  }
  if (goals) {
    evidenceParts.push('Goals: ' + JSON.stringify(goals));
  }
  if (constraints) {
    evidenceParts.push('Constraints: ' + JSON.stringify(constraints));
  }

  let supportingEvidence = evidenceParts.join('; ');
  if (evidenceParts.length === 0) {
    supportingEvidence = 'Based on available business data from Discovery and Business Intelligence engines';
  }

  let recommendedAction = '';
  let reasonForRecommendation = '';
  let expectedImpact = '';
  let requiredResources = '';
  let implementationDifficulty = '';
  let dependencies = [];
  let potentialRisks = [];
  let successIndicators = [];

  // Generate strategy based on opportunity type and title
  if (type === 'established') {
    // For established opportunities, use the opportunity's built-in data
    recommendedAction = opportunity.recommendation || 'Review and implement recommended actions';
    reasonForRecommendation = opportunity.evidence ? 'Supported by: ' + opportunity.evidence : 'Supported by available business data';
    expectedImpact = opportunity.successIndicators ? opportunity.successIndicators.slice(0,1) : 'Measurable improvement';
    requiredResources = opportunity.resourcesNeeded || 'Available business data and analysis';
    implementationDifficulty = opportunity.difficulty || 'Medium';
    dependencies = opportunity.dependencies || [];
    potentialRisks = opportunity.risks || [];
    successIndicators = opportunity.successIndicators || ['Measurable business improvement'];

    // Enhance with actual data if available
    if (bi && bi.verified) {
      const revenueKpi = bi.verified.kpis?.find(k => k.name === 'totalRevenue');
      if (revenueKpi && revenueKpi.value) {
        expectedImpact = 'Revenue impact: based on current revenue of ₦' + revenueKpi.value.toLocaleString('en-NG');
      }
    }
  } else {
    // For hypotheses, provide structured guidance
    recommendedAction = opportunity.recommendation || 'Further research and data collection required';
    reasonForRecommendation = 'Hypothesis based on available data; requires validation';
    expectedImpact = 'Potential growth opportunity; requires validation';
    requiredResources = opportunity.resourcesNeeded || 'Additional data and analysis';
    implementationDifficulty = opportunity.difficulty || 'Medium';
    dependencies = opportunity.dependencies || [];
    potentialRisks = opportunity.risks || [];
    successIndicators = opportunity.successIndicators || ['Validated hypothesis, implementable recommendation'];
  }

  return {
    title,
    problemOrOpportunity: title,
    supportingEvidence: supportingEvidence,
    recommendedAction,
    reasonForRecommendation,
    expectedImpact,
    requiredResources,
    implementationDifficulty,
    dependencies,
    potentialRisks,
    successIndicators,
  };
}

/* ============================================================ */
/* STRATEGY PRIORITISATION                                        */

/** Prioritise strategies using transparent criteria.
 * Returns ranked strategies with priority explanations.
 */
function prioritiseStrategies(strategies, resources, constraints) {
  // Default criteria weights
  const defaultWeights = {
    potentialImpact: 0.35,
    urgency: 0.25,
    implementationEffort: 0.2,
    costImplications: 0.15,
    confidence: 0.05,
  };

  // If we have resources and constraints data, adjust weights
  // Higher resources → weight effort less
  // Tight constraints → weight cost more
  let weights = { ...defaultWeights };
  if (resources) {
    if (resources.budget && resources.budget < 5000) {
      weights.costImplications = 0.3;
      weights.urgency = 0.3;
    }
  }
  if (constraints) {
    if (constraints.timeLimit) {
      weights.urgency = 0.35;
    }
  }

  // Score each strategy
  const scoredStrategies = strategies.map((strategy, index) => {
    let score = 0;

    // Potential impact (0-1 scale)
    const impactScore = strategy.expectedImpact && 
      (strategy.expectedImpact.includes('Revenue') || strategy.expectedImpact.includes('profit') || strategy.expectedImpact.includes('growth')) 
      ? 0.8 : 0.5;
    score += impactScore * weights.potentialImpact;

    // Urgency (0-1 scale) - estimate from difficulty and constraints
    const urgencyScore = strategy.implementationDifficulty === 'High' ? 0.3 :
                       strategy.implementationDifficulty === 'Medium' ? 0.5 : 0.7;
    score += urgencyScore * weights.urgency;

    // Implementation effort inverse (lower difficulty = higher score)
    const effortScore = strategy.implementationDifficulty === 'High' ? 0.2 :
                       strategy.implementationDifficulty === 'Medium' ? 0.5 : 0.8;
    score += effortScore * weights.implementationEffort;

    // Cost implications inverse
    const costScore = strategy.requiredResources && 
      strategy.requiredResources.includes('Low') ? 0.8 :
      strategy.requiredResources && strategy.requiredResources.includes('Medium') ? 0.5 : 0.3;
    score += costScore * weights.costImplications;

    // Confidence in evidence
    const confidenceScore = strategy.supportingEvidence && strategy.supportingEvidence.includes('BI KPIs') ? 0.8 : 0.5;
    score += confidenceScore * weights.confidence;

    return {
      strategy,
      score,
      rank: index + 1,
      priorityExplanation: 'Priority ' + (index + 1) + ': Score ' + score.toFixed(2) + ' based on weighted criteria (impact: ' + (weights.potentialImpact * 100) + '%, urgency: ' + (weights.urgency * 100) + '%, effort: ' + (weights.implementationEffort * 100) + '%, cost: ' + (weights.costImplications * 100) + '%, confidence: ' + (weights.confidence * 100) + '%)',
    };
  });

  // Sort by score descending
  scoredStrategies.sort((a, b) => b.score - a.score);

  // Re-rank
  scoredStrategies.forEach((s, i) => {
    s.rank = i + 1;
    s.priorityExplanation = 'Priority ' + (i + 1) + ': Score ' + s.score.toFixed(2) + ' based on weighted criteria (impact: ' + (weights.potentialImpact * 100) + '%, urgency: ' + (weights.urgency * 100) + '%, effort: ' + (weights.implementationEffort * 100) + '%, cost: ' + (weights.costImplications * 100) + '%, confidence: ' + (weights.confidence * 100) + '%)';
  });

  return scoredStrategies;
}

/* ============================================================ */
/* IMPLEMENTATION ROADMAPS                                        */

/** Generate implementation roadmap divided by time horizon.
 * Returns {immediate, shortTerm, mediumTerm, longTerm}.
 */
function generateRoadmaps(strategies, resources, constraints) {
  const immediate = [];
  const shortTerm = [];
  const mediumTerm = [];
  const longTerm = [];

  strategies.forEach(strategy => {
    const difficulty = strategy.implementationDifficulty;
    const title = strategy.title;

    // Immediate: Low difficulty, quick wins
    if (difficulty === 'Low') {
      immediate.push({
        objective: 'Quick win: ' + title,
        steps: ['Implement recommended action', 'Monitor initial results'],
        dependencies: strategy.dependencies || [],
        resources: 'Available now',
        successIndicator: 'Initial results within 2-4 weeks',
        completionCriteria: 'Action implemented and early metrics observed',
      });
    }
    // Short-term: Medium difficulty, 1-3 months
    else if (difficulty === 'Medium') {
      shortTerm.push({
        objective: 'Short-term initiative: ' + title,
        steps: ['Plan implementation', 'Allocate resources', 'Execute action', 'Review results'],
        dependencies: strategy.dependencies || [],
        resources: strategy.requiredResources || 'Available with planning',
        successIndicator: 'Results within 1-3 months',
        completionCriteria: 'Action completed and initial metrics measured',
      });
    }
    // Medium-term: Higher difficulty, 3-6 months
    else if (difficulty === 'High' && strategy.potentialRisks && strategy.potentialRisks.length > 0) {
      // Check if risks are manageable
      const manageableRisks = strategy.potentialRisks.filter(r => r.includes('manage') || r.includes('mitigat'));
      if (manageableRisks.length > 0 || strategy.potentialRisks.length <= 2) {
        mediumTerm.push({
          objective: 'Medium-term initiative: ' + title,
          steps: ['Detailed planning', 'Resource allocation', 'Risk mitigation planning', 'Execute in phases', 'Review and iterate'],
          dependencies: strategy.dependencies || [],
          resources: strategy.requiredResources || 'Requires dedicated resources',
          successIndicator: 'Results within 3-6 months',
          completionCriteria: 'Phased implementation complete and outcomes measured',
        });
      }
    }
    // Long-term: Highest difficulty, 6+ months or strategic
    else {
      longTerm.push({
        objective: 'Long-term initiative: ' + title,
        steps: ['Strategic planning', 'Securing resources', 'Cross-functional alignment', 'Phased implementation over 6-12 months', ' continuous review and iteration'],
        dependencies: strategy.dependencies || [],
        resources: 'Significant resources and leadership commitment',
        successIndicator: 'Results within 6-12 months',
        completionCriteria: 'Strategic initiative fully implemented and outcomes evaluated',
      });
    }
  });

  // If no strategies, add default entries
  if (immediate.length === 0 && shortTerm.length === 0 && mediumTerm.length === 0 && longTerm.length === 0) {
    immediate.push({
      objective: 'No strategies identified',
      steps: ['Run growth strategy assessment with complete business data'],
      dependencies: [],
      resources: 'Discovery and BI engine outputs',
      successIndicator: 'Strategies identified',
      completionCriteria: 'Strategies generated and prioritized',
    });
  }

  return { immediate, shortTerm, mediumTerm, longTerm };
}

/* ============================================================ */
/* AI AGENT RECOMMENDATIONS                                      */

/** Recommend specialist agents based on identified opportunities and gaps.
 * Returns {agentRecommendations}.
 */
function recommendAgencies({ opportunities, problems, constraints, resources, goals } = {}) {
  const agentRecommendations = [];

  // Helper to add an agent recommendation
  const addAgent = (agentName, whyRecommended, whenToEngage, whatTheyDo, costComplexity, meta={}) => {
    agentRecommendations.push({
      agent: agentName,
      whyRecommended: whyRecommended,
      whenToEngage: whenToEngage,
      whatTheyDo: whatTheyDo,
      costComplexity: costComplexity || 'Unknown',
      // additive quality fields (backward-compatible)
      identifiedProblemOrOpportunity: meta.identifiedProblemOrOpportunity || whyRecommended,
      supportingEvidence: meta.supportingEvidence || 'Derived from deterministic engine outputs (discovery/BI/problems/opportunities).',
      expectedBusinessOutcome: meta.expectedBusinessOutcome || 'Potential improvement if executed and validated; outcome not guaranteed.',
      priority: meta.priority || 'medium',
      confidence: typeof meta.confidence === 'number' ? meta.confidence : 0.6,
      missingInformation: Array.isArray(meta.missingInformation) ? meta.missingInformation : [],
      assumptions: Array.isArray(meta.assumptions) ? meta.assumptions : ['Recommendation is rule-based from available data; validate with business context.'],
    });
  };

  // Revenue growth opportunities → Market Research Agent, Sales Agent
  if (opportunities && opportunities.establishedOpportunities) {
    const hasRevenueGrowth = opportunities.establishedOpportunities.some(o => 
      o.title.toLowerCase().includes('revenue') || o.title.toLowerCase().includes('growth')
    );

    if (hasRevenueGrowth) {
      addAgent(
        'Market Research Agent',
        'Market analysis needed to identify growth opportunities and customer segments',
        'At strategy inception and for periodic reassessment',
        'Market size analysis, customer segmentation, competitive analysis, trend identification',
        'Medium'
      );

      addAgent(
        'Sales Agent',
        'Sales process optimisation and rep training needed to convert growth opportunities',
        'When implementing revenue growth strategies',
        'Sales process design, rep training, pipeline management, quota setting',
        'Medium'
      );
    }
  }

  // Customer retention problems → Customer Engagement Agent
  const hasRetentionProblems = problems && problems.customerProblems && problems.customerProblems.length > 0;
  if (hasRetentionProblems) {
    addAgent(
      'Customer Engagement Agent',
      'Customer retention improvement requires dedicated engagement strategy and workflow',
      'When customer retention is identified as a problem area',
      'Loyalty program design, churn reduction strategies, win-back campaigns, feedback loops',
      'Medium'
    );
  }

  // Product performance problems → Product Intelligence Agent
  const hasProductProblems = problems && problems.productProblems && problems.productProblems.length > 0;
  if (hasProductProblems) {
    addAgent(
      'Product Intelligence Agent',
      'Product performance analysis and optimization needed',
      'When product problems are identified with supporting evidence',
      'Product performance analysis, margin optimization, product line strategy, feature prioritization',
      'Medium'
    );
  }

  // Inventory problems → Inventory Agent
  const hasInventoryProblems = problems && problems.inventoryProblems && problems.inventoryProblems.length > 0;
  if (hasInventoryProblems) {
    addAgent(
      'Inventory Agent',
      'Inventory optimisation requires dedicated inventory management analysis',
      'When inventory problems are identified with supporting evidence',
      'Stock level optimisation, reorder point recalibration, supplier management, demand forecasting',
      'Medium'
    );
  }

  // Financial risks → Business Analytics Agent
  const hasFinancialRisks = problems && problems.financialRisks && problems.financialRisks.length > 0;
  if (hasFinancialRisks) {
    addAgent(
      'Business Analytics Agent',
      'Financial risk analysis and mitigation strategy needed',
      'When financial risks are identified with supporting evidence',
      'Financial modeling, risk assessment, mitigation planning, KPI redesign',
      'Medium to High'
    );
  }

  // Marketing weaknesses → Marketing Agent
  const hasMarketingProblems = problems && problems.marketingProblems && problems.marketingProblems.length > 0;
  if (hasMarketingProblems) {
    addAgent(
      'Marketing Agent',
      'Marketing strategy and campaign optimisation needed',
      'When marketing weaknesses are identified',
      'Campaign strategy, channel optimisation, creative development, conversion rate optimisation',
      'Medium'
    );
  }

  // Partnerships opportunities → Partnership and Outreach Agent
  const hasGrowthOpportunities = opportunities && opportunities.establishedOpportunities && opportunities.establishedOpportunities.some(o => 
    o.title.toLowerCase().includes('expansion') || o.title.toLowerCase().includes('partnership')
  );
  if (hasGrowthOpportunities) {
    addAgent(
      'Partnership and Outreach Agent',
      'Partnership identification and outreach needed for growth initiatives',
      'When growth opportunities involving partnerships are identified',
      'Partner identification, outreach campaigns, agreement negotiation, partnership management',
      'Medium'
    );
  }

  // Digital transformation → Document Intelligence Agent (if tech-related opportunities)
  const hasTechOpportunities = opportunities && opportunities.establishedOpportunities && opportunities.establishedOpportunities.some(o => 
    o.title.toLowerCase().includes('digital') || o.title.toLowerCase().includes('technology')
  );
  if (hasTechOpportunities) {
    addAgent(
      'Document Intelligence Agent',
      'Document analysis and process optimisation for digital transformation',
      'When digital transformation or technology initiatives are identified',
      'Document processing, workflow optimisation, compliance analysis, knowledge management',
      'Low to Medium'
    );
  }

  // Default: general business assessment if no specific agents match
  if (agentRecommendations.length === 0) {
    addAgent(
      'Business Analytics Agent',
      'General business analysis needed to interpret results and plan next steps',
      'Throughout the strategy implementation and monitoring period',
      'Business performance analysis, KPI tracking, progress reporting, strategy reassessment',
      'Low'
    );
  }

  return agentRecommendations;
}

/* ============================================================ */
// STRATEGY MONITORING STRUCTURE                                  */

/** Define the strategy monitoring structure.
 * Returns {monitoringStructure}.
 */
function defineMonitoringStructure() {
  return {
    strategies: [], // List of recommended strategies
    acceptedStrategies: [], // Strategies accepted for implementation
    rejectedStrategies: [], // Strategies rejected with reasons
    implementationStatus: {}, // Strategy ID → status
    progress: {}, // Strategy ID → progress percentage
    results: {}, // Strategy ID → results object
    successIndicators: {}, // Strategy ID → success indicators object
    strategyReassessment: {
      schedule: 'Quarterly reassessment recommended',
      triggerConditions: [
        'Significant change in KPI values',
        'New business data becomes available',
        'Market conditions change',
        'Resource availability changes',
      ],
    },
  };
}

/* ============================================================ */
// GROWTH STRATEGY ENGINE ORCHESTRATION                          */

/** Main Growth Strategy Engine function.
 * Combines Discovery and BI outputs with goals, constraints, resources and context
 * to generate evidence-based growth strategies.
 * Returns {situation, problems, opportunities, strategies, prioritisation,
 *   roadmaps, agentRecommendations, monitoring, metadata}.
 */
function growthStrategyEngine({
  discovery,
  bi,
  goals,
  constraints,
  resources,
  context,
} = {}) {
  // Validate input contract
  const contract = validateInput({ discovery, bi, goals, constraints, resources, context });

  // 1. Business Situation Assessment
  const situation = assessBusinessSituation({ discovery, bi });

  // 2. Problem Identification
  const problems = identifyProblems({ discovery, bi });

  // 3. Opportunity Identification
  const { establishedOpportunities, hypotheses } = identifyOpportunities({ discovery, bi, goals, constraints });

  // 4. Strategy Generation — generate strategies for each established opportunity
  const strategies = [];
  if (establishedOpportunities) {
    establishedOpportunities.forEach(opportunity => {
      const strategy = generateStrategy(
        opportunity, discovery, bi, goals, constraints, resources
      );
      strategies.push(strategy);
    });
  }

  // 5. Strategy Prioritisation
  const prioritisedStrategies = prioritiseStrategies(strategies, resources, constraints);

  // 6. Implementation Roadmaps
  const roadmaps = generateRoadmaps(strategies, resources, constraints);

  // 7. AI Agent Recommendations
  const agentRecommendations = recommendAgencies({
    opportunities: { establishedOpportunities, hypotheses },
    problems,
    constraints,
    resources,
    goals,
  });

  // 8. Strategy Monitoring Structure
  const monitoring = defineMonitoringStructure();

  // Metadata
  const metadata = {
    deterministic: true,
    modelCharged: false,
    engineVersion: '1.0.0',
    dataContractValid: contract.valid,
    contractGaps: contract.gaps,
    contractWarnings: contract.warnings,
    inputCounts: {
      discovery: discovery ? 1 : 0,
      bi: bi ? 1 : 0,
      goals: goals ? 1 : 0,
      constraints: constraints ? 1 : 0,
      resources: resources ? 1 : 0,
    },
  };

  return {
    situation,
    problems,
    opportunities: {
      establishedOpportunities,
      hypotheses,
    },
    strategies,
    prioritisedStrategies,
    roadmaps,
    agentRecommendations,
    monitoring,
    metadata,
  };
}

/* ============================================================ */
// EXPORT                                                       */

/* Browser compatibility: also expose functions globally when
   running in a browser environment (detected by presence of
   window object and absence of module.exports guard). */
if (typeof window !== 'undefined' && typeof module === 'undefined') {
  window.assessBusinessSituation = assessBusinessSituation;
  window.identifyProblems = identifyProblems;
  window.identifyOpportunities = identifyOpportunities;
  window.generateStrategy = generateStrategy;
  window.prioritiseStrategies = prioritiseStrategies;
  window.generateRoadmaps = generateRoadmaps;
  window.recommendAgencies = recommendAgencies;
  window.defineMonitoringStructure = defineMonitoringStructure;
  window.validateInput = validateInput;
  window.growthStrategyEngine = growthStrategyEngine;
}

/* Node.js / CommonJS */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    growthStrategyEngine,
    assessBusinessSituation: assessBusinessSituation,
    identifyProblems: identifyProblems,
    identifyOpportunities: identifyOpportunities,
    generateStrategy: generateStrategy,
    prioritiseStrategies: prioritiseStrategies,
    generateRoadmaps: generateRoadmaps,
    recommendAgencies: recommendAgencies,
    defineMonitoringStructure: defineMonitoringStructure,
    validateInput: validateInput,
  };
}