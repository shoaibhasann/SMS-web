# Browser tests (Playwright)

These tests open the real app in Chromium as a school admin, teacher, principal, accountant, receptionist, guardian or student.

## Setup (once)

1. `npm install`
2. `npx playwright install chromium`
3. Create `.env.e2e.local` (gitignored) with the test logins you want to run.

```
E2E_ADMIN_EMAIL=<demo school admin email>
E2E_ADMIN_PASSWORD=<demo school admin password>
E2E_TEACHER_EMAIL=<demo teacher email>
E2E_PRINCIPAL_EMAIL=<demo principal email>
E2E_ACCOUNTANT_EMAIL=<demo accountant email>
E2E_RECEPTION_EMAIL=<demo reception email>
E2E_PARENT_EMAIL=<demo parent email>
E2E_STUDENT_EMAIL=<demo student email>
E2E_ROLE_PASSWORD=<shared password for all non-admin demo accounts>
```

Use demo or test accounts only, never a real school's login.

## Projects

The `setup` project signs in each configured account and saves its browser storage state in the gitignored `e2e/.auth/` directory. A missing email skips that account's setup and tests.

| Project | Login | Storage state |
| --- | --- | --- |
| `admin` | School admin | `admin.json` |
| `teacher` | Teacher | `teacher.json` |
| `principal` | Principal | `principal.json` |
| `finance` | Accountant | `accountant.json` |
| `reception` | Reception | `reception.json` |
| `guardian` | Parent | `parent.json` |
| `student` | Student | `student.json` |

## Run

- `npm run test:e2e` runs every test headless. It starts `npm run dev` if nothing is running on port 3000.
- `npx playwright test --project=guardian` runs one role's specs and the shared setup project.
- `npm run test:e2e:ui` opens the Playwright UI to watch each step.
- `npx playwright show-report` opens the HTML report with screenshots, video and trace for failures.
- Set `E2E_BASE_URL` to test a deployed URL instead of the local server.

## Scope

The suites are read-only because the demo school lives in the shared Supabase project. They open dialogs, switch tabs and apply filters. The teacher attendance test reloads to discard its draft edit.

Navigation checks cover each role's sidebar modules and uncaught page errors. For the admin's Library and Transport pages and the principal's Library, Transport, Inventory, HR & Payroll, Staff leave and Documents pages, the navigation checks stop at the heading because the demo accounts lack a verified authenticator.
