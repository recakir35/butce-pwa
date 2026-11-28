const http = require("http");
const fs = require("fs");
const path = require("path");
const webpush = require("web-push");

// 1. Bağımlılık kurulumu: npm install web-push
// 2. VAPID anahtar üretimi: node push-server.js --gen-keys

const PORT = Number(process.env.PUSH_PORT || 5799);
const DATA_FILE = path.join(__dirname, "push_store.json");

if (process.argv.includes("--gen-keys")) {
  const keys = webpush.generateVAPIDKeys();
  console.log("VAPID_PUBLIC_KEY=" + keys.publicKey);
  console.log("VAPID_PRIVATE_KEY=" + keys.privateKey);
  process.exit(0);
}

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "";
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error("HATA: VAPID_PUBLIC_KEY ve VAPID_PRIVATE_KEY ortam degiskenleri tanimlanmali.");
  console.error("Anahtar uretmek icin: node push-server.js --gen-keys");
  process.exit(1);
}

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

function loadStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return {
      subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
      reminders: Array.isArray(raw.reminders) ? raw.reminders : []
    };
  } catch {
    return { subscriptions: [], reminders: [] };
  }
}

function saveStore(store) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), "utf8");
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function getNextOccurrenceIso(isoStr, repeat) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return null;
  if (repeat === "daily") d.setDate(d.getDate() + 1);
  else if (repeat === "weekly") d.setDate(d.getDate() + 7);
  else if (repeat === "monthly") d.setMonth(d.getMonth() + 1);
  else if (repeat === "yearly") d.setFullYear(d.getFullYear() + 1);
  else return null;
  return d.toISOString();
}

async function processDueReminders() {
  const store = loadStore();
  if (!store.reminders.length || !store.subscriptions.length) return;

  const now = Date.now();
  let changed = false;

  for (const rem of store.reminders) {
    if (rem.sent || rem.done) continue;
    const dueMs = new Date(rem.reminderAt).getTime();
    if (Number.isNaN(dueMs) || dueMs > now) continue;

    const payload = JSON.stringify({
      title: rem.title || "Hatırlatma",
      body: rem.text || "Hatırlatma zamanı geldi.",
      url: "./index.html",
      tag: rem.id
    });

    const validSubs = [];
    for (const sub of store.subscriptions) {
      try {
        await webpush.sendNotification(sub, payload);
        validSubs.push(sub);
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          changed = true;
        } else {
          validSubs.push(sub);
        }
      }
    }
    store.subscriptions = validSubs;

    if (rem.repeat && rem.repeat !== "none") {
      const nextIso = getNextOccurrenceIso(rem.reminderAt, rem.repeat);
      if (nextIso) {
        rem.reminderAt = nextIso;
        rem.sent = false;
      } else {
        rem.sent = true;
      }
    } else {
      rem.sent = true;
    }
    changed = true;
  }

  if (changed) {
    saveStore(store);
  }
}

setInterval(() => {
  processDueReminders().catch(() => {});
}, 10000);

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === "GET" && reqUrl.pathname === "/api/vapid-public-key") {
    return sendJson(res, 200, { publicKey: VAPID_PUBLIC_KEY });
  }

  if (req.method === "POST" && reqUrl.pathname === "/api/subscribe") {
    try {
      const body = await readBody(req);
      const sub = body.subscription;
      if (!sub || !sub.endpoint) {
        return sendJson(res, 400, { error: "Geçersiz subscription" });
      }
      const store = loadStore();
      const exists = store.subscriptions.some((s) => s.endpoint === sub.endpoint);
      if (!exists) {
        store.subscriptions.push(sub);
        saveStore(store);
      }
      return sendJson(res, 200, { ok: true, count: store.subscriptions.length });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "POST" && reqUrl.pathname === "/api/reminders") {
    try {
      const body = await readBody(req);
      if (!body.id || !body.text || !body.reminderAt) {
        return sendJson(res, 400, { error: "id, text ve reminderAt zorunlu" });
      }
      const store = loadStore();
      const idx = store.reminders.findIndex((r) => r.id === body.id);
      const item = {
        id: String(body.id),
        title: String(body.title || "Bütçe & Not Hatırlatması"),
        text: String(body.text),
        reminderAt: new Date(body.reminderAt).toISOString(),
        repeat: String(body.repeat || "none"),
        done: Boolean(body.done),
        sent: false
      };
      if (idx >= 0) store.reminders[idx] = item;
      else store.reminders.push(item);
      saveStore(store);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "DELETE" && reqUrl.pathname.startsWith("/api/reminders/")) {
    const id = decodeURIComponent(reqUrl.pathname.replace("/api/reminders/", ""));
    const store = loadStore();
    store.reminders = store.reminders.filter((r) => r.id !== id);
    saveStore(store);
    return sendJson(res, 200, { ok: true });
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
  console.log(`Web Push Sunucusu calisiyor: http://localhost:${PORT}`);
});
