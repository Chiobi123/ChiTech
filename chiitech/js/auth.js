/* ChiiTech auth layer — now backed by real Supabase Auth. Session details
   the rest of the app needs synchronously are still cached in
   sessionStorage as `session` (same shape as before), rebuilt from a real
   Supabase Auth session + the matching `profiles` row on sign-in. */

/* ============================================================
   CHIITECH AUTH LAYER
   ------------------------------------------------------------
   FOUR ROLES EXIST IN THIS APP:
     - 'super_admin'   → one reserved account (see SUPER_ADMIN_EMAIL in
                          data.js). Sees every company. Gets that role by
                          matching that exact email — see
                          ensure_super_admin() in the database and the
                          call to it in login() below.
     - 'company_admin' → owns one company. Full access to everything
                          inside it, plus Team & Billing pages.
     - 'worker'         → belongs to one company. Only sees the sections
                          listed in their `departments` array (see
                          DEPARTMENTS in data.js and SECTION_ACCESS
                          below). Joins with a company code via
                          joinAsWorker() below — the admin assigns
                          departments afterward from the Team page (a
                          real signed-in worker's account never has its
                          password touched by anyone but themself; see
                          the note on that in joinAsWorker()).
     - 'auditor'        → invited by email, accepts a single-use token with their own Supabase Auth account, approved by the admin. Read-only Command Center (SELECT-only RLS + client write refusal).

   `session` (declared below) holds whoever is currently signed in and is
   what the rest of the app checks before showing UI. It's kept in
   sessionStorage — see js/supabase-config.js, which also points
   Supabase's own token storage at sessionStorage, so both share the
   same "closing the tab signs you out" lifetime.
   ============================================================ */

/** Basic client-side login throttling: after repeated failed attempts
 *  for the same email, force a short cool-down before trying again.
 *  Supabase Auth has its own real server-side rate limiting underneath
 *  this now — this is just an extra, harmless speed bump in the UI. */
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_LOCKOUT_MS = 30000;
function loginAttemptsKey(email){ return 'chiitech_attempts_'+email; }
function readLoginThrottle(email){
  try {
    const raw = sessionStorage.getItem(loginAttemptsKey(email));
    if(!raw) return {count:0, last:0};
    const data = JSON.parse(raw);
    const count = Number(data && data.count);
    const last = Number(data && data.last);
    if(!Number.isFinite(count) || !Number.isFinite(last)) return {count:0, last:0};
    return {count, last};
  } catch(e){ return {count:0, last:0}; }
}
function checkLoginThrottle(email){
  const data = readLoginThrottle(email);
  if(data.count>=LOGIN_ATTEMPT_LIMIT && Date.now()-data.last<LOGIN_LOCKOUT_MS){
    return {blocked:true, waitSec: Math.ceil((LOGIN_LOCKOUT_MS-(Date.now()-data.last))/1000)};
  }
  return {blocked:false};
}
function recordLoginFailure(email){
  const data = readLoginThrottle(email);
  data.count = (Date.now()-data.last>LOGIN_LOCKOUT_MS) ? 1 : data.count+1;
  data.last = Date.now();
  try { sessionStorage.setItem(loginAttemptsKey(email), JSON.stringify(data)); } catch(e){}
}
function clearLoginThrottle(email){ sessionStorage.removeItem(loginAttemptsKey(email)); }

let session = null; // { email, role, companyId, name, departments, grantId?, accessCode? }
let platform = null;
let myCompany = null; // own company row for company roles (platform_overview is super_admin-only)

async function loadMyCompany(){
  myCompany = null;
  if(!session || !session.companyId) return;
  try {
    const {data, error} = await sb.from('companies').select('id,name,code,plan').eq('id', session.companyId).maybeSingle();
    if(!error && data) myCompany = data;
  } catch(e){}
}

function currentCompany(){
  if(myCompany && (!session || !session.companyId || myCompany.id===session.companyId)) return myCompany;
  if(!session || !session.companyId) return null;
  if(!platform || !platform.companies) return null;
  return platform.companies.find(c=>c.id===session.companyId) || null;
}

function loadSession(){
  const raw = sessionStorage.getItem('chiitech_session');
  if(!raw) return null;
  try { return JSON.parse(raw); } catch(e){ return null; }
}
function saveSession(s){ sessionStorage.setItem('chiitech_session', JSON.stringify(s)); }
function clearSession(){ sessionStorage.removeItem('chiitech_session'); }

/** Boot-time revalidation (Section 1 fix): never trust the cached session
 *  alone. Compares the stored session against the live Supabase Auth user
 *  + profiles row. Returns {ok:true, session} or {ok:false, reason}.
 *  Clears stale storage whenever the identity changed, signed out, or was
 *  closed — so switching accounts in one browser can never briefly render
 *  the previous account's dashboard. Transient network/DB errors return
 *  reason 'transient' WITHOUT clearing storage, so a refresh during a
 *  network blip never signs a valid user out. */
async function validateStoredSession(){
  const stored = loadSession();
  // Auditors sign in with their own Supabase Auth accounts (invitation
  // model), so they revalidate exactly like every other role below.
  let user = null;
  try {
    const res = await sb.auth.getUser();
    user = res.data.user;
  } catch(e){ return {ok:false, reason:'transient'}; }
  if(!user){ if(stored) clearSession(); return {ok:false, reason:'no-auth-user'}; }
  let profile = null, perr = null;
  try {
    const res = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    profile = res.data; perr = res.error;
  } catch(e){ perr = e; }
  if(perr){ return {ok:false, reason:'transient'}; }
  if(!profile){ clearSession(); return {ok:false, reason:'no-profile'}; }
  if(profile.deleted_at){ clearSession(); return {ok:false, reason:'deleted'}; }
  const fresh = {
    email: profile.email, role: profile.role, companyId: profile.company_id,
    name: profile.name, departments: profile.departments||[],
    active: profile.active !== false
  };
  if((fresh.role==='worker' || fresh.role==='auditor') && fresh.active===false){ clearSession(); return {ok:false, reason:'not-approved', role:fresh.role}; }
  const same = stored
    && String(stored.email||'').trim().toLowerCase()===String(fresh.email||'').trim().toLowerCase()
    && stored.role===fresh.role
    && String(stored.companyId||'')===String(fresh.companyId||'');
  if(!same){
    clearSession();
    if(!stored) return {ok:false, reason:'no-stored-session'};
    return {ok:false, reason:'identity-changed'};
  }
  return {ok:true, session:fresh};
}

/** Fetches the signed-in Supabase Auth user's own profiles row and
 *  builds it into the same `session` shape the rest of the app expects.
 *  Returns null if there's no matching profile yet (shouldn't normally
 *  happen — register/join flows always create one in the same step as
 *  the auth account — but is handled rather than left to throw). */
async function buildSessionFromProfile(knownUser){
  let user = knownUser || null;
  if(!user){
    try {
      const res = await sb.auth.getUser();
      user = res && res.data ? res.data.user : null;
    } catch(e){ return null; }
  }
  if(!user) return null;
  const {data:profile, error} = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if(error || !profile) return null;
  if(profile.deleted_at) return 'deleted';
  return {
    email: profile.email, role: profile.role, companyId: profile.company_id,
    name: profile.name, departments: profile.departments||[],
    active: profile.active !== false
  };
}

/* ---------------- Admin: register a new company ---------------- */
async function registerCompany(){
  const companyName = document.getElementById('reg-company').value.trim();
  const name = document.getElementById('reg-name').value.trim();
  const email = document.getElementById('reg-email').value.trim().toLowerCase();
  const password = document.getElementById('reg-password').value;

  if(!companyName || !name || !email || !password){
    authError('Fill in every field to register your company.'); return;
  }
  if(password.length < 8){ authError('Password must be at least 8 characters.'); return; }
  if(!document.getElementById('reg-consent').checked){ authError('Please accept the Terms & Privacy Policy to continue.'); return; }

  const {data, error} = await sb.auth.signUp({ email, password });
  if(error){ authError(error.message); return; }
  if(!data.session){
    authError('Check your email to confirm your account, then sign in.'); return;
  }

  const {data:rpcData, error:rpcError} = await sb.rpc('register_company', {
    p_company_name: companyName, p_admin_name: name
  });
  if(rpcError){ authError(rpcError.message); return; }
  if(!rpcData || !rpcData[0]){ authError('Company record was not created — try signing in, or contact support.'); return; }
  const {company_id, company_code} = rpcData[0];

  session = { email, role:'company_admin', companyId:company_id, name, departments:['all'] };
  clearSession(); saveSession(session);
  await bootApp();
  setTimeout(()=> toast(`Company created! Your company code is ${company_code} — find it any time on the Team page.`, 6000), 400);
}

/* ---------------- Unified sign-in (single front door) ----------------
   Email + password only — no codes, no roles on screen. Supabase
   authenticates; the profiles table (via RLS) decides who this is and
   bootApp routes to the right console. Authorization stays in the
   database, never in a client-side role value. */
async function login(){
  const btn = document.getElementById('login-btn');
  const email = document.getElementById('login-email').value.trim().toLowerCase();
  const password = document.getElementById('login-pass').value;

  const throttle = checkLoginThrottle(email);
  if(throttle.blocked){ authError(`Too many attempts — try again in ${throttle.waitSec}s.`); return; }

  if(btn){ btn.disabled = true; btn.textContent = 'Signing in…'; }
  try {
  const {data, error} = await sb.auth.signInWithPassword({ email, password });
  if(error){ recordLoginFailure(email); authError('No account matches that email/password.'); return; }

  if(isSuperAdmin(email)){
    try {
      await sb.rpc('ensure_super_admin'); // reserved platform account; password stays in Supabase Auth
    } catch(e){ authError('Platform check failed — try again.'); return; }
  }

  const built = await buildSessionFromProfile(data.user);
  if(built==='deleted'){
    await sb.auth.signOut();
    authError('This account has been closed. Contact support if you believe this is a mistake.'); return;
  }
  if(!built || !['super_admin','company_admin','worker','auditor'].includes(built.role)){
    await sb.auth.signOut();
    authError('No account matches that email/password.'); return;
  }
  if(built.active===false){
    await sb.auth.signOut();
    if(built.role==='company_admin'){ authError('This account is paused. Contact support.'); return; }
    showWaitingRoom(built.role);
    return;
  }
  clearLoginThrottle(email);
  hideOAuthSignup();
  session = built;
  clearSession(); saveSession(session);
  await bootApp({ identityVerified: true });
  } finally {
    if(btn){ btn.disabled = false; btn.textContent = 'Sign in'; }
  }
}

/* Last-resort error surfacing: any uncaught runtime error shows its message
   as a toast so failures are never silent blank screens. */
window.addEventListener('error', (e)=>{
  try { toast('Something went wrong: ' + (e.message || 'unknown error'), 5000); } catch(_){}
});

/* ---------------- Worker: join via invitation token ----------------
   The company code is only an identifier — membership requires a
   single-use, expiring, email-bound invitation (see migration 22).
   The worker creates their own Supabase Auth account, then the token
   links that identity to the company as an inactive worker the admin
   must approve (assign departments + activate). */
async function joinAsWorker(){
  const token = document.getElementById('join-worker-token').value.replace(/\s+/g,'');
  const name = document.getElementById('join-worker-name').value.trim();
  const email = document.getElementById('join-worker-email').value.trim().toLowerCase();
  const password = document.getElementById('join-worker-pass').value;

  if(!token || !name || !email || !password){ authError('Fill in every field, including your invitation token.'); return; }
  if(password.length < 8){ authError('Password must be at least 8 characters.'); return; }

  // Already signed in (e.g. via Google): skip account creation and accept
  // the invitation directly with this identity.
  const {data:{user:existing}} = await sb.auth.getUser();
  if(!existing){
    const {data, error} = await sb.auth.signUp({ email, password });
    if(error){
      // Account exists but was never linked: sign in with the given
      // password and continue accepting below — never dead-end.
      if(/already|exists|registered/i.test(error.message||'')){
        const {error:signError} = await sb.auth.signInWithPassword({ email, password });
        if(signError){ authError('That email already has an account — sign in on the main screen first, then accept the invitation here.'); return; }
      } else { authError(error.message); return; }
    }
    else if(!data.session){ authError('Check your email to confirm your account, then sign in and accept the invitation.'); return; }
  }

  // One token field serves both invitation kinds: worker tokens first,
  // then auditor tokens. The database decides which (and rejects both).
  let rpcData = null, rpcError = null, kind = 'worker';
  ({data:rpcData, error:rpcError} = await sb.rpc('accept_invitation', { p_token: token }));
  if(rpcError){
    ({data:rpcData, error:rpcError} = await sb.rpc('accept_auditor_invite', { p_token: token }));
    kind = 'auditor';
  }
  if(rpcError){
    await sb.auth.signOut();
    authError(/no longer valid|expired/i.test(rpcError.message||'')
      ? 'That invitation was already used or expired — ask your admin for a fresh one.'
      : noSuchInvitation(token));
    return;
  }

  const built = await buildSessionFromProfile();
  if(!built || (kind==='worker' ? built.role!=='worker' : built.role!=='auditor')){ await sb.auth.signOut(); authError('Invitation accepted but the profile could not be loaded. Ask your admin.'); return; }
  session = built;
  clearSession(); saveSession(session);
  await bootApp({ identityVerified: true });
  setTimeout(()=> toast(kind==='auditor'
    ? 'Auditor invitation accepted — access is active now. Sign in on the main screen.'
    : 'Invitation accepted — your admin will assign your access and approve you shortly.', 6000), 400);
}

/* ---------------- Google sign-in (optional OAuth method) ----------------
   Uses Supabase Auth OAuth — no Google secrets in this file. Google users
   NEVER auto-receive privileges: after redirect, an identity with no
   profiles row lands on the unlinked-account notice, never a dashboard. */

/** Supabase reports OAuth failures in the URL *fragment* (#error=...), while
 *  our own redirects use the query string. Read both, so a refusal from
 *  Google is explained instead of leaving a silent sign-in screen. */
function oauthErrorFromUrl(){
  try{
    const needle = new URLSearchParams((window.location.hash||'').replace(/^#/,''));
    const query = new URLSearchParams(window.location.search||'');
    for(const p of [needle, query]){
      const code = p.get('error') || p.get('error_code');
      if(code) return { code, description: p.get('error_description') || p.get('error') || code };
    }
  }catch(e){}
  return null;
}

/** Human-readable reason for an OAuth refusal. The common ones have known
 *  fixes, so say what to change instead of echoing Google's error code. */
function oauthErrorMessage(code, description){
  const why = String(description || code || '').replace(/\+/g,' ');
  const all = (code||'') + ' ' + why;
  if(/redirect_uri_mismatch/i.test(all)){
    return 'Google rejected the return address. In Google Cloud Console the OAuth client must list exactly https://qmypqghktxlscibgxgxo.supabase.co/auth/v1/callback as an authorised redirect URI.';
  }
  if(/access_denied/i.test(all)) return 'Google sign-in was cancelled before it finished.';
  if(/provider is not enabled/i.test(all)) return 'Google sign-in is not enabled on the Supabase project yet (Authentication → Providers → Google).';
  if(/invalid.*redirect/i.test(all)) return 'Supabase rejected the return address. Add this site to Authentication → URL Configuration → Redirect URLs.';
  return 'Google sign-in was refused: ' + why;
}

/** True when this page load is the return leg of an OAuth redirect. */
function isOAuthReturn(){
  return /(access_token|refresh_token|code|error|error_description)=/
    .test((window.location.hash||'') + (window.location.search||''));
}

/** Strips tokens and OAuth errors from the address bar once they have been
 *  consumed, so refreshing does not replay a dead token and the URL is safe
 *  to copy or share. */
function scrubAuthFragment(){
  try{
    if(isOAuthReturn()){
      window.history.replaceState({}, '', window.location.pathname);
    }
  }catch(e){}
}

/** Supabase Auth reads the OAuth fragment asynchronously. Asking for the user
 *  straight away can race the client and look like "nothing happened", so
 *  wait a few seconds for the session to settle before giving up. */
async function waitForAuthUser(timeoutMs){
  const deadline = Date.now() + (timeoutMs || 4000);
  while(Date.now() < deadline){
    try{
      const {data, error} = await sb.auth.getSession();
      if(!error && data && data.session){
        const {data:userData} = await sb.auth.getUser();
        if(userData && userData.user) return userData.user;
      }
    }catch(e){}
    await new Promise(r=>setTimeout(r, 150));
  }
  return null;
}

async function loginWithGoogle(){
  // Start from a clean identity: a leftover local session or a stale OAuth
  // fragment makes the chooser reuse the previous Google account.
  try{ scrubAuthFragment(); }catch(e){}
  try{ await sb.auth.signOut({ scope: 'local' }); }catch(e){}
  const {error} = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + window.location.pathname,
      queryParams: { prompt: 'select_account' }
    }
  });
  if(error) authError(oauthErrorMessage(error.code, error.message));
}

/** Shown when a signed-in OAuth identity has no ChiiTech profile:
 *  no dashboard, no role — onboarding form plus guidance. */
function showUnlinkedNotice(userOrEmail){
  clearSession(); session = null; myCompany = null;
  const user = userOrEmail && typeof userOrEmail==='object' ? userOrEmail : null;
  const email = user?.email || String(userOrEmail||'unknown address');
  const metadata = user?.user_metadata || {};
  const suggestedName = String(metadata.full_name || metadata.name || metadata.display_name || '').trim();
  try{ document.getElementById('app').classList.add('hidden'); }catch(e){}
  try{ document.getElementById('login-screen').classList.remove('hidden'); }catch(e){}
  try{
    document.getElementById('oauth-email').textContent = email;
    ['oauth-name','oauth-worker-name','oauth-auditor-name'].forEach(id=>{
      const field=document.getElementById(id);
      if(field && !field.value) field.value=suggestedName;
    });
    showOAuthRoleChooser();
    showAuthView('oauth');
  }catch(e){}
}

/** Waiting room: invite accepted but admin hasn't approved yet. The login
 *  screen stays, showing where to return — no dashboard, no data. */
function showWaitingRoom(who, note){
  clearSession(); session = null;
  try{ document.getElementById('app').classList.add('hidden'); }catch(e){}
  try{ document.getElementById('login-screen').classList.remove('hidden'); }catch(e){}
  try{
    document.getElementById('waiting-text').textContent = note ||
      `Your ${who||'worker'} account is created. Ask your company admin to assign your access and approve you, then sign in again on this screen.`;
  }catch(e){}
  showAuthView('waiting');
}

/** No invitation row matched the typed token. Say exactly that, show the
 *  tail of what was typed so it can be compared with the admin's table,
 *  and point at the one-tap link instead of retyping. */
function noSuchInvitation(token){
  const tail = (token||'').slice(-4) || '—';
  return `No invitation matches “…${tail}”. Most likely: (1) an old/used token — ask your admin for the newest one, (2) a partial copy — open the invitation LINK instead of typing, (3) wrong account type — worker tokens go in Join, auditor tokens here (either works, but the link is safest).`;
}

function hideOAuthSignup(){ try{ showOAuthRoleChooser(); showAuthView('signin'); }catch(e){} }

function showOAuthRoleChooser(){
  document.querySelectorAll('#auth-view-oauth .oauth-step').forEach(el=>el.classList.add('hidden'));
  const chooser=document.getElementById('oauth-role-choice');
  if(chooser) chooser.classList.remove('hidden');
  const err=document.getElementById('auth-error');
  if(err) err.classList.add('hidden');
}

function chooseOAuthRole(role){
  if(!['owner','worker','auditor'].includes(role)) return;
  document.querySelectorAll('#auth-view-oauth .oauth-step').forEach(el=>el.classList.add('hidden'));
  const pane=document.getElementById('oauth-role-'+role);
  if(pane) pane.classList.remove('hidden');
  const err=document.getElementById('auth-error');
  if(err) err.classList.add('hidden');
}

/** Google sign-up for owners: creates the company under the current OAuth
 *  identity (no password involved) and signs them in as company_admin. */
async function registerCompanyWithOAuth(){
  const companyName = document.getElementById('oauth-company').value.trim();
  const name = document.getElementById('oauth-name').value.trim();
  if(!companyName || !name){ authError('Enter your company name and your name.'); return; }
  const {data:{user:oauthUser}} = await sb.auth.getUser();
  if(oauthUser && isSuperAdmin(oauthUser.email)){ authError('That address is reserved — sign in normally instead.'); return; }
  const {data:rpcData, error:rpcError} = await sb.rpc('register_company', {
    p_company_name: companyName, p_admin_name: name
  });
  if(rpcError){ authError(rpcError.message); return; }
  const built = await buildSessionFromProfile(oauthUser);
  if(!built){ authError('Company created but profile lookup failed — sign in again.'); return; }
  clearSession(); session = built; saveSession(session);
  hideOAuthSignup();
  await bootApp({ identityVerified: true });
  setTimeout(()=> toast(`Company created! Your company code is ${rpcData[0].company_code}.`, 6000), 400);
}

/** Join an existing company using the Google identity and a single-use worker invite. */
async function acceptGoogleWorkerInvite(){
  const token=(document.getElementById('oauth-worker-token').value||'').replace(/\s+/g,'');
  const name=document.getElementById('oauth-worker-name').value.trim();
  const {data:{user}}=await sb.auth.getUser();
  if(!user){authError('Your Google session expired. Sign in with Google again.');return;}
  if(isSuperAdmin(user.email)){authError('The reserved platform account cannot join a company as a worker.');return;}
  if(!token||!name){authError('Enter your full name and worker invitation token.');return;}
  const {error:metaError}=await sb.auth.updateUser({data:{full_name:name,name}});
  if(metaError){authError('Could not save your Google profile name. Please try again.');return;}
  const {error}=await sb.rpc('accept_invitation',{p_token:token});
  if(error){authError(noSuchInvitation(token));return;}
  const built=await buildSessionFromProfile(user);
  if(!built||built.role!=='worker'){
    await sb.auth.signOut();clearSession();session=null;
    authError('The invitation was accepted but the worker profile could not be verified. Contact the company administrator.');
    return;
  }
  if(built.active===false){
    await sb.auth.signOut();clearSession();session=null;
    showWaitingRoom('worker','Your worker invitation was accepted. Your company administrator must assign your departments and approve your access before you can enter the workspace.');
    return;
  }
  clearSession();session=built;saveSession(session);
  await bootApp({identityVerified:true});
  setTimeout(()=>toast('Your worker access is active. Welcome to the company workspace.',5000),400);
}

/** Join as an invited external auditor. The existing invitation RPC assigns the role;
 *  finishAuditorSignIn then checks the company code and enforces read-only access. */
async function acceptGoogleAuditorInvite(){
  const code=(document.getElementById('oauth-auditor-code').value||'').replace(/\s+/g,'').toUpperCase();
  const token=(document.getElementById('oauth-auditor-token').value||'').replace(/\s+/g,'');
  const name=document.getElementById('oauth-auditor-name').value.trim();
  const {data:{user}}=await sb.auth.getUser();
  if(!user){authError('Your Google session expired. Sign in with Google again.');return;}
  if(isSuperAdmin(user.email)){authError('The reserved platform account cannot register as an auditor.');return;}
  if(!code||!token||!name){authError('Enter your full name, company code and auditor invitation token.');return;}
  const {error:metaError}=await sb.auth.updateUser({data:{full_name:name,name}});
  if(metaError){authError('Could not save your Google profile name. Please try again.');return;}
  const {error}=await sb.rpc('accept_auditor_invite',{p_token:token});
  if(error){authError(noSuchInvitation(token));return;}
  await finishAuditorSignIn(code,true);
}

/** Google login for already-linked accounts: role comes from the profiles
 *  table only — OAuth never grants a role by itself. */
async function finishOAuthLogin(){
  const returning = isOAuthReturn();
  const user = returning ? await waitForAuthUser(4000) : (await sb.auth.getUser()).data.user;
  if(!user){
    // Ordinary visit to the sign-in screen: nothing to do, stay quiet.
    if(!returning) return;
    // We came back from Google but no session was created. Say so instead of
    // leaving the user on a sign-in screen that looks like nothing happened.
    scrubAuthFragment();
    authError('Google returned you to the app but no session was created. Most likely the address Google sent you to is not this site — check Authentication → URL Configuration → Site URL in Supabase is https://chiitech.pages.dev/.');
    return;
  }
  scrubAuthFragment();
  const built = await buildSessionFromProfile(user);
  if(built === 'deleted'){ await sb.auth.signOut(); hideOAuthSignup(); authError('This account has been closed.'); return; }
  if(!built){ showUnlinkedNotice(user); return; }
  if(built.active===false){ await sb.auth.signOut(); hideOAuthSignup(); authError('Your account is waiting for your admin to approve it. Ask them to assign your access first.'); return; }
  clearSession(); session = built; saveSession(session);
  hideOAuthSignup();
  await bootApp({ identityVerified: true });
}

/* ---------------- Worker sign-in (dedicated screen) ----------------
   Email + password only. The profile's company binding (via RLS) is
   authoritative — no company code needed at sign-in. */
async function loginAsWorker(){
  const email = document.getElementById('login-worker-email').value.trim().toLowerCase();
  const password = document.getElementById('login-worker-pass').value;
  const throttle = checkLoginThrottle(email);
  if(throttle.blocked){ authError(`Too many attempts — try again in ${throttle.waitSec}s.`); return; }
  const {error} = await sb.auth.signInWithPassword({ email, password });
  if(error){ recordLoginFailure(email); authError('No worker account matches that email/password.'); return; }
  const built = await buildSessionFromProfile();
  if(built==='deleted'){ await sb.auth.signOut(); authError('This account has been closed.'); return; }
  if(!built || built.role!=='worker'){ await sb.auth.signOut(); authError('That account is not a worker account — use the main sign in.'); return; }
  if(built.active===false){ await sb.auth.signOut(); showWaitingRoom('worker'); return; }
  clearLoginThrottle(email);
  hideOAuthSignup();
  session = built;
  clearSession(); saveSession(session);
  await bootApp({ identityVerified: true });
}

/* ---------------- Auditor sign-in ----------------
   Two separate doors, never mixed:
   - loginAuditorReturning: approved auditors, email + password + code.
   - acceptAuditorInvite: first visit with company code + name + invited
     email + token + new password. Invitation tokens are single-use and
     email-bound in the database, so a used token cleanly reports
     "no longer valid" instead of the confusing "account exists". */
async function loginAuditorReturning(){
  const code = (document.getElementById('login-auditor-code').value||'').replace(/\s+/g,'').toUpperCase();
  const email = document.getElementById('login-auditor-email').value.trim().toLowerCase();
  const password = document.getElementById('login-auditor-pass').value;
  if(!code || !email || !password){ authError('Enter your company code, email and password.'); return; }
  const {error} = await sb.auth.signInWithPassword({ email, password });
  if(error){ authError('No auditor account matches those details. First visit? Use “First visit — accept invitation” above.'); return; }
  await finishAuditorSignIn(code);
}

async function acceptAuditorInvite(){
  const code = (document.getElementById('accept-auditor-code').value||'').replace(/\s+/g,'').toUpperCase();
  const name = document.getElementById('accept-auditor-name').value.trim();
  const email = document.getElementById('accept-auditor-email').value.trim().toLowerCase();
  const token = (document.getElementById('accept-auditor-token').value||'').replace(/\s+/g,'');
  const password = document.getElementById('accept-auditor-pass').value;
  if(!code || !name || !email || !token || !password){ authError('Fill in every field, including your invitation token.'); return; }
  if(password.length < 8){ authError('Password must be at least 8 characters.'); return; }
  const {data:{user:existing}} = await sb.auth.getUser();
  if(!existing){
    const {data, error} = await sb.auth.signUp({ email, password });
    if(error){
      // Account already exists but was never linked: sign in with the
      // given password and continue accepting below — never dead-end.
      if(/already|exists|registered/i.test(error.message||'')){
        const {error:signError} = await sb.auth.signInWithPassword({ email, password });
        if(signError){ authError('That email already has an account — sign in on the “Sign in” tab instead (no token needed).'); return; }
      } else { authError(error.message); return; }
    } else if(!data.session){ authError('Check your email to confirm your account, then accept again.'); return; }
  }
  const {error:rpcError} = await sb.rpc('accept_auditor_invite', { p_token: token });
  if(rpcError){
    // Token might belong to a worker invitation — try that table too, so
    // the kind of token never matters, only its validity.
    const {error:workerError} = await sb.rpc('accept_invitation', { p_token: token });
    if(!workerError){
      const wbuilt = await buildSessionFromProfile();
      if(!wbuilt || wbuilt.role!=='worker'){ await sb.auth.signOut(); authError('Invitation accepted but the profile could not be loaded. Ask your admin.'); return; }
      clearSession(); session = wbuilt; saveSession(session);
      await bootApp({ identityVerified: true });
      setTimeout(()=> toast('Invitation accepted — your admin will assign your access and approve you shortly.', 6000), 400);
      return;
    }
    await sb.auth.signOut();
    authError(noSuchInvitation(token));
    return;
  }
  await finishAuditorSignIn(code, true);
}

/** Shared tail: build the auditor session, verify the company code against
 *  the auditor's own company, enforce approval, boot the Command Center. */
async function finishAuditorSignIn(code, firstVisit){
  const built = await buildSessionFromProfile();
  if(!built || built==='deleted' || built.role!=='auditor'){ await sb.auth.signOut(); authError('That account is not an auditor account.'); return; }
  clearSession(); session = built; saveSession(session);
  await loadMyCompany();
  const mine = currentCompany();
  if(!mine || (mine.code||'').toUpperCase()!==code){
    await sb.auth.signOut(); clearSession(); session = null;
    authError('That company code does not match this auditor account — check it with your admin.'); return;
  }
  if(built.active===false){ await sb.auth.signOut(); clearSession(); session = null; showWaitingRoom('auditor', 'This auditor access is currently suspended. Contact the company admin to reinstate it.'); return; }
  await bootAuditorDirect();
  if(firstVisit) setTimeout(()=> toast('Invitation accepted — welcome to your read-only Command Center.', 5000), 400);
}

/** Direct auditor boot: renders the Command Center immediately, bypassing
 *  every gate. Called by finishAuditorSignIn after all checks pass.
 *  Uses auditor_self_data() RPC — auditors cannot read their own profiles
 *  row via RLS, so loadBusiness() would throw and bounce them to sign-in.
 *  Fully synchronous after the RPC — no async gaps for the login screen. */
async function bootAuditorDirect(){
  veilOn();
  // Blackout first: deactivate every section and hide every nav item
  // synchronously, BEFORE any await — so no admin chrome can appear
  // for even a frame while the auditor's records load.
  try {
    document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
    document.querySelectorAll('.nav-link, .mobile-nav .nav-item').forEach(el=>el.classList.add('hidden'));
  } catch(e){}
  try {
    const {data, error} = await sb.rpc('auditor_self_data');
    if(error) throw error;
    const d = data || {};
    state = seedEmptyBusiness();
    state.products = (d.products||[]).map(r=>({ id:r.id, name:r.name, category:r.category, cost:Number(r.cost), price:Number(r.price), stock:Number(r.stock), reorder:Number(r.reorder), updatedBy:r.updatedBy }));
    state.sales = (d.sales||[]).map(r=>({ id:r.id, invoiceNo:r.invoiceNo, time:isoToTs(r.time), items:r.items||[], itemsSummary:r.itemsSummary, subtotal:Number(r.subtotal), discount:Number(r.discount), vat:Number(r.vat), total:Number(r.total), cost:Number(r.cost), customerId:r.customerId, customerName:r.customerName, payment:r.payment, recordedBy:r.recordedBy }));
    state.expenses = (d.expenses||[]).map(r=>({ id:r.id, time:isoToTs(r.time), category:r.category, note:r.note, amount:Number(r.amount), flag:r.flag, reason:r.reason, loggedBy:r.loggedBy }));
    state.orders = (d.orders||[]).map(r=>({ id:r.id, channel:r.channel, customerName:r.customerName, items:r.items, total:Number(r.total), status:r.status, placedAt:isoToTs(r.placedAt), notes:r.notes }));
    state.sop = (d.sop||[]).map(r=>({ id:r.id, area:r.area, description:r.description, frequency:r.frequency, responsible:r.responsible, createdAt:isoToTs(r.createdAt), lastReviewed:isoToTs(r.lastReviewed) }));
    state.auditLog = (d.auditLog||[]).map(r=>({ id:r.id, time:isoToTs(r.time), action:r.action, details:r.details, prevHash:r.prevHash, hash:r.hash, user:r.user }));
    state.team = (d.team||[]).map(r=>({ id:r.id, name:r.name, email:r.email, role:r.role, departments:r.departments||[], active:r.active }));
    state.findings = (d.findings||[]).map(r=>({ id:r.id, title:r.title, description:r.description, severity:r.severity, status:r.status, raisedBy:r.raisedBy, createdAt:isoToTs(r.createdAt), resolvedAt:r.resolvedAt?isoToTs(r.resolvedAt):null, resolvedBy:r.resolvedBy }));
    if(d.settings){
      state.expenseCategories = d.settings.expenseCategories || state.expenseCategories;
      state.taxSettings = d.settings.taxSettings || state.taxSettings;
      state.growth = d.settings.growth || state.growth;
      state.materialityThreshold = d.settings.materialityThreshold!=null ? Number(d.settings.materialityThreshold) : state.materialityThreshold;
    }
    // Hide login, show app — synchronously, no gaps. The Command Center
    // shell (with its loading placeholders) appears instantly; records
    // fill in below as this same block runs.
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    try { await loadMyCompany(); } catch(e){}
    document.querySelectorAll('.nav-link, .mobile-nav .nav-item').forEach(el=>{
      el.classList.toggle('hidden', el.dataset.nav!=='auditor');
    });
    document.getElementById('imp-banner').classList.add('hidden');
    document.getElementById('delete-account-link').classList.add('hidden');
    document.getElementById('sidebar-sub').textContent = (currentCompany()||{}).name || 'Auditor access';
    document.getElementById('sidebar-plan').textContent = 'Auditor — read only';
    const abanner = document.getElementById('auditor-banner');
    abanner.classList.remove('hidden');
    abanner.innerHTML = `🔒 Read-only auditor access — nothing here can be edited`;
    renderAuditorCommandCenter();
    currentSection = 'auditor';
    document.querySelectorAll('.section').forEach(s=>s.classList.remove('active'));
    document.getElementById('sec-auditor').classList.add('active');
    document.getElementById('back-btn').classList.add('hidden');
    document.querySelectorAll('.nav-link, .mobile-nav .nav-item').forEach(el=>{
      el.classList.toggle('active', el.dataset.target === 'auditor');
    });
    toggleMobileMenu(false);
    veilOff();
  } catch(e){
    console.error('auditor boot:', e);
    veilOff();
    try{
      document.getElementById('app').classList.add('hidden');
      document.getElementById('login-screen').classList.remove('hidden');
    }catch(_){}
    toast('Command Center hit a display problem (' + (e.message||'error') + ') — your access is fine, tell support those words.');
  }
}

function showAuditorSub(which){
  document.querySelectorAll('#auth-view-auditor .auth-subtab').forEach(el=>el.classList.toggle('active', el.dataset.sub===(which==='accept'?'aud-accept':'aud-signin')));
  document.getElementById('aud-signin').classList.toggle('hidden', which!=='signin');
  document.getElementById('aud-accept').classList.toggle('hidden', which!=='accept');
}

/* Legacy alias (retired grant-code flow called this). */
async function loginAuditor(){
  return showAuditorSub('signin'), loginAuditorReturning();
}

/** Switches which login-screen view is showing
 *  (signin/register/invite/auditor/forgot). Single simple front door —
 *  roles, codes and setup live behind it, never on it. */
function showAuthView(view){
  document.querySelectorAll('.auth-pane').forEach(el=>el.classList.toggle('active', el.id==='auth-view-'+view));
  const err = document.getElementById('auth-error');
  if(err) err.classList.add('hidden');
}
/* Legacy view aliases retired with the tab markup — all callers use
   showAuthView() directly. */
function showAbout(){
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('about-screen').classList.remove('hidden');
}
function hideAbout(){
  document.getElementById('about-screen').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
}

function authError(msg){
  const el = document.getElementById('auth-error');
  el.textContent = msg;
  el.classList.remove('hidden');
}

/** Self-service "delete my account." Nothing is actually erased from the
 *  database — see soft_delete_company()/soft_delete_my_profile() in the
 *  database, which just flag the row as closed. From this point on:
 *  - the person themself can never see or sign back into it (RLS and
 *    the deleted-account checks in login()/loginAsWorker() above
 *    both enforce that — not just this button being hidden)
 *  - a super_admin can still find and restore it from the Super Admin
 *    console if asked to
 *  A company_admin closes the WHOLE company (everyone in it loses
 *  access, all its data goes with it); a worker only closes their own
 *  individual access — the company and their colleagues are untouched. */
async function deleteMyAccount(){
  if(!session) return;
  const isAdmin = session.role==='company_admin';
  const warning = isAdmin
    ? 'This closes your ENTIRE company account — every worker loses access, and all products, sales, expenses and records become invisible to everyone at your company. Nothing is permanently erased; it can only be restored by the platform admin if you contact them. Continue?'
    : 'This closes your own account. You will no longer be able to sign in, and your access to this company ends. Nothing is permanently erased; it can only be restored by the platform admin if you contact them. Continue?';
  if(!confirm(warning)) return;
  if(!confirm('Are you absolutely sure? This takes effect immediately.')) return;

  const {error} = await sb.rpc(isAdmin ? 'soft_delete_company' : 'soft_delete_my_profile');
  if(error){ alert('Could not close the account: ' + error.message); return; }
  await sb.auth.signOut();
  clearSession();
  window.location.reload();
}

async function logout(){
  if(typeof stopDashboardRealtime==='function') stopDashboardRealtime();
  if(typeof resetAIConversation==='function') resetAIConversation('');
  clearSession();
  session = null;
  myCompany = null;
  hideOAuthSignup();
  veilOff();
  if(typeof toggleSettingsPanel==='function') toggleSettingsPanel(false);
  // UI first so sign-out feels instant; the server sign-out finishes behind.
  document.getElementById('app').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  showAuthView('signin');
  try{ if(sb.auth.getSession){ await sb.auth.signOut(); } }catch(e){}
}

/* ---------------- Legal screen (unchanged) ---------------- */
function showLegal(which){
  const allowed = ['privacy','terms','cookies','refund'];
  if(!allowed.includes(which)) which='privacy';
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('about-screen')?.classList.add('hidden');
  document.getElementById('legal-screen').classList.remove('hidden');
  document.querySelectorAll('[data-legal]').forEach(el=>{
    const active = el.dataset.legal===which;
    el.classList.toggle('active',active);
    el.setAttribute('aria-pressed',String(active));
  });
  document.querySelectorAll('.legal-pane').forEach(el=>{
    el.classList.toggle('hidden',el.id!=='legal-'+which);
  });
}
function hideLegal(){
  document.getElementById('legal-screen').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
}

/** Real self-service password reset, sent by Supabase's own email
 *  service — works the same for an admin or a worker account, since
 *  Supabase Auth doesn't distinguish our app-level roles. Replaces the
 *  old instant, no-email-server workaround now that real email sending
 *  is available. */
async function resetAdminPassword(){
  const email = document.getElementById('forgot-admin-email').value.trim().toLowerCase();
  if(!email){ authError('Enter the email on your account.'); return; }
  const {error} = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.href });
  if(error){ authError(error.message); return; }
  authError('');
  document.getElementById('auth-error').classList.add('hidden');
  toastOnLogin('If that email has an account, a reset link is on its way — check your inbox.');
}


function toastOnLogin(msg){
  // Minimal inline confirmation for the login screen (the real #toast
  // element only exists once you're inside the app).
  const el = document.getElementById('auth-error');
  el.textContent = msg;
  el.style.background = 'var(--neon-dim)';
  el.style.color = 'var(--neon)';
  el.classList.remove('hidden');
  setTimeout(()=>{ el.classList.add('hidden'); el.style.background=''; el.style.color=''; }, 3500);
}

/* ---------------- Department / role gating ----------------
   (Retired 2026-10: the Free/Pro tier gate. Every feature is open to every
   paying company now; only subscription STATUS gates via billingLocked()
   below. Role checks stay the authority for who sees what.) */

/* ---------------- Pay-to-use gate ----------------
   Every feature is open to every paying company. Only the subscription
   STATUS can lock a company out (past_due/cancelled → Billing only).
   Trials and active subscriptions pass. Super_admin is exempt. */
function billingLocked(){
  if(!session || session.role==='super_admin' || session.role==='auditor') return false;
  if(typeof state==='undefined' || !state || !state.subscription) return false;
  const s = state.subscription.status;
  return s==='past_due' || s==='cancelled';
}

/* ---------------- Department / role gating ---------------- */
function canAccess(dept){
  if(!session) return false;
  if(session.role==='super_admin' || session.role==='company_admin') return true;
  return session.departments.includes('all') || session.departments.includes(dept);
}

/* Sections and the department each requires. 'admin' means company_admin
   only (super_admin gets its own dedicated console and never sees these).
   'auditor_only' means the reverse of 'admin' — visible ONLY to the
   'auditor' role, since it's the Command Center built specifically for
   that locked-down, read-only session. */
const SECTION_ACCESS = {
  dashboard: 'admin',
  sales: 'sales',
  products: 'products',
  customers: 'customers',
  orders: 'orders',
  expenses: 'expenses',
  tax: 'tax',
  audit: 'audit',
  growth: 'analytics',
  'advanced-features': null,
  'sa-advanced-features': 'super_admin_only',
  team: 'admin',
  billing: 'admin',
  auditoraccess: 'admin',
  imports: 'admin',
  ai: null,
  auditor: 'auditor_only',
};

function applyAccessControl(){
  document.querySelectorAll('[data-nav]').forEach(el=>{
    const dept = SECTION_ACCESS[el.dataset.nav];
    let allowed;
    if(dept==='super_admin_only'){
      allowed = session.role==='super_admin';
    } else if(dept==='auditor_only'){
      allowed = session.role==='auditor';
    } else if(session.role==='auditor'){
      // An auditor session can only ever see its own Command Center —
      // never any of the normal admin/worker sections, regardless of
      // what dept says.
      allowed = false;
    } else if(dept===null || dept==='admin'){
      allowed = dept==='admin' ? (session.role==='company_admin') : true;
    } else {
      allowed = canAccess(dept);
    }
    // Paywall: locked companies navigate Billing only.
    if(allowed && billingLocked() && el.dataset.nav!=='billing') allowed = false;
    el.classList.toggle('hidden', !allowed);
  });
  document.querySelectorAll('[data-qa]').forEach(el=>{
    el.classList.toggle('hidden', !canAccess(el.dataset.qa));
  });
}
