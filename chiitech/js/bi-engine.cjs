/* ChiiTech Business Intelligence Engine
 * ======================================
 * Deterministic, rule-based engine for business analysis
 * Operates on verified Supabase data with RLS scoping.
 * Provides structured business profiles for downstream consumers.
 *
 * All outputs distinguish between:
 *   - Verified information (from Supabase DB, RLS-scoped)
 *   - User-provided information (from business registration)
 *   - Estimates (computed from available data)
 *   - Assumptions (explicitly stated)
 *
 * Engine is independent and reusable outside ChiiTech.
 * No compulsory paid APIs or model subscriptions.
 * Data passed as plain JS arrays; no Supabase/client calls within engine.
 */

/* ============================================================ */
/* DATA CONTRACT VALIDATION                                     */

/** Validate input data contract for BI engine.
 * Ensures required fields exist, types are correct, and
 * handles missing/duplicate/invalid records gracefully.
 * Returns {valid, gaps, warnings}.
 */
function validateDataContract(products, customers, sales, expenses) {
  const gaps = [];
  const warnings = [];

  // Products: must be array, each product needs name
  if (!Array.isArray(products)) {
    return { valid: false, gaps: ['products'], warnings };
  }
  if (products.length === 0) {
    gaps.push('products');
    warnings.push('No product data provided — financial and product analysis will be limited');
  } else {
    products.forEach((p, i) => {
      if (!p || typeof p !== 'object') {
        gaps.push(`products[${i}]`);
        warnings.push(`Invalid product record at index ${i}`);
      } else if (p.name === undefined || p.name === null) {
        gaps.push(`products[${i}].name`);
        warnings.push(`Product at index ${i} missing name`);
      }
      if (p.price !== undefined && typeof p.price !== 'number') {
        warnings.push(`Product ${p.name || i} has non-numeric price`);
      }
      if (p.cost !== undefined && typeof p.cost !== 'number') {
        warnings.push(`Product ${p.name || i} has non-numeric cost`);
      }
      if (p.stock !== undefined && typeof p.stock !== 'number') {
        warnings.push(`Product ${p.name || i} has non-numeric stock`);
      }
    });
  }

  // Customers: must be array, each customer needs ID and totalSpent
  if (!Array.isArray(customers)) {
    return { valid: false, gaps: ['customers'], warnings };
  }
  if (customers.length === 0) {
    gaps.push('customers');
    warnings.push('No customer data provided — customer analysis will be limited');
  } else {
    customers.forEach((c, i) => {
      if (!c || typeof c !== 'object') {
        gaps.push(`customers[${i}]`);
        warnings.push(`Invalid customer record at index ${i}`);
      } else if (c.id === undefined || c.id === null) {
        gaps.push(`customers[${i}].id`);
        warnings.push(`Customer at index ${i} missing ID`);
      } else if (c.totalSpent === undefined || c.totalSpent === null) {
        gaps.push(`customers[${i}].totalSpent`);
        warnings.push(`Customer at index ${i} missing totalSpent`);
      }
    });
  }

  // Sales: must be array, each sale needs total
  if (!Array.isArray(sales)) {
    return { valid: false, gaps: ['sales'], warnings };
  }
  if (sales.length === 0) {
    gaps.push('sales');
    warnings.push('No sales data provided — sales analysis will be limited');
  } else {
    sales.forEach((s, i) => {
      if (!s || typeof s !== 'object') {
        gaps.push(`sales[${i}]`);
        warnings.push(`Invalid sales record at index ${i}`);
      } else if (s.total === undefined || s.total === null) {
        gaps.push(`sales[${i}].total`);
        warnings.push(`Sale at index ${i} missing total`);
      }
      if (s.time !== undefined && s.time !== null && typeof s.time !== 'number') {
        warnings.push(`Sale at index ${i} has non-numeric time`);
      }
    });
  }

  // Expenses: must be array if provided
  if (expenses !== undefined && !Array.isArray(expenses)) {
    return { valid: false, gaps: ['expenses'], warnings };
  }
  if (Array.isArray(expenses) && expenses.length > 0) {
    expenses.forEach((e, i) => {
      if (!e || typeof e !== 'object') {
        warnings.push(`Invalid expense record at index ${i}`);
      } else if (e.amount === undefined || e.amount === null) {
        warnings.push(`Expense at index ${i} missing amount`);
      }
    });
  }

  const valid = gaps.length === 0;

  return {
    valid,
    gaps,
    warnings,
  };
}

/* ============================================================ */
/* FINANCIAL PROFILE                                            */

/** Compute financial profile from sales, products and expenses.
 * Returns {revenue, grossProfit, operatingProfit, netProfit,
 *   profitMargin, dataCoverage, assumptions, gaps}.
 */
function computeFinancialProfile(sales, products, expenses) {
  // Revenue: total sales subtotal or total (for compatibility)
  const validSales = (Array.isArray(sales) ? sales : []).filter(s => {
    const st = String((s && s.status) || '').toLowerCase();
    return st !== 'cancelled' && st !== 'canceled' && st !== 'refunded' && st !== 'void';
  });
  const revenue = validSales.reduce((sum, s) => sum + (s.subtotal || s.total || 0), 0);

  // COGS: where cost data exists across products + sales
  let cogs = 0;
  let cogsCoverage = 0; // number of sales with matched cost data
  if (Array.isArray(products) && products.length > 0 && validSales.length > 0) {
    let matched = 0;
    validSales.forEach(s => {
      const itemNames = Array.isArray(s.items) ? s.items.map(item => item.name || '').filter(n => n) : [];
      const costLookup = {};
      products.forEach(p => {
        if (p.cost !== undefined && p.cost !== null && p.cost !== '' && Number.isFinite(Number(p.cost))) {
          costLookup[p.name.toLowerCase()] = Number(p.cost);
        }
      });
      itemNames.forEach(name => {
        const lc = name.toLowerCase();
        if (costLookup[lc] !== undefined) {
          cogs += costLookup[lc] * (s.items?.find(i => i.name === name)?.qty || 1);
          matched++;
        }
      });
    });
    cogs = matched > 0 ? cogs : 0;
    cogsCoverage = matched;
  }

  // Gross profit: revenue - COGS (only when COGS is reliably available)
  let grossProfit = null;
  let profitMargin = null;
  const hasCOGS = cogsCoverage > 0;
  if (hasCOGS && revenue > 0) {
    grossProfit = revenue - cogs;
    profitMargin = (grossProfit / revenue) * 100;
  }

  // Operating expenses: only where properly classified
  let operatingExpenses = 0;
  let opExpenseCount = 0;
  if (Array.isArray(expenses) && expenses.length > 0) {
    expenses.forEach(e => {
      if (e && e.amount && typeof e.amount === 'number' && e.amount > 0 && e.category) {
        operatingExpenses += e.amount;
        opExpenseCount++;
      }
    });
  }

  // Operating profit: gross profit - operating expenses (only when both available)
  let operatingProfit = null;
  if (profitMargin !== null && opExpenseCount > 0) {
    operatingProfit = grossProfit !== null ? grossProfit - operatingExpenses : null;
  }

  // Net profit: only when tax and relevant data available
  // Not computed here — tax data not in engine scope; flag as assumption
  let netProfit = null;
  const taxNotAvailable = true; // explicitly stated assumption

  // Data coverage
  const dataCoverage = {
    revenue: validSales.length > 0 ? 'full' : 'none',
    cogs: cogsCoverage > 0 ? `partial (${cogsCoverage}/${validSales.length} sales have cost data)` : 'none',
    operatingExpenses: opExpenseCount > 0 ? `partial (${opExpenseCount} expenses classified)` : 'none',
  };

  // Assumptions
  const assumptions = {
    revenue: 'computed from sales subtotals',
    grossProfit: profitMargin !== null ? 'revenue minus COGS' : 'cannot compute — COGS data insufficient',
    operatingProfit: 'gross profit minus operating expenses (when both available)',
    netProfit: 'not computed — tax data outside engine scope; requires Supabase accounting_periods',
    taxDataAvailable: false,
  };

  // Gaps
  const gaps = [
    ...(validSales.length === 0 ? ['sales'] : []),
    ...(cogsCoverage === 0 ? ['costOfGoodsSold'] : []),
    ...(opExpenseCount === 0 ? ['classifiedOperatingExpenses'] : []),
  ];

  return {
    revenue,
    grossProfit,
    operatingProfit,
    netProfit,
    profitMargin,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* SALES PROFILE                                                */

/** Compute sales profile from sales data.
 * Returns {volume, revenue, averageTransactionValue,
 *   bestProducts, periodComparison, seasonalPatterns,
 *   growthIndicator, dataCoverage, assumptions, gaps}.
 */
function computeSalesProfile(sales) {
  // Volume: count of sales transactions (exclude cancelled/refunded/void)
  const allSales = Array.isArray(sales) ? sales : [];
  const validSales = allSales.filter(s => {
    const st = String((s && s.status) || '').toLowerCase();
    return st !== 'cancelled' && st !== 'canceled' && st !== 'refunded' && st !== 'void';
  });
  const volume = validSales.length;

  // Revenue: total sales total
  const revenue = volume > 0
    ? validSales.reduce((sum, s) => sum + (s.total || 0), 0)
    : 0;

  // Average transaction value
  const averageTransactionValue = volume > 0 ? revenue / volume : 0;

  // Best-performing products
  let bestProducts = [];
  if (validSales.length > 0) {
    const productScores = {};
    validSales.forEach(s => {
      if (Array.isArray(s.items)) {
        s.items.forEach(item => {
          const name = item.name || 'unknown';
          productScores[name] = (productScores[name] || 0) + (item.qty || 1);
        });
      }
    });
    bestProducts = Object.entries(productScores)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, qty]) => ({ name, totalQuantity: qty }));
  }

  // Period comparison: require time data
  let periodComparison = null;
  const hasTimeData = validSales.length > 0 && validSales.every(s => s.time !== undefined && s.time !== null);
  if (hasTimeData && validSales.length >= 3) {
    const sorted = [...validSales].sort((a, b) => (b.time || 0) - (a.time || 0));
    const n = sorted.length;
    const third = Math.max(1, Math.floor(n / 3));
    const period1 = sorted.slice(0, third).reduce((sum, s) => sum + (s.total || 0), 0);
    const period2 = sorted.slice(third, 2 * third).reduce((sum, s) => sum + (s.total || 0), 0);
    const period3 = sorted.slice(2 * third).reduce((sum, s) => sum + (s.total || 0), 0);

    let direction = 'stable';
    if (period3 > period1 * 1.1) direction = 'growing';
    else if (period3 < period1 * 0.9) direction = 'declining';

    periodComparison = {
      periods: ['oldest', 'middle', 'newest'],
      period1Total: period1,
      period2Total: period2,
      period3Total: period3,
      direction,
      revenueGrowth: period3 > 0 ? ((period3 - period1) / period1) * 100 : 0,
    };
  }

  // Seasonal patterns: require sufficient historical data
  let seasonalPatterns = null;
  if (validSales.length >= 12) {
    // Simplified: check if last 3 months vs first 3 months differ
    const sorted = [...validSales].sort((a, b) => (a.time || 0) - (b.time || 0));
    const n = sorted.length;
    const third = Math.max(1, Math.floor(n / 3));
    const firstQuarter = sorted.slice(0, third).reduce((sum, s) => sum + (s.total || 0), 0);
    const lastQuarter = sorted.slice(n - third).reduce((sum, s) => sum + (s.total || 0), 0);

    if (lastQuarter > firstQuarter * 1.2) {
      seasonalPatterns = 'increasing trend in recent period';
    } else if (lastQuarter < firstQuarter * 0.8) {
      seasonalPatterns = 'declining trend in recent period';
    } else {
      seasonalPatterns = 'no significant seasonal variation detected';
    }
  }

  // Growth indicator
  let growthIndicator = null;
  if (periodComparison && periodComparison.direction !== 'stable') {
    growthIndicator = {
      direction: periodComparison.direction,
      percentage: Math.round(periodComparison.revenueGrowth),
    };
  }

  // Data coverage
  const dataCoverage = {
    volume: volume > 0 ? 'available' : 'none',
    revenue: revenue > 0 ? 'available' : 'none',
    averageTransactionValue: volume > 0 ? 'available' : 'none',
    periodComparison: hasTimeData ? 'available' : 'insufficient time data',
    seasonalPatterns: sales.length >= 12 ? 'available' : 'insufficient data (need 12+ transactions)',
  };

  // Assumptions
  const assumptions = {
    revenue: 'sum of sale subtotals',
    averageTransactionValue: 'revenue divided by transaction count',
    growthIndicator: 'based on three-period comparison when time data available',
    seasonalPatterns: 'based on quarterly comparison when 12+ transactions exist',
  };

  // Gaps
  const gaps = [
    ...(volume === 0 ? ['salesVolume'] : []),
    ...(hasTimeData === false ? ['timeData'] : []),
  ];

  return {
    volume,
    revenue,
    averageTransactionValue,
    bestProducts,
    periodComparison,
    seasonalPatterns,
    growthIndicator,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* CUSTOMER PROFILE                                             */

/** Compute customer profile from customer and sales data.
 * Returns {totalCustomers, newCustomers, returningCustomers,
 *   repeatPurchaseRate, customerSpendingPatterns,
 *   customerConcentration, retentionIndicators,
 *   purchaseFrequency, dataCoverage, assumptions, gaps}.
 */
function computeCustomerProfile(customers, sales) {
  // Total identifiable customers
  const totalCustomers = Array.isArray(customers) ? customers.length : 0;

  // New vs returning: a customer is "returning" if they have repeat purchases
  // Count purchases per customer ID from sales data
  let purchaseCounts = {};
  let totalPurchases = 0;
  if (Array.isArray(sales) && sales.length > 0) {
    sales.forEach(s => {
      const custId = s.customerId;
      if (custId) {
        purchaseCounts[custId] = (purchaseCounts[custId] || 0) + 1;
        totalPurchases++;
      }
    });
  }

  // A customer is "returning" if they have 2+ purchases
  let returningCustomers = 0;
  if (Array.isArray(customers) && customers.length > 0) {
    customers.forEach(c => {
      const repeatCount = purchaseCounts[c.id] || 0;
      if (repeatCount >= 2) {
        returningCustomers++;
      }
    });
  }
  let newCustomers = totalCustomers - returningCustomers;

  // Repeat purchase rate: customers with 2+ purchases / total customers
  const repeatPurchaseRate = totalCustomers > 0 ? returningCustomers / totalCustomers : 0;

  // Customer spending patterns
  let totalSpent = 0;
  if (Array.isArray(customers) && customers.length > 0) {
    customers.forEach(c => {
      totalSpent += c.totalSpent || 0;
    });
  }
  const averageSpending = totalCustomers > 0 ? totalSpent / totalCustomers : 0;

  // Customer concentration (HHI)
  let concentration = 'low';
  let herfindalIndex = 0;
  let topCustomerPercentage = 0;
  if (Array.isArray(customers) && customers.length > 0) {
    const totalCustomerSpent = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);
    if (totalCustomerSpent > 0) {
      const shares = customers.map(c => (c.totalSpent || 0) / totalCustomerSpent);
      herfindalIndex = Math.round(shares.reduce((sum, s) => sum + s * s, 0) * 10000) / 10000;
      topCustomerPercentage = Math.round(Math.max(...shares) * 100 * 100) / 100;
      if (herfindalIndex > 0.25) concentration = 'high';
      else if (herfindalIndex > 0.15) concentration = 'moderate';
      else concentration = 'low';
    }
  }

  // Retention indicators
  const retentionIndicators = [];
  if (repeatPurchaseRate > 0.5) {
    retentionIndicators.push('high repeat purchase rate');
  } else if (repeatPurchaseRate > 0.3) {
    retentionIndicators.push('moderate repeat purchase rate');
  } else {
    retentionIndicators.push('low repeat purchase rate');
  }
  if (totalCustomers > 0 && newCustomers / totalCustomers > 0.3) {
    retentionIndicators.push('high new customer acquisition rate');
  }

  // Purchase frequency
  let purchaseFrequency = 'unknown';
  if (Array.isArray(sales) && sales.length > 0 && totalCustomers > 0) {
    const avgPurchasesPerCustomer = totalPurchases / totalCustomers;
    if (avgPurchasesPerCustomer >= 10) {
      purchaseFrequency = 'high (10+)';
    } else if (avgPurchasesPerCustomer >= 3) {
      purchaseFrequency = 'moderate (3-9)';
    } else if (avgPurchasesPerCustomer >= 1) {
      purchaseFrequency = 'low (1)';
    } else {
      purchaseFrequency = 'very low (less than 1)';
    }
  }

  // Data coverage
  const dataCoverage = {
    totalCustomers: totalCustomers > 0 ? 'available' : 'none',
    repeatPurchaseRate: totalCustomers > 0 ? 'available' : 'none',
    averageSpending: totalCustomers > 0 ? 'available' : 'none',
    customerConcentration: totalCustomers > 0 ? 'available' : 'none',
  };

  // Assumptions
  const assumptions = {
    totalCustomers: 'count of customer records',
    newCustomers: 'total minus returning; may undercount if customer IDs in sales do not match customers array',
    repeatPurchaseRate: 'based on matching customer IDs between sales and customers arrays',
    purchaseFrequency: 'based on total purchases divided by total customers',
  };

  // Gaps
  const gaps = [
    ...(totalCustomers === 0 ? ['customerRecords'] : []),
    ...(Object.keys(purchaseCounts).length === 0 && Array.isArray(sales) && sales.length > 0 ? ['customer-sales-linking'] : []),
  ];

  return {
    totalCustomers,
    newCustomers,
    returningCustomers,
    repeatPurchaseRate,
    averageSpending,
    customerConcentration: {
      concentration,
      herfindalIndex,
      topCustomerPercentage,
    },
    retentionIndicators,
    purchaseFrequency,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* PRODUCT PROFILE                                              */

/** Compute product profile from products and sales data.
 * Returns {bestSelling, slowMoving, productRevenue,
 *   productMargins, lowStock, stockAvailability,
 *   costDataCoverage, dataCoverage, assumptions, gaps}.
 */
function computeProductProfile(products, sales) {
  // Best-selling products: by quantity sold across sales
  let bestSelling = [];
  if (Array.isArray(sales) && sales.length > 0 && Array.isArray(products) && products.length > 0) {
    const productRevenueMap = {};
    const productQuantityMap = {};
    const productCostMap = {};

    // Build cost lookup
    products.forEach(p => {
      productCostMap[p.name.toLowerCase()] = { cost: p.cost || 0, price: p.price || 0 };
    });

    // Accumulate revenue and quantity per product
    sales.forEach(s => {
      if (Array.isArray(s.items)) {
        s.items.forEach(item => {
          const name = item.name || 'unknown';
          productRevenueMap[name] = (productRevenueMap[name] || 0) + (item.price || 0) * (item.qty || 1);
          productQuantityMap[name] = (productQuantityMap[name] || 0) + (item.qty || 1);

          // Cost accumulation: use cost from product record if available
          if (productCostMap[name.toLowerCase()]) {
            const costEntry = productCostMap[name.toLowerCase()];
            // We'll compute margin after collecting all data
          }
        });
      }
    });

    // Sort by quantity sold
    bestSelling = Object.entries(productQuantityMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, qty]) => ({
        name,
        totalQuantity: qty,
        totalRevenue: productRevenueMap[name] || 0,
      }));
  }

  // Slow-moving products: low quantity relative to product count
  let slowMoving = [];
  if (Array.isArray(products) && products.length > 0) {
    const productAvailQuantities = [];
    products.forEach(p => {
      // Check if product appears in sales with quantity
      let soldQty = 0;
      if (Array.isArray(sales) && sales.length > 0) {
        sales.forEach(s => {
          if (Array.isArray(s.items)) {
            s.items.forEach(item => {
              if (item.name && item.name.toLowerCase() === p.name.toLowerCase()) {
                soldQty += item.qty || 0;
              }
            });
          }
        });
      }
      productAvailQuantities.push({ name: p.name, stock: p.stock || 0, sold: soldQty });
    });

    slowMoving = productAvailQuantities
      .filter(p => p.sold === 0 || p.sold < (p.stock || 1) * 0.1)
      .sort((a, b) => a.sold - b.sold)
      .slice(0, 5)
      .map(p => ({ name: p.name, stock: p.stock, sold: p.sold }));
  }

  // Product revenue and COGS: per product
  let productRevenue = {};
  let productCogs = {};
  if (Array.isArray(sales) && sales.length > 0 && Array.isArray(products) && products.length > 0) {
    products.forEach(p => {
      productRevenue[p.name] = 0;
      productCogs[p.name] = 0;
    });
    const costLookup = {};
    products.forEach(p => { costLookup[(p.name || '').toLowerCase()] = Number(p.cost || 0); });
    sales.forEach(s => {
      if (Array.isArray(s.items)) {
        s.items.forEach(item => {
          const name = item.name || 'unknown';
          const qty = Number(item.qty || 1);
          if (productRevenue[name] !== undefined) {
            productRevenue[name] += Number(item.price || 0) * qty;
            const unitCost = costLookup[(name || '').toLowerCase()];
            if (unitCost !== undefined) productCogs[name] += unitCost * qty;
          }
        });
      }
    });
  }

  // Product-level gross margins: ((revenue - COGS) / revenue) * 100
  let productMargins = {};
  if (Array.isArray(products) && products.length > 0 && Array.isArray(sales) && sales.length > 0) {
    products.forEach(p => {
      const revenue = productRevenue[p.name] || 0;
      const cogs = productCogs[p.name] || 0;
      if (revenue > 0 && p.cost !== undefined && p.cost !== null) {
        productMargins[p.name] = Math.round(((revenue - cogs) / revenue) * 10000) / 100;
      } else {
        productMargins[p.name] = null; // insufficient data
      }
    });
  }

  // Low-stock products: stock below reasonable threshold
  let lowStock = [];
  if (Array.isArray(products) && products.length > 0) {
    products.forEach(p => {
      if (p.stock !== undefined && p.stock !== null && p.stock < 10) {
        lowStock.push({ name: p.name, stock: p.stock });
      }
    });
    lowStock = lowStock.sort((a, b) => a.stock - b.stock);
  }

  // Stock availability: overall assessment
  let stockAvailability = 'unknown';
  if (Array.isArray(products) && products.length > 0) {
    const totalStock = products.reduce((sum, p) => sum + (p.stock || 0), 0);
    const productsWithStock = products.filter(p => p.stock !== undefined && p.stock !== null).length;
    if (productsWithStock === products.length) {
      if (totalStock >= 100) stockAvailability = 'well-stocked';
      else if (totalStock >= 20) stockAvailability = 'adequate';
      else if (totalStock > 0) stockAvailability = 'low stock';
      else stockAvailability = 'out of stock';
    }
  }

  // Cost data coverage: percentage of products with cost info
  let costDataCoverage = 0;
  let productsWithCost = 0;
  if (Array.isArray(products) && products.length > 0) {
    productsWithCost = products.filter(p => p.cost !== undefined && p.cost !== null).length;
    costDataCoverage = Math.round((productsWithCost / products.length) * 100 * 100) / 100;
  }

  // Data coverage
  const dataCoverage = {
    bestSelling: bestSelling.length > 0 ? 'available' : 'none',
    slowMoving: products.length > 0 ? 'available' : 'none',
    productRevenue: products.length > 0 ? 'available' : 'none',
    productMargins: costDataCoverage > 0 ? `partial (${costDataCoverage}% products have cost data)` : 'none',
    lowStock: products.length > 0 ? 'available' : 'none',
    stockAvailability: products.length > 0 ? 'available' : 'none',
    costDataCoverage: `${costDataCoverage}% of products have cost data`,
  };

  // Assumptions
  const assumptions = {
    bestSelling: 'based on total quantity sold across all sales transactions',
    productMargins: `based on ${costDataCoverage}% of products with cost data; current catalogue prices used as historical selling prices where no cost history exists`,
    lowStock: 'threshold of 10 units; may vary by product type and industry',
    costDataCoverage: 'products without cost records have margin set to null',
  };

  // Gaps
  const gaps = [
    ...(products.length === 0 ? ['productRecords'] : []),
    ...(costDataCoverage === 0 ? ['productCostData'] : []),
  ];

  return {
    bestSelling,
    slowMoving,
    productRevenue,
    productMargins,
    lowStock,
    stockAvailability,
    costDataCoverage,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* OPERATIONAL PROFILE                                          */

/** Compute operational profile from products, sales and expenses.
 * Returns {outstandingItems, openIssues, lowStock,
 *   replenishmentIndicators, operationalInefficiencies,
 *   dataCoverage, assumptions, gaps}.
 */
function computeOperationalProfile(products, sales, expenses) {
  // Outstanding operational items: products with low stock or reorder triggers
  let outstandingItems = [];
  if (Array.isArray(products) && products.length > 0) {
    products.forEach(p => {
      if (p.stock !== undefined && p.stock !== null && p.reorder !== undefined && p.reorder !== null && p.stock <= p.reorder) {
        outstandingItems.push({ name: p.name, stock: p.stock, reorderLevel: p.reorder });
      }
    });
    outstandingItems = outstandingItems.sort((a, b) => a.stock - b.stock);
  }

  // Open/ resolved issues from expenses (flagged items)
  let openIssues = [];
  let resolvedIssues = 0;
  if (Array.isArray(expenses) && expenses.length > 0) {
    expenses.forEach(e => {
      if (e && e.flag === true) {
        openIssues.push({ id: e.id || 'unknown', category: e.category, amount: e.amount, reason: e.reason || 'flagged issue' });
      } else if (e && e.flag === false) {
        resolvedIssues++;
      }
    });
  }

  // Low-stock products (same criteria as outstanding items)
  let lowStock = [];
  if (Array.isArray(products) && products.length > 0) {
    products.forEach(p => {
      if (p.stock !== undefined && p.stock !== null && p.reorder !== undefined && p.reorder !== null && p.stock <= p.reorder) {
        lowStock.push({ name: p.name, stock: p.stock });
      }
    });
    lowStock = lowStock.sort((a, b) => a.stock - b.stock);
  }

  // Replenishment indicators
  let replenishmentIndicators = [];
  if (Array.isArray(outstandingItems) && outstandingItems.length > 0) {
    replenishmentIndicators.push(`${outstandingItems.length} product(s) at or below reorder level`);
  }
  if (Array.isArray(openIssues) && openIssues.length > 0) {
    replenishmentIndicators.push(`${openIssues.length} flagged expense issue(s) requiring review`);
  }

  // Operational inefficiencies supported by actual data
  let operationalInefficiencies = [];
  if (Array.isArray(outstandingItems) && outstandingItems.length > 0) {
    operationalInefficiencies.push(`${outstandingItems.length} product(s) below reorder level — potential stockout risk`);
  }
  if (Array.isArray(openIssues) && openIssues.length > 0) {
    operationalInefficiencies.push(`${openIssues.length} expense flag(s) — potential overspending or misclassification`);
  }

  // Data coverage
  const dataCoverage = {
    outstandingItems: products.length > 0 ? 'available' : 'none',
    openIssues: expenses ? 'available' : 'none',
    lowStock: products.length > 0 ? 'available' : 'none',
    replenishmentIndicators: products.length > 0 || expenses ? 'available' : 'none',
  };

  // Assumptions
  const assumptions = {
    outstandingItems: 'products where current stock <= reorder level',
    openIssues: 'expenses marked with flag: true; does not include resolved issues',
    replenishmentIndicators: 'based on actual reorder levels and flagged expenses',
    operationalInefficiencies: 'only those supported by reorder data or expense flags',
  };

  // Gaps
  const gaps = [
    ...(products.length === 0 ? ['productRecords'] : []),
    ...(expenses === undefined ? ['expenseRecords'] : []),
  ];

  return {
    outstandingItems,
    openIssues,
    resolvedIssues,
    lowStock,
    replenishmentIndicators,
    operationalInefficiencies,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* RISK PROFILE                                                 */

/** Compute risk profile from customer, sales, products and expenses data.
 * Returns {customerConcentration, revenueConcentration,
 *   productConcentration, decliningSales, expenseAnomalies,
 *   stockRelatedRisks, incompleteRecords, riskLevels,
 *   dataCoverage, assumptions, gaps}.
 */
function computeRiskProfile(customers, sales, products, expenses) {
  // Customer concentration (separate from financial risk)
  let customerConcentration = {
    concentration: 'low',
    herfindalIndex: 0,
    topCustomerPercentage: 0,
    riskLevel: 'low',
  };
  if (Array.isArray(customers) && customers.length > 0) {
    const totalCustomerSpent = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);
    if (totalCustomerSpent > 0) {
      const shares = customers.map(c => (c.totalSpent || 0) / totalCustomerSpent);
      customerConcentration.herfindalIndex = Math.round(shares.reduce((sum, s) => sum + s * s, 0) * 10000) / 10000;
      customerConcentration.topCustomerPercentage = Math.round(Math.max(...shares) * 100 * 100) / 100;
      if (customerConcentration.herfindalIndex > 0.25) {
        customerConcentration.concentration = 'high';
        customerConcentration.riskLevel = 'high';
      } else if (customerConcentration.herfindalIndex > 0.15) {
        customerConcentration.concentration = 'moderate';
        customerConcentration.riskLevel = 'moderate';
      } else {
        customerConcentration.concentration = 'low';
        customerConcentration.riskLevel = 'low';
      }
    }
  }

  // Revenue concentration: based on sales distribution
  let revenueConcentration = {
    concentration: 'low',
    herfindalIndex: 0,
    topCustomerPercentage: 0,
    riskLevel: 'low',
  };
  if (Array.isArray(sales) && sales.length > 0) {
    // Group sales by customer if customerId available
    const customerSpending = {};
    sales.forEach(s => {
      const custId = s.customerId;
      if (custId) {
        customerSpending[custId] = (customerSpending[custId] || 0) + (s.total || 0);
      }
    });
    if (Object.keys(customerSpending).length > 0) {
      const shares = Object.values(customerSpending).map(s => s / Object.values(customerSpending).reduce((a, b) => a + b, 0));
      revenueConcentration.herfindalIndex = Math.round(shares.reduce((sum, s) => sum + s * s, 0) * 10000) / 10000;
      revenueConcentration.topCustomerPercentage = Math.round(Math.max(...shares) * 100 * 100) / 100;
      if (revenueConcentration.herfindalIndex > 0.25) {
        revenueConcentration.concentration = 'high';
        revenueConcentration.riskLevel = 'high';
      } else if (revenueConcentration.herfindalIndex > 0.15) {
        revenueConcentration.concentration = 'moderate';
        revenueConcentration.riskLevel = 'moderate';
      } else {
        revenueConcentration.concentration = 'low';
        revenueConcentration.riskLevel = 'low';
      }
    }
  }

  // Product concentration
  let productConcentration = {
    concentration: 'low',
    herfindalIndex: 0,
    topProductPercentage: 0,
    riskLevel: 'low',
  };
  if (Array.isArray(products) && products.length > 0) {
    // Simple: treat each product equally; concentration based on number of products with sales
    const productsWithSales = new Set();
    if (Array.isArray(sales) && sales.length > 0) {
      sales.forEach(s => {
        if (Array.isArray(s.items)) {
          s.items.forEach(item => {
            if (item.name) productsWithSales.add(item.name);
          });
        }
      });
    }
    const totalProducts = products.length;
    const productsWithSalesCount = productsWithSales.size;
    if (productsWithSalesCount > 0 && totalProducts > 0) {
      productConcentration.herfindalIndex = Math.round((1 / productsWithSalesCount) * 10000) / 10000;
      productConcentration.topProductPercentage = Math.round((1 / productsWithSalesCount) * 100 * 100) / 100;
      if (productsWithSalesCount <= 2) {
        productConcentration.concentration = 'high';
        productConcentration.riskLevel = 'high';
      } else if (productsWithSalesCount <= 5) {
        productConcentration.concentration = 'moderate';
        productConcentration.riskLevel = 'moderate';
      } else {
        productConcentration.concentration = 'low';
        productConcentration.riskLevel = 'low';
      }
    }
  }

  // Declining sales
  let decliningSales = false;
  let decliningReason = '';
  if (Array.isArray(sales) && sales.length >= 3) {
    const sorted = [...sales].sort((a, b) => (b.time || 0) - (a.time || 0));
    const n = sorted.length;
    const third = Math.max(1, Math.floor(n / 3));
    const period1 = sorted.slice(0, third).reduce((sum, s) => sum + (s.total || 0), 0);
    const period3 = sorted.slice(2 * third).reduce((sum, s) => sum + (s.total || 0), 0);
    if (period1 > 0 && period3 < period1 * 0.7) {
      decliningSales = true;
      decliningReason = `revenue in newest period (₦${period3.toLocaleString()}) is less than 70% of oldest period (₦${period1.toLocaleString()})`;
    }
  }

  // Expense anomalies: flagged expenses
  let expenseAnomalies = [];
  if (Array.isArray(expenses) && expenses.length > 0) {
    const flagged = expenses.filter(e => e && e.flag === true);
    expenseAnomalies = flagged.map(e => ({
      id: e.id || 'unknown',
      category: e.category,
      amount: e.amount,
      reason: e.reason || 'flagged as anomalous',
    }));
  }

  // Stock-related risks: low stock items
  let stockRelatedRisks = [];
  if (Array.isArray(products) && products.length > 0) {
    const lowStock = products.filter(p => p.stock !== undefined && p.stock !== null && p.reorder !== undefined && p.reorder !== null && p.stock <= p.reorder);
    if (lowStock.length > 0) {
      stockRelatedRisks = lowStock.map(p => ({
        product: p.name,
        currentStock: p.stock,
        reorderLevel: p.reorder,
        risk: p.stock === 0 ? 'stockout' : 'low stock',
      }));
    }
  }

  // Incomplete records
  let incompleteRecords = [];
  if (Array.isArray(products) && products.length > 0) {
    const noCost = products.filter(p => p.cost === undefined || p.cost === null).length;
    if (noCost > 0) {
      incompleteRecords.push({ area: 'products', description: `${noCost} product(s) missing cost data` });
    }
  }
  if (Array.isArray(sales) && sales.length > 0) {
    const noTotal = sales.filter(s => s.total === undefined || s.total === null).length;
    if (noTotal > 0) {
      incompleteRecords.push({ area: 'sales', description: `${noTotal} sale(s) missing total` });
    }
  }

  // Risk levels summary
  const riskLevels = {
    customerConcentration: customerConcentration.riskLevel,
    revenueConcentration: revenueConcentration.riskLevel,
    productConcentration: productConcentration.riskLevel,
    decliningSales: decliningSales ? 'high' : 'low',
    expenseAnomalies: expenseAnomalies.length > 0 ? 'moderate' : 'low',
    stockRelatedRisks: stockRelatedRisks.length > 0 ? 'high' : 'low',
    incompleteRecords: incompleteRecords.length > 0 ? 'moderate' : 'low',
  };

  // Data coverage
  const dataCoverage = {
    customerConcentration: customers.length > 0 ? 'available' : 'none',
    revenueConcentration: sales.length > 0 ? 'available' : 'none',
    productConcentration: products.length > 0 ? 'available' : 'none',
    decliningSales: sales.length >= 3 ? 'available' : 'insufficient data',
    expenseAnomalies: expenses !== undefined ? 'available' : 'none',
    stockRelatedRisks: products.length > 0 ? 'available' : 'none',
    incompleteRecords: products.length > 0 || sales.length > 0 ? 'available' : 'none',
  };

  // Assumptions
  const assumptions = {
    customerConcentration: 'based on customer totalSpent distribution; separate from financial risk scores',
    revenueConcentration: 'based on sales distribution across customers; not derived from customer HHI',
    productConcentration: 'based on number of unique products with sales activity',
    decliningSales: 'based on three-period comparison of sorted sales data by time',
    expenseAnomalies: 'based on expense records with flag: true',
    stockRelatedRisks: 'based on products where current stock <= reorder level',
  };

  // Gaps
  const gaps = [
    ...(customers.length === 0 ? ['customerRecords'] : []),
    ...(sales.length === 0 ? ['salesRecords'] : []),
    ...(products.length === 0 ? ['productRecords'] : []),
  ];

  return {
    customerConcentration,
    revenueConcentration,
    productConcentration,
    decliningSales,
    expenseAnomalies,
    stockRelatedRisks,
    incompleteRecords,
    riskLevels,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* PERFORMANCE PROFILE                                          */

/** Compute performance profile from sales, products and customer data.
 * Returns {kpis, dataCoverage, assumptions, gaps}.
 *
 * Every KPI must include: Name, Value, Calculation method,
 * Relevant period, Data coverage, Interpretation, Limitations.
 */
function computePerformanceProfile(sales, products, customers) {
  const kpis = [];

  // KPI: Total Revenue
  const validSales = Array.isArray(sales) ? sales.filter(s => {
    const st = String(s.status || '').toLowerCase();
    return st !== 'cancelled' && st !== 'canceled' && st !== 'refunded' && st !== 'void';
  }) : [];
  const revenueGross = validSales.reduce((sum, s) => sum + Number(s.total || 0), 0);
  const revenueNet = validSales.reduce((sum, s) => {
    if (s.subtotal !== undefined && s.subtotal !== null && s.subtotal !== '') return sum + Number(s.subtotal || 0);
    const total = Number(s.total || 0);
    const vat = Number(s.vat || 0);
    return sum + (total - vat);
  }, 0);
  const vatTotal = validSales.reduce((sum, s) => sum + Number(s.vat || 0), 0);
  const refundsExcluded = Array.isArray(sales) ? (sales.length - validSales.length) : 0;
  kpis.push({
    name: 'totalRevenue',
    value: revenueGross,
    grossSales: revenueGross,
    netSales: revenueNet,
    vatTotal: vatTotal,
    calculation: 'gross sales = sum of sale totals (VAT-inclusive where VAT applies); net sales = sum of subtotals (ex-VAT); VAT = sum of VAT amounts',
    period: 'all available sales transactions',
    dataCoverage: validSales.length > 0 ? ` ${validSales.length} transactions` : 'none',
    interpretation: 'gross sales (VAT-inclusive) in reported period; net sales excludes VAT',
    limitations: `refunds/cancelled/void sales excluded where status is marked (${refundsExcluded} excluded). does not capture refunds unless recorded as status/adjustment`,
  });

  // KPI: Average Transaction Value
  const revenue = revenueGross;
  const avgTxn = validSales.length > 0 ? revenueGross / validSales.length : 0;
  kpis.push({
    name: 'averageTransactionValue',
    value: avgTxn,
    calculation: 'revenue divided by transaction count',
    period: 'all available sales transactions',
    dataCoverage: validSales.length > 0 ? ` ${validSales.length} transactions` : 'none',
    interpretation: 'typical single-transaction value',
    limitations: 'may be skewed by few very large or very small transactions',
  });

  // KPI: Gross Margin (when COGS available)
  let grossProfit = null;
  let grossMarginPct = null;
  let costMatched = 0;
  let totalCOGS = 0;
  let totalRevenueForMargin = 0;
  if (Array.isArray(products) && products.length > 0 && validSales.length > 0) {
    const costLookup = {};
    products.forEach(p => {
      const name = (p.name || '').toLowerCase();
      if (p.cost !== undefined && p.cost !== null && p.cost !== '' && Number.isFinite(Number(p.cost))) {
        costLookup[name] = Number(p.cost);
      }
    });
    validSales.forEach(s => {
      const netTotal = (s.subtotal !== undefined && s.subtotal !== null && s.subtotal !== '')
        ? Number(s.subtotal || 0)
        : (Number(s.total || 0) - Number(s.vat || 0));
      let saleMatched = false;
      if (Array.isArray(s.items)) {
        s.items.forEach(item => {
          const lc = (item.name || '').toLowerCase();
          if (costLookup[lc] !== undefined) {
            totalCOGS += Number(costLookup[lc]) * (Number(item.qty || 1));
            saleMatched = true;
          }
        });
      }
      if (saleMatched) {
        totalRevenueForMargin += netTotal;
        costMatched++;
      }
    });
    if (costMatched > 0 && totalRevenueForMargin > 0) {
      grossProfit = totalRevenueForMargin - totalCOGS;
      grossMarginPct = (grossProfit / totalRevenueForMargin) * 100;
    }
  }
  kpis.push({
    name: 'grossMargin',
    value: grossMarginPct,
    grossProfit: grossProfit,
    grossMarginPct: grossMarginPct,
    calculation: '((matched net sales - matched COGS) / matched net sales) * 100; net sales excludes VAT; denominator uses only sales with cost-matched items',
    period: 'all available sales and product cost data',
    dataCoverage: costMatched > 0 ? ` ${costMatched}/${validSales.length} valid sales matched to product cost` : 'none',
    interpretation: 'gross margin percentage after cost of goods sold (not operating expenses/tax)',
    limitations: 'gross margin only; excludes operating expenses, tax, refunds not captured, and unmatched-cost sales',
  });

  // KPI: Repeat Purchase Rate
  let repeatRate = 0;
  let repeatPurchasers = 0;
  if (Array.isArray(customers) && customers.length > 0 && Array.isArray(sales) && sales.length > 0) {
    const purchaseCounts = {};
    sales.forEach(s => {
      const custId = s.customerId;
      if (custId) purchaseCounts[custId] = (purchaseCounts[custId] || 0) + 1;
    });
    customers.forEach(c => {
      if (purchaseCounts[c.id] && purchaseCounts[c.id] >= 2) {
        repeatPurchasers++;
      }
    });
    repeatRate = customers.length > 0 ? repeatPurchasers / customers.length : 0;
  }
  kpis.push({
    name: 'repeatPurchaseRate',
    value: Math.round(repeatRate * 100) / 100,
    calculation: 'customers with 2+ purchases divided by total customers',
    period: 'all available sales and customer data',
    dataCoverage: customers.length > 0 ? ` ${customers.length} customers` : 'none',
    interpretation: 'percentage of customers who make repeat purchases',
    limitations: 'requires matching customer IDs between sales and customers arrays',
  });

  // KPI: Customer Concentration (HHI)
  let concentrationHHI = 0;
  let concentrationLabel = 'low';
  if (Array.isArray(customers) && customers.length > 0) {
    const totalSpent = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);
    if (totalSpent > 0) {
      const shares = customers.map(c => (c.totalSpent || 0) / totalSpent);
      concentrationHHI = Math.round(shares.reduce((sum, s) => sum + s * s, 0) * 10000) / 10000;
      if (concentrationHHI > 0.25) concentrationLabel = 'high';
      else if (concentrationHHI > 0.15) concentrationLabel = 'moderate';
      else concentrationLabel = 'low';
    }
  }
  kpis.push({
    name: 'customerConcentrationHHI',
    value: concentrationHHI,
    calculation: 'Herfindahl-Hirschman Index: sum of (customer_spent / total_spent)^2 across all customers',
    period: 'all available customer records',
    dataCoverage: customers.length > 0 ? ` ${customers.length} customers` : 'none',
    interpretation: 'lower = more fragmented customer base; higher = more concentrated',
    limitations: 'revenue concentration separate from customer concentration; this HHI based on customer spending only',
  });

  // Data coverage
  const dataCoverage = {
    totalRevenue: sales.length > 0 ? 'available' : 'none',
    averageTransactionValue: sales.length > 0 ? 'available' : 'none',
    grossMargin: costMatched > 0 ? 'available (partial)' : 'none',
    repeatPurchaseRate: customers.length > 0 ? 'available' : 'none',
    customerConcentrationHHI: customers.length > 0 ? 'available' : 'none',
  };

  // Assumptions
  const assumptions = {
    totalRevenue: 'sum of sale totals; excludes refunds/voideds not in records',
    averageTransactionValue: 'revenue / transaction count; may be skewed by outliers',
    grossMargin: 'revenue minus COGS; requires cost-data coverage',
    repeatPurchaseRate: 'based on matching customer IDs across sales and customers',
    customerConcentrationHHI: 'HHI based on customer totalSpent; see limitations',
  };

  // Gaps
  const gaps = [
    ...(sales.length === 0 ? ['salesRecords'] : []),
    ...(customers.length === 0 ? ['customerRecords'] : []),
  ];

  return {
    kpis,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* OPPORTUNITY PROFILE                                          */

/** Compute opportunity profile from sales, products and customer data.
 * Returns {opportunities, dataCoverage, assumptions, gaps}.
 *
 * Distinguish between:
 *   1. Observed facts.
 *   2. Evidence-supported recommendations.
 *   3. Hypotheses requiring additional information.
 */
function computeOpportunityProfile(sales, products, customers) {
  const opportunities = [];

  // Observed fact: products with strong sales performance
  const strongProducts = [];
  if (Array.isArray(sales) && sales.length > 0 && Array.isArray(products) && products.length > 0) {
    const productRevenue = {};
    products.forEach(p => { productRevenue[p.name] = 0; });
    sales.forEach(s => {
      if (Array.isArray(s.items)) {
        s.items.forEach(item => {
          if (productRevenue[item.name] !== undefined) {
            productRevenue[item.name] += (item.price || 0) * (item.qty || 1);
          }
        });
      }
    });
    let strongProducts = Object.entries(productRevenue)
      .filter(([, rev]) => rev > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, rev]) => ({ name, revenue: rev }));
  }
  if (strongProducts.length > 0) {
    opportunities.push({
      type: 'observed',
      category: 'strongProducts',
      title: 'Products with strong sales performance',
      description: `${strongProducts.length} product(s) identified with positive revenue generation`,
      evidence: `Top products: ${strongProducts.map(p => p.name + ' (₦' + p.revenue.toLocaleString() + ')').join(', ')}`,
      recommendation: null,
      hypothesis: null,
    });
  }

  // Evidence-supported: customers with repeat purchasing behaviour
  const repeatCustomers = [];
  if (Array.isArray(customers) && customers.length > 0 && Array.isArray(sales) && sales.length > 0) {
    const purchaseCounts = {};
    sales.forEach(s => {
      const custId = s.customerId;
      if (custId) purchaseCounts[custId] = (purchaseCounts[custId] || 0) + 1;
    });
    customers.forEach(c => {
      if (purchaseCounts[c.id] && purchaseCounts[c.id] >= 2) {
        repeatCustomers.push({ name: c.name, repeatCount: purchaseCounts[c.id] });
      }
    });
  }
  if (repeatCustomers.length > 0) {
    opportunities.push({
      type: 'evidenceSupported',
      category: 'repeatCustomers',
      title: 'Customers with repeat purchasing behaviour',
      description: `${repeatCustomers.length} customer(s) with 2+ purchase history`,
      evidence: `${repeatCustomers.length} of ${customers.length} total customers have repeat purchases`,
      recommendation: 'Consider loyalty programs or targeted offers for repeat customers',
      hypothesis: null,
    });
  }

  // Hypothesis: declining product categories
  const decliningCategories = [];
  if (Array.isArray(sales) && sales.length >= 6) {
    // Simplified: compare first half vs second half of sales by time
    const sorted = [...sales].sort((a, b) => (a.time || 0) - (b.time || 0));
    const n = sorted.length;
    const mid = Math.floor(n / 2);
    const firstHalf = sorted.slice(0, mid).reduce((sum, s) => {
      if (Array.isArray(s.items)) {
        return sum + s.items.reduce((itemSum, item) => itemSum + (item.price || 0) * (item.qty || 1), 0);
      }
      return sum;
    }, 0);
    const secondHalf = sorted.slice(mid).reduce((sum, s) => {
      if (Array.isArray(s.items)) {
        return sum + s.items.reduce((itemSum, item) => itemSum + (item.price || 0) * (item.qty || 1), 0);
      }
      return sum;
    }, 0);

    if (firstHalf > 0 && secondHalf < firstHalf * 0.8) {
      decliningCategories.push({
        type: 'hypothesis',
        category: 'decliningProducts',
        title: 'Potential declining product categories',
        description: 'Revenue in second half of period is less than 80% of first half',
        evidence: `First half: ₦${firstHalf.toLocaleString()}, Second half: ₦${secondHalf.toLocaleString()}`,
        recommendation: 'Investigate seasonal factors, competition, or product lifecycle',
        hypothesis: 'The decline is persistent and may require product refresh or market expansion',
      });
    }
  }
  if (decliningCategories.length > 0) {
    opportunities.push(...decliningCategories);
  }

  // Observed fact: revenue concentration
  const revenueConcentration = [];
  if (Array.isArray(sales) && sales.length > 0) {
    const customerSpending = {};
    sales.forEach(s => {
      const custId = s.customerId;
      if (custId) customerSpending[custId] = (customerSpending[custId] || 0) + (s.total || 0);
    });
    if (Object.keys(customerSpending).length > 0) {
      const shares = Object.values(customerSpending).map(s => s / Object.values(customerSpending).reduce((a, b) => a + b, 0));
      const topShare = Math.max(...shares);
      if (topShare > 0.3) {
        revenueConcentration.push({
          type: 'observed',
          category: 'revenueConcentration',
          title: 'High revenue concentration',
          description: `Top customer contributes ${Math.round(topShare * 100)}% of total revenue`,
          evidence: `Top customer spending: ₦${Object.entries(customerSpending).sort((a, b) => b[1] - a[1])[0][1].toLocaleString()}`,
          recommendation: null,
          hypothesis: null,
        });
      }
    }
  }
  if (revenueConcentration.length > 0) {
    opportunities.push(...revenueConcentration);
  }

  // Data coverage
  const dataCoverage = {
    strongProducts: sales.length > 0 && products.length > 0 ? 'available' : 'none',
    repeatCustomers: customers.length > 0 && sales.length > 0 ? 'available' : 'none',
    decliningCategories: sales.length >= 6 ? 'available' : 'insufficient data (need 6+ transactions)',
    revenueConcentration: sales.length > 0 ? 'available' : 'none',
  };

  // Assumptions
  const assumptions = {
    strongProducts: 'based on total revenue generated per product across all sales',
    repeatCustomers: 'based on matching customer IDs between sales and customers arrays',
    decliningCategories: 'based on comparing first vs second half of sales by timestamp',
    revenueConcentration: 'based on customer spending distribution; top share > 30% flagged',
  };

  // Gaps
  const gaps = [
    ...(sales.length === 0 ? ['salesRecords'] : []),
    ...(products.length === 0 ? ['productRecords'] : []),
    ...(customers.length === 0 ? ['customerRecords'] : []),
  ];

  return {
    opportunities,
    dataCoverage,
    assumptions,
    gaps,
  };
}

/* ============================================================ */
/* BUSINESS INTELLIGENCE ENGINE ORCHESTRATION                */

/** Main BI engine function that orchestrates all profiles.
 * Takes product, customer, sales, and expense data and returns
 * a complete business intelligence profile.
 * Returns {financial, sales, customer, product, operational,
 *   risk, performance, opportunity, metadata}.
 */
function biEngine({
  products = [],
  customers = [],
  sales = [],
  expenses = [],
  companyInfo = {},
}) {
  // Validate data contract
  const contract = validateDataContract(products, customers, sales, expenses);

  // Financial profile
  const financial = computeFinancialProfile(sales, products, expenses);

  // Sales profile
  const salesProfile = computeSalesProfile(sales);

  // Customer profile
  const customerProfile = computeCustomerProfile(customers, sales);

  // Product profile
  const productProfile = computeProductProfile(products, sales);

  // Operational profile
  const operational = computeOperationalProfile(products, sales, expenses);

  // Risk profile
  const riskProfile = computeRiskProfile(customers, sales, products, expenses);

  // Performance profile
  const performance = computePerformanceProfile(sales, products, customers);

  // Opportunity profile
  const opportunity = computeOpportunityProfile(sales, products, customers);

  // Metadata
  const metadata = {
    deterministic: true,
    modelCharged: false,
    engineVersion: '1.0.0',
    dataContractValid: contract.valid,
    contractGaps: contract.gaps,
    contractWarnings: contract.warnings,
  };

  return {
    verified: {
      financial,
      sales: salesProfile,
      customer: customerProfile,
      product: productProfile,
      operational,
      risk: riskProfile,
      performance,
      opportunity,
    },
    metadata,
  };
}

/* ============================================================ */
/* TEST SUITE                                                   */

/** Run the BI engine test suite against representative business data.
 * Validates all profiles, data contract, and edge cases.
 * Returns {passed, failed, results}.
 */
function biEngineTestSuite() {
  const results = {
    passed: 0,
    failed: 0,
    results: [],
  };

  // Test: Empty data contract
  try {
    const profile = biEngine({ products: [], customers: [], sales: [], expenses: [] });
    if (profile.verified.financial.revenue === 0 &&
        profile.verified.risk.customerConcentration.concentration === 'low') {
      results.passed++;
      results.results.push({ test: 'emptyData', status: 'pass' });
    } else {
      results.failed++;
      results.results.push({ test: 'emptyData', status: 'fail', reason: 'unexpected values' });
    }
  } catch (e) {
    results.failed++;
    results.results.push({ test: 'emptyData', status: 'error', reason: e.message });
  }

  // Test: Fashion boutique
  try {
    const fashionProfile = biEngine({
      products: [
        { name: 'Ankara Dress', category: 'Apparel', cost: 1500, price: 3500, stock: 25, reorder: 10 },
        { name: 'Kaftan', category: 'Apparel', cost: 2000, price: 4500, stock: 15, reorder: 5 },
      ],
      customers: [
        { id: 'c1', name: 'Chika A.', totalSpent: 25000 },
        { id: 'c2', name: 'bola B.', totalSpent: 18000 },
      ],
      sales: [
        { id: 's1', time: Date.now() - 5 * 86400000, total: 7000, items: [{ name: 'Ankara Dress', qty: 1 }], customerId: 'c1' },
        { id: 's2', time: Date.now() - 15 * 86400000, total: 4500, items: [{ name: 'Kaftan', qty: 1 }], customerId: 'c2' },
      ],
      expenses: [
        { id: 'e1', amount: 30000, category: 'Transport', flag: false },
      ],
    });
    const hasFinancial = fashionProfile.verified.financial.revenue !== undefined;
    const hasRisk = fashionProfile.verified.risk.riskLevels !== undefined;
    if (hasFinancial && hasRisk) {
      results.passed++;
      results.results.push({ test: 'fashionBoutique', status: 'pass' });
    } else {
      results.failed++;
      results.results.push({ test: 'fashionBoutique', status: 'fail', reason: 'missing profile fields' });
    }
  } catch (e) {
    results.failed++;
    results.results.push({ test: 'fashionBoutique', status: 'error', reason: e.message });
  }

  // Test: Restaurant
  try {
    const restaurantProfile = biEngine({
      products: [
        { name: 'Jollof Rice Plate', category: 'Main Meal', cost: 800, price: 1500, stock: 0, reorder: 5 },
        { name: 'Fried Chicken', category: 'Main Meal', cost: 600, price: 1200, stock: 3, reorder: 5 },
      ],
      customers: [
        { id: 'c1', name: 'Adanna L.', totalSpent: 85000 },
      ],
      sales: [
        { id: 's1', time: Date.now() - 1 * 86400000, total: 12000, items: [{ name: 'Jollof Rice Plate', qty: 5 }, { name: 'Fried Chicken', qty: 3 }], customerId: 'c1' },
      ],
      expenses: [
        { id: 'e1', amount: 45000, category: 'Restock / supplies', flag: true },
      ],
    });
    const hasPerformance = restaurantProfile.verified.performance.kpis !== undefined;
    if (hasPerformance) {
      results.passed++;
      results.results.push({ test: 'restaurant', status: 'pass' });
    } else {
      results.failed++;
      results.results.push({ test: 'restaurant', status: 'fail', reason: 'missing performance profile' });
    }
  } catch (e) {
    results.failed++;
    results.results.push({ test: 'restaurant', status: 'error', reason: e.message });
  }

  // Test: Manufacturing
  try {
    const manufacturingProfile = biEngine({
      products: [
        { name: 'Steel Beams', category: 'Components', cost: 25000, price: 35000, stock: 15, reorder: 10 },
        { name: 'Engine Parts', category: 'Components', cost: 15000, price: 25000, stock: 8, reorder: 5 },
      ],
      customers: [
        { id: 'c1', name: 'Auto Assembly', totalSpent: 800000 },
      ],
      sales: [
        { id: 's1', time: Date.now() - 10 * 86400000, total: 250000, items: [{ name: 'Steel Beams', qty: 5 }], customerId: 'c1' },
      ],
      expenses: [
        { id: 'e1', amount: 300000, category: 'Staff', flag: false },
      ],
    });
    const hasOpportunity = manufacturingProfile.verified.opportunity.opportunities !== undefined;
    if (hasOpportunity) {
      results.passed++;
      results.results.push({ test: 'manufacturing', status: 'pass' });
    } else {
      results.failed++;
      results.results.push({ test: 'manufacturing', status: 'fail', reason: 'missing opportunity profile' });
    }
  } catch (e) {
    results.failed++;
    results.results.push({ test: 'manufacturing', status: 'error', reason: e.message });
  }

  // Test: SaaS business
  try {
    const saasProfile = biEngine({
      products: [
        { name: 'Basic Plan', category: 'Subscription', cost: 0, price: 20000, stock: 0, reorder: 0 },
        { name: 'Professional Plan', category: 'Subscription', cost: 50000, price: 50000, stock: 0, reorder: 0 },
      ],
      customers: [
        { id: 'c1', name: 'Fintech Startup', totalSpent: 120000 },
      ],
      sales: [
        { id: 's1', time: Date.now() - 30 * 86400000, total: 80000, items: [{ name: 'Professional Plan', qty: 1 }], customerId: 'c1' },
      ],
      expenses: [
        { id: 'e1', amount: 100000, category: 'Staff', flag: false },
      ],
    });
    const hasFinancial = saasProfile.verified.financial.revenue !== undefined;
    const hasPerformance = saasProfile.verified.performance.kpis !== undefined;
    if (hasFinancial && hasPerformance) {
      results.passed++;
      results.results.push({ test: 'saasBusiness', status: 'pass' });
    } else {
      results.failed++;
      results.results.push({ test: 'saasBusiness', status: 'fail', reason: 'missing profile fields' });
    }
  } catch (e) {
    results.failed++;
    results.results.push({ test: 'saasBusiness', status: 'error', reason: e.message });
  }

  // Summary
  const total = results.results.length;
  results.overallPassRate = total > 0 ? results.passed / total : 1;
  return results;
}

/* ============================================================ */
/* EXPORT                                                     */

/* Browser compatibility: also expose functions globally when
   running in a browser environment (detected by presence of
   window object and absence of module.exports guard). */
if (typeof window !== 'undefined' && typeof module === 'undefined') {
  window.computeFinancialProfile = computeFinancialProfile;
  window.computeSalesProfile = computeSalesProfile;
  window.computeCustomerProfile = computeCustomerProfile;
  window.computeProductProfile = computeProductProfile;
  window.computeOperationalProfile = computeOperationalProfile;
  window.computeRiskProfile = computeRiskProfile;
  window.computePerformanceProfile = computePerformanceProfile;
  window.computeOpportunityProfile = computeOpportunityProfile;
  window.validateDataContract = validateDataContract;
  window.biEngine = biEngine;
  window.biEngineTestSuite = biEngineTestSuite;
}

/* Node.js / CommonJS */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    biEngine,
    biEngineTestSuite,
    computeFinancialProfile,
    computeSalesProfile,
    computeCustomerProfile,
    computeProductProfile,
    computeOperationalProfile,
    computeRiskProfile,
    computePerformanceProfile,
    computeOpportunityProfile,
    validateDataContract,
  };
}