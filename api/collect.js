const { MongoClient } = require("mongodb");
const { sendReport } = require("../mailer");

const uri = process.env.MONGO_URI;
const DB_NAME = process.env.DB_NAME || undefined;
const COLLECTION = process.env.COLLECTION || "sessions";

// Reuse the Mongo client across warm serverless invocations.
let clientPromise = null;
function getClient() {
  if (!clientPromise) {
    clientPromise = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 }).connect();
  }
  return clientPromise;
}
async function collection() {
  const client = await getClient();
  return client.db(DB_NAME).collection(COLLECTION);
}

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return String(fwd).split(",")[0].trim();
  return (req.headers["x-real-ip"] || (req.socket && req.socket.remoteAddress) || "").replace(/^::ffff:/, "");
}

function isPublicIp(ip) {
  if (!ip) return false;
  if (ip === "::1" || ip.startsWith("127.") || ip.startsWith("10.") || ip.startsWith("192.168.")) return false;
  if (ip === "localhost" || ip.startsWith("::") || ip.startsWith("fe80") || ip.startsWith("fc") || ip.startsWith("fd")) return false;
  const m = ip.match(/^172\.(\d+)\./);
  if (m && +m[1] >= 16 && +m[1] <= 31) return false;
  return true;
}

async function lookupNetwork(ip) {
  if (!isPublicIp(ip)) return { resolved: false, reason: "private/loopback IP" };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const fields = "status,message,country,regionName,city,isp,org,as,asname,mobile,proxy,hosting,query";
    const r = await fetch("http://ip-api.com/json/" + encodeURIComponent(ip) + "?fields=" + fields, { signal: ctrl.signal });
    clearTimeout(timer);
    const d = await r.json();
    if (d.status !== "success") return { resolved: false, reason: d.message || "lookup failed" };
    return {
      resolved: true, isp: d.isp || null, org: d.org || null, asn: d.as || null, asName: d.asname || null,
      isMobile: !!d.mobile, isProxy: !!d.proxy, isHosting: !!d.hosting,
      city: d.city || null, region: d.regionName || null, country: d.country || null, queriedIp: d.query || ip
    };
  } catch (e) {
    return { resolved: false, reason: e.name === "AbortError" ? "timeout" : e.message };
  }
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return await new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => { try { resolve(JSON.parse(raw || "{}")); } catch (_) { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "method not allowed" });
    return;
  }
  if (!uri) {
    res.status(500).json({ ok: false, error: "MONGO_URI not configured" });
    return;
  }
  try {
    const body = await readBody(req);
    const now = new Date();
    const ip = clientIp(req);
    const carrier = await lookupNetwork(ip);
    const doc = {
      ...body,
      serverReceivedAt: now,
      serverDate: now.toISOString().slice(0, 10),
      ip: ip,
      carrier: carrier,
      userAgentHeader: req.headers["user-agent"] || null,
      acceptLanguage: req.headers["accept-language"] || null
    };

    const col = await collection();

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
        const prior = await col.countDocuments({ $or: keys, emailedAt: { $exists: true } });
        if (prior > 0) { shouldEmail = false; skipReason = "already emailed (returning visitor)"; }
      }
    }

    let email = { sent: false };
    if (shouldEmail) {
      try {
        email = await sendReport(doc);
        if (email.sent) doc.emailedAt = new Date();
        else skipReason = email.error || "not configured";
      } catch (mailErr) {
        email = { sent: false, error: mailErr.message };
        skipReason = mailErr.message;
      }
    } else {
      email = { sent: false, skipped: true };
    }

    doc.emailMode = emailMode;
    if (skipReason) doc.emailSkipReason = skipReason;

    const result = await col.insertOne(doc);

    res.status(200).json({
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
    res.status(500).json({ ok: false, error: err.message });
  }
};
