# SHAKTI AI

Files (all at the top level of the repository):
index.html, server.js, package.json, render.yaml, .gitignore

AI engine: Claude, through the Anthropic API. The key stays on the server (ANTHROPIC_API_KEY) and is never sent to the browser.

## Deploy on Render
1. Upload all files to a GitHub repository (top level, no extra folder).
2. Render: New > Web Service > choose the repository.
3. Runtime: Node | Root Directory: blank | Build Command: yarn install | Start Command: yarn start
4. Environment: add ANTHROPIC_API_KEY = your key from console.anthropic.com (starts with sk-ant-). Add credit under Billing.
5. Deploy, then open /healthz. It must show keyConfigured: true.

Optional: ANTHROPIC_MODEL (default claude-sonnet-5-5), RATE_LIMIT_PER_MIN (default 30).

## Run locally
Node 18+. ANTHROPIC_API_KEY=your_key node server.js, then open http://localhost:3000
