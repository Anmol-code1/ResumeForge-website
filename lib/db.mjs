import pg from 'pg';

const { Pool } = pg;

export function createPool(env = process.env) {
  if (env.TEST_DATABASE_MEMORY === '1') {
    return { kind: 'memory', pool: null };
  }
  if (!env.DATABASE_URL) {
    return { kind: 'none', pool: null };
  }
  const isLocal = /localhost|127\.0\.0\.1/.test(env.DATABASE_URL);
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    ssl: isLocal ? false : { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  return { kind: 'pg', pool };
}

export async function initDatabase(env = process.env) {
  let pool = null;
  let configured = false;

  if (env.TEST_DATABASE_MEMORY === '1') {
    const { newDb } = await import('pg-mem');
    const memoryDb = newDb();
    const { Pool: MemoryPool } = memoryDb.adapters.createPg();
    pool = new MemoryPool();
    configured = true;
  } else if (env.DATABASE_URL) {
    const created = createPool(env);
    pool = created.pool;
    configured = Boolean(pool);
  }

  if (!pool) {
    return { pool: null, configured: false, ready: false };
  }

  // Existing tables preserved cleanly + new tables added idempotently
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

  // Backward-compatible column additions
  const alterStatements = [
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at BIGINT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS privacy_accepted_at BIGINT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at BIGINT`,
    `ALTER TABLE sessions ADD COLUMN IF NOT EXISTS csrf_secret TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at BIGINT`,
    `ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS admin_email TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS csrf_secret TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE admin_sessions ADD COLUMN IF NOT EXISTS reauth_at BIGINT`,
    `ALTER TABLE resumes ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE resumes ADD COLUMN IF NOT EXISTS template TEXT NOT NULL DEFAULT 'classic'`,
    `ALTER TABLE resumes ADD COLUMN IF NOT EXISTS created_at BIGINT`
  ];
  for (const stmt of alterStatements) {
    await pool.query(stmt);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id BIGSERIAL PRIMARY KEY,
      order_code TEXT NOT NULL UNIQUE,
      user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_email TEXT NOT NULL DEFAULT '',
      package_id TEXT NOT NULL,
      package_name TEXT NOT NULL,
      amount_inr INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Awaiting Payment',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payment_submissions (
      id BIGSERIAL PRIMARY KEY,
      order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      utr_number TEXT NOT NULL,
      payer_note TEXT NOT NULL DEFAULT '',
      submission_status TEXT NOT NULL DEFAULT 'Pending Verification',
      verifier_id TEXT,
      verified_at BIGINT,
      rejection_reason TEXT NOT NULL DEFAULT '',
      refund_status TEXT NOT NULL DEFAULT 'None',
      refund_reason TEXT NOT NULL DEFAULT '',
      refunded_at BIGINT,
      bank_check_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS approved_utrs (
      utr_number TEXT PRIMARY KEY,
      order_id BIGINT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      submission_id BIGINT NOT NULL UNIQUE REFERENCES payment_submissions(id) ON DELETE CASCADE,
      approved_by TEXT NOT NULL,
      approved_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS premium_entitlements (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id BIGINT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      package_id TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      granted_at BIGINT NOT NULL,
      revoked_at BIGINT,
      revoke_reason TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS service_requests (
      id BIGSERIAL PRIMARY KEY,
      order_id BIGINT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      package_id TEXT NOT NULL,
      resume_id BIGINT,
      status TEXT NOT NULL DEFAULT 'Received',
      requirements_json TEXT NOT NULL DEFAULT '{}',
      revision_count INTEGER NOT NULL DEFAULT 0,
      max_revisions INTEGER NOT NULL DEFAULT 0,
      revision_notes TEXT NOT NULL DEFAULT '',
      admin_notes TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_deliveries (
      id BIGSERIAL PRIMARY KEY,
      service_request_id BIGINT NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
      user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      file_data TEXT NOT NULL,
      delivery_note TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id BIGSERIAL PRIMARY KEY,
      admin_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL
    );
  `);

  return { pool, configured, ready: true };
}

export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}
