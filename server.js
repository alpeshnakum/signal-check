const express = require("express");
const path = require("path");
const { MongoClient } = require("mongodb");
const { sendReport } = require("./mailer");

const uri = process.env.MONGO_URI;
if (!uri) {
  console.error("MONGO_URI is not set. Put it in .env (see .env.example).");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "512kb" }));
app.use(express.static(path.join(__dirname, "public"), { index: "index.html" }));

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
let sessions = null;

const COLLECTION = process.env.COLLECTION || "sessions";
const DB_NAME = process.env.DB_NAME || undefined; // falls back to the URI's db, else driver default

async function collection() {
  if (sessions) return sessions;
  await client.connect();
  sessions = client.db(DB_NAME).collection(COLLECTION);
  // Best-effort: on a full M0 cluster (500-collection cap) index creation can
  // fail; inserting into an existing collection still works, so don't block on it.
  try {
    await sessions.createIndex({ serverReceivedAt: -1 });
    await sessions.createIndex({ "visit.id": 1, emailedAt: 1 });
    await sessions.createIndex({ "fingerprint.composite": 1, emailedAt: 1 });
  } catch (e) {
    console.warn("index skipped:", e.message);
  }
  return sessions;
}

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
}

function isPublicIp(ip) {
  if (!ip) return false;
  if (ip === "::1" || ip.startsWith("127.") || ip.startsWith("10.") || ip.startsWith("192.168.")) return false;
  if (ip === "localhost" || ip.startsWith("::") || ip.startsWith("fe80") || ip.startsWith("fc") || ip.startsWith("fd")) return false;
  const m = ip.match(/^172\.(\d+)\./);
  if (m && +m[1] >= 16 && +m[1] <= 31) return false;
  return true;
}

// Carrier / ISP from the public IP's ASN. On mobile data this returns Jio/Airtel/etc.;
// on Wi-Fi it returns the broadband ISP. There is no device/SIM API for this.
async function lookupNetwork(ip) {
  if (!isPublicIp(ip)) return { resolved: false, reason: "private/loopback IP (local testing)" };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const fields = "status,message,country,regionName,city,isp,org,as,asname,mobile,proxy,hosting,query";
    const r = await fetch("http://ip-api.com/json/" + encodeURIComponent(ip) + "?fields=" + fields, { signal: ctrl.signal });
    clearTimeout(timer);
    const d = await r.json();
    if (d.status !== "success") return { resolved: false, reason: d.message || "lookup failed" };
    return {
      resolved: true,
      isp: d.isp || null,
      org: d.org || null,
      asn: d.as || null,
      asName: d.asname || null,
      isMobile: !!d.mobile,
      isProxy: !!d.proxy,
      isHosting: !!d.hosting,
      city: d.city || null,
      region: d.regionName || null,
      country: d.country || null,
      queriedIp: d.query || ip
    };
  } catch (e) {
    return { resolved: false, reason: e.name === "AbortError" ? "timeout" : e.message };
  }
}

app.post("/api/collect", async (req, res) => {
  try {
    const now = new Date();
    const ip = clientIp(req);
    const carrier = await lookupNetwork(ip);
    const doc = {
      ...req.body,
      serverReceivedAt: now,
      serverDate: now.toISOString().slice(0, 10),
      ip: ip,
      carrier: carrier,
      userAgentHeader: req.headers["user-agent"] || null,
      acceptLanguage: req.headers["accept-language"] || null
    };
    const col = await collection();

    // Decide whether to email BEFORE inserting, so a returning visitor's own
    // just-saved doc can't count as "already emailed".
    const emailMode = (process.env.EMAIL_MODE || "first").toLowerCase();
    const vid = doc.visit && doc.visit.id;
    const fpk = doc.fingerprint && doc.fingerprint.composite;
    let shouldEmail = true;
    let skipReason = null;

    if (emailMode === "first") {
      const keys = [];
      if (vid) keys.push({ "visit.id": vid });
      if (fpk) keys.push({ "fingerprint.composite": fpk });
      if (keys.length) {
        const priorEmailed = await col.countDocuments({ $or: keys, emailedAt: { $exists: true } });
        if (priorEmailed > 0) { shouldEmail = false; skipReason = "already emailed (returning visitor)"; }
      }
    }

    // Email is best-effort: a mail failure must not fail the save.
    let email = { sent: false };
    if (shouldEmail) {
      try {
        email = await sendReport(doc);
        if (email.sent) doc.emailedAt = new Date();
        else skipReason = email.error || "not configured";
      } catch (mailErr) {
        email = { sent: false, error: mailErr.message };
        skipReason = mailErr.message;
        console.error("email failed:", mailErr.message);
      }
    } else {
      email = { sent: false, skipped: true };
    }

    doc.emailMode = emailMode;
    if (skipReason) doc.emailSkipReason = skipReason;

    const result = await col.insertOne(doc);
    if (email.sent) console.log("emailed report for", result.insertedId.toString());
    else console.log("email not sent for", result.insertedId.toString(), "-", skipReason);

    res.json({
      ok: true,
      id: result.insertedId,
      emailed: email.sent,
      emailSkipped: !shouldEmail,
      emailSkipReason: skipReason,
      visitNumber: doc.visit ? doc.visit.visitNumber : null,
      emailError: email.error || null,
      carrier: carrier.resolved ? { isp: carrier.isp, isMobile: carrier.isMobile, asn: carrier.asn } : { resolved: false, reason: carrier.reason }
    });
  } catch (err) {
    console.error("collect failed:", err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/health", async (_req, res) => {
  try {
    await collection();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log("Signal Check running:  http://localhost:" + port);
  collection()
    .then(() => console.log("Mongo connected → session-keep.sessions"))
    .catch((e) => console.error("Mongo connect error:", e.message));
});
