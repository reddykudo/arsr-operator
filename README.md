# ARSR Operator

Private sandbox console at https://goat.arsr.shop with public source.
A standalone Cloudflare Worker renders HTML after checking a signed Access
assertion and one explicitly configured operator email. By default it reads the public
catalogue and optional public profile only. Enter public usernames only.
Queries can appear in browser history. No private service credentials, bank
records, onboarding actions, payment controls or AWS access are required.

## Manual setup

1. Use Node 24. Run `npm ci` and `npm test`. Tests use ephemeral keys and mocked responses.
2. Configure Cloudflare Access for the entire goat.arsr.shop hostname as a
   self-hosted application. Allow only the designated operator via an identity
   provider with MFA. Do not enable bypass policies.
3. With Wrangler authenticated to the zone owner, use `npx wrangler secret bulk`
   with a protected JSON file outside the repository. Set ACCESS_TEAM (team slug
   only), ACCESS_AUD (application audience) and OPERATOR_EMAIL (exact verified
   address). If the Worker does not exist yet, deploy with routes disabled first
   using a temporary config without routes. Missing settings deny access.
4. Run `npx wrangler deploy` with the checked-in config to bind the custom domain.
   Keep workers.dev and previews disabled. Do not connect automatic builds.
5. Confirm an anonymous browser is challenged, another identity is denied,
   and the approved operator can see the catalogue and look up a known
   public username. Confirm POST is denied and unknown paths return 404
   with an authenticated session. If checks fail remove the domain binding
   and retain Access protection while investigating.

Manual review guidance does not perform or record decisions. Keep using
approved private audited procedures. Never add private keys to this repository.

## Optional contributor management

The default wrangler.jsonc keeps management off. Deploy the contributor
Worker with its named OperatorOrigin entrypoint first. Use the same Cloudflare
account. Require MFA on the whole hostname and keep the exact email policy.
Prepare the private service and reverse proxy before enabling writes.

Use npx wrangler deploy --config wrangler.management.jsonc for the management
version. For dashboard deployments use this as the deploy command. Confirm
the OPERATOR_ORIGIN binding and the three original runtime secrets are present.
Add MANAGER_TO_CONTRIBUTOR_KEY as a runtime secret matching the service and
only then set MANAGEMENT_ENABLED to the literal string true. Remove this flag
to disable immediately. Never put the key in HTML, source or build variables.

Open /contributors to search, add inactive accounts, edit names and categories,
change status or reset credentials. One-time passwords must be handed over
securely. The browser only uses /api/v1/operator and session-bound CSRF tokens.
Responses include success, code, message, data, errors, requestId and timestamp.
Never repeat an ambiguous write without checking the current account first.
