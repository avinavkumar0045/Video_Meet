Production packaging and verification

The supported deployment is one persistent Node service serving the Vite build, Express API and Socket.IO from the same HTTPS origin. `render.yaml` describes this configuration. A checked-in manifest and successful local tests are not evidence of a public deployment. No public service or URL has been verified as part of this change.

**Local development**

Use Node **24.16.0**, npm **11.13.0**, and MongoDB. `.nvmrc` pins Node; `.python-version` pins **3.11.15** for offline training only. Python and the large dataset/checkpoint cache are not needed by the deployed application. The Python pin is not a full transitive ML environment lock.

From the repository root:

```sh
nvm use
npm run setup
cp BACKEND/.env.example BACKEND/.env
```

Copy the example only when creating a new environment file; preserve an existing `.env`. Set `MONGODB_URI` privately. Run `npm run dev` inside `BACKEND` and `FRONTEND` in separate terminals. Vite proxies `/api`, `/socket.io` (including WebSocket upgrades), `/healthz` and `/readyz` to `http://127.0.0.1:8000`. `DEV_BACKEND_URL` can change that target. Both the default frontend and API use the same browser origin.

`npm run setup` installs from the existing frontend/backend lockfiles. The frontend prebuild/predev script packages the installed MediaPipe WASM and downloads the two versioned detector models when missing; SHA-256 checks in `vision-assets.json` must pass. After that build, recognition assets are served locally. Initial setup therefore needs network access; later builds can reuse verified detector files. Generated vision assets and `dist` are ignored by Git and rebuilt on deployment.

**Build and start a single service**

```sh
npm run build
npm start
```

For a local HTTP smoke check, keep `NODE_ENV=development` and allow the exact local origin, such as `http://localhost:8000`, in `CLIENT_URL`. Production must use `NODE_ENV=production` and an HTTPS `CLIENT_URL`. The database must be reachable before startup succeeds. The backend loads `BACKEND/.env` independently of the working directory; hosting environment values take precedence. `PORT` defaults to 8000 and the server binds to `0.0.0.0`.

The build clears and regenerates Vite output. The build and root startup command validate the selected classifier release against `model-release.json`; the built vision runtime and detector files must also match their pinned checksums. To verify the selected classifier against the original local checkpoint files, run:

```sh
node scripts/verify-model-release.mjs --checkpoint
```

This extra check requires the ignored `ML_PIPELINE/best_model_checkpoint/signer_independent/diverse_training/` directory. Cloud builds use the tracked release digests instead of uploading training checkpoints. For a deliberate new model release, run the existing exporter/parity checks, review the metrics, then update `model-release.json` from the approved output and checkpoint. Do not regenerate the selected hashes merely to silence a failed build.

**Render deployment**

Create or update a Render Web Service using this repository's `render.yaml`, with one instance. Supply `MONGODB_URI` through Render's secret environment settings and authorize the service's database network access. The Blueprint uses `RENDER_EXTERNAL_URL` as the allowed browser origin when `CLIENT_URL` is not supplied. For a custom domain, set `CLIENT_URL` to the exact HTTPS origin; multiple trusted origins may be comma-separated, without paths or trailing slashes. Keep `VITE_BACKEND_URL` unset for this architecture.

The manifest defines `npm run setup && npm run build`, `npm start`, `/readyz`, and the pinned Node version. It does not create a database, custom domain, TURN server or SFU. Review hosting plan/cost in the provider before creating resources. Run one instance because room state and live session revocation are currently process-local; horizontal scaling is recommendation 10 and requires more than a load balancer.

`TRUST_PROXY_HOPS=1` is configured for the single trusted ingress topology. Validate the hosting proxy path before changing it: an incorrect hop count can make rate-limit IPs unreliable. Direct local servers should use zero. Never enable unrestricted proxy trust.

**Health, routing and shutdown**

| Endpoint or asset | Behavior |
| --- | --- |
| `GET /healthz` | 200 while the HTTP process is serving requests; does not claim database health |
| `GET /readyz` | 200 only with connected MongoDB and a production index; 503 when disconnected or draining; model/vision integrity is checked by the root startup command |
| `/api/*`, `/socket.io/*` | Reserved; never replaced by SPA HTML |
| `/`, `/home`, `/auth`, `/history`, invitation routes | Serve fresh SPA HTML; refresh and direct navigation work |
| Missing scripts, models or other files | 404, never an HTML fallback |
| Hashed `/assets/*` | Long-lived immutable cache |
| HTML, `/model/*`, `/vision/*` | Revalidated, avoiding stale unversioned classifier files |

SIGTERM/SIGINT marks the service unready, disconnects sockets, closes HTTP and MongoDB, and uses a bounded shutdown deadline. Existing meetings end on a deployment/restart because their state is in memory; invite recovery across restarts is not implemented.

**Verification and limitations**

Run `npm test`, `npm run lint --prefix FRONTEND`, `npm run build`, and `node scripts/verify-model-release.mjs --dist --checkpoint`. Integration tests use temporary loopback servers and mocked database records; they do not prove Atlas connectivity. Health/routing tests include changing readiness, denied origins, missing assets and preserved API behavior. On the actual host, verify HTTPS, health/readiness, registration/login/logout cookies, invitation refresh, two-device media, AI asset loading, disconnect/reconnect and restart behavior.

Production cookies are Secure/HttpOnly/SameSite. An optional `VITE_BACKEND_URL` override is a build-time setting; arbitrary cross-site deployments are not supported by the current SameSite cookie policy. Never place credentials in `VITE_*` variables, commit `.env` files, or expose database URLs in logs.

This release retains the 16-member peer-to-peer room cap and STUN-only media configuration. It does not claim 25-member capacity or reliable traversal of restrictive networks. AI remains isolated-sign recognition; current model quality is documented in `ML_PIPELINE/TRAINING_AND_SCALING_PLAN.md`. See `FRONTEND/AI_PERFORMANCE.md` for performance diagnostics and testing limits.
