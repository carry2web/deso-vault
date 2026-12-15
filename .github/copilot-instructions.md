# DeSo Vault Copilot instructions

## Build, lint, and preview

This is a single-page React 19 + Vite application. The package-lock pins dependencies.

```powershell
npm ci
npm run dev
npm run build
npm run lint
npm run preview
```

- Development server: Vite default (`http://localhost:5173`, unless the port is occupied).
- Production build output: `dist/`.
- GitHub Pages builds set the Vite base path to `/deso-vault/`; Pages hosts only the static frontend, not the Node proxy.
- `.gitignore` excludes dependencies, build output, and environment files. Never commit provider credentials; the app asks users for storage credentials at runtime.
- The proxy is separate and is not started by `npm run dev`; for full CORS-proxy behavior, run the Docker Compose stack or start `proxy/server.js` on port 3000.
- Docker deployment:

```powershell
docker compose up --build
```

The Compose stack exposes the frontend at `http://localhost:8090`.

- There is currently no test runner or test script in `package.json`, and no test files are present. Add no test command when none exists; if adding tests, add the runner and script first rather than documenting a guessed command.
- Oxlint is the linter. Run `npx oxlint src proxy/server.js vite.config.js` for the repository source (this avoids dependency-package warnings). `npm run lint` is the whole-project script, but in this install it currently also traverses `node_modules`.

## Architecture

- `src/main.jsx` is the only React entry point. It mounts `src/App.jsx` under `StrictMode`.
- `src/App.jsx` is intentionally the application monolith: API helpers, browser-native SigV4 signing, React state, the backup flow, and the Akave stored-object view all live in this file.
- External services are direct constants in `src/App.jsx`:
  - DeSo GraphQL at `DESO_GRAPHQL`
  - DeSo Identity at `DESO_IDENTITY`
  - DeSo node at `DESO_NODE`
  - Akave O3 at `AKAVE_ENDPOINT`
- NFT discovery uses a paginated GraphQL query in `scanUserPosts()`. It reads media URLs from `imageUrls` and `videoUrls`, filters NFT posts, and updates progressively as each page arrives.
- The NFT detail overlay uses each GraphQL post's `timestamp` for post creation time, DeSo `/api/v0/get-nft-entries-for-nft-post` for current per-serial ownership, and GraphQL `transactions` filtered by `txnMeta.NFTPostHash` for mint/transfer history. Transaction types 15, 17, 19, and 20 represent NFT mint, accepted bid, transfer offer, and accepted transfer; accepted bids include `BidAmountNanos`. Each profile identity view shows a copyable public key alongside the account picture and username; fetch profile data from GraphQL `accounts` when NFT state entries only provide public keys. GraphQL can return profile pictures as `\x`-prefixed UTF-8 hex; decode this to the actual data URL before rendering and fall back to initials if an image fails to load. Transaction hash links in the history use the DeSo Explorer route `/txn/{transactionHash}`.
- The selected account's profile identity is also shown in the scan toolbar; profile lookup failures are displayed alongside the fallback identity.
- Username lookup uses the same DeSo GraphQL endpoint with a case-insensitive `accounts` username filter, then uses the returned `publicKey` for the existing scan flow. It accepts a leading `@`.
- DeSo Identity login is browser-popup based. The app validates `message.origin === DESO_IDENTITY`, handles the required `initialize` handshake, and reads the public key from the `login` message.
- The upload path has one shared AWS SigV4 implementation, `uploadFileS3()`, backed by `crypto.subtle`. It supports:
  - Akave O3 with path-style addressing
  - Amazon S3
  - Google Cloud Storage's S3-compatible endpoint
- `fetchWithProxyFallback()` attempts a direct request first and falls back to same-origin `/proxy?url=...`.
- `proxy/server.js` is a dependency-free Node HTTP server using built-in `http`, `https`, and `URL` modules. In Docker Compose, nginx forwards `/proxy` to the internal `proxy:3000` service.
- `nginx.conf` serves the Vite `dist` directory and provides SPA fallback. Static `/assets/` files are immutable and browser cached; nginx has no application API routing beyond the proxy location.

## Repository conventions

- Preserve the monolithic organization of `src/App.jsx` unless a feature makes that maintainable boundary genuinely insufficient. If splitting code, keep API/provider helpers separate from React view components and preserve the existing provider-neutral upload shape.
- `src/App.jsx` uses inline styles and a local `GLOBAL_CSS` template string; it does not rely on `src/App.css` or `src/index.css` for the main application UI. Leave template-era CSS and assets alone unless the task explicitly changes them.
- Use the existing React 19 hooks pattern: local `useState`, `useCallback` for async state-changing actions, and `useEffect` for initial stored-view loading. Do not introduce a global state or routing dependency without an explicit requirement.
- Keep provider credentials in component state only. Access and secret keys must not be hardcoded or written to local/session storage, logs, query strings, or proxy requests.
- Local browser downloads are recorded separately from provider credentials in `localStorage` under `deso-vault-local-downloads`. Records include the public key and media ID (`postHash + newline + media URL`) and must be filtered by the active public key.
- The S3/Akave object key convention is `${publicKey}/${filename}`, where `filename` is `${postHash}-${originalMediaFilename}`. Preserve this layout for consistency with stored-object listings.
- `fetchWithProxyFallback()` is for media or bucket URLs, not the initial DeSo GraphQL request. Direct-first behavior is intentional.
- In `proxy/server.js`, maintain HTTPS-only upstream validation and the existing short timeout/redirect protections. Do not turn it into an open or general-purpose proxy.
- `StoredView` currently lists Akave XML `<Key>` values rather than rendering or downloading them. Changes to stored-object behavior must preserve this distinction.
- DeSo and storage endpoints are public runtime configuration, but provider credentials and signed payload details are not.
