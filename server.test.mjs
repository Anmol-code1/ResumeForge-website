import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

test('PostgreSQL backend integration with isolated providers', { timeout: 20000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-pg-'));
  const mock = join(dir, 'mock.mjs');
  writeFileSync(mock, `
globalThis.fetch=async(url,opts)=>{
  let result;
  if(url.endsWith('/payment_links')) result={id:'plink_test',short_url:'https://rzp.io/test'};
  else if(url.includes('/payment_links/')) result={status:'paid',amount:4900,amount_paid:4900,currency:'INR',payments:[{payment_id:'pay_test'}]};
  else if(url.includes('/payments/')) result={payment_id:'pay_test',status:'captured',amount:4900,amount_refunded:0,currency:'INR'};
  else if(url.includes('openai.com')) result={choices:[{message:{content:'Test summary'}}]};
  else throw Error('Unexpected URL');
  return new Response(JSON.stringify(result));
};`);

  const port = 18765;
  const child = spawn(process.execPath, ['--import', pathToFileURL(mock).href, 'server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      TEST_DATABASE_MEMORY: '1',
      ENABLE_PAID_AI: 'true',
      RAZORPAY_KEY_ID: 'test',
      RAZORPAY_KEY_SECRET: 'test',
      RAZORPAY_WEBHOOK_SECRET: 'test-secret',
      OPENAI_API_KEY: 'test',
      OPENAI_MODEL: 'test',
      PUBLIC_URL: 'https://resumeforge-0ce1.onrender.com',
      SUPPORT_EMAIL: 'support@resumeforge.test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let childError = '';
  child.stderr.on('data', chunk => { childError += chunk; });
  const base = `http://127.0.0.1:${port}`;
  const post = async (path, body, headers = {}) => {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });
    return [response.status, await response.json()];
  };

  try {
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(base + '/health')).ok) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (child.exitCode !== null) throw Error(`Server exited: ${childError}`);

    const health = await fetch(base + '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, database: 'connected' });

    const config = await fetch(base + '/config');
    assert.equal(config.status, 200);
    assert.equal((await config.json()).supportEmail, 'support@resumeforge.test');

    assert.equal((await post('/ai', { token: 'bad' }))[0], 403);
    assert.equal((await post('/recover', { token: 'bad' }))[0], 404);
    assert.equal((await post('/auth/signup', { email: 'bad', password: 'short' }))[0], 400);

    const signupRaw = await fetch(base + '/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'qa@example.com', password: 'StrongPass123', name: 'QA User' })
    });
    assert.equal(signupRaw.status, 201);
    const cookie = signupRaw.headers.get('set-cookie').split(';')[0];

    const meRaw = await fetch(base + '/me', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': cookie },
      body: '{}'
    });
    assert.equal(meRaw.status, 200);
    assert.equal((await post('/me', {}))[0], 401);

    const saveRaw = await fetch(base + '/resumes/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cookie': cookie },
      body: JSON.stringify({ data: JSON.stringify({ name: 'QA Resume' }) })
    });
    assert.equal(saveRaw.status, 200);

    const [orderStatus, order] = await post('/order', {});
    assert.equal(orderStatus, 200);
    assert.match(order.token, /^[a-f0-9]{64}$/);
    assert.equal((await post('/verify', { token: order.token }))[1].paid, true);
    assert.equal((await post('/recover', { token: order.token }))[1].remaining, 10);

    const event = { event_id: 'evt_test', payload: { payment_link: { entity: { id: 'plink_test' } } } };
    assert.equal((await post('/webhook', event))[0], 401);
    const signature = createHmac('sha256', 'test-secret').update(JSON.stringify(event)).digest('hex');
    assert.equal((await post('/webhook', event, { 'x-razorpay-signature': signature }))[0], 200);
    assert.equal((await post('/webhook', event, { 'x-razorpay-signature': signature }))[1].duplicate, true);

    for (let i = 0; i < 10; i++) {
      assert.equal((await post('/ai', { token: order.token, input: 'Java' }))[1].summary, 'Test summary');
    }
    assert.equal((await post('/ai', { token: order.token, input: 'Java' }))[0], 429);
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise(resolve => child.once('exit', resolve));
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
