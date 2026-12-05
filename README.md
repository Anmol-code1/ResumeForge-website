# ResumeForge

ResumeForge is a mobile-responsive resume builder with live preview, three free templates, PDF export, JSON backup/restore, optional accounts, SQLite persistence, Razorpay purchases and OpenAI summary assistance.

## Free features

- Resume editing and real-time preview
- ATS Classic, Modern and Minimal templates
- Browser PDF export with selectable text
- Automatic browser saving
- Account-backed resume storage
- JSON backup and restore

## Paid feature

The optional AI summary package costs INR 49 and provides 10 successful server-counted AI requests. There is no subscription.

## Requirements

- Node.js 22 or newer
- Razorpay test/live account
- OpenAI API account
- A persistent volume when deploying to a hosted service

Do not commit `.env`, SQLite files, API keys or payment secrets.

## Windows setup

```powershell
cd C:\Users\ADMIN\Downloads\ResumeForge_Website\ResumeForge_Web
Copy-Item .env.example .env
npm install
npm test
npm start
```

Open `http://localhost:8080`.

Configure `.env` using the secret values described in `.env.example`. Generate a session secret:

```powershell
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

To generate an admin password hash, use the same scrypt format:

```powershell
node -e "const {randomBytes,scryptSync}=require('crypto');const s=randomBytes(16).toString('hex');console.log('scrypt$'+s+'$'+scryptSync('YOUR_STRONG_PASSWORD',s,64).toString('hex'))"
```

Put the resulting value in `ADMIN_PASSWORD_HASH`; put the login email in `ADMIN_EMAIL`.

## Tests

```powershell
npm run ci
npm test
```

The backend test uses a mock payment and AI provider and never calls Razorpay or OpenAI. Real payment and live AI behavior require valid external credentials.

## Render deployment

1. Push the project to GitHub.
2. Create a new Render Web Service from the repository.
3. Choose Docker.
4. Add a 1 GB persistent disk mounted at `/app/data`.
5. Set `DATA_FILE=/app/data/resumeforge.sqlite`.
6. Configure all secrets from `render.yaml` in Render's environment settings.
7. Set `PUBLIC_URL` to the final HTTPS URL.
8. Deploy and verify `/health`.

The included configuration allows one application service and one persistent volume for the simplest deployment.

## Razorpay setup

1. Create a Razorpay account and activate the account for production after test validation.
2. Open Razorpay Dashboard > Accounts & Settings > API Keys.
3. Copy the Key ID to `RAZORPAY_KEY_ID` and Key Secret to `RAZORPAY_KEY_SECRET`.
4. Create a webhook at `https://YOUR_DOMAIN/webhook`.
5. Subscribe to payment and refund events.
6. Copy the webhook signing secret to `RAZORPAY_WEBHOOK_SECRET`.
7. Test in Razorpay test mode before switching to live mode.

## OpenAI setup

1. Create or sign in to an OpenAI API account.
2. Create an API key.
3. Configure it only in the server secret manager as `OPENAI_API_KEY`.
4. Set `OPENAI_MODEL` to an approved model, such as `gpt-4o-mini`.

## Docker

```powershell
docker build -t resumeforge .
docker run --rm -p 8080:8080 `
  -v resumeforge-data:/app/data `
  --env-file .env `
  resumeforge
```

## Production notes

- SQLite is suitable for a single application instance with a persistent mounted volume.
- For horizontal scaling, migrate purchase, user and resume records to PostgreSQL or MongoDB.
- Configure real DNS and HTTPS through the hosting provider.
- Test live payment, refunds and webhook delivery before launching.
- Do not expose support or recovery codes in public logs.
