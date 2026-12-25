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

## Optional sandbox bank reviews

After enabling management and enforcing MFA, deploy the matching Contributor
Service, private proxy and contributor Worker first. Set OPERATOR_TO_CONTRIBUTOR_KEY
as a distinct runtime secret matching the bank reviewer credential on the service.
Set BANK_REVIEW_ENABLED=true last. Removing this flag disables bank review
without disabling onboarding. No secret belongs in the repository.

Open Contributors → Bank reviews (/bank-accounts). Search an exact username
and choose All accounts and history to inspect replacements. Confirm ownership
privately, check the account reference and replacement warning, then enter a
reason without personal or banking details. Verify only keeps an account inactive.
Unblocking requires a separate activation. Refresh after a conflict or uncertain
response before deciding again. No transfer or external verification is performed.

## Optional item and commission management

Enable management, then deploy Order pricing V6, updated Order Service,
operator.inc and the arsr-contributor binding before this Worker. Use
wrangler.management.jsonc. Add OPERATOR_TO_ORDER_KEY as a dedicated runtime
secret matching Order, separate from contributor and bank credentials. Set
PRICING_ENABLED=true last. Remove this flag to disable both pricing features.

Open Contributors → Items and commission (/pricing). Edit whole-rupee items
and availability or change the global commission (0–20%, two decimal places).
Rates apply immediately to new orders. Confirm every change and provide a
non-sensitive reason. Check current data before retrying an uncertain save.

## Read-only transaction investigation

The overview links to /transactions when management is enabled and
INVESTIGATIONS_ENABLED=true. Deploy the Order and Payment read endpoints,
private NGINX routes and updated contributor Worker first. Use separate
INVESTIGATION_TO_ORDER_KEY and INVESTIGATION_TO_PAYMENT_KEY runtime secrets
matching their respective services. Disable the flag to hide the page and
deny both routes. Keep MFA on the full hostname.

Search by order reference, contributor UUID or status. Select a result to
compare the order snapshot with stored payment and delivery evidence.
Refresh before investigating differences. The two services can update at
different times. No payment action is available on this screen.

## Redeployment

Wrangler preserves dashboard variables with `keep_vars`. Keep secrets in Worker secrets. Explicit configuration values still take precedence. Verify bindings and enabled features after publishing.
