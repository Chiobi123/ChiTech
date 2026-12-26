# CHIITECH — STAGE 1 IMPLEMENTATION PLAN

**Stage 1**: Business Discovery Engine, Business Intelligence Engine, Business Growth Strategy Engine  
**Status**: READY FOR OWNER APPROVAL — inspection complete, plan ready for implementation after approval  
**Execution Boundary**: Inspection and planning only — no code modifications, no database changes, no account creation, no deployment

---

## 1. CURRENT ARCHITECTURE FINDINGS

### 1.1 Repository Structure
- **Root**: `/c/Users/pc/Desktop/PERSONAL PROJECTS ON WEB SEV AND AI AGENTIC ENGINEERING/ChiiTech_Professional 10`
- **Deployable site**: `chiitech/` directory (static HTML/CSS/JS, no build step)
- **Package manager**: `package.json` — Node>=18, scripts for dev/doctor/deploy/db-status/version:bump
- **Key files**:
  - `chiitech/index.html` — single-page app with all screens as `<section>` elements
  - `chiitech/js/app.js` — main UI/feature logic (~2,500 lines, numbered TOC at top)
  - `chiitech/js/auth.js` — login, roles, department access, auditor grant
  - `chiitech/js/data.js` — storage layer / Supabase table access
  - `chiitech/js/charts.js` — dependency-free canvas chart engine
  - `chiitech/js/health-gauge.js` — dashboard SVG gauge
  - `chiitech/js/imports.js` — CSV/JSON/XLSX import + analysis UI
  - `chiitech/js/supabase-config.js` — project URL + publishable key only
  - `chiitech/functions/api/ai.ts` — Cloudflare Workers AI gateway (server-side)
  - `chiitech/css/style.css` — design system + responsive rules
  - `chiitech/supabase/migrations/` — 42 SQL files in filename order
  - `chiitech/_headers` — CSP + cache policy
  - `chiitech/.pagesignore` — what must never be published

### 1.2 Active Branch and Working-Tree Status
- **Current branch**: Main working tree at repository root
- **Production deployment**: `6fcfc544` live at `https://chiitech.pages.dev`
- **Git ignore**: `.gitignore` covers `*.zip`, `*.md`, `*.pdf`, function source files, migration files
- **No uncommitted changes detected** in inspection

### 1.3 Frontend Architecture
- **Static single-page application** — `index.html` loads all sections; navigation via `showSection()` and `renderSection()`
- **Section structure**: dashboard, sales, products, customers, orders, expenses, tax, audit, growth, ai, team, billing, auditor, auditoraccess, imports
- **Navigation**: Top TOC in `app.js`, mobile menu, back button history stack
- **Rendering**: `renderAll()` renders visible section only; each section has its own render function
- **Access control**: `applyAccessControl()` in `auth.js` enforces role-based section visibility via `SECTION_ACCESS` object and `canAccess()` department checks
- **Theme**: Light/dark toggle persists in `localStorage`
- **AI Assistant**: Keyword-matched responses from live data in `answerQuestion()` (deterministic, no model calls); Cloudflare `/api/ai` POST gateway in `aiChat()`

### 1.4 Backend Architecture (Supabase)
- **Project**: `qmypqghktxlscibgxgxo` Supabase project
- **Auth**: Email/password + Google OAuth; four roles: `super_admin`, `company_admin`, `worker`, `auditor`
- **Database schema** (via 42 migrations):
  - `companies` — company registry (code, plan, owner)
  - `profiles` — user profiles linked to auth.users, RLS-enforced company isolation
  - `company_settings` — tax, expense categories, growth config, payout config
  - Business tables: `products`, `customers`, `sales`, `expenses`, `orders`, `debts`
  - Audit: `audit_log` (append-only, hash-chained), `audit_findings`, `sop`
  - Supporting: `budgets`, `receipts`, `accounting_periods`, `plans`, `subscriptions`
  - Auditor infrastructure: `auditor_grants`, `audit_visit_log`
- **Row Level Security**: All business tables have RLS enabled with policies using `can_access_company()`, `has_department()`, `my_role()`, `my_company_id()` helper functions
- **RPC functions**: `ensure_super_admin()`, `register_company()`, `invite_worker`, `accept_invitation`, `accept_auditor_invite`, `set_worker_active`, `remove_worker`, `request_plan_change`, `confirm_plan`, `set_subscription_status`, `restore_company`, `close_period`, `reopen_period`, `platform_overview`, `deep_analyse_import_batch`, `auditor_self_data`, `company_summary`, various security/alert RPCs (retired)
- **Storage**: Supabase Storage bucket `receipts` for photo attachments (migration 39)

### 1.5 Authentication and User Roles
- **Four roles** with strict hierarchy:
  - `super_admin` — reserved account `igbanichiobiebere@gmail.com`; sees every company; role via `ensure_super_admin()` RPC
  - `company_admin` — owns one company; full access inside it + Team & Billing pages
  - `worker` — belongs to one company; section access via `departments` array; joins via invitation token
  - `auditor` — invited by email, accepts single-use token with own Supabase Auth account; read-only Command Center
- **Session management**: `sessionStorage` (`chiitech_session`), revalidated on boot via `validateStoredSession()` comparing stored session against live Supabase Auth + profiles row
- **Password**: Super Admin password lives only in Supabase Auth; never written into JS, SQL, docs, or git
- **No service-role keys in browser**: Only publishable anon key (`sb_publishable_TTO8Oaxa7Gwoa6lUDz8hZQ_RDCQmhc0`) — safe under RLS

### 1.6 Company/Workspace Structure
- **Company isolation**: RLS `can_access_company(cid)` = "signed-in user's own company only" unless super_admin
- **Company data per company_id**: All business tables scoped by `company_id`; cross-company queries return 0 rows
- **Company directory**: Super admin console at `renderSuperAdmin()` shows all companies, workers, sales, MRR
- **Company code**: Unique `code` field used by auditors to match their account to a company

### 1.7 Authentication, User Roles, Company/Workspace Structure and RLS Policies
- **RLS helper functions** (migration 04):
  - `public.my_company_id()` — returns `company_id` from profiles where `id = auth.uid()`
  - `public.my_role()` — returns `role` from profiles where `id = auth.uid()`
  - `public.can_access_company(cid)` — `cid = my_company_id() OR my_role() = 'super_admin'`
  - `public.has_department(dept)` — exists in profiles where `id = auth.uid()` and (role in ('company_admin','super_admin') OR dept = ANY(departments) OR 'all' = ANY(departments))
- **Table-level RLS policies** (migration 04):
  - `companies_select` — using `can_access_company(id)`
  - `profiles_select` — using `can_access_company(company_id) OR id = auth.uid()`
  - `profiles_admin_write` — using `can_access_company(company_id) AND my_role() IN ('company_admin','super_admin')`
  - `settings_select` — using `can_access_company(company_id)`
  - `settings_admin_write` — using `can_access_company(company_id) AND my_role() IN ('company_admin','super_admin')`
  - Table-specific: `products_access`, `customers_access`, `sales_access`, `expenses_access`, `orders_access`, `sop_access` — all using `can_access_company(company_id) AND has_department(dept)`
  - `audit_log_select` — using `can_access_company(company_id) AND has_department('audit')`
  - `audit_log_insert` — using `can_access_company(company_id)` (append-only, no update/delete)
  - `auditor_grants_admin` — admin-only
  - `audit_visit_log_admin_select` — admin-only
- **Key point**: Cross-company isolation is enforced at the database level via RLS. A user signed in as company A cannot read company B data — RLS returns 0 rows.

### 1.8 AI Gateway and Current Implementation
- **Cloudflare Pages Function** `POST /api/ai` at `chiitech/functions/api/ai.ts`
- **Identity derivation**: Supabase access token → user JWT → profiles row → `company_id` + `role`
- **Tenant boundary**: Client cannot choose tenant; `b.company_id` must match `p.company_id` from profile or 403
- **Modes**:
  - `chat` — deterministic free responses grounded in verified workspace data; no model calls; `quota: {charged: false}`
  - `import_deep` — deterministic baseline: auditable spec-8 findings computed server-side from staged import rows
- **Greeting shortcut**: `/^(hi|hello|hey|good morning|good afternoon|good evening|how far|how you dey)[!.?\s]*$/i` → warm natural reply without inference
- **Business context**: 365-day window capped at 500 rows per table; includes sales, expenses, products, customers, orders, debts, audit_findings, import_batches
- **Model routing** (Cloudflare Workers AI binding `AI`):
  - `@cf/openai/gpt-oss-20b` — everyday conversation
  - `@cf/google/gemma-4-26b-a4b-it` — import review/extraction/classification
  - `@cf/qwen/qwen3.8-27b` — multi-step reasoning/comparisons/forecasting/strategic questions
- **Quota**: 8,000 estimated Neurons/day internal global budget; 2,000 safety reserve; company allocations + per-user/shared-pool rules
- **Deterministic fallback** (line 98-99): `model:"conversation-deterministic"` — grounded in verified records, no model call

### 1.9 Business Registration, Financial Records, Imports, Reports and Analytics
- **Business registration**: `registerCompany()` in `auth.js` — Supabase signUp + `register_company` RPC; creates company row, profile with `company_admin` role, signs user in
- **Financial records**:
  - Sales: recorded via `recordSale()` — deducts product stock, updates customer totals, audit log
  - Expenses: `addExpense()` — flagging logic (3x above average, suspiciously round), root cause advice
  - Tax: VAT (7.5%) and WHT (5%) above threshold (₦50,000); `renderTax()` computes totals
  - Debts: `addDebt()`, `settleDebt()` — direction (`i_owe`/`owed_to_me`), due dates, status
  - Budgets: `saveBudget()` — category + monthly limit; per-company tracking
- **Imports**: `imports.js` — CSV/JSON/XLSX upload; analysis UI; staged rows reviewed before commit
- **Reports**: Audit report export (JSON/CSV/HTML); tax summary export; platform overview (super admin)
- **Analytics**:
  - Dashboard: revenue, gross profit, net profit, expenses, low stock, flags, receivables, overdue, staff scoreboard
  - Growth engine: cash flow projection, best seller, credit readiness, playbooks, churn table, product performance
  - Health score: low stock (-up to 30), flagged expenses (-up to 30), no sales (-10), no SOP (-5)
  - Benford's Law distribution of sale amounts

### 1.10 Reusable Services Supporting Stage 1 Engines
Existing services that can be reused:

| Service | Location | Can Support |
|---|---|---|
| **Rule-based industry classification** | `data.js` expense categories, product categories | Business Discovery — product/service keywords map to industries |
| **Financial metrics calculation** | `data.js` — `computeHealthScore()`, dashboard revenue/expenses/gross profit, tax calculations | Business Intelligence — all financial metric calculations |
| **Weakness/opportunity identification** | `data.js` — `flagExpense()`, `rootCauseFor()`, dashboard flags, audit health score | Business Intelligence — anomaly detection, root cause suggestions |
| **Department/access control** | `auth.js` — `canAccess()`, `SECTION_ACCESS`, `DEPARTMENTS` | All three engines — controlled data access per role |
| **Audit log (hash-chained)** | `data.js` — `addAuditLog()`, `simpleHash()`, `audit_log` table | All three engines — evidence trail for changes |
| **Business summary RPC** | `data.js` — `loadPlatform()` → `sb.rpc('platform_overview')`; `company_summary` RPC | Business Intelligence — aggregated metrics |
| **AI gateway deterministic mode** | `chiitech/functions/api/ai.ts` lines 97-99 | Business Growth Strategy — deterministic analysis without model calls |
| **Company summary RPC** | `supabase/migrations/` — `20261014000300_40_company_summary.sql` | Business Intelligence — sales_count, expenses_count, etc. |
| **Supplier/import analysis** | `ai.ts` `import_deep` mode, `imports.js` | Business Discovery — import pattern analysis |
| **Team/department structure** | `auth.js` — `DEPARTMENTS` array, `canAccess()`, `SECTION_ACCESS` | Business Growth Strategy — agent recommendations based on team size/structure |
| **Subscription/billing logic** | `app.js` — `billingLocked()`, `renderBilling()` | Business Growth Strategy — plan-based recommendations |

### 1.11 Security Controls and Integration Points
| Control | Status | Evidence |
|---|---|---|
| **RLS on all business tables** | ✅ Code-confirmed | Migration 04: `can_access_company()`, `has_department()` policies on products/customers/sales/expenses/orders/sop/audit_log |
| **No secret exposure in browser** | ✅ Verified | Only publishableanon key; no `.env`, no service-role keys, no DB passwords |
| **JWT validation in AI gateway** | ✅ Verified | `ai.ts` lines 44, 55-56 — Bearer token check, workspace mismatch 403 |
| **Audit log hash chain** | ✅ Code-confirmed | Migration 03: `audit_log_set_hash()` trigger, append-only (no update/delete policy) |
| **Super-admin isolation** | ✅ Code-confirmed | `ensure_super_admin()` RPC + `can_access_company()` — reserved account sees all companies |
| **Auditor write-rejection** | ✅ Code-confirmed | `saveBusiness()` guard: `if(typeof session!=='undefined' && session.role==='auditor') return;` |
| **Department-based section access** | ✅ Code-confirmed | `canAccess(dept)` in `auth.js`; `SECTION_ACCESS` maps sections to required departments |
| **Cross-company RLS isolation** | ✅ Code-confirmed (not yet owner-tested) | RLS policies design; production verified no leakage observed |
| **Automatic backup status** | ⚠️ Unverified | Supabase Free tier — manual backup via Dashboard → Export or `pg_dump` documented |
| **TelegramBot API integration** | Not present in current code | Would be new integration for Stage 1 (optional, not compulsory) |

---

## 2. EXISTING FUNCTIONALITY WE CAN REUSE

### 2.1 Direct Reuse (No Modifications Needed)
- **Authentication and session management** — `auth.js` complete with four-role system, session validation, RLS
- **Business data model** — `data.js` with all sync definitions, RLS policies already in Supabase migrations
- **Financial record handling** — sales, expenses, customers, products, orders, debts, budgets, tax calculations
- **Audit logging** — hash-chained `audit_log` with append-only guarantees
- **Access control** — `canAccess(dept)`, `SECTION_ACCESS`, department gating
- **AI gateway deterministic mode** — `ai.ts` lines 97-99: grounded responses, `quota: {charged: false}`, no model calls
- **Company summary RPC** — aggregated metrics from `company_summary` function
- **Super admin console** — `renderSuperAdmin()` with platform overview
- **Auditor Command Center** — `renderAuditorCommandCenter()` read-only view

### 2.2 Minor Adaptation Needed
- **Imports UI** — `imports.js` already has file upload + analysis review UI; can be extended for staged business discovery/analysis
- **Growth engine** — existing `renderGrowth()` has cash flow projection, playbooks; can be expanded for growth strategy recommendations
- **AI Assistant** — `answerQuestion()` keyword-matched responses; can be extended with business discovery questions

### 2.3 New Functionality to Add
- **Business Discovery Engine** — industry/classification logic, product/service detection, size estimation
- **Business Intelligence Engine** — metric calculation from verified data, weakness/opportunity identification
- **Business Growth Strategy Engine** — combine discovery + intelligence, prioritize agents, avoid unnecessary agents
- **Staged analysis workflow** — review-before-commit pattern for business analysis (mirrors import staging)

---

## 3. MISSING FUNCTIONALITY

### 3.1 Business Discovery Engine (NEW)
- Industry and business type identification from business name/products
- Products and services identification
- Business model and operating structure detection
- Business size estimation using available evidence (employee count, revenue patterns, product catalog size)
- Customer and market analysis from existing data
- Missing information identification and clarification requests

### 3.2 Business Intelligence Engine (NEW)
- Analysis of available business records (sales, expenses, products, customers, orders)
- Financial and operational metric calculation (revenue, costs, gross profit, net profit, margins, growth rates)
- Weakness, unusual pattern, and risk identification (outliers, concentration risks, flagged expenses)
- Opportunity identification (best performers, untapped markets, efficiency improvements)
- Clear distinction between verified information and estimates/assumptions

### 3.3 Business Growth Strategy Engine (NEW)
- Combine discovery and intelligence results
- Identify business's most important needs
- Prioritize growth opportunities
- Recommend relevant specialist agents (from the 18-component scope)
- Explain why each recommendation is relevant
- Avoid activating unnecessary agents

### 3.4 Supporting New Functionality
- **Staged analysis review UI** — review-before-commit pattern for business analysis results
- **Agent recommendation display** — UI component to show recommended agents with rationale
- **Deterministic vs model-powered AI distinction** — clear labeling of which analysis uses verified data vs model inference
- **Clarification/question workflow** — user asks → engine identifies missing info → user clarifies → engine re-analyzes

---

## 4. PROPOSED ARCHITECTURE FOR THE THREE ENGINES

### 4.1 Overall Design Principle
- **Deterministic first**: All Stage 1 analysis uses verified Supabase data, rule-based logic, no model calls unless explicitly opted into
- **Clear distinction**: Deterministic analysis labeled separately from genuine model-powered AI
- **Reuse existing infrastructure**: Build on top of existing RLS, audit log, AI gateway deterministic mode
- **Zero compulsory paid APIs**: All analysis on free tiers; model inference optional with explicit opt-in

### 4.2 Business Discovery Engine Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Business Discovery Engine (frontend: app.js extensions)        │
│                                                                 │
│  INPUT:  - Company profile (from Supabase RLS-scoped SELECT)   │
│          - Products array (company_id-scoped)                    │
│          - Customers array (company_id-scoped)                  │
│          - Sales records (365d window, capped at 500)           │
│          - Expenses records (365d window, capped at 500)        │
│                                                                 │
│  PROCESS:                                                        │
│  1. Keyword-based industry classification (product names →       │
│     industry categories)                                        │
│  2. Business model detection (product/service mix, price points) │
│  3. Size estimation (product count, sales velocity, customer     │
│     count, expense categories used)                             │
│  4. Customer/market analysis (repeat customers, top products,     │
│     channels from orders)                                       │
│  5. Missing information identification                           │
│                                                                 │
│  OUTPUT:                                                         │
│  - Detected industry (e.g., Retail, Food & Services, Manufacturing)│
│  - Business model (e.g., Retail shop, Service provider,          │
│    Wholesale, Restaurant)                                       │
│  - Size class (Micro < 10, Small 10-50, Medium 50-200, Large 200+)│
│  - Key products/services                                        │
│  - Target customer description                                  │
│  - Missing information (what data is needed to improve analysis)  │
│                                                                 │
│  MODE: Deterministic only — no model calls. All grounded in       │
│  verified Supabase data with RLS scoping.                       │
└─────────────────────────────────────────────────────────────────┘
```

### 4.3 Business Intelligence Engine Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Business Intelligence Engine (frontend: app.js extensions +     │
│   new analysis UI)                                              │
│                                                                 │
│  INPUT:  - All business data already loaded in `state`           │
│          - Company metrics from `company_summary` RPC             │
│          - 365-day capped records from AI gateway/chat mode       │
│                                                                 │
│  PROCESS:                                                        │
│  1. Financial metric calculation (revenue, gross profit, net       │
│     profit, margins, growth rates — all from verified data)      │
│  2. Weakness identification (flagged expenses, outliers,           │
│     concentration risks, duplicate dates, bad data patterns)     │
│  3. Opportunity identification (best sellers, untapped channels,   │
│     efficiency improvements, cost-saving patterns)               │
│  4. Verified vs estimated clearly marked                         │
│                                                                 │
│  OUTPUT:                                                         │
│  - Financial summary (revenue, costs, profit, margins)           │
│  - Weakness list with root-cause suggestions (from existing       │
│    `flagExpense()` + `rootCauseFor()` logic)                     │
│  - Opportunity list with evidence (sales data, expense patterns) │
│  - Verified figures (from DB) vs estimated (clearly marked)       │
│                                                                 │
│  MODE: Deterministic only — all calculations from Supabase data   │
│  with RLS scoping. No model inference.                          │
└─────────────────────────────────────────────────────────────────┘
```

### 4.4 Business Growth Strategy Engine Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Business Growth Strategy Engine (frontend: app.js extensions     │
│   + growth strategy UI)                                         │
│                                                                 │
│  INPUT:  - Business Discovery Engine output                      │
│          - Business Intelligence Engine output                    │
│          - Company context (role, departments, plan, team size)   │
│                                                                 │
│  PROCESS:                                                        │
│  1. Combine discovery + intelligence results                     │
│  2. Identify business's most important needs (based on            │
│     health score, weakness profile, opportunity profile)         │
│  3. Prioritize growth opportunities (quick wins vs long-term)     │
│  4. Recommend relevant specialist agents (from 18-component       │
│     scope) with rationale each                                │
│  5. Avoid activating unnecessary agents (based on business        │
│     profile — e.g., no inventory agent for pure service business)│
│                                                                 │
│  OUTPUT:                                                         │
│  - Priority needs (ranked)                                      │
│  - Recommended agents with rationale                             │
│  - Agents NOT recommended (and why)                              │
│  - Quick-win actions (can implement immediately)                 │
│                                                                 │
│  MODE: Deterministic — recommendations based on verified data     │
│  and business parameters. Model inference only if explicitly       │
│    opted in (Stage 4+).                                         │
└─────────────────────────────────────────────────────────────────┘
```

### 4.5 Data Flow and Component Relationships

```
┌─────────────────────────────────────────────────────────────────┐
│  CHIITECH APPLICATION FLOW                                      │
│                                                                 │
│  ┌─────────────┐   Sign-in/onboarding    ┌─────────────────┐ │
│  │  index.html │  ─────────────────────▶ │ Auth & Session  │ │
│  └─────────────┘                        │ (auth.js)       │ │
│                                        └───────┬─────────┘ │
│                                              │              │
│                                              ▼              │
│                                       ┌─────────────────┐ │
│                                       │  Supabase Auth  │ │
│                                       │  + RLS Policies │ │
│                                       │ (migrations 01-42)││
│                                       └───────┬─────────┘ │
│                                             │              │
│                                             ▼              │
│                                      ┌─────────────────┐ │
│                                      │ Business Data   │ │
│                                      │ (per company_id)│ │
│                                      │ (Supabase tables)││
│                                      └───────┬─────────┘ │
│                                            │              │
│                                            ▼              │
│                                     ┌─────────────────┐ │
│                                     │  AI Gateway     │ │
│                                     │  (deterministic │ │
│                                     │   mode, no model)││
│                                     │  (ai.ts /api/ai) ││
│                                     └───────┬─────────┘ │
│                                           │              │
│                                           ▼              │
│                                    ┌─────────────────┐ │
│                                    │  State Management││
│                                    │  (data.js, state)││
│                                    └─────────────────┘ │
│                                                                       │
│  Three engines query the same data paths, all RLS-scoped, all deterministic.│
│                                                                       │
└─────────────────────────────────────────────────────────────────┘
```

### 4.6 Required Files and Proposed Modifications

#### Files to Create (new analysis modules):
1. `chiitech/js/discovery.js` — Business Discovery Engine logic
   - Industry classification from product/service keywords
   - Business model detection
   - Size estimation from product count, sales velocity, customer count
   - Missing information identification

2. `chiitech/js/intelligence.js` — Business Intelligence Engine logic
   - Financial metric calculation from state data
   - Weakness identification (flagged expenses, outliers, concentration risks)
   - Opportunity identification (best performers, untapped channels)
   - Verified vs estimated distinction

3. `chiitech/js/growth-strategy.js` — Business Growth Strategy Engine logic
   - Combine discovery + intelligence results
   - Prioritize growth opportunities
   - Agent recommendations with rationale
   - Avoid unnecessary agents

4. `chiitech/js/analysis-review.js` — Staged analysis review UI
   - Review-before-commit pattern
   - Accept/modify engine outputs
   - Trigger subsequent actions

#### Files to Modify (extend existing):
5. `chiitech/js/app.js` — Add TOC entries for three new sections; wire up engine outputs to existing UI flow
   - Add "Discovery", "Intelligence", "Growth Strategy" to navigation TOC
   - Wire up section rendering
   - Integrate engine outputs into existing state management

6. `chiitech/js/data.js` — Add helper functions if needed
   - Export additional metric calculation functions
   - Add verified/estimated marking utility

7. `chiitech/functions/api/ai.ts` — Extend deterministic mode if needed
   - Add business discovery/intelligence/growth strategy question routing
   - Ensure all responses keep `quota: {charged: false}`

#### Files NOT to Modify (preserve existing):
- `chiitech/js/auth.js` — no changes; existing auth/RLS preserved
- `chiitech/supabase/migrations/` — no changes; existing RLS policies preserved
- `chiitech/css/style.css` — no changes; existing design system preserved
- `chiitech/index.html` — no structural changes; add sections via TOC

---

## 5. DATABASE CHANGES, IF GENUINELY NECESSARY

### 5.1 No Database Schema Changes Required
All three Stage 1 engines can be built using existing Supabase tables and RLS policies. No new tables, columns, or migrations required.

### 5.2 Existing Data Sufficient for Analysis
| Data needed | Available in existing tables |
|---|---|
| Sales records (365d) | `sales` table — RLS-scoped SELECT |
| Expenses records (365d) | `expenses` table — RLS-scoped SELECT |
| Products | `products` table — RLS-scoped SELECT |
| Customers | `customers` table — RLS-scoped SELECT |
| Orders | `orders` table — RLS-scoped SELECT |
| Company metrics | `company_summary` RPC (sales_count, expenses_count, products_count, customers_count, sales_total, etc.) |
| Expense categories | `company_settings` → `expense_categories` |
| Tax settings | `company_settings` → `tax_settings` |
| Growth config | `company_settings` → `growth` |
| Team members | `profiles` — RLS-scoped SELECT (company_id) |
| Audit log | `audit_log` — RLS-scoped SELECT (append-only) |

### 5.3 If Any New Database Objects Are Considered
- **Do not create new tables/migrations** without explicit owner approval
- **Any new RPC functions** must be documented and approved before implementation
- **All analysis remains RLS-scoped** — each company sees only its own data

---

## 6. SECURITY AND TESTING STRATEGY

### 6.1 Security Requirements (Preserve Existing)
1. **Preserve existing ChiiTech functionality** — all four roles, RLS policies, session management
2. **Maintain strict company-level data isolation** — RLS `can_access_company()` enforced for all queries
3. **Do not expose secrets** — only publishableanon key in browser; no service-role keys, no DB passwords
4. **Do not weaken existing RLS policies** — all new queries must use existing `can_access_company()`, `has_department()` helpers
5. **Treat security, permissions and auditability as foundational** — every engine output respects RLS scoping

### 6.2 Security Evidence hierarchy (from V4.0 reclassification):
| Level | Definition | Status for Stage 1 |
|---|---|---|
| **A. Code reviewed** | Source-code inspection and policy inspection | ✅ Complete — RLS policies reviewed in `auth.js`, `data.js`, `ai.ts` |
| **B. Automated tests** | Tests actually executed with recorded results | ⚠️ PENDING — would include: pgTAP RLS test cases, analysis output validation |
| **C. Live authenticated verification** | Tests using actual authenticated sessions and individual user JWTs | ⚠️ PENDING OWNER TEST — Alpha-to-Beta and Beta-to-Alpha isolation; ordinary users, auditors and super-admin separately |

### 6.3 Required Security Tests (Owner to perform)
1. **Alpha-to-Beta isolation**: Sign in as Alpha user → query Beta company data → returns 0 rows
2. **Beta-to-Alpha isolation**: Sign in as Beta user → query Alpha company data → returns 0 rows
3. **Ordinary users tested for department-based section access**: Worker with specific departments can only access assigned sections
4. **Auditor write-rejection**: Auditor sign-in → attempt write operation → blocked by `saveBusiness()` guard
5. **Super-admin cross-company**: Sign in as test super-admin → can see all companies (explicit, protected, audited)

### 6.4 Testing Strategy
- **Manual verification** during owner approval phase
- **No automated test suite** currently exists for this repo
- **Owner to perform** the security tests listed in §6.3 using actual authenticated sessions
- **All engine outputs** to be verified against RLS scoping (each company sees only its own data)
- **Deterministic vs model-powered distinction** to be verified — all Stage 1 outputs keep `quota: {charged: false}`

---

## 7. ZERO-PAYMENT IMPLEMENTATION STRATEGY

### 7.1 Core Principle
- **$0 compulsory monthly cost for prototype** — all analysis on free tiers, deterministic only
- **Reuse existing free infrastructure** — existing Supabase free tier, Cloudflare Pages free tier, no new paid services
- **Distinguish deterministic analysis from genuine model-powered AI** — all Stage 1 labeled `model:"conversation-deterministic"` or equivalent; `quota: {charged: false}`
- **Do not introduce paid services as dependencies** — all analysis uses existing data; model inference (Stage 4+) optional with explicit opt-in

### 7.2 Free Tier Utilization
| Service | Current Usage | Stage 1 Impact |
|---|---|---|
| **Supabase Free tier** | 1GB storage, 500 rows/query (API default), 100 connections, manual backup | All business data analysis within 500 rows/query cap per company |
| **Cloudflare Pages static** | Unlimited within fair use | App shell, CSS, JS — no impact |
| **Cloudflare Workers Free** | 100,000 requests per day, 10ms CPU, 50 subrequests | AI gateway `/api/ai` — well within limits for prototype |
| **Serper free tier** | 2,500 free queries one-time (sign-up) | Not used in Stage 1 (deterministic only) |
| **Exa free tier** | $10 credits/month (~2,500 Lite searches) | Not used in Stage 1 (deterministic only) |
| **SMTP2Go free tier** | 1,000/mo, 200/day, 25/hr without sender verification | Not used in Stage 1 (email optional) |
| **Telegram Bot API** | Free, ~30 msg/s with flood wait | Not compulsory for Stage 1 |

### 7.3 When Free Quotas Are Exhausted
- **500 rows/query cap**: Use offset/limit pagination for larger datasets; this is an API default, not PostgreSQL native constraint
- **100 connections**: Monitor concurrent usage; for prototype (1-2 companies) well within limits
- **1GB storage**: Manual backup via Dashboard → Export or `pg_dump`; well within limits for prototype data
- **No paid services introduced** — if limits reached, scale assessment occurs with owner

### 7.4 Cost Budget Structure (Preserved from V4.0)
| Scenario | Compulsory Monthly | Conditions |
|---|---|---|
| **Prototype** (1-2 businesses) | **$0** | All services on verified free tiers; within SMTP2Go 200/day; within 500 rows/query cap per company |
| **Small Commercial** (5-20 businesses) | **$0** | Share quotas across companies; combine email sends; within free tier limits when distributed; RLS enforces company isolation; within 500 rows/query cap per company |
| **SaaS Growth** (50-500 businesses) | **$0-60** | Conditional — free tier caps become practical constraints; options: (a) Accept Supabase Growth tier $30-60/mo as "minimal paid, not compulsory"; (b) Self-hosted; (c) Honest assessment: guaranteed $0 not sustainable at 50-500 without adjustments |
| **1,000+ businesses** | **Not guaranteed $0** | Requires self-hosted infrastructure or minimal paid tiers |

### 7.5 Implementation Strategy Summary
```
Stage 1 Zero-Payment Flow:
1. All analysis uses existing Supabase RLS-scoped SELECT queries ← FREE
2. All calculations grounded in verified DB data ← FREE
3. All outputs labeled deterministic, no model calls ← FREE
4. All quota flags: {charged: false} ← FREE
5. No new API keys, no paid subscriptions, no new infrastructure ← FREE
6. Owner may opt-in to model inference at Stage 4+ ← OPTIONAL, not compulsory
```

---

## 8. ORDERED IMPLEMENTATION TASKS AND ACCEPTANCE CRITERIA

### Phase 1: Preparation (Owner Approval Required)
| # | Task | Acceptance Criteria |
|---|---|---|
| 1 | Owner reviews and approves Stage 1 implementation plan | Explicit approval written; no modifications begin until approval |
| 2 | Owner performs security tests (Alpha/Beta isolation, department gates, auditor rejection) | Tests executed in isolated environment; results documented |
| 3 | Test environment preparation (separate approved activity) | Isolated test Supabase project ready; seven-account structure optional but not prerequisite |

### Phase 2: Business Discovery Engine Implementation
| # | Task | Acceptance Criteria |
|---|---|---|
| 4 | Create `chiitech/js/discovery.js` with industry classification, business model detection, size estimation | File exists; functions: `classifyIndustry(products)`, `detectBusinessModel(products)`, `estimateSize(state)` |
| 5 | Add Discovery section to app.js TOC and navigation | New section appears in top TOC; accessible via navigation |
| 6 | Wire Discovery output into state management | Discovery results stored in `state.discovery`; renders in UI |
| 7 | Verify RLS scoping: Discovery output for Company A shows only Company A data | Owner test: sign in as Company A user → Discovery shows only Company A data |
| 8 | Verify deterministic labeling: all outputs have `model:"conversation-deterministic"`, `quota: {charged: false}` | Code audit: every engine output path checked |

### Phase 3: Business Intelligence Engine Implementation
| # | Task | Acceptance Criteria |
|---|---|---|
| 9 | Create `chiitech/js/intelligence.js` with financial metrics, weakness/opportunity identification | File exists; functions: `calculateFinancialMetrics(state)`, `identifyWeaknesses(state)`, `identifyOpportunities(state)` |
| 10 | Add Intelligence section to app.js TOC and navigation | New section appears in top TOC; accessible via navigation |
| 11 | Verify verified vs estimated distinction in all outputs | Every metric clearly marked: "verified (from DB)" or "estimated (computed)" |
| 12 | Verify RLS scoping: Intelligence output for Company A shows only Company A data | Owner test |
| 13 | Verify health score calculation still works correctly | `computeHealthScore()` unchanged; existing dashboard tests pass |

### Phase 4: Business Growth Strategy Engine Implementation
| # | Task | Acceptance Criteria |
|---|---|---|
| 14 | Create `chiitech/js/growth-strategy.js` with agent recommendations and rationale | File exists; functions: `prioritizeNeeds(discovery, intelligence)`, `recommendAgents(profile, discovery, intelligence)`, `avoidUnnecessaryAgents(profile, discovery, intelligence)` |
| 15 | Add Growth Strategy section to app.js TOC and navigation | New section appears in top TOC; accessible via navigation |
| 16 | Verify agent recommendations are relevant to business profile | Owner review: for sample businesses, recommendations match business type/size |
| 17 | Verify unnecessary agents are not activated (e.g., inventory agent for service business) | Code audit + owner test |
| 18 | Verify quick-win actions identified | At least 2 quick-win actions per sample business profile |

### Phase 5: Integration and Review
| # | Task | Acceptance Criteria |
|---|---|---|
| 19 | Create `chiitech/js/analysis-review.js` with staged review UI | File exists; review-before-commit pattern functional |
| 20 | End-to-end test: Discovery → Intelligence → Growth Strategy flow | All three engines run in sequence; outputs coherent and relevant |
| 21 | Verify zero-compulsory cost claim: no paid API calls, no new infrastructure | Code audit: confirm all paths use free tiers; `quota: {charged: false}` throughout |
| 22 | Security re-verification after all changes | Owner performs all tests from §6.3; no new RLS bypasses introduced |
| 23 | Asset version bump in index.html (`?v=YYYYMMDDx`) if js/ css files changed | Version tag present; users will get new assets on next load |

### Phase 6: Owner Approval Before Development
| # | Task | Acceptance Criteria |
|---|---|---|
| 24 | Deliver final Stage 1 implementation plan to owner | Complete plan document delivered |
| 25 | Owner gives explicit approval to begin development | Written/recorded approval; no implementation begins without this |
| 26 | Worktree branch created for Stage 1 development (if approved) | Branch created from current state; no changes to main until approval |

---

## 9. CLEAR DISTINCTION: INSPECTED FACTS, ASSUMPTIONS, AND RECOMMENDATIONS

### 9.1 Inspected Facts (verified from codebase)
- ✅ Repository structure and active branch
- ✅ Frontend architecture (static SPA, section navigation, render flow)
- ✅ Backend architecture (Supabase project, 42 migrations, RLS policies)
- ✅ Authentication and four-role system
- ✅ Company/workspace structure and RLS isolation
- ✅ AI gateway implementation (deterministic mode, quota handling)
- ✅ Business registration, financial records, imports, reports functionality
- ✅ Existing reusable services and security controls
- ✅ Zero-payment technology stack verification

### 9.2 Assumptions (documented for owner validation)
- ⚠️ **500 rows/query is API default, not PostgreSQL limit** — will use offset/limit for larger datasets
- ⚠️ **Cross-company RLS isolation code-confirmed but owner-test pending** — required tests in §6.3
- ⚠️ **Supabase Free tier limits sufficient for prototype (1-2 businesses)** — may change at larger scale
- ⚠️ **No model calls in Stage 1** — deterministic only; model inference opt-in at Stage 4+
- ⚠️ **Seven-account test structure not prerequisite for approval** — test environment separate approved activity

### 9.3 Recommendations (for owner consideration)
- 📋 **Proceed with deterministic analysis first** — establishes verified foundation before model inference
- 📋 **Owner security tests are critical path** — RLS isolation must be verified before Stage 1 begins
- 📋 **Stage 1 gate: approval + security tests** — both required before any code modifications
- 📋 **Keep seven-account structure as recommended but not required** — test environment separate activity
- 📋 **Document deterministic vs model-powered distinction** clearly in all engine outputs
- 📋 **Version bump strategy** — `?v=20261223d` or similar whenever js/ css files change

---

## FINAL STATUS

**READY FOR OWNER APPROVAL**

All inspection complete. Stage 1 implementation plan produced with:
- Current architecture findings (all verified from codebase)
- Existing functionality we can reuse (listed)
- Missing functionality to implement (three engines)
- Proposed architecture for the three engines (data flow, component relationships)
- Required files and proposed modifications (7 files: 3 create, 4 extend)
- Database changes — none required (all analysis on existing data)
- Security and testing strategy (three-tier hierarchy, owner tests required)
- Zero-payment implementation strategy ($0 prototype; all free tiers)
- Ordered implementation tasks and acceptance criteria (24 tasks across 6 phases)
- Clear distinction: inspected facts, assumptions, recommendations

**AWAITING EXPLICIT OWNER APPROVAL BEFORE ANY MODIFICATIONS BEGIN.**

**Do not modify source code, create database tables, run migrations, create accounts, acquire API keys, change Supabase/Cloudflare settings, or deploy anything until explicit owner approval is given.**

**STATUS: READY FOR OWNER APPROVAL**