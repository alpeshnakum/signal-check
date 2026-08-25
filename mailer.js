const nodemailer = require("nodemailer");

const dash = "—";

let transporter = null;
function getTransport() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    requireTLS: Number(process.env.SMTP_PORT) !== 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 8000,
    socketTimeout: 15000
  });
  return transporter;
}

function esc(v) {
  if (v === null || v === undefined || v === "") return dash;
  return String(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmt(v) {
  return v === null || v === undefined || v === "" ? dash : v;
}

// --- email-safe building blocks (table layout + inline styles only) ---
const C = {
  bg: "#0f1413",
  card: "#171d1b",
  card2: "#1e2624",
  line: "#2e3937",
  ink: "#e7eeeb",
  ink2: "#a4b1ad",
  ink3: "#6e7b77",
  accent: "#38c6b6",
  ok: "#6dc287",
  warn: "#dfa84c",
  crit: "#e9897c"
};

function section(title, rows) {
  const body = rows
    .filter((r) => r)
    .map(([k, v], i) => {
      const bg = i % 2 ? C.card2 : C.card;
      const cell = v && typeof v === "object" && "html" in v ? v.html : esc(v);
      return (
        '<tr>' +
        '<td style="padding:7px 12px;font:12px -apple-system,Segoe UI,Roboto,sans-serif;color:' + C.ink3 + ';background:' + bg + ';border-top:1px solid ' + C.line + ';white-space:nowrap;vertical-align:top;width:42%">' + esc(k) + '</td>' +
        '<td style="padding:7px 12px;font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:' + C.ink + ';background:' + bg + ';border-top:1px solid ' + C.line + ';word-break:break-word">' + cell + '</td>' +
        '</tr>'
      );
    })
    .join("");
  return (
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid ' + C.line + ';border-radius:6px;overflow:hidden;margin:0 0 14px">' +
    '<tr><td colspan="2" style="padding:9px 12px;font:600 11px ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:' + C.accent + ';background:' + C.card2 + '">' + esc(title) + '</td></tr>' +
    body +
    '</table>'
  );
}

function buildHtml(doc) {
  const v = doc.visit || {};
  const loc = doc.location || null;
  const idn = doc.identity || null;
  const dev = doc.device || {};
  const scr = doc.screen || {};
  const brw = doc.browser || {};
  const net = doc.network || {};
  const fp = doc.fingerprint || {};
  const tm = doc.time || {};

  const returning = v.isReturning ? "Returning" : "New";
  const badgeColor = v.isReturning ? C.ok : C.accent;

  const sections = [];

  function mapButtons(l) {
    const g = "https://www.google.com/maps/search/?api=1&amp;query=" + Number(l.latitude) + "," + Number(l.longitude);
    const a = "https://maps.apple.com/?ll=" + Number(l.latitude) + "," + Number(l.longitude) + "&amp;q=Location";
    const btn = (href, label, bg, fg, border) =>
      '<td width="50%" style="padding:0 4px">' +
      '<a href="' + href + '" target="_blank" style="display:block;text-align:center;text-decoration:none;' +
      'font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;padding:12px 8px;border-radius:6px;' +
      'background:' + bg + ';color:' + fg + ';border:1px solid ' + border + '">' + label + '</a></td>';
    return (
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:0 0 14px"><tr>' +
      btn(g, "📍 Open in Google Maps", C.accent, C.bg, C.accent) +
      btn(a, "🍎 Open in Apple Maps", C.card2, C.accent, C.accent) +
      '</tr></table>'
    );
  }

  sections.push(section("Visit", [
    ["Status", returning + " visitor"],
    ["Visit number", fmt(v.visitNumber)],
    ["Visitor ID", fmt(v.id)],
    ["First seen", v.firstVisitAt ? new Date(v.firstVisitAt).toLocaleString() : dash],
    ["This visit", doc.serverReceivedAt ? new Date(doc.serverReceivedAt).toLocaleString() : dash],
    ["Save reason", fmt(doc.savedReason)],
    ["Cookie", v.cookieEnabled === false ? "blocked (localStorage used)" : "set (" + fmt(v.idSource) + ")"],
    ["IP address", fmt(doc.ip)]
  ]));

  sections.push(section("Location", loc ? [
    ["Latitude", loc.latitude],
    ["Longitude", loc.longitude],
    ["Accuracy", loc.accuracyMeters != null ? "±" + Math.round(loc.accuracyMeters) + " m" : dash],
    ["Altitude", loc.altitude != null ? loc.altitude + " m" : dash]
  ] : [["Result", "not captured (denied, blocked, or timed out)"]]));
  if (loc) sections.push(mapButtons(loc));

  if (idn) {
    sections.push(section("About you (entered)", [
      ["Name", idn.name],
      ["Email", idn.email],
      ["Phone", idn.tel],
      ["Organization", idn.org],
      ["Job title", idn.title],
      ["Address", [idn.street, idn.city, idn.postal, idn.country].filter(Boolean).join(", ")]
    ]));
  }

  sections.push(section("Device", [
    ["Brand", dev.brand],
    ["Model", dev.modelDisplay || dev.model],
    ["Model code", dev.model || (dev.brand === "Apple" ? "hidden by iOS" : dash)],
    ["Platform", dev.platform],
    ["OS version", dev.platformVersion],
    ["Architecture", dev.architecture],
    ["Mobile", dev.mobile === null || dev.mobile === undefined ? dash : (dev.mobile ? "yes" : "no")],
    ["CPU threads", dev.cpuThreads],
    ["Memory", dev.memoryGB ? dev.memoryGB + " GB" : dash],
    ["Touch points", dev.maxTouchPoints],
    ["GPU", dev.gpuRenderer]
  ]));

  sections.push(section("Screen", [
    ["Resolution", scr.width && scr.height ? scr.width + " × " + scr.height : dash],
    ["Viewport", scr.viewport ? scr.viewport.join(" × ") : dash],
    ["Pixel ratio", scr.devicePixelRatio],
    ["Colour depth", scr.colorDepth != null ? scr.colorDepth + "-bit" : dash],
    ["Dark mode", scr.prefersDark === undefined ? dash : (scr.prefersDark ? "yes" : "no")]
  ]));

  sections.push(section("Browser", [
    ["Brands", brw.brands],
    ["Vendor", brw.vendor],
    ["Language", brw.language],
    ["Languages", (brw.languages || []).join(", ")],
    ["Cookies", brw.cookiesEnabled === undefined ? dash : (brw.cookiesEnabled ? "enabled" : "disabled")],
    ["User agent", brw.userAgent]
  ]));

  sections.push(section("Network", [
    ["Online", net.online === undefined ? dash : (net.online ? "yes" : "no")],
    ["Type", net.effectiveType],
    ["Downlink", net.downlinkMbps != null ? net.downlinkMbps + " Mb/s" : dash],
    ["Round trip", net.rttMs != null ? net.rttMs + " ms" : dash]
  ]));

  const car = doc.carrier || {};
  sections.push(section("Carrier / ISP (from IP)", car.resolved ? [
    ["Carrier / ISP", car.isp],
    ["Connection", car.isMobile ? "mobile data (cellular)" : "Wi-Fi / broadband"],
    ["Organisation", car.org],
    ["ASN", car.asn],
    ["Proxy / VPN", car.isProxy ? "yes" : "no"],
    ["Hosting / datacentre", car.isHosting ? "yes" : "no"],
    ["IP location", [car.city, car.region, car.country].filter(Boolean).join(", ")]
  ] : [["Result", "not resolved — " + (car.reason || "unknown")]]));

  sections.push(section("Time", [
    ["Time zone", tm.timeZone],
    ["UTC offset (min)", tm.utcOffsetMinutes],
    ["Local time", tm.local]
  ]));

  sections.push(section("Fingerprint", [
    ["Composite ID", fp.composite],
    ["Canvas", fp.canvas],
    ["WebGL", fp.webgl],
    ["Audio", fp.audio],
    ["Fonts found", fp.fonts ? fp.fonts.length : dash],
    ["Refresh rate", fp.refreshRateHz ? fp.refreshRateHz + " Hz" : dash]
  ]));

  const netId = doc.networkIdentity;
  if (netId) {
    sections.push(section("Network identity", [
      ["Public IP", netId.publicIp],
      ["ISP", netId.isp],
      ["WebRTC candidates", (netId.candidates || []).join(", ")],
      ["IP city", netId.ipGeo && netId.ipGeo.city],
      ["IP country", netId.ipGeo && netId.ipGeo.country]
    ]));
  }

  return (
    '<!doctype html><html><body style="margin:0;padding:0;background:' + C.bg + '">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + C.bg + '"><tr><td align="center" style="padding:20px 12px">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%">' +
    '<tr><td style="padding:0 0 16px">' +
    '<div style="font:800 22px -apple-system,Segoe UI,Roboto,sans-serif;color:' + C.ink + '">Signal Check</div>' +
    '<div style="font:12px ui-monospace,Menlo,monospace;color:' + C.ink3 + ';margin-top:4px">Device &amp; location readout · ' + esc(doc.serverReceivedAt ? new Date(doc.serverReceivedAt).toUTCString() : "") + '</div>' +
    '<div style="margin-top:10px"><span style="display:inline-block;font:600 11px ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:' + C.bg + ';background:' + badgeColor + ';padding:4px 10px;border-radius:999px">' + esc(returning) + ' · visit #' + esc(v.visitNumber) + '</span></div>' +
    '</td></tr>' +
    '<tr><td>' + sections.join("") + '</td></tr>' +
    '<tr><td style="padding:6px 2px 0;font:11px -apple-system,Segoe UI,sans-serif;color:' + C.ink3 + ';line-height:1.5">Sent automatically by Signal Check when this visitor loaded the page. All values are read from the visitor’s browser.</td></tr>' +
    '</table></td></tr></table></body></html>'
  );
}

function buildText(doc) {
  const v = doc.visit || {};
  const loc = doc.location;
  const lines = [
    "SIGNAL CHECK — " + (v.isReturning ? "Returning" : "New") + " visitor · visit #" + fmt(v.visitNumber),
    "Saved: " + (doc.serverReceivedAt ? new Date(doc.serverReceivedAt).toISOString() : dash),
    "Visitor ID: " + fmt(v.id),
    "IP: " + fmt(doc.ip),
    "Location: " + (loc ? loc.latitude + "," + loc.longitude + " (±" + Math.round(loc.accuracyMeters || 0) + "m)" : "not captured"),
    "Device: " + fmt((doc.device || {}).model) + " / " + fmt((doc.device || {}).platform),
    "Fingerprint: " + fmt((doc.fingerprint || {}).composite)
  ];
  return lines.join("\n");
}

async function sendReport(doc) {
  const t = getTransport();
  if (!t) return { sent: false, error: "SMTP not configured" };
  const to = (process.env.MAIL_TO || process.env.SMTP_USER || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const v = doc.visit || {};
  const loc = doc.location;
  const subject =
    "Signal Check · " + (v.isReturning ? "Returning" : "New") + " visit #" + fmt(v.visitNumber) +
    (loc ? " · " + Number(loc.latitude).toFixed(3) + "," + Number(loc.longitude).toFixed(3) : " · no location");

  const mail = {
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: to,
    subject: subject,
    text: buildText(doc),
    html: buildHtml(doc)
  };
  if (process.env.SMTP_REPLY_TO) mail.replyTo = process.env.SMTP_REPLY_TO;

  const info = await t.sendMail(mail);
  return { sent: true, messageId: info.messageId };
}

module.exports = { sendReport, getTransport, buildHtml, buildText };
