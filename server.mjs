import http from 'node:http';
import {
  randomBytes,
  createHmac,
  timingSafeEqual,
  scryptSync
} from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const { Pool } = pg;
const env = process.env;
const port = Number(env.PORT || 8080);
const publicUrl = (env.PUBLIC_URL || 'https://resumeforge-0ce1.onrender.com').replace(/\/$/, '');
const supportEmail = (env.SUPPORT_EMAIL || '').trim();

let pool = null;
let databaseConfigured = false;
let databaseReady = false;

if (env.TEST_DATABASE_MEMORY === '1') {
  const { newDb } = await import('pg-mem');
  const memoryDb = newDb();
  const { Pool: MemoryPool } = memoryDb.adapters.createPg();
  pool = new MemoryPool();
  databaseConfigured = true;
} else if (env.DATABASE_URL) {
  const isLocal = /localhost|127\.0\.0\.1/.test(env.DATABASE_URL);
  pool = new Pool({
    connectionString: env.DATABASE_URL,
    ssl: isLocal ? false : { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  databaseConfigured = true;
}

const initializeDatabase = async () => {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS purchases (
      recovery_token_hash TEXT PRIMARY KEY,
      razorpay_link_id TEXT UNIQUE,
      paid BOOLEAN NOT NULL DEFAULT FALSE,
      ai_count INTEGER NOT NULL DEFAULT 0,
      payment_id TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS resumes (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      data TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS webhook_events (
      event_id TEXT PRIMARY KEY,
      processed_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    );
  `);
  databaseReady = true;
};

const requireDatabase = () => {
  if (!databaseConfigured || !databaseReady) {
    const error = new Error('Database unavailable');
    error.status = 503;
    throw error;
  }
};

const safeString = (value, max = 5000) => typeof value === 'string' ? value.slice(0, max) : '';
const hashToken = value => createHmac('sha256', env.SESSION_SECRET || 'development-only-change-me').update(value).digest('hex');
const key = () => randomBytes(32).toString('hex');

const cookieValue = (value, name) => {
  const match = value?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : '';
};

const passwordHash = password => {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${digest}`;
};

const passwordMatches = (password, stored) => {
  try {
    const [, salt, expected] = stored.split('$');
    const actual = scryptSync(password, salt, 64).toString('hex');
    return expected.length === actual.length && timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
  } catch {
    return false;
  }
};

const getUser = async req => {
  const token = cookieValue(req.headers.cookie, 'rf_session');
  if (!token) return null;
  requireDatabase();
  const result = await pool.query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>$2`,
    [hashToken(token), Date.now()]
  );
  return result.rows[0] || null;
};

const isAdmin = async req => {
  const token = cookieValue(req.headers.cookie, 'rf_admin');
  if (!token) return false;
  requireDatabase();
  const result = await pool.query(
    `SELECT 1 FROM admin_sessions WHERE token_hash=$1 AND expires_at>$2`,
    [hashToken(token), Date.now()]
  );
  return Boolean(result.rows[0]);
};

const limits = new Map();
const aiLocks = new Set();

const safeSignature = (received, expected) => {
  if (typeof received !== 'string') return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

const paidAIEnabled = () => (
  env.ENABLE_PAID_AI === 'true'
  && Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.OPENAI_API_KEY && env.OPENAI_MODEL && env.RAZORPAY_WEBHOOK_SECRET)
);

const razor = async (path, body) => {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) throw Error('Payment service not configured');
  const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('Payment provider request failed');
  return response.json();
};

const refreshPurchase = async purchase => {
  if (!paidAIEnabled()) return false;
  const link = await razor(`payment_links/${encodeURIComponent(purchase.razorpay_link_id)}`);
  let paid = link.status === 'paid' && link.amount === 4900 && link.amount_paid === 4900 && link.currency === 'INR';
  if (paid) {
    const payments = link.payments || [];
    if (!payments.length) paid = false;
    for (const item of payments) {
      const payment = await razor(`payments/${encodeURIComponent(item.payment_id)}`);
      if (payment.status !== 'captured' || payment.amount_refunded > 0 || payment.amount !== 4900 || payment.currency !== 'INR') paid = false;
      if (paid) {
        await pool.query(
          `UPDATE purchases SET payment_id=$1, paid=TRUE, updated_at=$2 WHERE recovery_token_hash=$3`,
          [payment.payment_id, Date.now(), purchase.recovery_token_hash]
        );
      }
    }
  } else {
    await pool.query(
      `UPDATE purchases SET paid=FALSE, updated_at=$1 WHERE recovery_token_hash=$2`,
      [Date.now(), purchase.recovery_token_hash]
    );
  }
  return Boolean(paid);
};

const setCookie = (res, name, value) => {
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
};

const clearCookie = (res, name) => {
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
};

const indexHtml = readFileSync(new URL('./index.html', import.meta.url));
const server = http.createServer(async (req, res) => {
  const json = (status, data) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });
    res.end(JSON.stringify(data));
  };

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");

  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;

    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(indexHtml);
    }
    if (req.method === 'GET' && path === '/favicon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
      return res.end(readFileSync(new URL('./favicon.svg', import.meta.url)));
    }
    if (req.method === 'GET' && path === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nAllow: /\nDisallow: /health\nDisallow: /config\n\nSitemap: ${publicUrl}/sitemap.xml\n`);
    }
    if (req.method === 'GET' && path === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${publicUrl}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url></urlset>`);
    }
    if (req.method === 'GET' && path === '/health') {
      if (!databaseConfigured) return json(503, { ok: false, database: 'not_configured' });
      try {
        await pool.query('SELECT 1');
        return json(200, { ok: true, database: 'connected' });
      } catch {
        return json(503, { ok: false, database: 'unavailable' });
      }
    }
    if (req.method === 'GET' && path === '/config') {
      return json(200, {
        paidAI: paidAIEnabled(),
        auth: true,
        supportEmail
      });
    }

    if (req.method !== 'POST') return json(404, { error: 'Not found.' });

    const ip = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let limit = limits.get(ip);
    if (!limit || now - limit.start > 60000) {
      limit = { start: now, count: 0 };
      limits.set(ip, limit);
    }
    if (++limit.count > 60) return json(429, { error: 'Too many requests' });

    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 16000) return json(413, { error: 'Request too large' });
    }
    let body;
    try {
      body = JSON.parse(raw || '{}');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error();
    } catch {
      return json(400, { error: 'Invalid JSON' });
    }

    if (path === '/webhook') {
      if (!paidAIEnabled()) return json(503, { error: 'Paid AI is disabled.' });
      requireDatabase();
      if (!env.RAZORPAY_WEBHOOK_SECRET) return json(503, { error: 'Webhook not configured' });
      const signature = createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest();
      if (!safeSignature(req.headers['x-razorpay-signature'], signature.toString('hex'))) return json(401, { error: 'Invalid signature' });
      const eventId = safeString(body.event_id || body.payload?.payment_link?.entity?.id, 200);
      if (eventId) {
        const existing = await pool.query('SELECT 1 FROM webhook_events WHERE event_id=$1', [eventId]);
        if (existing.rows[0]) return json(200, { ok: true, duplicate: true });
        await pool.query('INSERT INTO webhook_events(event_id,processed_at) VALUES ($1,$2)', [eventId, Date.now()]);
      }
      const linkId = body.payload?.payment_link?.entity?.id;
      const paymentId = body.payload?.payment?.entity?.id || body.payload?.refund?.entity?.payment_id;
      let purchase = null;
      if (linkId) {
        purchase = (await pool.query('SELECT * FROM purchases WHERE razorpay_link_id=$1', [linkId])).rows[0] || null;
      } else if (paymentId) {
        purchase = (await pool.query('SELECT * FROM purchases WHERE payment_id=$1', [paymentId])).rows[0] || null;
      }
      if (purchase) await refreshPurchase(purchase);
      return json(200, { ok: true });
    }

    if (path === '/auth/signup') {
      requireDatabase();
      const email = safeString(body.email, 254).trim().toLowerCase();
      const password = safeString(body.password, 200);
      const name = safeString(body.name, 100).trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 8) {
        return json(400, { error: 'Use a valid email and password with at least 8 characters.' });
      }
      try {
        const result = await pool.query(
          'INSERT INTO users(email,password_hash,name) VALUES ($1,$2,$3) RETURNING id,email,name',
          [email, passwordHash(password), name]
        );
        const user = result.rows[0];
        const token = key();
        await pool.query(
          'INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES ($1,$2,$3,$4)',
          [hashToken(token), user.id, Date.now() + 30 * 24 * 60 * 60 * 1000, Date.now()]
        );
        setCookie(res, 'rf_session', token);
        return json(201, { user });
      } catch (error) {
        if (error.code === '23505') return json(409, { error: 'An account already exists for this email.' });
        throw error;
      }
    }

    if (path === '/auth/login') {
      requireDatabase();
      const email = safeString(body.email, 254).trim().toLowerCase();
      const password = safeString(body.password, 200);
      const result = await pool.query('SELECT * FROM users WHERE email=$1', [email]);
      const user = result.rows[0];
      if (!user || !passwordMatches(password, user.password_hash)) return json(401, { error: 'Invalid email or password.' });
      const token = key();
      await pool.query(
        'INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES ($1,$2,$3,$4)',
        [hashToken(token), user.id, Date.now() + 30 * 24 * 60 * 60 * 1000, Date.now()]
      );
      setCookie(res, 'rf_session', token);
      return json(200, { user: { id: user.id, email: user.email, name: user.name } });
    }

    if (path === '/auth/logout') {
      const token = cookieValue(req.headers.cookie, 'rf_session');
      if (token && pool) await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(token)]);
      clearCookie(res, 'rf_session');
      return json(200, { ok: true });
    }

    if (path === '/me') {
      const user = await getUser(req);
      if (!user) return json(401, { error: 'Authentication required.' });
      return json(200, { user: { id: user.id, email: user.email, name: user.name } });
    }

    if (path === '/resumes/save') {
      const user = await getUser(req);
      if (!user) return json(401, { error: 'Authentication required.' });
      const data = safeString(body.data, 100000);
      let parsed;
      try { parsed = JSON.parse(data); } catch { return json(400, { error: 'Invalid resume data.' }); }
      if (!parsed || typeof parsed !== 'object') return json(400, { error: 'Invalid resume data.' });
      await pool.query(
        'INSERT INTO resumes(user_id,name,data,updated_at) VALUES ($1,$2,$3,$4)',
        [user.id, safeString(parsed.name, 100), JSON.stringify(parsed), Date.now()]
      );
      return json(200, { ok: true });
    }

    if (path === '/resumes') {
      const user = await getUser(req);
      if (!user) return json(401, { error: 'Authentication required.' });
      const result = await pool.query(
        'SELECT id,name,data,updated_at FROM resumes WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 20',
        [user.id]
      );
      return json(200, { resumes: result.rows.map(row => ({ id: row.id, name: row.name, data: JSON.parse(row.data), updated_at: row.updated_at })) });
    }

    if (path === '/account/delete') {
      const user = await getUser(req);
      if (!user) return json(401, { error: 'Authentication required.' });
      await pool.query('DELETE FROM users WHERE id=$1', [user.id]);
      clearCookie(res, 'rf_session');
      return json(200, { ok: true });
    }

    if (path === '/order') {
      if (!paidAIEnabled()) return json(503, { error: 'Paid AI is disabled.' });
      requireDatabase();
      const token = key();
      const link = await razor('payment_links', {
        amount: 4900,
        currency: 'INR',
        accept_partial: false,
        description: 'ResumeForge - 10 AI resume summary requests',
        reference_id: token.slice(0, 32),
        notify: { sms: false, email: false }
      });
      const now = Date.now();
      await pool.query(
        'INSERT INTO purchases(recovery_token_hash,razorpay_link_id,paid,ai_count,payment_id,created_at,updated_at) VALUES ($1,$2,FALSE,0,NULL,$3,$4)',
        [hashToken(token), link.id, now, now]
      );
      return json(200, { token, url: link.short_url });
    }

    const recoveryToken = safeString(body.token, 64).trim();
    const recoveryHash = hashToken(recoveryToken);
    const purchaseResult = recoveryToken
      ? await pool.query('SELECT * FROM purchases WHERE recovery_token_hash=$1', [recoveryHash])
      : { rows: [] };
    const purchase = purchaseResult.rows[0] || null;

    if (path === '/verify') {
      requireDatabase();
      if (!purchase) return json(404, { error: 'Order not found.' });
      return json(200, { paid: await refreshPurchase(purchase) });
    }

    if (path === '/recover') {
      requireDatabase();
      if (!purchase) return json(404, { error: 'Purchase not found.' });
      return json(200, { paid: await refreshPurchase(purchase), remaining: Math.max(0, 10 - purchase.ai_count) });
    }

    if (path === '/ai') {
      if (!paidAIEnabled()) return json(503, { error: 'Paid AI is disabled.' });
      requireDatabase();
      if (!purchase || !await refreshPurchase(purchase)) return json(403, { error: 'Premium payment required.' });
      if (aiLocks.has(recoveryHash)) return json(409, { error: 'An AI request is already in progress.' });
      if (purchase.ai_count >= 10) return json(429, { error: 'AI allowance exhausted.' });
      const input = safeString(body.input, 2500).trim();
      if (!input) return json(400, { error: 'Enter 1–2500 characters.' });
      aiLocks.add(recoveryHash);
      await pool.query('UPDATE purchases SET ai_count=ai_count+1,updated_at=$1 WHERE recovery_token_hash=$2', [Date.now(), recoveryHash]);
      try {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: env.OPENAI_MODEL,
            messages: [
              { role: 'system', content: 'Write a concise professional resume summary using only supplied facts. Never invent credentials or achievements. Return plain text.' },
              { role: 'user', content: input }
            ]
          }),
          signal: AbortSignal.timeout(30000)
        });
        if (!response.ok) throw Error('AI provider failed');
        const data = await response.json();
        const summary = data.choices?.[0]?.message?.content;
        if (!summary) throw Error('Empty AI response');
        aiLocks.delete(recoveryHash);
        return json(200, { summary, remaining: Math.max(0, 10 - (purchase.ai_count + 1)) });
      } catch {
        await pool.query(
          'UPDATE purchases SET ai_count=CASE WHEN ai_count>0 THEN ai_count-1 ELSE 0 END,updated_at=$1 WHERE recovery_token_hash=$2',
          [Date.now(), recoveryHash]
        );
        aiLocks.delete(recoveryHash);
        return json(502, { error: 'AI request failed.' });
      }
    }

    if (path === '/admin/login') {
      requireDatabase();
      if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD_HASH) return json(503, { error: 'Admin access not configured.' });
      if (safeString(body.email, 254).trim().toLowerCase() !== env.ADMIN_EMAIL.toLowerCase()) return json(401, { error: 'Invalid admin credentials.' });
      if (!passwordMatches(safeString(body.password, 200), env.ADMIN_PASSWORD_HASH)) return json(401, { error: 'Invalid admin credentials.' });
      const token = key();
      await pool.query(
        'INSERT INTO admin_sessions(token_hash,expires_at,created_at) VALUES ($1,$2,$3)',
        [hashToken(token), Date.now() + 8 * 60 * 60 * 1000, Date.now()]
      );
      setCookie(res, 'rf_admin', token);
      return json(200, { ok: true });
    }

    if (path === '/admin/stats') {
      if (!await isAdmin(req)) return json(403, { error: 'Admin authentication required.' });
      const users = await pool.query('SELECT COUNT(*)::int AS count FROM users');
      const purchases = await pool.query('SELECT COUNT(*)::int AS count FROM purchases');
      const paidPurchases = await pool.query('SELECT COUNT(*)::int AS count FROM purchases WHERE paid=TRUE');
      const aiRequests = await pool.query('SELECT COALESCE(SUM(ai_count),0)::int AS count FROM purchases');
      const resumes = await pool.query('SELECT COUNT(*)::int AS count FROM resumes');
      return json(200, {
        users: users.rows[0].count,
        purchases: purchases.rows[0].count,
        paidPurchases: paidPurchases.rows[0].count,
        aiRequests: aiRequests.rows[0].count,
        resumes: resumes.rows[0].count
      });
    }

    return json(404, { error: 'Not found.' });
  } catch (error) {
    if (error.status === 503) return json(503, { error: 'Database unavailable. Please retry.' });
    return json(500, { error: 'Request failed. Please retry.' });
  }
});

initializeDatabase()
  .then(() => {
    server.listen(port, '0.0.0.0');
  })
  .catch(() => {
    server.listen(port, '0.0.0.0');
  });

setInterval(async () => {
  if (!pool) return;
  const now = Date.now();
  for (const [ip, limit] of limits) if (now - limit.start > 60000) limits.delete(ip);
  await pool.query('DELETE FROM sessions WHERE expires_at<$1', [now]).catch(() => {});
  await pool.query('DELETE FROM admin_sessions WHERE expires_at<$1', [now]).catch(() => {});
}, 60000).unref();
