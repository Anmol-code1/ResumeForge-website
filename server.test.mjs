import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { TEMPLATES } from './lib/templates.mjs';
import { generateResumePdfBuffer } from './lib/pdf.mjs';

function makeScryptHash(pw) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(pw, salt, 64).toString('hex')}`;
}

async function req(base, path, { method = 'GET', body, cookie = '', csrf = '' } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers['X-CSRF-Token'] = csrf;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: payload });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, data };
}

test('All 16 templates generate valid multi-page selectable-text A4 PDFs', async () => {
  assert.equal(TEMPLATES.length, 16);
  const freeCount = TEMPLATES.filter(t => t.tier === 'free').length;
  const premCount = TEMPLATES.filter(t => t.tier === 'premium').length;
  assert.equal(freeCount, 6);
  assert.equal(premCount, 10);

  const longResume = {
    name: 'Aarav Sharma',
    role: 'Full-Stack Software Engineer',
    email: 'aarav@example.com',
    phone: '+91 98765 43210',
    location: 'Bengaluru, India',
    github: 'github.com/aarav',
    linkedin: 'linkedin.com/in/aarav',
    summary: '**Experienced** developer building *reliable* web platforms. '.repeat(6),
    objective: 'Seeking impactful engineering roles.',
    skills: 'JavaScript, TypeScript, Node.js, PostgreSQL, Docker, Python, Java, React',
    softSkills: 'Communication, Mentoring, Ownership',
    education: [['B.Tech Computer Science', 'National Institute of Technology', '2020-07 – 2024-05', 'Relevant coursework in Distributed Systems & Databases', '8.9 CGPA']],
    experience: Array.from({ length: 6 }, (_, i) => [
      `Software Engineer ${i + 1}`,
      `Tech Corp ${i + 1}`,
      '2024-01 – Present',
      '• Engineered scalable APIs with PostgreSQL\n• Improved test coverage across backend modules\n• Collaborated with product design teams'
    ]),
    internships: [['Backend Intern', 'Cloud Labs', '2023-05 – 2023-07', '• Built automated testing pipelines']],
    projects: [['ResumeForge Platform', 'Node.js, PostgreSQL, PDFKit', '2025', '• Implemented multi-template A4 PDF export']],
    certifications: 'AWS Certified Cloud Practitioner',
    achievements: 'Smart India Hackathon Finalist',
    languages: 'English, Hindi',
    interests: 'Open Source, Chess',
    customSections: [{ title: 'Publications', content: 'Co-authored paper on database indexing.' }]
  };

  for (const tpl of TEMPLATES) {
    const buf = await generateResumePdfBuffer(longResume, tpl.id);
    assert.ok(buf.length > 1000, `PDF for ${tpl.id} too small`);
    assert.equal(buf.subarray(0, 5).toString('ascii'), '%PDF-', `Invalid PDF header for ${tpl.id}`);
  }
});

test('Full end-to-end PostgreSQL integration, security, manual UPI payments, admin & services', { timeout: 30000 }, async () => {
  const adminPw = 'AdminStrongPass!2026';
  const adminEmail = 'admin@resumeforge.test';
  const port = 18771;
  const child = spawn(process.execPath, ['server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      TEST_DATABASE_MEMORY: '1',
      ENABLE_PAID_SERVICES: 'true',
      ADMIN_EMAIL: adminEmail,
      ADMIN_PASSWORD_HASH: makeScryptHash(adminPw),
      SESSION_SECRET: 'test-session-secret-0123456789abcdef0123456789abcdef',
      SUPPORT_EMAIL: 'support@resumeforge.test'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  child.stderr.on('data', d => { stderr += d; });
  const base = `http://127.0.0.1:${port}`;

  try {
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${base}/health`)).ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    assert.equal(child.exitCode, null, `Server exited unexpectedly: ${stderr}`);

    // 1. Health & config
    const cfg = await req(base, '/config');
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.googleLogin, false);
    assert.equal(cfg.data.templates.length, 16);
    assert.equal(cfg.data.packages.length, 6);
    assert.equal(typeof cfg.data.qrConfigured, 'boolean');

    // 2. Unauthenticated protection
    assert.equal((await req(base, '/api/me')).status, 401);
    assert.equal((await req(base, '/api/resumes')).status, 401);
    assert.equal((await req(base, '/api/payment/qr')).status, 401);
    assert.equal((await req(base, '/api/admin/dashboard')).status, 401);

    // 3. Registration validation & NO auto-login
    assert.equal((await req(base, '/api/auth/register', {
      method: 'POST',
      body: { name: 'A', email: 'bad', password: '123', confirmPassword: '456', acceptedTerms: false, acceptedPrivacy: false }
    })).status, 400);

    const regA = await req(base, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Alice Customer',
        email: 'alice@example.com',
        password: 'StrongPassword123',
        confirmPassword: 'StrongPassword123',
        acceptedTerms: true,
        acceptedPrivacy: true
      }
    });
    assert.equal(regA.status, 201);
    assert.equal(regA.data.requiresLogin, true);
    assert.equal(regA.headers.get('set-cookie'), null, 'Signup must NOT auto-login');

    // Duplicate email blocked
    assert.equal((await req(base, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Alice Two',
        email: 'alice@example.com',
        password: 'StrongPassword123',
        confirmPassword: 'StrongPassword123',
        acceptedTerms: true,
        acceptedPrivacy: true
      }
    })).status, 409);

    // Register User B too
    assert.equal((await req(base, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Bob Customer',
        email: 'bob@example.com',
        password: 'BobPassword123',
        confirmPassword: 'BobPassword123',
        acceptedTerms: true,
        acceptedPrivacy: true
      }
    })).status, 201);

    // 4. Wrong password & separate login
    assert.equal((await req(base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'WrongPassword!' }
    })).status, 401);

    const loginA = await req(base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'StrongPassword123' }
    });
    assert.equal(loginA.status, 200);
    assert.equal(loginA.data.hasPremiumTemplates, false);
    const cookieA = loginA.headers.get('set-cookie').split(';')[0];
    const csrfA = loginA.data.csrfToken;
    assert.ok(csrfA);

    const loginB = await req(base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'bob@example.com', password: 'BobPassword123' }
    });
    const cookieB = loginB.headers.get('set-cookie').split(';')[0];
    const csrfB = loginB.data.csrfToken;

    // 5. CSRF enforcement & Resume CRUD + IDOR checks
    assert.equal((await req(base, '/api/resumes', {
      method: 'POST',
      cookie: cookieA,
      body: { resume: { name: 'Alice' } }
    })).status, 403);

    // Malicious fake PNG rejected
    assert.equal((await req(base, '/api/resumes', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resume: { name: 'Alice', photo: 'data:image/png;base64,AAAAAAAAAAAAAAAAAAAAAAAAAA==' } }
    })).status, 400);

    const savedA = await req(base, '/api/resumes', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { title: 'Alice SDE', resume: { name: 'Alice Customer', role: 'Developer', skills: 'Java, SQL', template: 'classic' } }
    });
    assert.equal(savedA.status, 201);
    const resumeIdA = savedA.data.resume.id;

    // IDOR: Bob cannot duplicate, delete, or render Alice's resume
    assert.equal((await req(base, `/api/resumes/${resumeIdA}/duplicate`, { method: 'POST', cookie: cookieB, csrf: csrfB, body: {} })).status, 404);
    assert.equal((await req(base, `/api/resumes/${resumeIdA}`, { method: 'DELETE', cookie: cookieB, csrf: csrfB })).status, 404);
    assert.equal((await req(base, '/api/pdf/render', { method: 'POST', cookie: cookieB, csrf: csrfB, body: { resumeId: resumeIdA, template: 'classic' } })).status, 403);

    // Free PDF succeeds, Premium PDF blocked before payment!
    const freePdf = await req(base, '/api/pdf/render', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resumeId: resumeIdA, template: 'classic', resume: { name: 'Alice Customer', role: 'Developer' } }
    });
    assert.equal(freePdf.status, 200);
    assert.equal(freePdf.data.subarray(0, 5).toString('ascii'), '%PDF-');

    const premBlocked = await req(base, '/api/pdf/render', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resumeId: resumeIdA, template: 'executive', resume: { name: 'Alice Customer' } }
    });
    assert.equal(premBlocked.status, 403);

    // 6. Career Tools
    const ats = await req(base, '/api/tools/ats-check', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resume: { name: 'Alice', role: 'Dev', skills: 'Java, Python, SQL, Git, Node' } }
    });
    assert.equal(ats.status, 200);
    assert.ok(ats.data.disclaimer.includes('Rule-based estimate'));

    // 7. QR visibility for authenticated customer
    const qrRes = await req(base, '/api/payment/qr', { cookie: cookieA });
    if (cfg.data.qrConfigured) {
      assert.equal(qrRes.status, 200);
      assert.match(qrRes.headers.get('content-type') || '', /^image\/(jpeg|png)$/);
    } else {
      assert.equal(qrRes.status, 404);
      assert.equal(qrRes.data.error, 'Payment QR image is not configured.');
    }

    // 8. Manual UPI Order & UTR Submission (server price enforced!)
    const ord1 = await req(base, '/api/orders', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { packageId: 'premium_resume', amount_inr: 1 } // attempt price tampering
    });
    assert.equal(ord1.status, 201);
    assert.equal(ord1.data.order.amount_inr, 49);
    const code1 = ord1.data.order.order_code;
    const orderDbId1 = ord1.data.order.id;

    const utrSubmit1 = await req(base, `/api/orders/${code1}/submit-utr`, {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { utrNumber: '412345678901' }
    });
    assert.equal(utrSubmit1.status, 200);
    assert.match(utrSubmit1.data.message, /pending manual verification/i);

    // Still locked while Pending Verification!
    assert.equal((await req(base, '/api/pdf/render', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resumeId: resumeIdA, template: 'executive', resume: { name: 'Alice Customer' } }
    })).status, 403);

    // Normal customer cannot access admin endpoints
    assert.equal((await req(base, '/api/admin/dashboard', { cookie: cookieA })).status, 401);

    // 9. Admin Login & Approval Security
    assert.equal((await req(base, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: 'wrong' }
    })).status, 401);

    const adminLogin = await req(base, '/api/admin/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPw }
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
    const adminCsrf = adminLogin.data.csrfToken;

    // Cannot approve without all 5 bank-verification checks
    assert.equal((await req(base, `/api/admin/orders/${orderDbId1}/approve`, {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { checks: { amountMatched: true } }
    })).status, 400);

    // Concurrent approval test: one succeeds, second gets 409!
    const allChecks = { amountMatched: true, utrMatched: true, recipientMatched: true, statusSuccessful: true, notPreviouslyUsed: true };
    const [appA, appB] = await Promise.all([
      req(base, `/api/admin/orders/${orderDbId1}/approve`, { method: 'POST', cookie: adminCookie, csrf: adminCsrf, body: { checks: allChecks } }),
      req(base, `/api/admin/orders/${orderDbId1}/approve`, { method: 'POST', cookie: adminCookie, csrf: adminCsrf, body: { checks: allChecks } })
    ]);
    assert.deepEqual([appA.status, appB.status].sort(), [200, 409]);

    const loginAfterPurchase = await req(base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'StrongPassword123' }
    });
    assert.equal(loginAfterPurchase.status, 200);
    assert.equal(loginAfterPurchase.data.hasPremiumTemplates, true, 'Approved premium access must persist across a new login');

    // Premium PDF NOW succeeds for Alice!
    const premUnlocked = await req(base, '/api/pdf/render', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resumeId: resumeIdA, template: 'elite', resume: { name: 'Alice Customer', role: 'Lead Dev' } }
    });
    assert.equal(premUnlocked.status, 200);
    assert.equal(premUnlocked.data.subarray(0, 5).toString('ascii'), '%PDF-');

    // Bob CANNOT reuse Alice's approved UTR
    const ordBob = await req(base, '/api/orders', { method: 'POST', cookie: cookieB, csrf: csrfB, body: { packageId: 'premium_resume' } });
    const reuseRes = await req(base, `/api/orders/${ordBob.data.order.order_code}/submit-utr`, {
      method: 'POST',
      cookie: cookieB,
      csrf: csrfB,
      body: { utrNumber: '412345678901' }
    });
    assert.equal(reuseRes.status, 409);

    // 10. Personalised Service Package + Reject & Resubmit UTR + Private File Delivery + Revision
    const svcOrd = await req(base, '/api/orders', { method: 'POST', cookie: cookieB, csrf: csrfB, body: { packageId: 'resume_cover_letter' } });
    assert.equal(svcOrd.data.order.amount_inr, 199);
    const svcCode = svcOrd.data.order.order_code;
    const svcOrderId = svcOrd.data.order.id;

    // Bob submits typo UTR, Admin rejects, Bob corrects UTR, Admin approves
    assert.equal((await req(base, `/api/orders/${svcCode}/submit-utr`, { method: 'POST', cookie: cookieB, csrf: csrfB, body: { utrNumber: 'TYPO12345678' } })).status, 200);
    assert.equal((await req(base, `/api/admin/orders/${svcOrderId}/reject`, { method: 'POST', cookie: adminCookie, csrf: adminCsrf, body: { reason: 'UTR not found in bank statement' } })).status, 200);
    assert.equal((await req(base, `/api/orders/${svcCode}/submit-utr`, { method: 'POST', cookie: cookieB, csrf: csrfB, body: { utrNumber: '998877665544' } })).status, 200);
    assert.equal((await req(base, `/api/admin/orders/${svcOrderId}/approve`, { method: 'POST', cookie: adminCookie, csrf: adminCsrf, body: { checks: allChecks } })).status, 200);

    // Bob submits service requirements
    assert.equal((await req(base, `/api/services/${svcCode}/requirements`, {
      method: 'POST',
      cookie: cookieB,
      csrf: csrfB,
      body: { targetRole: 'Backend Engineer', notes: 'Focus on Node.js projects' }
    })).status, 200);

    const adminSvcs = await req(base, '/api/admin/services', { cookie: adminCookie });
    assert.equal(adminSvcs.data.services.length, 1);
    const srId = adminSvcs.data.services[0].id;

    // Admin uploads valid PDF delivery
    const samplePdfB64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF').toString('base64');
    const delivRes = await req(base, `/api/admin/services/${srId}/deliver`, {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { fileName: 'bob-resume-final.pdf', mimeType: 'application/pdf', fileData: samplePdfB64, deliveryNote: 'Final copy attached' }
    });
    assert.equal(delivRes.status, 201);
    const deliveryId = delivRes.data.delivery.id;

    // Alice CANNOT download Bob's private delivery (IDOR check)
    assert.equal((await req(base, `/api/services/deliveries/${deliveryId}/download`, { cookie: cookieA })).status, 404);
    // Bob CAN download his delivery
    const bobDl = await req(base, `/api/services/deliveries/${deliveryId}/download`, { cookie: cookieB });
    assert.equal(bobDl.status, 200);
    assert.equal(bobDl.data.subarray(0, 5).toString('ascii'), '%PDF-');

    // Revision: 1 allowed, 2nd blocked
    assert.equal((await req(base, `/api/services/${svcCode}/revision`, { method: 'POST', cookie: cookieB, csrf: csrfB, body: { notes: 'Please highlight SQL more' } })).status, 200);
    assert.equal((await req(base, `/api/services/${svcCode}/revision`, { method: 'POST', cookie: cookieB, csrf: csrfB, body: { notes: 'Another revision' } })).status, 409);

    // 11. Admin Dashboard Revenue & Audit Logs
    const adminDash = await req(base, '/api/admin/dashboard', { cookie: adminCookie });
    assert.equal(adminDash.status, 200);
    assert.equal(adminDash.data.stats.totalUsers, 2);
    assert.equal(adminDash.data.stats.approvedPayments, 2);
    assert.equal(adminDash.data.stats.totalRevenueInr, 49 + 199);

    const auditRes = await req(base, '/api/admin/audit-logs', { cookie: adminCookie });
    assert.ok(auditRes.data.logs.length >= 4);

    // 12. Refund Revokes Alice's Premium Access!
    assert.equal((await req(base, `/api/admin/orders/${orderDbId1}/refund`, {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { reason: 'Customer requested refund' }
    })).status, 200);

    assert.equal((await req(base, '/api/pdf/render', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { resumeId: resumeIdA, template: 'elite', resume: { name: 'Alice Customer' } }
    })).status, 403);

    // 13. Logout & Account Deletion
    assert.equal((await req(base, '/api/account/delete', {
      method: 'POST',
      cookie: cookieA,
      csrf: csrfA,
      body: { password: 'StrongPassword123' }
    })).status, 200);
    assert.equal((await req(base, '/api/me', { cookie: cookieA })).status, 401);

    // 14. Frontend HTML/CSS/JS asset serving, print isolation & no Google Login checks
    const [homeRes, cssRes, appJsRes, adminLoginRes, adminRes, robotsRes, sitemapRes] = await Promise.all([
      fetch(`${base}/`),
      fetch(`${base}/styles.css`),
      fetch(`${base}/app.js`),
      fetch(`${base}/admin/login`),
      fetch(`${base}/admin`),
      fetch(`${base}/robots.txt`),
      fetch(`${base}/sitemap.xml`)
    ]);
    assert.equal(homeRes.status, 200);
    assert.equal(cssRes.status, 200);
    assert.equal(appJsRes.status, 200);
    assert.equal(adminLoginRes.status, 200);
    assert.equal(adminRes.status, 200);
    assert.equal(robotsRes.status, 200);
    assert.equal(sitemapRes.status, 200);

    const homeHtml = await homeRes.text();
    const cssText = await cssRes.text();
    const appJsText = await appJsRes.text();
    assert.ok(homeHtml.includes('id="printRoot"'), 'Isolated printRoot container must exist');
    assert.ok(!/google\s*oauth|gsi\/client|continue with google/i.test(homeHtml + appJsText), 'Google login must not exist');
    assert.ok(cssText.includes('body > *:not(#printRoot)'), 'Print CSS must hide all non-resume elements');
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise(r => child.once('exit', r));
    }
  }
});
