# Stage 11 — ChiiTech Integration Architecture (independent platform core)

## Scope / status
- **Stage:** 11 only (integration). No Stage 12.
- **Deployment/commit:** no commit, no push, no merge, no deploy (not authorised).
- **DB:** no production Supabase migrations, no RLS/auth/settings changes, no reset.

## 1) Initial inspection (evidence)
- **Branch/HEAD:** `milestone-3-growth-strategy-engine` @ `58b0394` (`feat(stage7.1): add live search provider and evidence-backed research`).
- **Working tree (preserved):** pre-existing local Stage 8–10 work (`M chiitech/js/central-orchestrator.cjs`, `M chiitech/js/specialist-agents.cjs`, `M tests/stage4-agent-framework.test.cjs`, `?? tests/stage8-partnership-marketing.test.cjs`, `?? tests/stage9-customer-engagement-sales.test.cjs`, `?? tests/stage10-inventory-documents-analytics.test.cjs`) plus unrelated untracked files (`.opencode/`, `audit/`, `backup-receipts.js`, `chiitech/js/discovery.cjs.bak_clean`, `chiitech/supabase/.temp/`, `chiitech/supabase/supabase/`, `fix-boot-vein.py`, `google6a4c8748b1720e90 (1).html`, `node_modules/`, `q1.sql`, `query1.sql`, `test-discovery.cjs`, `test-e2e-discovery.spec.cjs`, `test-nav-spec.cjs`, `test-results/`, `supabase/.temp/cli-latest` modified). **None discarded.**
- **ChiiTech architecture inspected:** static frontend (`chiitech/index.html`, `chiitech/js/app.js`, `auth.js`, `data.js`, `supabase-config.js`), Cloudflare Pages Function AI endpoint (`chiitech/functions/api/ai.ts`), Supabase Auth + RLS-scoped data access, existing Advanced Features sections (`sec-advanced-features`, `sec-sa-advanced-features`).
- **Platform inspected:** Stages 1–10 engines/agents/orchestrator/research/gateway (`chiitech/js/*.cjs`/`.js`, `tests/stage4-10*.cjs`).

## 2) Integration architecture (platform remains independent)

### Independent platform core (unchanged ownership)
- Discovery/BI/Growth engines, Agent Framework, Model Gateway, Central Orchestrator, Business Research Engine, specialist agents (market, supplier, partnership, marketing, customer engagement, sales/order, inventory/procurement, document intelligence, business analytics).
- Core remains DI-driven; no imports from ChiiTech frontend/auth/DB/Supabase globals.

### ChiiTech adapter/service (new, ChiiTech side)
- **Server endpoint:** `chiitech/functions/api/platform.ts` (Cloudflare Pages Function).
- **Responsibility:** authenticate Supabase JWT server-side; load profile/company by RLS-scoped Supabase REST (`apikey` + user bearer); reject missing/invalid session, inactive profile, workspace mismatch, non-company roles; read only authorised company records; build validated platform input; invoke central orchestrator; return structured JSON; no service-role key exposed to browser.
- **UI integration point (only):** existing `Advanced Features` section in `chiitech/index.html` + handler in `chiitech/js/app.js`. No new top-level nav, no dashboard widget, no separate AI page, no duplicate assistant.

### Dependency direction
- ChiiTech adapter -> imports platform ESM modules (`chiitech/js/central-orchestrator.js`, `specialist-agents.js`, `agent-framework.js`, `business-research-engine.js`, `orchestrator-store.js`).
- Platform core modules do **not** import ChiiTech.

## 3) Request/response contract

### POST `/api/platform`
Request (JSON):
```json
{
  "mode": "growth_strategy|market_research|supplier_intelligence|...",
  "question": "business objective (max 500 chars)",
  "company_id": "optional; must match authenticated profile company"
}
```
Auth: `Authorization: Bearer <Supabase access token>` (required).

Response (JSON):
- `ok`, `status`, `service`, `stage`, `mode`
- `tenant` (`companyId`, `companyName`) resolved server-side
- `actor` (`userId`, `role`)
- `dataCoverage` (per-table RLS read availability + note)
- `result` (orchestrator output: selected agents, execution plan, task results, failures, recommendations, trace fields as provided)
- `limitations` (read-only, no external actions, no web provider configured by default, no durable persistence)

Errors: 401 unauthenticated/expired session; 403 inactive workspace/role mismatch/workspace mismatch; 400 invalid request; 413 too large; 500 safe generic error.

## 4) Auth / tenant enforcement
- Uses existing Supabase Auth JWT (`sb.auth.getSession()` token from client; verified via `GET /auth/v1/user` server-side).
- Server loads profile row by authenticated `user.id` via RLS-scoped REST and checks `company_id`, `active=true`, `deleted_at` null, role in `company_admin|worker`.
- Server loads company by profile `company_id` via RLS-scoped REST.
- Rejects `company_id` body mismatch.
- Never trusts arbitrary tenant id; tenant comes from authenticated profile.
- No service-role key used; publishable key used only as Supabase anon key + user bearer (same pattern as `/api/ai`).
- No auth/RLS policy changes.

## 5) Business data mapping (actual, read-only)

| Platform requirement | ChiiTech data source (table) | Fields used | Access restrictions | Missing information / limitation |
|---|---|---|---|---|
| Tenant/company identity | `profiles`, `companies` | profile: `id,company_id,email,name,role,departments,active,deleted_at`; company: `id,name,plan,created_at,deleted_at` | RLS-scoped by user token; server verifies active membership; no cross-tenant id accepted | No separate workspace table; company is tenant boundary |
| Business profile/context | `companies` + request objective | name/plan; objective/industry/location only if user supplied | same | Industry/business model/products/services not stored as structured canonical profile; user-supplied hints only |
| Sales performance | `sales` | `time,total,cost,vat,discount,payment,customer_name,items,invoice_no` (last 365 days, limit 200) | RLS-scoped; read-only | Capped/aggregated subset; no full ledger; cost may be missing |
| Expenses | `expenses` | `time,category,note,amount,flag,reason,logged_by` (last 365 days, limit 200) | RLS-scoped; read-only | Capped subset; category quality depends on data |
| Products/inventory signals | `products` | `name,category,cost,price,stock,reorder` (limit 200) | RLS-scoped; read-only | No supplier linkage, lead times, reorder history, or procurement records |
| Customers | `customers` | `name,total_spent,balance_due,last_purchase,visits,tier` (limit 200) | RLS-scoped; read-only | No contact PII sent except names already in records are not intentionally sent beyond necessary summary; segmentation limited |
| Orders | `orders` | `channel,customer_name,items,total,status,placed_at` (limit 100) | RLS-scoped; read-only | No order line-item schema verification beyond selected fields |
| Debts/receivables | `debts` | `direction,party,amount,due_date,status,note` (limit 100) | RLS-scoped; read-only | Limited financial context |
| Market/supplier research | no internal table; platform research engine | N/A | no external provider injected by default | Live web research unavailable by default; agents report limitation |
| Marketing/campaign records | not verified as structured table in integration | none | N/A | No campaign/ad-spend tables integrated |
| Documents | no upload pipeline integrated in this endpoint | objective text only | N/A | Document intelligence limited to user-provided text in objective; no file extraction/storage |

## 6) Agent orchestration
- Endpoint registers 9 specialist agents via `registerSpecialistAgents` and invokes `createCentralOrchestrator(...).orchestrate(...)`.
- Orchestrator selects agents/tasks based on objective + rules; runs read-only autonomous mode (`autonomous_read_only`, `local_only`).
- Consequential actions are not executed; approval requirements remain in orchestrator/agent model.
- Deterministic/local analysis works without model provider; model gateway not wired to paid provider.

## 7) Advanced Features UI integration
- Added **"4. AI Growth Agent Platform"** subsection inside existing `sec-advanced-features` (same page/section).
- Controls: capability selector, objective input, run button, example button, status, structured result renderer (summary/tasks/findings/recommendations/drafts/approval labels/evidence/data coverage/limitations/raw JSON).
- Uses existing `fetch` + Supabase session token pattern; calls `/api/platform`.
- No new top-level nav item; only existing Advanced Features nav entry remains. No separate page/widget/duplicate assistant.

## 8) Execution/approval boundaries
- Permitted: read-only analysis, recommendations, draft generation, risk/limitation reporting.
- Not permitted/implemented: sending messages/emails/WhatsApp, publishing ads/posts, spending money, placing orders, payments/refunds, inventory/customer/supplier record mutation, contract acceptance, financial commitments.
- UI labels drafts/recommendations as requiring human review; no "sent/placed/published" claims.

## 9) Persistence / audit
- No production schema changes.
- Orchestrator uses in-memory store (`createInMemoryOrchestratorStore`) inside request/runtime only; **not durable**.
- Existing ChiiTech audit log not written by this endpoint to avoid side effects/schema assumptions.
- Future approved DB stage would need tables/RLS for: platform runs, task results, approvals/decisions, evidence snapshots, draft artifacts, document extracts, idempotency/request tracing, retention policy.

## 10) Security review (no certification)
Checked statically:
- Auth required (`Bearer` token) and Supabase user verified server-side.
- Tenant derived from authenticated profile, not user-supplied tenant id; company_id mismatch rejected.
- Role gate (`company_admin|worker` active, non-deleted).
- RLS-scoped Supabase REST reads with user token; no service-role key.
- Read-only queries (`select` only); no inserts/updates/deletes.
- Input bounds (mode allowlist, question length cap, body size cap, record limits).
- No raw secrets logged; errors returned as safe messages.

Risks / not verified:
- No runtime browser/E2E test against real Supabase session.
- Cloudflare Pages bundling of `platform.ts` importing `../../js/*.js` not deployed/tested in Wrangler.
- Orchestrator returns full internal result object; may contain sensitive business summary fields (from authorised records) — acceptable for same authorised user, but response minimisation could be improved.
- No rate limiting added beyond platform defaults; `/api/ai` also has no explicit app-layer rate limit.
- No SSRF in this endpoint because no web research provider is injected; enabling providers later requires allowlist/SSRF controls (Stage 7.1 engine has URL validation but deployment config must be reviewed).
- Document intelligence is text-only; no file upload sanitisation path implemented.
- Super admin/auditor intentionally blocked from this company endpoint.

## 11) Tests run (local)
- `node tests/stage4-agent-framework.test.cjs` → PASS (63/0/0)
- `node tests/stage5-model-gateway.test.cjs` → PASS (59/0/0)
- `node tests/stage6-central-orchestrator.test.cjs` → PASS (58/0/0)
- `node tests/stage7-business-research.test.cjs` → PASS (25/0/0)
- `node tests/stage7-market-research-agent.test.cjs` → PASS (17/0/0)
- `node tests/stage7-supplier-intelligence-agent.test.cjs` → PASS (17/0/0)
- `node tests/stage7-integration.test.cjs` → PASS (9/0/0)
- `node tests/stage8-partnership-marketing.test.cjs` → PASS (56/0/0)
- `node tests/stage9-customer-engagement-sales.test.cjs` → PASS (57/0/0)
- `node tests/stage10-inventory-documents-analytics.test.cjs` → PASS (63/0/0)
- `node tests/stage13-engines.test.cjs` (Stage 1-3) → PASS (229 pass / 0 fail / 1 skipped)
- ESM smoke import: `node --input-type=module -e "import {createCentralOrchestrator} from './chiitech/js/central-orchestrator.js'; import {registerSpecialistAgents} from './chiitech/js/specialist-agents.js'; import * as AF from './chiitech/js/agent-framework.js'; console.log(typeof createCentralOrchestrator, typeof registerSpecialistAgents, typeof AF.createAgentContext);"` → `function function function`
- ESM orchestration smoke: autonomous read-only orchestrate returned `status=completed` with 9 succeeded tasks (mock/no-provider local).

Not run / not verified: browser UI flow, real Supabase-authenticated end-to-end, real company data (FABLUX/other), Cloudflare Pages runtime, DB-level RLS tenant isolation, production verification.

## 12) Rollout / future separation
- To separate as SaaS: keep `chiitech/js/*` platform core + tests as platform package; replace ChiiTech adapter with app-specific adapters that implement auth/tenant/data fetch interfaces; move in-memory stores to approved persistent stores behind same interfaces; configure model/research providers via env-injected adapters.
- Future DB stage (approved only): add run/task/approval/evidence tables with RLS by company_id; add request idempotency keys and audit events. No schema change made now.
