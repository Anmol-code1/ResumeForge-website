import {
  randomBytes,
  createHmac,
  timingSafeEqual,
  scryptSync,
  scrypt as scryptCallback
} from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scryptCallback);

export const PACKAGES = Object.freeze({
  free: {
    id: 'free',
    name: 'Free Package',
    priceInr: 0,
    kind: 'free',
    unlocksPremiumTemplates: false,
    maxRevisions: 0,
    tagline: 'Everything needed to build and export a clean ATS-friendly resume',
    features: [
      'Basic resume builder & all 6 free templates',
      'Core design customisation & live A4 preview',
      'Save multiple resumes in your account',
      'Free A4 PDF download & JSON backup/restore'
    ]
  },
  premium_resume: {
    id: 'premium_resume',
    name: 'Premium Resume',
    priceInr: 49,
    kind: 'digital',
    unlocksPremiumTemplates: true,
    maxRevisions: 0,
    tagline: 'Unlock all 10 premium templates and server-protected PDF exports',
    features: [
      'All 10 premium templates (Executive, Creative, Developer, Elite & more)',
      'Additional customisation controls & premium layouts',
      'Protected server-side A4 PDF downloads',
      'Persistent purchased resume access after manual verification'
    ]
  },
  resume_review: {
    id: 'resume_review',
    name: 'Resume Review',
    priceInr: 99,
    kind: 'service',
    unlocksPremiumTemplates: false,
    maxRevisions: 0,
    tagline: 'Manual expert review with actionable feedback delivered to your dashboard',
    features: [
      'Manual resume review by administrator',
      'Grammar & phrasing correction notes',
      'Formatting & visual hierarchy suggestions',
      'ATS compatibility recommendations'
    ]
  },
  personalised_resume: {
    id: 'personalised_resume',
    name: 'Personalised Resume',
    priceInr: 149,
    kind: 'service',
    unlocksPremiumTemplates: true,
    maxRevisions: 1,
    tagline: 'Professionally edited resume prepared from your background + 1 revision',
    features: [
      'Professionally edited resume delivered to your dashboard',
      'Improved professional summary using your real details',
      'Clean A4 formatting & premium template access',
      'Includes 1 revision request'
    ]
  },
  resume_cover_letter: {
    id: 'resume_cover_letter',
    name: 'Resume + Cover Letter',
    priceInr: 199,
    kind: 'service',
    unlocksPremiumTemplates: true,
    maxRevisions: 1,
    tagline: 'Personalised resume plus tailored professional cover letter + 1 revision',
    features: [
      'Everything in Personalised Resume',
      'Tailored professional cover letter',
      'Premium template access unlocked',
      'Includes 1 revision request'
    ]
  },
  resume_linkedin: {
    id: 'resume_linkedin',
    name: 'Resume + LinkedIn Improvement',
    priceInr: 299,
    kind: 'service',
    unlocksPremiumTemplates: true,
    maxRevisions: 1,
    tagline: 'Complete career kit: personalised resume, cover letter & LinkedIn optimization',
    features: [
      'Personalised resume & professional cover letter',
      'Custom LinkedIn headline suggestions',
      'LinkedIn About & profile improvement recommendations',
      'Premium template access + 1 revision request'
    ]
  }
});

export const ORDER_STATUSES = Object.freeze([
  'Awaiting Payment',
  'Pending Verification',
  'Approved',
  'Rejected',
  'Cancelled',
  'Refunded'
]);

export const SERVICE_STATUSES = Object.freeze([
  'Received',
  'In Progress',
  'Completed',
  'Revision Requested'
]);

const EPHEMERAL_FALLBACK_SECRET = randomBytes(32).toString('hex');

export function getSessionSecret(env = process.env) {
  return (env.SESSION_SECRET && env.SESSION_SECRET.trim().length >= 16)
    ? env.SESSION_SECRET.trim()
    : (env.NODE_ENV === 'production' ? EPHEMERAL_FALLBACK_SECRET : 'dev-resumeforge-session-secret-local-only');
}

export function hashToken(value, env = process.env) {
  return createHmac('sha256', getSessionSecret(env)).update(String(value)).digest('hex');
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('hex');
}

export function generateOrderCode() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = randomBytes(4).toString('hex').toUpperCase();
  return `RF-${datePart}-${randPart}`;
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`;
}

export function hashPasswordSync(password) {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${digest}`;
}

export function verifyPassword(password, stored) {
  try {
    if (typeof password !== 'string' || typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, expected] = parts;
    if (!salt || !expected) return false;
    const actual = scryptSync(password, salt, 64).toString('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(actual, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function safeEqual(aStr, bStr) {
  if (typeof aStr !== 'string' || typeof bStr !== 'string') return false;
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createCsrfToken(csrfSecret, env = process.env) {
  const nonce = randomBytes(16).toString('hex');
  const sig = createHmac('sha256', getSessionSecret(env))
    .update(`${csrfSecret}:${nonce}`)
    .digest('hex');
  return `${nonce}.${sig}`;
}

export function verifyCsrfToken(token, csrfSecret, env = process.env) {
  if (typeof token !== 'string' || typeof csrfSecret !== 'string' || !csrfSecret) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const nonce = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^[a-f0-9]{32}$/i.test(nonce) || !/^[a-f0-9]{64}$/i.test(sig)) return false;
  const expected = createHmac('sha256', getSessionSecret(env))
    .update(`${csrfSecret}:${nonce}`)
    .digest('hex');
  return safeEqual(sig, expected);
}

export function safeString(value, max = 5000) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

export function normalizeEmail(value) {
  const email = safeString(value, 254).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : '';
}

export function normalizeUtr(value) {
  const cleaned = safeString(value, 64).trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[A-Z0-9]{8,35}$/.test(cleaned)) return '';
  return cleaned;
}

export function parseCookie(header, name) {
  if (!header || typeof header !== 'string') return '';
  const pairs = header.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(pair.slice(idx + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

export function cookieHeader(name, value, { maxAge = 2592000, production = false } = {}) {
  const secure = production ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

export function validateImageDataUrl(dataUrl, maxBytes = 450 * 1024) {
  if (!dataUrl) return '';
  if (typeof dataUrl !== 'string') throw new Error('Invalid photo payload.');
  const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Profile photo must be a valid PNG or JPEG image.');
  }
  const buf = Buffer.from(match[3], 'base64');
  if (buf.length < 16 || buf.length > maxBytes) {
    throw new Error('Profile photo must be under 450 KB.');
  }
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (!isPng && !isJpg) {
    throw new Error('Uploaded file bytes do not match PNG or JPEG format.');
  }
  const mime = isPng ? 'image/png' : 'image/jpeg';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function validateDeliveryUpload(fileName, mimeType, base64Data, maxBytes = 2 * 1024 * 1024) {
  const cleanName = safeString(fileName, 140).replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  if (!cleanName) throw new Error('File name is required.');
  if (typeof base64Data !== 'string' || !base64Data) throw new Error('File content is required.');
  const stripped = base64Data.includes(',') ? base64Data.split(',').pop() : base64Data;
  const buf = Buffer.from(stripped, 'base64');
  if (buf.length === 0 || buf.length > maxBytes) {
    throw new Error('Delivery file must be between 1 byte and 2 MB.');
  }
  const ext = cleanName.split('.').pop()?.toLowerCase() || '';
  const allowed = {
    pdf: { mime: 'application/pdf', check: b => b.subarray(0, 4).toString('ascii') === '%PDF' },
    png: { mime: 'image/png', check: b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
    jpg: { mime: 'image/jpeg', check: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    jpeg: { mime: 'image/jpeg', check: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', check: b => b[0] === 0x50 && b[1] === 0x4b },
    txt: { mime: 'text/plain; charset=utf-8', check: b => !b.includes(0x00) }
  };
  const spec = allowed[ext];
  if (!spec || !spec.check(buf)) {
    throw new Error('Allowed delivery files: PDF, DOCX, TXT, PNG, or JPEG with matching content.');
  }
  return {
    fileName: cleanName,
    mimeType: spec.mime,
    fileSize: buf.length,
    fileData: buf.toString('base64')
  };
}

export class RateLimiter {
  constructor() {
    this.buckets = new Map();
  }

  check(key, maxAttempts, windowMs) {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || now - bucket.start > windowMs) {
      bucket = { start: now, count: 0 };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= maxAttempts;
  }

  cleanup(maxWindowMs = 15 * 60 * 1000) {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.start > maxWindowMs) this.buckets.delete(key);
    }
  }
}
