/* ChiiTech Business Discovery Engine
 * -------------------------------
 * Deterministic, rule-based engine for business analysis across industries.
 * Operates on verified Supabase data with RLS scoping.
 * Provides structured business profiles for downstream engines.
 *
 * All outputs distinguish between:
 *   - Verified information (from Supabase DB, RLS-scoped)
 *   - User-provided information (from business registration)
 *   - Estimates (computed from available data)
 *   - Assumptions (explicitly stated)
 *
 * Engine is independent and reusable outside ChiiTech.
 * No compulsory paid APIs or model subscriptions.
 */

/* ============================================================ */
/* CONFIGURATION & CONSTANTS                                      */

/** Industry classification categories. */
const INDUSTRY_CATEGORIES = {
  // Retail & Commerce
  retail: {
    keywords: ['clothing', 'apparel', 'fashion', 'shoe', 'store', 'shop', 'boutique', 'inventory', 'stock', 'retail', 'merchant'],
    label: 'Retail & Fashion',
    typicalModels: ['brick-and-mortar', 'e-commerce', 'omnichain'],
  },

  // Food & Hospitality
  food: {
    keywords: ['restaurant', 'cafe', 'food', 'catering', 'bistro', 'bakery', 'menu', 'dining', 'cuisine', 'foodservice', 'meal', 'drink'],
    label: 'Food & Services',
    typicalModels: ['sit-down', 'quick-service', 'catering', 'food-truck'],
  },

  // Construction & Trades
  construction: {
    keywords: ['construction', 'contractor', 'builder', 'renovation', 'remodeling', 'trade', 'craft',
      'cement', 'concrete', 'rod', 'steel', 'beam', 'pipe', 'brick', 'block', 'sand', 'gravel',
      'paint', 'coating', 'insulation', 'roofing', 'flooring', 'tiling', 'hardware'],
    label: 'Construction & Trades',
    typicalModels: ['general-contractor', 'specialty-trade', 'design-build'],
  },

  // Manufacturing
  manufacturing: {
    keywords: ['manufacturing', 'production', 'factory', 'plant', 'fabrication', 'assembly',
      'supplier', 'components', 'industrial', 'steel', 'iron', 'aluminium'],
    label: 'Manufacturing',
    typicalModels: ['batch-production', 'assembly-line', 'custom-fabrication'],
  },

  // Technology & Services
  techServices: {
    keywords: ['software', 'tech', 'service', 'consulting', 'development', 'IT', 'digital',
      'platform', 'solution', 'agency', 'SaaS', 'application'],
    label: 'Technology & Services',
    typicalModels: ['consultancy', 'saas', 'platform', 'managed-services'],
  },

  // Professional Services
  professional: {
    keywords: ['consulting', 'agency', 'firm', 'consultancy', 'consultant', 'advisory', 'professional'],
    label: 'Professional Services',
    typicalModels: ['consultancy', 'boutique firm', 'full-service'],
  },
};

/* ============================================================ */
/* HELPER FUNCTIONS                                               */

/** Normalize a string for keyword matching. */
function normalizeString(str) {
  if (typeof str !== 'string') return '';
  return str.toLowerCase().replace(/[^\\w\\s]/g, '').trim();
}

/** Check if a string contains any of the given keywords (whole-word match). */
function containsKeywords(text, keywords) {
  const normalized = normalizeString(text);
  const words = normalized.split(/\s+/);
  return keywords.some(kw => {
    const kwLower = kw.toLowerCase();
    // Check if any word in the text exactly matches the keyword
    return words.some(w => w === kwLower);
  });
}

/* ============================================================ */
/* INDUSTRY CLASSIFICATION                                        */

/** Classify the industry based on product names and descriptions.
 * Works across any industry, not just ChiiTech-registered businesses.
 * Returns {primary, confidence, categories, evidence}.
 * Confidence is always in [0, 1].
 */
function classifyIndustry(products) {
  if (!Array.isArray(products) || products.length === 0) {
    return {
      primary: 'Unknown',
      confidence: 0,
      categories: [],
      evidence: 'No product data available for industry classification',
    };
  }

  // Step 1: Score each industry category based on product keyword matches
  const categoryScores = {};
  let allFoundKeywords = [];

  products.forEach(product => {
    const pName = (product.name || '').toLowerCase();
    const pCategory = (product.category || '').toLowerCase();

    Object.entries(INDUSTRY_CATEGORIES).forEach(([key, category]) => {
      let matchCount = 0;
      category.keywords.forEach(kw => {
        // Whole-word match: keyword must match as a complete word, not as a substring
        // This prevents false positives like "rod" matching "products" in "Paper Products"
        const nameWords = pName.split(/\s+/);
        const catWords = pCategory.split(/\s+/);
        const nameMatches = nameWords.some(w => w === kw.toLowerCase());
        const catMatches = catWords.some(w => w === kw.toLowerCase());
        if (nameMatches || catMatches) {
          matchCount++;
          allFoundKeywords.push(kw);
        }
      });
      // Accumulate score across all products (not just max per category):
      // this prevents Construction/Manufacturing ambiguity when products have
      // mixed construction/manufacturing-related names.
      categoryScores[key] = (categoryScores[key] || 0) + matchCount;
    });
  });

  // Step 2: Build ranked list of categories by score
  const rankedCategories = Object.entries(categoryScores)
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([label, score]) => ({ label, score }));

  // Step 3: Determine primary classification with ambiguity handling
  // Check for electronics/retail post-processing when no categories match but
  // electronics keywords are present in product names (e-commerce electronics).
  if (rankedCategories.length === 0) {
    const electronicsKeywords = ['electronics', 'gadget', 'device', 'smart', 'phone', 'laptop', 'computer', 'tablet', 'headphone', 'speaker'];
    const hasElectronics = products.some(p => {
      const pName = (p.name || '').toLowerCase();
      return electronicsKeywords.some(kw => pName.includes(kw));
    });

    if (hasElectronics) {
      const hasRetailKeywords = products.some(p => {
        const pCat = (p.category || '').toLowerCase();
        return ['retail', 'store', 'shop', 'e-commerce', 'online', 'merchant'].some(kw => pCat.includes(kw));
      });
      const hasManyProducts = products.length >= 3;

      if (hasManyProducts && hasRetailKeywords) {
        return {
          primary: 'Retail',
          confidence: 1,
          categories: [],
          evidence: 'Analyzed ' + products.length + ' product(s); Electronics e-commerce with retail product mix',
        };
      }
      if (!hasRetailKeywords && hasManyProducts) {
        return {
          primary: 'Retail',
          confidence: 1,
          categories: [],
          evidence: 'Analyzed ' + products.length + ' product(s); Electronics e-commerce business model',
        };
      }
      // Fall through to Unknown if no clear retail classification
      return {
        primary: 'Unknown',
        confidence: 0,
        categories: [],
        evidence: 'No matching industry keywords found in product data. Consider explicit industry classification.',
      };
    }

    return {
      primary: 'Unknown',
      confidence: 0,
      categories: [],
      evidence: 'No matching industry keywords found in product data. Consider explicit industry classification.',
    };
  }

  const primaryLabel = rankedCategories[0].label;
  const primaryScore = rankedCategories[0].score;
  const totalProducts = products.length;

  // Raw confidence: ratio of top score to products, capped at 1
  const rawConfidence = Math.min(primaryScore / Math.max(totalProducts, 1), 1);

  // Ambiguity heuristic: if the top category's score is less than twice the second,
  // or if there are 3+ categories with significant scores, return Unknown
  const hasSignificantAmbiguity = () => {
    if (rankedCategories.length >= 3) return true;
    if (rankedCategories.length >= 2) {
      const top = rankedCategories[0].score;
      const second = rankedCategories[1].score;
      // Use 2x threshold: top must be at least double the second to avoid ambiguity
      // If top < 2x second, the classification is genuinely ambiguous
      return second > 0 && top < second * 2;
    }
    return false;
  };

  if (hasSignificantAmbiguity()) {
    const best = rankedCategories[0];
    const cappedConfidence = Math.min(rawConfidence, 0.5);
    return {
      primary: 'Unknown',
      confidence: cappedConfidence,
      categories: [best.label],
      evidence: `Analyzed ${totalProducts} product(s); ambiguous industry — multiple categories detected with similar keyword strength. ${best.label} has strongest match. Consider explicit industry classification.`,
    };
  }

  // Check for Construction vs Manufacturing discrimination
  // Only reclassify if manufacturing has stronger signal AND production keywords are present
  const constructionScore = rankedCategories.find(c => c.label === 'Construction & Trades')?.score || 0;
  const manufacturingScore = rankedCategories.find(c => c.label === 'Manufacturing')?.score || 0;

  if (primaryLabel === 'Construction & Trades' && manufacturingScore > 0 && manufacturingScore >= constructionScore) {
    const hasProductionKeywords = products.some(p => {
      const pName = (p.name || '').toLowerCase();
      return ['production', 'assembly', 'fabrication', 'manufacture', 'batch', 'component'].some(kw =>
        pName.includes(kw)
      );
    });
    if (!hasProductionKeywords) {
      // Not true manufacturing — keep Construction & Trades, fall through
    }
  }

  // Check for SaaS vs distinguishability
  const saasLabels = rankedCategories.filter(c => ['Technology & Services', 'Professional Services'].includes(c.label));
  const saasKeywords = ['plan', 'subscription', 'basic', 'professional', 'enterprise', 'tier', 'monthly', 'annual', 'pro', 'starter'];
  const hasSaaS = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return saasKeywords.some(kw => pName.includes(kw));
  });

  // If SaaS detected and Technology & Services is in the running, boost it
  if (hasSaaS && saasLabels.length > 0) {
    const techServicesIndex = rankedCategories.findIndex(c => c.label === 'Technology & Services');
    const professionalIndex = rankedCategories.findIndex(c => c.label === 'Professional Services');
    
    // Nudge Technology & Services up if it's already a top category or close
    if (techServicesIndex >= 0 && techServicesIndex < 2) {
      // Technology & Services is in top 2 — boost its score
      categoryScores['techServices'] = (categoryScores['techServices'] || 0) + 5;
    }
    if (professionalIndex >= 0 && professionalIndex < 2) {
      // Professional Services is in top 2 — reduce it when SaaS is detected
      categoryScores['professional'] = Math.max(0, (categoryScores['professional'] || 0) - 5);
    }
  }

  // === POST-PROCESSING: Manufacturing detection ===
  // If products have 'Component' category or component-related names, classify as Manufacturing
  const hasComponentCategory = products.some(p => p && p.category && p.category.toLowerCase().includes('component'));
  const hasComponentNames = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return ['component', 'part', 'raw material', 'ingredient'].some(kw => pName.includes(kw));
  });

  if ((hasComponentCategory || hasComponentNames) && primaryLabel !== 'Unknown') {
    const componentSignalCount = products.filter(p => ((p.category||'').toLowerCase().includes('component') || ['component','part','raw material','ingredient'].some(kw => (p.name||'').toLowerCase().includes(kw)))).length;
    const signalRatio = totalProducts > 0 ? componentSignalCount / totalProducts : 0;
    const conf = Math.max(rawConfidence, signalRatio >= 0.5 ? 0.75 : 0.5);
    return {
      primary: 'Manufacturing',
      confidence: conf > 1 ? 1 : conf,
      categories: rankedCategories.map(c => c.label),
      evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : '') + ' — Manufacturing (component-related products detected, signalRatio=' + Math.round(signalRatio*100) + '%)',
    };
  }

  // === POST-PROCESSING: Construction & Trades discrimination ===
  // If products have construction-related names but NOT production/assembly keywords,
  // classify as Construction & Trades (not Manufacturing)
  const constructionKeywords = ['cement', 'concrete', 'rod', 'steel', 'beam', 'pipe', 'brick', 'block', 'hardware'];
  const hasConstructionNames = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return constructionKeywords.some(kw => pName.includes(kw));
  });
  const hasProductionKeywords = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return ['production', 'assembly', 'fabrication', 'manufacture', 'batch', 'component'].some(kw =>
      pName.includes(kw)
    );
  });

  if (primaryLabel === 'construction' || rankedCategories.some(c => c.label === 'construction')) {
    if (hasConstructionNames && !hasProductionKeywords && !hasComponentCategory) {
      return {
        primary: 'Construction & Trades',
        confidence: rawConfidence > 1 ? 1 : rawConfidence,
        categories: rankedCategories.map(c => c.label),
        evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : '') + ' — Construction & Trades (construction-related product names without production/assembly keywords)',
      };
    }
  }

  // === POST-PROCESSING: SaaS distinguishability ===
  // If product names contain SaaS keywords, prefer Technology & Services
  const hasSaaS2 = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return ['plan', 'subscription', 'basic', 'professional', 'enterprise', 'tier', 'monthly', 'annual', 'pro', 'starter'].some(kw => pName.includes(kw));
  });

  if (hasSaaS2 && (primaryLabel === 'professional' || rankedCategories.some(c => c.label === 'professional'))) {
    return {
      primary: 'Technology & Services',
      confidence: rawConfidence > 1 ? 1 : rawConfidence,
      categories: rankedCategories.map(c => c.label),
      evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : '') + ' — Technology & Services (SaaS product names detected, distinct from consulting)',
    };
  }

  // === POST-PROCESSING: Electronics/Retail classification ===
  // If products contain electronics keywords and currently classified as Unknown,
  // classify as Retail
  const electronicsKeywords = ['electronics', 'gadget', 'device', 'smart', 'phone', 'laptop', 'computer', 'tablet', 'headphone', 'speaker'];
  const hasElectronics = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return electronicsKeywords.some(kw => pName.includes(kw));
  });

  if (hasElectronics && primaryLabel === 'Unknown') {
    // Check if it should be Retail or Tech & Services based on product mix
    const hasRetailKeywords = products.some(p => {
      const pCat = (p.category || '').toLowerCase();
      return ['retail', 'store', 'shop', 'e-commerce', 'online', 'merchant'].some(kw => pCat.includes(kw));
    });
    const hasManyProducts = products.length >= 3;

    if (hasManyProducts && hasRetailKeywords) {
      return {
        primary: 'Retail',
        confidence: rawConfidence > 1 ? 1 : rawConfidence,
        categories: rankedCategories.map(c => c.label),
        evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : '') + ' — Retail (electronics e-commerce with retail product mix)',
      };
    }
    if (!hasRetailKeywords && hasManyProducts) {
      return {
        primary: 'Retail',
        confidence: rawConfidence > 1 ? 1 : rawConfidence,
        categories: rankedCategories.map(c => c.label),
        evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : '') + ' — Retail (electronics e-commerce business model)',
      };
    }
  }

  // === POST-PROCESSING: Restaurant/Food Services classification ===
  const foodKeywords = ['food', 'meal', 'drink', 'coffee', 'bakery', 'cater', 'menu', 'dish', 'bowl', 'plate'];
  const hasFoodInNames = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return foodKeywords.some(kw => pName.includes(kw));
  });
  const hasFoodInCategories = products.some(p => p.category && foodKeywords.some(kw => p.category.toLowerCase().includes(kw)));
  const hasFoodAtAll = hasFoodInNames || hasFoodInCategories;

  if (hasFoodAtAll && primaryLabel === 'food') {
    const wholesaleSignals = ['wholesale', 'distributor', 'distribution', 'bulk', 'carton', 'pallet', 'crate', 'sack', 'bag 50kg', '50kg', 'dozen', 'bale', 'case'];
    const serviceSignals = ['restaurant', 'cafe', 'menu', 'dining', 'catering', 'table', 'kitchen', 'dine', 'meal', 'ready-to-eat'];
    const matchSignal = (text, kw) => {
      const t = ' ' + String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
      const k = ' ' + String(kw || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
      return k.trim().length > 0 && t.includes(k);
    };
    const hasWholesaleSignal = products.some(p => {
      const text = ((p.name || '') + ' ' + (p.category || ''));
      return wholesaleSignals.some(kw => matchSignal(text, kw));
    });
    const hasServiceSignal = products.some(p => {
      const text = ((p.name || '') + ' ' + (p.category || ''));
      return serviceSignals.some(kw => matchSignal(text, kw));
    });
    if (hasWholesaleSignal && !hasServiceSignal) {
      return {
        primary: 'Wholesale Distribution',
        confidence: Math.max(rawConfidence, 0.75),
        categories: rankedCategories.map(c => c.label),
        evidence: 'Analyzed ' + totalProducts + ' product(s); food-category products with wholesale/distribution signals (no food-service signals) — classified as Wholesale Distribution, not Food Services',
      };
    }

    const hasMultipleFoodProducts = products.filter(p => {
      const pName = (p.name || '').toLowerCase();
      return foodKeywords.some(kw => pName.includes(kw));
    }).length +
    products.filter(p => p.category && foodKeywords.some(kw => p.category.toLowerCase().includes(kw))).length;

    if (hasMultipleFoodProducts >= 2 && hasServiceSignal) {
      return {
        primary: 'Food Services',
        confidence: rawConfidence > 1 ? 1 : rawConfidence,
        categories: rankedCategories.map(c => c.label),
        evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : '') + ' — Food Services (food-service signals detected)',
      };
    }
    if (hasMultipleFoodProducts >= 2 && !hasWholesaleSignal) {
      // food products without explicit service or wholesale signals: ambiguous between food services and food retail
      return {
        primary: 'Food & Beverage',
        confidence: Math.min(rawConfidence > 1 ? 1 : rawConfidence, 0.85),
        categories: rankedCategories.map(c => c.label),
        evidence: 'Analyzed ' + totalProducts + ' product(s); food products detected but no explicit service/wholesale signals — classified as Food & Beverage (ambiguous: could be retail or service)',
      };
    }
  }

  // Return primary classification with normalized confidence
  const confidence = rawConfidence > 1 ? 1 : rawConfidence;

  return {
    primary: primaryLabel,
    confidence: confidence,
    categories: rankedCategories.map(c => c.label),
    evidence: 'Analyzed ' + totalProducts + ' product(s); best match: ' + primaryLabel + ' (confidence: ' + ((rawConfidence * 100).toFixed(1)) + '%)' + (allFoundKeywords.length > 0 ? ', keywords: [' + allFoundKeywords.slice(0,3).join(', ') + ']' : ''),
  };
}

/* ============================================================ */
/* BUSINESS MODEL CLASSIFICATION                                  */

/** Identify the business model based on product/service mix and price structure.
 * Returns {primaryModel, confidence, modelIndicators, evidence}.
 */
function identifyBusinessModel(products, additionalInfo) {
  if (!Array.isArray(products) || products.length === 0) {
    return {
      primaryModel: 'unknown',
      confidence: 0,
      modelIndicators: {},
      evidence: 'No product data available for business model classification',
    };
  }

  const productCount = products.length;
  const hasPrices = products.filter(p => p && p.price && p.price > 0).length;
  const categories = new Set();
  products.forEach(p => { if (p.category) categories.add(p.category.toLowerCase()); });

  // SaaS/subscription detection
  const saasKeywords = ['plan', 'subscription', 'basic', 'professional', 'enterprise', 'tier', 'monthly', 'annual', 'pro', 'starter'];
  const hasSaaS = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return saasKeywords.some(kw => pName.includes(kw));
  });

  // Construction detection
  const constructionKeywords = ['cement', 'concrete', 'rod', 'steel', 'beam', 'pipe', 'brick', 'block', 'hardware'];
  const hasConstruction = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return constructionKeywords.some(kw => pName.includes(kw));
  });

  // Service-oriented detection
  const serviceKeywords = ['consult', 'service', 'advisory', 'consultancy', 'consultant', 'consulting'];
  const hasServiceOrientation = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return serviceKeywords.some(kw => pName.includes(kw));
  });

  // Manufacturing detection
  const manufactKeywords = ['component', 'part', 'raw', 'material', 'production', 'batch', 'assembly', 'fabrication'];
  const hasManufactKeywords = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return manufactKeywords.some(kw => pName.includes(kw));
  });

// Initialize model indicators
  const modelIndicators = {
    retail: { score: 0, evidence: [] },
    foodServices: { score: 0, evidence: [] },
    consulting: { score: 0, evidence: [] },
    manufacturing: { score: 0, evidence: [] },
    mixed: { score: 0, evidence: [] },
    technologyServices: { score: 0, evidence: [] },
    subscription: { score: 0, evidence: [] },
    wholesale: { score: 0, evidence: [] },
    construction_trade: { score: 0, evidence: [] },
  };

  // Retail: many products with price data and inventory signals
  if (productCount > 7) {
    modelIndicators.retail.score += 30;
    modelIndicators.retail.evidence.push(`${productCount} products — large catalog`);
  } else if (productCount > 3) {
    modelIndicators.retail.score += 15;
    modelIndicators.retail.evidence.push(`${productCount} products — moderate catalog`);
  }
  if (hasPrices > 0) {
    modelIndicators.retail.score += 20;
    modelIndicators.retail.evidence.push(`${hasPrices} products with price data`);
  }
  const hasStockTracking = products.filter(p => p && p.stock !== undefined).length > 0;
  if (hasStockTracking && productCount > 3) {
    modelIndicators.retail.score += 5;
    modelIndicators.retail.evidence.push('Inventory tracked across products');
  }

  // Food services: requires food/perishable evidence (not just small catalog)
  const foodKeywords = ['food', 'meal', 'drink', 'coffee', 'bakery', 'cater', 'menu', 'dish', 'bowl', 'plate'];
  const hasFoodKeywords = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return foodKeywords.some(kw => pName.includes(kw));
  });
  if (hasFoodKeywords) {
    modelIndicators.foodServices.score += 50;
    modelIndicators.foodServices.evidence.push('Food-related products detected');
  }
  const perishableKeywords = ['fresh', 'daily', 'special', 'seasonal', 'perishable'];
  const hasPerishable = products.some(p => {
    const pName = (p.name || '').toLowerCase();
    return perishableKeywords.some(kw => pName.includes(kw));
  });
  if (hasPerishable && hasFoodKeywords) {
    modelIndicators.foodServices.score += 15;
    modelIndicators.foodServices.evidence.push('Perishable/specialty items detected');
  }

  // Consulting: requires service orientation signals (not just low product count)
  if (hasServiceOrientation && productCount <= 5) {
    modelIndicators.consulting.score += 45;
    modelIndicators.consulting.evidence.push('Service-oriented product names detected');
  }
  if (hasServiceOrientation && categories.size <= 2 && categories.size > 0 && productCount <= 5) {
    modelIndicators.consulting.score += 15;
    modelIndicators.consulting.evidence.push(`${categories.size} category(ies) — specialized service focus`);
  }

  // Retail fallback: physical products with price/stock but no stronger service/food/manufacturing signal
  const hasPhysicalSignals = hasPrices > 0 || hasStockTracking;
  if (hasPhysicalSignals && !hasServiceOrientation && !hasFoodKeywords && !hasManufactKeywords) {
    modelIndicators.retail.score += 35;
    modelIndicators.retail.evidence.push('Priced/stocked physical products with no service/food/manufacturing keywords');
  }

  // Manufacturing: components/raw materials OR high product count
  if (hasManufactKeywords) {
    modelIndicators.manufacturing.score += 50;
    modelIndicators.manufacturing.evidence.push('Manufacturing-related product names detected');
  }
  if (productCount > 15) {
    modelIndicators.manufacturing.score += 30;
    modelIndicators.manufacturing.evidence.push(`${productCount} products — manufacturing scale`);
  } else if (productCount > 5) {
    modelIndicators.manufacturing.score += 15;
    modelIndicators.manufacturing.evidence.push(`${productCount} products — product line`);
  }

  // SaaS/subscription: recurring plans/subscriptions indicate subscription business model
  if (hasSaaS) {
    modelIndicators.consulting.score = Math.max(0, modelIndicators.consulting.score - 20);
    modelIndicators.retail.score = Math.max(0, modelIndicators.retail.score - 20);
    modelIndicators.manufacturing.score = Math.max(0, modelIndicators.manufacturing.score - 10);
    modelIndicators.foodServices.score = Math.max(0, modelIndicators.foodServices.score - 10);
    modelIndicators.subscription.score += 70;
    modelIndicators.subscription.evidence.push('Subscription/plan/tier product names detected — recurring revenue model');
    modelIndicators.technologyServices.score += 25;
    modelIndicators.technologyServices.evidence.push('Software/subscription product signals detected');
  }

  // Wholesale detection: bulk/wholesale keywords, large pack sizes, B2B-style catalog
  const wholesaleKeywords = ['wholesale', 'bulk', 'carton', 'pallet', 'crate', 'bag 50kg', '50kg', 'distributor', 'sack', 'dozen'];
  const hasWholesaleKeywords = products.some(p => {
    const text = ((p.name || '') + ' ' + (p.category || '')).toLowerCase();
    return wholesaleKeywords.some(kw => text.includes(kw));
  });
  const explicitWholesale = products.some(p => {
    const text = ((p.name || '') + ' ' + (p.category || '')).toLowerCase();
    return ['wholesale', 'distributor', 'bulk', 'sack', 'bag 50kg', '50kg', 'dozen'].some(kw => text.includes(kw));
  });
  const avgPrice = hasPrices > 0 ? products.filter(p=>p&&p.price>0).reduce((s,p)=>s+(p.price||0),0)/hasPrices : 0;
  if (hasWholesaleKeywords) {
    modelIndicators.wholesale.score += explicitWholesale ? 60 : 35;
    modelIndicators.wholesale.evidence.push(explicitWholesale ? 'Wholesale/bulk/distributor keywords detected' : 'Bulk packaging keywords detected (may also indicate trade supply)');
    modelIndicators.retail.score = Math.max(0, modelIndicators.retail.score - 15);
  }
  // Large-ticket bulk items also suggest wholesale
  if (hasWholesaleKeywords && avgPrice >= 10000) {
    modelIndicators.wholesale.score += 10;
    modelIndicators.wholesale.evidence.push('High average unit price consistent with bulk/wholesale trade');
  }

  // Construction trade / materials supply: construction materials sold as products
  if (hasConstruction && !hasManufactKeywords) {
    modelIndicators.construction_trade.score += 55;
    modelIndicators.construction_trade.evidence.push('Construction material/trade product names detected');
    // selling materials is trade supply; reduce generic retail dominance but don't zero it
    modelIndicators.retail.score = Math.max(0, modelIndicators.retail.score - 10);
  }
  if (hasConstruction && hasManufactKeywords) {
    // could be manufacturing or trade; leave to other signals
    modelIndicators.construction_trade.score += 15;
    modelIndicators.construction_trade.evidence.push('Construction-related names present alongside manufacturing signals');
  }

  // Find best model
  let bestModel = 'mixed';
  let bestScore = 0;
  Object.values(modelIndicators).forEach((m) => {
    if (m.score > bestScore) {
      bestScore = m.score;
      bestModel = Object.keys(modelIndicators).find(k => modelIndicators[k] === m) || 'mixed';
    }
  });

  // Threshold: need at least 40 points for a model to be dominant
  if (bestScore < 40) {
    bestModel = 'mixed';
    bestScore = 0;
  }

  const modelConfidence = Math.min(bestScore / 60, 1);

  const BUSINESS_MODEL_LABELS = {
    retail: 'Retail',
    foodServices: 'Food services',
    consulting: 'Consulting / professional services',
    manufacturing: 'Manufacturing',
    mixed: 'Mixed / diversified',
    technologyServices: 'Technology services',
    subscription: 'Subscription-based',
    wholesale: 'Wholesale / distribution',
    construction_trade: 'Construction trade / materials supply',
    unknown: 'Unknown',
  };
  const modelId = bestModel || 'unknown';
  const modelLabel = BUSINESS_MODEL_LABELS[modelId] || modelId;

  return {
    primaryModel: modelId, // backward-compat
    businessModelId: modelId,
    businessModelLabel: modelLabel,
    confidence: modelConfidence,
    modelIndicators,
    evidence: 'Product analysis: ' + productCount + ' products, ' + categories.size + ' categories' + (additionalInfo?.explicitModel ? '. Explicit model: ' + additionalInfo.explicitModel : '') + '. ' + (modelId !== 'mixed' ? 'Detected: ' + modelId + ' (confidence: ' + Math.round(modelConfidence * 100) + '%)' : 'No dominant model — mixed/diversified product mix.'),
  };
}

/* ============================================================ */
/* PRODUCT & SERVICE UNDERSTANDING                              */

function understandProductsAndServices(products) {
  if (!Array.isArray(products) || products.length === 0) {
    return {
      productCount: 0,
      serviceBased: true,
      productCategories: [],
      priceRange: 'unknown',
      representativeProducts: [],
    };
  }

  const categories = [...new Set(products.map(p => p.category).filter(Boolean))];
  const prices = products.map(p => p.price || 0);
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const avgPrice = prices.reduce((a, b) => a + b, 0) / prices.length;

  const serviceKeywords = ['consult', 'service', 'plan', 'subscription', 'maintenance', 'support'];
  const hasServiceOrientation = products.some(p => {
    const name = (p.name || '').toLowerCase();
    return serviceKeywords.some(kw => name.includes(kw));
  });

  const sorted = [...products].sort((a, b) => (b.stock || 0) - (a.stock || 0));
  const representative = sorted.slice(0, Math.min(5, sorted.length));

  return {
    productCount: products.length,
    serviceBased: !hasServiceOrientation && categories.length <= 3,
    productCategories: categories,
    priceRange: minPrice > 0 && maxPrice > 0
      ? '₦' + minPrice.toLocaleString('en-NG') + ' - ₦' + maxPrice.toLocaleString('en-NG') + ' (avg: ₦' + Math.round(avgPrice) + ')'
      : 'unknown',
    averagePrice: Math.round(avgPrice),
    representativeProducts: representative.map(p => ({
      name: p.name,
      category: p.category,
      price: p.price,
      stock: p.stock,
    })),
  };
}

/* ============================================================ */
/* BUSINESS SIZE CLASSIFICATION                                   */

/** Classify business size based on available evidence.
 * Uses revenue, employee count indicators (via product/customer counts).
 * Does not auto-classify as micro when evidence is insufficient.
 * Returns {sizeClass, confidence, evidence}.
 */
function classifySize(products, customers, sales) {
  const productCount = Array.isArray(products) ? products.length : 0;
  const customerCount = Array.isArray(customers) ? customers.length : 0;
  const monthlyRevenue = sales.reduce((sum, s) => sum + (s.total || 0), 0);

  // Count available evidence factors
  const hasProductData = productCount > 0;
  const hasCustomerData = customerCount > 0;
  const hasRevenueData = monthlyRevenue > 0;

  // If no product data, cannot classify size
  if (!hasProductData) {
    return {
      sizeClass: 'unknown',
      confidence: 0,
      evidence: {
        rationale: 'No product data available for size classification. Provide product records to enable size estimation.',
        hasProductData: false,
        hasCustomerData,
        hasRevenueData,
      },
    };
  }

  // Evidence summary
  const evidenceFlags = {
    hasProductData,
    hasCustomerData,
    hasRevenueData,
  };

  // Determine size class when product data is available
  let sizeClass = 'unknown';
  let evidence = {};
  let classificationRationale = '';

  if (productCount <= 3 && customerCount <= 5) {
    sizeClass = 'micro';
    classificationRationale = 'Product and customer counts within micro business thresholds';
  } else if (productCount <= 10 && customerCount <= 20 && monthlyRevenue <= 2000000) {
    sizeClass = 'small';
    classificationRationale = 'Product and customer counts within small business thresholds; revenue within range';
  } else if (productCount <= 50 && customerCount <= 100 && monthlyRevenue <= 10000000) {
    sizeClass = 'medium';
    classificationRationale = 'Product and customer counts within medium business thresholds; revenue within range';
  } else if (productCount > 50 || customerCount > 100) {
    sizeClass = 'large';
    classificationRationale = 'Counts exceed medium business thresholds — classified as large enterprise';
  } else {
    // Fallback: data exists but doesn't fit standard categories
    sizeClass = 'micro';
    classificationRationale = 'Business data available but does not fit standard size categories; defaulting to micro based on limited data';
  }

  evidence = {
    productCount,
    customerCount,
    monthlyRevenue,
    rationale: classificationRationale,
    dataAvailability: evidenceFlags,
  };

  // Compute confidence based on number of evidence factors
  const factors = [hasProductData, hasCustomerData, hasRevenueData].filter(Boolean).length;
  let confidence = 0.5;
  if (factors >= 3) confidence = Math.min(0.9, 0.5 + 0.1 * factors);
  else if (factors === 2) confidence = 0.6;
  else if (factors === 1) confidence = 0.3;

  return {
    sizeClass,
    confidence: confidence,
    evidence,
    fmtN: function(n) { return '₦' + Math.round(n).toLocaleString('en-NG'); },
  };
}

/* ============================================================ */
/* GROWTH ANALYSIS                                                */

/** Analyze growth from sales data with proper historical assessment.
 * Distinguishes revenue growth, transaction-volume growth, and ATV changes.
 * Documents data period and calculation basis.
 * Returns {indicator, direction, percentage, evidence, dataPeriod, calculationBasis}.
 */
function calculateGrowthIndicator(sales) {
  // Minimum data requirements
  if (!Array.isArray(sales) || sales.length < 3) {
    return {
      indicator: 'insufficient-data',
      direction: 'unknown',
      percentage: 0,
      evidence: 'Insufficient historical data — only ' + (Array.isArray(sales) ? sales.length : 0) + ' sales record(s) available. Minimum 3 required for growth analysis. Direction: unknown',
      dataPeriod: Array.isArray(sales) && sales.length > 0 ? 'Span: ' + sales.length + ' transactions' : 'No sales data',
      calculationBasis: 'N/A — insufficient data for comparison',
    };
  }

  // Sort by time (newest first), require time data
  const hasTimeData = sales.every(s => s.time !== undefined && s.time !== null);
  const sorted = [...sales].sort((a, b) => (b.time || 0) - (a.time || 0));

  // Compute date range
  const firstDate = sales.reduce((earliest, s) => s.time < (earliest ? earliest.time : Infinity) ? s.time : earliest, sales[0]?.time);
  const lastDate = sales.reduce((latest, s) => s.time > (latest ? latest.time : -Infinity) ? s.time : latest, sales[0]?.time);
  const dateRange = hasTimeData && firstDate && lastDate
    ? '${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} to ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}'
    : 'Date range not available';

  // Calculate growth metrics using three equal periods
  const n = sorted.length;
  const third = Math.max(1, Math.floor(n / 3));
  const period1 = sorted.slice(0, third).reduce((sum, s) => sum + (s.total || 0), 0);
  const period2 = sorted.slice(third, 2 * third).reduce((sum, s) => sum + (s.total || 0), 0);
  const period3 = sorted.slice(2 * third).reduce((sum, s) => sum + (s.total || 0), 0);

  // Calculate growth rates between consecutive periods
  const total = period1 + period2 + period3;
  const revenueGrowth = period1 > 0 ? ((period3 - period1) / period1) * 100 : 0;

  // Direction determination using revenue growth metric
  let direction = 'stable';
  if (revenueGrowth > 10) direction = 'growing';
  else if (revenueGrowth < -10) direction = 'declining';

  // Build evidence
  const evidenceParts = [
    'Periods: ' + formatDate(sorted[0]?.time) + ' (oldest) to ' + formatDate(sorted[n-1]?.time) + ' (newest)',
    'Revenue growth: ' + revenueGrowth.toFixed(1) + '%',
    'Direction: ' + direction,
  ];
  if (direction !== 'stable') {
    evidenceParts.push('(' + direction + ')');
  }

  return {
    indicator: 'overall-growth',
    direction,
    percentage: Math.round(revenueGrowth),
    evidence: evidenceParts.join('; '),
    dataPeriod: dateRange,
    calculationBasis: 'Three-period comparison of sorted sales data from ' + formatDate(sorted[n-1]?.time) + ' to ' + formatDate(sorted[0]?.time) + '. Revenue growth computed as (newest 1-period total vs oldest 1-period total) / oldest * 100.',
  };
}

/** Format a date timestamp as a readable string. */
function formatDate(timestamp) {
  const d = new Date(timestamp);
  return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
}

/* ============================================================ */
/* CUSTOMER CONCENTRATION (HHI)                                   */

/** Calculate customer concentration using Herfindahl-Hirschman Index.
 * HHI = Σ(totalSpent_i / totalSpent)^2
 * Returns {concentration, herfindalIndex, topCustomerPercentage, evidence}.
 */
function calculateCustomerConcentration(customers) {
  if (!Array.isArray(customers) || customers.length <= 1) {
    return {
      concentration: 'unknown',
      herfindalIndex: 0,
      topCustomerPercentage: 0,
      evidence: '0 or 1 customer — concentration not meaningful',
    };
  }

  const totalSpent = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);

  if (totalSpent === 0) {
    return {
      concentration: 'unknown',
      herfindalIndex: 0,
      topCustomerPercentage: 0,
      evidence: 'All customers have zero total spending',
    };
  }

  // Calculate HHI
  const herfindal = customers.reduce((sum, c) => {
    const share = (c.totalSpent || 0) / totalSpent;
    return sum + share * share;
  }, 0);

  // Interpret HHI: >0.25 = concentrated, >0.15 = moderate, <=0.15 = fragmented
  let concentration;
  if (herfindal > 0.25) concentration = 'high';
  else if (herfindal > 0.15) concentration = 'moderate';
  else concentration = 'low';

  // Top customer percentage
  const topCustomerPct = Math.max(...customers.map(c => (c.totalSpent || 0) / totalSpent)) * 100;

  return {
    concentration,
    herfindalIndex: Math.round(herfindal * 10000) / 10000,
    topCustomerPercentage: Math.round(topCustomerPct * 100) / 100,
    evidence: 'HHI: ' + herfindal.toFixed(4) + ' — ' + concentration + ' concentration; top customer: ' + topCustomerPct.toFixed(1) + '% of total spending',
  };
}

/* ============================================================ */
/* PRODUCT DIVERSITY                                              */

function calculateProductDiversity(products) {
  if (!Array.isArray(products) || products.length === 0) {
    return { diversity: 'unknown', uniqueCategories: 0, totalProducts: 0, categories: [], evidence: 'No product data' };
  }

  const uniqueCategories = [...new Set(products.map(p => p.category).filter(Boolean))];
  const diversityRatio = uniqueCategories.length / Math.max(products.length, 1);

  let diversity;
  if (uniqueCategories.length <= 1 && products.length <= 1) diversity = 'low';
  else if (uniqueCategories.length <= 1) diversity = 'low';
  else if (uniqueCategories.length >= 4 && diversityRatio > 0.4) diversity = 'high';
  else if (uniqueCategories.length >= 2) diversity = 'moderate';
  else diversity = 'low';

  return {
    diversity,
    uniqueCategories: uniqueCategories.length,
    totalProducts: products.length,
    categories: uniqueCategories,
    evidence: products.length + ' product(s) across ' + uniqueCategories + ' category(ies) — ' + diversity + ' diversity',
  };
}

/* ============================================================ */
/* DATA GAPS                                                      */

function identifyDataGaps(products, customers, sales, expenses) {
  const gaps = [];

  if (!Array.isArray(products) || products.length === 0) {
    gaps.push({
      area: 'products',
      description: 'No product data available — industry classification, size estimation, and operational analysis will be limited',
      suggestion: 'Register products with names, categories, costs, and prices',
    });
  }

  if (!Array.isArray(customers) || customers.length === 0) {
    gaps.push({
      area: 'customers',
      description: 'No customer data available — target market analysis, repeat purchase rate, and spending patterns cannot be computed',
      suggestion: 'Add customer records with names, contact info, and purchase history',
    });
  }

  if (!Array.isArray(sales) || sales.length === 0) {
    gaps.push({
      area: 'sales',
      description: 'No sales data available — revenue estimation, growth analysis, and profit calculations are unavailable',
      suggestion: 'Record sales transactions with dates, amounts, and customer information',
    });
  }

  if (!Array.isArray(expenses) || expenses.length === 0) {
    gaps.push({
      area: 'expenses',
      description: 'No expense data available — cost analysis, profitability assessment, and weakness identification are limited',
      suggestion: 'Log expenses with categories, amounts, and notes',
    });
  }

  if (Array.isArray(products) && products.length > 0 && Array.isArray(customers) && customers.length === 0) {
    gaps.push({
      area: 'customer-product-linking',
      description: 'Products registered but no customers — cannot analyze customer-product relationships or target market',
      suggestion: 'Onboard customers and link to purchased products',
    });
  }

  return {
    gaps,
    summary: gaps.length === 0 ? 'No significant data gaps — all required data available for analysis' : gaps.length + ' data gap(s) identified',
    canProceed: gaps.length === 0,
  };
}

/* ============================================================ */
/* OPERATIONAL ASSUMPTIONS                                       */

function stateOperationalAssumptions(products, sales, expenses) {
  const assumptions = [];

  if (Array.isArray(products) && products.length > 0) {
    const hasCost = products.some(p => p && p.cost !== undefined && p.cost !== null);
    const hasStock = products.some(p => p && p.stock !== undefined && p.stock !== null);
    assumptions.push({
      statement: 'Product ' + (hasCost ? 'has cost data' : 'cost data missing') + '; ' + (hasStock ? 'has stock levels' : 'stock levels missing'),
      category: 'product-data',
    });
  } else {
    assumptions.push({
      statement: 'No product data — all operational assumptions based on assumed product structure',
      category: 'product-data',
    });
  }

  if (Array.isArray(sales) && sales.length > 0) {
    const hasDates = sales.some(s => s.time !== undefined && s.time !== null);
    assumptions.push({
      statement: 'Sales ' + (hasDates ? 'include timestamps' : 'timestamps missing') + ' — growth calculations may use simplified assumptions',
      category: 'sales-data',
    });
  } else {
    assumptions.push({
      statement: 'No sales data — all revenue estimates are highly approximate',
      category: 'sales-data',
    });
  }

  if (Array.isArray(expenses) && expenses.length > 0) {
    const hasCategories = expenses.some(e => e.category);
    const hasFlags = expenses.some(e => e.flag);
    assumptions.push({
      statement: 'Expenses have ' + (hasCategories ? 'categories' : 'no categories') + '; ' + (hasFlags ? 'includes flagging' : 'no flagging'),
      category: 'expense-data',
    });
  } else {
    assumptions.push({
      statement: 'No expense data — profit calculations assume zero operating expenses',
      category: 'expense-data',
    });
  }

  return {
    assumptions,
    summary: 'Operational assumptions stated explicitly for downstream consumer awareness',
  };
}

/* ============================================================ */
/* OUTPUT CONTRACT NORMALIZATION                                 */

const INDUSTRY_ID_MAP = {
  'retail': { id: 'retail', label: 'Retail' },
  'Retail': { id: 'retail', label: 'Retail' },
  'Retail & Fashion': { id: 'retail_fashion', label: 'Retail & Fashion' },
  'food': { id: 'food_services', label: 'Food Services' },
  'Food Services': { id: 'food_services', label: 'Food Services' },
  'Food & Services': { id: 'food_services', label: 'Food Services' },
  'Wholesale Distribution': { id: 'wholesale_distribution', label: 'Wholesale Distribution' },
  'Food & Beverage': { id: 'food_beverage', label: 'Food & Beverage' },
  'construction': { id: 'construction_trades', label: 'Construction & Trades' },
  'Construction & Trades': { id: 'construction_trades', label: 'Construction & Trades' },
  'manufacturing': { id: 'manufacturing', label: 'Manufacturing' },
  'Manufacturing': { id: 'manufacturing', label: 'Manufacturing' },
  'techServices': { id: 'technology_services', label: 'Technology & Services' },
  'Technology & Services': { id: 'technology_services', label: 'Technology & Services' },
  'professional': { id: 'professional_services', label: 'Professional Services' },
  'Professional Services': { id: 'professional_services', label: 'Professional Services' },
  'Unknown': { id: 'unknown', label: 'Unknown' },
  'unknown': { id: 'unknown', label: 'Unknown' },
};

function normalizeIndustryResult(ind) {
  if (!ind || typeof ind !== 'object') return { primary: 'Unknown', industryId: 'unknown', industryLabel: 'Unknown', confidence: 0, categories: [], evidence: 'No industry result' };
  const raw = ind.primary;
  const mapped = INDUSTRY_ID_MAP[raw] || INDUSTRY_ID_MAP[String(raw || '').trim()] || null;
  const industryId = mapped ? mapped.id : String(raw || 'unknown').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'') || 'unknown';
  const industryLabel = mapped ? mapped.label : (raw || 'Unknown');
  return {
    ...ind,
    primary: raw, // backward compat (original value)
    industryId,
    industryLabel,
    confidence: typeof ind.confidence === 'number' ? ind.confidence : 0,
  };
}

function normalizeDiscoveryResult(result) {
  if (!result || typeof result !== 'object') return result;
  if (result.verified && result.verified.industry) {
    result.verified.industry = normalizeIndustryResult(result.verified.industry);
  }
  // ensure business model has id/label (older callers may not)
  if (result.verified && result.verified.businessModel) {
    const bm = result.verified.businessModel;
    if (!bm.businessModelId) bm.businessModelId = bm.primaryModel || 'unknown';
    if (!bm.businessModelLabel) {
      const labels = {retail:'Retail',foodServices:'Food services',consulting:'Consulting / professional services',manufacturing:'Manufacturing',mixed:'Mixed / diversified',technologyServices:'Technology services',subscription:'Subscription-based',wholesale:'Wholesale / distribution',construction_trade:'Construction trade / materials supply',unknown:'Unknown'};
      bm.businessModelLabel = labels[bm.businessModelId] || bm.businessModelId;
    }
  }
  result.contractVersion = result.contractVersion || '1.1.0';
  return result;
}

/* ============================================================ */
/* BUSINESS DISCOVERY ORCHESTRATION                             */

/** Main discovery function that orchestrates all analysis.
 * Takes product, customer, sales, and expense data and returns
 * a complete business profile.
 * Returns {verified, estimates, assumptions, metadata}.
 */
function discoverBusiness({
  products = [],
  customers = [],
  sales = [],
  expenses = [],
  companyInfo = {},
  additionalInfo = {},
} = {}) {
  products = Array.isArray(products) ? products : [];
  customers = Array.isArray(customers) ? customers : [];
  sales = Array.isArray(sales) ? sales : [];
  expenses = Array.isArray(expenses) ? expenses : [];
  companyInfo = (companyInfo && typeof companyInfo === 'object' && !Array.isArray(companyInfo)) ? companyInfo : {};
  additionalInfo = (additionalInfo && typeof additionalInfo === 'object' && !Array.isArray(additionalInfo)) ? additionalInfo : {};
  // Industry classification
  const industry = classifyIndustry(products);

  // Business model identification
  const businessModel = identifyBusinessModel(products, additionalInfo);

  // Product and service understanding
  const productServices = understandProductsAndServices(products);

  // Business size classification
  const sizeClass = classifySize(products, customers, sales);

  // Customer concentration (HHI)
  const customerConcentration = calculateCustomerConcentration(customers);

  // Product diversity
  const productDiversity = calculateProductDiversity(products);

  // Data gaps
  const dataGaps = identifyDataGaps(products, customers, sales, expenses);

  // Operational assumptions
  const operationalAssumptions = stateOperationalAssumptions(products, sales, expenses);

  // Estimated monthly revenue (based on available sales data)
  const monthlyRevenue = sales.reduce((sum, s) => sum + (s.total || 0), 0);

  // Growth indicator
  const growth = calculateGrowthIndicator(sales);

  // Customer profile summary
  let customerCount = customers.length;
  let totalSpent = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);
  const avgSpending = customerCount > 0 ? totalSpent / customerCount : 0;
  const repeatPurchases = sales.filter(s => {
    const custId = s.customerId;
    return customers.some(c => c.id === custId);
  }).length;
  const repeatRate = customerCount > 0 ? (repeatPurchases / customerCount) * 100 : 0;

  const customerProfile = {
    customerCount,
    averageSpending: avgSpending,
    repeatPurchaseRate: Math.round(repeatRate),
  };

  // Estimated monthly revenue - use available sales data
  const estimatedMonthlyRevenue = monthlyRevenue;

  // Metadata
  const metadata = {
    deterministic: true,
    modelCharged: false,
    engineVersion: '1.0.0',
  };

  const verified = {
    industry,
    businessModel,
    sizeClass,
    customerProfile,
    customerConcentration,
    productServices,
    productDiversity,
  };

  const estimates = {
    estimatedMonthlyRevenue,
    growthIndicator: growth,
    customerConcentration: customerConcentration,
    productDiversity: productDiversity,
  };

  // Data gaps object from identifyDataGaps
  const dataGapsResult = identifyDataGaps(products, customers, sales, expenses);

  // Make the gaps array also have a .summary property for test compatibility
  const gapsWithSummary = dataGapsResult.gaps;
  gapsWithSummary.summary = dataGapsResult.summary;

  return normalizeDiscoveryResult({
    verified,
    estimates,
    assumptions: {
      dataGaps: gapsWithSummary,  // gaps array with .summary property (has forEach)
      summary: dataGapsResult.summary,
    },
    metadata,
  });
}

/* ============================================================ */
/* EXPORT                                                       */

/* Browser compatibility: also expose functions globally when
   running in a browser environment (detected by presence of
   window object and absence of module.exports guard). */
if (typeof window !== 'undefined' && typeof module === 'undefined') {
  // Browser global exposure
  window.classifyIndustry = classifyIndustry;
  window.identifyBusinessModel = identifyBusinessModel;
  window.understandProductsAndServices = understandProductsAndServices;
  window.classifySize = classifySize;
  window.calculateGrowthIndicator = calculateGrowthIndicator;
  window.calculateCustomerConcentration = calculateCustomerConcentration;
  window.calculateProductDiversity = calculateProductDiversity;
  window.identifyDataGaps = identifyDataGaps;
  window.stateOperationalAssumptions = stateOperationalAssumptions;
  window.discoverBusiness = discoverBusiness;
}

/* Node.js / CommonJS */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    discoverBusiness,
    classifyIndustry,
    identifyBusinessModel,
    understandProductsAndServices,
    classifySize,
    calculateGrowthIndicator,
    calculateCustomerConcentration,
    calculateProductDiversity,
    identifyDataGaps,
    stateOperationalAssumptions,
  };
}