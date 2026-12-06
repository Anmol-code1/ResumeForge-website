import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PACKAGES,
  RateLimiter,
  cookieHeader,
  createCsrfToken,
  generateOrderCode,
  hashPassword,
  hashToken,
  normalizeEmail,
  normalizeUtr,
  parseCookie,
  randomToken,
  safeString,
  validateDeliveryUpload,
  validateImageDataUrl,
  verifyCsrfToken,
  verifyPassword
} from './lib/config.mjs';
import { initDatabase, withTransaction } from './lib/db.mjs';
import {
  getTemplate,
  isPremiumTemplate,
  normalizeResumeData,
  publicTemplateCatalog
} from './lib/templates.mjs';
import { generateResumePdfBuffer } from './lib/pdf.mjs';
import {
  RESUME_WRITING_TIPS,
  generateCareerObjective,
  generateCoverLetter,
  generateLinkedInHeadlines,
  generateSummarySuggestion,
  runAtsCheck,
  runCompletenessCheck,
  runKeywordComparison
} from './lib/career-tools.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const env = process.env;
const port = Number(env.PORT || 8080);
const publicUrl = (env.PUBLIC_URL || 'https://resumeforge-0ce1.onrender.com').replace(/\/$/, '');
const supportEmail = (env.SUPPORT_EMAIL || '').trim();
const isProd = env.NODE_ENV === 'production';

const paidServicesEnabled = () => env.ENABLE_PAID_SERVICES === 'true';

const qrCandidates = [
  '/etc/secrets/123.jpeg',
  resolve(__dirname, 'money/123.jpeg'),
  resolve(__dirname, '../money/123.jpeg')
];

function loadQrAsset() {
  if (env.PAYMENT_QR_BASE64 && env.PAYMENT_QR_BASE64.trim()) {
    const raw = env.PAYMENT_QR_BASE64.trim();
    const cleaned = raw.includes(',') ? raw.split(',').pop() : raw;
    try {
      const buf = Buffer.from(cleaned, 'base64');
      if (buf.length >= 32) {
        const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
        if (isJpg || isPng) {
          return { buffer: buf, mime: isPng ? 'image/png' : 'image/jpeg', ext: isPng ? 'png' : 'jpeg' };
        }
      }
    } catch {}
  }
  const foundPath = qrCandidates.find(p => existsSync(p));
  if (!foundPath) return null;
  const buf = readFileSync(foundPath);
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  return { buffer: buf, mime: isPng ? 'image/png' : 'image/jpeg', ext: isPng ? 'png' : 'jpeg' };
}

const readAsset = rel => readFileSync(resolve(__dirname, rel));
const staticFiles = new Map([
  ['/', { file: 'public/index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/app.js', { file: 'public/app.js', type: 'application/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/styles.css', { file: 'public/styles.css', type: 'text/css; charset=utf-8', cache: 'no-cache' }],
  ['/admin/login', { file: 'public/admin-login.html', type: 'text/html; charset=utf-8', cache: 'no-store' }],
  ['/admin/login.js', { file: 'public/admin-login.js', type: 'application/javascript; charset=utf-8', cache: 'no-store' }],
  ['/admin', { file: 'public/admin.html', type: 'text/html; charset=utf-8', cache: 'no-store' }],
  ['/admin.js', { file: 'public/admin.js', type: 'application/javascript; charset=utf-8', cache: 'no-store' }],
  ['/favicon.svg', { file: 'favicon.svg', type: 'image/svg+xml', cache: 'public, max-age=86400' }]
]);

const dbState = { pool: null, configured: false, ready: false };
const rateLimiter = new RateLimiter();

function requireDatabase() {
  if (!dbState.configured || !dbState.ready || !dbState.pool) {
    const err = new Error('Database unavailable');
    err.status = 503;
    throw err;
  }
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  );
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, maxBytes = 512 * 1024) {
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request payload too large.');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid JSON object.');
    }
    return parsed;
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.status = 400;
    throw err;
  }
}

async function getUserSession(req) {
  const token = parseCookie(req.headers.cookie, 'rf_session');
  if (!token) return null;
  requireDatabase();
  const result = await dbState.pool.query(
    `SELECT u.id, u.email, u.name, u.email_verified, s.token_hash, s.csrf_secret, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [hashToken(token, env), Date.now()]
  );
  return result.rows[0] || null;
}

async function getAdminSession(req) {
  const token = parseCookie(req.headers.cookie, 'rf_admin');
  if (!token) return null;
  requireDatabase();
  const result = await dbState.pool.query(
    `SELECT token_hash, admin_email, csrf_secret, expires_at, reauth_at
     FROM admin_sessions
     WHERE token_hash = $1 AND expires_at > $2`,
    [hashToken(token, env), Date.now()]
  );
  return result.rows[0] || null;
}

function requireCsrf(req, session) {
  const headerToken = req.headers['x-csrf-token'];
  if (!session?.csrf_secret || !verifyCsrfToken(String(headerToken || ''), session.csrf_secret, env)) {
    const err = new Error('Invalid or missing security token. Please refresh and retry.');
    err.status = 403;
    throw err;
  }
}

async function hasPremiumEntitlement(userId) {
  const result = await dbState.pool.query(
    `SELECT e.id, e.package_id, e.granted_at
     FROM premium_entitlements e
     JOIN orders o ON o.id = e.order_id
     WHERE e.user_id = $1 AND e.active = TRUE AND o.status = 'Approved'
     LIMIT 1`,
    [userId]
  );
  return Boolean(result.rows[0]);
}

async function logAdminAudit(clientOrPool, adminEmail, action, targetType, targetId, details, ip) {
  await clientOrPool.query(
    `INSERT INTO admin_audit_logs (admin_email, action, target_type, target_id, details_json, ip_address, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [adminEmail, action, targetType, String(targetId), JSON.stringify(details || {}), ip, Date.now()]
  );
}

function csvCell(val) {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const server = http.createServer(async (req, res) => {
  applySecurityHeaders(res);

  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const ip = getClientIp(req);

    // Global IP rate limit
    if (!rateLimiter.check(`global:${ip}`, 180, 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
    }

    // Static assets & HTML pages
    if (req.method === 'GET' && staticFiles.has(path)) {
      const spec = staticFiles.get(path);
      const content = readAsset(spec.file);
      res.writeHead(200, {
        'Content-Type': spec.type,
        'Cache-Control': spec.cache
      });
      return res.end(content);
    }

    if (req.method === 'GET' && path === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(
        `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /admin/login\nDisallow: /api/\nDisallow: /health\nDisallow: /config\n\nSitemap: ${publicUrl}/sitemap.xml\n`
      );
    }

    if (req.method === 'GET' && path === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${publicUrl}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url></urlset>`
      );
    }

    if (req.method === 'GET' && path === '/health') {
      if (!dbState.configured || !dbState.pool) {
        return sendJson(res, 503, { ok: false, database: 'not_configured' });
      }
      try {
        await dbState.pool.query('SELECT 1');
        return sendJson(res, 200, { ok: true, database: 'connected' });
      } catch {
        return sendJson(res, 503, { ok: false, database: 'unavailable' });
      }
    }

    if (req.method === 'GET' && path === '/config') {
      return sendJson(res, 200, {
        auth: true,
        googleLogin: false,
        forgotPasswordEnabled: false,
        paidServicesEnabled: paidServicesEnabled(),
        qrConfigured: Boolean(loadQrAsset()),
        adminConfigured: Boolean(env.ADMIN_EMAIL && env.ADMIN_PASSWORD_HASH),
        supportEmail,
        packages: Object.values(PACKAGES),
        templates: publicTemplateCatalog(),
        tips: RESUME_WRITING_TIPS
      });
    }

    // Protected UPI QR serving (requires paid services enabled + authenticated user or admin)
    if (req.method === 'GET' && (path === '/api/payment/qr' || path === '/money/123.jpeg')) {
      if (!paidServicesEnabled()) {
        return sendJson(res, 503, { error: 'Paid services are currently disabled pending launch approval.' });
      }
      const user = await getUserSession(req).catch(() => null);
      const admin = user ? null : await getAdminSession(req).catch(() => null);
      if (!user && !admin) {
        return sendJson(res, 401, { error: 'Authentication required to view payment QR.' });
      }
      const qrAsset = loadQrAsset();
      if (!qrAsset) {
        return sendJson(res, 404, { error: 'Payment QR image is not configured.' });
      }
      const headers = {
        'Content-Type': qrAsset.mime,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      };
      if (url.searchParams.get('download') === '1') {
        headers['Content-Disposition'] = `attachment; filename="resumeforge-upi-qr.${qrAsset.ext}"`;
      }
      res.writeHead(200, headers);
      return res.end(qrAsset.buffer);
    }

    // ---------------- CUSTOMER AUTH ----------------
    if (req.method === 'POST' && (path === '/auth/signup' || path === '/api/auth/register')) {
      requireDatabase();
      if (!rateLimiter.check(`signup:${ip}`, 15, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: 'Too many registration attempts. Please try again later.' });
      }
      const body = await readJsonBody(req, 32 * 1024);
      const name = safeString(body.name, 100).trim();
      const email = normalizeEmail(body.email);
      const password = safeString(body.password, 200);
      const confirmPassword = safeString(body.confirmPassword ?? body.password, 200);
      const acceptedTerms = body.acceptedTerms === true;
      const acceptedPrivacy = body.acceptedPrivacy === true;

      if (name.length < 2) {
        return sendJson(res, 400, { error: 'Enter your full name (at least 2 characters).' });
      }
      if (!email) {
        return sendJson(res, 400, { error: 'Enter a valid email address.' });
      }
      if (password.length < 8) {
        return sendJson(res, 400, { error: 'Password must be at least 8 characters long.' });
      }
      if (body.confirmPassword !== undefined && password !== confirmPassword) {
        return sendJson(res, 400, { error: 'Password and confirm password do not match.' });
      }
      if (!acceptedTerms || !acceptedPrivacy) {
        return sendJson(res, 400, { error: 'You must accept the Terms & Conditions and Privacy Policy.' });
      }

      try {
        const now = Date.now();
        const result = await dbState.pool.query(
          `INSERT INTO users (email, password_hash, name, terms_accepted_at, privacy_accepted_at, email_verified, updated_at)
           VALUES ($1, $2, $3, $4, $5, FALSE, $6)
           RETURNING id, email, name`,
          [email, await hashPassword(password), name, now, now, now]
        );
        // Explicitly DO NOT create session or auto-login after signup
        return sendJson(res, 201, {
          ok: true,
          requiresLogin: true,
          user: result.rows[0],
          message: 'Account created successfully. Please log in with your email and password.'
        });
      } catch (err) {
        if (err.code === '23505') {
          return sendJson(res, 409, { error: 'An account already exists with this email. Please log in instead.' });
        }
        throw err;
      }
    }

    if (req.method === 'POST' && (path === '/auth/login' || path === '/api/auth/login')) {
      requireDatabase();
      const body = await readJsonBody(req, 16 * 1024);
      const email = normalizeEmail(body.email);
      const password = safeString(body.password, 200);

      if (!rateLimiter.check(`login-ip:${ip}`, 30, 15 * 60 * 1000) || (email && !rateLimiter.check(`login-email:${email}`, 12, 15 * 60 * 1000))) {
        return sendJson(res, 429, { error: 'Too many login attempts. Please wait 15 minutes and try again.' });
      }
      if (!email || !password) {
        return sendJson(res, 400, { error: 'Email and password are required.' });
      }

      const result = await dbState.pool.query('SELECT * FROM users WHERE email = $1', [email]);
      const user = result.rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      // Rotate any prior session token on cookie
      const prevToken = parseCookie(req.headers.cookie, 'rf_session');
      if (prevToken) {
        await dbState.pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(prevToken, env)]).catch(() => {});
      }

      const token = randomToken(32);
      const csrfSecret = randomToken(24);
      const now = Date.now();
      const ttlMs = 7 * 24 * 60 * 60 * 1000;
      await dbState.pool.query(
        `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, csrf_secret, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [hashToken(token, env), user.id, now + ttlMs, now, csrfSecret, now]
      );
      res.setHeader('Set-Cookie', cookieHeader('rf_session', token, { maxAge: 7 * 24 * 60 * 60, production: isProd }));
      return sendJson(res, 200, {
        user: { id: user.id, email: user.email, name: user.name, emailVerified: Boolean(user.email_verified) },
        hasPremiumTemplates: await hasPremiumEntitlement(user.id),
        csrfToken: createCsrfToken(csrfSecret, env)
      });
    }

    if (req.method === 'POST' && (path === '/auth/logout' || path === '/api/auth/logout')) {
      const session = await getUserSession(req).catch(() => null);
      if (session) {
        requireCsrf(req, session);
        await dbState.pool.query('DELETE FROM sessions WHERE token_hash = $1', [session.token_hash]);
      }
      res.setHeader('Set-Cookie', cookieHeader('rf_session', '', { maxAge: 0, production: isProd }));
      return sendJson(res, 200, { ok: true });
    }

    if ((req.method === 'GET' && path === '/api/me') || (req.method === 'POST' && path === '/me')) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      const hasPremium = await hasPremiumEntitlement(session.id);
      return sendJson(res, 200, {
        user: {
          id: session.id,
          email: session.email,
          name: session.name,
          emailVerified: Boolean(session.email_verified)
        },
        hasPremiumTemplates: hasPremium,
        csrfToken: createCsrfToken(session.csrf_secret || randomToken(16), env)
      });
    }

    if (req.method === 'POST' && (path === '/account/delete' || path === '/api/account/delete')) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const body = await readJsonBody(req, 16 * 1024);
      const password = safeString(body.password, 200);
      if (!password) return sendJson(res, 400, { error: 'Confirm your password to delete your account.' });

      const userRow = (await dbState.pool.query('SELECT password_hash FROM users WHERE id = $1', [session.id])).rows[0];
      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        return sendJson(res, 401, { error: 'Incorrect password.' });
      }

      const pendingCheck = await dbState.pool.query(
        `SELECT COUNT(*)::int AS cnt FROM orders WHERE user_id = $1 AND status = 'Pending Verification'`,
        [session.id]
      );
      if (pendingCheck.rows[0].cnt > 0) {
        return sendJson(res, 409, {
          error: 'You have an order pending manual verification. Please wait for verification before deleting your account.'
        });
      }

      await withTransaction(dbState.pool, async client => {
        await client.query(`UPDATE orders SET status = 'Cancelled', updated_at = $2 WHERE user_id = $1 AND status = 'Awaiting Payment'`, [session.id, Date.now()]);
        await client.query(`UPDATE orders SET user_id = NULL, customer_name = 'Deleted Account', customer_email = 'deleted@redacted.local' WHERE user_id = $1`, [session.id]);
        await client.query(`UPDATE payment_submissions SET user_id = NULL WHERE user_id = $1`, [session.id]);
        await client.query(`UPDATE service_requests SET user_id = NULL WHERE user_id = $1`, [session.id]);
        await client.query(`UPDATE service_deliveries SET user_id = NULL WHERE user_id = $1`, [session.id]);
        await client.query('DELETE FROM users WHERE id = $1', [session.id]);
      });

      res.setHeader('Set-Cookie', cookieHeader('rf_session', '', { maxAge: 0, production: isProd }));
      return sendJson(res, 200, { ok: true, message: 'Account deleted. Past verified transaction audit records remain preserved per policy.' });
    }

    // ---------------- RESUMES & PROTECTED TEMPLATES / PDF ----------------
    if (req.method === 'GET' && path === '/api/templates/access') {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      const unlocked = await hasPremiumEntitlement(session.id);
      return sendJson(res, 200, {
        hasPremiumTemplates: unlocked,
        unlockedTemplateIds: publicTemplateCatalog()
          .filter(t => t.tier === 'free' || unlocked)
          .map(t => t.id)
      });
    }

    if ((req.method === 'GET' && path === '/api/resumes') || (req.method === 'POST' && path === '/resumes')) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      const result = await dbState.pool.query(
        'SELECT id, name, title, template, data, updated_at, created_at FROM resumes WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 30',
        [session.id]
      );
      return sendJson(res, 200, {
        resumes: result.rows.map(r => ({
          id: Number(r.id),
          name: r.name,
          title: r.title || r.name || 'Untitled Resume',
          template: r.template || 'classic',
          data: JSON.parse(r.data),
          updated_at: Number(r.updated_at),
          created_at: Number(r.created_at || r.updated_at)
        }))
      });
    }

    if (req.method === 'POST' && (path === '/api/resumes' || path === '/resumes/save')) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const body = await readJsonBody(req, 1200 * 1024);

      let rawResume = body.resume ?? body.data;
      if (typeof rawResume === 'string') {
        try {
          rawResume = JSON.parse(rawResume);
        } catch {
          return sendJson(res, 400, { error: 'Invalid resume JSON.' });
        }
      }
      if (!rawResume || typeof rawResume !== 'object' || Array.isArray(rawResume)) {
        return sendJson(res, 400, { error: 'Invalid resume payload.' });
      }
      if (rawResume.photo) {
        try {
          rawResume.photo = validateImageDataUrl(rawResume.photo);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }
      const normalized = normalizeResumeData(rawResume);
      const title = safeString(body.title || normalized.title || normalized.name || 'Untitled Resume', 120).trim();
      normalized.title = title;
      const now = Date.now();
      const existingId = body.id ? Number(body.id) : null;

      if (existingId && Number.isInteger(existingId) && existingId > 0) {
        const updated = await dbState.pool.query(
          `UPDATE resumes SET name = $1, title = $2, template = $3, data = $4, updated_at = $5
           WHERE id = $6 AND user_id = $7
           RETURNING id, name, title, template, updated_at`,
          [safeString(normalized.name || title, 100), title, normalized.template, JSON.stringify(normalized), now, existingId, session.id]
        );
        if (!updated.rows[0]) {
          return sendJson(res, 404, { error: 'Resume not found or access denied.' });
        }
        return sendJson(res, 200, { ok: true, resume: { ...updated.rows[0], id: Number(updated.rows[0].id) } });
      }

      const inserted = await dbState.pool.query(
        `INSERT INTO resumes (user_id, name, title, template, data, updated_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, name, title, template, updated_at`,
        [session.id, safeString(normalized.name || title, 100), title, normalized.template, JSON.stringify(normalized), now, now]
      );
      return sendJson(res, 201, { ok: true, resume: { ...inserted.rows[0], id: Number(inserted.rows[0].id) } });
    }

    const dupMatch = path.match(/^\/api\/resumes\/(\d+)\/duplicate$/);
    if (req.method === 'POST' && dupMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const resumeId = Number(dupMatch[1]);
      const found = (await dbState.pool.query('SELECT * FROM resumes WHERE id = $1 AND user_id = $2', [resumeId, session.id])).rows[0];
      if (!found) return sendJson(res, 404, { error: 'Resume not found.' });
      const parsed = JSON.parse(found.data);
      const copyTitle = `${safeString(found.title || found.name || 'Resume', 95)} (Copy)`;
      parsed.title = copyTitle;
      const now = Date.now();
      const inserted = await dbState.pool.query(
        `INSERT INTO resumes (user_id, name, title, template, data, updated_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, name, title, template, updated_at`,
        [session.id, safeString(parsed.name || copyTitle, 100), copyTitle, found.template || 'classic', JSON.stringify(parsed), now, now]
      );
      return sendJson(res, 201, { ok: true, resume: { ...inserted.rows[0], id: Number(inserted.rows[0].id), data: parsed } });
    }

    const delMatch = path.match(/^\/api\/resumes\/(\d+)$/);
    if (req.method === 'DELETE' && delMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const resumeId = Number(delMatch[1]);
      const del = await dbState.pool.query('DELETE FROM resumes WHERE id = $1 AND user_id = $2 RETURNING id', [resumeId, session.id]);
      if (!del.rows[0]) return sendJson(res, 404, { error: 'Resume not found.' });
      return sendJson(res, 200, { ok: true });
    }

    // Protected PDF export (checks auth, ownership if resumeId supplied, and DB entitlement for premium templates!)
    if (req.method === 'POST' && path === '/api/pdf/render') {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const body = await readJsonBody(req, 1200 * 1024);

      let resumeObj = body.resume;
      if (body.resumeId) {
        const rid = Number(body.resumeId);
        const owned = (await dbState.pool.query('SELECT data FROM resumes WHERE id = $1 AND user_id = $2', [rid, session.id])).rows[0];
        if (!owned) return sendJson(res, 403, { error: 'Resume not found or access denied.' });
        if (!resumeObj) resumeObj = JSON.parse(owned.data);
      }
      if (!resumeObj || typeof resumeObj !== 'object') {
        return sendJson(res, 400, { error: 'Resume data is required for PDF export.' });
      }
      if (resumeObj.photo) {
        try {
          resumeObj.photo = validateImageDataUrl(resumeObj.photo);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const normalized = normalizeResumeData(resumeObj);
      const chosenTemplate = getTemplate(body.template || normalized.template).id;
      if (isPremiumTemplate(chosenTemplate)) {
        const entitled = await hasPremiumEntitlement(session.id);
        if (!entitled) {
          return sendJson(res, 403, {
            error: 'Premium PDF export requires an administrator-approved Premium Resume (INR 49) or eligible package.'
          });
        }
      }

      const pdfBuffer = await generateResumePdfBuffer(normalized, chosenTemplate);
      const fileSlug = (normalized.name || 'resume').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'resume';
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileSlug}-${chosenTemplate}.pdf"`,
        'Content-Length': String(pdfBuffer.length),
        'Cache-Control': 'no-store'
      });
      return res.end(pdfBuffer);
    }

    // ---------------- FREE RULE-BASED CAREER TOOLS ----------------
    if (req.method === 'POST' && path.startsWith('/api/tools/')) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const body = await readJsonBody(req, 300 * 1024);
      const resume = body.resume || {};

      if (path === '/api/tools/ats-check') return sendJson(res, 200, runAtsCheck(resume));
      if (path === '/api/tools/completeness') return sendJson(res, 200, runCompletenessCheck(resume));
      if (path === '/api/tools/keywords') return sendJson(res, 200, runKeywordComparison(resume, body.jobDescription));
      if (path === '/api/tools/summary') return sendJson(res, 200, generateSummarySuggestion(resume));
      if (path === '/api/tools/objective') return sendJson(res, 200, generateCareerObjective(resume, body.targetCompany || ''));
      if (path === '/api/tools/cover-letter') {
        return sendJson(res, 200, generateCoverLetter(resume, {
          company: body.company || '',
          hiringManager: body.hiringManager || '',
          targetRole: body.targetRole || ''
        }));
      }
      if (path === '/api/tools/linkedin-headlines') return sendJson(res, 200, generateLinkedInHeadlines(resume));
      return sendJson(res, 404, { error: 'Tool not found.' });
    }

    // ---------------- MANUAL UPI PAYMENT & ORDERS ----------------
    if (req.method === 'GET' && path === '/api/orders') {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });

      const ordersRes = await dbState.pool.query(
        `SELECT o.id, o.order_code, o.package_id, o.package_name, o.amount_inr, o.status, o.created_at, o.updated_at
         FROM orders o WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 50`,
        [session.id]
      );
      const subsRes = await dbState.pool.query(
        `SELECT id, order_id, utr_number, submission_status, rejection_reason, refund_status, refund_reason, verified_at, created_at
         FROM payment_submissions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [session.id]
      );
      const entRes = await dbState.pool.query(
        `SELECT id, order_id, package_id, active, granted_at, revoked_at, revoke_reason
         FROM premium_entitlements WHERE user_id = $1 ORDER BY granted_at DESC`,
        [session.id]
      );
      const svcRes = await dbState.pool.query(
        `SELECT id, order_id, package_id, resume_id, status, requirements_json, revision_count, max_revisions, revision_notes, admin_notes, created_at, updated_at
         FROM service_requests WHERE user_id = $1 ORDER BY created_at DESC`,
        [session.id]
      );
      const delivRes = await dbState.pool.query(
        `SELECT id, service_request_id, file_name, mime_type, file_size, delivery_note, created_at
         FROM service_deliveries WHERE user_id = $1 ORDER BY created_at DESC`,
        [session.id]
      );

      return sendJson(res, 200, {
        orders: ordersRes.rows.map(o => ({ ...o, id: Number(o.id), amount_inr: Number(o.amount_inr), created_at: Number(o.created_at), updated_at: Number(o.updated_at) })),
        submissions: subsRes.rows.map(s => ({ ...s, id: Number(s.id), order_id: Number(s.order_id), created_at: Number(s.created_at) })),
        entitlements: entRes.rows.map(e => ({ ...e, id: Number(e.id), order_id: Number(e.order_id) })),
        serviceRequests: svcRes.rows.map(sr => ({ ...sr, id: Number(sr.id), order_id: Number(sr.order_id), requirements: JSON.parse(sr.requirements_json || '{}') })),
        deliveries: delivRes.rows.map(d => ({ ...d, id: Number(d.id), service_request_id: Number(d.service_request_id) }))
      });
    }

    if (req.method === 'POST' && path === '/api/orders') {
      if (!paidServicesEnabled()) {
        return sendJson(res, 503, { error: 'Paid packages are currently paused until launch approval.' });
      }
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      if (!loadQrAsset()) {
        return sendJson(res, 503, { error: 'Payment QR code is not configured.' });
      }

      const body = await readJsonBody(req, 16 * 1024);
      const packageId = safeString(body.packageId, 60).trim();
      const pkg = PACKAGES[packageId];
      if (!pkg || pkg.priceInr <= 0) {
        return sendJson(res, 400, { error: 'Select a valid paid package.' });
      }

      const now = Date.now();
      const orderCode = generateOrderCode();
      const inserted = await dbState.pool.query(
        `INSERT INTO orders (order_code, user_id, customer_name, customer_email, package_id, package_name, amount_inr, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'Awaiting Payment', $8, $9)
         RETURNING id, order_code, customer_name, customer_email, package_id, package_name, amount_inr, status, created_at`,
        [orderCode, session.id, session.name || session.email, session.email, pkg.id, pkg.name, pkg.priceInr, now, now]
      );

      const order = inserted.rows[0];
      return sendJson(res, 201, {
        order: { ...order, id: Number(order.id), amount_inr: Number(order.amount_inr), created_at: Number(order.created_at) },
        qrUrl: '/api/payment/qr',
        qrDownloadUrl: '/api/payment/qr?download=1'
      });
    }

    const utrMatch = path.match(/^\/api\/orders\/([A-Z0-9-]+)\/submit-utr$/);
    if (req.method === 'POST' && utrMatch) {
      if (!paidServicesEnabled()) {
        return sendJson(res, 503, { error: 'Paid services are currently paused.' });
      }
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      if (!rateLimiter.check(`utr:${session.id}`, 12, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: 'Too many UTR submissions. Please wait before retrying.' });
      }

      const orderCode = utrMatch[1];
      const body = await readJsonBody(req, 16 * 1024);
      const utr = normalizeUtr(body.utrNumber);
      const payerNote = safeString(body.payerNote, 300).trim();
      if (!utr) {
        return sendJson(res, 400, { error: 'Enter a valid UTR / UPI transaction reference (8–35 alphanumeric characters).' });
      }

      const txResult = await withTransaction(dbState.pool, async client => {
        const orderRes = await client.query(
          'SELECT * FROM orders WHERE order_code = $1 AND user_id = $2',
          [orderCode, session.id]
        );
        const order = orderRes.rows[0];
        if (!order) return { status: 404, body: { error: 'Order not found.' } };
        if (!['Awaiting Payment', 'Rejected'].includes(order.status)) {
          return { status: 409, body: { error: `Cannot submit UTR while order status is ${order.status}.` } };
        }

        const approvedCheck = await client.query(
          'SELECT order_id FROM approved_utrs WHERE utr_number = $1',
          [utr]
        );
        if (approvedCheck.rows[0]) {
          return { status: 409, body: { error: 'This UTR / transaction reference has already been approved and cannot be reused.' } };
        }

        const selfDup = await client.query(
          `SELECT id FROM payment_submissions
           WHERE user_id = $1 AND utr_number = $2 AND submission_status = 'Pending Verification'`,
          [session.id, utr]
        );
        if (selfDup.rows[0]) {
          return { status: 409, body: { error: 'You already have a pending verification request with this exact UTR.' } };
        }

        const now = Date.now();
        await client.query(
          `UPDATE payment_submissions SET submission_status = 'Superseded', updated_at = $2
           WHERE order_id = $1 AND submission_status = 'Rejected'`,
          [order.id, now]
        );
        await client.query(
          `INSERT INTO payment_submissions (order_id, user_id, utr_number, payer_note, submission_status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, 'Pending Verification', $5, $6)`,
          [order.id, session.id, utr, payerNote, now, now]
        );
        await client.query(
          `UPDATE orders SET status = 'Pending Verification', updated_at = $2 WHERE id = $1`,
          [order.id, now]
        );

        return {
          status: 200,
          body: {
            ok: true,
            orderCode: order.order_code,
            status: 'Pending Verification',
            utrNumber: utr,
            message: 'Your payment details have been submitted successfully. Your payment is pending manual verification. Purchased features will unlock only after the administrator confirms receipt of payment.'
          }
        };
      });

      return sendJson(res, txResult.status, txResult.body);
    }

    const cancelMatch = path.match(/^\/api\/orders\/([A-Z0-9-]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const updated = await dbState.pool.query(
        `UPDATE orders SET status = 'Cancelled', updated_at = $3
         WHERE order_code = $1 AND user_id = $2 AND status IN ('Awaiting Payment', 'Rejected')
         RETURNING order_code, status`,
        [cancelMatch[1], session.id, Date.now()]
      );
      if (!updated.rows[0]) return sendJson(res, 409, { error: 'Order cannot be cancelled in its current state.' });
      return sendJson(res, 200, { ok: true, order: updated.rows[0] });
    }

    const statusRefreshMatch = path.match(/^\/api\/orders\/([A-Z0-9-]+)\/status$/);
    if (req.method === 'GET' && statusRefreshMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      if (!rateLimiter.check(`refresh:${session.id}:${statusRefreshMatch[1]}`, 10, 30 * 1000)) {
        return sendJson(res, 429, { error: 'Please wait a few seconds before refreshing again.' });
      }
      const resOrder = await dbState.pool.query(
        'SELECT order_code, status, updated_at FROM orders WHERE order_code = $1 AND user_id = $2',
        [statusRefreshMatch[1], session.id]
      );
      if (!resOrder.rows[0]) return sendJson(res, 404, { error: 'Order not found.' });
      return sendJson(res, 200, { order: resOrder.rows[0], hasPremiumTemplates: await hasPremiumEntitlement(session.id) });
    }

    // ---------------- CUSTOMER SERVICE FULFILMENT ----------------
    const svcReqMatch = path.match(/^\/api\/services\/([A-Z0-9-]+)\/requirements$/);
    if (req.method === 'POST' && svcReqMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const body = await readJsonBody(req, 100 * 1024);

      const sr = await dbState.pool.query(
        `SELECT sr.* FROM service_requests sr
         JOIN orders o ON o.id = sr.order_id
         WHERE o.order_code = $1 AND sr.user_id = $2 AND o.status = 'Approved'`,
        [svcReqMatch[1], session.id]
      );
      if (!sr.rows[0]) return sendJson(res, 404, { error: 'Approved service request not found.' });

      const reqPayload = {
        targetRole: safeString(body.targetRole, 200).trim(),
        targetIndustry: safeString(body.targetIndustry, 200).trim(),
        linkedinUrl: safeString(body.linkedinUrl, 300).trim(),
        notes: safeString(body.notes, 3000).trim(),
        submittedAt: Date.now()
      };
      const resumeId = body.resumeId ? Number(body.resumeId) : null;
      await dbState.pool.query(
        `UPDATE service_requests SET requirements_json = $1, resume_id = COALESCE($2, resume_id), updated_at = $3
         WHERE id = $4`,
        [JSON.stringify(reqPayload), Number.isInteger(resumeId) ? resumeId : null, Date.now(), sr.rows[0].id]
      );
      return sendJson(res, 200, { ok: true, message: 'Service requirements submitted successfully.' });
    }

    const svcRevMatch = path.match(/^\/api\/services\/([A-Z0-9-]+)\/revision$/);
    if (req.method === 'POST' && svcRevMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      requireCsrf(req, session);
      const body = await readJsonBody(req, 32 * 1024);
      const notes = safeString(body.notes, 2000).trim();
      if (notes.length < 5) return sendJson(res, 400, { error: 'Describe what you would like revised (at least 5 characters).' });

      const row = (await dbState.pool.query(
        `SELECT sr.* FROM service_requests sr
         JOIN orders o ON o.id = sr.order_id
         WHERE o.order_code = $1 AND sr.user_id = $2 AND o.status = 'Approved'`,
        [svcRevMatch[1], session.id]
      )).rows[0];

      if (!row) return sendJson(res, 404, { error: 'Service request not found.' });
      if (row.status !== 'Completed') return sendJson(res, 409, { error: 'Revisions can only be requested after delivery is completed.' });
      if (row.revision_count >= row.max_revisions) {
        return sendJson(res, 409, { error: 'No revisions remaining for this package.' });
      }

      await dbState.pool.query(
        `UPDATE service_requests
         SET status = 'Revision Requested', revision_count = revision_count + 1, revision_notes = $1, updated_at = $2
         WHERE id = $3`,
        [notes, Date.now(), row.id]
      );
      return sendJson(res, 200, { ok: true, message: 'Revision request submitted.' });
    }

    const custDelivMatch = path.match(/^\/api\/services\/deliveries\/(\d+)\/download$/);
    if (req.method === 'GET' && custDelivMatch) {
      const session = await getUserSession(req);
      if (!session) return sendJson(res, 401, { error: 'Authentication required.' });
      const row = (await dbState.pool.query(
        'SELECT file_name, mime_type, file_data FROM service_deliveries WHERE id = $1 AND user_id = $2',
        [Number(custDelivMatch[1]), session.id]
      )).rows[0];
      if (!row) return sendJson(res, 404, { error: 'Delivered file not found.' });
      const buf = Buffer.from(row.file_data, 'base64');
      res.writeHead(200, {
        'Content-Type': row.mime_type,
        'Content-Disposition': `attachment; filename="${row.file_name}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store'
      });
      return res.end(buf);
    }

    // ---------------- ADMIN AUTH & DASHBOARD ----------------
    if (req.method === 'POST' && (path === '/admin/login' || path === '/api/admin/login')) {
      requireDatabase();
      if (!rateLimiter.check(`admin-login:${ip}`, 10, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: 'Too many admin login attempts. Wait 15 minutes.' });
      }
      if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD_HASH) {
        return sendJson(res, 503, { error: 'Administrator credentials are not configured on the server.' });
      }
      const body = await readJsonBody(req, 16 * 1024);
      const email = normalizeEmail(body.email);
      const password = safeString(body.password, 200);
      if (!email || email !== env.ADMIN_EMAIL.trim().toLowerCase() || !verifyPassword(password, env.ADMIN_PASSWORD_HASH)) {
        return sendJson(res, 401, { error: 'Invalid administrator credentials.' });
      }

      const prev = parseCookie(req.headers.cookie, 'rf_admin');
      if (prev) await dbState.pool.query('DELETE FROM admin_sessions WHERE token_hash = $1', [hashToken(prev, env)]).catch(() => {});

      const token = randomToken(32);
      const csrfSecret = randomToken(24);
      const now = Date.now();
      await dbState.pool.query(
        `INSERT INTO admin_sessions (token_hash, expires_at, created_at, admin_email, csrf_secret, reauth_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [hashToken(token, env), now + 4 * 60 * 60 * 1000, now, env.ADMIN_EMAIL.trim().toLowerCase(), csrfSecret, now]
      );
      await logAdminAudit(dbState.pool, env.ADMIN_EMAIL.trim().toLowerCase(), 'ADMIN_LOGIN', 'admin_session', 'login', {}, ip);
      res.setHeader('Set-Cookie', cookieHeader('rf_admin', token, { maxAge: 4 * 60 * 60, production: isProd }));
      return sendJson(res, 200, { ok: true, adminEmail: env.ADMIN_EMAIL.trim().toLowerCase(), csrfToken: createCsrfToken(csrfSecret, env) });
    }

    if (req.method === 'POST' && path === '/api/admin/logout') {
      const admin = await getAdminSession(req).catch(() => null);
      if (admin) {
        requireCsrf(req, admin);
        await dbState.pool.query('DELETE FROM admin_sessions WHERE token_hash = $1', [admin.token_hash]);
      }
      res.setHeader('Set-Cookie', cookieHeader('rf_admin', '', { maxAge: 0, production: isProd }));
      return sendJson(res, 200, { ok: true });
    }

    if (path.startsWith('/api/admin/')) {
      const admin = await getAdminSession(req);
      if (!admin) return sendJson(res, 401, { error: 'Administrator authentication required.' });

      if (req.method === 'GET' && path === '/api/admin/me') {
        return sendJson(res, 200, {
          adminEmail: admin.admin_email,
          reauthAgeMs: Date.now() - Number(admin.reauth_at || 0),
          csrfToken: createCsrfToken(admin.csrf_secret, env),
          paidServicesEnabled: paidServicesEnabled(),
          qrConfigured: Boolean(loadQrAsset())
        });
      }

      if (req.method === 'POST' && path === '/api/admin/reauth') {
        requireCsrf(req, admin);
        const body = await readJsonBody(req, 16 * 1024);
        if (!verifyPassword(safeString(body.password, 200), env.ADMIN_PASSWORD_HASH || '')) {
          return sendJson(res, 401, { error: 'Administrator password verification failed.' });
        }
        const now = Date.now();
        await dbState.pool.query('UPDATE admin_sessions SET reauth_at = $1 WHERE token_hash = $2', [now, admin.token_hash]);
        return sendJson(res, 200, { ok: true, reauthAt: now });
      }

      if (req.method === 'GET' && path === '/api/admin/dashboard') {
        const now = new Date();
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

        const [
          usersCount,
          resumesCount,
          ordersStats,
          revenueStats,
          packageStats,
          serviceStats
        ] = await Promise.all([
          dbState.pool.query('SELECT COUNT(*)::int AS c FROM users'),
          dbState.pool.query('SELECT COUNT(*)::int AS c FROM resumes'),
          dbState.pool.query(`
            SELECT
              COUNT(*)::int AS total_orders,
              COALESCE(SUM(CASE WHEN status = 'Pending Verification' THEN 1 ELSE 0 END), 0)::int AS pending_verifications,
              COALESCE(SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END), 0)::int AS approved_payments,
              COALESCE(SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END), 0)::int AS rejected_payments,
              COALESCE(SUM(CASE WHEN status = 'Refunded' THEN 1 ELSE 0 END), 0)::int AS refunded_payments
            FROM orders
          `),
          dbState.pool.query(`
            SELECT
              COALESCE(SUM(CASE WHEN o.status = 'Approved' THEN o.amount_inr ELSE 0 END), 0)::int AS total_revenue,
              COALESCE(SUM(CASE WHEN o.status = 'Approved' AND COALESCE(ps.verified_at, o.updated_at) >= $1 THEN o.amount_inr ELSE 0 END), 0)::int AS today_revenue,
              COALESCE(SUM(CASE WHEN o.status = 'Approved' AND COALESCE(ps.verified_at, o.updated_at) >= $2 THEN o.amount_inr ELSE 0 END), 0)::int AS month_revenue
            FROM orders o
            LEFT JOIN payment_submissions ps ON ps.order_id = o.id AND ps.submission_status = 'Approved'
          `, [startOfDay, startOfMonth]),
          dbState.pool.query(`
            SELECT package_id, package_name,
              COALESCE(SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END), 0)::int AS approved_count,
              COALESCE(SUM(CASE WHEN status = 'Approved' THEN amount_inr ELSE 0 END), 0)::int AS revenue_inr
            FROM orders
            GROUP BY package_id, package_name
            ORDER BY revenue_inr DESC
          `),
          dbState.pool.query(`
            SELECT
              COALESCE(SUM(CASE WHEN status IN ('Received', 'In Progress', 'Revision Requested') THEN 1 ELSE 0 END), 0)::int AS pending_services,
              COALESCE(SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END), 0)::int AS completed_services
            FROM service_requests
          `)
        ]);

        return sendJson(res, 200, {
          stats: {
            totalUsers: usersCount.rows[0].c,
            totalResumes: resumesCount.rows[0].c,
            totalOrders: ordersStats.rows[0].total_orders,
            pendingVerifications: ordersStats.rows[0].pending_verifications,
            approvedPayments: ordersStats.rows[0].approved_payments,
            rejectedPayments: ordersStats.rows[0].rejected_payments,
            refundedPayments: ordersStats.rows[0].refunded_payments,
            todayRevenueInr: revenueStats.rows[0].today_revenue,
            monthRevenueInr: revenueStats.rows[0].month_revenue,
            totalRevenueInr: revenueStats.rows[0].total_revenue,
            pendingServices: serviceStats.rows[0].pending_services,
            completedServices: serviceStats.rows[0].completed_services
          },
          packageSales: packageStats.rows
        });
      }

      if (req.method === 'GET' && path === '/api/admin/orders') {
        const q = safeString(url.searchParams.get('q') || '', 120).trim().toLowerCase();
        const status = safeString(url.searchParams.get('status') || '', 40).trim();
        const fromMs = Number(url.searchParams.get('from') || 0) || 0;
        const toMs = Number(url.searchParams.get('to') || 0) || 0;

        const [ordersRes, subsRes] = await Promise.all([
          dbState.pool.query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 300'),
          dbState.pool.query('SELECT * FROM payment_submissions ORDER BY created_at DESC, id DESC LIMIT 600')
        ]);
        const latestSub = new Map();
        for (const s of subsRes.rows) {
          const oid = Number(s.order_id);
          if (!latestSub.has(oid)) latestSub.set(oid, s);
        }
        const rows = ordersRes.rows.map(o => {
          const ps = latestSub.get(Number(o.id)) || {};
          return {
            ...o,
            submission_id: ps.id ? Number(ps.id) : null,
            utr_number: ps.utr_number || null,
            payer_note: ps.payer_note || '',
            submission_status: ps.submission_status || null,
            verifier_id: ps.verifier_id || null,
            verified_at: ps.verified_at ? Number(ps.verified_at) : null,
            rejection_reason: ps.rejection_reason || '',
            refund_status: ps.refund_status || 'None',
            refund_reason: ps.refund_reason || '',
            submitted_at: ps.created_at ? Number(ps.created_at) : null
          };
        });

        const utrCounts = new Map();
        for (const r of rows) {
          if (r.utr_number && r.submission_status === 'Pending Verification') {
            utrCounts.set(r.utr_number, (utrCounts.get(r.utr_number) || 0) + 1);
          }
        }

        const filtered = rows.filter(r => {
          if (status && r.status !== status) return false;
          if (fromMs && Number(r.created_at) < fromMs) return false;
          if (toMs && Number(r.created_at) > toMs) return false;
          if (q) {
            const hay = `${r.order_code} ${r.customer_name} ${r.customer_email} ${r.utr_number || ''} ${r.package_name}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }).map(r => ({
          ...r,
          id: Number(r.id),
          amount_inr: Number(r.amount_inr),
          created_at: Number(r.created_at),
          duplicatePendingUtr: Boolean(r.utr_number && (utrCounts.get(r.utr_number) || 0) > 1)
        }));

        return sendJson(res, 200, { orders: filtered });
      }

      if (req.method === 'GET' && path === '/api/admin/orders/export-csv') {
        const [ordersRes, subsRes] = await Promise.all([
          dbState.pool.query('SELECT * FROM orders ORDER BY created_at DESC'),
          dbState.pool.query('SELECT * FROM payment_submissions ORDER BY created_at DESC, id DESC')
        ]);
        const latestSub = new Map();
        for (const s of subsRes.rows) {
          const oid = Number(s.order_id);
          if (!latestSub.has(oid)) latestSub.set(oid, s);
        }
        const rows = ordersRes.rows.map(o => {
          const ps = latestSub.get(Number(o.id)) || {};
          return {
            ...o,
            utr_number: ps.utr_number || '',
            verifier_id: ps.verifier_id || '',
            verified_at: ps.verified_at || null
          };
        });

        const header = ['Order ID', 'Customer Name', 'Customer Email', 'Package', 'Amount (INR)', 'Status', 'UTR', 'Verified By', 'Verified At', 'Created At'];
        const lines = [header.map(csvCell).join(',')];
        for (const r of rows) {
          lines.push([
            r.order_code,
            r.customer_name,
            r.customer_email,
            r.package_name,
            r.amount_inr,
            r.status,
            r.utr_number || '',
            r.verifier_id || '',
            r.verified_at ? new Date(Number(r.verified_at)).toISOString() : '',
            new Date(Number(r.created_at)).toISOString()
          ].map(csvCell).join(','));
        }
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="resumeforge-revenue-report.csv"',
          'Cache-Control': 'no-store'
        });
        return res.end(lines.join('\n'));
      }

      const requireRecentReauth = () => {
        const age = Date.now() - Number(admin.reauth_at || 0);
        if (age > 15 * 60 * 1000) {
          const err = new Error('Re-authentication required before approving or refunding payments.');
          err.status = 428;
          throw err;
        }
      };

      const approveMatch = path.match(/^\/api\/admin\/orders\/(\d+)\/approve$/);
      if (req.method === 'POST' && approveMatch) {
        requireCsrf(req, admin);
        requireRecentReauth();
        const body = await readJsonBody(req, 16 * 1024);
        const checks = body.checks || {};
        const allConfirmed = Boolean(
          checks.amountMatched &&
          checks.utrMatched &&
          checks.recipientMatched &&
          checks.statusSuccessful &&
          checks.notPreviouslyUsed
        );
        if (!allConfirmed) {
          return sendJson(res, 400, {
            error: 'Confirm all 5 independent bank/UPI verification checks before approving this payment.'
          });
        }

        const orderId = Number(approveMatch[1]);
        const result = await withTransaction(dbState.pool, async client => {
          const orderRes = await client.query(
            `SELECT * FROM orders WHERE id = $1`,
            [orderId]
          );
          const order = orderRes.rows[0];
          if (!order) return { status: 404, body: { error: 'Order not found.' } };
          if (order.status !== 'Pending Verification') {
            return { status: 409, body: { error: `Order is already ${order.status}.` } };
          }
          if (!order.user_id) {
            return { status: 409, body: { error: 'Associated customer account no longer exists.' } };
          }

          const subRes = await client.query(
            `SELECT * FROM payment_submissions
             WHERE order_id = $1 AND submission_status = 'Pending Verification'
             ORDER BY created_at DESC LIMIT 1`,
            [orderId]
          );
          const submission = subRes.rows[0];
          if (!submission) {
            return { status: 409, body: { error: 'No pending UTR submission found for this order.' } };
          }

          const now = Date.now();
          // Atomic unique UTR lock prevents concurrent duplicate approval or reuse
          try {
            await client.query(
              `INSERT INTO approved_utrs (utr_number, order_id, submission_id, approved_by, approved_at)
               VALUES ($1, $2, $3, $4, $5)`,
              [submission.utr_number, order.id, submission.id, admin.admin_email, now]
            );
          } catch (err) {
            if (err.code === '23505') {
              return { status: 409, body: { error: 'This UTR has already been approved for an order.' } };
            }
            throw err;
          }

          const updOrder = await client.query(
            `UPDATE orders SET status = 'Approved', updated_at = $2
             WHERE id = $1 AND status = 'Pending Verification' RETURNING id`,
            [order.id, now]
          );
          if (!updOrder.rows[0]) {
            throw Object.assign(new Error('Concurrent modification detected.'), { status: 409 });
          }

          await client.query(
            `UPDATE payment_submissions
             SET submission_status = 'Approved', verifier_id = $2, verified_at = $3, bank_check_confirmed = TRUE, updated_at = $3
             WHERE id = $1`,
            [submission.id, admin.admin_email, now]
          );

          // Reject any conflicting unapproved pending submissions claiming this same UTR
          await client.query(
            `UPDATE payment_submissions
             SET submission_status = 'Rejected', rejection_reason = 'UTR already verified on another order', verifier_id = $3, verified_at = $4, updated_at = $4
             WHERE utr_number = $1 AND id <> $2 AND submission_status = 'Pending Verification'`,
            [submission.utr_number, submission.id, admin.admin_email, now]
          );
          await client.query(
            `UPDATE orders SET status = 'Rejected', updated_at = $2
             WHERE id IN (
               SELECT order_id FROM payment_submissions WHERE utr_number = $1 AND id <> $3 AND submission_status = 'Rejected'
             ) AND status = 'Pending Verification'`,
            [submission.utr_number, now, submission.id]
          );

          const pkg = PACKAGES[order.package_id];
          if (pkg?.unlocksPremiumTemplates) {
            await client.query(
              `INSERT INTO premium_entitlements (user_id, order_id, package_id, active, granted_at)
               VALUES ($1, $2, $3, TRUE, $4)`,
              [order.user_id, order.id, order.package_id, now]
            );
          }
          if (pkg?.kind === 'service') {
            await client.query(
              `INSERT INTO service_requests (order_id, user_id, package_id, status, max_revisions, created_at, updated_at)
               VALUES ($1, $2, $3, 'Received', $4, $5, $5)`,
              [order.id, order.user_id, order.package_id, pkg.maxRevisions || 0, now]
            );
          }

          await logAdminAudit(client, admin.admin_email, 'APPROVE_PAYMENT', 'order', order.order_code, {
            orderId: order.id,
            utr: submission.utr_number,
            amountInr: order.amount_inr,
            packageId: order.package_id
          }, ip);

          return { status: 200, body: { ok: true, orderCode: order.order_code, status: 'Approved' } };
        });

        return sendJson(res, result.status, result.body);
      }

      const rejectMatch = path.match(/^\/api\/admin\/orders\/(\d+)\/reject$/);
      if (req.method === 'POST' && rejectMatch) {
        requireCsrf(req, admin);
        const body = await readJsonBody(req, 16 * 1024);
        const reason = safeString(body.reason, 400).trim();
        if (reason.length < 3) return sendJson(res, 400, { error: 'Provide a clear rejection reason.' });
        const orderId = Number(rejectMatch[1]);

        const result = await withTransaction(dbState.pool, async client => {
          const order = (await client.query('SELECT * FROM orders WHERE id = $1', [orderId])).rows[0];
          if (!order) return { status: 404, body: { error: 'Order not found.' } };
          if (order.status !== 'Pending Verification') {
            return { status: 409, body: { error: `Cannot reject order with status ${order.status}.` } };
          }
          const now = Date.now();
          await client.query(`UPDATE orders SET status = 'Rejected', updated_at = $2 WHERE id = $1`, [orderId, now]);
          await client.query(
            `UPDATE payment_submissions
             SET submission_status = 'Rejected', rejection_reason = $2, verifier_id = $3, verified_at = $4, updated_at = $4
             WHERE order_id = $1 AND submission_status = 'Pending Verification'`,
            [orderId, reason, admin.admin_email, now]
          );
          await logAdminAudit(client, admin.admin_email, 'REJECT_PAYMENT', 'order', order.order_code, { reason }, ip);
          return { status: 200, body: { ok: true, orderCode: order.order_code, status: 'Rejected' } };
        });

        return sendJson(res, result.status, result.body);
      }

      const refundMatch = path.match(/^\/api\/admin\/orders\/(\d+)\/refund$/);
      if (req.method === 'POST' && refundMatch) {
        requireCsrf(req, admin);
        requireRecentReauth();
        const body = await readJsonBody(req, 16 * 1024);
        const reason = safeString(body.reason, 400).trim();
        if (reason.length < 3) return sendJson(res, 400, { error: 'Provide a refund reason.' });
        const orderId = Number(refundMatch[1]);

        const result = await withTransaction(dbState.pool, async client => {
          const order = (await client.query('SELECT * FROM orders WHERE id = $1', [orderId])).rows[0];
          if (!order) return { status: 404, body: { error: 'Order not found.' } };
          if (order.status !== 'Approved') {
            return { status: 409, body: { error: 'Only approved orders can be marked refunded.' } };
          }
          const now = Date.now();
          await client.query(`UPDATE orders SET status = 'Refunded', updated_at = $2 WHERE id = $1`, [orderId, now]);
          await client.query(
            `UPDATE payment_submissions
             SET refund_status = 'Refunded', refund_reason = $2, refunded_at = $3, updated_at = $3
             WHERE order_id = $1 AND submission_status = 'Approved'`,
            [orderId, reason, now]
          );
          await client.query(
            `UPDATE premium_entitlements
             SET active = FALSE, revoked_at = $2, revoke_reason = $3
             WHERE order_id = $1`,
            [orderId, now, reason]
          );
          await logAdminAudit(client, admin.admin_email, 'REFUND_PAYMENT', 'order', order.order_code, { reason, amountInr: order.amount_inr }, ip);
          return { status: 200, body: { ok: true, orderCode: order.order_code, status: 'Refunded' } };
        });

        return sendJson(res, result.status, result.body);
      }

      if (req.method === 'GET' && path === '/api/admin/services') {
        const list = (await dbState.pool.query(`
          SELECT sr.*, o.order_code, o.customer_name, o.customer_email, o.package_name
          FROM service_requests sr
          JOIN orders o ON o.id = sr.order_id
          ORDER BY sr.updated_at DESC
          LIMIT 200
        `)).rows;
        const delivs = (await dbState.pool.query(
          `SELECT id, service_request_id, file_name, mime_type, file_size, delivery_note, uploaded_by, created_at
           FROM service_deliveries ORDER BY created_at DESC LIMIT 400`
        )).rows;
        return sendJson(res, 200, {
          services: list.map(s => ({
            ...s,
            id: Number(s.id),
            order_id: Number(s.order_id),
            requirements: JSON.parse(s.requirements_json || '{}'),
            deliveries: delivs.filter(d => Number(d.service_request_id) === Number(s.id)).map(d => ({ ...d, id: Number(d.id) }))
          }))
        });
      }

      const adminSvcUpdate = path.match(/^\/api\/admin\/services\/(\d+)\/update$/);
      if (req.method === 'POST' && adminSvcUpdate) {
        requireCsrf(req, admin);
        const body = await readJsonBody(req, 32 * 1024);
        const status = safeString(body.status, 40).trim();
        const adminNotes = safeString(body.adminNotes, 3000).trim();
        if (!['Received', 'In Progress', 'Completed', 'Revision Requested'].includes(status)) {
          return sendJson(res, 400, { error: 'Invalid service status.' });
        }
        const srId = Number(adminSvcUpdate[1]);
        const updated = await dbState.pool.query(
          `UPDATE service_requests SET status = $1, admin_notes = $2, updated_at = $3 WHERE id = $4 RETURNING id`,
          [status, adminNotes, Date.now(), srId]
        );
        if (!updated.rows[0]) return sendJson(res, 404, { error: 'Service request not found.' });
        await logAdminAudit(dbState.pool, admin.admin_email, 'UPDATE_SERVICE', 'service_request', srId, { status }, ip);
        return sendJson(res, 200, { ok: true });
      }

      const adminSvcDeliver = path.match(/^\/api\/admin\/services\/(\d+)\/deliver$/);
      if (req.method === 'POST' && adminSvcDeliver) {
        requireCsrf(req, admin);
        const body = await readJsonBody(req, 3.2 * 1024 * 1024);
        const srId = Number(adminSvcDeliver[1]);
        const sr = (await dbState.pool.query('SELECT * FROM service_requests WHERE id = $1', [srId])).rows[0];
        if (!sr) return sendJson(res, 404, { error: 'Service request not found.' });

        let validated;
        try {
          validated = validateDeliveryUpload(body.fileName, body.mimeType, body.fileData);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }

        const note = safeString(body.deliveryNote, 1000).trim();
        const now = Date.now();
        const ins = await dbState.pool.query(
          `INSERT INTO service_deliveries (service_request_id, user_id, file_name, mime_type, file_size, file_data, delivery_note, uploaded_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, file_name, file_size, created_at`,
          [srId, sr.user_id, validated.fileName, validated.mimeType, validated.fileSize, validated.fileData, note, admin.admin_email, now]
        );
        await dbState.pool.query(
          `UPDATE service_requests SET status = 'Completed', updated_at = $2 WHERE id = $1`,
          [srId, now]
        );
        await logAdminAudit(dbState.pool, admin.admin_email, 'DELIVER_SERVICE_FILE', 'service_request', srId, { fileName: validated.fileName }, ip);
        return sendJson(res, 201, { ok: true, delivery: { ...ins.rows[0], id: Number(ins.rows[0].id) } });
      }

      if (req.method === 'GET' && path === '/api/admin/audit-logs') {
        const logs = (await dbState.pool.query(
          'SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 200'
        )).rows;
        return sendJson(res, 200, {
          logs: logs.map(l => ({ ...l, id: Number(l.id), created_at: Number(l.created_at), details: JSON.parse(l.details_json || '{}') }))
        });
      }

      return sendJson(res, 404, { error: 'Admin endpoint not found.' });
    }

    return sendJson(res, 404, { error: 'Not found.' });
  } catch (error) {
    if (error.status === 400 || error.status === 403 || error.status === 409 || error.status === 413 || error.status === 428) {
      return sendJson(res, error.status, { error: error.message });
    }
    if (error.status === 503) {
      return sendJson(res, 503, { error: 'Database unavailable. Please retry.' });
    }
    return sendJson(res, 500, { error: 'Unexpected server error. Please retry.' });
  }
});

initDatabase(env)
  .then(state => {
    Object.assign(dbState, state);
    server.listen(port, '0.0.0.0');
  })
  .catch(() => {
    server.listen(port, '0.0.0.0');
  });

setInterval(async () => {
  rateLimiter.cleanup();
  if (!dbState.pool) return;
  const now = Date.now();
  await dbState.pool.query('DELETE FROM sessions WHERE expires_at < $1', [now]).catch(() => {});
  await dbState.pool.query('DELETE FROM admin_sessions WHERE expires_at < $1', [now]).catch(() => {});
}, 60000).unref();
