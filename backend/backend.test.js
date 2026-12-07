import test from 'node:test';
import assert from 'node:assert/strict';
import { controlledHitPayTestConfig, databaseConfig, gymStoryPhoneSignIn, hitPayConfig, localLiveDevelopmentConfig } from './config.js';
import { createApp } from './app.js';
import { MemberService } from './member-service.js';

const env = {
  DB_SERVER: 'sql.example.test', DB_PORT: '1434', DB_USER: 'test',
  DB_PASSWORD: 'test-secret', DB_DATABASE: 'test-db',
};

test('Gym Story phone sign-in requires the explicit flag, workspace, database and hostname', () => {
  const settings = { MEMBER_PHONE_ONLY: 'true', DB_DATABASE: 'GymStoryACM_Imported',
    MEMBER_PORTAL_PUBLIC_URL: 'https://gymstory.smartgogo.net' };
  const portal = { fixedWorkspace: '5d3b2ae7-e04a-4142-b447-757c8e238f7e', renewalLookup: true };
  assert.equal(gymStoryPhoneSignIn(settings, portal), true);
  assert.equal(gymStoryPhoneSignIn(settings, { ...portal, fixedWorkspace: 'another-workspace' }), false);
  assert.equal(gymStoryPhoneSignIn(settings, { ...portal, renewalLookup: false }), false);
  assert.equal(gymStoryPhoneSignIn({ ...settings, MEMBER_PHONE_ONLY: 'false' }, portal), false);
  assert.equal(gymStoryPhoneSignIn({ ...settings, DB_DATABASE: 'GymACM' }, portal), false);
  assert.equal(gymStoryPhoneSignIn({ ...settings, MEMBER_PORTAL_PUBLIC_URL: 'https://another.example' }, portal), false);
});

test('controlled HitPay test mode is development-only, Sandbox-only and allowlisted', () => {
  const sandbox = hitPayConfig({ HITPAY_ENV: 'sandbox' });
  assert.deepEqual(
    controlledHitPayTestConfig({ CONTROLLED_HITPAY_TEST_MODE: 'false' }, sandbox),
    { enabled: false },
  );
  assert.throws(() => controlledHitPayTestConfig({
    NODE_ENV: 'production', HITPAY_ENV: 'sandbox', CONTROLLED_HITPAY_TEST_MODE: 'true',
    CONTROLLED_TEST_MEMBER_ID: 'TEST01',
  }, sandbox), /NODE_ENV=development/);
  assert.throws(() => controlledHitPayTestConfig({
    NODE_ENV: 'development', HITPAY_ENV: 'production', CONTROLLED_HITPAY_TEST_MODE: 'true',
    CONTROLLED_TEST_MEMBER_ID: 'TEST01',
  }, hitPayConfig({ HITPAY_ENV: 'production' })), /Sandbox environment/);
  assert.throws(() => controlledHitPayTestConfig({
    NODE_ENV: 'development', HITPAY_ENV: 'sandbox', CONTROLLED_HITPAY_TEST_MODE: 'true',
  }, sandbox), /CONTROLLED_TEST_MEMBER_ID/);
  assert.deepEqual(controlledHitPayTestConfig({
    NODE_ENV: 'development', HITPAY_ENV: 'sandbox', CONTROLLED_HITPAY_TEST_MODE: 'true',
    CONTROLLED_TEST_MEMBER_ID: 'TEST01',
  }, sandbox), { enabled: true, memberId: 'TEST01' });
});

test('live GymACM guard remains enforced unless explicitly overridden by the process', () => {
  assert.throws(() => databaseConfig({
    ...env, DB_SERVER: '192.168.10.3', DB_DATABASE: 'GymACM', ALLOW_LIVE_DATABASE: 'false',
  }), /Refusing local connection to the live GymACM database/);
  assert.doesNotThrow(() => databaseConfig({
    ...env, DB_SERVER: '192.168.10.3', DB_DATABASE: 'GymACM', ALLOW_LIVE_DATABASE: 'true',
  }));
});

test('local live approval is development-only and explicit', () => {
  const live = { ...env, DB_SERVER: '192.168.10.3', DB_DATABASE: 'GymACM' };
  assert.deepEqual(localLiveDevelopmentConfig(live), { enabled: false, liveDatabase: true });
  assert.throws(() => databaseConfig({ ...live, NODE_ENV: 'development' }), /Refusing local connection/);
  assert.throws(() => databaseConfig({ ...live, LOCAL_LIVE_DATABASE_APPROVED: 'true' }), /Refusing local connection/);
  assert.doesNotThrow(() => databaseConfig({
    ...live, NODE_ENV: 'development', LOCAL_LIVE_DATABASE_APPROVED: 'true',
  }));
  assert.doesNotThrow(() => databaseConfig({ ...live, ALLOW_LIVE_DATABASE: 'true' }));
});

test('controlled mode blocks all NEXGO test routes before terminal calls', async (t) => {
  let terminalCalls = 0;
  const server = createApp({
    origins: [],
    controlledHitPayTest: { enabled: true },
    testTerminalConnection: async () => { terminalCalls++; },
    sendSaleToTerminal: async () => { terminalCalls++; },
    sendVoidToTerminal: async () => { terminalCalls++; },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/api/nexgo/sale-test', '/api/nexgo/void-test', '/api/nexgo/echo']) {
    const response = await fetch(`${url}${path}`, { method: 'POST' });
    assert.equal(response.status, 403);
  }
  assert.equal(terminalCalls, 0);
});

test('missing password stops setup without exposing credentials', () => {
  assert.throws(() => databaseConfig({ ...env, DB_PASSWORD: '' }), /Set DB_PASSWORD/);
  assert.throws(() => databaseConfig({ ...env, DB_PORT: 'bad' }), /DB_PORT/);
  const config = databaseConfig(env);
  assert.equal(config.port, 1434);
  assert.equal(config.options.encrypt, true);
  assert.equal(config.options.trustServerCertificate, false);
});

test('gym deployment uses encrypted local Windows Authentication', () => {
  const settings = {
    DB_SERVER: 'lpc:localhost', DB_DATABASE: 'GymStoryACM_Imported',
    DB_TRUSTED_CONNECTION: 'true', DB_TRUST_SERVER_CERTIFICATE: 'true',
  };
  const config = databaseConfig(settings);
  assert.equal(config.windowsAuthentication, true);
  assert.match(config.connectionString, /Trusted_Connection=Yes;Encrypt=Yes;TrustServerCertificate=Yes;/);
  assert.throws(() => databaseConfig({ ...settings, DB_SERVER: 'sql.example.test' }), /requires DB_SERVER=lpc:localhost/);
});

test('a fixed gym portal rejects requests for a different workspace', async (t) => {
  const server = createApp({
    origins: [],
    fixedWorkspace: 'gym-a',
    members: { get: async () => ({ plans: [] }) },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/member-app?view=plans`;
  assert.equal((await fetch(url, { headers: { 'X-Workspace': 'gym-b' } })).status, 403);
  assert.equal((await fetch(url, { headers: { 'X-Workspace': 'gym-a' } })).status, 200);
});

test('health, allowed origins and incomplete member routes are explicit', async (t) => {
  let fail = false;
  let queries = 0;
  const server = createApp({
    origins: ['http://localhost:8080'],
    checkDatabase: async () => {
      queries++;
      if (fail) throw new Error('private database details');
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(`${url}/api/health`, {
    headers: { Origin: 'http://localhost:8080' },
  });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('access-control-allow-origin'), 'http://localhost:8080');
  assert.equal((await health.json()).memberApi, 'pending-schema-mapping');
  const blocked = await fetch(`${url}/api/health`, {
    headers: { Origin: 'https://unrelated.example' },
  });
  assert.equal(blocked.status, 403);
  await blocked.text();
  assert.equal(queries, 1);
  fail = true;
  const unavailable = await fetch(`${url}/api/health`);
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(await unavailable.text(), /private database details/);
  const login = await fetch(`${url}/api/member-app`, { method: 'POST' });
  assert.equal(login.status, 503);
  assert.match(await login.text(), /not complete/);
});

/*
test('SQL-backed demo login uses the selected workspace and persistent session architecture', async (t) => {
  const allowlistedPhone = '60123456789';
  const member = {
    id: 'north-member',
    memberId: 'north-demo',
    name: 'Approved Demo Member',
    phone: allowlistedPhone,
    email: null,
    birthDate: null,
    photoKey: null,
    memberPhotoKey: null,
    pushEnabled: true,
  };
  const demoLogin = { enabled: true, phones: new Set([allowlistedPhone]) };
  const sessionsByWorkspace = new Map();
  const services = new Map();
  const members = workspace => {
    if (!services.has(workspace)) {
      const sessions = new Map();
      sessionsByWorkspace.set(workspace, sessions);
      const repository = {
        workspaces: async () => [{ code: 'north', name: 'North Gym' }, { code: 'south', name: 'South Gym' }],
        staffByPhone: async phone => workspace === 'north' && phone === allowlistedPhone ? member : null,
        createSession: async (tokenHash, staffId, requestId) => {
          sessions.set(tokenHash, { staffId, requestId });
        },
        session: async tokenHash => sessions.get(tokenHash),
        staff: async id => workspace === 'north' && id === member.id ? member : null,
        membership: async () => null,
        requests: async () => [],
      };
      services.set(workspace, new MemberService(repository, 'unused', { demoLogin }));
    }
    return services.get(workspace);
  };
  const server = createApp({
    origins: [],
    checkDatabase: async () => {},
    members,
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/member-app`;

  const health = await fetch(`http://127.0.0.1:${server.address().port}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { database: 'connected', memberApi: 'ready' });

  const workspaces = await fetch(`${url}?view=workspaces`);
  assert.deepEqual(await workspaces.json(), {
    workspaces: [{ code: 'north', name: 'North Gym' }, { code: 'south', name: 'South Gym' }],
    demoLogin: true,
  });

  const wrongWorkspaceForm = new FormData();
  wrongWorkspaceForm.set('action', 'demo-login');
  wrongWorkspaceForm.set('phone', allowlistedPhone);
  const wrongWorkspace = await fetch(url, {
    method: 'POST',
    headers: { 'X-Workspace': 'south' },
    body: wrongWorkspaceForm,
  });
  assert.equal(wrongWorkspace.status, 401);

  const unapprovedForm = new FormData();
  unapprovedForm.set('action', 'demo-login');
  unapprovedForm.set('phone', '60111111111');
  const unapproved = await fetch(url, {
    method: 'POST',
    headers: { 'X-Workspace': 'north' },
    body: unapprovedForm,
  });
  assert.equal(unapproved.status, 401);

  const loginForm = new FormData();
  loginForm.set('action', 'demo-login');
  loginForm.set('phone', allowlistedPhone);
  const login = await fetch(url, {
    method: 'POST',
    headers: { 'X-Workspace': 'north' },
    body: loginForm,
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  assert.equal(sessionsByWorkspace.get('north').size, 1);
  assert.equal(sessionsByWorkspace.get('south').size, 0);
  const headers = {
    Authorization: `Bearer ${token}`,
    'X-Workspace': 'north',
  };
  for (let refresh = 0; refresh < 2; refresh++) {
    const dashboard = await fetch(`${url}?view=me`, { headers });
    assert.equal(dashboard.status, 200);
    const member = await dashboard.json();
    assert.equal(member.name, 'Approved Demo Member');
    assert.equal(member.approved, true);
  }

  const crossWorkspace = await fetch(`${url}?view=me`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Workspace': 'south' },
  });
  assert.equal(crossWorkspace.status, 401);
});
*/
