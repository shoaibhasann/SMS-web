# Browser tests (Playwright)

These tests open the real app in Chromium and use it like a School Admin would.

## Setup (once)

1. `npm install`
2. `npx playwright install chromium`
3. Create `.env.e2e.local` (gitignored) with a test login:

```
E2E_ADMIN_EMAIL=<demo school admin email>
E2E_ADMIN_PASSWORD=<demo password>
```

Use demo or test accounts only, never a real school's login.

## Run

- `npm run test:e2e` runs every test headless. It starts `npm run dev` if nothing is running on port 3000.
- `npm run test:e2e:ui` opens the Playwright UI to watch each step.
- `npx playwright show-report` opens the HTML report with screenshots, video and trace for failures.
- Set `E2E_BASE_URL` to test a deployed URL instead of the local server.

## Scope

The admin suite is read-only: it opens dialogs and tabs but never saves, because the demo school lives in the shared Supabase project. Library and Transport need an authenticator (MFA) for office staff, so the navigation test only checks that those pages open.
