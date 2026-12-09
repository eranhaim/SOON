# SOON end-to-end tests (Playwright)

Runs the real app against a throw-away Postgres (Docker) and a local API + web export.

```sh
cd e2e && npm install && npx playwright install chromium
npm test                 # or from the repo root: npm run e2e
E2E_REBUILD=1 npm test   # rebuild the web export after app changes
E2E_AI=1 npm test        # also run the AI contract edit (uses the Anthropic key, costs money)
```

Specs: onboarding (couple + vendor), paid ranking, chat + match call + meetings, contracts (template → send → drawn signature), reviews.
