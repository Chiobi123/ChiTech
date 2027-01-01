/* ChiiTech application logic. `state` is the current company's business
   bucket (see data.js); `session`/`platform` come from auth.js. */

/* ============================================================
   CHIITECH APPLICATION LOGIC
   ------------------------------------------------------------
   This is the biggest file in the app. Read it top to bottom in
   this order and it should make sense as a whole:

   1. BUSINESS DISCOVERY   — industry identification, business model detection, size estimation, customer analysis
   2. BOOT              — what runs when the page first loads
   2. NAVIGATION         — switching between sections, mobile menu
   3. AUDIT ENGINE       — the hash-chained log every action writes to
   4. PRODUCTS           — add product, edit price
   5. CUSTOMERS          — add customer, tier calculation (VIP etc.)
   6. ORDERS             — remote/non-visitor order pipeline
   7. SALES              — the shopping-cart-style sale flow
   8. EXPENSES           — logging + automatic flagging + root cause
   9. DASHBOARD          — today's numbers + the 3 dashboard charts
   10. TAX ANALYSIS       — VAT/WHT calculated from real records
   11. AUDIT PAGE         — glossary, trial balance, SoD matrix, Benford
   12. GROWTH ENGINE      — forecasts, chart switcher, 4-pillar plan
   13. TEAM & DEPARTMENTS — admin adds workers, assigns access
   14. SUPER ADMIN        — the platform-owner-only company directory
   15. AI ASSISTANT       — keyword-matched answers from live data

   `state` (declared below) holds ONE company's data at a time — see
   js/data.js for what's inside it, and js/auth.js for how `session`
   (who's currently logged in) and `platform` (the company directory)
   get set. js/charts.js is a separate, dependency-free chart-drawing
   library this file calls into (chiBar, chiLine, chiDoughnut, etc).
   ============================================================ */

let state = null;
let cart = [];
let currentSection = null;
let navStack = []; // section-name history for the Back button

/* Dashboard analytics + Supabase Realtime lifecycle. */
let dashboardRangeDays = 30;
let dashboardRealtimeChannel = null;
let dashboardRealtimeCompanyId = null;
let dashboardRefreshTimer = null;
let dashboardRefreshInFlight = false;
let dashboardPendingTables = new Set();
const DASHBOARD_REALTIME_TABLES = ['sales','expenses','products','customers','orders','debts','audit_log','audit_findings'];

function setDashboardLiveStatus(state, label){
  const el=document.getElementById('dashboard-live-status');
  if(!el) return;
  el.dataset.state=state;
  const text=el.querySelector('span:last-child');
  if(text) text.textContent=label;
}
function stopDashboardRealtime(){
  if(dashboardRefreshTimer){clearTimeout(dashboardRefreshTimer);dashboardRefreshTimer=null;}
  dashboardPendingTables.clear();
  if(dashboardRealtimeChannel && typeof sb!=='undefined'){try{sb.removeChannel(dashboardRealtimeChannel);}catch(e){}}
  dashboardRealtimeChannel=null;dashboardRealtimeCompanyId=null;
}
function scheduleDashboardRefresh(table){
  if(table) dashboardPendingTables.add(table);
  if(dashboardRefreshTimer) clearTimeout(dashboardRefreshTimer);
  dashboardRefreshTimer=setTimeout(async()=>{
    dashboardRefreshTimer=null;
    if(dashboardRefreshInFlight||!session||!state||!session.companyId) return;
    const tables=Array.from(dashboardPendingTables);dashboardPendingTables.clear();
    if(!tables.length)return;
    dashboardRefreshInFlight=true;
    try{
      await Promise.all(tables.map(refreshDashboardTable));
      if(currentSection)renderSection(currentSection);
      setDashboardLiveStatus('live','Live updates on');
    }catch(e){console.error('dashboard realtime refresh:',e);setDashboardLiveStatus('reconnecting','Reconnecting to live data');}
    finally{dashboardRefreshInFlight=false;if(dashboardPendingTables.size)scheduleDashboardRefresh();}
  },350);
}
async function refreshDashboardTable(table){
  if(!session||!session.companyId||!state)return;
  let request=sb.from(table).select('*').eq('company_id',session.companyId);
  if(table==='audit_log') request=request.order('time',{ascending:false}).limit(500);
  const {data,error}=await request;
  if(error)throw error;
  const rows=data||[];
  if(table==='sales')state.sales=rows.map(SYNC_DEFS.sales.fromRow);
  else if(table==='expenses')state.expenses=rows.map(SYNC_DEFS.expenses.fromRow);
  else if(table==='products')state.products=rows.map(SYNC_DEFS.products.fromRow);
  else if(table==='customers')state.customers=rows.map(SYNC_DEFS.customers.fromRow);
  else if(table==='orders')state.orders=rows.map(SYNC_DEFS.orders.fromRow);
  else if(table==='debts')state.debts=rows.map(r=>({id:r.id,direction:r.direction,party:r.party,amount:Number(r.amount),dueDate:r.due_date,note:r.note,status:r.status,settledAt:r.settled_at?new Date(r.settled_at).getTime():null}));
  else if(table==='audit_log'){state.auditLog=rows.map(INSERT_ONLY_DEFS.auditLog.fromRow).sort((a,b)=>(a.time||0)-(b.time||0));state.__syncedAuditLogIds=new Set(state.auditLog.map(x=>x.id));}
  else if(table==='audit_findings')state.findings=rows.map(r=>({id:r.id,title:r.title,description:r.description,severity:r.severity,status:r.status,raisedBy:r.raised_by,createdAt:r.created_at?new Date(r.created_at).getTime():null,resolvedAt:r.resolved_at?new Date(r.resolved_at).getTime():null,resolvedBy:r.resolved_by}));
  if(state.__synced&&['sales','expenses','products','customers','orders','findings'].includes(table==='audit_findings'?'findings':table))state.__synced[table==='audit_findings'?'findings':table]=JSON.parse(JSON.stringify(state[table==='audit_findings'?'findings':table]));
}
function startDashboardRealtime(companyId){
  if(!companyId||!session||session.role!=='company_admin')return;
  if(dashboardRealtimeChannel&&dashboardRealtimeCompanyId===companyId)return;
  stopDashboardRealtime();dashboardRealtimeCompanyId=companyId;
  setDashboardLiveStatus('connecting','Connecting to live data');
  let channel=sb.channel('chiitech-dashboard-'+companyId);
  DASHBOARD_REALTIME_TABLES.forEach(table=>{channel=channel.on('postgres_changes',{event:'*',schema:'public',table,filter:'company_id=eq.'+companyId},()=>scheduleDashboardRefresh(table));});
  dashboardRealtimeChannel=channel.subscribe(status=>{
    if(status==='SUBSCRIBED')setDashboardLiveStatus('live','Live updates on');
    else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED')setDashboardLiveStatus('reconnecting','Reconnecting to live data');
  });
}
function setDashboardRange(days){
  const next=Number(days);if(![7,30,90].includes(next))return;
  dashboardRangeDays=next;
  document.querySelectorAll('.dashboard-range [data-range]').forEach(el=>el.classList.toggle('active',Number(el.dataset.range)===next));
  renderDashboard();
}


/* ---------------- boot ---------------- */
window.addEventListener('DOMContentLoaded', async () => {
  loadAppSettings();
  session = loadSession();
  document.querySelectorAll('[data-target]').forEach(el=>{
    el.addEventListener('click', ()=> showSection(el.dataset.target));
  });
  document.querySelectorAll('#mode-select .chip-opt').forEach(el=>{
    el.addEventListener('click', ()=> setGrowthMode(el.dataset.mode));
  });
  document.querySelectorAll('#g-chart-type .chip-opt').forEach(el=>{
    el.addEventListener('click', ()=> setGrowthChartStyle(el.dataset.chart));
  });
  document.querySelectorAll('#d-chart-type .chip-opt').forEach(el=>{
    el.addEventListener('click', ()=> setDashboardChartType(el.dataset.chart));
  });
  document.querySelectorAll('#d-revcost-type .chip-opt').forEach(el=>{
    el.addEventListener('click', ()=> setRevCostChartType(el.dataset.chart));
  });
  document.querySelectorAll('#ac-mode-select .chip-opt').forEach(el=>{
    el.addEventListener('click', ()=> setAuditorAnalysisMode(el.dataset.mode));
  });

  // Invitation links (?token=..) prefill the Join screen — the invited
  // person never types a token by hand. Prefill only (never auto-submit),
  // and the value is scrubbed from the URL immediately after reading.
  try {
    const url = new URL(window.location.href);
    const tok = (url.searchParams.get('token')||'').trim();
    if(tok){
      showAuthView('invite');
      document.getElementById('join-worker-token').value = tok;
      toastOnLogin('Invitation token filled — complete the form to accept.');
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.pathname + window.location.hash);
    }
  } catch(e){}

  // Section 1 fix: never render protected content from the cached session
  // alone. Revalidate against Supabase Auth + profiles first; the loading
  // veil stays up until validation passes, so neither the sign-in form nor
  // a stale dashboard flashes on refresh.
  try {
    if(session){
      const check = await validateStoredSession();
      if(check.ok){ session = check.session; saveSession(session); await bootApp({ identityVerified: true }); }
      else if(check.reason==='transient'){
        toastOnLogin('Could not reach the server — check your connection and refresh to try again.');
      }
      else if(check.reason==='not-approved'){
        session = null; try{ await sb.auth.signOut(); }catch(e){}
        if(check.role==='auditor') showWaitingRoom('auditor', 'This auditor access is currently suspended. Contact the company admin to reinstate it.');
        else showWaitingRoom(check.role);
      }
      else { session = null; try{ await sb.auth.signOut(); }catch(e){} }
    }
    else {
      // OAuth return (e.g. Google): linked identities boot straight in with
      // the DB role; unlinked ones get onboarding, never a dashboard.
      // Supabase can return the refusal in the query string *or* the fragment,
      // so read both — otherwise the user lands back on the sign-in screen
      // with no explanation and assumes the link is broken.
      try {
        const refusal = oauthErrorFromUrl();
        if(refusal){
          scrubAuthFragment();
          authError(oauthErrorMessage(refusal.code, refusal.description));
          try{ await sb.auth.signOut({ scope: 'local' }); }catch(e){}
          return;
        }
      } catch(e){}
      try { await finishOAuthLogin(); } catch(e){}
    }
  } finally {
    document.getElementById('boot-veil').classList.add('hidden');
  }
});

/** Escapes text before it's inserted into innerHTML, so a product name,
 *  customer name, or note typed by a user can never be interpreted as
 *  HTML/JS. Every place in this file that builds an HTML string from
 *  user-entered data runs it through this first — that's the app's main
 *  defence against stored XSS, since everything here renders client-side. */
function escapeHtml(str){
  return String(str===undefined || str===null ? '' : str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

/** Animates a headline stat counting up (or down) to its new value
 *  instead of just snapping to it — a small, cheap bit of motion (one
 *  short run per render, not continuous) that makes the dashboard feel
 *  alive without touching layout or repainting anything else. Reads
 *  the element's own last-rendered value off a data attribute so it
 *  counts from wherever it actually was, not from zero every time.
 *  Respects prefers-reduced-motion by jumping straight to the target. */
function animateStatNumber(elId, target, format){
  const el = document.getElementById(elId);
  if(!el) return;
  const from = Number(el.dataset.rawValue) || 0;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduceMotion || from===target){ el.textContent = format(target); el.dataset.rawValue = target; return; }
  const duration = 500;
  const start = performance.now();
  function tick(now){
    const p = Math.min(1, (now-start)/duration);
    const eased = 1 - Math.pow(1-p, 3); // ease-out cubic
    const value = from + (target-from)*eased;
    el.textContent = format(value);
    if(p<1) requestAnimationFrame(tick);
    else { el.textContent = format(target); el.dataset.rawValue = target; }
  }
  requestAnimationFrame(tick);
}

function initials(name){
  return (name||'U').split(' ').filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join('');
}

/* ============================================================
   THEME TOGGLE — light/dark mode switch. Persists in localStorage.
   Toggling adds/removes data-theme="light" on <html> and a
   .light class on <body> for gradual transition animation.
   ============================================================ */
function toggleTheme(){
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'light' ? null : 'light';
  if(next) html.setAttribute('data-theme', next);
  else html.removeAttribute('data-theme');
  document.body.classList.toggle('light', next === 'light');
  localStorage.setItem('chiitech-theme', next || 'dark');
}
// restore saved preference on page load
(function(){
  // older builds could store the string "null"; treat anything but light as dark
  if(localStorage.getItem('chiitech-theme') === 'light'){
    document.documentElement.setAttribute('data-theme', 'light');
    document.body.classList.add('light');
  }
})();

async function bootApp(opts){
  navStack = [];
  currentSection = null;
  veilOn();
  // Defensive gate: session.role was rebuilt from the profiles table by the
  // caller (boot validation or fresh login). An unknown role renders nothing.
  if(!session || !['super_admin','company_admin','worker','auditor'].includes(session.role)){ logout(); return; }
  // A chat transcript belongs only to the identity and workspace that created it.
  // Clear it whenever a different account, role, or company enters this app.
  const aiIdentity = [session.email,session.companyId||'',session.role].map(x=>String(x||'').trim().toLowerCase()).join('|');
  if(typeof resetAIConversation==='function' && aiHistoryIdentity!==aiIdentity) resetAIConversation(aiIdentity);
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');

  if(session.role==='super_admin'){
    // Forensic fix: never render the console on a cached role alone.
    // Callers that just rebuilt this session from the profiles table in the
    // same flow (a fresh sign-in, or the boot revalidation in the
    // DOMContentLoaded handler) pass { identityVerified: true } — the
    // identity is already live, and asking for it a second time only adds
    // two more round trips to a sign-in people are timing in seconds.
    // Every other caller gets the full re-resolution below.
    if(!(opts && opts.identityVerified)){
      const live = await buildSessionFromProfile();
      if(!live || live==='deleted' || live.role!=='super_admin' || live.email!==session.email){
        session = null; clearSession();
        try{ await sb.auth.signOut(); }catch(e){}
        document.getElementById('app').classList.add('hidden');
        document.getElementById('login-screen').classList.remove('hidden');
        authError('This console needs the reserved Super Admin sign-in. ' +
          (live && live.email ? `You are signed in as ${live.email} (${live.role}).` : 'Your session could not be verified.') +
          ' Sign out fully and sign back in with the reserved account.');
        return;
      }
      session = live;
    }
    saveSession(session);
    platform = await loadPlatform();
    document.querySelectorAll('.nav-link, .mobile-nav .nav-item').forEach(el=>el.classList.add('hidden'));
    document.querySelector('[data-nav="sa-advanced-features"]')?.classList.remove('hidden');
    document.getElementById('imp-banner').classList.add('hidden');
    document.getElementById('auditor-banner').classList.add('hidden');
    document.getElementById('sidebar-sub').textContent = 'Platform console';
    document.getElementById('sidebar-plan').textContent = 'Platform owner';
    document.getElementById('delete-account-link').classList.add('hidden');
    await renderSuperAdmin();
    showSection('superadmin');
    return;
  }

  if(session.role==='auditor'){
    // Single boot path for auditors (first login AND reload both land
    // here): the dedicated direct boot. No duplicated logic.
    await bootAuditorDirect();
    return;
  }

/** Visible step-by-step trace for auditor boot: if anything ever stalls,
 *  the last shown step names exactly where. Cleared on success.
 *  (Retired from active use — boot is now direct — kept as a no-op so any
 *  older cached page calling it cannot crash.) */
function auditorBootTrace(msg){ return; }

  document.getElementById('delete-account-link').classList.remove('hidden');
  stopDashboardRealtime();
  state = await loadBusiness(session.companyId);
  if(session.role==='company_admin') startDashboardRealtime(session.companyId);
  const company = currentCompany();
  document.getElementById('sidebar-sub').textContent = company ? company.name : 'Business console';
  document.getElementById('sidebar-plan').textContent = (company ? company.plan : 'Founding') + ' plan';
  document.getElementById('d-avatar').textContent = initials(session.name);
  document.getElementById('d-role-chip').textContent = session.role==='worker'
    ? 'Worker — ' + session.departments.map(d=>deptLabel(d)).join(', ')
    : (company ? company.plan+' plan' : 'Admin');
  document.getElementById('d-greeting').textContent = 'Hi, ' + (session.name||'there');

  const banner = document.getElementById('imp-banner');
  document.getElementById('auditor-banner').classList.add('hidden');
  banner.classList.add('hidden');

  populateSelects();
  applyAccessControl();
  setupCollapsibleLists();
  makeDivCollapsible('audit-log');

  const order = ['dashboard','sales','products','customers','orders','expenses','tax','audit','growth','ai','team','billing','auditoraccess'];
  if(session.role!=='super_admin' && billingLocked()){
    if(session.role!=='company_admin'){
      await sb.auth.signOut(); clearSession(); session = null;
      veilOff();
      toastOnLogin('This company\u2019s subscription is inactive — ask your admin to settle billing.');
      return;
    }
    showSection('billing', true);
    toast('Subscription inactive — settle billing to unlock the app.', 5000);
    return;
  }
  const firstAllowed = order.find(name=>{
    const dept = SECTION_ACCESS[name];
    if(dept===null) return true;
    if(dept==='admin') return session.role==='company_admin';
    return canAccess(dept);
  });
  if(!firstAllowed){
    veilOff();
    toast(session.role==='worker' ? 'No sections assigned yet — ask your admin to assign your access.' : 'Nothing to show.');
    return;
  }
  showSection(firstAllowed || 'dashboard');
}

function deptLabel(id){
  const d = DEPARTMENTS.find(x=>x.id===id);
  return d ? d.label : id;
}

/** Loading veil: shown while a new account's data loads so the previous
 *  account's rendered page can never flash through on switch. */
function veilOn(){ try{ document.getElementById('boot-veil').classList.remove('hidden'); }catch(e){} }
function veilOff(){ try{ document.getElementById('boot-veil').classList.add('hidden'); }catch(e){} }


/** Every section render runs through here so a failure names its section
 *  instead of silently leaving a blank page. */
function safeRender(name, fn){
  try { fn(); }
  catch(e){ console.error('render:'+name, e); toast(`${name} could not display (${e.message||'error'}) — tell support those exact words.`, 5000); }
}

function renderAll(){
  if(session.role==='super_admin'){ safeRender('Platform console', renderSuperAdmin); return; }
  if(session.role==='auditor'){ safeRender('Auditor Command Center', renderAuditorCommandCenter); return; }
  safeRender('Dashboard', renderDashboard);
  safeRender('Sales', renderSales);
  safeRender('Products', renderProducts);
  safeRender('Customers', renderCustomers);
  safeRender('Orders', renderOrders);
  safeRender('Expenses', renderExpenses);
  safeRender('Tax analysis', renderTax);
  safeRender('Audit trail', renderAudit);
  safeRender('Growth engine', renderGrowth);
  safeRender('Advanced Features', renderAdvancedFeatures);
  safeRender('Billing', renderBilling);
  if(session.role==='company_admin'){ safeRender('Team', renderTeam); safeRender('Auditor access', renderAuditorAccess); }
}

/** Render only the visible section — navigation stays instant no matter
 *  how large the books grow. Mutations re-render only the visible
 *  section; every section refreshes when navigated to. */
function renderSection(name){
  if(!session) return;
  try {
    if(session.role==='super_admin'){
      if(name==='sa-advanced-features'){ safeRender('Platform Advanced Features', renderSuperAdminAdvancedFeatures); return; }
      safeRender('Platform console', renderSuperAdmin); return;
    }
    if(!state) return;
    if(session.role==='auditor'){ safeRender('Auditor Command Center', renderAuditorCommandCenter); return; }
    if(name==='dashboard') safeRender('Dashboard', renderDashboard);
    else if(name==='sales') safeRender('Sales', renderSales);
    else if(name==='products') safeRender('Products', renderProducts);
    else if(name==='customers') safeRender('Customers', renderCustomers);
    else if(name==='orders') safeRender('Orders', renderOrders);
    else if(name==='expenses') safeRender('Expenses', renderExpenses);
    else if(name==='tax') safeRender('Tax analysis', renderTax);
    else if(name==='audit') safeRender('Audit trail', renderAudit);
    else if(name==='growth') safeRender('Growth engine', renderGrowth);
    else if(name==='billing') safeRender('Billing', renderBilling);
    else if(name==='team'||name==='auditoraccess'){ if(session.role==='company_admin'){ safeRender('Team', renderTeam); safeRender('Auditor access', renderAuditorAccess); } }
    else if(name==='imports'){ /* Imports section is static (file input + review UI) — nothing to re-render; data sections refresh on navigation. */ }
    else if(name==='advanced-features') safeRender('Advanced Features', renderAdvancedFeatures);
  } catch(e){ console.error('renderSection:'+name, e); }
}

/* Advanced Features — runs all three engines on real company data and
   renders their outputs into the three subsections. */
function renderAdvancedFeatures(){
  safeRender('Business Discovery', renderDiscovery);
  safeRender('Business Intelligence', renderBI);
  safeRender('Growth Strategy', renderGrowthStrategy);
}

/* Super Admin Advanced Features — platform-level view only.
   Uses platform_overview aggregates, never another company's private rows. */
function renderSuperAdminAdvancedFeatures(){
  const companies = (platform && platform.companies) || [];
  const salesByCompany = (platform && platform.salesByCompany) || {};
  // ponytail: one aggregate sale per company (platform_overview has no line items);
  // per-company transaction reads would require impersonation and are forbidden.
  const customers = companies.map(c=>({ id:c.id, name:c.name, totalSpent:Number(salesByCompany[c.id]||0), visits:0, tier:c.plan }));
  const sales = companies.filter(c=>Number(salesByCompany[c.id]||0)>0).map(c=>({
    id:c.id, time:c.createdAt, total:Number(salesByCompany[c.id]||0),
    subtotal:Number(salesByCompany[c.id]||0), cost:null, customerId:c.id, customerName:c.name, items:[]
  }));
  const input = { products:[], customers, sales, expenses:[] };
  const disc = discoverBusiness(input);
  const bi = biEngine(input);
  const gs = growthStrategyEngine({ discovery:disc, bi, goals:[], constraints:{}, resources:{}, context:'ChiiTech platform aggregate view' });

  const note = '<div class="section-explainer"><b>Data scope:</b> aggregate platform_overview only — ' +
    companies.length + ' registered companies, ' + sales.length + ' with recorded sales totals. ' +
    'No company transaction, product, customer or expense records are accessed.</div>';

  const list = (arr) => arr && arr.length ? '<ul>' + arr.map(x=>'<li>'+escapeHtml(String(x))+'</li>').join('') + '</ul>' : '<p class="text-muted">None identified from available platform data.</p>';

  const d = disc.verified;
  document.getElementById('sa-disc-container').innerHTML = note +
    '<div class="af-engine-block"><div class="section-header"><h2>Platform Profile</h2></div>' +
    '<div class="stat"><div class="label">Industry classification</div><div class="value">'+escapeHtml(d.industry.primary)+'</div><div class="stat-foot">'+escapeHtml(d.industry.evidence)+'</div></div>' +
    '<div class="stat"><div class="label">Business model</div><div class="value">'+escapeHtml(d.businessModel.primaryModel)+'</div><div class="stat-foot">Confidence: '+Math.round((d.businessModel.confidence||0)*100)+'%</div></div>' +
    '<div class="stat"><div class="label">Registered companies</div><div class="value">'+companies.length+'</div><div class="stat-foot">Platform tenants</div></div>' +
    '<div class="stat"><div class="label">Customer concentration</div><div class="value">'+escapeHtml(d.customerConcentration.concentration)+'</div><div class="stat-foot">HHI: '+Number(d.customerConcentration.herfindalIndex||0).toFixed(4)+'</div></div>' +
    '<h3>Strengths</h3>' + list(d.strengths) +
    '<h3>Weaknesses</h3>' + list(d.weaknesses) + '</div>';

  const fin = bi.verified.financial, cust = bi.verified.customer, risk = bi.verified.risk;
  document.getElementById('sa-bi-container').innerHTML = note +
    '<div class="af-engine-block"><div class="section-header"><h2>Aggregate Platform Intelligence</h2></div>' +
    '<div class="stat"><div class="label">Total recorded sales (all companies)</div><div class="value">₦'+Number(fin.revenue||0).toLocaleString('en-NG')+'</div><div class="stat-foot">Sum of platform_overview sales_by_company</div></div>' +
    '<div class="stat"><div class="label">Companies with sales</div><div class="value">'+sales.length+'</div><div class="stat-foot">Of '+companies.length+' registered</div></div>' +
    '<div class="stat"><div class="label">Average per company</div><div class="value">₦'+Number(fin.averageTransactionValue||0).toLocaleString('en-NG')+'</div><div class="stat-foot">Recorded sales / companies with sales</div></div>' +
    '<div class="stat"><div class="label">Company sales concentration</div><div class="value">'+escapeHtml(risk.revenueConcentration.concentration)+'</div><div class="stat-foot">HHI: '+Number(risk.revenueConcentration.herfindalIndex||0).toFixed(4)+'</div></div>' +
    '<div class="stat"><div class="label">Data gaps</div><div class="value">'+(fin.gaps.concat(cust.gaps).map(escapeHtml).join(', ')||'None')+'</div><div class="stat-foot">Company-level products, customers and expenses unavailable under RLS</div></div></div>';

  const gsHtml = note +
    '<div class="af-engine-block"><div class="section-header"><h2>Platform Growth Strategy</h2></div>' +
    '<h3>Situation</h3>' + list(gs.situation.strengths.concat(gs.situation.weaknesses)) +
    '<h3>Identified problems</h3>' + list(Object.values(gs.problems).flat()) +
    '<h3>Established opportunities</h3>' + list(gs.opportunities.establishedOpportunities.map(o=>o.title+': '+o.evidence)) +
    '<h3>Hypotheses requiring research</h3>' + list(gs.opportunities.hypotheses.map(o=>o.title+': '+o.evidence)) +
    '<h3>Prioritised recommendations</h3>' + (gs.prioritisedStrategies.length
      ? '<ol>'+gs.prioritisedStrategies.map(s=>'<li>'+escapeHtml(s.title)+' — '+escapeHtml(s.priorityExplanation)+'</li>').join('')+'</ol>'
      : '<p class="text-muted">No established strategies from aggregate platform data; see hypotheses above.</p>') +
    '<h3>Recommended specialist agents</h3>' + list(gs.agentRecommendations.map(a=>a.agent+': '+a.whyRecommended)) +
    '<h3>Monitoring</h3><p class="text-muted">'+escapeHtml(gs.monitoring.strategyReassessment.schedule)+'; reassess when new platform data is available.</p></div>';
  document.getElementById('sa-gs-container').innerHTML = gsHtml;
}

function showSection(name, fromBack){
  if(name!=='auditor-preview') auditorPreview = false;
  // Auditors are exempt from the paywall: their access is admin-approved
  // (waiting room + approval), not subscription-gated. Without this the
  // auditor boot looped: sign-in → bootApp → showSection → billing.
  if(session && session.role==='auditor' && name==='auditor'){
    if(!fromBack && currentSection && currentSection!==name){ navStack.push(currentSection); }
    currentSection = name;
    document.getElementById('back-btn').classList.toggle('hidden', navStack.length===0);
    document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
    const sec = document.getElementById('sec-'+name);
    if(sec) sec.classList.add('active');
    document.querySelectorAll('.nav-link, .mobile-nav .nav-item').forEach(el=>{
      el.classList.toggle('active', el.dataset.target === name);
    });
    toggleMobileMenu(false);
    // Do NOT call renderAll() here — bootApp already rendered the Command
    // Center. renderAll() would render every section for an auditor.
    veilOff();
    return;
  }
  // Paywall: inactive subscriptions see Billing only (admin) — workers are
  // stopped at boot with an explanatory message instead.
  if(session && billingLocked() && name!=='billing'){
    toast('Subscription inactive — settle billing to unlock the app.', 4000);
    name = 'billing';
  }
  // Route guards: admin and platform sections are never reachable by the
  // wrong role, even via console calls or stale nav state.
  if(session){
    if((name==='superadmin'||name==='sa-advanced-features') && session.role!=='super_admin'){ toast('Platform console is for the site owner only.'); return; }
    if((name==='dashboard'||name==='team'||name==='billing'||name==='auditoraccess'||name==='imports') && session.role!=='company_admin'){ toast(name==='dashboard'?'The dashboard is for the company admin.':'Only the company admin can open that section.'); return; }
    if(name==='auditor' && session.role!=='auditor'){ toast('The Auditor Command Center is for approved auditors — see Auditor access instead.'); return; }
  }
  if(!fromBack && currentSection && currentSection!==name){ navStack.push(currentSection); }
  currentSection = name;
  document.getElementById('back-btn').classList.toggle('hidden', navStack.length===0);
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  const sec = document.getElementById('sec-'+name);
  if(sec) sec.classList.add('active');
  document.querySelectorAll('.nav-link, .mobile-nav .nav-item').forEach(el=>{
    el.classList.toggle('active', el.dataset.target === name);
  });
  toggleMobileMenu(false);
  if(state) renderSection(name);
  veilOff();
}

/** Returns to whichever section was open before the current one —
 *  a real "previous page" button, not just a shortcut back to Home. */
function goBack(){
  if(!navStack.length) return;
  const prev = navStack.pop();
  showSection(prev, true);
  document.getElementById('back-btn').classList.toggle('hidden', navStack.length===0);
}

/** Logo tap → home page for the signed-in role. */
function goHome(){
  if(!session) return;
  if(session.role==='super_admin'){ showSection('superadmin'); return; }
  if(session.role==='auditor'){ showSection('auditor'); return; }
  if(session.role==='company_admin'){ showSection('dashboard'); toggleMobileMenu(false); return; }
  const order = ['dashboard','sales','products','customers','orders','expenses','tax','audit','growth','bi','advanced-features','ai'];
  const first = order.find(name=>{
    const dept = SECTION_ACCESS[name];
    if(dept===null) return true;
    if(dept==='admin') return false;
    return canAccess(dept);
  });
  if(first) showSection(first);
  toggleMobileMenu(false);
}

function toggleMobileMenu(force){
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const open = typeof force==='boolean' ? force : !sidebar.classList.contains('mobile-open');
  sidebar.classList.toggle('mobile-open', open);
  backdrop.classList.toggle('show', open);
  if(open) toggleSettingsPanel(false);
}

function toggleSettingsPanel(force){
  const panel = document.getElementById('settings-panel');
  if(!panel) return;
  const open = typeof force==='boolean' ? force : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !open);
  document.querySelectorAll('#settings-toggle-btn, #settings-toggle-btn-desktop').forEach(btn=>{
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  if(open){
    loadAppSettings();
    const label = document.getElementById('settings-account-label');
    if(label){
      const who = (typeof session!=='undefined' && session && session.email) ? session.email : 'Account settings';
      label.textContent = who;
    }
  }
}

const I18N = {
  en: { settings:'Settings', account_settings:'Account settings', language:'Language', country:'Country', sign_out:'Sign out',
    dashboard:'Dashboard', sales:'Sales', products:'Products', customers:'Customers', orders:'Orders', expenses:'Expenses',
    tax_analysis:'Tax analysis', audit_trail:'Audit trail', growth_engine:'Growth engine', advanced_features:'Advanced Features',
    ai_assistant:'AI assistant', team:'Team', billing:'Billing', auditor_access:'Auditor access', imports:'Imports', super_admin:'Super admin',
    sign_in:'Sign in', create_account:'Create account', forgot_password:'Forgot password?', continue_google:'Continue with Google',
    email:'Email', password:'Password', company_name:'Company name', your_name:'Your name',
    home:'Home', audit:'Audit', growth:'Growth', features:'Features', ai:'AI',
    save:'Save', cancel:'Cancel', close:'Close', search:'Search', loading:'Loading...',
    welcome:'Welcome back', overview:'Overview', settings_saved:'Settings saved', sign_in_workspace:'Sign in to your workspace' },
  fr: { settings:'Paramètres', account_settings:'Paramètres du compte', language:'Langue', country:'Pays', sign_out:'Se déconnecter',
    dashboard:'Tableau de bord', sales:'Ventes', products:'Produits', customers:'Clients', orders:'Commandes', expenses:'Dépenses',
    tax_analysis:'Analyse fiscale', audit_trail:"Piste d'audit", growth_engine:'Moteur de croissance', advanced_features:'Fonctionnalités avancées',
    ai_assistant:'Assistant IA', team:'Équipe', billing:'Facturation', auditor_access:'Accès auditeur', imports:'Importations', super_admin:'Super admin',
    sign_in:'Se connecter', create_account:'Créer un compte', forgot_password:'Mot de passe oublié ?', continue_google:'Continuer avec Google',
    email:'E-mail', password:'Mot de passe', company_name:"Nom de l'entreprise", your_name:'Votre nom',
    home:'Accueil', audit:'Audit', growth:'Croissance', features:'Fonctions', ai:'IA',
    save:'Enregistrer', cancel:'Annuler', close:'Fermer', search:'Rechercher', loading:'Chargement...',
    welcome:'Bon retour', overview:'Aperçu', settings_saved:'Paramètres enregistrés', sign_in_workspace:'Connectez-vous à votre espace' },
  es: { settings:'Configuración', account_settings:'Configuración de la cuenta', language:'Idioma', country:'País', sign_out:'Cerrar sesión',
    dashboard:'Panel', sales:'Ventas', products:'Productos', customers:'Clientes', orders:'Pedidos', expenses:'Gastos',
    tax_analysis:'Análisis fiscal', audit_trail:'Registro de auditoría', growth_engine:'Motor de crecimiento', advanced_features:'Funciones avanzadas',
    ai_assistant:'Asistente IA', team:'Equipo', billing:'Facturación', auditor_access:'Acceso de auditor', imports:'Importaciones', super_admin:'Super admin',
    sign_in:'Iniciar sesión', create_account:'Crear cuenta', forgot_password:'¿Olvidaste tu contraseña?', continue_google:'Continuar con Google',
    email:'Correo electrónico', password:'Contraseña', company_name:'Nombre de la empresa', your_name:'Tu nombre',
    home:'Inicio', audit:'Auditoría', growth:'Crecimiento', features:'Funciones', ai:'IA',
    save:'Guardar', cancel:'Cancelar', close:'Cerrar', search:'Buscar', loading:'Cargando...',
    welcome:'Bienvenido de nuevo', overview:'Resumen', settings_saved:'Configuración guardada', sign_in_workspace:'Inicia sesión en tu espacio' },
  pt: { settings:'Configurações', account_settings:'Configurações da conta', language:'Idioma', country:'País', sign_out:'Sair',
    dashboard:'Painel', sales:'Vendas', products:'Produtos', customers:'Clientes', orders:'Pedidos', expenses:'Despesas',
    tax_analysis:'Análise fiscal', audit_trail:'Trilha de auditoria', growth_engine:'Motor de crescimento', advanced_features:'Recursos avançados',
    ai_assistant:'Assistente de IA', team:'Equipe', billing:'Cobrança', auditor_access:'Acesso do auditor', imports:'Importações', super_admin:'Super admin',
    sign_in:'Entrar', create_account:'Criar conta', forgot_password:'Esqueceu a senha?', continue_google:'Continuar com Google',
    email:'E-mail', password:'Senha', company_name:'Nome da empresa', your_name:'Seu nome',
    home:'Início', audit:'Auditoria', growth:'Crescimento', features:'Recursos', ai:'IA',
    save:'Salvar', cancel:'Cancelar', close:'Fechar', search:'Pesquisar', loading:'Carregando...',
    welcome:'Bem-vindo de volta', overview:'Visão geral', settings_saved:'Configurações salvas', sign_in_workspace:'Entre no seu espaço de trabalho' },
  ar: { settings:'الإعدادات', account_settings:'إعدادات الحساب', language:'اللغة', country:'البلد', sign_out:'تسجيل الخروج',
    dashboard:'لوحة التحكم', sales:'المبيعات', products:'المنتجات', customers:'العملاء', orders:'الطلبات', expenses:'المصروفات',
    tax_analysis:'التحليل الضريبي', audit_trail:'سجل التدقيق', growth_engine:'محرك النمو', advanced_features:'ميزات متقدمة',
    ai_assistant:'مساعد الذكاء الاصطناعي', team:'الفريق', billing:'الفوترة', auditor_access:'وصول المدقق', imports:'الاستيراد', super_admin:'المشرف الأعلى',
    sign_in:'تسجيل الدخول', create_account:'إنشاء حساب', forgot_password:'هل نسيت كلمة المرور؟', continue_google:'المتابعة باستخدام Google',
    email:'البريد الإلكتروني', password:'كلمة المرور', company_name:'اسم الشركة', your_name:'اسمك',
    home:'الرئيسية', audit:'التدقيق', growth:'النمو', features:'الميزات', ai:'الذكاء',
    save:'حفظ', cancel:'إلغاء', close:'إغلاق', search:'بحث', loading:'جار التحميل...',
    welcome:'مرحبًا بعودتك', overview:'نظرة عامة', settings_saved:'تم حفظ الإعدادات', sign_in_workspace:'سجّل الدخول إلى مساحة العمل' }
};

function t(key){
  const lang = (document.documentElement.lang || 'en').toLowerCase();
  return (I18N[lang] && I18N[lang][key]) || (I18N.en && I18N.en[key]) || key;
}

function applyLanguage(lang){
  const l = I18N[lang] ? lang : 'en';
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  document.body.classList.toggle('rtl', l === 'ar');
  document.querySelectorAll('[data-i18n]').forEach(el=>{
    const k = el.getAttribute('data-i18n');
    const val = (I18N[l] && I18N[l][k]) || (I18N.en && I18N.en[k]);
    if(!val) return;
    const attr = el.getAttribute('data-i18n-attr');
    if(attr){ el.setAttribute(attr, val); return; }
    if(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'){
      if(el.hasAttribute('placeholder')) el.placeholder = val;
    } else {
      const icon = el.querySelector('.nav-icon');
      if(icon){
        // keep icon, replace trailing text
        let replaced = false;
        for(let i = el.childNodes.length - 1; i >= 0; i--){
          const n = el.childNodes[i];
          if(n.nodeType === Node.TEXT_NODE && n.textContent.trim()){
            n.textContent = ' ' + val;
            replaced = true; break;
          }
        }
        if(!replaced) el.appendChild(document.createTextNode(' ' + val));
      } else if(el.children.length === 0){
        el.textContent = val;
      } else {
        // element has children (like button with icon + text) - replace last text node
        const textNodes = [...el.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE && n.textContent.trim());
        if(textNodes.length) textNodes[textNodes.length-1].textContent = ' ' + val;
        else el.appendChild(document.createTextNode(' ' + val));
      }
    }
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el=>{
    const k = el.getAttribute('data-i18n-placeholder');
    const val = (I18N[l] && I18N[l][k]) || (I18N.en && I18N.en[k]);
    if(val) el.setAttribute('placeholder', val);
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el=>{
    const k = el.getAttribute('data-i18n-title');
    const val = (I18N[l] && I18N[l][k]) || (I18N.en && I18N.en[k]);
    if(val) el.setAttribute('title', val);
  });
}

function saveAppSetting(key, value){
  try{
    const raw = localStorage.getItem('chiitech_app_settings');
    const settings = raw ? JSON.parse(raw) : {};
    settings[key] = value;
    localStorage.setItem('chiitech_app_settings', JSON.stringify(settings));
  }catch(_){}
  if(key==='language'){
    applyLanguage(value || 'en');
    showToast((I18N[value] && I18N[value].settings_saved) || I18N.en.settings_saved, 'success');
  }
}

function loadAppSettings(){
  let settings = {};
  try{ settings = JSON.parse(localStorage.getItem('chiitech_app_settings') || '{}') || {}; }catch(_){}
  const lang = document.getElementById('setting-language');
  const country = document.getElementById('setting-country');
  if(lang) lang.value = settings.language || 'en';
  if(country) country.value = settings.country || 'NG';
  applyLanguage(settings.language || 'en');
}

document.addEventListener('click', (e)=>{
  const panel = document.getElementById('settings-panel');
  if(!panel || panel.classList.contains('hidden')) return;
  if(panel.contains(e.target)) return;
  if(e.target.closest('#settings-toggle-btn') || e.target.closest('#settings-toggle-btn-desktop')) return;
  toggleSettingsPanel(false);
});

/* Retired: section explainers now always show in full (owner decision).
   Kept as a no-op so older cached pages calling it cannot crash. */
function makeExplainersCollapsible(){ return; }

/** Generic "Show more / Show less" for long tables: collapses a list
 *  into a fixed-height, scrollable box, with a button to expand it to
 *  full length. Call once per list right after its HTML exists. */
/** Wraps a table's <tbody id="tbodyId"> ancestor <table> in a collapsible,
 *  scrollable box with a "Show more / Show less" button — done here at
 *  runtime with real DOM methods (not text/HTML string surgery) so it
 *  can never corrupt the page's markup the way editing raw HTML can.
 *  Safe to call multiple times; it only wraps a table once. */
function makeListCollapsible(tbodyId){
  const tbody = document.getElementById(tbodyId);
  if(!tbody) return;
  const table = tbody.closest('table');
  if(!table || table.parentElement.classList.contains('list-wrap')) return; // already wrapped

  const wrap = document.createElement('div');
  wrap.className = 'list-wrap';
  wrap.id = tbodyId + '-wrap';
  table.parentNode.insertBefore(wrap, table);
  wrap.appendChild(table);

  const row = document.createElement('div');
  row.className = 'show-more-row';
  const btn = document.createElement('button');
  btn.className = 'btn btn-sm';
  btn.textContent = 'Show more';
  btn.onclick = ()=> toggleListWrap(wrap.id, btn);
  row.appendChild(btn);
  wrap.parentNode.insertBefore(row, wrap.nextSibling);
}

/** Called once after the app's HTML exists, to make every long list
 *  scrollable-and-collapsible instead of stretching the page forever. */
/** Same idea as makeListCollapsible() but for a plain <div> list (like
 *  the audit log) instead of a <table>. */
function makeDivCollapsible(innerId){
  const inner = document.getElementById(innerId);
  if(!inner || inner.parentElement.classList.contains('list-wrap')) return;
  const wrap = document.createElement('div');
  wrap.className = 'list-wrap';
  wrap.id = innerId + '-wrap';
  inner.parentNode.insertBefore(wrap, inner);
  wrap.appendChild(inner);

  const row = document.createElement('div');
  row.className = 'show-more-row';
  const btn = document.createElement('button');
  btn.className = 'btn btn-sm';
  btn.textContent = 'Show more';
  btn.onclick = ()=> toggleListWrap(wrap.id, btn);
  row.appendChild(btn);
  wrap.parentNode.insertBefore(row, wrap.nextSibling);
}

function setupCollapsibleLists(){
  ['sales-table','products-table','customers-table','orders-table','expenses-table',
   'team-table','tax-sales-table','tax-expenses-table','g-churn-table'].forEach(makeListCollapsible);
}

function toggleListWrap(wrapId, btn){
  const el = document.getElementById(wrapId);
  const expanded = el.classList.toggle('expanded');
  btn.textContent = expanded ? 'Show less' : 'Show more';
}

function toast(msg, duration){
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>t.classList.remove('show'), duration||2400);
}

function fmtN(n){ return '\u20A6' + Math.round(n||0).toLocaleString('en-NG'); }
/** Every table's primary key in Supabase is a uuid, so new rows get a
 *  real UUID from the moment they're created in the browser — the same
 *  id is used for the insert once data.js's sync runs. That's what lets
 *  every add/edit/delete function below keep working completely
 *  unchanged against a real database: they never see the difference. */
function nextId(prefix){ return crypto.randomUUID(); }
function whoAmI(){ return session.name || session.email; }

/* ================= AUDIT ENGINE ================= */
function simpleHash(str){
  let h = 5381;
  for(let i=0;i<str.length;i++){ h = ((h*33) ^ str.charCodeAt(i)) >>> 0; }
  return h.toString(16).padStart(8,'0');
}
function addAuditLog(action, details){
  const prevHash = state.auditLog.length ? state.auditLog[state.auditLog.length-1].hash : '00000000';
  const time = Date.now();
  const payload = JSON.stringify({action, details, time, prevHash});
  const hash = simpleHash(payload);
  state.auditLog.push({ id: nextId('log'), time, action, details, prevHash, hash, user: whoAmI() });
  saveState();
}
function saveState(){ saveBusiness(session.companyId, state); }

function flagExpense(amount, category){
  const sameCategory = state.expenses.filter(e=>e.category===category).map(e=>e.amount);
  const avg = sameCategory.length ? sameCategory.reduce((a,b)=>a+b,0)/sameCategory.length : amount;
  const isRound = amount % 10000 === 0 && amount >= 10000;
  const isOutlier = sameCategory.length >= 3 && amount > avg*3;
  if(isOutlier) return {flag:true, reason:`3x+ above your average ${category} expense (${fmtN(avg)})`};
  if(isRound) return {flag:true, reason:'suspiciously round figure'};
  return {flag:false, reason:null};
}

function rootCauseFor(expense){
  const advice = {
    'Transport': 'Compare delivery routes and fuel receipts; consider bulk fuel purchase or a fixed dispatch-rider rate to cap this cost.',
    'Rent': 'Confirm this matches your lease agreement exactly; check for any double-billing or renegotiate at renewal.',
    'Utilities': 'Check meter readings against the bill and review which appliances run outside business hours.',
    'Restock / supplies': 'Compare this supplier\u2019s price against at least one alternative before the next order; ask for a bulk discount.',
    'Staff': 'Review overtime hours and confirm this matches agreed pay — recurring spikes often mean understaffing at peak hours.',
    'Marketing': 'Check which channel this spend went to and whether it produced trackable orders in your Orders page.',
  };
  return advice[expense.category] || 'Ask for the original receipt and confirm the amount with whoever approved it before closing this out.';
}

/* ---------------- Products ---------------- */
function addProduct(){
  const name = document.getElementById('p-name').value.trim();
  const category = document.getElementById('p-category').value.trim() || 'General';
  const cost = Number(document.getElementById('p-cost').value)||0;
  const price = Number(document.getElementById('p-price').value)||0;
  const stock = Number(document.getElementById('p-stock').value)||0;
  const reorder = Number(document.getElementById('p-reorder').value)||0;
  if(!name){ toast('Enter a product name first'); return; }

  state.products.push({ id: nextId('p'), name, category, cost, price, stock, reorder, updatedBy: whoAmI() });
  addAuditLog('product.create', `Added "${name}" — opening stock ${stock} @ ${fmtN(price)}`);
  ['p-name','p-category'].forEach(id=>document.getElementById(id).value='');
  ['p-cost','p-price','p-stock'].forEach(id=>document.getElementById(id).value=0);
  document.getElementById('p-reorder').value=5;
  populateSelects();
  renderSection(currentSection);
  toast('Product added');
}

function editProductPrice(id){
  const p = state.products.find(x=>x.id===id);
  if(!p) return;
  const newPrice = prompt(`New selling price for "${p.name}" (currently ${fmtN(p.price)}):`, p.price);
  if(newPrice===null) return;
  const val = Number(newPrice);
  if(isNaN(val) || val<0){ toast('Enter a valid number'); return; }
  const old = p.price;
  p.price = val;
  p.updatedBy = whoAmI();
  addAuditLog('product.price_change', `Changed "${p.name}" price from ${fmtN(old)} to ${fmtN(val)}`);
  renderSection(currentSection);
  toast('Price updated');
}

function renderProducts(){
  const tbody = document.getElementById('products-table');
  tbody.innerHTML = state.products.map(p=>{
    const margin = p.price>0 ? Math.round((p.price-p.cost)/p.price*100) : 0;
    const low = p.stock <= p.reorder;
    return `<tr>
      <td>${escapeHtml(p.name)}</td><td>${escapeHtml(p.category)}</td><td>${fmtN(p.cost)}</td>
      <td>${fmtN(p.price)} <button class="icon-btn" title="Edit price" aria-label="Edit price for ${escapeHtml(p.name)}" onclick="editProductPrice('${p.id}')"><i class="ti ti-pencil" aria-hidden="true"></i></button></td>
      <td>${margin}%</td><td>${p.stock}</td>
      <td>${low ? '<span class="badge badge-danger">Reorder</span>' : '<span class="badge badge-ok">Healthy</span>'}</td>
      <td class="text-muted">${escapeHtml(p.updatedBy||'—')}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="text-muted">No products yet.</td></tr>`;
}

/* ---------------- Customers ---------------- */
function addCustomer(){
  const name = document.getElementById('c-name').value.trim();
  const phone = document.getElementById('c-phone').value.trim();
  if(!name){ toast('Enter a customer name first'); return; }
  state.customers.push({ id: nextId('c'), name, phone, totalSpent:0, balanceDue:0, lastPurchase:null, visits:0, tier:'New' });
  addAuditLog('customer.create', `Added customer "${name}"`);
  document.getElementById('c-name').value=''; document.getElementById('c-phone').value='';
  populateSelects();
  renderSection(currentSection);
  toast('Customer added');
}

function customerTier(c, now){
  if(!c.lastPurchase) return 'New';
  const days = (now-c.lastPurchase)/86400000;
  if(days>14) return 'AtRisk';
  if(c.totalSpent>=50000) return 'VIP';
  return 'Regular';
}

function renderCustomers(){
  const now = Date.now();
  const counts = {VIP:0, Regular:0, New:0, AtRisk:0};
  const tbody = document.getElementById('customers-table');
  tbody.innerHTML = state.customers.map(c=>{
    const tier = customerTier(c, now);
    counts[tier]++;
    const days = c.lastPurchase ? Math.floor((now-c.lastPurchase)/86400000) : null;
    const tierText = tier==='AtRisk' ? 'At risk' : tier;
    return `<tr>
      <td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.phone||'—')}</td>
      <td><span class="tier-badge tier-${tier}">${tierText}</span></td>
      <td>${fmtN(c.totalSpent)}</td>
      <td>${c.balanceDue>0 ? '<span class="badge badge-warn">'+fmtN(c.balanceDue)+'</span>' : '—'}</td>
      <td>${days===null?'—':days+'d ago'}</td>
      <td>${c.visits||0}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="7" class="text-muted">No customers yet.</td></tr>`;

  document.getElementById('cu-vip').textContent = counts.VIP;
  document.getElementById('cu-regular').textContent = counts.Regular;
  document.getElementById('cu-new').textContent = counts.New;
  document.getElementById('cu-risk').textContent = counts.AtRisk;
}

/* ---------------- Orders (non-visitors) ---------------- */
function addOrder(){
  const channel = document.getElementById('o-channel').value;
  const customerName = document.getElementById('o-customer').value.trim();
  const items = document.getElementById('o-items').value.trim();
  const total = Number(document.getElementById('o-total').value)||0;
  const notes = document.getElementById('o-notes').value.trim();
  if(!customerName || !items){ toast('Enter customer and items'); return; }

  state.orders.push({ id: nextId('o'), channel, customerName, items, total, status:'Pending', placedAt: Date.now(), notes });
  addAuditLog('order.create', `${channel} order from ${customerName}: ${items} = ${fmtN(total)}`);
  ['o-customer','o-items','o-notes'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('o-total').value=0;
  renderSection(currentSection);
  toast('Order logged');
}

function updateOrderStatus(id, status){
  const o = state.orders.find(x=>x.id===id);
  if(!o) return;
  o.status = status;
  addAuditLog('order.status_change', `Order from ${o.customerName} moved to ${status}`);
  saveState();
  toast('Order updated');
}

function renderOrders(){
  const tbody = document.getElementById('orders-table');
  const rows = [...state.orders].reverse();
  const statuses = ['Pending','Processing','Delivered','Cancelled'];
  tbody.innerHTML = rows.map(o=>`<tr>
    <td>${new Date(o.placedAt).toLocaleString('en-NG',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}</td>
    <td>${escapeHtml(o.channel)}</td><td>${escapeHtml(o.customerName)}</td><td>${escapeHtml(o.items)}</td><td>${fmtN(o.total)}</td>
    <td><select onchange="updateOrderStatus('${o.id}',this.value)" style="padding:4px 8px;font-size:12px;">
      ${statuses.map(s=>`<option ${s===o.status?'selected':''}>${s}</option>`).join('')}
    </select></td>
    <td>${o.notes ? '<span class="text-muted" style="font-size:11px;">'+escapeHtml(o.notes)+'</span>' : ''}</td>
  </tr>`).join('') || `<tr><td colspan="7" class="text-muted">No remote orders logged yet.</td></tr>`;
}

/** Auto-fills the "sold for" field with the catalog list price whenever
 *  the product or quantity changes, so the field always starts at "no
 *  discount" and the user only has to type over it if they're actually
 *  discounting this sale. */
function syncSoldPrice(){
  const product = state.products.find(p=>p.id===document.getElementById('sale-product').value);
  const qty = Number(document.getElementById('sale-qty').value)||1;
  const listTotal = product ? product.price*qty : 0;
  document.getElementById('sale-line-list').value = fmtN(listTotal);
  document.getElementById('sale-line-price').value = listTotal;
  previewLineDiscount();
}

/** Shows "discount: ₦X" or "markup: +₦X" under the price field the
 *  moment the user changes what they're actually selling for — this is
 *  the "discount shows automatically" behaviour, computed live rather
 *  than typed in separately. */
function previewLineDiscount(){
  const product = state.products.find(p=>p.id===document.getElementById('sale-product').value);
  const qty = Number(document.getElementById('sale-qty').value)||1;
  const listTotal = product ? product.price*qty : 0;
  const soldTotal = Number(document.getElementById('sale-line-price').value)||0;
  const diff = listTotal - soldTotal;
  const el = document.getElementById('sale-line-discount-preview');
  if(diff>0) el.innerHTML = `Discount applied: <b style="color:var(--warn)">${fmtN(diff)}</b>`;
  else if(diff<0) el.innerHTML = `Selling above list price: <b style="color:var(--neon)">+${fmtN(-diff)}</b>`;
  else el.textContent = 'No discount — selling at list price.';
}

/* ---------------- Sales (cart-based) ---------------- */
function populateSelects(){
  const ps = document.getElementById('sale-product');
  ps.innerHTML = state.products.map(p=>`<option value="${p.id}">${escapeHtml(p.name)} (${p.stock} in stock)</option>`).join('');
  const cs = document.getElementById('sale-customer');
  cs.innerHTML = '<option value="">Walk-in customer</option>' +
    state.customers.map(c=>`<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  populateExpenseCategories();
  syncSoldPrice();
}

function populateExpenseCategories(){
  const sel = document.getElementById('e-category');
  if(!sel) return;
  sel.innerHTML = state.expenseCategories.map(c=>`<option>${escapeHtml(c)}</option>`).join('');
}

function addToCart(){
  const productId = document.getElementById('sale-product').value;
  const qty = Number(document.getElementById('sale-qty').value)||0;
  const soldTotal = Number(document.getElementById('sale-line-price').value)||0;
  const product = state.products.find(p=>p.id===productId);
  if(!product){ toast('Add a product first'); return; }
  if(qty<=0){ toast('Enter a quantity'); return; }
  const alreadyInCart = cart.filter(c=>c.productId===productId).reduce((a,c)=>a+c.qty,0);
  if(qty+alreadyInCart>product.stock){ toast(`Only ${product.stock} in stock`); return; }
  const listTotal = product.price*qty;
  cart.push({
    productId, name: product.name, qty,
    listTotal, soldTotal, discount: Math.max(0, listTotal-soldTotal),
    price: product.price, cost: product.cost,
  });
  document.getElementById('sale-qty').value = 1;
  syncSoldPrice();
  renderCart();
}

function removeFromCart(index){
  cart.splice(index,1);
  renderCart();
}

function cartTotals(){
  const listTotal = cart.reduce((a,c)=>a+c.listTotal,0);
  const soldTotal = cart.reduce((a,c)=>a+c.soldTotal,0);
  const discount = Math.max(0, listTotal-soldTotal);
  const vatRate = state.taxSettings.vatRate;
  const vat = soldTotal*vatRate/100;
  const grand = soldTotal+vat;
  return {listTotal, soldTotal, discount, vat, grand, vatRate};
}

function renderCart(){
  const rowsEl = document.getElementById('cart-rows');
  if(!rowsEl) return;
  rowsEl.innerHTML = cart.map((c,i)=>`
    <div class="cart-row">
      <div>${escapeHtml(c.name)} ${c.discount>0?`<span class="badge badge-warn" style="margin-left:4px;">-${fmtN(c.discount)}</span>`:''}</div>
      <div>${c.qty}</div><div>${fmtN(c.soldTotal)}</div>
      <button class="icon-btn" aria-label="Remove ${escapeHtml(c.name)} from cart" onclick="removeFromCart(${i})"><i class="ti ti-x" aria-hidden="true"></i></button>
    </div>`).join('') || `<p class="text-muted" style="font-size:12px;">Cart is empty — add a product above.</p>`;

  const t = cartTotals();
  document.getElementById('cart-summary').innerHTML = cart.length ? `
    <div class="cart-total-row"><span>List price total</span><span>${fmtN(t.listTotal)}</span></div>
    <div class="cart-total-row"><span>Discount given</span><span>-${fmtN(t.discount)}</span></div>
    <div class="cart-total-row"><span>VAT (${t.vatRate}%)</span><span>${fmtN(t.vat)}</span></div>
    <div class="cart-total-row grand"><span>Total due</span><span>${fmtN(t.grand)}</span></div>
  ` : '';
}

function recordSale(){
  if(cart.length===0){ toast('Add at least one product to the cart'); return; }
  const customerId = document.getElementById('sale-customer').value;
  const payment = document.getElementById('sale-payment').value;
  const t = cartTotals();
  const customer = state.customers.find(c=>c.id===customerId);

  cart.forEach(c=>{
    const product = state.products.find(p=>p.id===c.productId);
    if(product) product.stock -= c.qty;
  });

  if(customer){
    customer.totalSpent += t.grand;
    customer.lastPurchase = Date.now();
    customer.visits = (customer.visits||0)+1;
    if(payment==='Credit / on account') customer.balanceDue += t.grand;
  }

  const invoiceNo = 'INV-' + (1000 + state.sales.length + 1);
  const itemsSummary = cart.map(c=>`${c.qty}x ${c.name}`).join(', ');
  state.sales.push({
    id: nextId('s'), invoiceNo, time: Date.now(), items: cart.slice(), itemsSummary,
    subtotal: t.soldTotal, discount: t.discount, vat: t.vat, total: t.grand,
    cost: cart.reduce((a,c)=>a+c.qty*c.cost,0),
    customerId: customerId||null, customerName: customer ? customer.name : 'Walk-in',
    payment, recordedBy: whoAmI()
  });

  addAuditLog('sale.create', `${invoiceNo}: sold ${itemsSummary} for ${fmtN(t.soldTotal)}${t.discount>0?` (${fmtN(t.discount)} discount off list)`:''} (${payment})`);
  cart = [];
  populateSelects();
  renderCart();
  renderSection(currentSection);
  toast(`Sale recorded — ${invoiceNo}`);
}

function renderSales(){
  const tbody = document.getElementById('sales-table');
  const rows = [...state.sales].reverse().slice(0,25);
  tbody.innerHTML = rows.map(s=>{ const rc = receiptsFor('sale', s.id).length;
    return `<tr>
    <td>${escapeHtml(s.invoiceNo||'—')}</td>
    <td>${new Date(s.time).toLocaleString('en-NG',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}</td>
    <td>${escapeHtml(s.itemsSummary||s.productName)}</td>
    <td>${fmtN(s.cost)}</td>
    <td>${fmtN(s.subtotal!==undefined?s.subtotal:s.total)}${s.discount>0?` <span class="badge badge-warn">-${fmtN(s.discount)}</span>`:''}</td>
    <td>${escapeHtml(s.customerName)}</td><td>${escapeHtml(s.payment)}</td><td class="text-muted">${escapeHtml(s.recordedBy||'—')}</td>
    <td><button class="btn btn-sm" onclick="askReceipt('sale','${s.id}')" title="Attach a photo receipt">📷${rc?` ${rc}`:''}</button></td>
  </tr>`; }).join('') || `<tr><td colspan="9" class="text-muted">No sales recorded yet.</td></tr>`;
  renderCart();
}

/* ---------------- Expenses ---------------- */
function addExpense(){
  let category = document.getElementById('e-category').value;
  const newCategory = document.getElementById('e-new-category').value.trim();
  const amount = Number(document.getElementById('e-amount').value)||0;
  const note = document.getElementById('e-note').value.trim();
  if(amount<=0){ toast('Enter an amount'); return; }

  if(newCategory){
    category = newCategory;
    if(!state.expenseCategories.includes(newCategory)) state.expenseCategories.push(newCategory);
  }

  const {flag, reason} = flagExpense(amount, category);
  state.expenses.push({ id: nextId('e'), time: Date.now(), category, note, amount, flag, reason, loggedBy: whoAmI() });
  addAuditLog('expense.create', `${category} expense of ${fmtN(amount)}${note?': '+note:''}${flag?' — FLAGGED: '+reason:''}`);
  document.getElementById('e-amount').value=0;
  document.getElementById('e-note').value='';
  document.getElementById('e-new-category').value='';
  populateExpenseCategories();
  renderSection(currentSection);
  toast(flag ? 'Expense logged — flagged for review' : 'Expense logged');
}

function renderExpenses(){
  const tbody = document.getElementById('expenses-table');
  const rows = [...state.expenses].reverse().slice(0,25);
  tbody.innerHTML = rows.map(e=>{ const rc = receiptsFor('expense', e.id).length;
    return `<tr>
    <td>${new Date(e.time).toLocaleString('en-NG',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}</td>
    <td>${escapeHtml(e.category)}</td><td>${escapeHtml(e.note||'—')}</td><td>${fmtN(e.amount)}</td>
    <td class="text-muted">${escapeHtml(e.loggedBy||'—')}</td>
    <td>${e.flag
        ? (e.amount < (state.materialityThreshold||0)
            ? '<span class="badge badge-muted">Flagged (below materiality)</span>'
            : '<span class="badge badge-danger">Flagged</span>')
        : '<span class="badge badge-ok">Clear</span>'}</td>
    <td><button class="btn btn-sm" onclick="askReceipt('expense','${e.id}')" title="Attach a photo receipt">📷${rc?` ${rc}`:''}</button></td>
  </tr>`; }).join('') || `<tr><td colspan="7" class="text-muted">No expenses logged yet.</td></tr>`;

  const flagged = [...state.expenses].reverse().filter(e=>e.flag).slice(0,5);
  document.getElementById('expense-rootcause').innerHTML = flagged.length ? `
    <div style="margin-top:14px;">
      <div class="card-title" style="font-size:13px;margin-bottom:8px;">Root-cause analysis for flagged expenses</div>
      ${flagged.map(e=>`
        <div class="rootcause">
          <b>${escapeHtml(e.category)} — ${fmtN(e.amount)}</b> (${escapeHtml(e.reason)})<br>
          Suggested fix: ${escapeHtml(rootCauseFor(e))}
        </div>
      `).join('')}
    </div>` : '';
}

/* ================= DASHBOARD ================= */
function todayRange(){ const d = new Date(); d.setHours(0,0,0,0); return d.getTime(); }

function computeHealthScore(){
  let score = 100;
  const lowStockCount = state.products.filter(p=>p.stock<=p.reorder).length;
  score -= Math.min(30, lowStockCount*6);
  const openFlags = state.expenses.filter(e=>e.flag).length;
  score -= Math.min(30, openFlags*10);
  if(state.sales.length===0) score -= 10;
  if(!state.sop || state.sop.length===0) score -= 5;
  return Math.max(0, Math.min(100, score));
}

function setDashboardChartType(type){
  state.growth.dashboardChartType = type;
  saveState();
  renderDashboard();
}
function setRevCostChartType(type){
  state.growth.revCostChartType = type;
  saveState();
  renderDashboard();
}

/** A short, dynamic "what to do next" checklist so a brand-new user
 *  understands the app at a glance instead of facing an empty dashboard.
 *  Each step checks itself off against real data and disappears once
 *  every step is done. */
function renderGettingStarted(){
  const el = document.getElementById('getting-started-card');
  if(!el) return;
  const steps = [
    { done: state.products.length>0, label: 'Add your first product', action: ()=>showSection('products') },
    { done: state.sales.length>0, label: 'Record your first sale', action: ()=>showSection('sales') },
    { done: state.team.length>1, label: 'Invite a worker to your team', action: ()=>showSection('team') },
    { done: state.expenses.length>0, label: 'Log a business expense', action: ()=>showSection('expenses') },
  ];
  const remaining = steps.filter(s=>!s.done);
  if(!remaining.length || session.role==='worker'){ el.innerHTML=''; return; }
  el.innerHTML = `
    <div class="card getting-started-inner">
      <div class="card-head"><div class="card-title">Getting started (${steps.length-remaining.length}/${steps.length})</div></div>
      ${steps.map((s,i)=>`
        <div style="display:flex;align-items:center;gap:10px;padding:6px 0;font-size:13px;${s.done?'opacity:0.5;':''}">
          <span style="width:18px;height:18px;border-radius:5px;border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;${s.done?'background:var(--neon-deep);color:#FFFFFF;border-color:var(--neon-deep);':''}">${s.done?'\u2713':''}</span>
          <span style="flex:1;${s.done?'text-decoration:line-through;':''}">${s.label}</span>
          ${!s.done?`<button class="btn btn-sm" data-step="${i}">Go</button>`:''}
        </div>
      `).join('')}
    </div>`;
  // wire up the "Go" buttons after insertion, by step index (safer than
  // stringifying a function reference into the HTML template above)
  el.querySelectorAll('button.btn-sm').forEach(btn=>{
    const step = steps[Number(btn.dataset.step)];
    if(step) btn.onclick = step.action;
  });
}

function renderDashboard(){
  renderGettingStarted();
  const now=new Date();
  const start=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  start.setDate(start.getDate()-(dashboardRangeDays-1));
  const end=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1).getTime();
  const periodSales=state.sales.filter(s=>s.time>=start.getTime()&&s.time<end);
  const periodExpenses=state.expenses.filter(e=>e.time>=start.getTime()&&e.time<end);
  const revenue=periodSales.reduce((sum,s)=>sum+(Number(s.total)||0),0);
  const cost=periodSales.reduce((sum,s)=>sum+(Number(s.cost)||0),0);
  const grossProfit=revenue-cost;
  const expenses=periodExpenses.reduce((sum,e)=>sum+(Number(e.amount)||0),0);
  const netProfit=grossProfit-expenses;
  animateStatNumber('d-sales',revenue,fmtN);
  animateStatNumber('d-profit',grossProfit,fmtN);
  animateStatNumber('d-net-profit',netProfit,fmtN);
  animateStatNumber('d-expenses',expenses,fmtN);
  const lowStock=state.products.filter(p=>Number(p.stock)<=Number(p.reorder)).length;
  const lowEl=document.getElementById('d-lowstock');if(lowEl)lowEl.textContent=lowStock;
  const lowCard=document.getElementById('d-lowstock-card');if(lowCard)lowCard.className='stat '+(lowStock>0?'warn':'pos');
  const caption=document.getElementById('d-period-caption');
  if(caption)caption.textContent='Last '+dashboardRangeDays+' days · '+start.toLocaleDateString('en-NG',{day:'numeric',month:'short'})+' – '+now.toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'});
  const daily=[];
  for(let i=0;i<dashboardRangeDays;i++){
    const day=new Date(start);day.setDate(start.getDate()+i);
    const from=day.getTime(),to=from+86400000;
    const daySales=periodSales.filter(s=>s.time>=from&&s.time<to);
    daily.push({label:(i===0||i===dashboardRangeDays-1||i%(dashboardRangeDays===7?1:dashboardRangeDays===30?5:14)===0)?(dashboardRangeDays===7?day.toLocaleDateString('en-NG',{weekday:'short'}):day.toLocaleDateString('en-NG',{day:'numeric',month:'short'})):'',revenue:daySales.reduce((sum,s)=>sum+(Number(s.total)||0),0),cost:daySales.reduce((sum,s)=>sum+(Number(s.cost)||0),0)});
  }
  const totalEl=document.getElementById('d-trend-total');if(totalEl)totalEl.textContent=fmtN(revenue)+' total revenue';
  chiLine('d-chart',{labels:daily.map(d=>d.label),series:[{label:'Revenue',data:daily.map(d=>d.revenue),color:CHIITECH_CHART_COLORS.neon}]});
  chiLine('d-revcost-chart',{labels:daily.map(d=>d.label),series:[
    {label:'Revenue',data:daily.map(d=>d.revenue),color:CHIITECH_CHART_COLORS.neon},
    {label:'Gross profit',data:daily.map(d=>d.revenue-d.cost),color:CHIITECH_CHART_COLORS.warn}
  ]});
  const byPayment={};
  periodSales.forEach(s=>{const key=(s.payment||'Unspecified').toString();byPayment[key]=(byPayment[key]||0)+(Number(s.total)||0);});
  const paymentLabels=Object.keys(byPayment);
  chiDoughnut('d-payment-chart',{labels:paymentLabels.length?paymentLabels:['No sales in this period'],values:paymentLabels.length?paymentLabels.map(k=>byPayment[k]):[0],centerLabel:paymentLabels.length?fmtN(revenue):'No data'});
  const openDebts=(state.debts||[]).filter(d=>d.status==='open');
  const receivables=state.customers.reduce((sum,x)=>sum+Math.max(0,Number(x.balanceDue)||0),0)+openDebts.filter(d=>d.direction==='owed_to_me').reduce((sum,d)=>sum+(Number(d.amount)||0),0);
  const overdue=openDebts.filter(d=>d.direction==='i_owe'&&d.dueDate&&new Date(d.dueDate).getTime()<Date.now()).length;
  const flags=state.expenses.filter(e=>e.flag).length;
  const setText=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value;};
  setText('d-attention-lowstock',lowStock);setText('d-attention-flags',flags);
  setText('d-attention-receivables',fmtN(receivables));setText('d-attention-overdue',overdue);
  renderRecentDashboardActivity();
  renderPulse();
}



function renderRecentDashboardActivity(){
  const el=document.getElementById('d-recent-activity');if(!el)return;
  const items=[];
  (state.sales||[]).forEach(s=>items.push({time:s.time,type:'Sale',detail:s.customerName||s.invoiceNo||'Recorded sale',amount:Number(s.total)||0,icon:'ti-receipt'}));
  (state.expenses||[]).forEach(e=>items.push({time:e.time,type:'Expense',detail:e.category||e.note||'Business expense',amount:Number(e.amount)||0,icon:'ti-wallet'}));
  (state.orders||[]).forEach(o=>items.push({time:o.placedAt,type:'Order',detail:o.customerName||'Customer order',amount:Number(o.total)||0,icon:'ti-truck'}));
  items.sort((a,b)=>(b.time||0)-(a.time||0));
  el.innerHTML=items.slice(0,7).map(item=>{
    const date=item.time?new Date(item.time).toLocaleString('en-NG',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—';
    return '<div class="activity-item"><span class="activity-icon"><i class="ti '+item.icon+'"></i></span><span class="activity-copy"><b>'+escapeHtml(item.type)+' · '+escapeHtml(item.detail)+'</b><small>'+escapeHtml(date)+'</small></span><strong class="'+(item.type==='Expense'?'activity-negative':'')+'">'+(item.type==='Expense'?'−':'+')+fmtN(item.amount)+'</strong></div>';
  }).join('')||'<div class="empty-state">No business activity has been recorded yet.</div>';
}

/* ================= MONEY PULSE (small-business answers) ================
   Plain-language numbers from the company's own books: daily sales target,
   owe/owed, spending limits, slow stock, regulars, staff scoreboard. */
function thisMonthKey(){ const d = new Date(); return d.toISOString().slice(0,7)+'-01'; }
function monthStartTs(){ const d = new Date(); d.setDate(1); d.setHours(0,0,0,0); return d.getTime(); }

function renderPulse(){
  // 1. How much must I sell today? (monthly expenses run-rate + 20% margin headroom, / days left)
  const ms = monthStartTs();
  const mExp = state.expenses.filter(e=>e.time>=ms).reduce((a,e)=>a+e.amount,0);
  const mSales = state.sales.filter(s=>s.time>=ms).reduce((a,s)=>a+s.total,0);
  const now = new Date(), dim = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate();
  const left = Math.max(1, dim - now.getDate() + 1);
  const target = Math.max(0, (mExp*1.2 - mSales) / left);
  document.getElementById('pulse-target').textContent = fmtN(target);
  document.getElementById('pulse-target-sub').textContent =
    mSales >= mExp*1.2 ? 'Covered for the month — every extra sale is growth.' :
    `Sell about this much daily for the remaining ${left} day${left===1?'':'s'} to cover costs with headroom.`;

  // 2. Owe / owed (customer balances + tracked debts)
  const custOwes = state.customers.filter(c=>(c.balanceDue||0)>0);
  const openDebts = (state.debts||[]).filter(d=>d.status==='open');
  const owedToMe = custOwes.reduce((a,c)=>a+(c.balanceDue||0),0) + openDebts.filter(d=>d.direction==='owed_to_me').reduce((a,d)=>a+d.amount,0);
  const iOwe = openDebts.filter(d=>d.direction==='i_owe').reduce((a,d)=>a+d.amount,0);
  const overdue = openDebts.filter(d=>d.dueDate && new Date(d.dueDate).getTime() < Date.now()).length;
  document.getElementById('pulse-debts').innerHTML =
    `Owes you: <b>${fmtN(owedToMe)}</b> &nbsp;•&nbsp; You owe: <b>${fmtN(iOwe)}</b>` +
    (overdue ? `<br><span class="badge badge-danger">${overdue} overdue</span>` : '');
  renderDebtsTable();

  // 3. Spending limits vs actuals this month
  const byCat = {};
  state.expenses.filter(e=>e.time>=ms).forEach(e=>{ const c=e.category||'Other'; byCat[c]=(byCat[c]||0)+e.amount; });
  const monthKey = thisMonthKey();
  const monthBudgets = (state.budgets||[]).filter(b=>b.month===monthKey);
  const budgetForm = session.role==='company_admin' ? `<div style="margin-top:6px;" class="form-row">
      <div class="field"><label>Category</label><input id="budget-cat" placeholder="e.g. Transport"></div>
      <div class="field"><label>Monthly limit ₦</label><input id="budget-limit" type="number" min="0" placeholder="0"></div>
      <div class="field"><label>&nbsp;</label><button class="btn btn-sm btn-primary" onclick="setBudget()">Set limit</button></div>
    </div>` : '<div class="text-muted">Ask your admin to set monthly spending limits.</div>';
  document.getElementById('pulse-budgets').innerHTML = (monthBudgets.length ? monthBudgets.map(b=>{
    const spent = byCat[b.category]||0, pct = b.limit>0 ? Math.round(spent/b.limit*100) : 0;
    const cls = pct>=100 ? 'badge-danger' : pct>=80 ? 'badge-warn' : 'badge-ok';
    return `<div>${escapeHtml(b.category)}: ${fmtN(spent)} / ${fmtN(b.limit)} <span class="badge ${cls}">${pct}%</span></div>`;
  }).join('') : 'No limits set yet.') + budgetForm;

  // 4. Slow & stuck stock (nothing sold in 60+ days)
  const saleCutoff = Date.now() - 60*864e5;
  const recentNames = new Set();
  state.sales.forEach(s=>{
    (s.items||[]).forEach(it=>{ if(s.time>=saleCutoff) recentNames.add(it.name); });
  });
  const slow = state.products.filter(p=>!recentNames.has(p.name)).slice(0,5);
  document.getElementById('pulse-stock').innerHTML = slow.length
    ? slow.map(p=>`<div>${escapeHtml(p.name)} — ${p.stock} on hand (quiet 60+ days)</div>`).join('')
    : 'Everything on shelf has moved recently.';

  // 5. Regulars (top 3 by spend) + quiet customers (90+ days)
  const ranked = [...state.customers].sort((a,b)=>(b.totalSpent||0)-(a.totalSpent||0));
  const quiet = state.customers.filter(c=>{ const t=c.lastPurchase||0; return Date.now()-t>90*864e5; }).length;
  document.getElementById('pulse-regulars').innerHTML =
    (ranked.slice(0,3).map(c=>`<div>${escapeHtml(c.name)} — ${fmtN(c.totalSpent||0)} total</div>`).join('') || 'No customers yet.') +
    (quiet ? `<div class="text-muted">${quiet} quiet 90+ days — say hello.</div>` : '');

  // 6. Staff scoreboard (revenue recorded per person, last 7 days)
  const cut = Date.now() - 7*864e5, byWho = {};
  state.sales.filter(s=>s.time>=cut).forEach(s=>{ const w=s.recordedBy||'—'; byWho[w]=(byWho[w]||0)+s.total; });
  const board = Object.entries(byWho).sort((a,b)=>b[1]-a[1]).slice(0,5);
  document.getElementById('pulse-staff').innerHTML = board.length
    ? board.map(([w,t])=>`<div>${escapeHtml(w)} — ${fmtN(t)}</div>`).join('')
    : 'No sales this week yet.';
}

function renderDebtsTable(){
  const el = document.getElementById('debts-table');
  if(!el) return;
  const rows = [...(state.debts||[])].reverse().slice(0,20);
  el.innerHTML = rows.map(d=>`<tr>
    <td>${escapeHtml(d.party)}</td>
    <td>${d.direction==='i_owe' ? '<span class="badge badge-warn">You owe</span>' : '<span class="badge badge-ok">Owes you</span>'}</td>
    <td>${fmtN(d.amount)}</td>
    <td>${d.dueDate ? new Date(d.dueDate).toLocaleDateString('en-NG') : '—'}${d.status==='open'&&d.dueDate&&new Date(d.dueDate).getTime()<Date.now()?' <span class="badge badge-danger">Overdue</span>':''}</td>
    <td>${d.status==='open' ? `<span class="badge badge-muted">Open</span>${session.role==='auditor' ? '' : ` <button class="btn btn-sm" onclick="settleDebt('${d.id}')" style="margin-left:4px;">Settle</button>`}` : '<span class="badge badge-ok">Settled</span>'}</td>
  </tr>`).join('') || `<tr><td colspan="5" class="text-muted">Nothing owed either way. Add the first above.</td></tr>`;
  const admin = session.role==='company_admin';
  document.getElementById('debt-form').style.display = admin ? '' : 'none';
  document.getElementById('debt-form-2').style.display = admin ? '' : 'none';
}

async function addDebt(){
  if(session.role!=='company_admin'){ toast('Only the admin manages debts.'); return; }
  const party = document.getElementById('debt-party').value.trim();
  const amount = Number(document.getElementById('debt-amount').value)||0;
  if(!party || amount<=0){ toast('Enter who and a valid amount.'); return; }
  if(await saveDebt({ direction: document.getElementById('debt-direction').value,
    party, amount, dueDate: document.getElementById('debt-due').value||null,
    note: document.getElementById('debt-note').value.trim() })){
    document.getElementById('debt-party').value='';
    document.getElementById('debt-amount').value='';
    document.getElementById('debt-note').value='';
  }
}

async function setBudget(){
  if(session.role!=='company_admin'){ toast('Only the admin sets limits.'); return; }
  const cat = document.getElementById('budget-cat').value.trim();
  const limit = Number(document.getElementById('budget-limit').value)||0;
  if(!cat || limit<=0){ toast('Enter a category and a valid limit.'); return; }
  if(await saveBudget(cat, thisMonthKey(), limit)) toast('Monthly limit set.');
}

/* Photo receipts: one hidden file input serves every row. */
let _receiptTarget = null;
function askReceipt(recordType, recordId){
  _receiptTarget = { recordType, recordId };
  document.getElementById('receipt-file').click();
}
async function submitReceipt(input){
  const file = input.files && input.files[0];
  input.value = '';
  if(!file || !_receiptTarget) return;
  if(!file.type.startsWith('image/')){ toast('Only image files please.'); return; }
  if(file.size > 5*1024*1024){ toast('Photo too large — 5MB max.'); return; }
  await attachReceipt(_receiptTarget.recordType, _receiptTarget.recordId, file);
  _receiptTarget = null;
}

/* ================= TAX ANALYSIS ================= */
function saveTaxSettings(){
  state.taxSettings.vatRate = Number(document.getElementById('t-vat-rate').value)||0;
  state.taxSettings.whtRate = Number(document.getElementById('t-wht-rate').value)||0;
  state.taxSettings.whtThreshold = Number(document.getElementById('t-wht-threshold').value)||0;
  addAuditLog('tax.settings_change', `VAT ${state.taxSettings.vatRate}%, WHT ${state.taxSettings.whtRate}% above ${fmtN(state.taxSettings.whtThreshold)}`);
  renderSection(currentSection);
  toast('Tax settings saved');
}

function renderTax(){
  document.getElementById('t-vat-rate').value = state.taxSettings.vatRate;
  document.getElementById('t-wht-rate').value = state.taxSettings.whtRate;
  document.getElementById('t-wht-threshold').value = state.taxSettings.whtThreshold;
  document.getElementById('tax-vat-header').textContent = `VAT (${state.taxSettings.vatRate}%)`;

  const vatTotal = state.sales.reduce((a,s)=>a+(s.vat||0),0);
  const whtExpenses = state.expenses.filter(e=>e.amount>=state.taxSettings.whtThreshold);
  const whtTotal = whtExpenses.reduce((a,e)=>a+e.amount*state.taxSettings.whtRate/100,0);

  document.getElementById('t-vat').textContent = fmtN(vatTotal);
  document.getElementById('t-wht').textContent = fmtN(whtTotal);
  document.getElementById('t-net').textContent = fmtN(vatTotal-whtTotal);

  document.getElementById('tax-sales-table').innerHTML = [...state.sales].reverse().slice(0,15).map(s=>`
    <tr><td>${escapeHtml(s.invoiceNo||'—')}</td><td>${new Date(s.time).toLocaleDateString('en-NG')}</td>
    <td>${fmtN(s.total)}</td><td>${fmtN(s.vat||0)}</td></tr>
  `).join('') || `<tr><td colspan="4" class="text-muted">No sales yet.</td></tr>`;

  document.getElementById('tax-expenses-table').innerHTML = whtExpenses.slice(0,15).map(e=>`
    <tr><td>${new Date(e.time).toLocaleDateString('en-NG')}</td><td>${escapeHtml(e.category)}</td>
    <td>${fmtN(e.amount)}</td><td>${fmtN(e.amount*state.taxSettings.whtRate/100)}</td></tr>
  `).join('') || `<tr><td colspan="4" class="text-muted">No expenses above the WHT threshold yet.</td></tr>`;
}

/** Quotes CSV fields and neutralizes spreadsheet formula injection
 *  (=, +, -, @, tab, CR at the start of a cell can execute in Excel/Sheets). */
function csvCell(v){
  let s = String(v===undefined || v===null ? '' : v);
  if(/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g,'""') + '"';
}

function exportTaxSummary(){
  let csv = 'Type,Reference,Date,Amount,Tax\n';
  state.sales.forEach(s=>{ csv += ['VAT',s.invoiceNo,new Date(s.time).toISOString(),s.total,s.vat||0].map(csvCell).join(',')+'\n'; });
  state.expenses.filter(e=>e.amount>=state.taxSettings.whtThreshold).forEach(e=>{
    csv += ['WHT',e.category,new Date(e.time).toISOString(),e.amount,(e.amount*state.taxSettings.whtRate/100).toFixed(2)].map(csvCell).join(',')+'\n';
  });
  downloadFile('chiitech-tax-summary.csv', csv, 'text/csv');
  addAuditLog('tax.export', 'Tax summary exported');
  toast('Tax summary downloaded');
}

function downloadFile(filename, content, mime){
  const blob = new Blob([content], {type:mime});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

/* ================= AUDIT PAGE ================= */
const AUDIT_GLOSSARY = [
  {term:'SOP (Standard Operating Procedure)', def:'A written description of how something in the business is supposed to be done — e.g. how stock is bought, from whom, how often. Auditing checks whether real activity matches this, not just whether the numbers add up.'},
  {term:'Audit trail', def:'A complete, time-stamped record of every action taken in the business — who did what, and when — so nothing can be quietly changed without a trace.'},
  {term:'Hash chain', def:'Each log entry mathematically links to the one before it. Editing an old entry breaks that link, making tampering visible instead of invisible.'},
  {term:'Segregation of duties', def:'No single person should be able to both create a record and be the only one who can review it — reduces the risk of unnoticed errors or fraud.'},
  {term:'Materiality threshold', def:'The size an error or expense needs to reach before it is considered significant enough to flag for review.'},
  {term:"Benford's Law", def:'A statistical pattern that naturally-occurring numbers follow. Genuine transaction amounts follow it; invented or rounded figures often don\u2019t.'},
  {term:'Trial balance', def:"A check that money recorded as coming in and going out is internally consistent, before it's reconciled against a real bank statement."},
  {term:'Audit opinion', def:'A short verdict — Clean, Qualified, or Adverse — summarising how much an auditor (or this system) trusts the records overall.'},
  {term:'Reconciliation', def:'Matching your recorded sales/expenses against an external source (like a bank statement) to confirm they agree.'},
];

/** targetId defaults to the normal Audit page's element; the Auditor
 *  Command Center (a separate, locked-down section — see
 *  renderAuditorCommandCenter()) passes its own id so both pages can
 *  show the same data without sharing DOM ids. */
function renderAuditGlossary(targetId){
  document.getElementById(targetId||'audit-glossary').innerHTML = AUDIT_GLOSSARY.map(g=>`
    <div class="glossary-item"><div class="glossary-term">${g.term}</div>${g.def}</div>
  `).join('');
}

function auditOpinion(score){
  if(score>=85) return {label:'Clean', cls:'pos'};
  if(score>=60) return {label:'Qualified', cls:'warn'};
  return {label:'Adverse', cls:'danger'};
}

function renderTrialBalance(targetId){
  const cashSales = state.sales.filter(s=>s.payment!=='Credit / on account').reduce((a,s)=>a+s.total,0);
  const creditSales = state.sales.filter(s=>s.payment==='Credit / on account').reduce((a,s)=>a+s.total,0);
  const cogs = state.sales.reduce((a,s)=>a+s.cost,0);
  const expenses = state.expenses.reduce((a,e)=>a+e.amount,0);
  const impliedCash = cashSales - expenses;
  document.getElementById(targetId||'trial-balance').innerHTML = `
    <table>
      <tr><td>Cash &amp; transfer sales recorded</td><td style="text-align:right;">${fmtN(cashSales)}</td></tr>
      <tr><td>Credit sales (not yet collected)</td><td style="text-align:right;">${fmtN(creditSales)}</td></tr>
      <tr><td>Cost of goods sold</td><td style="text-align:right;">-${fmtN(cogs)}</td></tr>
      <tr><td>Recorded expenses</td><td style="text-align:right;">-${fmtN(expenses)}</td></tr>
      <tr style="font-weight:700;"><td>Implied cash position</td><td style="text-align:right;">${fmtN(impliedCash)}</td></tr>
    </table>
    <p class="text-muted" style="font-size:11px;margin-top:8px;">
      This is an internal consistency check on your own records, not a substitute for reconciling against a real
      bank statement — connect a bank feed (PRD Phase 2) for full reconciliation.
    </p>`;
}

function renderSoD(tableId, statId){
  const rows = state.team.map(m=>{
    const all = m.departments.includes('all');
    const canRecord = all || m.departments.some(d=>['sales','expenses'].includes(d));
    const canEditPrices = all || m.departments.some(d=>['sales','products'].includes(d));
    const canViewAudit = all || m.departments.includes('audit');
    const risk = all || m.role==='company_admin' ? 'Concentrated' : (canRecord && canViewAudit ? 'Review' : 'Segregated');
    const riskCls = risk==='Concentrated' ? 'badge-warn' : risk==='Review' ? 'badge-danger' : 'badge-ok';
    return `<tr>
      <td>${escapeHtml(m.name)}</td>
      <td>${canRecord?'<i class="ti ti-check" style="color:var(--neon)"></i>':'—'}</td>
      <td>${canEditPrices?'<i class="ti ti-check" style="color:var(--neon)"></i>':'—'}</td>
      <td>${canViewAudit?'<i class="ti ti-check" style="color:var(--neon)"></i>':'—'}</td>
      <td><span class="badge ${riskCls}">${risk}</span></td>
    </tr>`;
  });
  document.getElementById(tableId||'sod-table').innerHTML = rows.join('') || `<tr><td colspan="5" class="text-muted">No team members yet.</td></tr>`;
  document.getElementById(statId||'a-sod').textContent = state.team.length + (state.team.length===1?' user':' users');
}

/* ================= STANDARD OPERATING PROCEDURES (SOPs) ================= */
function addSOP(){
  const area = document.getElementById('sop-area').value;
  const description = document.getElementById('sop-description').value.trim();
  const frequency = document.getElementById('sop-frequency').value;
  const responsible = document.getElementById('sop-responsible').value.trim();
  if(!description){ toast('Describe the procedure first'); return; }
  state.sop.push({ id: nextId('sop'), area, description, frequency, responsible: responsible||whoAmI(), createdAt: Date.now(), lastReviewed: Date.now() });
  addAuditLog('sop.create', `Documented SOP for ${area}: reviewed ${frequency.toLowerCase()}`);
  document.getElementById('sop-description').value = '';
  document.getElementById('sop-responsible').value = '';
  renderAudit();
  toast('Procedure added');
}

function markSOPReviewed(id){
  const s = state.sop.find(x=>x.id===id);
  if(!s) return;
  s.lastReviewed = Date.now();
  addAuditLog('sop.review', `Reviewed SOP for ${s.area}`);
  renderAudit();
  toast('Marked as reviewed today');
}

function deleteSOP(id){
  const s = state.sop.find(x=>x.id===id);
  state.sop = state.sop.filter(x=>x.id!==id);
  if(s) addAuditLog('sop.delete', `Removed SOP for ${s.area}`);
  renderAudit();
}

const SOP_FREQUENCY_DAYS = { Daily:1, Weekly:7, Monthly:30, Quarterly:90 };

/** listId/coverageId let the Auditor Command Center reuse this with its
 *  own elements; readOnly drops the Mark reviewed/Remove buttons for
 *  that read-only, external-facing view. */
function renderSOPs(listId, coverageId, readOnly){
  const now = Date.now();
  document.getElementById(coverageId||'sop-coverage').textContent =
    state.sop.length ? `${state.sop.length} procedure(s) documented` : 'No procedures documented yet';

  document.getElementById(listId||'sop-list').innerHTML = state.sop.map(s=>{
    const dueDays = SOP_FREQUENCY_DAYS[s.frequency]||30;
    const overdue = (now - s.lastReviewed) > dueDays*86400000;
    return `<div class="sop-item">
      <div class="sop-item-head">
        <b>${escapeHtml(s.area)}</b>
        <span class="badge ${overdue?'badge-danger':'badge-ok'}">${overdue?'Review overdue':'Up to date'}</span>
      </div>
      <div class="text-muted" style="font-size:12.5px;margin:4px 0;">${escapeHtml(s.description)}</div>
      <div class="text-muted" style="font-size:11px;">
        Responsible: ${escapeHtml(s.responsible)} • Reviewed ${escapeHtml(s.frequency).toLowerCase()} •
        Last reviewed ${new Date(s.lastReviewed).toLocaleDateString('en-NG')}
      </div>
      ${readOnly ? '' : `<div style="margin-top:8px;">
        <button class="btn btn-sm" onclick="markSOPReviewed('${s.id}')">Mark reviewed today</button>
        <button class="btn btn-sm btn-danger" onclick="deleteSOP('${s.id}')" style="margin-left:6px;">Remove</button>
      </div>`}
    </div>`;
  }).join('') || `<p class="text-muted" style="font-size:12.5px;">No procedures documented yet${readOnly ? '.' : ' — add one above so there\'s a written standard to audit against.'}</p>`;
}

function renderAudit(){
  renderAuditGlossary();
  renderSOPs();
  const score = computeHealthScore();
  animateStatNumber('a-confidence', score, v=>Math.round(v)+'%');
  const openFlags = state.expenses.filter(e=>e.flag).length;
  document.getElementById('a-flags').textContent = openFlags;
  document.getElementById('a-flags-card').className = 'stat ' + (openFlags>0?'danger':'pos');

  const opinion = auditOpinion(score);
  document.getElementById('a-opinion').textContent = opinion.label;
  document.getElementById('a-opinion-card').className = 'stat ' + opinion.cls;

  renderTrialBalance();
  renderSoD();
  renderBenfordDistribution('benford-chart');
  renderAuditLogRows('audit-log');

  document.getElementById('materiality-input').value = state.materialityThreshold;
  renderFindings('findings-list', true);
  renderPeriodStatus();
}

function monthKeyToLabel(mk){
  const [y, m] = mk.split('-').map(Number);
  return new Date(y, m-1, 1).toLocaleDateString('en-NG', {month:'long', year:'numeric'});
}
function renderPeriodStatus(){
  const el = document.getElementById('period-status');
  if(!el) return;
  const closed = (state.periods||[]).filter(p=>p.closedAt);
  el.innerHTML = closed.length
    ? 'Closed: ' + closed.map(p=>monthKeyToLabel(p.month.slice(0,7))).join(', ') + '. Sales/expenses in these months are locked.'
    : 'No month closed yet. Closing locks a settled month against accidental edits.';
  const admin = session.role==='company_admin';
  document.getElementById('period-form').style.display = admin ? '' : 'none';
}
function periodInputMonth(){
  const v = document.getElementById('period-month').value;
  if(!v) return null;
  return v + '-01';
}
async function closeMonth(){
  if(session.role!=='company_admin'){ toast('Only the admin closes months.'); return; }
  const m = periodInputMonth() || thisMonthKey();
  if(!confirm(`Close ${monthKeyToLabel(m.slice(0,7))}? New sales/expenses dated then will be blocked until you reopen with a reason.`)) return;
  await closePeriod(m);
}
async function reopenMonth(){
  if(session.role!=='company_admin'){ toast('Only the admin reopens months.'); return; }
  const m = periodInputMonth();
  if(!m){ toast('Pick the month to reopen.'); return; }
  await reopenPeriod(m, document.getElementById('period-reason').value);
}

/** Shared by the normal Audit page (editable) and the Auditor Command
 *  Center (read-only) — a finding below the materiality threshold is
 *  shown de-emphasized rather than hidden, matching how a real auditor
 *  would still note it, just not treat it as urgent. */
function renderFindings(targetId, editable){
  const el = document.getElementById(targetId);
  if(!el) return;
  const findings = state.findings || [];
  if(!findings.length){ el.innerHTML = `<p class="text-muted" style="font-size:12px;">No findings logged yet.</p>`; return; }
  const sevColor = { low:'badge-muted', medium:'badge-warn', high:'badge-danger' };
  el.innerHTML = findings.map(f=>`
    <div class="log-item" style="align-items:flex-start;">
      <div style="flex:1;">
        <div><b>${escapeHtml(f.title)}</b>
          <span class="badge ${sevColor[f.severity]||'badge-muted'}" style="margin-left:6px;">${escapeHtml(f.severity)}</span>
          <span class="badge ${f.status==='resolved'?'badge-ok':'badge-warn'}" style="margin-left:4px;">${f.status==='resolved'?'Resolved':'Open'}</span>
        </div>
        ${f.description ? `<div class="text-muted" style="font-size:12px;margin-top:3px;">${escapeHtml(f.description)}</div>` : ''}
        <div class="text-muted" style="font-size:11px;margin-top:3px;">
          Raised by ${escapeHtml(f.raisedBy||'—')} on ${new Date(f.createdAt).toLocaleDateString('en-NG')}
          ${f.status==='resolved' ? ` • resolved by ${escapeHtml(f.resolvedBy||'—')} on ${new Date(f.resolvedAt).toLocaleDateString('en-NG')}` : ''}
        </div>
      </div>
      ${editable && f.status!=='resolved' ? `<button class="btn btn-sm" onclick="resolveFinding('${f.id}')">Mark resolved</button>` : ''}
    </div>
  `).join('');
}

function addFinding(){
  const title = document.getElementById('finding-title').value.trim();
  const severity = document.getElementById('finding-severity').value;
  const description = document.getElementById('finding-description').value.trim();
  if(!title){ toast('Give the finding a title'); return; }
  state.findings.unshift({ id: nextId('finding'), title, description, severity, status:'open',
    raisedBy: whoAmI(), createdAt: Date.now(), resolvedAt:null, resolvedBy:null });
  addAuditLog('audit.finding_raised', `Logged a ${severity} finding: ${title}`);
  document.getElementById('finding-title').value = '';
  document.getElementById('finding-description').value = '';
  renderFindings('findings-list', true);
  toast('Finding logged');
}

function resolveFinding(id){
  const f = state.findings.find(x=>x.id===id);
  if(!f) return;
  f.status = 'resolved'; f.resolvedAt = Date.now(); f.resolvedBy = whoAmI();
  addAuditLog('audit.finding_resolved', `Marked finding resolved: ${f.title}`);
  renderFindings('findings-list', true);
}

function saveMaterialityThreshold(){
  const val = Number(document.getElementById('materiality-input').value)||0;
  state.materialityThreshold = val;
  addAuditLog('audit.materiality_set', `Set materiality threshold to ${fmtN(val)}`);
  toast('Materiality threshold saved');
}

/** Shared by the normal Audit page and the Auditor Command Center —
 *  computes the leading-digit distribution from real sales and draws it
 *  into whichever canvas id is passed in. */
function renderBenfordDistribution(canvasId){
  const leading = [0,0,0,0,0,0,0,0,0];
  state.sales.forEach(s=>{
    const digit = Number(String(Math.round(s.total)).replace(/^0+/,'')[0]);
    if(digit>=1 && digit<=9) leading[digit-1] += 1;
  });
  const totalCount = leading.reduce((a,b)=>a+b,0) || 1;
  const observedPct = leading.map(c=>+(c/totalCount*100).toFixed(1));
  const expectedPct = [30.1,17.6,12.5,9.7,7.9,6.7,5.8,5.1,4.6];
  renderBenfordChart(observedPct, expectedPct, canvasId);
}

function renderBenfordChart(observed, expected, canvasId){
  chiBarLineCombo(canvasId||'benford-chart', {
    labels: [1,2,3,4,5,6,7,8,9],
    bar: { label:'Observed %', data: observed },
    line: { label:'Expected %', data: expected },
  });
}

/** Shared by the normal Audit page and the Auditor Command Center. */
function renderAuditLogRows(targetId, limit){
  const rows = [...state.auditLog].reverse().slice(0, limit||30);
  document.getElementById(targetId||'audit-log').innerHTML = rows.map(l=>`
    <div class="log-item">
      <div style="flex:1;">
        <div>${escapeHtml(l.details)} <span class="text-muted">— ${escapeHtml(l.user)}</span></div>
        <div class="log-hash">hash ${escapeHtml(l.hash)} &larr; ${escapeHtml(l.prevHash)}</div>
      </div>
      <div class="log-time">${new Date(l.time).toLocaleString('en-NG',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'short'})}</div>
    </div>
  `).join('') || `<p class="text-muted" style="font-size:12.5px;">No activity logged yet — record a sale or expense to see the trail build.</p>`;
}

/* ================= AUDITOR COMMAND CENTER (read-only, external view) =================
   The exact same underlying audit data as the normal Audit page (glossary,
   trial balance, segregation-of-duties, Benford's Law, SOPs, activity log,
   export), rendered into a separate set of DOM ids so a session with
   role==='auditor' (see loginAuditor() in auth.js) can be shown this and
   nothing else — no write controls, no other section reachable at all
   (enforced in applyAccessControl() in auth.js). */
/** The auditor's choice between reading the sections below themselves
 *  ('manual') or having them read into a plain-language summary
 *  automatically ('ai'). This is purely a display preference for the
 *  person viewing — it lives in sessionStorage on their own browser,
 *  never in the company's shared business data, so choosing a mode is
 *  not a "change" of any kind and is not written to the audit log. */
let auditorAnalysisMode = null;
function getAuditorAnalysisMode(){
  if(auditorAnalysisMode) return auditorAnalysisMode;
  try{ return sessionStorage.getItem('chiitech_auditor_mode') || 'manual'; }
  catch(e){ return 'manual'; }
}
function setAuditorAnalysisMode(mode){
  auditorAnalysisMode = mode;
  try{ sessionStorage.setItem('chiitech_auditor_mode', mode); }catch(e){}
  renderAuditorCommandCenter();
}

/** Builds the same read of the business's numbers an auditor would do
 *  by hand, just written out automatically. Pure summary of data that's
 *  already on the page — computes nothing new, changes nothing. */
function renderAuditorAIAnalysis(score, opinion, openFlags, benfordFlag, overdueSOPs, concentratedCount){
  const lines = [];
  lines.push(opinion.label==='Clean'
    ? `Overall picture looks clean — audit confidence sits at ${score}%, which supports a Clean opinion.`
    : opinion.label==='Qualified'
      ? `Audit confidence is ${score}%, which lands this at a Qualified opinion — solid, but with points below worth a closer look before relying on it fully.`
      : `Audit confidence is only ${score}%, which lands this at an Adverse opinion — the points below should be checked before these records are relied on.`);
  lines.push(openFlags>0
    ? `${openFlags} expense${openFlags===1?' is':'s are'} currently flagged (unusually large or suspiciously round) and still open for review.`
    : `No expenses are currently flagged for review.`);
  lines.push(benfordFlag
    ? `The leading-digit distribution of sale amounts drifts from the natural Benford's Law pattern — worth a look at whether some sale figures were estimated or invented rather than recorded as-sold.`
    : `Sale amounts follow the natural Benford's Law distribution reasonably closely — no sign of invented or rounded figures there.`);
  lines.push(overdueSOPs>0
    ? `${overdueSOPs} documented standard operating procedure${overdueSOPs===1?' is':'s are'} overdue for review against actual practice.`
    : `Documented procedures are all within their review cadence (or none are documented yet to check).`);
  lines.push(concentratedCount>0
    ? `${concentratedCount} team member${concentratedCount===1?' holds':'s hold'} concentrated access (can both record and review) — a segregation-of-duties point to keep an eye on.`
    : `No single team member holds concentrated record-and-review access — duties look reasonably segregated.`);
  document.getElementById('ac-ai-summary').innerHTML = `
    <div class="card-sub" style="margin-bottom:10px;">Auto-generated from this company's live records — nothing below was entered by hand.</div>
    ${lines.map(l=>`<div class="log-item"><div style="flex:1;">${l}</div></div>`).join('')}
  `;
}

function renderAuditorCommandCenter(){
  safeRender('Audit glossary', ()=>renderAuditGlossary('ac-audit-glossary'));

  const score = computeHealthScore();
  animateStatNumber('ac-confidence', score, v=>Math.round(v)+'%');
  const openFlags = state.expenses.filter(e=>e.flag).length;
  document.getElementById('ac-flags').textContent = openFlags;
  document.getElementById('ac-flags-card').className = 'stat ' + (openFlags>0?'danger':'pos');

  const opinion = auditOpinion(score);
  document.getElementById('ac-opinion').textContent = opinion.label;
  document.getElementById('ac-opinion-card').className = 'stat ' + opinion.cls;

  document.getElementById('ac-materiality').textContent = fmtN(state.materialityThreshold);
  safeRender('Findings', ()=>renderFindings('ac-findings-list', false));

  safeRender('Trial balance', ()=>renderTrialBalance('ac-trial-balance'));
  safeRender('Duties matrix', ()=>renderSoD('ac-sod-table', 'ac-sod'));
  safeRender('Benford chart', ()=>renderBenfordDistribution('ac-benford-chart'));
  safeRender('Procedures', ()=>renderSOPs('ac-sop-list', 'ac-sop-coverage', true));
  safeRender('Activity log', ()=>renderAuditLogRows('ac-audit-log', 30));

  const mode = getAuditorAnalysisMode();
  document.querySelectorAll('#ac-mode-select .chip-opt').forEach(el=>el.classList.toggle('active', el.dataset.mode===mode));
  document.getElementById('ac-ai-panel').classList.toggle('hidden', mode!=='ai');
  if(mode==='ai'){
    const now = Date.now();
    const overdueSOPs = (state.sop||[]).filter(s=>{
      const dueDays = SOP_FREQUENCY_DAYS[s.frequency]||30;
      return (now - s.lastReviewed) > dueDays*86400000;
    }).length;
    const concentratedCount = state.team.filter(m=>m.departments.includes('all') || m.role==='company_admin').length;
    const leading = [0,0,0,0,0,0,0,0,0];
    state.sales.forEach(s=>{
      const digit = Number(String(Math.round(s.total)).replace(/^0+/,'')[0]);
      if(digit>=1 && digit<=9) leading[digit-1] += 1;
    });
    const totalCount = leading.reduce((a,b)=>a+b,0) || 1;
    const observedPct = leading.map(c=>c/totalCount*100);
    const expectedPct = [30.1,17.6,12.5,9.7,7.9,6.7,5.8,5.1,4.6];
    const maxDrift = Math.max(...observedPct.map((v,i)=>Math.abs(v-expectedPct[i])));
    const benfordFlag = state.sales.length>=15 && maxDrift>10;
    renderAuditorAIAnalysis(score, opinion, openFlags, benfordFlag, overdueSOPs, concentratedCount);
  }
}

function exportAuditReport(format){
  if(format==='json'){
    const pkg = { generated_at: new Date().toISOString(), company: currentCompany()?.name,
      business_health_score: computeHealthScore(), products: state.products, sales: state.sales,
      expenses: state.expenses, customers: state.customers, audit_log: state.auditLog };
    downloadFile('chiitech-audit-package.json', JSON.stringify(pkg,null,2), 'application/json');
  } else if(format==='csv'){
    let csv = 'Type,Detail,User,Time,Hash,PrevHash\n';
    state.auditLog.forEach(l=>{ csv += [l.action,l.details,l.user,new Date(l.time).toISOString(),l.hash,l.prevHash].map(csvCell).join(',')+'\n'; });
    downloadFile('chiitech-audit-log.csv', csv, 'text/csv');
  } else if(format==='html'){
    const score = computeHealthScore();
    const opinion = auditOpinion(score);
    const win = window.open('', '_blank');
    win.document.write(`
      <html><head><title>ChiiTech Audit Report — ${escapeHtml(currentCompany()?.name||'')}</title>
      <style>:root{color-scheme:dark}body{font-family:Arial,sans-serif;padding:32px;background:#090C0B;color:#fff;line-height:1.6}h1{color:#20C997}table{width:100%;border-collapse:collapse;margin-top:14px;background:#111715}td,th{border:1px solid #293631;padding:8px;font-size:13px;text-align:left}th{color:#62E3B9;background:#17201D}td{color:#fff}</style>
      </head><body>
      <h1>ChiiTech Audit Report</h1>
      <p><b>Company:</b> ${escapeHtml(currentCompany()?.name||'')} &nbsp; <b>Generated:</b> ${new Date().toLocaleString()}</p>
      <p><b>Audit confidence:</b> ${score}% &nbsp; <b>Opinion:</b> ${opinion.label}</p>
      <h3>Activity log</h3>
      <table><tr><th>Time</th><th>Action</th><th>Detail</th><th>User</th><th>Hash</th></tr>
      ${state.auditLog.map(l=>`<tr><td>${new Date(l.time).toLocaleString()}</td><td>${escapeHtml(l.action)}</td><td>${escapeHtml(l.details)}</td><td>${escapeHtml(l.user)}</td><td>${escapeHtml(l.hash)}</td></tr>`).join('')}
      </table>
      </body></html>`);
    win.document.close();
  }
  addAuditLog('audit.export', `Audit report exported (${format.toUpperCase()})`);
  toast('Export ready');
}

/* ================= GROWTH ENGINE ================= */
function setGrowthMode(mode){
  if(!canAccess('analytics')){ toast('Only admins or workers with Data analysis access can change this'); return; }
  state.growth.mode = mode;
  saveState();
  renderGrowth();
}
function setGrowthChartStyle(style){
  state.growth.chartStyle = style;
  saveState();
  renderGrowth();
}
function saveManualOverrides(){
  state.growth.manualCashflow = Number(document.getElementById('man-cashflow').value)||0;
  state.growth.manualCredit = document.getElementById('man-credit').value;
  addAuditLog('growth.manual_override', `Analyst set cash forecast to ${fmtN(state.growth.manualCashflow)}, credit readiness to ${state.growth.manualCredit}`);
  renderGrowth();
  toast('Analyst overrides saved');
}

function renderGrowth(){
  document.querySelectorAll('#mode-select .chip-opt').forEach(el=>el.classList.toggle('active', el.dataset.mode===state.growth.mode));
  document.querySelectorAll('#g-chart-type .chip-opt').forEach(el=>el.classList.toggle('active', el.dataset.chart===state.growth.chartStyle));
  document.getElementById('manual-panel').classList.toggle('hidden', state.growth.mode!=='manual');
  const modeAllowed = canAccess('analytics');
  document.getElementById('mode-select').style.pointerEvents = modeAllowed ? 'auto' : 'none';
  document.getElementById('mode-select').style.opacity = modeAllowed ? '1' : '0.5';

  const now = Date.now();
  const last7 = state.sales.filter(s=>s.time >= now - 7*86400000);
  const avgDaily = last7.reduce((a,s)=>a+s.total,0) / 7;
  const autoForecast = avgDaily * 30;
  const forecast30 = state.growth.mode==='manual' && state.growth.manualCashflow ? state.growth.manualCashflow : autoForecast;
  animateStatNumber('g-cashflow', forecast30, fmtN);

  const weeks = [1,2,3,4].map(w=>avgDaily*7*(1 + (w-1)*0.03));
  const weekLabels = ['Wk 1','Wk 2','Wk 3','Wk 4'];

  const wrapEl = document.getElementById('g-chart-canvas-wrap');
  const isoEl = document.getElementById('g-iso-chart');
  if(state.growth.chartStyle==='3d'){
    wrapEl.classList.add('hidden'); isoEl.classList.remove('hidden');
    renderIsoBars('g-iso-chart', weekLabels, weeks);
  } else {
    wrapEl.classList.remove('hidden'); isoEl.classList.add('hidden');
    if(state.growth.chartStyle==='doughnut'){
      chiDoughnut('g-chart', { labels: weekLabels, values: weeks, centerLabel: fmtN(weeks.reduce((a,b)=>a+b,0)) });
    } else if(state.growth.chartStyle==='line'){
      chiLine('g-chart', { labels: weekLabels, series:[{label:'Projected cash', data: weeks}] });
    } else {
      chiBar('g-chart', { labels: weekLabels, series:[{label:'Projected cash', data: weeks}] });
    }
  }

  const qtyByProduct = {};
  state.sales.forEach(s=>{ (s.items||[{name:s.productName,qty:s.qty}]).forEach(it=>{
    qtyByProduct[it.name] = (qtyByProduct[it.name]||0) + it.qty;
  })});
  const best = Object.entries(qtyByProduct).sort((a,b)=>b[1]-a[1])[0];
  document.getElementById('g-bestseller').textContent = best ? `${best[0]} (${best[1]} sold)` : 'Not enough data yet';

  const score = computeHealthScore();
  const daysActive = new Set(state.sales.map(s=>new Date(s.time).toDateString())).size;
  const autoReadiness = daysActive >= 5 && score >= 70 ? 'Bankable' : daysActive>=2 ? 'Building' : 'Not yet';
  const readiness = state.growth.mode==='manual' && state.growth.manualCredit ? state.growth.manualCredit : autoReadiness;
  document.getElementById('g-credit').textContent = readiness;

  renderGrowthPlaybooks(qtyByProduct, best, now);
  renderChurnTable(now);
  renderProductPerformanceChart();
}

function renderBI(){
  // MAP ChiiTech STATE to BI ENGINE INPUT CONTRACT
  const biInput = {
    products: state.products || [],
    customers: state.customers || [],
    sales: state.sales || [],
    expenses: state.expenses || []
  };

  // RUN BI ENGINE
  const biResult = biEngine(biInput);

  // BUILD HTML for each intelligence section
  let html = '';

  // 1. FINANCIAL OVERVIEW
  const fin = biResult.verified.financial;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Financial Overview</h2></div>`;
  html += `<div class="stat"><div class="label">Total Revenue</div><div class="value" id="bi-revenue">₦` + (fin.revenue || 0).toLocaleString('en-NG') + `\</div><div class="stat-foot">Recorded sales revenue</div></div>`;
  html += `<div class="stat"><div class="label">Gross Profit</div><div class="value" id="bi-gross-profit">₦` + (fin.grossProfit !== null ? fin.grossProfit.toLocaleString('en-NG') : 'N/A') + `\</div><div class="stat-foot">Revenue minus COGS where cost data available</div></div>`;
  html += `<div class="stat"><div class="label">Operating Profit</div><div class="value" id="bi-operating-profit">₦` + (fin.operatingProfit !== null ? fin.operatingProfit.toLocaleString('en-NG') : 'N/A') + `\</div><div class="stat-foot">Gross profit minus operating expenses</div></div>`;
  html += `<div class="stat"><div class="label">Profit Margin</div><div class="value" id="bi-profit-margin">` + (fin.profitMargin !== null ? fin.profitMargin.toFixed(1) + '%' : 'N/A') + `\</div><div class="stat-foot">Gross profit / revenue</div></div>`;
  html += `<div class="stat"><div class="label">Net Profit</div><div class="value" id="bi-net-profit">N/A</div><div class="stat-foot">Requires tax data from Supabase</div></div>`;
  html += `</div>`;

  // 2. SALES INTELLIGENCE
  const sales = biResult.verified.sales;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Sales Intelligence</h2></div>`;
  html += `<div class="stat"><div class="label">Sales Volume</div><div class="value" id="bi-sales-volume">` + (sales.volume || 0) + `\</div><div class="stat-foot">Number of transactions</div></div>`;
  html += `<div class="stat"><div class="label">Total Revenue</div><div class="value" id="bi-sales-revenue">₦` + (sales.revenue || 0).toLocaleString('en-NG') + `\</div><div class="stat-foot">Sum of sale totals</div></div>`;
  html += `<div class="stat"><div class="label">Average Transaction Value</div><div class="value" id="bi-avg-txn">₦` + (sales.averageTransactionValue || 0).toLocaleString('en-NG') + `\</div><div class="stat-foot">Revenue / transaction count</div></div>`;
  html += `<div class="stat"><div class="label">Growth Indicator</div><div class="value" id="bi-growth-direction">` + (sales.growthIndicator ? sales.growthIndicator.direction : 'stable') + `\</div><div class="stat-foot">` + (sales.growthIndicator ? sales.growthIndicator.percentage + '%' : '') + `\</div></div>`;
  html += `<div class="stat"><div class="label">Best-Selling Products</div><div class="value" id="bi-best-products">` + (sales.bestProducts && sales.bestProducts.length > 0 ? sales.bestProducts.slice(0,3).map(p=>p.name).join(', ') : 'No data') + `\</div><div class="stat-foot">Top performers by quantity</div></div>`;
  html += `<div class="stat"><div class="label">Seasonal Pattern</div><div class="value" id="bi-seasonal">` + (sales.seasonalPatterns || 'No data') + `\</div><div class="stat-foot">Based on quarterly comparison</div></div>`;
  html += `<div class="stat"><div class="label">Period Comparison</div><div class="value" id="bi-period-comparison">` + (sales.periodComparison ? sales.periodComparison.direction : 'N/A') + `\</div><div class="stat-foot">Three-period comparison</div></div>`;
  html += `<div class="stat"><div class="label">Revenue Concentration</div><div class="value" id="bi-concentration">` + (biResult.verified.risk.revenueConcentration.concentration) + `\</div><div class="stat-foot">HHI: ` + biResult.verified.risk.revenueConcentration.herfindalIndex.toFixed(4) + `\</div></div>`;
  html += `<div class="stat"><div class="label">Repeat Purchase Rate</div><div class="value" id="bi-repeat-rate">` + (biResult.verified.customer.repeatPurchaseRate * 100).toFixed(1) + `%</div><div class="stat-foot">Customers with 2+ purchases</div></div>`;
  html += `<div class="stat"><div class="label">Customer Concentration (HHI)</div><div class="value" id="bi-customer-hhi">` + biResult.verified.risk.customerConcentration.herfindalIndex.toFixed(4) + `\</div><div class="stat-foot">Lower = more fragmented</div></div>`;
  html += `<div class="stat"><div class="label">Purchase Frequency</div><div class="value" id="bi-purchase-freq">` + (sales.purchaseFrequency || 'unknown') + `\</div><div class="stat-foot">Based on total purchases / customers</div></div>`;
  (() => {
    const custCount = Number(sales.totalCustomers || 0);
    const revPerCust = custCount > 0 ? '₦' + ((sales.revenue || 0) / custCount).toLocaleString('en-NG', {maximumFractionDigits: 2}) : 'N/A';
    const foot = custCount > 0 ? 'Average spending per customer' : 'No customer records';
    html += `<div class="stat"><div class="label">Revenue per Customer</div><div class="value" id="bi-revenue-per-customer">` + revPerCust + `</div><div class="stat-foot">` + foot + `</div></div>`;
  })();
  html += `<div class="section-footer">Data based on ` + (state.sales ? state.sales.length : 0) + ` sales transactions</div>`;
  html += `<\/div>`;

  // 3. CUSTOMER INTELLIGENCE
  const customer = biResult.verified.customer;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Customer Intelligence</h2></div>`;
  html += `<div class="stat"><div class="label">Total Customers</div><div class="value" id="bi-total-customers">` + (customer.totalCustomers || 0) + `\</div><div class="stat-foot">Identifiable customer records</div></div>`;
  html += `<div class="stat"><div class="label">New Customers</div><div class="value" id="bi-new-customers">` + (customer.newCustomers || 0) + `\</div><div class="stat-foot">Customers without repeat history</div></div>`;
  html += `<div class="stat"><div class="label">Returning Customers</div><div class="value" id="bi-returning-customers">` + (customer.returningCustomers || 0) + `\</div><div class="stat-foot">Customers with 2+ purchases</div></div>`;
  html += `<div class="stat"><div class="label">Repeat Purchase Rate</div><div class="value" id="bi-repeat-rate2">` + (customer.repeatPurchaseRate * 100).toFixed(1) + `%</div><div class="stat-foot">Based on customer-matching between sales and customers arrays</div></div>`;
  html += `<div class="stat"><div class="label">Average Spending</div><div class="value" id="bi-avg-spending">₦` + (customer.averageSpending ? customer.averageSpending.toLocaleString('en-NG') : 'N/A') + `\</div><div class="stat-foot">Total spending / customer count</div></div>`;
  html += `<div class="stat"><div class="label">Customer Concentration (HHI)</div><div class="value" id="bi-cust-hhi">` + (biResult.verified.risk.riskLevels ? Object.values(biResult.verified.risk.riskLevels)[0] : 'N/A') + `\</div><div class="stat-foot">` + (biResult.verified.risk.riskLevels ? (biResult.verified.risk.riskLevels.customerConcentration || 'N/A') : 'N/A') + `\</div></div>`;
  html += `<div class="stat"><div class="label">Retention Indicators</div><div class="value" id="bi-retention">` + (customer.retentionIndicators ? customer.retentionIndicators.join(', ') : 'N/A') + `\</div><div class="stat-foot">Evidence-supported insights</div></div>`;
  html += `<div class="stat"><div class="label">Purchase Frequency</div><div class="value" id="bi-purchase-freq2">` + (customer.purchaseFrequency || 'unknown') + `\</div><div class="stat-foot">Based on avg purchases per customer</div></div>`;
  html += `<div class="section-footer">Data based on ` + (state.customers ? state.customers.length : 0) + ` customer records</div>`;
  html += `<\/div>`;

  // 4. PRODUCT INTELLIGENCE
  const product = biResult.verified.product;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Product Intelligence</h2></div>`;
  html += `<div class="stat"><div class="label">Best-Selling Products</div><div class="value" id="bi-best-selling">` + (product.bestSelling && product.bestSelling.length > 0 ? product.bestSelling.slice(0,3).map(p=>p.name + ' (₦' + p.totalRevenue.toLocaleString() + ')').join(', ') : 'No data') + `\</div><div class="stat-foot">By total quantity sold</div></div>`;
  html += `<div class="stat"><div class="label">Slow-Moving Products</div><div class="value" id="bi-slow-moving">` + (product.slowMoving && product.slowMoving.length > 0 ? product.slowMoving.slice(0,3).map(p=>p.name).join(', ') : 'No data') + `\</div><div class="stat-foot">Low or no sales activity</div></div>`;
  html += `<div class="stat"><div class="label">Product Revenue</div><div class="value" id="bi-product-revenue">` + (product.productRevenue && Object.keys(product.productRevenue).length > 0 ? Object.entries(product.productRevenue).slice(0,3).map(([name, rev])=>name + ': ₦' + rev.toLocaleString()).join(', ') : 'No data') + `\</div><div class="stat-foot">Revenue by product</div></div>`;
  html += `<div class="stat"><div class="label">Product Margins</div><div class="value" id="bi-product-margins">` + (product.productMargins && Object.keys(product.productMargins).length > 0 ? Object.entries(product.productMargins).slice(0,3).map(([name, margin])=>name + ': ' + (margin !== null ? margin + '%' : 'N/A')).join(', ') : 'No cost data') + `\</div><div class="stat-foot">` + (product.costDataCoverage || '0') + `% of products have cost data</div></div>`;
  html += `<div class="stat"><div class="label">Low-Stock Products</div><div class="value" id="bi-low-stock">` + (product.lowStock && product.lowStock.length > 0 ? product.lowStock.map(p=>p.name).join(', ') : 'No products below reorder') + `\</div><div class="stat-foot">Stock ≤ reorder level</div></div>`;
  html += `<div class="stat"><div class="label">Stock Availability</div><div class="value" id="bi-stock-avail">` + (product.stockAvailability || 'unknown') + `\</div><div class="stat-foot">Overall inventory assessment</div></div>`;
  html += `<div class="stat"><div class="label">Cost Data Coverage</div><div class="value" id="bi-cost-coverage">` + (product.costDataCoverage || 0) + `%</div><div class="stat-foot">Products with cost records</div></div>`;
  html += `<div class="section-footer">Data based on ` + (state.products ? state.products.length : 0) + ` product records</div>`;
  html += `<\/div>`;

  // 5. OPERATIONAL INTELLIGENCE
  const operational = biResult.verified.operational;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Operational Intelligence</h2></div>`;
  html += `<div class="stat"><div class="label">Outstanding Items</div><div class="value" id="bi-outstanding">` + (operational.outstandingItems && operational.outstandingItems.length > 0 ? operational.outstandingItems.length : 0) + `\</div><div class="stat-foot">Products at or below reorder level</div></div>`;
  html += `<div class="stat"><div class="label">Flagged Expense Issues</div><div class="value" id="bi-flagged-issues">` + (operational.openIssues && operational.openIssues.length > 0 ? operational.openIssues.length : 0) + `\</div><div class="stat-foot">Expenses marked for review</div></div>`;
  html += `<div class="stat"><div class="label">Low-Stock Products</div><div class="value" id="bi-operational-low-stock">` + (operational.lowStock && operational.lowStock.length > 0 ? operational.lowStock.map(p=>p.name).join(', ') : 'No low-stock products') + `\</div><div class="stat-foot">Products needing replenishment</div></div>`;
  html += `<div class="stat"><div class="label">Replenishment Indicators</div><div class="value" id="bi-replenish">` + (operational.replenishmentIndicators && operational.replenishmentIndicators.length > 0 ? operational.replenishmentIndicators.join('; ') : 'No indicators') + `\</div><div class="stat-foot">Evidence-supported alerts</div></div>`;
  html += `<div class="stat"><div class="label">Operational Inefficiencies</div><div class="value" id="bi-inefficiencies">` + (operational.operationalInefficiencies && operational.operationalInefficiencies.length > 0 ? operational.operationalInefficiencies.join('; ') : 'No identified inefficiencies') + `\</div><div class="stat-foot">Data-supported observations</div></div>`;
  html += `<div class="section-footer">Data based on ` + (state.products ? state.products.length : 0) + ` products and ` + (state.expenses ? state.expenses.length : 0) + ` expenses</div>`;
  html += `<\/div>`;

  // 6. BUSINESS RISK
  const risk = biResult.verified.risk;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Business Risk</h2></div>`;
  html += `<div class="stat"><div class="label">Customer Concentration</div><div class="value" id="bi-cust-risk">` + (risk.riskLevels ? risk.riskLevels.customerConcentration : 'N/A') + `\</div><div class="stat-foot">Low / Moderate / High</div></div>`;
  html += `<div class="stat"><div class="label">Revenue Concentration</div><div class="value" id="bi-rev-risk">` + (risk.riskLevels ? risk.riskLevels.revenueConcentration : 'N/A') + `\</div><div class="stat-foot">Low / Moderate / High</div></div>`;
  html += `<div class="stat"><div class="label">Product Concentration</div><div class="value" id="bi-prod-risk">` + (risk.riskLevels ? risk.riskLevels.productConcentration : 'N/A') + `\</div><div class="stat-foot">Low / Moderate / High</div></div>`;
  html += `<div class="stat"><div class="label">Declining Sales</div><div class="value" id="bi-declining-sales">` + (risk.decliningSales ? 'Yes — ' + risk.decliningSales : 'No') + `\</div><div class="stat-foot">Three-period comparison</div></div>`;
  html += `<div class="stat"><div class="label">Expense Anomalies</div><div class="value" id="bi-exp-anomalies">` + (risk.expenseAnomalies && risk.expenseAnomalies.length > 0 ? risk.expenseAnomalies.length : 0) + `\</div><div class="stat-foot">Flagged expense records</div></div>`;
  html += `<div class="stat"><div class="label">Stock-Related Risks</div><div class="value" id="bi-stock-risk">` + (risk.stockRelatedRisks && risk.stockRelatedRisks.length > 0 ? risk.stockRelatedRisks.length : 0) + `\</div><div class="stat-foot">Products at stockout risk</div></div>`;
  html += `<div class="stat"><div class="label">Incomplete Records</div><div class="value" id="bi-incomplete">` + (risk.incompleteRecords && risk.incompleteRecords.length > 0 ? risk.incompleteRecords.length : 0) + `\</div><div class="stat-foot">Missing data items</div></div>`;
  html += `<div class="stat"><div class="label">Risk Level Summary</div><div class="value" id="bi-risk-summary">` + (risk.riskLevels ? Object.entries(risk.riskLevels).filter(([k,v])=>v&&v!=='low').map(([k,v])=>k+': '+v).join(', ') : 'All low') + `\</div><div class="stat-foot">Overall risk assessment</div></div>`;
  html += `<div class="section-footer">Data based on available customer, sales, product and expense records</div>`;
  html += `<\/div>`;

  // 7. PERFORMANCE INDICATORS
  const performance = biResult.verified.performance;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Performance Indicators</h2></div>`;
  (() => {
    const tr = performance.kpis && performance.kpis.find(k=>k.name==='totalRevenue');
    const gross = tr ? Number(tr.grossSales ?? tr.value ?? 0) : 0;
    const net = tr ? Number(tr.netSales ?? gross) : 0;
    const vat = tr ? Number(tr.vatTotal ?? (gross-net)) : 0;
    html += `<div class="kpi-row"><div class="kpi"><div class="kpi-label">Gross Sales (VAT-inclusive)</div><div class="kpi-value" id="bi-kpi-revenue">₦` + gross.toLocaleString('en-NG') + `</div><div class="kpi-foot">Net ₦` + net.toLocaleString('en-NG') + ` + VAT ₦` + vat.toLocaleString('en-NG') + `</div></div>`;
  })();
  html += `<div class="kpi"><div class="kpi-label">Average Transaction Value</div><div class="kpi-value" id="bi-kpi-avg-txn">₦` + (performance.kpis && performance.kpis.some(k=>k.name==='averageTransactionValue') ? performance.kpis.find(k=>k.name==='averageTransactionValue').value : 0).toLocaleString('en-NG') + `\</div><div class="kpi-foot">Revenue / transaction count</div></div>`;
  (() => {
    const gm = performance.kpis && performance.kpis.find(k=>k.name==='grossMargin');
    const gmVal = gm && gm.value !== null && gm.value !== undefined ? (Math.round(gm.value * 100) / 100) + '%' : 'N/A';
    const gmFoot = gm && gm.grossProfit !== null && gm.grossProfit !== undefined ? 'Gross profit ₦' + Number(gm.grossProfit).toLocaleString('en-NG') + ' (matched sales only)' : 'Revenue minus COGS (matched sales only)';
    html += `<div class="kpi"><div class="kpi-label">Gross Margin</div><div class="kpi-value" id="bi-kpi-gm">` + gmVal + `</div><div class="kpi-foot">` + gmFoot + `</div></div>`;
  })();
  html += `<div class="kpi"><div class="kpi-label">Repeat Purchase Rate</div><div class="kpi-value" id="bi-kpi-rr">` + (performance.kpis && performance.kpis.some(k=>k.name==='repeatPurchaseRate') ? Math.round(performance.kpis.find(k=>k.name==='repeatPurchaseRate').value * 100) / 100 : 0) + `%</div><div class="kpi-foot">Customers with 2+ purchases</div></div>`;
  html += `<div class="kpi"><div class="kpi-label">Customer Concentration HHI</div><div class="kpi-value" id="bi-kpi-cust-hhi">` + (performance.kpis && performance.kpis.some(k=>k.name==='customerConcentrationHHI') ? performance.kpis.find(k=>k.name==='customerConcentrationHHI').value : 0) + `\</div><div class="kpi-foot">HHI: lower = more fragmented</div></div>`;
  html += `<div class="section-footer">Each KPI includes: name, value, calculation method, relevant period, data coverage, interpretation, limitations</div>`;
  html += `<\/div>`;

  // 8. GROWTH OPPORTUNITIES
  const opportunity = biResult.verified.opportunity;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Growth Opportunities</h2></div>`;
  html += `<div class="opportunity-list">`;
  if(opportunity.opportunities && opportunity.opportunities.length > 0){
    opportunity.opportunities.slice(0,5).forEach((opp, i)=> {
      const typeClass = opp.type === 'observed' ? 'observed' : opp.type === 'evidenceSupported' ? 'evidence-supported' : 'hypothesis';
      html += `<div class="opportunity-item ` + typeClass + `"><div class="opportunity-title">` + opp.title + `</div><div class="opportunity-evidence">` + (opp.evidence || 'N/A') + `</div>` + (opp.recommendation ? `<div class="opportunity-recommendation">Recommendation: ` + opp.recommendation + `</div>` : '') + (opp.hypothesis ? `<div class="opportunity-hypothesis">Hypothesis: ` + opp.hypothesis + `</div>` : '') + `</div>`;
    });
  } else {
    html += 'No opportunities identified with current data';
  }
  html += `\</div><div class="section-footer">Distinguishes: 1) Observed facts 2) Evidence-supported recommendations 3) Hypotheses requiring additional information</div>`;
  html += `\</div>`;

  // INSERT ALL SECTIONS INTO THE PAGE
  const biContainer = document.getElementById('bi-container');
  if(biContainer){
    biContainer.innerHTML = html;
  }
}

/** Splits time into buckets for the given timeframe, each with a label
 *  and a [start,end) range in epoch ms. Used to bucket sales for the
 *  multi-product performance chart — the same shape of function works
 *  whether the "bucket" is a year or a second. */
function computeTimeframeBuckets(tf){
  const buckets = [];
  const push = (label, start, end) => buckets.push({label, start, end});
  const now = new Date();
  if(tf==='5y'){
    for(let i=4;i>=0;i--){
      const y = new Date(now); y.setFullYear(now.getFullYear()-i, 0, 1); y.setHours(0,0,0,0);
      const yEnd = new Date(y); yEnd.setFullYear(y.getFullYear()+1);
      push(String(y.getFullYear()), y.getTime(), yEnd.getTime());
    }
  } else if(tf==='1y'){
    for(let i=11;i>=0;i--){
      const d = new Date(now); d.setDate(1); d.setMonth(now.getMonth()-i); d.setHours(0,0,0,0);
      const dEnd = new Date(d); dEnd.setMonth(d.getMonth()+1);
      push(d.toLocaleDateString('en-NG',{month:'short'}), d.getTime(), dEnd.getTime());
    }
  } else if(tf==='month'){
    for(let i=29;i>=0;i--){
      const d = new Date(now); d.setHours(0,0,0,0); d.setDate(now.getDate()-i);
      push(String(d.getDate()), d.getTime(), d.getTime()+86400000);
    }
  } else if(tf==='day'){
    for(let i=23;i>=0;i--){
      const d = new Date(now); d.setMinutes(0,0,0); d.setHours(now.getHours()-i);
      push(d.getHours()+':00', d.getTime(), d.getTime()+3600000);
    }
  } else if(tf==='hour'){
    for(let i=59;i>=0;i--){
      const d = new Date(now); d.setSeconds(0,0); d.setMinutes(now.getMinutes()-i);
      push(':'+String(d.getMinutes()).padStart(2,'0'), d.getTime(), d.getTime()+60000);
    }
  } else if(tf==='minute'){
    for(let i=59;i>=0;i--){
      const t = now.getTime()-i*1000;
      push(String(new Date(t).getSeconds()).padStart(2,'0')+'s', t, t+1000);
    }
  } else { // 'week' default
    for(let i=6;i>=0;i--){
      const d = new Date(now); d.setHours(0,0,0,0); d.setDate(now.getDate()-i);
      push(d.toLocaleDateString('en-NG',{weekday:'short'}), d.getTime(), d.getTime()+86400000);
    }
  }
  return buckets;
}

function setProductTimeframe(tf){
  state.growth.productTimeframe = tf;
  saveState();
  renderProductPerformanceChart();
}

/** One line per product (top 6 by units sold, so the chart stays
 *  readable), showing units sold per bucket across whichever timeframe
 *  is selected. */
function renderProductPerformanceChart(){
  const tf = state.growth.productTimeframe || 'week';
  const sel = document.getElementById('g-product-timeframe');
  if(sel) sel.value = tf;
  const buckets = computeTimeframeBuckets(tf);

  const qtyByProduct = {};
  state.sales.forEach(s=>(s.items||[]).forEach(it=>{ qtyByProduct[it.name]=(qtyByProduct[it.name]||0)+it.qty; }));
  let names = Object.entries(qtyByProduct).sort((a,b)=>b[1]-a[1]).slice(0,6).map(e=>e[0]);
  if(!names.length) names = state.products.slice(0,6).map(p=>p.name);

  const series = names.map(name=>({
    label: name,
    fill: false,
    data: buckets.map(b=> state.sales.reduce((sum,s)=>{
      if(s.time<b.start || s.time>=b.end) return sum;
      const item = (s.items||[]).find(it=>it.name===name);
      return sum + (item ? item.qty : 0);
    },0))
  }));
  chiLine('g-product-chart', { labels: buckets.map(b=>b.label), series });
}

function renderGrowthPlaybooks(qtyByProduct, best, now){
  const sales=[], marketing=[], finance=[], operations=[];
  const lowStock = state.products.filter(p=>p.stock<=p.reorder);
  const worst = Object.entries(qtyByProduct).sort((a,b)=>a[1]-b[1])[0];

  if(best) sales.push(`Bundle your top seller "${escapeHtml(best[0])}" with a slower-moving item to lift average basket size.`);
  if(worst && worst[0]!==best?.[0]) sales.push(`"${escapeHtml(worst[0])}" is your slowest seller — consider a short discount or retiring it.`);
  if(!sales.length) sales.push('Record a few more sales to unlock sales-pillar suggestions.');

  const channels = {};
  state.orders.forEach(o=>{ channels[o.channel] = (channels[o.channel]||0)+1; });
  const topChannel = Object.entries(channels).sort((a,b)=>b[1]-a[1])[0];
  if(topChannel) marketing.push(`Most remote orders come through ${escapeHtml(topChannel[0])} — focus promotions there.`);
  const stale = state.customers.filter(c=>c.lastPurchase && (now-c.lastPurchase)/86400000>14);
  if(stale.length) marketing.push(`${stale.map(c=>escapeHtml(c.name)).join(', ')} haven't bought in 2+ weeks — a personal WhatsApp offer usually wins them back.`);
  if(!marketing.length) marketing.push('Log a few remote orders to unlock marketing-pillar suggestions.');

  const flagged = state.expenses.filter(e=>e.flag);
  if(flagged.length) finance.push(`${flagged.length} expense(s) are flagged — clearing these improves your audit confidence and credit readiness.`);
  const debts = state.customers.filter(c=>c.balanceDue>0);
  if(debts.length) finance.push(`${fmtN(debts.reduce((a,c)=>a+c.balanceDue,0))} is owed by ${debts.length} customer(s) — a same-week reminder recovers debt fastest.`);
  finance.push('Check the Tax page before month-end so VAT/WHT never comes as a surprise.');

  if(lowStock.length) operations.push(`Reorder ${lowStock.map(p=>escapeHtml(p.name)).join(', ')} before you run out and lose sales.`);
  if(state.team.length<=1) operations.push('You\u2019re running this alone — assigning a Sales or Expenses department to a worker frees you up for growth work.');
  if(!operations.length) operations.push('Operations look steady — no urgent restocking needed.');

  const section = (title, items) => `
    <div style="margin-bottom:16px;">
      <div class="card-title" style="font-size:12.5px;color:var(--neon);text-transform:uppercase;letter-spacing:0.4px;margin-bottom:8px;">${title}</div>
      ${items.map(i=>`<div class="playbook">${i}</div>`).join('')}
    </div>`;
  document.getElementById('g-playbooks').innerHTML =
    section('Sales', sales) + section('Marketing', marketing) + section('Finance', finance) + section('Operations', operations);
}

function renderChurnTable(now){
  document.getElementById('g-churn-table').innerHTML = state.customers.map(c=>{
    const days = c.lastPurchase ? Math.floor((now-c.lastPurchase)/86400000) : null;
    const tier = customerTier(c, now);
    const risk = tier==='AtRisk' ? 'High' : tier==='New' ? 'New' : days!==null && days>7 ? 'Watch' : 'Low';
    const badge = risk==='High'?'badge-danger':risk==='Watch'?'badge-warn':'badge-ok';
    return `<tr><td>${escapeHtml(c.name)}</td><td>${fmtN(c.totalSpent)}</td><td>${days===null?'—':days}</td>
      <td><span class="badge ${badge}">${risk}</span></td></tr>`;
  }).join('') || `<tr><td colspan="4" class="text-muted">No customers yet.</td></tr>`;
}

/* ================= TEAM & DEPARTMENTS ================= */
/** Workers no longer get their account created by the admin (see
 *  joinAsWorker() in auth.js for why — a company_admin's browser can't
 *  safely create another Supabase Auth account without hijacking its
 *  own session). This just renders the checklist an admin uses to
 *  assign departments to someone who's already joined with the company
 *  code, via the "Edit access" control in renderTeam() below. */
function renderDeptChecklist(containerId, checked){
  const el = document.getElementById(containerId||'dept-checklist');
  if(!el) return;
  const checkedSet = new Set(checked||[]);
  el.innerHTML = DEPARTMENTS.map(d=>`
    <label class="dept-check"><input type="checkbox" value="${d.id}" ${checkedSet.has(d.id)?'checked':''}> <i class="ti ${d.icon}"></i> ${d.label}</label>
  `).join('');
}

/** Toggles the little inline department-editor under a worker's row
 *  open/closed, pre-checking whatever they currently have. */
function toggleDeptEditor(memberId){
  const row = document.getElementById('dept-editor-'+memberId);
  if(!row) return;
  const opening = row.classList.contains('hidden');
  document.querySelectorAll('[id^="dept-editor-"]').forEach(el=>el.classList.add('hidden'));
  if(opening){
    const m = state.team.find(x=>x.id===memberId);
    renderDeptChecklist('dept-checklist-'+memberId, m ? m.departments : []);
    row.classList.remove('hidden');
  }
}

function saveWorkerDepartments(memberId){
  const m = state.team.find(x=>x.id===memberId);
  if(!m) return;
  const departments = Array.from(document.querySelectorAll(`#dept-checklist-${memberId} input:checked`)).map(i=>i.value);
  if(!departments.length){ toast('Tick at least one department'); return; }
  m.departments = departments;
  addAuditLog('team.departments_change', `Set ${m.name}'s access to ${departments.map(deptLabel).join(', ')}`);
  document.getElementById('dept-editor-'+memberId).classList.add('hidden');
  renderTeam();
  toast('Access updated');
}

function toggleWorkerStatus(memberId){
  const m = state.team.find(x=>x.id===memberId);
  if(!m) return;
  m.active = !m.active;
  addAuditLog('team.status_change', `${m.name} ${m.active ? 'reactivated' : 'deactivated'}`);
  renderTeam();
}

function renderTeam(){
  const company = currentCompany();
  document.getElementById('team-code').textContent = company ? company.code : '—';
  renderDeptChecklist('invite-depts', []);
  const q = (document.getElementById('team-search').value || '').trim().toLowerCase();
  const members = state.team.filter(m=>!q || (m.name||'').toLowerCase().includes(q) || (m.email||'').toLowerCase().includes(q));
  document.getElementById('team-table').innerHTML = members.map(m=>{
    const isAuditor = m.role==='auditor';
    const roleLabel = m.role==='company_admin' ? 'Admin' : isAuditor ? 'Auditor' : 'Worker';
    const actionBtns = m.role==='company_admin' ? '' :
      isAuditor ? `<button class="btn btn-sm" onclick="toggleWorkerStatus('${m.id}')" style="margin-left:4px;">${m.active!==false?'Pause':'Reactivate'}</button>${m.active===false?` <button class="btn btn-sm btn-primary" onclick="approveWorker('${m.id}')" style="margin-left:4px;">Approve</button>`:''}`
      : `<button class="btn btn-sm" onclick="toggleDeptEditor('${m.id}')">Edit access</button> <button class="btn btn-sm" onclick="toggleWorkerStatus('${m.id}')" style="margin-left:4px;">${m.active!==false?'Pause':'Reactivate'}</button>${m.active===false?` <button class="btn btn-sm btn-primary" onclick="approveWorker('${m.id}')" style="margin-left:4px;">Approve</button>`:''} <button class="btn btn-sm" onclick="removeWorker('${m.id}')" style="margin-left:4px;">Remove</button>`;
    return `<tr>
      <td>${escapeHtml(m.name)}</td><td>${escapeHtml(m.email)}</td>
      <td>${roleLabel}</td>
      <td>${isAuditor ? '<span class="dept-badge on">Read-only audit</span>'
        : m.departments.includes('all') ? '<span class="dept-badge on">All access</span>'
          : m.departments.length ? m.departments.map(d=>`<span class="dept-badge on">${escapeHtml(deptLabel(d))}</span>`).join('')
          : '<span class="text-muted" style="font-size:11px;">No access assigned yet</span>'}</td>
      <td>${m.active!==false ? '<span class="badge badge-ok">Active</span>' : '<span class="badge badge-muted">Paused</span>'}</td>
      <td>${actionBtns}</td>
    </tr>
    ${!isAuditor && m.role!=='company_admin' ? `<tr id="dept-editor-${m.id}" class="hidden"><td colspan="6">
      <div id="dept-checklist-${m.id}" class="dept-checklist"></div>
      <button class="btn btn-sm btn-primary" style="margin-top:8px;" onclick="saveWorkerDepartments('${m.id}')">Save access</button>
    </td></tr>` : ''}`;
  }).join('');
  loadInvitations();
}

/* ---------------- Worker invitations (admin) ---------------- */
async function inviteWorker(){
  const email = document.getElementById('invite-email').value.trim().toLowerCase();
  const departments = Array.from(document.querySelectorAll('#invite-depts input:checked')).map(i=>i.value);
  if(!email || email.indexOf('@') < 0){ toast('Enter a valid worker email.'); return; }
  const {data, error} = await sb.rpc('invite_worker', { p_email: email, p_departments: departments });
  if(error){ toast('Invitation failed: ' + error.message, 4000); return; }
  document.getElementById('invite-status').textContent = 'Invitation created. Share the token with ' + email + ' (see Pending invitations).';
  document.getElementById('invite-email').value = '';
  await refreshBusiness();
}

async function loadInvitations(){
  const el = document.getElementById('invite-table');
  if(!el) return;
  const {data, error} = await sb.from('worker_invitations').select('id,email,token,status,expires_at,created_at').eq('company_id', session.companyId).order('created_at', {ascending:false});
  if(error){ el.innerHTML = `<tr><td colspan="5" class="text-muted">Could not load invitations.</td></tr>`; return; }
  el.innerHTML = (data||[]).map(inv=>`<tr>
    <td>${escapeHtml(inv.email)}</td>
    <td>${inv.status==='pending' ? `<code>${escapeHtml(inv.token)}</code> <button class="btn btn-sm" data-copy="${escapeHtml(inv.token)}" onclick="copyCode(this.dataset.copy)" title="Copy exact token">Copy</button> <button class="btn btn-sm btn-primary" data-link="${escapeHtml(inv.token)}" onclick="copyInviteLink(this.dataset.link)" title="Copy a one-tap link instead of typing" style="margin-left:4px;">Link</button>` : escapeHtml(inv.status)}${inv.status==='pending' && new Date(inv.expires_at) < new Date() ? ' (expired)' : ''}</td>
    <td>${new Date(inv.expires_at).toLocaleDateString('en-NG')}</td>
    <td>${inv.status==='pending' ? `<button class="btn btn-sm" onclick="resendInvitation('${inv.id}')">Resend</button> <button class="btn btn-sm" onclick="revokeInvitation('${inv.id}')" style="margin-left:4px;">Revoke</button>` : ''}</td>
  </tr>`).join('') || `<tr><td colspan="4" class="text-muted">No invitations yet.</td></tr>`;
}

async function resendInvitation(id){
  const {data, error} = await sb.rpc('resend_invitation', { p_invitation_id: id });
  if(error){ toast('Resend failed: ' + error.message, 4000); return; }
  toast('New token issued — share it with the worker.', 5000);
  loadInvitations();
}

async function revokeInvitation(id){
  if(!confirm('Revoke this invitation? The token stops working immediately.')) return;
  const {error} = await sb.rpc('revoke_invitation', { p_invitation_id: id });
  if(error){ toast('Revoke failed: ' + error.message, 4000); return; }
  toast('Invitation revoked.');
  loadInvitations();
}

/** Approve = save the ticked departments (workers), then activate.
 *  Auditors need no departments — read-only by role — just activation. */
async function approveWorker(memberId){
  const m = state.team.find(x=>x.id===memberId);
  if(!m) return;
  if(m.role!=='auditor'){
    const row = document.getElementById('dept-editor-'+memberId);
    if(row && row.classList.contains('hidden')){ toggleDeptEditor(memberId); toast('Tick departments, save, then approve again.'); return; }
    const departments = row ? Array.from(row.querySelectorAll('input:checked')).map(i=>i.value) : null;
    if(departments && departments.length){
      m.departments = departments;
      addAuditLog('team.departments_change', `Set ${m.name}'s access to ${departments.map(deptLabel).join(', ')}`);
    }
    if(!m.departments.length){ toast('Assign at least one department first.'); return; }
  }
  const {error} = await sb.rpc('set_worker_active', { p_profile_id: memberId, p_active: true });
  if(error){ toast('Approval failed: ' + error.message, 4000); return; }
  await refreshBusiness();
  toast(m.role==='auditor' ? 'Auditor approved and activated.' : 'Worker approved and activated.');
}

async function removeWorker(memberId){
  const m = state.team.find(x=>x.id===memberId);
  if(!m) return;
  if(!confirm(`Remove ${m.name} (${m.email}) from the company? Their history stays in the audit log.`)) return;
  const {error} = await sb.rpc('remove_worker', { p_profile_id: memberId });
  if(error){ toast('Remove failed: ' + error.message, 4000); return; }
  await refreshBusiness();
  toast('Worker removed.');
}

/* ================= AUDITOR ACCESS (admin-side invitation management) ======
   Lets a company_admin invite an external accountant/auditor by email.
   Invitations live in auditor_invites (token + expiry); the auditor signs
   in with their own account and lands read-only — see loginAuditor() in
   auth.js, and renderAuditorCommandCenter() above for what they see. */
/** Copy an access code exactly — no retyping, no look-alike letter mistakes. */
async function copyCode(text){  try { await navigator.clipboard.writeText(text); toast('Copied — paste it exactly as-is.'); }
  catch(e){
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied — paste it exactly as-is.'); }
    catch(_){ toast('Copy failed — type it carefully, watching I/l and 0/O.', 5000); }
    ta.remove();
  }
}
/** Shareable invitation link: the token rides in the URL, the Join screen
 *  fills it in itself. Send this instead of dictating tokens. */
function copyInviteLink(token){
  const url = window.location.origin + window.location.pathname +
    '?token=' + encodeURIComponent(token);
  copyCode(url);
}
async function inviteAuditorUI(){
  const email = document.getElementById('invite-auditor-email').value.trim().toLowerCase();
  if(!email || email.indexOf('@') < 0){ toast('Enter a valid auditor email.'); return; }
  const {error} = await sb.rpc('invite_auditor', { p_email: email });
  if(error){ toast('Invitation failed: ' + error.message, 4000); return; }
  document.getElementById('auditor-invite-status').textContent = 'Invitation created. Share the token with ' + email + ' (see table).';
  document.getElementById('invite-auditor-email').value = '';
  loadAuditorInvites();
}

async function loadAuditorInvites(){
  const el = document.getElementById('auditor-invite-table');
  if(!el) return;
  const {data, error} = await sb.from('auditor_invites').select('id,email,token,status,expires_at,created_at').eq('company_id', session.companyId).order('created_at', {ascending:false});
  if(error){ el.innerHTML = `<tr><td colspan="4" class="text-muted">Could not load invitations.</td></tr>`; return; }
  el.innerHTML = (data||[]).map(inv=>`<tr>
    <td>${escapeHtml(inv.email)}</td>
    <td>${inv.status==='pending' ? `<code>${escapeHtml(inv.token)}</code> <button class="btn btn-sm" data-copy="${escapeHtml(inv.token)}" onclick="copyCode(this.dataset.copy)" title="Copy exact token">Copy</button> <button class="btn btn-sm btn-primary" data-link="${escapeHtml(inv.token)}" onclick="copyInviteLink(this.dataset.link)" title="Copy a one-tap link instead of typing" style="margin-left:4px;">Link</button>` : escapeHtml(inv.status)}${inv.status==='pending' && new Date(inv.expires_at) < new Date() ? ' (expired)' : ''}</td>
    <td>${new Date(inv.expires_at).toLocaleDateString('en-NG')}</td>
    <td>${inv.status==='pending' ? `<button class="btn btn-sm" onclick="revokeAuditorInvite('${inv.id}')">Revoke</button>` : ''}</td>
  </tr>`).join('') || `<tr><td colspan="4" class="text-muted">No auditor invitations yet.</td></tr>`;
}

async function revokeAuditorInvite(id){
  if(!confirm('Revoke this auditor invitation? The token stops working immediately.')) return;
  const {error} = await sb.rpc('revoke_auditor_invite', { p_invitation_id: id });
  if(error){ toast('Revoke failed: ' + error.message, 4000); return; }
  toast('Auditor invitation revoked.');
  loadAuditorInvites();
}

function renderAuditorAccess(){
  const company = currentCompany();
  document.getElementById('auditor-company-code').textContent = company ? company.code : '—';
  loadAuditorInvites();
}

/* Admin preview of the Auditor Command Center: renders the exact same
   read-only view with the admin's own (full) company data, clearly badged
   as a preview. No session change, no auditor codes needed. */
let auditorPreview = false;
function previewAuditorView(){
  if(!session || session.role!=='company_admin') return;
  auditorPreview = true;
  navStack.push(currentSection);
  currentSection = 'auditor-preview';
  document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
  document.getElementById('sec-auditor').classList.add('active');
  document.getElementById('back-btn').classList.remove('hidden');
  renderAuditorCommandCenter();
  toast('Preview — auditors see exactly this, read-only. Back returns you.');
}

/* ================= BILLING & PAYOUTS =================
   Online collection only (Paystack). Bank-transfer details removed —
   payouts run through the connected provider, never manual account
   capture in the app. */
function connectPaystack(){
  state.payoutConfig.paystackConnected = !state.payoutConfig.paystackConnected;
  addAuditLog('billing.paystack', state.payoutConfig.paystackConnected ? 'Paystack marked as connected (demo)' : 'Paystack disconnected');
  renderBilling();
  toast(state.payoutConfig.paystackConnected
    ? 'Marked as connected. Going live needs your real Paystack API keys wired in by a developer.'
    : 'Paystack disconnected.');
}

function renderBilling(){
  const company = currentCompany();
  const sub = state.subscription || { planId:'free', status:'active', renewsAt:null };
  const plans = (state.plans||[]).filter(p=>p.active);
  const current = plans.find(p=>p.id===sub.planId) || { name:'Free', price:0 };
  document.getElementById('bill-plan-name').textContent = current.name + ' plan';
  document.getElementById('bill-plan-status').textContent =
    `Status: ${sub.status}` + (sub.renewsAt ? ` • renews ${new Date(sub.renewsAt).toLocaleDateString('en-NG')}` : '') +
    (sub.status==='pending' ? ' — payment confirmation in progress.' : '');
  document.getElementById('bill-plans').innerHTML = plans.map(p=>{
    const mine = p.id===sub.planId && sub.status!=='pending';
    const pend = p.id===sub.planId && sub.status==='pending';
    return `<div class="card mb-0" style="${mine?'border-color:var(--neon);':''}">
      <div class="card-title">${escapeHtml(p.name)} — ${p.price?fmtN(p.price)+'/mo':'Free forever'}</div>
      <ul class="about-list" style="font-size:12px;">${(p.features||[]).map(f=>`<li>${escapeHtml(f)}</li>`).join('')}</ul>
      ${mine ? '<span class="badge badge-ok">Current plan</span>'
        : pend ? '<span class="badge badge-warn">Awaiting confirmation</span>'
        : (session.role==='company_admin' ? `<button class="btn btn-sm btn-primary" onclick="requestPlan('${p.id}')">Choose ${escapeHtml(p.name)}</button>` : '')}
    </div>`;
  }).join('');

  const ps = state.payoutConfig.paystackConnected;
  document.getElementById('bill-paystack-status').innerHTML =
    `<span class="dot"></span> ${ps ? 'Connected (demo)' : 'Not connected yet'}`;
  document.getElementById('bill-paystack-status').className = 'payout-status' + (ps ? ' connected' : '');
  document.getElementById('bill-paystack-btn-label').textContent = ps ? 'Disconnect Paystack' : 'Connect Paystack';

  const rows = state.billingHistory||[];
  document.getElementById('bill-history-table').innerHTML = rows.length ? rows.map(b=>`
    <tr><td>${new Date(b.date).toLocaleDateString('en-NG')}</td><td>${escapeHtml(b.description)}</td>
    <td>${fmtN(b.amount)}</td><td><span class="badge ${b.status==='Paid'?'badge-ok':'badge-warn'}">${escapeHtml(b.status)}</span></td></tr>
  `).join('') : `<tr><td colspan="4" class="text-muted">
    No invoices yet — subscription payments will appear here once confirmed.
  </td></tr>`;
}

async function requestPlan(planId){
  if(session.role!=='company_admin') return;
  if(!confirm(`Switch to this plan? Payment is confirmed by the platform before it activates.`)) return;
  const {error} = await sb.rpc('request_plan_change', { p_plan_id: planId });
  if(error){ toast('Request failed: ' + error.message, 4000); return; }
  addAuditLog('billing.plan_requested', 'Requested plan: ' + planId);
  await refreshBusiness();
  toast('Request sent — your plan activates after payment confirmation.');
}
/** Undoes a self-service company deletion — clears the flag set by
 *  soft_delete_company() (see migration 12) so the company, its admin,
 *  and all its data become visible again exactly as they were. Nothing
 *  was ever actually erased, so this is a full, clean restore. */
async function restoreCompany(companyId){
  if(!confirm('Restore this company? The admin and their whole team will regain access immediately.')) return;
  const {error} = await sb.rpc('restore_company', { p_company_id: companyId });
  if(error){ toast('Could not restore: ' + error.message, 4000); return; }
  toast('Company restored');
  platform = await loadPlatform();
  await renderSuperAdmin();
}

async function renderSuperAdmin(){
  const companies = platform.companies || [];
  const salesByCompany = platform.salesByCompany || {};
    if(platform.loadError){
    document.getElementById('sa-table').innerHTML = `<tr><td colspan="7" class="auth-error">Platform data failed to load: ${escapeHtml(platform.loadError)} — sign out and back in; if it persists, contact support.</td></tr>`;
  }
  let totalWorkers=0, totalSales=0, mrr=0, foundingCount=0;
  const planCounts = {};
  const priceByPlan = {};
  (platform.plans||[]).forEach(p=>{ priceByPlan[p.id] = Number(p.price||0); });
  const subByCompany = {};
  (platform.subscriptions||[]).forEach(s=>{ subByCompany[s.company_id] = s; });

  companies.forEach(c=>{
    totalWorkers += Number(c.teamSize||0);
    const salesTotal = salesByCompany[c.id] || 0;
    totalSales += salesTotal;
    const sub = subByCompany[c.id];
    const key = (sub ? sub.plan_id : (c.plan||'').toLowerCase());
    if(sub && sub.status==='active') mrr += priceByPlan[sub.plan_id] || 0;
    planCounts[key] = (planCounts[key]||0) + 1;
    if(key==='founding') foundingCount++;
  });

  const rows = companies.map(c=>`<tr${c.deletedAt ? ' style="opacity:0.55;"' : ''}>
      <td>${escapeHtml(c.name)} ${c.deletedAt ? '<span class="badge badge-muted">Closed</span>' : ''}</td>
      <td>${escapeHtml(c.code)}</td><td>${escapeHtml(c.ownerEmail||'—')}</td><td>${escapeHtml(c.plan)}</td>
      <td>${Number(c.teamSize||0)}</td><td>${new Date(c.createdAt).toLocaleDateString('en-NG')}</td>
      <td>${c.deletedAt ? `<button class="btn btn-sm btn-primary" onclick="restoreCompany('${c.id}')">Restore</button>` : '<span class="text-muted">Platform view only</span>'}</td>
    </tr>`);
  document.getElementById('sa-companies').textContent = companies.length;
  document.getElementById('sa-workers').textContent = totalWorkers;
  document.getElementById('sa-sales').textContent = fmtN(totalSales);
  document.getElementById('sa-table').innerHTML = rows.join('') || (platform.loadError
    ? `<tr><td colspan="7" class="text-muted">Could not load — see the error above.</td></tr>`
    : `<tr><td colspan="7" class="text-muted">No companies returned. If you registered one, sign out fully and sign back in with the reserved Super Admin account.</td></tr>`);
  document.getElementById('sa-mrr').textContent = fmtN(mrr);
  document.getElementById('sa-arpc').textContent = fmtN(companies.length ? mrr/companies.length : 0);
  document.getElementById('sa-founding-count').textContent = foundingCount;
  const planLabels = Object.keys(planCounts);
  chiDoughnut('sa-revenue-chart', {
    labels: planLabels.length ? planLabels.map(p=>`${p} (${planCounts[p]})`) : ['No companies yet'],
    values: planLabels.length ? planLabels.map(p=>planCounts[p]) : [0],
    centerLabel: companies.length ? companies.length+' companies' : 'No data',
  });

  document.getElementById('sa-plans-table').innerHTML = (platform.plans||[]).map(p=>`<tr>
    <td><b>${escapeHtml(p.name)}</b><br><span class="text-muted" style="font-size:11px;">${(p.features||[]).map(escapeHtml).join(' • ')}</span></td>
    <td><input type="number" min="0" id="plan-price-${p.id}" value="${p.price}" style="max-width:130px;"></td>
    <td>${p.active?'<span class="badge badge-ok">Live</span>':'<span class="badge badge-muted">Hidden</span>'}</td>
    <td><button class="btn btn-sm btn-primary" onclick="savePlanPrice('${p.id}')">Save</button>
    <button class="btn btn-sm" onclick="togglePlanActive('${p.id}',${p.active?'false':'true'})" style="margin-left:4px;">${p.active?'Hide':'Show'}</button></td>
  </tr>`).join('');

  const compById = {};
  companies.forEach(c=>{ compById[c.id] = c; });
  document.getElementById('sa-subs-table').innerHTML = (platform.subscriptions||[]).map(s=>{
    const c = compById[s.company_id];
    return `<tr>
    <td>${escapeHtml(c?c.name:s.company_id)}</td>
    <td>${escapeHtml(s.plan_id)}</td>
    <td>${s.status==='active'?'<span class="badge badge-ok">Active</span>':s.status==='pending'?'<span class="badge badge-warn">Pending payment</span>':`<span class="badge badge-muted">${escapeHtml(s.status)}</span>`}</td>
    <td>${s.renews_at?new Date(s.renews_at).toLocaleDateString('en-NG'):'—'}</td>
    <td>${s.status==='pending'?`<button class="btn btn-sm btn-primary" onclick="confirmPlan('${s.company_id}')">Confirm payment</button>`:''}
    ${s.status!=='cancelled'?` <button class="btn btn-sm" onclick="setSubStatus('${s.company_id}','past_due',0)" style="margin-left:4px;" title="Suspend access immediately">Suspend</button>`:''}
    ${s.status==='cancelled'||s.status==='past_due'?` <button class="btn btn-sm" onclick="setSubStatus('${s.company_id}','active',30)" style="margin-left:4px;" title="Reinstate for 30 days">Reinstate</button>`:''}
    ${s.status!=='trial'?` <button class="btn btn-sm" onclick="setSubStatus('${s.company_id}','trial',30)" style="margin-left:4px;" title="Start a trial period">Trial</button>`:''}
    <button class="btn btn-sm" onclick="revertToFree('${s.company_id}')" style="margin-left:4px;" title="Back to Free plan, active">To Free</button></td>
  </tr>`; }).join('') || `<tr><td colspan="5" class="text-muted">No subscriptions yet.</td></tr>`;
}

async function savePlanPrice(planId){
  const price = Number(document.getElementById('plan-price-'+planId).value);
  if(!(price>=0)){ toast('Enter a valid price.'); return; }
  const {error} = await sb.rpc('set_plan', { p_plan_id: planId, p_price: price });
  if(error){ toast('Save failed: ' + error.message, 4000); return; }
  platform = await loadPlatform(); await renderSuperAdmin(); toast('Price updated — applies to new and renewing cycles.');
}
async function togglePlanActive(planId, active){
  const {error} = await sb.rpc('set_plan', { p_plan_id: planId, p_active: active });
  if(error){ toast('Save failed: ' + error.message, 4000); return; }
  platform = await loadPlatform(); await renderSuperAdmin(); toast(active?'Plan visible.':'Plan hidden.');
}
async function confirmPlan(companyId){
  if(!confirm('Confirm payment received and activate this plan?')) return;
  const {error} = await sb.rpc('confirm_plan', { p_company_id: companyId });
  if(error){ toast('Confirm failed: ' + error.message, 4000); return; }
  platform = await loadPlatform(); await renderSuperAdmin(); toast('Plan activated.');
}
/** Trial / suspend / reinstate any company. Status (not features) governs
 *  access: trial+active = full app; past_due/cancelled = Billing only. */
async function setSubStatus(companyId, status, days){
  const label = status==='trial' ? 'start a trial' : status==='active' ? 'reinstate access' : 'suspend access';
  if(!confirm(`Confirm: ${label} for this company?`)) return;
  const {error} = await sb.rpc('set_subscription_status', { p_company_id: companyId, p_status: status, p_renew_days: days });
  if(error){ toast('Update failed: ' + error.message, 4000); return; }
  platform = await loadPlatform(); await renderSuperAdmin(); toast('Subscription updated.');
}
/** Revert a company to the Free plan, active. Trials and Pro test grants
 *  come off; nothing else about the company changes. */
async function revertToFree(companyId){
  if(!confirm('Revert this company to the Free plan (active)?')) return;
  const {error} = await sb.rpc('set_subscription_status', { p_company_id: companyId, p_status: 'active', p_renew_days: 30, p_plan_id: 'free' });
  if(error){ toast('Revert failed: ' + error.message, 4000); return; }
  platform = await loadPlatform(); await renderSuperAdmin(); toast('Reverted to Free.');
}

async function changeSuperAdminPassword(){
  if(session?.role!=='super_admin') return;
  const password=prompt('Enter a new Super Admin password (minimum 8 characters):');
  if(password===null) return;
  if(password.length<8){toast('Use at least 8 characters.',4000);return;}
  const confirmPassword=prompt('Re-enter the new password:');
  if(password!==confirmPassword){toast('Passwords do not match.',4000);return;}
  const {error}=await sb.auth.updateUser({password});
  if(error){toast('Password change failed: '+error.message,5000);return;}
  toast('Super Admin password changed successfully.',5000);
}

/* ================= AI ASSISTANT ================= */
function addMsg(role, text, isHtml){
  const win = document.getElementById('chat-window');
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  // User-typed questions are always escaped (plain text only). Assistant
  // replies are allowed a little HTML (for <b> emphasis) because they're
  // built by answerQuestion() from our own template strings, never from
  // raw user input directly.
  div.innerHTML = isHtml ? text : escapeHtml(text);
  win.appendChild(div);
  win.scrollTop = win.scrollHeight;
}

let aiHistory = [];
let aiHistoryIdentity = '';
let aiHistoryAuthScope = '';

function resetAIConversation(identity){
  aiHistory=[];
  aiHistoryIdentity=identity||'';
  aiHistoryAuthScope='';
  const win=document.getElementById('chat-window');
  if(win){
    win.innerHTML='';
    if(identity) addMsg('ai','Hey! Good to have you here. Ask me about your ChiiTech workspace, follow up on a previous question, or just tell me what is on your mind.',false);
  }
  const input=document.getElementById('ai-input');
  if(input) input.value='';
}

function askAI(preset){
  const input=document.getElementById('ai-input');
  const question=(preset||input.value).trim();
  if(!question)return;
  const requestIdentity=aiHistoryIdentity;
  if(!requestIdentity || !session)return;
  addMsg('user',question,false);input.value='';addMsg('ai','Thinking…',false);
  aiChat(question,requestIdentity).then(answer=>{
    if(aiHistoryIdentity!==requestIdentity)return;
    const win=document.getElementById('chat-window');if(win.lastChild)win.removeChild(win.lastChild);
    addMsg('ai',answer,true);
    aiHistory.push({q:question,a:String(answer).replace(/<[^>]*>/g,'').slice(0,1000)});
    if(aiHistory.length>8)aiHistory=aiHistory.slice(-8);
  }).catch(error=>{
    if(aiHistoryIdentity!==requestIdentity)return;
    const win=document.getElementById('chat-window');if(win.lastChild)win.removeChild(win.lastChild);
    addMsg('ai',escapeHtml(error?.message||'ChiiTech AI is temporarily unavailable. Please try again shortly.'),false);
  });
}

/* Cloudflare Pages AI gateway. The backend derives tenant identity from the
   verified Supabase session; client history is sent only with an identity
   scope and is discarded server-side whenever that scope does not match. */
async function aiChat(question,requestIdentity){
  if(/^(hi|hello|hey|good morning|good afternoon|good evening|how far|how you dey)[!.?\s]*$/i.test(question)) return `Hey ${escapeHtml(session?.name||'there')}! Good to see you. How's business going today?`;
  const {data:authData,error:authError}=await sb.auth.getSession();
  const token=authData?.session?.access_token;
  const userId=authData?.session?.user?.id;
  if(authError||!token||!userId)throw new Error('Your session has expired. Please sign in again.');
  const liveIdentity=[session?.email,session?.companyId||'',session?.role].map(x=>String(x||'').trim().toLowerCase()).join('|');
  if(!session||liveIdentity!==requestIdentity||aiHistoryIdentity!==requestIdentity)throw new Error('Your signed-in workspace changed. Please refresh before continuing.');
  const historyScope=userId+':'+session.companyId;
  // Include the immutable Supabase Auth user ID in the in-memory scope too.
  // This catches account recreation or auth-user changes even if email/role/company look identical.
  if(aiHistoryAuthScope && aiHistoryAuthScope!==historyScope){
    resetAIConversation(requestIdentity);
    addMsg('user',question,false);
    addMsg('ai','Thinking…',false);
  }
  aiHistoryAuthScope=historyScope;
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),60000);
  try{
    const response=await fetch('/api/ai',{
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
      body:JSON.stringify({mode:'chat',question,history_scope:historyScope,history:aiHistory.map(h=>({q:h.q,a:h.a}))}),
      signal:ctrl.signal
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'ChiiTech AI is temporarily unavailable.');
    if(!data.answer)throw new Error('ChiiTech AI returned an empty response.');
    return escapeHtml(data.answer).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>');
  }catch(e){
    if(e?.name==='AbortError')throw new Error('The assistant took too long to reply. Please try again.');
    throw e;
  }finally{clearTimeout(timer);}
}

function answerQuestion(q){
  const ql = q.toLowerCase();
  const start = todayRange();
  const todaySales = state.sales.filter(s=>s.time>=start).reduce((a,s)=>a+s.total,0);
  const todayExp = state.expenses.filter(e=>e.time>=start).reduce((a,e)=>a+e.amount,0);

  if(ql.includes('restock') || ql.includes('low stock')){
    const low = state.products.filter(p=>p.stock<=p.reorder);
    return low.length ? `You should restock: ${low.map(p=>`<b>${escapeHtml(p.name)}</b> (${p.stock} left)`).join(', ')}.`
                       : 'Nothing urgent — all products are above their reorder level.';
  }
  if(ql.includes('vat') || (ql.includes('tax') && !ql.includes('taxi'))){
    const vatTotal = state.sales.reduce((a,s)=>a+(s.vat||0),0);
    const whtExpenses = state.expenses.filter(e=>e.amount>=state.taxSettings.whtThreshold);
    const whtTotal = whtExpenses.reduce((a,e)=>a+e.amount*state.taxSettings.whtRate/100,0);
    return `You've collected ${fmtN(vatTotal)} in VAT and have an estimated ${fmtN(whtTotal)} in withholding tax on qualifying expenses. See the Tax analysis page for the full breakdown.`;
  }
  if(ql.includes('pending') && ql.includes('order') || (ql.includes('order') && ql.includes('status'))){
    const pending = state.orders.filter(o=>o.status==='Pending' || o.status==='Processing');
    return pending.length ? `${pending.length} order(s) need attention: ${pending.map(o=>`${escapeHtml(o.customerName)} (${escapeHtml(o.channel)}, ${escapeHtml(o.status)})`).join('; ')}.` : 'No pending remote orders right now.';
  }
  if(ql.includes('confidence') || (ql.includes('audit') && ql.includes('score'))){
    const score = computeHealthScore();
    const op = auditOpinion(score);
    return `Audit confidence is ${score}%, which currently reads as a <b>${op.label}</b> opinion — it factors in low-stock count, flagged expenses, and whether sales are being recorded consistently.`;
  }
  if(ql.includes('audit') || ql.includes('ready')){
    const score = computeHealthScore();
    const flags = state.expenses.filter(e=>e.flag).length;
    return `Your audit confidence score is <b>${score}%</b>${flags?` with ${flags} flagged expense(s) to review before you'd call the books clean`:' and no open flags right now'}.`;
  }
  if(ql.includes('owe') || ql.includes('debt')){
    const debts = state.customers.filter(c=>c.balanceDue>0);
    return debts.length ? debts.map(c=>`<b>${escapeHtml(c.name)}</b> owes ${fmtN(c.balanceDue)}`).join('<br>') : 'No customer currently owes you money.';
  }
  if(ql.includes('profit') && ql.includes('fall')){
    const yesterdayStart = start - 86400000;
    const yesterdaySales = state.sales.filter(s=>s.time>=yesterdayStart && s.time<start).reduce((a,s)=>a+s.total,0);
    const diff = todaySales - yesterdaySales;
    return diff>=0
      ? `Sales are actually up ${fmtN(Math.abs(diff))} versus yesterday — profit shouldn't have fallen.`
      : `Today's sales are ${fmtN(Math.abs(diff))} lower than yesterday, which is the main driver if profit dipped. Expenses today total ${fmtN(todayExp)}.`;
  }
  if(ql.includes('doing today') || ql.includes('how is my business')){
    return `Today so far: ${fmtN(todaySales)} in sales and ${fmtN(todayExp)} in expenses. Business health score is ${computeHealthScore()}%.`;
  }
  if(ql.includes('best') || ql.includes('most money')){
    const byRevenue = {};
    state.sales.forEach(s=>{ (s.items||[]).forEach(it=>{ byRevenue[it.name] = (byRevenue[it.name]||0) + it.qty*it.price; }); });
    const best = Object.entries(byRevenue).sort((a,b)=>b[1]-a[1])[0];
    return best ? `<b>${escapeHtml(best[0])}</b> has brought in the most revenue: ${fmtN(best[1])}.` : 'Record a few sales first and I can tell you which product earns the most.';
  }
  if(ql.includes('team') || ql.includes('worker') || ql.includes('staff')){
    return `Your team has ${state.team.length} member(s). Add or manage workers from the Team &amp; departments page.`;
  }
  if(ql.includes('plan') || ql.includes('subscription') || ql.includes('billing')){
    return `You're on the ${currentCompany()?.plan||'Founding'} plan. Manage billing and payouts from the Billing &amp; payouts page.`;
  }
  if(ql.includes('vip') || ql.includes('tier') || (ql.includes('customer') && (ql.includes('best')||ql.includes('top')))){
    const now = Date.now();
    const vip = state.customers.filter(c=>customerTier(c,now)==='VIP');
    return vip.length ? `Your VIP customers: ${vip.map(c=>`<b>${escapeHtml(c.name)}</b> (${fmtN(c.totalSpent)} spent)`).join(', ')}.` : 'No customer has crossed the VIP spending threshold yet — check the Customers page for the full breakdown by tier.';
  }
  if(ql.includes('forecast') || ql.includes('cash flow') || ql.includes('cashflow') || ql.includes('grow')){
    const now = Date.now();
    const avgDaily = state.sales.filter(s=>s.time>=now-7*86400000).reduce((a,s)=>a+s.total,0)/7;
    return `Based on your last 7 days, your 30-day cash forecast is about ${fmtN(avgDaily*30)}. Full forecast, chart options and a growth plan are on the Growth engine page.`;
  }
  if(ql.includes('expense') && !ql.includes('flag')){
    const total = state.expenses.reduce((a,e)=>a+e.amount,0);
    const flagged = state.expenses.filter(e=>e.flag).length;
    return `You've logged ${fmtN(total)} in expenses in total${flagged?`, with ${flagged} flagged for review`:''}. See the Expenses page for the full list and root-cause notes on anything flagged.`;
  }
  if(ql.includes('customer') && (ql.includes('how many')||ql.includes('total'))){
    return `You have ${state.customers.length} customer(s) on record. See the Customers page for their tiers and lifetime value.`;
  }
  if(/^(hi|hello|hey)\b/.test(ql)){
    return `Hey ${escapeHtml(session?.name||'there')}! Good to see you. How's business going today?`;
  }
  return `I can't reach the ChiiTech AI service right now, so I don't want to guess about your workspace. Please try again shortly.`;
}


/* Keep the AI composer above Android/iOS keyboards and the fixed mobile nav. */
(function installAIComposerViewportGuard(){
  const input=document.getElementById('ai-input');
  const composer=input?.closest('.chat-input-row');
  if(!input||!composer)return;

  const viewport=window.visualViewport;
  const isMobile=()=>window.matchMedia('(max-width:900px)').matches;
  let focused=false;
  let frame=0;

  function clearKeyboardState(){
    document.body.classList.remove('ai-composer-focused');
    document.documentElement.style.removeProperty('--ai-keyboard-gap');
  }
  function revealComposer(){
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      if(!focused||!isMobile())return;
      const visualBottom=viewport ? viewport.offsetTop+viewport.height : window.innerHeight;
      const keyboardGap=Math.max(0,window.innerHeight-visualBottom);
      document.documentElement.style.setProperty('--ai-keyboard-gap',keyboardGap+'px');
      const rect=composer.getBoundingClientRect();
      const safeBottom=12;
      if(rect.bottom>visualBottom-safeBottom||rect.top<0){
        composer.scrollIntoView({block:'nearest',behavior:'auto'});
      }
    });
  }
  function onFocus(){
    focused=isMobile();
    if(focused){
      document.body.classList.add('ai-composer-focused');
      revealComposer();
      requestAnimationFrame(revealComposer);
    }
  }
  function onBlur(){
    window.setTimeout(()=>{
      if(document.activeElement!==input){
        focused=false;
        clearKeyboardState();
      }
    },180);
  }

  input.addEventListener('focus',onFocus);
  input.addEventListener('blur',onBlur);
  viewport?.addEventListener('resize',revealComposer,{passive:true});
  viewport?.addEventListener('scroll',revealComposer,{passive:true});
  window.addEventListener('resize',()=>{
    if(!isMobile()){
      focused=false;
      clearKeyboardState();
    }else if(focused){
      document.body.classList.add('ai-composer-focused');
      revealComposer();
    }
  },{passive:true});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)clearKeyboardState();
    else if(focused&&isMobile())revealComposer();
  });
})();

// MAP ChiiTech STATE to GROWTH STRATEGY ENGINE INPUT CONTRACT
/* ============================================================
   STAGE 11 — AI GROWTH AGENT PLATFORM (server-side integration)
   - calls /api/platform (authenticated, RLS-scoped, read-only)
   - renders structured orchestrator results inside Advanced Features
   - no external actions; drafts/recommendations require human review
   ============================================================ */
function selectPlatformMode(mode){
  const sel = document.getElementById('platform-mode');
  if(sel) sel.value = mode;
  setPlatformObjectiveExample();
  document.getElementById('platform-objective')?.focus();
  document.getElementById('af-platform')?.scrollIntoView({behavior:'smooth', block:'start'});
}
function setPlatformObjectiveExample(){
  const mode = document.getElementById('platform-mode')?.value || 'general';
  const examples = {
    business_discovery:'Analyse this business and explain what kind of business it is, with evidence and data gaps.',
    business_intelligence:'Analyse my business performance, biggest risks, and what needs attention first.',
    growth_strategy:'Give me a prioritised growth strategy for the next 90 days based on my real records.',
    market_research:'Research my local market and competitors and tell me where I can win.',
    supplier_intelligence:'Find better supplier options for my key products and compare them.',
    partnership_outreach:'Suggest partnership opportunities and draft outreach messages (do not send).',
    marketing:'Create a practical marketing strategy and campaign plan for this business.',
    customer_engagement:'Analyse customer retention and draft follow-up messages (do not send).',
    sales_analysis:'Analyse my sales pipeline and recommend the next best sales actions.',
    inventory_procurement:'Review inventory risks and prepare procurement recommendations (do not place orders).',
    document_intelligence:'I have a supplier quote/document: extract key terms, flag risks, and recommend next steps.',
    business_analytics:'Give me a cross-functional business analytics summary with recommended actions.',
    general:'Analyse my business and recommend the safest next actions based on available records.'
  };
  const el = document.getElementById('platform-objective');
  if(el) el.value = examples[mode] || examples.general;
}

function _platformEsc(v){ return escapeHtml(String(v ?? '')); }
function _platformList(arr){
  if(!Array.isArray(arr) || !arr.length) return '<p class="text-muted">None.</p>';
  return '<ul>' + arr.map(x=>'<li>'+_platformEsc(typeof x==='string'?x:JSON.stringify(x))+'</li>').join('') + '</ul>';
}

function _prBadge(label, tone){
  const map={good:'#ecfdf5,#065f46,#a7f3d0', warn:'#fffbeb,#92400e,#fcd34d', bad:'#fef2f2,#991b1b,#fecaca', info:'#eff6ff,#1e40af,#bfdbfe', neutral:'#f8fafc,#334155,#e2e8f0'};
  const c=(map[tone]||map.neutral).split(',');
  return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:${c[0]};color:${c[1]};border:1px solid ${c[2]};margin-right:6px;">${_platformEsc(label)}</span>`;
}
function _prSection(title, body, sub){
  if(!body) return '';
  return `<div style="margin-top:14px;"><div style="font-weight:700;font-size:14px;color:#1a2742;">${_platformEsc(title)}</div>${sub?`<div class="text-muted" style="font-size:12px;margin-top:2px;">${_platformEsc(sub)}</div>`:''}<div style="margin-top:6px;">${body}</div></div>`;
}
function _prList(items, empty){
  const arr = (items||[]).filter(Boolean);
  if(!arr.length) return empty ? `<p class="text-muted">${_platformEsc(empty)}</p>` : '';
  return '<ul style="margin:6px 0 0 18px;">'+arr.map(x=>`<li style="margin:4px 0;">${typeof x==='string'?_platformEsc(x):x}</li>`).join('')+'</ul>';
}
function renderPlatformReadiness(readiness){
  const box=document.getElementById('platform-readiness');
  if(!box||!readiness) return;
  const r=readiness; const score=r.readinessScore??0;
  const tone=score>=75?'good':score>=45?'warn':'bad';
  const reqRows=Object.values(r.datasets||{}).filter(d=>d.requiredForThisAnalysis);
  const rowHtml=reqRows.map(d=>{
    const st=d.status==='available'?_prBadge('Available','good'):d.status==='insufficient'?_prBadge('Insufficient','warn'):d.status==='denied'?_prBadge('Denied','bad'):_prBadge('Missing','bad');
    const cov=d.relevantDateCoverage?`${_platformEsc(d.relevantDateCoverage.earliest||'?')} to ${_platformEsc(d.relevantDateCoverage.latest||'?')} (${_platformEsc(String(d.relevantDateCoverage.days??'?'))} days)`:'—';
    const concerns=(d.dataQualityConcerns||[]).length?_platformEsc(d.dataQualityConcerns[0]):'—';
    return `<tr><td style="padding:6px 8px;border-bottom:1px solid #eef2f7;">${_platformEsc(d.label)}</td><td style="padding:6px 8px;border-bottom:1px solid #eef2f7;">${st}</td><td style="padding:6px 8px;border-bottom:1px solid #eef2f7;">${d.recordCount==null?'—':_platformEsc(String(d.recordCount))}</td><td style="padding:6px 8px;border-bottom:1px solid #eef2f7;">${_platformEsc(String(d.completeness||'—'))}</td><td style="padding:6px 8px;border-bottom:1px solid #eef2f7;">${cov}</td><td style="padding:6px 8px;border-bottom:1px solid #eef2f7;font-size:12px;color:#64748b;">${concerns}</td></tr>`;
  }).join('');
  const missingReq=(r.missingDatasets||[]).filter(d=>d.requiredForThisAnalysis).map(d=>d.label);
  const deniedReq=(r.deniedDatasets||[]).filter(d=>d.requiredForThisAnalysis).map(d=>d.label);
  const insuffReq=(r.insufficientDatasets||[]).filter(d=>d.requiredForThisAnalysis).map(d=>d.label);
  box.innerHTML=`<div class="card" style="margin:0;border-left:4px solid ${tone==='good'?'#10b981':tone==='warn'?'#f59e0b':'#ef4444'};">
    <div class="card-head"><div class="card-title">Data readiness (before analysis)</div><div class="card-sub">${_platformEsc(r.scoreExplanation||'')}</div></div>
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-top:8px;"><div style="font-size:28px;font-weight:800;color:#1a2742;">${score}/100</div>${_prBadge(score>=75?'Ready':score>=45?'Partially ready':'Not ready', tone)}<div class="text-muted" style="font-size:12px;">For: ${_platformEsc(r.mode||'selected analysis')}</div></div>
    <div style="overflow:auto;margin-top:10px;"><table style="width:100%;border-collapse:collapse;font-size:13px;"><thead><tr style="text-align:left;color:#64748b;"><th style="padding:6px 8px;">Dataset</th><th style="padding:6px 8px;">Status</th><th style="padding:6px 8px;">Records</th><th style="padding:6px 8px;">Completeness</th><th style="padding:6px 8px;">Date coverage</th><th style="padding:6px 8px;">Quality note</th></tr></thead><tbody>${rowHtml||'<tr><td colspan="6" style="padding:8px;color:#64748b;">No dataset assessment.</td></tr>'}</tbody></table></div>
    ${missingReq.length?`<div style="margin-top:8px;font-size:13px;"><b>Missing required data:</b> ${_platformEsc(missingReq.join(', '))}</div>`:''}
    ${deniedReq.length?`<div style="margin-top:8px;font-size:13px;"><b>Permission-denied required data:</b> ${_platformEsc(deniedReq.join(', '))}</div>`:''}
    ${insuffReq.length?`<div style="margin-top:8px;font-size:13px;"><b>Insufficient (needs more records/quality):</b> ${_platformEsc(insuffReq.join(', '))}</div>`:''}
    <div class="text-muted" style="margin-top:8px;font-size:12px;">Missing data is reported as missing; it is never treated as zero. Readiness measures data coverage only, not business success.</div>
  </div>`;
}
async function checkPlatformReadiness(){
  const status=document.getElementById('platform-status');
  const btn=document.getElementById('platform-readiness-btn');
  const mode=document.getElementById('platform-mode')?.value || 'general';
  const question=(document.getElementById('platform-objective')?.value||'').trim() || 'Readiness check';
  const {data:authData,error:authError}=await sb.auth.getSession();
  const token=authData?.session?.access_token; const userId=authData?.session?.user?.id;
  if(authError||!token||!userId){ toast('Your session has expired. Please sign in again.'); return; }
  if(status) status.textContent='Checking data readiness...';
  if(btn){ btn.disabled=true; btn.textContent='Checking...'; }
  try{
    const response=await fetch('/api/platform',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({action:'readiness',mode,question,company_id:session?.companyId||null})});
    const data=await response.json().catch(()=>({error:'Invalid JSON response'}));
    if(!response.ok){ renderPlatformReadiness(null); if(status) status.textContent='Readiness check failed: '+(data.error||response.status); return; }
    renderPlatformReadiness(data.readiness);
    if(status) status.textContent='Readiness checked at '+new Date().toLocaleString()+'. '+(data.readinessSummary||'');
    return data.readiness;
  }catch(e){ if(status) status.textContent='Readiness check failed: '+(e?.message||String(e)); }
  finally{ if(btn){ btn.disabled=false; btn.textContent='Check data readiness'; } }
}


function renderPlatformResult(payload){
  const box = document.getElementById('platform-result');
  if(!box) return;
  if(!payload || payload.error){
    box.innerHTML = '<div class="section-explainer" style="border-left-color:#e74c3c;"><b>Error:</b> '+_platformEsc(payload?.error || 'Unknown error')+'</div>';
    return;
  }
  const r = payload.result || {};
  const readiness = payload.readiness;
  if (readiness) renderPlatformReadiness(readiness);
  const orch = r.orchestration || r.result || r;
  const tasks = Array.isArray(orch.taskResults) ? orch.taskResults : (Array.isArray(r.taskResults) ? r.taskResults : []);
  const findings = []; const recommendations = []; const drafts = []; const approvals = []; const risks = []; const opportunities = []; const strengths = []; const weaknesses = [];
  const evidence = []; const kpis = [];
  function pushText(arr, agent, v){ if(v==null) return; const text = typeof v==='string'?v:(v.summary||v.title||v.text||v.description||JSON.stringify(v)); if(String(text).trim()) arr.push({agent,text:String(text),raw:v}); }
  tasks.forEach(t=>{
    const o = t.output || t.result?.output || {};
    (o.findings||[]).forEach(f=>pushText(findings,t.agentId||t.agent,f));
    (o.recommendations||[]).forEach(x=>pushText(recommendations,t.agentId||t.agent,x));
    (o.opportunities||[]).forEach(x=>pushText(opportunities,t.agentId||t.agent,x));
    (o.risks||[]).forEach(x=>pushText(risks,t.agentId||t.agent,x));
    (o.strengths||[]).forEach(x=>pushText(strengths,t.agentId||t.agent,x));
    (o.weaknesses||[]).forEach(x=>pushText(weaknesses,t.agentId||t.agent,x));
    (o.drafts||[]).forEach(d=>drafts.push({agent:t.agentId||t.agent, kind:d.kind||d.type||'draft', text:(d.subject?d.subject+': ':'')+(d.body||d.text||JSON.stringify(d)).toString()}));
    (o.approvalRequiredActions||[]).forEach(a=>approvals.push({agent:t.agentId||t.agent, action:a.action||a.type||'action', reason:a.reason||''}));
    (o.proposedActions||[]).forEach(a=>{ if(a.requiresApproval) approvals.push({agent:t.agentId||t.agent, action:a.type||a.action||'action', reason:a.reason||'Requires approval'}); });
    (o.evidence||[]).forEach(e=>evidence.push(e));
    (o.sources||[]).forEach(s=>evidence.push(s));
    (o.kpis||[]).forEach(k=>kpis.push({agent:t.agentId||t.agent, ...k}));
    if (o.metrics && typeof o.metrics==='object' && !Array.isArray(o.metrics)) {
      Object.entries(o.metrics).slice(0,8).forEach(([k,v])=>{ if(typeof v==='number' || typeof v==='string') kpis.push({agent:t.agentId||t.agent,name:k,value:v}); });
    }
  });
  const confs = tasks.map(t=>t.output?.confidence ?? t.result?.output?.confidence).filter(v=>typeof v==='number');
  const avgConf = confs.length ? (confs.reduce((a,b)=>a+b,0)/confs.length) : null;
  const summary = _platformEsc(orch.summary || r.summary || r.message || 'Analysis completed.');
  const status = _platformEsc(orch.status || r.status || (payload.ok ? 'completed' : 'unknown'));
  const mode = _platformEsc(payload.mode || '');
  const company = _platformEsc(payload.tenant?.companyName || '');
  const limits = Array.isArray(payload.limitations) ? payload.limitations : [];
  const dataCoverage = payload.dataCoverage || {};
  const ps = payload.providerStatus || {};
  const researchMode = _platformEsc(ps.research?.mode || 'unknown');
  const inferenceMode = _platformEsc(ps.inference?.mode || 'unknown');
  const activeMode = _platformEsc(ps.inference?.activeMode || '');
  const quotaExhausted = !!ps.inference?.quotaExhausted;
  const deniedDatasets = Array.isArray(dataCoverage.denied) ? dataCoverage.denied : [];
  const permCtx = payload.permissionContext || null;
  const health = readiness ? (readiness.readinessScore>=75?'Good data readiness':readiness.readinessScore>=45?'Partial data readiness':'Low data readiness') : 'Unknown';
  const healthTone = readiness ? (readiness.readinessScore>=75?'good':readiness.readinessScore>=45?'warn':'bad') : 'neutral';
  const kpiCards = [];
  if (readiness) {
    kpiCards.push({label:'Data readiness', value: readiness.readinessScore + '/100', note:'Coverage/quality only'});
    const avail = (readiness.availableDatasets||[]).length;
    const miss = (readiness.missingDatasets||[]).length;
    kpiCards.push({label:'Datasets available', value:String(avail), note: miss?`${miss} missing`:'None missing'});
  }
  kpiCards.push({label:'Tasks completed', value:String(tasks.filter(t=>t.status==='completed').length)+'/'+String(tasks.length||0), note: mode});
  if (avgConf!==null) kpiCards.push({label:'Avg confidence', value:(avgConf*100).toFixed(0)+'%', note:'Model/agent-reported'});
  kpis.slice(0,6).forEach(k=>{ if(k && k.name) kpiCards.push({label:String(k.name), value:String(k.value), note:k.agent||''}); });
  const covEntries = Object.entries(dataCoverage).filter(([k])=>!['denied','note'].includes(k));
  const covHtml = covEntries.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${covEntries.map(([k,v])=>_prBadge(`${k}: ${v===true?'available':v===false?'missing':'denied'}`, v===true?'good':v===false?'warn':'bad')).join('')}</div>` : '';
  const evidenceList = evidence.slice(0,12).map(e=> typeof e==='string'?e : (e.url?`<a href="${_platformEsc(e.url)}" target="_blank" rel="noopener">${_platformEsc(e.title||e.url)}</a> — ${_platformEsc(e.type||'source')}` : _platformEsc(e.summary||e.id||JSON.stringify(e))));
  const recList = recommendations.map(x=>_platformEsc(x.text));
  const findList = findings.map(x=>_platformEsc(x.text));
  const oppList = opportunities.map(x=>_platformEsc(x.text));
  const riskList = risks.map(x=>_platformEsc(x.text));
  const strengthList = strengths.map(x=>_platformEsc(x.text));
  const weakList = weaknesses.map(x=>_platformEsc(x.text));
  if (readiness) {
    (readiness.missingDatasets||[]).filter(d=>d.requiredForThisAnalysis).forEach(d=>weakList.push(`Missing required dataset: ${_platformEsc(d.label)}.`));
    (readiness.dataQualityWarnings||[]).filter(w=>w.requiredForThisAnalysis).slice(0,4).forEach(w=>riskList.push(`${_platformEsc(w.dataset)}: ${_platformEsc(w.concern)}`));
  }
  const actions = recList.length ? recList : findList;
  const immediate = actions.slice(0,3);
  const next7 = actions.slice(0,5);
  const next30 = actions.slice(0,7);
  const next90 = actions.slice(0,10);
  box.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">${_prBadge('Read-only','info')} ${_prBadge(status, payload.ok?'good':'warn')} ${_prBadge(health, healthTone)} <span class="text-muted" style="font-size:12px;">Workspace: ${company||'—'} · Mode: ${mode}</span></div>
    ${_prSection('1. Executive Summary', `<p style="margin:0;">${summary}</p><p class="text-muted" style="margin:6px 0 0;font-size:12px;">${_platformEsc(readiness?.readinessSummary||'')}</p>`, 'What the system found, based on available authorised data.')}
    ${_prSection('2. Overall Business Health / Data Readiness', `<div style="display:flex;gap:10px;flex-wrap:wrap;">${kpiCards.slice(0,4).map(k=>`<div style="min-width:140px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:10px;background:#fafbfc;"><div class="text-muted" style="font-size:11px;">${_platformEsc(k.label)}</div><div style="font-size:20px;font-weight:800;color:#1a2742;">${_platformEsc(k.value)}</div><div class="text-muted" style="font-size:11px;">${_platformEsc(k.note||'')}</div></div>`).join('')}</div><div class="text-muted" style="margin-top:8px;font-size:12px;">Health here reflects <b>data readiness/confidence</b> for this analysis, not guaranteed business success.</div>`, 'A transparent view of what can be assessed right now.')}
    ${_prSection('3. Key Performance Indicators', kpiCards.length?`<div style="display:flex;gap:10px;flex-wrap:wrap;">${kpiCards.map(k=>`<div style="min-width:140px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:10px;background:#fff;"><div class="text-muted" style="font-size:11px;">${_platformEsc(k.label)}</div><div style="font-size:18px;font-weight:700;color:#1a2742;">${_platformEsc(k.value)}</div><div class="text-muted" style="font-size:11px;">${_platformEsc(k.note||'')}</div></div>`).join('')}</div>`:'', 'Only metrics supported by available data are shown.')}
    ${findList.length ? _prSection('4. Major Findings', _prList(findList), 'Observed/calculated findings from authorised records.') : ''}
    ${strengthList.length ? _prSection('5. Strengths', _prList(strengthList)) : ''}
    ${(weakList.length || riskList.length) ? _prSection('6. Weaknesses and Risks', _prList([...weakList, ...riskList])) : ''}
    ${oppList.length ? _prSection('7. Growth Opportunities', _prList(oppList)) : ''}
    ${_prSection('8. Recommended Actions', recList.length ? _prList(recList) : '<p class="text-muted">No specific recommendation was returned. Add more business records or run a more specific objective.</p>', 'Recommendations require human review before action.')}
    ${(immediate.length||next30.length) ? _prSection('9. Priority and Implementation Timeline', `${immediate.length?`<div><b>Immediate</b>${_prList(immediate)}</div>`:''}${next7.length?`<div style="margin-top:8px;"><b>Next 7 days</b>${_prList(next7)}</div>`:''}${next30.length?`<div style="margin-top:8px;"><b>Next 30 days</b>${_prList(next30)}</div>`:''}${next90.length?`<div style="margin-top:8px;"><b>Next 90 days</b>${_prList(next90)}</div>`:''}`,'Sequencing based on available evidence; validate before committing resources.') : ''}
    ${_prSection('10. Supporting Evidence', `${evidenceList.length ? _prList(evidenceList) : '<p class="text-muted">No external evidence sources returned. Recommendations are based on available authorised business records and deterministic analysis.</p>'}${drafts.length?`<div style="margin-top:8px;"><b>Drafts (not sent)</b>${_prList(drafts.slice(0,6).map(d=>`${_platformEsc(d.agent)} — ${_platformEsc(d.kind)}: ${_platformEsc(d.text.slice(0,220))}`))}</div>`:''}<div style="margin-top:8px;"><b>Approval required before any external action</b>${approvals.length?_prList(approvals.map(a=>`${_platformEsc(a.agent)}: ${_platformEsc(a.action)}${a.reason?` (${_platformEsc(a.reason)})`:''}`)):'<p class="text-muted">No external-action approvals requested. No messages/orders/payments/inventory changes were executed.</p>'}</div>`,'Evidence, drafts, and approval boundaries.')}
    ${_prSection('11. Data Coverage and Limitations', `${covHtml}${deniedDatasets.length?`<div style="margin-top:8px;">${_prBadge('Partial analysis','warn')} <span class="text-muted" style="font-size:12px;">Permission-denied datasets not queried: ${_platformEsc(deniedDatasets.join(', '))}</span></div>`:''}${permCtx?`<div class="text-muted" style="margin-top:8px;font-size:12px;"><b>Permission scope:</b> role ${_platformEsc(permCtx.role||'')} · allowed ${_platformEsc((permCtx.allowedDatasets||[]).join(', ')||'none')} · denied ${_platformEsc((permCtx.deniedDatasets||[]).join(', ')||'none')}</div>`:''}<div style="margin-top:8px;font-size:12px;color:#475569;"><b>Providers:</b> research ${researchMode} · inference ${inferenceMode}${activeMode?` (${activeMode})`:''}${quotaExhausted?' · quota exhausted (fallback used)':''}</div>${_prList(limits)}`,'Facts are limited to authorised records; missing data is not treated as zero.')}
    <details style="margin-top:12px;"><summary style="cursor:pointer;font-size:12px;color:#64748b;">Raw response (debug)</summary><pre style="white-space:pre-wrap; font-size:11px; margin-top:8px; max-height:260px; overflow:auto;">${_platformEsc(JSON.stringify(payload,null,2)).slice(0,20000)}</pre></details>
  `;
}


async function runPlatformAnalysis(){
  const status = document.getElementById('platform-status');
  const btn = document.getElementById('platform-run-btn');
  const mode = document.getElementById('platform-mode')?.value || 'general';
  const question = (document.getElementById('platform-objective')?.value || '').trim();
  if(!question){ toast('Enter an objective or question first.'); return; }
  const {data:authData,error:authError}=await sb.auth.getSession();
  const token=authData?.session?.access_token;
  const userId=authData?.session?.user?.id;
  if(authError||!token||!userId){ toast('Your session has expired. Please sign in again.'); return; }
  if(status) status.textContent = 'Running platform orchestration (server-side, read-only)...';
  if(btn){ btn.disabled=true; btn.textContent='Running...'; }
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),60000);
  try{
    const response = await fetch('/api/platform', {
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
      body: JSON.stringify({ mode, question, company_id: session?.companyId || null }),
      signal: ctrl.signal
    });
    const data = await response.json().catch(()=>({error:'Invalid JSON response'}));
    if(!response.ok){
      renderPlatformResult({error:data.error || 'Platform request failed.', details:data.details});
      if(status) status.textContent = 'Platform run failed: ' + (data.error || response.status);
      return;
    }
    renderPlatformResult(data);
    if(status) status.textContent = 'Completed at ' + new Date().toLocaleString() + '. Review recommendations before taking action.';
  }catch(e){
    const msg = e?.name==='AbortError' ? 'The platform request timed out. Try a narrower objective.' : (e?.message || String(e));
    renderPlatformResult({error:msg});
    if(status) status.textContent = 'Platform run failed: ' + msg;
  }finally{
    clearTimeout(timer);
    if(btn){ btn.disabled=false; btn.textContent='Run analysis'; }
  }
}

function renderGrowthStrategy() {
  // Gather business data from ChiiTech state
  const products = state.products || [];
  const customers = state.customers || [];
  const sales = state.sales || [];
  const expenses = state.expenses || [];

  // RUN DISCOVERY + BI ENGINES ON REAL COMPANY DATA, THEN GROWTH STRATEGY ENGINE
  const discovery = discoverBusiness({ products, customers, sales, expenses });
  const bi = biEngine({ products, customers, sales, expenses });

  const growthInput = {
    discovery,
    bi,
    goals: state.businessGoals || [],
    constraints: state.businessConstraints || {},
    resources: state.businessResources || {},
    context: state.businessContext || 'ChiiTech business'
  };

  // VALIDATE INPUT CONTRACT
  const contract = validateInput(growthInput);
  if (!contract.valid) {
    document.getElementById('gs-situation').innerHTML = '<p class="error">Insufficient data: ' + contract.gaps.join(', ') + '</p>';
    document.getElementById('gs-problems').innerHTML = '<p class="error">Run a Discovery and BI assessment first.</p>';
    document.getElementById('gs-opportunities').innerHTML = '<p class="error">Insufficient data for opportunity identification.</p>';
    document.getElementById('gs-strategies').innerHTML = '<p class="error">Cannot generate strategies without valid data.</p>';
    document.getElementById('gs-priorities').innerHTML = '';
    document.getElementById('gs-agents').innerHTML = '';
    document.getElementById('gs-roadmaps').innerHTML = '';
    return;
  }

  // 1. BUSINESS SITUATION ASSESSMENT
  const situation = assessBusinessSituation({ discovery, bi });
  const situationHtml = `
    <div class="stat"><b>Overall:</b> ${situation.condition.overall}</div>
    <div class="stat"><b>Revenue Status:</b> ${situation.condition.revenueStatus}</div>
    <div class="stat"><b>Customer Health:</b> ${situation.condition.customerHealth}</div>
    <div class="stat"><b>Product Health:</b> ${situation.condition.productHealth}</div>
    <div class="stat"><b>Financial Health:</b> ${situation.condition.financialHealth}</div>
    <h3>Strengths</h3>
    <ul>
      ${situation.strengths.map(s => '<li>' + s + '</li>').join('')}
    </ul>
    <h3>Weaknesses</h3>
    <ul>
      ${situation.weaknesses.map(w => '<li>' + w + '</li>').join('')}
    </ul>
    <h3>Growth Barriers</h3>
    <ul>
      ${situation.growthBarriers.map(b => '<li>' + b + '</li>').join('')}
    </ul>
  `;
  document.getElementById('gs-situation').innerHTML = situationHtml;

  // 2. PROBLEM IDENTIFICATION
  const problems = identifyProblems({ discovery, bi });
  let problemsHtml = '';
  const problemCategories = [
    { key: 'revenueProblems', title: 'Revenue Problems' },
    { key: 'customerProblems', title: 'Customer Problems' },
    { key: 'productProblems', title: 'Product Problems' },
    { key: 'financialRisks', title: 'Financial Risks' }
  ];
  for (const { key, title } of problemCategories) {
    if (problems[key] && problems[key].length > 0) {
      problemsHtml += '<h4>' + title + '</h4><ul>';
      problemsHtml += problems[key].map(p => '<li>' + p + '</li>').join('');
      problemsHtml += '</ul>';
    }
  }
  if (!problemsHtml) problemsHtml = '<p>No identified problems with current data.</p>';
  document.getElementById('gs-problems').innerHTML = problemsHtml;

  // 3. OPPORTUNITY IDENTIFICATION
  const { establishedOpportunities, hypotheses } = identifyOpportunities({ discovery, bi, goals: state.businessGoals || [], constraints: state.businessConstraints || {} });
  let opportunitiesHtml = '';
  if (establishedOpportunities && establishedOpportunities.length > 0) {
    opportunitiesHtml += '<h3>Established Opportunities</h3><ul>';
    establishedOpportunities.forEach(opp => {
      opportunitiesHtml += '<li>' + opp.title + ': ' + (opp.evidence || 'No evidence') + '</li>';
    });
    opportunitiesHtml += '</ul>';
  }
  if (hypotheses && hypotheses.length > 0) {
    opportunitiesHtml += '<h3>Hypotheses (requiring research)</h3><ul>';
    hypotheses.forEach(hyp => {
      opportunitiesHtml += '<li>' + hyp.title + ': ' + (hyp.evidence || 'No evidence') + ' — ' + (hyp.recommendation || 'Further research needed') + '</li>';
    });
    opportunitiesHtml += '</ul>';
  }
  if (!opportunitiesHtml) opportunitiesHtml = '<p>No opportunities identified with current data.</p>';
  document.getElementById('gs-opportunities').innerHTML = opportunitiesHtml;

  // 4. STRATEGY GENERATION
  const strategies = [];
  if (establishedOpportunities) {
    establishedOpportunities.forEach(opp => {
      const strategy = generateStrategy(opp, discovery, bi, state.businessGoals || [], state.businessConstraints || {}, state.businessResources || {});
      strategies.push(strategy);
    });
  }
  let strategiesHtml = '';
  if (strategies.length > 0) {
    strategiesHtml += '<ul>';
    strategies.forEach(s => {
      strategiesHtml += '<li><strong>' + escapeHtml(s.title) + '</strong>: ' + escapeHtml(s.recommendedAction || '') + ' (Resources: ' + escapeHtml(s.requiredResources || 'N/A') + ', Difficulty: ' + escapeHtml(s.implementationDifficulty || 'N/A') + ')';
      if (s.successIndicators && s.successIndicators.length > 0) {
        strategiesHtml += '<br><span class="small">Success: ' + escapeHtml(String(s.successIndicators[0])) + '</span>';
      }
      strategiesHtml += '</li>';
    });
    strategiesHtml += '</ul>';
  } else if (hypotheses && hypotheses.length > 0) {
    strategiesHtml = '<p>No confirmed strategies yet (established opportunities required). Hypotheses need validation:</p><ul>' +
      hypotheses.map(h => '<li><strong>' + escapeHtml(h.title || 'Hypothesis') + '</strong>: ' + escapeHtml(h.recommendation || h.evidence || 'Collect more data to validate.') + '</li>').join('') + '</ul>';
  } else {
    strategiesHtml = '<p>No strategies generated with current data.</p>';
  }
  const gaps = (discovery && discovery.verified && discovery.verified.businessIdentity && discovery.verified.businessIdentity.gaps) || [];
  const biGaps = (bi && bi.verified && bi.verified.financialHealth && bi.verified.financialHealth.gaps) || [];
  const allGaps = [...gaps, ...biGaps].filter(Boolean);
  if (allGaps.length) strategiesHtml += '<div class="small" style="margin-top:8px;"><b>Data gaps:</b> ' + allGaps.slice(0,6).map(g=>escapeHtml(String(g))).join('; ') + '</div>';
  document.getElementById('gs-strategies').innerHTML = strategiesHtml;

  // 5. PRIORITISATION
  const prioritised = prioritiseStrategies(strategies, state.businessResources || {}, state.businessConstraints || {});
  let prioritiesHtml = '';
  if (prioritised && prioritised.length > 0) {
    prioritiesHtml += '<ol>';
    prioritised.forEach((s, i) => {
      prioritiesHtml += '<li>Priority ' + (i+1) + ': ' + s.title + ' — ' + s.priorityExplanation + '</li>';
    });
    prioritiesHtml += '</ol>';
  } else {
    prioritiesHtml = '<p>No strategies to prioritize.</p>';
  }
  document.getElementById('gs-priorities').innerHTML = prioritiesHtml;

  // 6. IMPLEMENTATION ROADMAPS
  const roadmaps = generateRoadmaps(strategies, state.businessResources || {}, state.businessConstraints || {});
  let roadmapsHtml = '';
  if (roadmaps.immediate && roadmaps.immediate.length > 0) {
    roadmapsHtml += '<h4>Immediate</h4><ul>';
    roadmaps.immediate.forEach(r => {
      roadmapsHtml += '<li>' + r.objective + ': ' + (r.steps[0] || '') + '</li>';
    });
    roadmapsHtml += '</ul>';
  }
  if (roadmaps.shortTerm && roadmaps.shortTerm.length > 0) {
    roadmapsHtml += '<h4>Short-term</h4><ul>';
    roadmaps.shortTerm.forEach(r => {
      roadmapsHtml += '<li>' + r.objective + ': ' + (r.steps[0] || '') + '</li>';
    });
    roadmapsHtml += '</ul>';
  }
  if (roadmaps.mediumTerm && roadmaps.mediumTerm.length > 0) {
    roadmapsHtml += '<h4>Medium-term</h4><ul>';
    roadmaps.mediumTerm.forEach(r => {
      roadmapsHtml += '<li>' + r.objective + ': ' + (r.steps[0] || '') + '</li>';
    });
    roadmapsHtml += '</ul>';
  }
  if (roadmaps.longTerm && roadmaps.longTerm.length > 0) {
    roadmapsHtml += '<h4>Long-term</h4><ul>';
    roadmaps.longTerm.forEach(r => {
      roadmapsHtml += '<li>' + r.objective + ': ' + (r.steps[0] || '') + '</li>';
    });
    roadmapsHtml += '</ul>';
  }
  if (!roadmapsHtml) roadmapsHtml = '<p>No roadmaps available.</p>';
  document.getElementById('gs-roadmaps').innerHTML = roadmapsHtml;

  // 7. AI AGENT RECOMMENDATIONS
  const agentRecs = recommendAgencies({
    opportunities: { establishedOpportunities, hypotheses },
    problems,
    constraints: state.businessConstraints || {},
    resources: state.businessResources || {},
    goals: state.businessGoals || []
  });
  let agentsHtml = '';
  if (agentRecs && agentRecs.length > 0) {
    agentsHtml += '<ul>';
    agentRecs.forEach(a => {
      agentsHtml += '<li><strong>' + a.agent + '</strong>: ' + a.whyRecommended + ' (When: ' + a.whenToEngage + ')</li>';
    });
    agentsHtml += '</ul>';
  } else {
    agentsHtml = '<p>No agent recommendations.</p>';
  }
  document.getElementById('gs-agents').innerHTML = agentsHtml;

  // 8. STRATEGY MONITORING
  const monitoring = defineMonitoringStructure();
  let monitoringHtml = '<p>No strategies tracked yet.</p>';
  if (monitoring.strategies && monitoring.strategies.length > 0) {
    monitoringHtml = '<ul><li>Strategies: ' + monitoring.strategies.length + '</li></ul>';
  }
  document.getElementById('gs-monitoring').innerHTML = monitoringHtml;
}

// MAP ChiiTech STATE to DISCOVERY ENGINE INPUT
function renderDiscovery() {
  // Gather business data from ChiiTech state
  const products = state.products || [];
  const customers = state.customers || [];
  const sales = state.sales || [];
  const expenses = state.expenses || [];

  // RUN DISCOVERY ENGINE
  const discoveryResult = discoverBusiness({ products, customers, sales, expenses });

  // Build HTML for Discovery sections
  let html = '';

  // VERIFIED PROFILE
  const verified = discoveryResult.verified;
  html += `<div class="af-engine-block"><div class="section-header"><h2>Business Profile</h2></div>`;
  html += `<div class="stat"><div class="label">Industry</div><div class="value" id="disc-industry">` + (verified.industry.primary || 'Unknown') + `\</div><div class="stat-foot">Primary industry classification</div></div>`;
  html += `<div class="stat"><div class="label">Business Model</div><div class="value" id="disc-business-model">` + (verified.businessModel.primaryModel || 'unknown') + `\</div><div class="stat-foot">Primary business model</div></div>`;
  html += `<div class="stat"><div class="label">Business Size</div><div class="value" id="disc-size">` + (verified.sizeClass.sizeClass || 'unknown') + `\</div><div class="stat-foot">` + (verified.sizeClass.confidence ? 'Confidence: ' + (verified.sizeClass.confidence * 100).toFixed(1) + '%' : '') + `\</div></div>`;
  html += `<div class="stat"><div class="label">Customer Count</div><div class="value" id="disc-customer-count">` + (verified.customerProfile ? verified.customerProfile.customerCount || 0 : 0) + `\</div><div class="stat-foot">Total customer records</div></div>`;
  html += `<div class="stat"><div class="label">Average Spending</div><div class="value" id="disc-avg-spending">₦` + (verified.customerProfile ? verified.customerProfile.averageSpending || 0 : 0).toLocaleString('en-NG') + `\</div><div class="stat-foot">Total spending / customer count</div></div>`;
  html += `<div class="stat"><div class="label">Repeat Purchase Rate</div><div class="value" id="disc-repeat-rate">` + (verified.customerProfile ? ((verified.customerProfile.repeatPurchaseRate > 1 ? verified.customerProfile.repeatPurchaseRate : verified.customerProfile.repeatPurchaseRate * 100).toFixed(1) + '%') : 'N/A') + `\</div><div class="stat-foot">Customers with 2+ purchases</div></div>`;
  html += `<div class="stat"><div class="label">Customer Concentration (HHI)</div><div class="value" id="disc-customer-hhi">` + (verified.customerConcentration ? verified.customerConcentration.herfindalIndex.toFixed(4) : 'N/A') + `\</div><div class="stat-foot">` + (verified.customerConcentration ? (verified.customerConcentration.concentration || 'N/A') : 'N/A') + `\</div></div>`;
  html += `<div class="section-footer">Data based on ` + (state.products ? state.products.length : 0) + ` products, ` + (state.customers ? state.customers.length : 0) + ` customers, ` + (state.sales ? state.sales.length : 0) + ` sales</div>`;
  html += `<\/div>`;

  // STRENGTHS & WEAKNESSES
  const strengths = verified.strengths || [];
  const weaknesses = verified.weaknesses || [];
  const growthBarriers = verified.growthBarriers || [];

  let contentHtml = '';
  if (strengths.length > 0) {
    contentHtml += '<h3>Strengths</h3><ul>';
    strengths.forEach(s => contentHtml += '<li>' + s + '</li>');
    contentHtml += '</ul>';
  }
  if (weaknesses.length > 0) {
    contentHtml += '<h3>Weaknesses</h3><ul>';
    weaknesses.forEach(w => contentHtml += '<li>' + w + '</li>');
    contentHtml += '</ul>';
  }
  if (growthBarriers.length > 0) {
    contentHtml += '<h3>Growth Barriers</h3><ul>';
    growthBarriers.forEach(b => contentHtml += '<li>' + b + '</li>');
    contentHtml += '</ul>';
  }
  if (contentHtml) {
    html += `<div><h3>Strengths & Weaknesses</h3>` + contentHtml + `</div>`;
  }

  // OPPORTUNITIES
  const opportunities = verified.opportunities || [];
  if (opportunities && opportunities.length > 0) {
    html += `<div class="af-engine-block"><div class="section-header"><h2>Identified Opportunities</h2></div>`;
    html += `<ul>`;
    opportunities.forEach(o => html += '<li>' + o + '</li>');
    html += `</ul></div>`;
  }

  // INSERT INTO PAGE
  const discContainer = document.getElementById('disc-container');
  if (discContainer) {
    discContainer.innerHTML = html;
  }
}

// Business Discovery Engine renderer — invoked above; the function definition
// is placed earlier in this file (renderDiscovery) and uses the discovery module
// (js/discovery.js) for deterministic, industry-agnostic business profiling.