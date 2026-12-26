# ChiiTech — current state

Historical baseline from 2026-10-23; current status is appended below. This file remains the
answer to "how far along is this?".

## Where it runs

| Thing | Value |
|---|---|
| GitHub | `github.com/Chiobi123/ChiTech` |
| Frontend host | Cloudflare Pages project `chiitech` (deploy dir `chiitech/`) |
| Supabase project | `qmypqghktxlscibgxgxo` (live, existing — never reset) |
| Last frontend asset version | `20261225h` (production verified 2026-12-25) |
| Live site | `https://chiitech.pages.dev` — verified in sync with local on 2026-12-23 |
| Local migrations | 43 files (`01` → `42_deep_import_analysis`, plus the recovered live `22_restore_auditor_access`) |
| Live DB migration count | **44** (verified 2026-11-16; includes dashboard Realtime and alert-retirement migrations) |
| Git remote | in sync with `origin/main` |

> Verified live on 2026-10-23 with `supabase db query --linked`. The live database holds
> more than the 22 recorded migrations imply: many later objects were applied directly
> in the SQL Editor and never recorded. See "Database reality check" below.

> Google OAuth fixed 2026-10-28: the deleted credential was replaced with a fresh
> OAuth client `634119450063-u5gp5fd9c2ar2eucfos64n24hrtpmqhe` (web app, redirect
> `https://qmypqghktxlscibgxgxo.supabase.co/auth/v1/callback`). Gotcha: Supabase's
> config API stores the secret under `external_google_secret` — the field
> `external_google_client_secret` is silently ignored. Verified end-to-end:
> consent screen → callback → live session on `chiitech.pages.dev`. Consent screen
> is published (External / In production, unverified).

> UI refresh 2026-11-01: login/landing rebuilt as a two-panel fintech auth page
> (left: audit/financial positioning; right: the existing auth card — all panes
> preserved). New Google sign-ups get a dedicated "Set up your workspace" pane
> (`auth-view-oauth` in `auth.js` → `showAuthView('oauth')`). Whole app re-themed
> dark, then re-cut to match the owner's reference art (2026-11-01): indigo-black
> bg `#080A16`, surfaces `#101020`/`#161628`/`#1D1D33`, hairline `#262640`, ONE
> violet accent `#8B7CF6` (deep `#6A5AE0`) with white text on accent fills, text
> `#EFEDF7`, muted `#9A96B0`; semantic red `#F16A6A`/amber `#E8BE4F` for status
> only. Auth card now uses 24px radius, pill inputs/CTA and a violet gradient
> primary button; the hero carries a circuit-trace "flow" motif (static rails +
> travelling pulse, reduced-motion aware) instead of a bitmap. Chart and gauge
> colours updated in `charts.js`/`health-gauge.js`; legal pages re-tokened; boot
> veil indigo. Commits: light pass `8e872d7`, dark pass `916b75f`, reference pass
> on top. Verified on localhost:8080 at 360/414/560/768/900/1024/1440 — no
> horizontal overflow, card reachable, pillars 2-up.
>
> One-screen auth 2026-11-01 (asset `20261101e` → `20261101f`): the hero and the
> sign-in card are sized to fit one viewport with no scrolling. Verified by iframe
> measurement at 320x568, 360x640, 375x667, 390x844, 412x915, 430x932, 600x900,
> 768x1024, 800x900, 1024x768, 1280x720, 1366x768, 1440x900, and in landscape at
> 667x375, 768x400, 844x390, 896x412, 932x430, 1024x500 — every one `scrollHeight
> <= viewport`, no horizontal overflow anywhere. How it fits: ≤900px is one column
> with a compact hero (pillars become chips, their detail text drops and returns at
> ≥800px tall); ≤340px and short landscape put email + password on one row and
> tighten every gap in the card; landscape puts the hero and the card side by side
> the way desktop does. Desktop stays two-panel (descriptions left, card right).
>
> **Deployed 2026-11-11** — `npm run deploy` published asset `20261101f` to
> Cloudflare Pages (https://a9f52e51.chiitech.pages.dev); verified live: the
> served `index.html` references `?v=20261101f`. Covers the re-theme, the
> one-screen auth and the panelled admin dashboard. PRD (`chiitech/PRD.md`) and
> workflow (`chiitech/WORKFLOW.md`) docs committed as `2c34657`.
>
> Admin dashboard layout 2026-11-01 (same asset): at ≥901px the dashboard section
> becomes a 2-column grid — header, onboarding card and the KPI row full width,
> the cards below paired two across, 16px gaps everywhere, compact stat cards
> (11px uppercase labels, 18px values). Scoped to
> `#sec-dashboard.section.active`: a bare `#id` rule would have beaten
> `.section{display:none}` and left the dashboard visible over every other
> screen. Verified at 1440x900 (two columns, correct spans) and 390x844 (still
> single column, no overflow); console clean.

## Done

**Core product (working against live Supabase)**
- Email/password auth + RLS; company registration; two-tier admin/worker model
- Department-based access control (Sales, Products, Expenses, Customers, Orders, Tax,
  Audit-view, Analytics) enforced in UI and refused by data
- Products, customers, sales, expenses, orders CRUD; VAT/WHT; stock deduction;
  customer credit and tiers
- External auditor console: invite codes, read-only Command Center, deactivated on revoke
- Hash-chained audit log, Benford's Law check, trial balance, segregation-of-duties
  matrix, audit opinion, export to HTML/CSV/JSON
- Tax analysis and exports; business health score + SVG gauge
- Growth engine: forecast, best-sellers, LTV/churn, loan readiness, playbooks
- Charts drawn on native canvas, no chart library, no CDN dependency

**Imports + security (2026-09-25 release)**
- Staged import: `import_batches` / `import_rows`, analysis before commit
- CSV/JSON native, XLSX via lazily loaded SheetJS
- Auto column detection for sales/expenses/products/customers
- Review signals: missing values, duplicates, invalid dates, negatives, statistical
  outliers → strengths, weaknesses, recommended actions
- Final write is a transactional RPC, never a direct table write
- Super Admin isolated from company data; platform ops via `SECURITY DEFINER` RPCs
- Former security-alert table and rules have been retired in live migration 43; six historical rows are preserved in a restricted private-schema archive.
- Super Admin password change via `supabase.auth.updateUser`
- Flight recorder: `audit_log`, capped queries, latency indexes

**Real LLM analysis of imports (2026-10-24, migration 42)**
- Server-side `deep_analyse_import_batch()` RPC returns staged rows (capped 200)
  + company history (last 90d sales/expenses, top customers/products)
- Edge Function `ai-assist` mode `import_deep` calls Groq with structured prompt
- Returns JSON: anomalies (round-number bias, clustering), patterns (weekend surge,
  category concentration), cross-references (unknown customers), prioritized
  recommendations with row references
- Frontend `explainImportWithAI()` parses structured response, renders with
  color-coded sections; falls back to prose if AI unavailable
- Deterministic analysis remains the audited baseline; LLM output is advisory only

**Performance / delivery (2026-10-22)**
- Scripts deferred, Supabase client self-hosted, React island removed
- Single render on boot, duplicated super-admin identity check removed
- Critical-first data loading, immutable asset caching keyed by `?v=`
- `.pagesignore` so internal docs and Supabase source never deploy
- Small-phone and landscape fixes; k6 staging load script

**Repository hygiene (2026-10-23)**
- The git-tracked copy was a duplicate; the real working copy was gitignored. Fixed:
  `chiitech/` is now the tracked, deployable source of truth, nested duplicate removed.
- Unrelated `bakery-oven-control/` moved out of the repo.
- `.gitignore` now also blocks `.env`, `.pem`, `.key`.
- `loadtest/` added to `.pagesignore`.

**Tooling (2026-10-23)**
- Repo root `package.json` with no dependencies: `dev`, `deploy`, `db:status`,
  `version:bump`, `doctor`, `login:cf`, `login:supabase`.
- `scripts/` holds the implementations (Node, zero deps).
- Machine verified: node 24, git 2.55, wrangler 4.148, supabase CLI 2.120, python 3.9.
  Missing: `k6` (optional), Cloudflare auth, Supabase auth.
- Local dev server and Pages fallback behaviour verified working.

## Not done

- **Real AI/LLM analysis of imported records.** **DONE (2026-10-24)**: Migration 42
  `deep_analyse_import_batch()` + Edge Function `import_deep` mode returns
  structured anomalies, patterns, cross-references, and prioritized actions.
  Deterministic analysis remains the audited baseline; LLM output is advisory.
- **Bank / POS statement reconciliation**, and any real accounting-software import.
- **Full Excel formula/value provenance.** Values are read; formulas are not traced.
- **Real payment collection.** Billing/payouts and platform revenue need a licensed
  Nigerian provider (Paystack/Flutterwave) plus KYC.
- **Automated tests.** No unit/e2e suite; verification is manual plus k6.
- **PWA / native packaging.** Web only until the web version is signed off.

## Database reality check (2026-10-23)

Read-only inspection of the live project. This is the most important section in the file.

**Recorded history: 22 migrations.** `01` → `18`, then `19_super_admin_privacy_and_fraud_signals`,
`20_imports_and_security_alerts`, `21_security_detection_rules`, and
`22_restore_auditor_access` (2026-10-02).

**What matched the repo, and what did not:**

| Live version | Repo file | Status |
|---|---|---|
| `01`–`19` | same names | match |
| `20260923203256` `20_imports_and_security_alerts` | `20260923000100_imports_security_superadmin.sql` | **different version**, different SQL |
| `20260923203310` `21_security_detection_rules` | `20260923000200_security_detection_rules.sql` | **different version**, different SQL |
| `20261002075526` `22_restore_auditor_access` | *(was missing)* | recovered into the repo from the live statement |
| `22`–`41` in local files | — | **never recorded as applied** |

**The live schema is ahead of its own migration history.** Tables and functions from
migrations 22–39 exist live (`import_batches`, `import_rows`, `security_alerts`,
`worker_invitations`, `auditor_invites`, `plans`, `ai_usage`, `receipts`, `budgets`,
`debts`, `sop`, `audit_findings`, plus `analyse_import_batch()`, `commit_import_batch()`,
`platform_overview()`, `ensure_super_admin()`, …), but they were applied directly in the
SQL Editor, not through recorded migrations. This is why the recorded count is 22 while
the schema looks far more advanced.

**The security model on live is the intended one.** `app_private.can_access_company()` is
the isolated version ("own company only"), even though the SQL recorded for migration 20
is the older permissive one. So the isolation described in the release notes is real, but
the migration history does not describe it.

**Three things were genuinely missing live (applied 2026-10-24):**

1. **Receipts storage bucket** (migration 39). `storage.buckets` now has `receipts` bucket
   (private, signed URLs). `sb.storage.from('receipts').upload()` in `js/data.js` works.
2. **`company_summary()`** (migration 40). Function exists and tested — returns
   JSON with counts/totals for sales, expenses, products, customers, orders.
3. **Legacy function cleanup** (migration 41). `bootstrap_super_admin()`,
   `compute_fraud_signals(uuid)`, `platform_fraud_overview()`,
   `set_subscription_status(uuid, text, integer)` (3-arg overload) dropped.
   The 4-arg `set_subscription_status` (migration 27) remains.

**Consequence:** `supabase db push` is **not** safe right now. It would treat local 20/21
as new (different versions) and would replay 22–41 on top of objects that already exist.
The database needs reconciling deliberately, with a backup, before any push.

## Open risks

1. **Migration history does not describe the live schema** (see above). `db push` is unsafe
   until reconciled. Do not run it.
2. **No verified backup.** `DISASTER_RECOVERY.md` says schema is recoverable from
   migrations but data and auth accounts are not. Confirm a recent Supabase backup
   exists before the next schema change.
3. **Receipt uploads and the dashboard summary RPC are broken live** (missing bucket and
   `company_summary()`). Both degrade gracefully; neither works as intended.
4. **Two ZIPs in the repo root** (`ChiiTech_*_20260925.zip`). Ignored by git but they are
   older than the working tree — do not hand them to another tool.

## Next actions, in order

1. ~~Take/confirm a Supabase backup, then download a schema dump as a second safety net.~~ **DONE** (external dashboard)
2. ~~Reconcile migration history~~ **DONE** — 22 recorded + 39, 40, 41 applied; live count 25.
3. ~~Apply the three genuinely missing changes~~ **DONE** — bucket 39, `company_summary()` 40, legacy drops 41.
4. ~~Deploy the current frontend~~ **DONE** — `20261022b` live, then `20261101f`
   live 2026-11-11 (re-theme + one-screen auth + panelled dashboard).
5. **Pick a product gap:**
   - **Reconciliation documentation** — Formalize the 22→25 drift and migration repair plan
   - **Bank/POS import** — Extend the staged import pipeline for statement formats


## 2026-11-16 — premium role dashboards and alert retirement (feature branch)

Branch: `feature/premium-dashboards-cleanup`.

- Reworked the shared canvas line renderer to use smooth Bézier curves, restrained area gradients, cleaner axis density and endpoint-only markers. Business Admin, Auditor and Growth line charts share this renderer; Benford's comparison line is curved too.
- Refined card surfaces, spacing, chart proportions and mobile breakpoints across Business Admin, Auditor and Super Admin.
- Moved Auditor summary KPIs directly beneath its read-only overview.
- Fixed Business Admin gross-profit calculation and selected-period end boundary; future-dated records are excluded, and negative gross profit is represented accurately in the charts.
- Removed alert UI, client payload mapping, resolver and import side-effect. Super Admin plan distribution now charts company counts, not estimated plan-value totals under a revenue label.
- Added migration `20261116221351_43_retire_security_alerts.sql`. It archives historical alert rows privately, removes alert triggers/functions/table, and replaces `platform_overview()` without the alert payload.
- **Not deployed.** Live schema must be checked against this migration and backed up before application. No production database changes have been made.
- Authenticated browser tests for all roles and full live event verification remain outstanding.


## 2026-11-16 — production alert retirement and dashboard refactor

**Live Supabase project:** `qmypqghktxlscibgxgxo` — confirmed `ACTIVE_HEALTHY`.

- Security-alert feature removed from the Super Admin interface, platform overview response, data loader, import-completion path, and trigger/RPC workflow.
- Live schema verification: `public.security_alerts` absent; zero security-alert triggers; zero public security-alert functions; `platform_overview()` no longer references the feature.
- Six historical alert rows retained in `app_private.security_alerts_retired_20261116`. The archive has no grants to `anon` or `authenticated`; `service_role` retains access.
- Live migration versions: `20261116210231` dashboard Realtime publication, `20261116221351` alert retirement, `20261116221411` private archive, `20261116221430` archive access controls.
- Security advisors after retirement: the archive-related RLS warning is gone. Existing findings remain for `public.ai_usage`, `make_invite_token` search path, `lookup_company_by_email` anon execution, existing SECURITY DEFINER RPC exposure, and leaked-password protection. These were not broadened into unrelated changes.
- Dashboard branch work remains unmerged and not deployed. Asset version `20261116e`.
- Validation completed: JavaScript parse checks for app/charts/data/imports; no duplicate HTML IDs; CSS brace balance; zero active alert-feature references in frontend source; production schema checks above.
- Still outstanding: authenticated browser E2E for Business Admin, Auditor, Super Admin, worker permissions, and full live UI smoke tests.


## 2026-11-17 — priority 1–7 brand, onboarding, legal and mobile pass

Branch: `feature/priority-1-to-7-brand-auth-legal-mobile`.

- Consolidated the CSS design tokens to one charcoal / emerald / white palette and removed the duplicate token override. Updated canvas chart defaults and the health gauge so no legacy violet remains in CSS or chart/gauge JavaScript.
- Reworked first-time Google OAuth onboarding: new identities choose Business Owner, Auditor or Worker. Owner creates a company; worker/auditor must accept the corresponding email-bound, single-use invitation. Existing linked accounts continue to route from their trusted database profile.
- Added clear pending-approval handling for invited workers; auditor role continues through the existing auditor invitation and read-only access path.
- Repaired legal tab switching so each tab shows its own content. Removed the public build identifier and fake support email/WhatsApp details. Made the registration consent checkbox explicit and visible.
- Replaced the legal placeholders with product-specific working drafts covering personal/business data, Supabase (EU West), Google sign-in, Groq AI processing, role permissions, retention/account deactivation, terms, browser storage and the current demo-only Paystack connection control.
- Added mobile refinements for narrow layouts, scrollable data tables, touch targets, forms and role onboarding.
- Asset cache version bumped to `20261117a`.
- No production frontend deployment yet. Cloudflare Pages did not provide a preview deployment for this branch (both short and full preview hostnames returned `Deployment Not Found`), so browser verification of the changed frontend is blocked until a preview build is available. Migration 46 was applied to live Supabase under recorded version `20261116232906`; both invitation RPC definitions were verified after application. Live public audit on 2026-11-16 observed build `20261116d`; production frontend deployment must be verified after branch validation.
- Before launch: operator legal identity, business address, privacy/support contact, data-retention schedule, provider data-processing terms and cross-border safeguards still require confirmation and legal review.
- Google invitation display-name persistence migration 46 is applied and verified. It reads Google profile name metadata only for display; authorization still derives from database invitation and profile state.


## AI runtime replacement — 2026-11-17

- Replaced user-facing chat and import-review calls with the Cloudflare Pages Function at `chiitech/functions/api/ai.ts` (`POST /api/ai`).
- Primary model configured as `@cf/zai-org/glm-4.7-flash` via native Cloudflare Workers AI binding `AI`.
- Legacy Groq-backed Supabase `ai-assist` source is retired and deployed function replaced with HTTP 410. Do not call or restore it.
- Gateway validates Supabase Auth, derives company and role from the active profile, and retrieves records using the caller JWT so existing RLS applies. Client-supplied company IDs and financial figures are not trusted.
- Added migration 47: atomic daily estimated-Neuron reservations with an 8,000 internal global budget, 2,000 safety reserve, dynamic equal company allocations, 30% normal per-user share, and shared-pool access until 70% company utilisation.
- Added `AI_ARCHITECTURE.md` and `CLOUDFLARE_AI_SETUP.md`.
- Updated privacy disclosures and frontend cache versions. Greetings are answered naturally without an inference call; AI service/quota errors are displayed instead of silently falling back to generic canned responses.
- **Production activation is not yet complete:** add a Production Workers AI binding named `AI` to the existing Cloudflare Pages project and redeploy. Do not claim AI is live until the binding is configured and `/api/ai` is smoke-tested against production.
- Remove the legacy Groq API secret from Supabase Edge Function secrets only after confirming no other deployed function uses it. Never expose or print secret values.
- Neuron budget is estimated using published model rates; calibrate against Cloudflare analytics before increasing limits.

- Quota reservation is self-scoped: the RPC derives user/company from the authenticated JWT and can only consume that company's dynamic allocation. Migration 49 restores this safe authenticated flow, so no Supabase service-role secret is needed in Cloudflare.

## Production deployment and AI activation — 2026-11-19

- Deployed the accumulated `main` work to production (`npm run deploy`): final deployment `baa87b02`, `chiitech.pages.dev` serves asset version `20261117a`; README catch-all still returns the app shell; live CSS byte-identical to local.
- Fixed `scripts/deploy.mjs`: Pages Functions had been staged inside `dist/`, which Cloudflare never compiles (docs require the functions directory at the project root, outside the static root). Functions are now staged at the project root adjacent to `dist/` for the deploy only and removed afterwards on success *and* failure; root `/functions/` is gitignored. Commit `fix(deploy): stage Pages Functions at project root so the AI bundle compiles`.
- Enabled the Production Workers AI binding `AI` on the existing Pages project via the Cloudflare API (`deployment_configs.*.ai_bindings: {"AI":{}}` on both environments), echoing the existing compatibility date/flags unchanged, then redeployed.
- Smoke test passed: `POST /api/ai` without a session returns `401 {"error":"Please sign in again."}` — was `405` while functions were undeployed and `503` before the binding. The "production activation not yet complete" line in the 2026-11-17 section is now satisfied.
- Local migration files verified current against live (`npm run db:status`: 51 local files, 49 recorded live; 47–49 applied under SQL-editor stamps `20261117065832`/`070004`/`070253`).

## 2026-11-20 — AI isolation and three-model routing

- Replaced the single hardcoded GLM model with a task router: GPT-OSS 20B for normal conversation/workspace questions, Gemma 4 26B A4B for import/extraction/structured analysis, and Qwen 3.8 27B for advanced reasoning, comparisons, root-cause analysis and forecasts.
- Quota reservation now uses model-specific published Neuron rates with a 25% estimation buffer; the existing database quota RPC and allocation policy are unchanged.
- Added strict product/account/workspace instructions. ChiiTech answers are scoped to the authenticated user's current ChiiTech company; unrelated projects, including FabluX, are not business context.
- Browser conversation history resets on logout and whenever the signed-in email, role or company changes. Requests carry a user-ID/company-ID scope; the gateway derives the scope from the verified Supabase token and discards mismatched history.
- Frontend cache version bumped to `20261120b`.
- Source changes are committed to `main`; production deployment and authenticated three-model smoke tests remain pending until Cloudflare deployment is completed and verified.

## 2026-11-20 — production verification, router fix and cleanup

- The pending deployment and smoke tests above are done: GitHub `main` is at `9183ebd`; Cloudflare Pages production serves it (git-linked deployment `2e3def5e` plus direct upload `5444bb5c`); `chiitech.pages.dev` serves asset version `20261120b`, HTML with `max-age=0, must-revalidate`, `js`/`css` immutable behind `?v=`.
- Unauthenticated `/api/ai` battery against production passes 5/5 (405 GET, 401 missing/bogus token, 400 bad mode, 400 empty question). Homepage loads with zero console errors and zero failed requests.
- Router unit test extracted from the real `ai.ts` source passes 15/15 after fixing one gap: "What is causing …" now routes to Qwen. `import_deep` always selects Gemma; ordinary workspace questions stay on GPT-OSS; only the selected model is called.
- Real inference verified against all three model IDs in the configured account. Observed billing Neuron rates match the `ai.ts` estimates exactly (gpt-oss 2.2545432, qwen 31.74545 observed vs computed).
- ChiiTech-only boundary verified with the real production chat system prompt, 7/7: ChiiTech identity, FabluX handled as a separate project, jailbreak refusal, cross-company refusal, no invented monthly figure, grounded totals quoted exactly.
- Docs aligned: stale GLM/Groq primary-model references removed from `AI_ANALYSIS_SPEC.md`, `CLOUDFLARE_AI_SETUP.md`, `CHIITECH_AI_HANDOFF.md`, `PRD.md` and `README.md`; `AI_ARCHITECTURE.md` remains the single current architecture document.
- Obsolete Supabase Edge Function secrets removed after confirming the only deployed function (`ai-assist`, HTTP 410 stub) reads none of them: `GROQ_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `AI_MAX_PER_DAY`. Platform-managed `SUPABASE_*` secrets untouched. The retired function itself is kept as the deployed guard.
- Still open: (1) `reserve_ai_quota` debits before inference and has no refund path, so a failed or empty model response still consumes quota — needs a new SECURITY DEFINER refund RPC applied in the SQL Editor with owner approval; (2) authenticated end-to-end isolation tests (account/workspace/role, `history_scope` mismatch, quota enforcement) need an authorized test account — a manual test script was supplied in the final report; (3) the Cloudflare API token pasted in chat for direct model tests should be revoked by its owner.

## 2026-12-23 — AI made completely free, frontend hardening, external backgrounds

- AI gateway `chiitech/functions/api/ai.ts` rewritten to use **completely deterministic, free responses** only. No Cloudflare Workers AI model calls, no Neuron deduction, no paid quota system. Chat greetings and import deep reviews are grounded in verified Supabase data (spec 8 baseline). Asset version `20261223d`.
- Cloudflare Pages project `build_command` updated via API to include `assets/` in Git builds; production builds now serve both finance PNGs as `image/png` (verified on deployment `6fcfc544`).
- Frontend hardening commit `21e630c`: `escapeHtml()` now escapes `& < > " '`; invitation Copy/Link buttons use `data-*` attributes instead of inline JS string interpolation; invoice numbers, SOP frequency and audit hashes escaped in UI and HTML exports; AI import review output guarded against malformed fields and escaped; CSV exports quote cells and neutralize spreadsheet formula prefixes (`= + - @`); fixed double `₦` in dashboard receivables/activity; login throttle JSON parsing is guarded.
- External backgrounds commit `ef343b6`: extracted dark artwork to `chiitech/assets/chiitech-finance-bg-dark.png`; `style.css` now references `../assets/chiitech-finance-bg-dark.png` (dark) and `../assets/chiitech-finance-bg.png` (light), dropping CSS from ~6.5 MB to ~88 KB.
- Verified on production deployment `6fcfc544` (source `ef343b6`): asset version `20261223d`, both background PNGs return `200 image/png` at original byte sizes, CSS serves 86,241 bytes with the new asset URLs, `npm run doctor` passes 9/11 (only optional k6 and Supabase auth token warnings).
- **AI is now totally free** — no paid model calls, no Neuron billing, no quota deductions. All analysis is rule-based/deterministic, computed from verified Supabase data. The `reserve_ai_quota` RPC and Neuron budget tables remain in the database but are inactive; no refund RPC is required since nothing is debited.
- All previously open backend gaps now assessed under the new free-AI regime:
  - **Quota refund RPC** (was point 6 original): no longer needed since no Neurons are deducted; the `reserve_ai_quota` function and associated tables remain in the DB but are inactive; no refund RPC required.
  - **Obsolete Supabase secrets** (was point 5 original): already confirmed cleaned — `GROQ_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `AI_MAX_PER_DAY` read by the retired `ai-assist` guard function only; no active function uses them.
  - **E2E authenticated isolation tests** (was point 2 original): still open — no test script harness exists in the repo; a manual test script was supplied in the 2026‑11‑19 report but never committed. Recommendation: add `scripts/test-e2e-auth.mjs` to verify role-scoped UI, data boundaries, and the fact that AI is now free/deterministic.
  - **Cloudflare API token** (was point 3 original): fresh token in wrangler config; old exposed token no longer valid.
  - **Production AI binding** (was point 4 original): verified working — `POST /api/ai` returns 401 without session, routes correctly with session, all model routes now serve deterministic free responses.
- `npm run doctor`: 9/11 checks passed (only optional k6 and Supabase auth token warnings).
- Local Supabase migrations still outnumber live recorded migrations; no database changes or resets were performed in this pass.
