# ResumeForge

ResumeForge is a secure, mobile-responsive resume builder and career platform backed by Neon PostgreSQL, Node.js 22, and pure-JS A4 PDF generation (`pdfkit`).

## Core Features

- **Mandatory Email & Password Authentication**: Separate registration (requires explicit login after signup), scrypt password hashing, `HttpOnly` sessions, CSRF protection, and brute-force rate limiting. No Google Login.
- **16 Distinct Resume Templates**:
  - **6 Free Templates** (preserving all original free templates): ATS Classic, Minimal, Modern, Professional, Student Fresher, Technical Basic.
  - **10 Premium Templates**: Modern Professional, Executive, Elegant, Corporate, Creative, Software Developer, Internship, Academic, Two Column, Premium Elite.
- **Advanced Customisation & Clean A4 PDF Export**: Font family, font/heading sizes, text & accent colors, line/section spacing, A4 margins, section ordering & hiding, custom sections, profile photo upload, JSON backup/restore, isolated print view, and server-side selectable-text A4 PDF rendering.
- **8 Free Rule-Based Career Tools**: Rule-based ATS check (with estimate disclaimer), completeness check, JD keyword match, summary/objective/cover-letter/LinkedIn-headline drafters, and resume writing tips. No paid AI APIs.
- **Manual UPI Payment Verification & Service Fulfilment**: Server-controlled INR pricing (₹0–₹299), static UPI QR checkout (`money/123.jpeg`), UTR submission, atomic duplicate/reuse protection, separate `/admin/login` and `/admin` dashboard with 5-point bank verification confirmation, audit logs, and private PostgreSQL delivery storage.

## Local Setup (Windows PowerShell)

```powershell
cd C:\Users\ADMIN\Downloads\ResumeForge_Website\ResumeForge_Web
Copy-Item .env.example .env
npm install
npm run hash:admin
npm run ci
npm start
```

Open `http://localhost:8080` for the customer site and `http://localhost:8080/admin/login` for the administrator portal.

## Render Deployment

1. Configure `DATABASE_URL` (Neon PostgreSQL), `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `PUBLIC_URL`, and `SUPPORT_EMAIL` in Render.
2. Keep `ENABLE_PAID_SERVICES=false` until you have reviewed legal policies, verified `/admin/login`, and approved publishing the payment QR image.
3. Deploy via Docker (`Dockerfile`) and verify `/health` returns `{"ok":true,"database":"connected"}`.
