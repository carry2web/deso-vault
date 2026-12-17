# DeSo NFT Vault

Scan a DeSo profile for NFTs, inspect ownership history, and back up media locally or to compatible object storage.

## Run locally

Node.js 16 or newer is supported.

```powershell
npm ci
npm run dev
```

The app is also deployed at https://carry2web.github.io/deso-vault/.

## Deploy to a shared host

The frontend is static. Run `npm ci` and `npm run build`, then upload the
contents of `dist/` to the host's document root. To use a separately hosted
Node proxy, build with its origin, for example:

```sh
VITE_PROXY_URL=https://proxy.carry2web.com npm run build
```

The frontend itself does not require a Node process after it has been built.

The proxy allows browser requests only from `deso-vault.carry2web.com` over
HTTP or HTTPS. This origin check is not authentication for non-browser clients;
it also only fetches HTTPS URLs whose exact hostname is listed in the
`PROXY_ALLOWED_HOSTS` environment variable. Provide comma-separated hostnames
without schemes or wildcards (for example, `o3-rc3.akave.xyz`). Add the exact
hosts used by NFT media to support their proxy fallback. Redirects are checked
against the same allowlist.

## Backups

### Local download

Select **Download (local)** and back up an NFT. The media file is downloaded by your browser; no cloud credentials are needed.

### Akave O3

Select **Akave O3** and enter your Akave access key and secret key in the app. The bucket is `deso-nft-backup` and is configured by the app.

### Amazon S3

Create an S3 bucket in `us-east-1`, then select **Amazon S3** and enter the bucket name, access key, and secret key. Use credentials restricted to the bucket and the upload permissions the app needs.

### Google Cloud Storage

Enable interoperability/HMAC keys for your GCS project and bucket. Select **Google Cloud Storage** and enter the bucket name and its HMAC access key and secret key. Do not paste a service-account JSON key into either field.

Example values below are placeholders only:

```text
Access key: YOUR_ACCESS_KEY
Secret key: YOUR_SECRET_KEY
Bucket: your-bucket-name
```

The app uses these values in your browser to sign uploads; it does not save them. Reloading the page clears them. The app is client-side, so use dedicated, least-privilege storage credentials. Never commit real keys to source code, `.env` files, README examples, screenshots, or frontend build variables such as `VITE_*`; frontend build variables are public in the deployed JavaScript. If a key is exposed, revoke or rotate it.

The GitHub Pages deployment builds on pushes to `main`. It hosts the static frontend only; it does not run the optional Node proxy in `proxy/`.
