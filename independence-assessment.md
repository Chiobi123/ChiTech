# Business Discovery Engine — Independence Assessment

## Engine Module: `chiitech/js/discovery.cjs`

### Core Independence Status: ★★★★☆ (Highly independent, ChiiTech-integrated but not ChiiTech-dependent)

The Business Discovery Engine's core analysis logic (`discoverBusiness` function and all helper functions) is **fully independent** of ChiiTech. It operates entirely on data passed as parameters and has no direct imports or dependencies on ChiiTech modules, Supabase client, or authentication state.

### Dependency Analysis

| Dependency Type | Status | Details |
|---|---|---|
| **ChiiTech-specific code** | ⚠️ Minimal | Only the `renderDiscovery()` function in `app.js` references ChiiTech state/session. The engine module itself has zero ChiiTech imports. |
| **Supabase/schema dependencies** | ✅ None | `discoverBusiness()` receives `products`, `customers`, `sales`, `expenses` as plain JS arrays. No DB queries, no client calls, no schema references. |
| **Authentication dependencies** | ✅ None | No auth checks, no role logic, no session access within the engine. |
| **Data access dependencies** | ✅ None | Engine is purely computational: input → output. Data source (Supabase, CSV, API, etc.) is the caller's responsibility. |
| **External service dependencies** | ✅ None | Zero model calls, no API keys, no paid services. All analysis is deterministic rule-based. |
| **Environment/node-specific** | ⚠️ Mild | Uses `Math.toLocaleString('en-NG')` for Naija formatting and `module.exports` for Node.js CommonJS. |
| **Currency/locale** | ⚠️ Mild | Hardcoded `₦` Naira symbol and `en-NG` locale in `fmtN_()` and `SIZE_EVIDENCE`. Must be localized for standalone deployment. |

### What Must Be Abstracted Before Standalone Packaging

1. **Currency/Number Formatting** (`fmtN_` function)
   - Currently hardcoded for Nigerian Naira (`₦`, `en-NG` locale)
   - For standalone: make currency symbol and locale configurable via options

2. **Industry Category Definitions** (`INDUSTRY_CATEGORIES` object)
   - Currently hardcoded with specific keyword lists
   - For standalone: expose as configurable module, allow external addition/override of categories

3. **Business Size Thresholds** (`SIZE_EVIDENCE` object)
   - Currently uses Nigerian business thresholds (₦500K micro, ₦2M small, etc.)
   - For standalone: make thresholds configurable or i18n-friendly

4. **The `renderDiscovery()` function** in `app.js`
   - This is the only ChiiTech-coupled component
   - It references `session`, `state`, `currentCompany()`, `toast()`, etc.
   - For standalone: replace with a generic renderer or abstract as a plugin hook

5. **Test script** (`test-discovery.cjs`)
   - Not part of the core engine; standalone deployment would include its own test suite

### Portability Checklist for Standalone SaaS / Self-Hosted / API Licensing

- [x] Core engine has zero runtime dependencies
- [x] No paid APIs or model subscriptions (`quota: {charged: false}` throughout)
- [x] Deterministic output (`metadata.deterministic = true`)
- [x] Works with any Supabase project or no Supabase at all (data passed as parameters)
- [ ] Currency/locale configuration needed (₦/en-NG → $/local or configurable)
- [ ] Industry categories should be externally configurable
- [ ] Business size thresholds should be configurable
- [ ] Renderer component needs to be framework-agnostic or replaced
- [ ] Module format: CommonJS (`module.exports`) for Node, ES module build also supported

### Conclusion

The Business Discovery Engine core logic is **standalone-ready**. It can be packaged as a standalone Node.js module, a browser-compatible script, or an API endpoint. The only ChiiTech-specific elements are in the presentation layer (`renderDiscovery` in `app.js`) and the locale/currency formatting, which are straightforward to abstract.

**Next step for independence**: Abstract the currency/locale and industry categories into configurable options, then the engine can be truly standalone or embedded as a dependency in any SaaS platform.
