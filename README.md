# DeSo NFT Vault

Scan a DeSo profile for NFTs, inspect ownership history, and back up media locally or to compatible object storage.

## Run locally

```powershell
npm ci
npm run dev
```

The app is also deployed at https://carry2web.github.io/deso-vault/.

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
