# Profile gate and sign-in

A fresh browser shows email and password, phone approval and recovery. No profile names appear.
Use the email and password in the QA session, then choose a profile. The picker only lists this household.
Switch profile keeps the device signed in. Sign out removes its access.

## Driving it with Playwright

- Use `signIn(page, url, profiles[0])` from `scripts/lib/qa.ts`. It handles the QA account and the older profile-name flow.
- `node scripts/e2e-account.ts` checks the signed-out screen, a wrong password, phone approval, a PIN and revocation.
- `node scripts/e2e-account-invite.ts` checks the invite on another device, profile management and changing the password.
- Run `node scripts/e2e-pin.ts` last. It sets a PIN, enters it by keyboard and touch, then replays a revoked device token.
- `npm run qa -- up --shared-viewers` keeps the old profile-name fixture for older TV flows.

## Gotchas

- Five wrong passwords lock the account for a while (`failedAttempts`, `lockedUntil`). Don't loop on wrong passwords.
- The session lives in `localStorage` under `krida.session`; a new browser context starts signed out.
- Switch profile keeps `krida.device`. Sign out revokes it and all linked sessions. The next visit requires a password or phone approval.
- On a fresh QA app run `node scripts/e2e-account.ts` to scan a desktop QR, approve on a phone, create a PIN profile,
  switch to one tap and revoke one device or all other devices from the phone. Check Settings → Account after reload.
- Five wrong PINs lock that profile's PIN for 15 minutes (`pinFailedAttempts`, `pinLockedUntil`); the password still
  works. Account password changes preserve the PIN.
