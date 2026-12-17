import { useState, useEffect, useCallback, useRef } from "react";

/* ─────────────────────────────────────────────────────────────
   CONSTANTS
───────────────────────────────────────────────────────────── */
const DESO_NODE     = "https://node.deso.org";
const DESO_GRAPHQL  = "https://graphql-prod.deso.com/graphql";
const DESO_IDENTITY = "https://identity.deso.org";
const AKAVE_ENDPOINT = "https://o3-rc3.akave.xyz";
const AKAVE_BUCKET   = "deso-nft-backup";
const PAGE_SIZE = 50;

// Direct requests are tried first; the proxy can be same-origin or separately hosted.
const PROXY_BASE_URL = (import.meta.env.VITE_PROXY_URL || "").replace(/\/+$/, "");
const CORS_PROXIES = [
  (u) => u, // direct first — skips the proxy hop entirely when CORS is fine
  (u) => `${PROXY_BASE_URL}/proxy?url=${encodeURIComponent(u)}`,
];

const LOCAL_DOWNLOADS_KEY = "deso-vault-local-downloads";

function getMediaId(item) {
  return `${item.postHash}\n${item.url}`;
}

function formatDate(value) {
  const timestamp = typeof value === "string" && !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)
    ? `${value}Z`
    : value;
  const date = new Date(timestamp);
  return value && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "Unavailable";
}

function getSafeHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function isVideoMedia(item) {
  return item.mediaType === "video" || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(item.url);
}

function normalizeProfilePicture(value) {
  if (typeof value !== "string" || !value) return null;
  if (!value.startsWith("\\x")) return value;
  const hexValue = value.slice(2);
  if (!/^(?:[0-9a-f]{2})+$/i.test(hexValue)) return null;
  const bytes = Uint8Array.from(hexValue.match(/.{2}/g), (byte) => Number.parseInt(byte, 16));
  return new TextDecoder().decode(bytes);
}

function normalizeProfile(profile) {
  return profile ? { ...profile, profilePic: normalizeProfilePicture(profile.profilePic) } : profile;
}

function getAffectedPublicKey(transaction, metadata) {
  return transaction.affectedPublicKeys?.nodes?.find((key) => key.metadata === metadata)?.publicKey;
}

function getNftHistoryEvent(transaction, transactions) {
  const serialNumber = transaction.txnMeta?.SerialNumber;
  if (transaction.txnType === 15) {
    return { title: "NFT minted", from: null, to: transaction.publicKey };
  }
  if (transaction.txnType === 17) {
    return {
      title: "Sale completed",
      from: transaction.publicKey,
      to: getAffectedPublicKey(transaction, "NFTBidderPublicKeyBase58Check"),
      priceNanos: transaction.txnMeta?.BidAmountNanos,
    };
  }
  if (transaction.txnType === 19) {
    return {
      title: "Transfer initiated",
      from: transaction.publicKey,
      to: getAffectedPublicKey(transaction, "NFTTransferRecipientPublicKeyBase58Check"),
    };
  }
  if (transaction.txnType === 20) {
    const pendingTransfer = transactions.find((candidate) =>
      candidate.txnType === 19
      && candidate.txnMeta?.SerialNumber === serialNumber
      && candidate.timestamp <= transaction.timestamp
      && getAffectedPublicKey(candidate, "NFTTransferRecipientPublicKeyBase58Check") === transaction.publicKey
    );
    return {
      title: "Transfer accepted",
      from: pendingTransfer?.publicKey,
      to: transaction.publicKey,
    };
  }
  return { title: "NFT activity", from: null, to: null };
}

function formatDeso(nanos) {
  if (nanos === undefined || nanos === null) return "Unavailable";
  return `${(Number(nanos) / 1_000_000_000).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 9,
  })} DESO`;
}

function getLocalDownloads(publicKey) {
  try {
    const records = JSON.parse(localStorage.getItem(LOCAL_DOWNLOADS_KEY) || "[]");
    return Array.isArray(records)
      ? records.filter((record) => record.publicKey === publicKey)
      : [];
  } catch {
    return [];
  }
}

function saveLocalDownload(record) {
  try {
    const records = JSON.parse(localStorage.getItem(LOCAL_DOWNLOADS_KEY) || "[]");
    const existing = Array.isArray(records) ? records : [];
    const next = [
      record,
      ...existing.filter((item) => !(item.publicKey === record.publicKey && item.mediaId === record.mediaId)),
    ];
    localStorage.setItem(LOCAL_DOWNLOADS_KEY, JSON.stringify(next));
  } catch {
    // The browser download still succeeds if storage is unavailable.
  }
}

async function fetchWithProxyFallback(url, opts = {}) {
  let lastErr;
  for (const wrap of CORS_PROXIES) {
    try {
      const res = await fetch(wrap(url), opts);
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("All proxy attempts failed");
}

/* ─────────────────────────────────────────────────────────────
   STYLES
───────────────────────────────────────────────────────────── */
const GLOBAL_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=JetBrains+Mono:wght@300;400;500;700&family=Syne:wght@400;600;700;800&display=swap');
  *,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}
  :root{
    --ink:#0b0e17;--deep:#101526;--panel:#141927;--card:#1a2035;--border:#232b44;
    --muted:#3d4a6b;--dim:#6b7fa3;--text:#c8d4f0;--bright:#eef2ff;
    --teal:#00e5c4;--teal2:#00b89d;--amber:#ffb340;--rose:#ff4d6d;--violet:#7c6af7;
    --radius:12px;
  }
  html,body{min-height:100vh;background:var(--ink);color:var(--text);font-family:'Syne',sans-serif;}
  ::-webkit-scrollbar{width:4px;height:4px;}
  ::-webkit-scrollbar-track{background:var(--deep);}
  ::-webkit-scrollbar-thumb{background:var(--muted);border-radius:2px;}
  @keyframes fadeUp{from{opacity:0;transform:translateY(16px);}to{opacity:1;transform:translateY(0);}}
  @keyframes spin{from{transform:rotate(0deg);}to{transform:rotate(360deg);}}
  button{font-family:inherit;}
`;

/* ─────────────────────────────────────────────────────────────
   AWS SIGV4 (browser-native, no deps)
───────────────────────────────────────────────────────────── */
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

async function sha256(data) {
  const buf = typeof data === "string" ? enc.encode(data) : data;
  return hex(await crypto.subtle.digest("SHA-256", buf));
}
async function hmac(key, msg) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw", typeof key === "string" ? enc.encode(key) : key,
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return crypto.subtle.sign("HMAC", cryptoKey, enc.encode(msg));
}
function amzDate() {
  const d = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: d, dateStamp: d.slice(0, 8) };
}

async function uploadFileS3({ endpoint, region, accessKey, secretKey, bucket, key, file, pathStyle }) {
  const { amzDate: dateFull, dateStamp } = amzDate();
  const host = pathStyle ? new URL(endpoint).host : `${bucket}.${new URL(endpoint).host}`;
  const canonicalUri = pathStyle ? `/${bucket}/${key}` : `/${key}`;
  const url = `https://${host}${canonicalUri}`;

  const bodyBuf = await file.arrayBuffer();
  const payloadHash = await sha256(bodyBuf);

  const headers = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": dateFull,
    "content-type": file.type || "application/octet-stream",
  };
  const sortedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join("");
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalRequest = [
    "PUT", canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256", dateFull, scope, await sha256(canonicalRequest),
  ].join("\n");

  let k = await hmac("AWS4" + secretKey, dateStamp);
  k = await hmac(new Uint8Array(k), region);
  k = await hmac(new Uint8Array(k), "s3");
  k = await hmac(new Uint8Array(k), "aws4_request");
  const signature = hex(await hmac(new Uint8Array(k), stringToSign));

  const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return fetch(url, {
    method: "PUT",
    headers: { ...headers, Authorization: authHeader },
    body: bodyBuf,
  });
}

/* ─────────────────────────────────────────────────────────────
   DESO API
───────────────────────────────────────────────────────────── */
const POSTS_GQL = `
  query Posts($filter: PostFilter, $orderBy: [PostsOrderBy!], $first: Int, $offset: Int, $condition: PostCondition) {
    posts(filter: $filter, orderBy: $orderBy, first: $first, offset: $offset, condition: $condition) {
      nodes { postHash imageUrls videoUrls timestamp poster { publicKey username profilePic } }
    }
  }
`;

const USER_GQL = `
  query UserByUsername($username: String!) {
    accounts(filter: { username: { equalToInsensitive: $username } }, first: 1) {
      nodes { publicKey username }
    }
  }
`;

const NFT_TRANSFERS_GQL = `
  query NftTransfers($metadata: JSON!, $first: Int!, $offset: Int!) {
    transactions(
      filter: {
        and: [
          { txnType: { in: [15, 17, 19, 20] } }
          { txnMeta: { contains: $metadata } }
        ]
      }
      orderBy: [TIMESTAMP_DESC]
      first: $first
      offset: $offset
    ) {
      nodes {
        transactionHash
        txnType
        txnMeta
        timestamp
        publicKey
        account { publicKey username profilePic }
        affectedPublicKeys(first: 10) {
          nodes { publicKey metadata account { publicKey username profilePic } }
        }
      }
    }
  }
`;

const NFT_PROFILES_GQL = `
  query NftProfiles($publicKeys: [String!]!) {
    accounts(filter: { publicKey: { in: $publicKeys } }, first: 100) {
      nodes { publicKey username profilePic }
    }
  }
`;

function buildPostsVars(pubKey, offset) {
  return {
    filter: {
      or: [
        { and: [{ imageUrls: { isNull: false } }, { imageUrls: { notEqualTo: [] } }, { imageUrls: { notEqualTo: [""] } }] },
        { and: [{ videoUrls: { isNull: false } }, { videoUrls: { notEqualTo: [] } }, { videoUrls: { notEqualTo: [""] } }] },
      ],
      posterPublicKey: { equalTo: pubKey },
    },
    orderBy: ["TIMESTAMP_DESC", "POST_HASH_ASC"],
    first: PAGE_SIZE,
    offset,
    condition: { isHidden: false, isNft: true },
  };
}

async function lookupUserByUsername(username) {
  const res = await fetch(DESO_GRAPHQL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: USER_GQL,
      variables: { username: username.trim().replace(/^@/, "") },
      operationName: "UserByUsername",
    }),
  });
  if (!res.ok) throw new Error(`DeSo profile lookup failed (HTTP ${res.status})`);
  const json = await res.json();
  if (json.errors) throw new Error(json.errors[0]?.message || "DeSo profile lookup failed");
  return json?.data?.accounts?.nodes?.[0] || null;
}

async function getNftEntries(postHash, readerPublicKey) {
  const res = await fetch(`${DESO_NODE}/api/v0/get-nft-entries-for-nft-post`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      PostHashHex: postHash,
      ReaderPublicKeyBase58Check: readerPublicKey,
    }),
  });
  if (!res.ok) throw new Error(`NFT ownership lookup failed (HTTP ${res.status})`);
  const json = await res.json();
  if (json.error) throw new Error(json.error);
  return json.NFTEntryResponses || [];
}

async function getNftTransfers(postHash) {
  const postHashBytes = postHash.match(/.{2}/g)?.map((byte) => Number.parseInt(byte, 16));
  if (!postHashBytes || postHashBytes.length !== 32 || postHashBytes.some(Number.isNaN)) {
    throw new Error("Invalid NFT post hash");
  }
  const transactions = [];
  let offset = 0;
  while (true) {
    const res = await fetch(DESO_GRAPHQL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: NFT_TRANSFERS_GQL,
        variables: { metadata: { NFTPostHash: postHashBytes }, first: 100, offset },
        operationName: "NftTransfers",
      }),
    });
    if (!res.ok) throw new Error(`NFT transfer history lookup failed (HTTP ${res.status})`);
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0]?.message || "NFT transfer history lookup failed");
    const page = json?.data?.transactions?.nodes || [];
    transactions.push(...page.map((transaction) => ({
      ...transaction,
      account: normalizeProfile(transaction.account),
      affectedPublicKeys: transaction.affectedPublicKeys && {
        ...transaction.affectedPublicKeys,
        nodes: transaction.affectedPublicKeys.nodes.map((key) => ({
          ...key,
          account: normalizeProfile(key.account),
        })),
      },
    })));
    if (page.length < 100) return transactions;
    offset += page.length;
  }
}

async function getProfiles(publicKeys) {
  const keys = [...new Set(publicKeys.filter(Boolean))];
  const profiles = {};
  for (let offset = 0; offset < keys.length; offset += 100) {
    const res = await fetch(DESO_GRAPHQL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: NFT_PROFILES_GQL,
        variables: { publicKeys: keys.slice(offset, offset + 100) },
        operationName: "NftProfiles",
      }),
    });
    if (!res.ok) throw new Error(`Profile lookup failed (HTTP ${res.status})`);
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0]?.message || "Profile lookup failed");
    for (const profile of json?.data?.accounts?.nodes || []) {
      profiles[profile.publicKey] = normalizeProfile(profile);
    }
  }
  return profiles;
}

function getHistoryProfile(transactions, publicKey) {
  if (!publicKey) return null;
  for (const transaction of transactions) {
    if (transaction.publicKey === publicKey && transaction.account) return transaction.account;
    const affectedKey = transaction.affectedPublicKeys?.nodes?.find((key) => key.publicKey === publicKey);
    if (affectedKey?.account) return affectedKey.account;
  }
  return null;
}

function getLatestOwnershipTransfer(transactions) {
  const latest = transactions.find((transaction) => [17, 20].includes(transaction.txnType));
  if (!latest) return null;

  if (latest.txnType === 17) {
    return {
      ...latest,
      from: latest.publicKey,
      to: latest.affectedPublicKeys?.nodes?.find((key) => key.metadata === "NFTBidderPublicKeyBase58Check")?.publicKey,
      transferType: "NFT sale",
    };
  }

  const event = getNftHistoryEvent(latest, transactions);
  return {
    ...latest,
    from: event.from,
    to: event.to,
    transferType: event.title,
  };
}

async function scanUserPosts(pubKey, onPage) {
  let offset = 0, all = [];
  while (true) {
    const res = await fetch(DESO_GRAPHQL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: POSTS_GQL, variables: buildPostsVars(pubKey, offset), operationName: "Posts" }),
    });
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0]?.message || "GraphQL error");
    const nodes = json?.data?.posts?.nodes || [];
    all = all.concat(nodes);
    onPage?.(all);
    if (nodes.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
}

/* ─────────────────────────────────────────────────────────────
   MAIN APP
───────────────────────────────────────────────────────────── */
export default function App() {
  const [publicKey, setPublicKey] = useState("");
  const [manualKey, setManualKey] = useState("");
  const [username, setUsername] = useState("");
  const [lookingUpUsername, setLookingUpUsername] = useState(false);
  const [tab, setTab] = useState("scan"); // "scan" | "stored"
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [posts, setPosts] = useState([]);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState("local");
  const [creds, setCreds] = useState({ accessKey: "", secretKey: "", bucket: AKAVE_BUCKET, region: "us-east-1" });
  const [backedUp, setBackedUp] = useState(() => new Set());
  const [busyHash, setBusyHash] = useState(null);
  const [selectedMedia, setSelectedMedia] = useState(null);
  const [nftEntries, setNftEntries] = useState([]);
  const [nftProfiles, setNftProfiles] = useState({});
  const [nftTransfers, setNftTransfers] = useState([]);
  const [nftDetailsLoading, setNftDetailsLoading] = useState(false);
  const [nftDetailsError, setNftDetailsError] = useState("");
  const [nftTransferError, setNftTransferError] = useState("");
  const [nftProfilesError, setNftProfilesError] = useState("");
  const [accountProfile, setAccountProfile] = useState(null);
  const [accountProfileError, setAccountProfileError] = useState(null);
  const popupRef = useRef(null);
  const detailRequestRef = useRef(0);

  useEffect(() => {
    if (!publicKey) return undefined;
    let active = true;
    getProfiles([publicKey]).then((profiles) => {
      if (!active) return;
      if (profiles[publicKey]) {
        setAccountProfile(profiles[publicKey]);
        setAccountProfileError(null);
      } else {
        setAccountProfileError({ publicKey, message: "No public profile found for this key." });
      }
    }).catch((e) => {
      if (active) setAccountProfileError({ publicKey, message: e.message || "Could not load profile" });
    });
    return () => { active = false; };
  }, [publicKey]);

  useEffect(() => {
    if (!publicKey) {
      setBackedUp(new Set());
      return;
    }
    setBackedUp(new Set(getLocalDownloads(publicKey).map((record) => record.mediaId)));
  }, [publicKey]);

  const login = () => {
    // Recommended centered popup, per DeSo Window API docs
    const w = 800, h = 1000;
    const y = window.outerHeight / 2 + window.screenY - h / 2;
    const x = window.outerWidth / 2 + window.screenX - w / 2;
    const popup = window.open(
      `${DESO_IDENTITY}/log-in?accessLevelRequest=4`,
      null,
      `toolbar=no, width=${w}, height=${h}, top=${y}, left=${x}`
    );
    popupRef.current = popup;

    const handler = (ev) => {
      if (ev.origin !== DESO_IDENTITY) return;
      if (ev.data?.service !== "identity") return;

      // REQUIRED: Identity sends "initialize" first and blocks until we
      // reply with the same id — without this the window stays blank.
      if (ev.data?.method === "initialize") {
        ev.source.postMessage({ id: ev.data.id, service: "identity", payload: {} }, DESO_IDENTITY);
        return;
      }

      if (ev.data?.method === "login") {
        const keys = ev.data?.payload?.publicKeyAdded;
        if (keys) {
          setPublicKey(keys);
          popup?.close();
          window.removeEventListener("message", handler);
        }
      }
    };
    window.addEventListener("message", handler);
  };

  const useManualKey = () => {
    if (manualKey.trim()) setPublicKey(manualKey.trim());
  };

  const changeUser = () => {
    setPublicKey("");
    setManualKey("");
    setUsername("");
    setPosts([]);
    setScanProgress(0);
    setError("");
    setSelectedMedia(null);
    setTab("scan");
  };

  const lookupUsername = async () => {
    const requestedUsername = username.trim().replace(/^@/, "");
    if (!requestedUsername || lookingUpUsername) return;
    setLookingUpUsername(true);
    setError("");
    try {
      const profile = await lookupUserByUsername(requestedUsername);
      if (!profile?.publicKey) {
        throw new Error(`No DeSo profile found for @${requestedUsername}`);
      }
      setPublicKey(profile.publicKey);
    } catch (e) {
      setError(e.message || "Could not look up that DeSo username");
    } finally {
      setLookingUpUsername(false);
    }
  };

  const scan = useCallback(async () => {
    if (!publicKey) return;
    setScanning(true);
    setScanProgress(0);
    setError("");
    setPosts([]);
    try {
      await scanUserPosts(publicKey, (partial) => {
        setPosts([...partial]);
        setScanProgress(partial.length);
      });
    } catch (e) {
      setError(e.message || "Scan failed");
    } finally {
      setScanning(false);
    }
  }, [publicKey]);

  const mediaItems = posts.flatMap((p) => {
    const metadata = {
      postHash: p.postHash,
      username: p.poster?.username || "unknown",
      creatorUsername: p.poster?.username,
      creatorPublicKey: p.poster?.publicKey,
      creatorProfilePic: normalizeProfilePicture(p.poster?.profilePic),
      timestamp: p.timestamp,
    };
    return [
      ...(p.imageUrls || []).filter(Boolean).map((url) => ({ ...metadata, url, mediaType: "image" })),
      ...(p.videoUrls || []).filter(Boolean).map((url) => ({ ...metadata, url, mediaType: "video" })),
    ];
  });
  const selectedMediaUrl = selectedMedia ? getSafeHttpUrl(selectedMedia.url) : null;
  const latestTransfer = getLatestOwnershipTransfer(nftTransfers);

  const openNftDetails = async (item) => {
    const requestId = ++detailRequestRef.current;
    setSelectedMedia(item);
    setNftEntries([]);
    setNftProfiles({});
    setNftTransfers([]);
    setNftDetailsError("");
    setNftProfilesError("");
    setNftTransferError("");
    setNftDetailsLoading(true);
    const [entriesResult, transfersResult] = await Promise.allSettled([
      getNftEntries(item.postHash, publicKey),
      getNftTransfers(item.postHash),
    ]);
    if (requestId !== detailRequestRef.current) return;
    if (entriesResult.status === "fulfilled") {
      setNftEntries(entriesResult.value);
      try {
        const profiles = await getProfiles(entriesResult.value.flatMap((entry) => [
          entry.OwnerPublicKeyBase58Check,
          entry.LastOwnerPublicKeyBase58Check,
        ]));
        if (requestId === detailRequestRef.current) setNftProfiles(profiles);
      } catch (e) {
        if (requestId === detailRequestRef.current) {
          setNftProfilesError(e.message || "Could not load NFT profiles");
        }
      }
    } else {
      setNftDetailsError(entriesResult.reason.message || "Could not load NFT ownership details");
    }
    if (requestId !== detailRequestRef.current) return;
    if (transfersResult.status === "fulfilled") {
      setNftTransfers(transfersResult.value);
    } else {
      setNftTransferError(transfersResult.reason.message || "Could not load NFT transfer history");
    }
    setNftDetailsLoading(false);
  };

  const closeNftDetails = () => {
    detailRequestRef.current += 1;
    setSelectedMedia(null);
    setNftDetailsLoading(false);
  };

  useEffect(() => {
    if (!selectedMedia) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeNftDetails();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selectedMedia]);

  const backupItem = async (item) => {
    const mediaId = getMediaId(item);
    setBusyHash(mediaId);
    try {
      if (provider === "akave" && (!creds.accessKey || !creds.secretKey)) {
        throw new Error("Enter your Akave access and secret keys before backing up.");
      }
      if (provider === "s3" && (!creds.accessKey || !creds.secretKey || !creds.bucket)) {
        throw new Error("Enter your S3 access key, secret key, and bucket before backing up.");
      }
      if (provider === "gcs" && (!creds.accessKey || !creds.secretKey || !creds.bucket)) {
        throw new Error("Enter your GCS access key, secret key, and bucket before backing up.");
      }
      const res = await fetchWithProxyFallback(item.url);
      const blob = await res.blob();
      const sourceName = item.url.split("/").pop()?.split("?")[0] || "media";
      const filename = `${item.postHash}-${decodeURIComponent(sourceName)}`;
      const file = new File([blob], filename, { type: blob.type });

      if (provider === "local") {
        const a = document.createElement("a");
        const objectUrl = URL.createObjectURL(file);
        a.href = objectUrl;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        saveLocalDownload({
          publicKey,
          mediaId,
          postHash: item.postHash,
          url: item.url,
          filename,
          username: item.username,
          storedAt: new Date().toISOString(),
        });
      } else if (provider === "akave") {
        await uploadFileS3({
          endpoint: AKAVE_ENDPOINT, region: "us-east-1",
          accessKey: creds.accessKey, secretKey: creds.secretKey,
          bucket: AKAVE_BUCKET, key: `${publicKey}/${filename}`, file, pathStyle: true,
        });
      } else if (provider === "s3") {
        await uploadFileS3({
          endpoint: "https://s3.amazonaws.com", region: creds.region || "us-east-1",
          accessKey: creds.accessKey, secretKey: creds.secretKey,
          bucket: creds.bucket, key: `${publicKey}/${filename}`, file, pathStyle: false,
        });
      } else if (provider === "gcs") {
        await uploadFileS3({
          endpoint: "https://storage.googleapis.com", region: "auto",
          accessKey: creds.accessKey, secretKey: creds.secretKey,
          bucket: creds.bucket, key: `${publicKey}/${filename}`, file, pathStyle: true,
        });
      }
      setBackedUp((prev) => new Set(prev).add(mediaId));
    } catch (e) {
      setError(`Backup failed for ${item.postHash}: ${e.message}`);
    } finally {
      setBusyHash(null);
    }
  };

  return (
    <div style={{ minHeight: "100vh", padding: 24 }}>
      <style>{GLOBAL_CSS}</style>

      <header style={{ maxWidth: 1100, margin: "0 auto 28px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontFamily: "'DM Serif Display'", fontSize: 28, color: "var(--bright)" }}>DeSo NFT Vault</div>
          <div style={{ fontFamily: "'JetBrains Mono'", fontSize: 12, color: "var(--dim)" }}>scan · backup · decentralized</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {["scan", "stored"].map((t) => (
            <button key={t} onClick={() => setTab(t)} style={{
              padding: "8px 16px", borderRadius: 8, cursor: "pointer",
              border: `1px solid ${tab === t ? "var(--teal)" : "var(--border)"}`,
              background: tab === t ? "rgba(0,229,196,0.1)" : "var(--panel)",
              color: tab === t ? "var(--teal)" : "var(--dim)", fontWeight: 700,
            }}>
              {t === "scan" ? "🔍 Scan" : "🔍 Stored"}
            </button>
          ))}
          {publicKey && (
            <button onClick={changeUser} disabled={scanning} style={{
              padding: "8px 16px", borderRadius: 8, cursor: scanning ? "not-allowed" : "pointer",
              border: "1px solid var(--border)", background: "var(--panel)",
              color: scanning ? "var(--muted)" : "var(--dim)", fontWeight: 700,
            }}>
              Change user
            </button>
          )}
        </div>
      </header>

      <main style={{ maxWidth: 1100, margin: "0 auto" }}>
        {!publicKey ? (
          <div style={{ background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 16, padding: 32, textAlign: "center" }}>
            <p style={{ marginBottom: 20, color: "var(--dim)" }}>Log in with DeSo Identity to scan your NFTs</p>
            <button onClick={login} style={{
              padding: "12px 28px", borderRadius: 10, border: "none", cursor: "pointer",
              background: "var(--teal)", color: "var(--ink)", fontWeight: 800, marginBottom: 20,
            }}>Log in with DeSo Identity</button>
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              <input value={manualKey} onChange={(e) => setManualKey(e.target.value)} placeholder="Or enter public key manually (BC1YL…)"
                style={{ padding: "10px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--deep)", color: "var(--text)", width: 320 }} />
              <button onClick={useManualKey} style={{ padding: "10px 18px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--card)", color: "var(--text)", cursor: "pointer" }}>Use key</button>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 10 }}>
              <input value={username} onChange={(e) => setUsername(e.target.value)} onKeyDown={(e) => e.key === "Enter" && lookupUsername()}
                placeholder="Or enter a DeSo username (e.g. @nader)"
                style={{ padding: "10px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--deep)", color: "var(--text)", width: 320 }} />
              <button onClick={lookupUsername} disabled={lookingUpUsername} style={{ padding: "10px 18px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--card)", color: "var(--text)", cursor: lookingUpUsername ? "wait" : "pointer" }}>
                {lookingUpUsername ? "Looking up…" : "Find user"}
              </button>
            </div>
            {error && <div style={{ color: "var(--rose)", marginTop: 14, fontFamily: "'JetBrains Mono'", fontSize: 13 }}>{error}</div>}
          </div>
        ) : tab === "scan" ? (
          <>
            <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 20 }}>
              <div>
                <ProfileDisplay
                  publicKey={publicKey}
                  profile={accountProfile?.publicKey === publicKey ? accountProfile : null}
                />
                {accountProfileError?.publicKey === publicKey && (
                  <div style={{ color: "var(--rose)", fontSize: 11, marginTop: 4 }}>{accountProfileError.message}</div>
                )}
              </div>
              <button onClick={scan} disabled={scanning} style={{
                padding: "8px 18px", borderRadius: 8, border: "none", cursor: "pointer",
                background: "var(--teal)", color: "var(--ink)", fontWeight: 700,
              }}>{scanning ? "Scanning…" : "Scan NFTs"}</button>

              <select value={provider} onChange={(e) => setProvider(e.target.value)} style={{
                marginLeft: "auto", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)",
                background: "var(--deep)", color: "var(--text)",
              }}>
                <option value="local">Download (local)</option>
                <option value="akave">Akave O3</option>
                <option value="s3">Amazon S3</option>
                <option value="gcs">Google Cloud Storage</option>
              </select>
            </div>

            {scanning && (
              <div role="status" aria-live="polite" style={{
                display: "flex", alignItems: "center", gap: 8, marginTop: -8, marginBottom: 20,
                color: "var(--teal)", fontFamily: "'JetBrains Mono'", fontSize: 12,
              }}>
                <span>Scanning NFTs</span>
                <span style={{ color: "var(--dim)" }}>
                  {scanProgress > 0 ? `${scanProgress} posts loaded` : "Loading first page…"}
                </span>
              </div>
            )}

            {provider !== "local" && (
              <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
                <input placeholder="Access key" value={creds.accessKey} onChange={(e) => setCreds({ ...creds, accessKey: e.target.value })}
                  style={{ flex: 1, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--deep)", color: "var(--text)" }} />
                <input placeholder="Secret key" type="password" value={creds.secretKey} onChange={(e) => setCreds({ ...creds, secretKey: e.target.value })}
                  style={{ flex: 1, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--deep)", color: "var(--text)" }} />
                {provider === "akave" ? (
                  <div style={{ alignSelf: "center", color: "var(--dim)", fontSize: 12 }}>Bucket: {AKAVE_BUCKET}</div>
                ) : (
                  <input placeholder="Bucket" value={creds.bucket} onChange={(e) => setCreds({ ...creds, bucket: e.target.value })}
                    style={{ width: 160, padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--deep)", color: "var(--text)" }} />
                )}
                <div style={{ alignSelf: "center", color: "var(--dim)", fontSize: 11 }}>Credentials are used in your browser and aren't saved.</div>
              </div>
            )}

            {error && <div style={{ color: "var(--rose)", marginBottom: 16, fontFamily: "'JetBrains Mono'", fontSize: 13 }}>{error}</div>}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(180px,1fr))", gap: 14 }}>
              {mediaItems.map((item, i) => (
                <div key={i} style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 12, overflow: "hidden", position: "relative" }}>
                  <button type="button" onClick={() => openNftDetails(item)} aria-label={`View NFT by @${item.username}`}
                    style={{ display: "block", width: "100%", padding: 0, border: 0, background: "transparent", cursor: "zoom-in" }}>
                    {isVideoMedia(item) ? (
                      <video
                        src={item.url}
                        style={{ display: "block", width: "100%", height: 140, objectFit: "cover" }}
                        muted
                        preload="metadata"
                        onLoadedMetadata={(event) => {
                          const video = event.currentTarget;
                          if (Number.isFinite(video.duration) && video.duration > 0) {
                            video.currentTime = Math.min(1, video.duration / 2);
                          }
                        }}
                      />
                    ) : (
                      <img src={item.url} style={{ display: "block", width: "100%", height: 140, objectFit: "cover" }} loading="lazy" alt={`NFT by @${item.username}`} />
                    )}
                  </button>
                  {backedUp.has(getMediaId(item)) && (
                    <span style={{ position: "absolute", top: 6, right: 6, background: "var(--teal)", color: "var(--ink)", fontSize: 10, fontWeight: 800, padding: "2px 6px", borderRadius: 6 }}>✓ backed up</span>
                  )}
                  <div style={{ padding: 8 }}>
                    <div style={{ fontSize: 11, color: "var(--dim)", marginBottom: 6 }}>@{item.username}</div>
                    <button onClick={() => backupItem(item)} disabled={busyHash === getMediaId(item)} style={{
                      width: "100%", padding: "6px 0", borderRadius: 6, border: "1px solid var(--border)", cursor: "pointer",
                      background: "var(--panel)", color: "var(--teal)", fontSize: 12, fontWeight: 700,
                    }}>{busyHash === getMediaId(item) ? "…" : backedUp.has(getMediaId(item)) ? "Back up again" : "Back up"}</button>
                  </div>
                </div>
              ))}
            </div>
            {!scanning && mediaItems.length === 0 && posts.length === 0 && (
              <p style={{ color: "var(--dim)", textAlign: "center", marginTop: 40 }}>No scan yet — click "Scan NFTs" to begin.</p>
            )}
          </>
        ) : (
          <StoredView publicKey={publicKey} />
        )}
      </main>
      {selectedMedia && (
        <div onClick={closeNftDetails} style={{
          position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.82)",
          display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
        }}>
          <section role="dialog" aria-modal="true" aria-label="NFT details" onClick={(event) => event.stopPropagation()} style={{
            width: "min(960px, 100%)", maxHeight: "90vh", overflow: "auto", display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)", gap: 20,
            background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 16, padding: 20,
          }}>
            <div style={{ position: "relative", minHeight: 240, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--ink)", borderRadius: 10 }}>
              <button type="button" onClick={closeNftDetails} aria-label="Close NFT details" style={{
                position: "absolute", top: 10, right: 10, zIndex: 1, width: 36, height: 36,
                border: "1px solid var(--border)", borderRadius: 18, background: "var(--panel)",
                color: "var(--bright)", fontSize: 20, cursor: "pointer",
              }}>×</button>
              {isVideoMedia(selectedMedia) ? (
                <video src={selectedMedia.url} controls autoPlay style={{ maxWidth: "100%", maxHeight: "78vh" }} />
              ) : (
                <img src={selectedMedia.url} alt={`NFT by @${selectedMedia.username || "unknown"}`} style={{ maxWidth: "100%", maxHeight: "78vh", objectFit: "contain" }} />
              )}
            </div>
            <div>
              <h2 style={{ color: "var(--bright)", fontSize: 22, marginBottom: 16 }}>NFT details</h2>
              <div style={{ marginBottom: 16 }}>
                <ProfileDisplay
                  publicKey={selectedMedia.creatorPublicKey}
                  profile={{ username: selectedMedia.creatorUsername, profilePic: selectedMedia.creatorProfilePic }}
                />
              </div>
              <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 12, marginBottom: 14 }}>
                <div style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 6 }}>Creation date</div>
                <div>{formatDate(selectedMedia.timestamp)}</div>
              </div>
              <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 12, marginBottom: 14 }}>
                <div style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 6 }}>Media URL</div>
                {selectedMediaUrl ? (
                  <a
                    href={selectedMediaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--bright)", overflowWrap: "anywhere" }}
                  >
                    {selectedMedia.url}
                  </a>
                ) : (
                  <div style={{ color: "var(--dim)", overflowWrap: "anywhere" }}>{selectedMedia.url}</div>
                )}
              </div>
              <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 12 }}>
                <div style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 8 }}>Most recent ownership transfer</div>
                {nftDetailsLoading ? (
                  <div style={{ color: "var(--dim)" }}>Loading transfer history…</div>
                ) : nftTransferError ? (
                  <div style={{ color: "var(--rose)" }}>{nftTransferError}</div>
                ) : latestTransfer ? (
                  <div style={{ fontSize: 12, wordBreak: "break-all" }}>
                    <div>{latestTransfer.transferType} · Serial #{latestTransfer.txnMeta.SerialNumber}</div>
                    <div style={{ marginTop: 4 }}>{formatDate(latestTransfer.timestamp)}</div>
                    <div style={{ color: "var(--dim)", marginTop: 8 }}>From</div>
                    <ProfileDisplay publicKey={latestTransfer.from} profile={getHistoryProfile(nftTransfers, latestTransfer.from) || nftProfiles[latestTransfer.from]} />
                    <div style={{ color: "var(--dim)", marginTop: 8 }}>To</div>
                    <ProfileDisplay publicKey={latestTransfer.to} profile={getHistoryProfile(nftTransfers, latestTransfer.to) || nftProfiles[latestTransfer.to]} />
                    <div style={{ color: "var(--dim)", marginTop: 4 }}>
                      Price: {latestTransfer.txnType === 17 ? formatDeso(latestTransfer.txnMeta.BidAmountNanos) : "No sale payment recorded"}
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--dim)" }}>No completed ownership transfers found.</div>
                )}
              </div>
              <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 12, marginTop: 12 }}>
                <div style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 8 }}>Full history</div>
                {nftDetailsLoading ? (
                  <div style={{ color: "var(--dim)" }}>Loading history…</div>
                ) : nftTransferError ? (
                  <div style={{ color: "var(--rose)" }}>{nftTransferError}</div>
                ) : (
                  <div style={{ display: "grid", gap: 12, fontSize: 12, wordBreak: "break-all" }}>
                    <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                      <div style={{ color: "var(--bright)" }}>Post created</div>
                      <div style={{ color: "var(--dim)", marginTop: 4 }}>{formatDate(selectedMedia.timestamp)}</div>
                      <ProfileDisplay
                        publicKey={selectedMedia.creatorPublicKey}
                        profile={{ username: selectedMedia.creatorUsername, profilePic: selectedMedia.creatorProfilePic }}
                      />
                    </div>
                    {nftTransfers.slice().reverse().map((transaction) => {
                      const event = getNftHistoryEvent(transaction, nftTransfers);
                      return (
                        <div key={transaction.transactionHash} style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                          <div style={{ color: "var(--bright)" }}>
                            {event.title}{transaction.txnMeta?.SerialNumber ? ` · Serial #${transaction.txnMeta.SerialNumber}` : ""}
                          </div>
                          <div style={{ color: "var(--dim)", marginTop: 4 }}>{formatDate(transaction.timestamp)}</div>
                          {transaction.transactionHash && (
                            <a
                              href={`https://explorer.deso.com/txn/${encodeURIComponent(transaction.transactionHash)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ display: "inline-block", color: "var(--teal)", marginTop: 6, overflowWrap: "anywhere" }}
                            >
                              Transaction: {transaction.transactionHash}
                            </a>
                          )}
                          {event.from && (
                            <>
                              <div style={{ color: "var(--dim)", marginTop: 4 }}>From</div>
                              <ProfileDisplay publicKey={event.from} profile={getHistoryProfile(nftTransfers, event.from) || nftProfiles[event.from]} />
                            </>
                          )}
                          {event.to && (
                            <>
                              <div style={{ color: "var(--dim)", marginTop: 4 }}>To</div>
                              <ProfileDisplay publicKey={event.to} profile={getHistoryProfile(nftTransfers, event.to) || nftProfiles[event.to]} />
                            </>
                          )}
                          {event.priceNanos !== undefined && (
                            <div style={{ color: "var(--dim)", marginTop: 4 }}>Price paid: {formatDeso(event.priceNanos)}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 12, marginTop: 12 }}>
                <div style={{ color: "var(--teal)", fontWeight: 700, marginBottom: 8 }}>Current owners</div>
                {nftDetailsLoading ? (
                  <div style={{ color: "var(--dim)" }}>Loading current owners…</div>
                ) : nftDetailsError ? (
                  <div style={{ color: "var(--rose)" }}>{nftDetailsError}</div>
                ) : nftEntries.length === 0 ? (
                  <div style={{ color: "var(--dim)" }}>No ownership records found.</div>
                ) : (
                  <div style={{ display: "grid", gap: 10 }}>
                    {nftProfilesError && <div style={{ color: "var(--rose)" }}>{nftProfilesError}</div>}
                    {nftEntries.map((entry) => (
                      <div key={entry.SerialNumber} style={{ borderTop: "1px solid var(--border)", paddingTop: 8, fontSize: 12, wordBreak: "break-all" }}>
                        <div style={{ color: "var(--bright)", marginBottom: 4 }}>Serial #{entry.SerialNumber}</div>
                        <ProfileDisplay publicKey={entry.OwnerPublicKeyBase58Check} profile={nftProfiles[entry.OwnerPublicKeyBase58Check]} />
                        {entry.LastOwnerPublicKeyBase58Check && (
                          <>
                            <div style={{ color: "var(--dim)", marginTop: 4 }}>Previous owner</div>
                            <ProfileDisplay publicKey={entry.LastOwnerPublicKeyBase58Check} profile={nftProfiles[entry.LastOwnerPublicKeyBase58Check]} />
                          </>
                        )}
                        {entry.IsPending && <div style={{ color: "var(--amber)", marginTop: 4 }}>Transfer pending acceptance</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function ProfileDisplay({ publicKey, profile }) {
  const username = profile?.username || "Unknown profile";
  const initial = profile?.username?.trim()?.[0]?.toUpperCase() || "?";
  const [copyStatus, setCopyStatus] = useState("");

  const copyPublicKey = async () => {
    try {
      await navigator.clipboard.writeText(publicKey);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Copy failed");
    }
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, marginTop: 6 }}>
      <div style={{
        position: "relative", width: 32, height: 32, borderRadius: "50%", overflow: "hidden",
        display: "grid", placeItems: "center", background: "var(--deep)", color: "var(--teal)",
        fontWeight: 700, flex: "0 0 auto",
      }}>
        <div aria-hidden="true">{initial}</div>
        {profile?.profilePic && (
          <img
            src={profile.profilePic}
            alt=""
            loading="lazy"
            onError={(event) => { event.currentTarget.style.display = "none"; }}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
          />
        )}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ color: "var(--bright)", fontWeight: 700 }}>{username}</div>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 6, color: "var(--dim)", fontFamily: "'JetBrains Mono'", fontSize: 10 }}>
          <span style={{ overflowWrap: "anywhere" }}>{publicKey || "Public key unavailable"}</span>
          {publicKey && (
            <button
              type="button"
              onClick={copyPublicKey}
              title="Copy public key"
              aria-label={`Copy public key for ${username}`}
              style={{
                flex: "0 0 auto", border: "1px solid var(--border)", borderRadius: 4,
                background: "var(--panel)", color: "var(--teal)", padding: "2px 5px",
                fontSize: 9, cursor: "pointer",
              }}
            >
              Copy
            </button>
          )}
        </div>
        {copyStatus && <div role="status" aria-live="polite" style={{ color: copyStatus === "Copied" ? "var(--teal)" : "var(--rose)", fontSize: 10, marginTop: 2 }}>{copyStatus}</div>}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   STORED VIEWER
───────────────────────────────────────────────────────────── */
function StoredView({ publicKey }) {
  const [loading, setLoading] = useState(false);
  const [objects, setObjects] = useState([]);
  const [err, setErr] = useState("");
  const [localDownloads, setLocalDownloads] = useState(() => getLocalDownloads(publicKey));

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    setLocalDownloads(getLocalDownloads(publicKey));
    try {
      const url = `${AKAVE_ENDPOINT}/${AKAVE_BUCKET}?list-type=2`;
      const res = await fetchWithProxyFallback(url);
      const text = await res.text();
      const matches = [...text.matchAll(/<Key>(.*?)<\/Key>/g)].map((m) => m[1]);
      setObjects(matches);
    } catch (e) {
      setErr(e.message || "Failed to list bucket");
    } finally {
      setLoading(false);
    }
  }, [publicKey]);

  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
        <span style={{ color: "var(--dim)" }}>
          {localDownloads.length} local downloads · {objects.length} objects in {AKAVE_BUCKET}
        </span>
        <button onClick={load} disabled={loading} style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--teal)", cursor: "pointer" }}>
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {err && <div style={{ color: "var(--rose)", marginBottom: 12 }}>{err}</div>}

      {localDownloads.length > 0 && (
        <section style={{ marginBottom: 24 }}>
          <h2 style={{ color: "var(--bright)", fontSize: 16, marginBottom: 10 }}>Local downloads</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(220px,1fr))", gap: 10 }}>
            {localDownloads.map((record) => (
              <div key={record.mediaId} style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 10, fontFamily: "'JetBrains Mono'", fontSize: 11, color: "var(--text)", wordBreak: "break-all" }}>
                <div style={{ color: "var(--teal)", marginBottom: 6 }}>✓ {record.filename}</div>
                <div style={{ color: "var(--dim)" }}>@{record.username}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <h2 style={{ color: "var(--bright)", fontSize: 16, marginBottom: 10 }}>Akave O3</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(220px,1fr))", gap: 10 }}>
        {objects.map((key) => (
          <div key={key} style={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 10, padding: 10, fontFamily: "'JetBrains Mono'", fontSize: 11, color: "var(--text)", wordBreak: "break-all" }}>
            {key}
          </div>
        ))}
      </div>
    </div>
  );
}
