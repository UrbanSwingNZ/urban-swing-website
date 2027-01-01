# Local UI testing

This runs Firebase Auth, Firestore, Functions, and Hosting emulators with the
`demo-urban-swing-test` project. It does not use or deploy to the separate
`urban-swing-website-test-2026` cloud project. Data is disposable: stopping the
emulators deletes it, so seed it again after restarting.

**Port 5500 is an exception:** `127.0.0.1:5500` and `localhost:5500` use the
live Firebase project, live Functions, and live Stripe keys. Emails, changes,
and payments made there are real. A red banner identifies this mode.

Use only the URLs below and check for the yellow **LOCAL TEST MODE** banner.
This is not a complete network sandbox: external scripts and links may still
load, and Stripe test payments contact Stripe. Do not use the Spotify/playlist
features, real student details, real passwords, or real payment cards here.

## Start the emulators

From the repository root in PowerShell, first ensure that the ignored
`functions\.secret.local` file exists. If it does not, create it with:

```powershell
@(
  'EMAIL_APP_PASSWORD=unused-local-emulator'
  'STRIPE_SECRET_KEY=sk_test_placeholder_for_analysis'
) | Set-Content functions\.secret.local
```

Do not overwrite an existing file. The email value is a placeholder: Functions
log emails to the terminal instead of sending them. The Stripe placeholder
does not enable payments.

Start the emulators in that PowerShell window:

```powershell
firebase emulators:start --project demo-urban-swing-test --config firebase.local.json --only auth,firestore,functions,hosting
```

Wait until they are ready, then open a second PowerShell window in the
repository root and seed the local fixtures:

```powershell
$env:GCLOUD_PROJECT = 'demo-urban-swing-test'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
node functions\seed-local.js
```

Run the seed once per emulator session. It refuses to run unless the project
and both emulator addresses match the local demo configuration.

- Student portal: http://127.0.0.1:5607/student-portal/
- Admin: http://127.0.0.1:5607/admin/
- Emulator UI: http://127.0.0.1:4000/

The local student login is `student@urban-swing.test`; the local admin login
uses `dance@urbanswing.co.nz` because some admin features check that specific
address. Both use the **emulator-only** password `LocalTestOnly123!`. This does
not change the real admin account. Never use that password on the live site.
The fixture `unlinked@urban-swing.test` is an existing student without a portal
account. There are also dummy prices and a future workshop.

Verification and password-reset links are printed by the Auth emulator in the
first terminal; no email is delivered. Notification emails are logged there
as `LOCAL TEST EMAIL (not sent)`. Press Ctrl+C in the first terminal to stop.

## Branded account-action page

The local page at http://127.0.0.1:5607/student-portal/account-action/ handles
email verification, verified email changes, password reset and email recovery.
To try it with an Auth
emulator link, replace the link's address before the `?` with that local page
address, keeping the query string unchanged. Treat action links as private.

For example, choose **I'm an existing student** in the local student portal
and set up an account for `unlinked@urban-swing.test`. Copy its verification
link from the Auth emulator terminal and open it using the local page address
as described above. To test password reset, request a reset from the portal
and use the printed link in the same way.

To test an email change, sign in as the local student, change the email in the
profile and enter the current password. Open the printed `verifyAndChangeEmail`
link on the local action page, confirm the change, then sign in with the new
address. The student and user records synchronize on sign-in. A linked student
must change their own email; staff can still edit an unlinked student's email.

The emulator did not generate a recovery email after a verified email change.
Recovery tests can exercise an emulator-generated recovery link after a direct
Admin SDK email update, but this does not establish what production sends.
Existing mismatches, duplicate records and unmatched transitions fail closed
and require investigation rather than automatic overwriting.

Firebase uses one custom action URL across its account email templates. This
page handles `verifyEmail`, `verifyAndChangeEmail`, `resetPassword` and
`recoverEmail`; other actions remain unsupported. The updated page, Functions
and Firestore rules must be reviewed and deployed together before the new flow
can be used in production. Do not deploy or change live settings without
authorization.

## Enable Stripe test payments

1. In the Stripe Dashboard, select the correct Urban Swing account and switch
   to **Test mode** (or **Sandboxes**, depending on the Dashboard). Open
   **Developers > API keys** in that test environment.
2. The app already contains a test publishable key. Check that it matches the
   test publishable key for this Stripe account; if it differs, update the
   local `pk_test_` value in `config\stripe-config.js` before testing.
3. Privately edit `functions\.secret.local`: replace only the placeholder
   `STRIPE_SECRET_KEY` value with the matching `sk_test_` secret key. Keep the
   email placeholder line. Never paste the secret into chat or commit the file.
4. Restart the emulators and seed again. The Functions emulator rejects
   non-test Stripe secret keys.
5. Use Stripe's test card `4242 4242 4242 4242`, any future expiry and any
   three-digit CVC. Test payments appear in Stripe's test environment, not
   live payments. Payment flows still need to be verified with the test key.
