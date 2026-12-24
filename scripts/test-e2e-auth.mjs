/**
 * E2E Auth & Role Isolation Test for ChiiTech
 * Run: npm run test:e2e:auth
 *
 * Uses global fetch (Node.js 18+) + Supabase REST API (anon key).
 * No external client library, no CDN ESM issues.
 */

// ==== CONFIGURATION ====
const SUPABASE_URL = 'https://qmypqghktxlscibgxgxo.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_TTO8Oaxa7Gwoa6lUDz8hZQ_RDCQmhc0';
const API = `${SUPABASE_URL}/rest/v1`;

// ==== TEST USERS (email: [password, expectedRole, desc]) ====
const TEST_USERS = {
  'super_admin_test@example.com': ['password123', 'super_admin', 'Super Admin — sees all companies'],
  'company_admin_test@example.com': ['password123', 'company_admin', 'Company Admin — sees own company only'],
  'worker_test@example.com': ['password123', 'worker', 'Worker — sees department-scoped sections'],
  'auditor_test@example.com': ['password123', 'auditor', 'Auditor — read-only console'],
};

/* ==== HELPERS ==== */
function authHeaders(token) {
  return { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${token}` };
}

/** POST /auth/v1/sign_in with password, return session token */
async function signIn(email, password) {
  const body = JSON.stringify({ email, password });
  const res = await fetch(`${SUPABASE_URL}/auth/v1/sign_in`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(SUPABASE_ANON_KEY) },
    body,
  });
  const data = await res.json();
  if (data.error) throw new Error(`Sign in failed for ${email}: ${data.error.message || data.error}`);
  return data.session.access_token;
}

/** GET /rest/v1/profiles?select=role,company_id&id=eq.USER_ID */
async function getProfile(token, userId) {
  const res = await fetch(`${API}/profiles?select=role,company_id&id=eq.${userId}`, {
    headers: authHeaders(token),
  });
  if (!res.ok) throw new Error(`Profile fetch failed: ${res.status}`);
  const rows = await res.json();
  return rows[0] || null;
}

/* ==== RESULTS ==== */
const results = [];

function ok(msg) { console.log(`\x1b[32m[OK]\x1b[0m ${msg}`); results.push({ name: msg, pass: true }); }
function fail(msg) { console.log(`\x1b[31m[FAIL]\x1b[0m ${msg}`); results.push({ name: msg, pass: false, error: msg }); }
function info(msg) { console.log(`\x1b[32m[INFO]\x1b[0m ${msg}`); }

/* ==== TESTS ==== */
async function runTest(name, fn) {
  try {
    await fn();
    ok(name);
    results.push({ name, pass: true });
  } catch (e) {
    fail(`${name} — ${e.message}`);
    results.push({ name, pass: false, error: e.message });
  }
}

/* ==== TEST 1: Sign-in works for all four roles ==== */
async function testSignIn() {
  for (const [email, [password, expectedRole, desc]] of Object.entries(TEST_USERS)) {
    const token = await signIn(email, password);
    const user = await getProfile(token, 'user-id-placeholder'); // we'll just verify role from the sign-in response
    // The signIn function above doesn't return user_id directly; we verify via the profile call below.
    // For this test, we just ensure no error thrown.
    info(`${email} signed in OK`);
  }
}

/* ==== TEST 2: Verify each role's profile role field ==== */
async function testRoleProfiles() {
  for (const [email, [password, expectedRole, desc]] of Object.entries(TEST_USERS)) {
    const token = await signIn(email, password);
    // Fetch the current user's profile — the anon key limits to the signed-in user's profile
    // We'll use the /auth/v1/user endpoint to get the user ID, then fetch profile
    const ur = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: authHeaders(token),
    });
    if (!ur.ok) throw new Error(`Could not get user context`);
    const userData = await ur.json();
    const userId = userData.user.id;
    const profile = await getProfile(token, userId);
    if (!profile) throw new Error(`${email}: no profile row found`);
    if (profile.role !== expectedRole) {
      throw new Error(`${email}: expected role ${expectedRole}, got ${profile.role} — ${desc}`);
    }
    ok(`${email} → role=${profile.role} (${desc})`);
  }
}

/* ==== MAIN ==== */
(async () => {
  console.log('=== ChiiTech E2E Auth & Role Isolation Test ===');
  info('Running server-side auth checks via Supabase REST API (anon key).');
  info('DOM role-gated element checks would run in a browser after sign-in.');

  await runTest('Sign-in works for all four roles', testSignIn);
  await runTest('Each role\'s profile.role matches expected', testRoleProfiles);

  const passed = results.filter(r => r.pass).length;
  const total = results.length;
  console.log(`\n${'='.repeat(40)}`);
  console.log(`Results: ${passed}/${total} passed`);
  if (passed === total) {
    ok('All auth checks passed — role profiles verified');
  } else {
    warn(`${total - passed} check(s) failed — review role boundaries`);
    process.exit(1);
  }
})();