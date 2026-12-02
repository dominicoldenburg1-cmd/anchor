import { seedDemo, resetDemo } from "./demo.js";
import { updateCohort, compare } from "./cohort.js";
import { cleanFacts, isMinimal, buildPrompt, validate } from "./wrapped.js";
// Serves the app from /public (ASSETS binding) and provides the API:
//   POST /api/signup, /api/login, /api/logout, GET /api/me, PUT /api/state  (accounts, need the D1 binding "DB")
//   POST /api/plan                                                           (AI plan maker, needs ANTHROPIC_API_KEY)
const MODEL = "claude-haiku-5-5";
const enc = new TextEncoder();
const SESSION_DAYS = 30;
const COOKIE = "anchor_session";

function json(body, status, headers) {
  const h = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  if (headers) for (const k in headers) h.append(k, headers[k]);
  return new Response(JSON.stringify(body), { status: status || 200, headers: h });
}

/* ---------- crypto helpers ---------- */
function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
async function hashPassword(password, saltBytes) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: 100000 }, key, 256);
  return toHex(bits);
}
async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
function sameString(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/* ---------- database ---------- */
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = env.DB.batch([
      env.DB.prepare("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL, name TEXT, pic TEXT)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS friends (requester INTEGER NOT NULL, addressee INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (requester, addressee))"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS states (user_id INTEGER PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS crews (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL, spot TEXT, owner INTEGER NOT NULL, created INTEGER NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS crew_members (crew_id INTEGER NOT NULL, user_id INTEGER NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (crew_id, user_id))"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS crew_habits (id INTEGER PRIMARY KEY AUTOINCREMENT, crew_id INTEGER NOT NULL, name TEXT NOT NULL, created_by INTEGER NOT NULL, created INTEGER NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS goal_cohort (user_id INTEGER NOT NULL, goal_id TEXT NOT NULL, category TEXT NOT NULL, difficulty TEXT NOT NULL, plan_days INTEGER NOT NULL, start TEXT NOT NULL, weeks TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (user_id, goal_id))"),
      env.DB.prepare("CREATE INDEX IF NOT EXISTS goal_cohort_cat ON goal_cohort (category, plan_days)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS wrapped_cache (user_id INTEGER NOT NULL, kind TEXT NOT NULL, period_key TEXT NOT NULL, json TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (user_id, kind, period_key))"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS cheers (crew_id INTEGER NOT NULL, from_user INTEGER NOT NULL, to_user INTEGER NOT NULL, ts INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (crew_id, from_user, to_user, ts))"),
    ]).then(async () => {
      // Older databases were created without these columns; adding them again is harmless.
      for (const col of ["name TEXT", "pic TEXT", "is_demo INTEGER NOT NULL DEFAULT 0", "cmp_out INTEGER NOT NULL DEFAULT 0"]) {
        try { await env.DB.prepare("ALTER TABLE users ADD COLUMN " + col).run(); } catch (e) { /* already there */ }
      }
    }).catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

function getCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  const parts = raw.split(/;\s*/);
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i > 0 && p.slice(0, i) === name) return p.slice(i + 1);
  }
  return null;
}
function cookieHeader(token, maxAge) {
  return COOKIE + "=" + token + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + maxAge;
}

async function currentUser(request, env) {
  const token = getCookie(request, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const th = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT users.id AS id, users.username AS username, users.created AS created, users.name AS name, users.pic AS pic FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires > ?"
  ).bind(th, Date.now()).first();
  return row || null;
}

async function createSession(env, userId) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const th = await sha256Hex(token);
  const expires = Date.now() + SESSION_DAYS * 86400000;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)").bind(th, userId, expires),
  ]);
  return token;
}

/* ---------- account routes ---------- */
function cleanUsername(v) { return String(v || "").trim().toLowerCase(); }

async function signup(request, env) {
  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request", message: "Something went wrong. Try again." }, 400); }
  const username = cleanUsername(b.username), password = String(b.password || ""), name = String(b.name || "").trim().slice(0, 30);
  if (!name) return json({ error: "name", message: "Add your name." }, 400);
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return json({ error: "username", message: "Usernames are 3 to 20 letters, numbers or underscores." }, 400);
  if (username.startsWith("demo_")) return json({ error: "username", message: "That username is reserved." }, 400);
  if (password.length < 8 || password.length > 100) return json({ error: "password", message: "Passwords need at least 8 characters." }, 400);
  const exists = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first();
  if (exists) return json({ error: "taken", message: "That username is taken." }, 409);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt);
  let res;
  try {
    res = await env.DB.prepare("INSERT INTO users (username, salt, hash, created, name) VALUES (?, ?, ?, ?, ?)").bind(username, toHex(salt), hash, Date.now(), name).run();
  } catch (e) { return json({ error: "taken", message: "That username is taken." }, 409); }
  const userId = res.meta.last_row_id;
  const token = await createSession(env, userId);
  return json({ username }, 200, { "set-cookie": cookieHeader(token, SESSION_DAYS * 86400) });
}

async function login(request, env) {
  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request", message: "Something went wrong. Try again." }, 400); }
  const username = cleanUsername(b.username), password = String(b.password || "");
  const bad = json({ error: "credentials", message: "Wrong username or password." }, 401);
  if (!username || !password || password.length > 100) return bad;
  const u = await env.DB.prepare("SELECT id, salt, hash, is_demo FROM users WHERE username = ?").bind(username).first();
  if (!u || u.is_demo) { await hashPassword(password, crypto.getRandomValues(new Uint8Array(16))); return bad; }
  const hash = await hashPassword(password, fromHex(u.salt));
  if (!sameString(hash, u.hash)) return bad;
  const token = await createSession(env, u.id);
  return json({ username }, 200, { "set-cookie": cookieHeader(token, SESSION_DAYS * 86400) });
}

async function logout(request, env) {
  const token = getCookie(request, COOKIE);
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  }
  return json({ ok: true }, 200, { "set-cookie": cookieHeader("", 0) });
}

async function me(request, env) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  const row = await env.DB.prepare("SELECT json FROM states WHERE user_id = ?").bind(u.id).first();
  let state = null;
  if (row) { try { state = JSON.parse(row.json); } catch (e) { state = null; } }
  return json({ username: u.username, name: u.name || "", pic: u.pic || "", created: u.created, state });
}

// Owner-only: the OWNER_USERNAME variable if set, otherwise the first account ever created.
async function isOwner(env, u) {
  let owner = (env.OWNER_USERNAME || "").toLowerCase().trim();
  if (!owner) { const f = await env.DB.prepare("SELECT username FROM users WHERE is_demo = 0 ORDER BY id ASC LIMIT 1").first(); owner = f ? f.username : ""; }
  return u.username.toLowerCase() === owner;
}
async function adminUsers(request, env) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  if (!(await isOwner(env, u))) return json({ error: "forbidden" }, 403);
  const rows = await env.DB.prepare("SELECT u.username, u.name, u.created, u.is_demo, s.updated FROM users u LEFT JOIN states s ON s.user_id = u.id ORDER BY u.created DESC").all();
  return json({ users: (rows.results || []).map(r => ({ username: r.username, name: r.name || "", created: r.created, sample: !!r.is_demo, active: r.updated || null })) });
}

function secretOk(request, env) {
  const given = request.headers.get("x-admin-secret") || "";
  return !!env.DEMO_ADMIN_SECRET && given.length > 0 && given.length < 200 && sameString(given, env.DEMO_ADMIN_SECRET);
}
async function demoAdmin(path, request, env) {
  if (!env.DEMO_ADMIN_SECRET) return json({ error: "not_found" }, 404);        // looks like it doesn't exist until a secret is set
  if (!secretOk(request, env)) return json({ error: "forbidden" }, 403);
  let b = {}; try { b = await request.json(); } catch (e) {}
  if (path === "/api/admin/demo/reset") return json(await resetDemo(env));
  if (path === "/api/admin/settings") {
    if (b.min_cohort !== undefined) {
      const n = parseInt(b.min_cohort, 10);
      if (!(n >= 2 && n <= 500)) return json({ error: "bad_request", message: "min_cohort must be 2 to 500." }, 400);
      await env.DB.batch([
        env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('min_cohort', ?)").bind(String(n)),
        env.DB.prepare("DELETE FROM app_settings WHERE key = 'min_cohort_from_demo'"),
      ]);
    }
    const rows = (await env.DB.prepare("SELECT key, value FROM app_settings").all()).results || [];
    return json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
  }
  let friendUsername = b.friendUsername ? cleanUsername(b.friendUsername) : "";
  if (friendUsername) {
    const f = await env.DB.prepare("SELECT id FROM users WHERE username = ? AND is_demo = 0").bind(friendUsername).first();
    if (!f) return json({ error: "not_found", message: "No real user with that username." }, 404);
  }
  return json(await seedDemo(env, { seed: b.seed === undefined ? undefined : Number(b.seed), part: Number(b.part) || 1, parts: Number(b.parts) || 1, friendUsername, friendCount: Number(b.friendCount) || 8, minCohort: Number(b.minCohort) || 15 }));
}
async function askClaude(env, prompt) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 28000);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1800, messages: [{ role: "user", content: prompt }] }),
    });
    if (!res.ok) return { error: "upstream", status: res.status };
    const data = await res.json();
    return { text: (data.content || []).map((b) => b.text || "").join("") };
  } catch (e) { return { error: "upstream" }; } finally { clearTimeout(timer); }
}

async function wrappedRoute(request, env) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: "not_configured" }, 501);
  const u = await currentUser(request, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  const raw = await request.text();
  if (raw.length > 40000) return json({ error: "too_big" }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return json({ error: "bad_request" }, 400); }
  const kind = b.kind === "month" ? "month" : "week", key = String(b.key || "");
  if (!/^\d{4}-\d\d(-\d\d)?$/.test(key) || !b.facts || typeof b.facts !== "object") return json({ error: "bad_request" }, 400);
  const force = b.force === true && (await isOwner(env, u));
  const hit = await env.DB.prepare("SELECT json FROM wrapped_cache WHERE user_id = ? AND kind = ? AND period_key = ?").bind(u.id, kind, key).first();
  if (hit && !force) { try { return json({ ...JSON.parse(hit.json), cached: true }); } catch (e) {} }
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM wrapped_cache WHERE user_id = ? AND created > ?").bind(u.id, Date.now() - 86400000).first();
  if (recent && recent.n >= 6 && !force) return json({ error: "rate_limited" }, 429);

  const facts = cleanFacts(b.facts), minimal = isMinimal(facts), prompt = buildPrompt(facts, minimal);
  let result = null, last = null;
  for (let attempt = 0; attempt < 2 && !result; attempt++) {       // one retry if the text breaks a rule
    const r = await askClaude(env, prompt + (attempt ? "\n\nYour previous answer broke a rule (" + (last && last.error) + (last && last.detail ? ": " + last.detail : "") + "). Use only numbers that appear in the facts." : ""));
    if (r.error) return json({ error: r.error }, 502);
    const v = validate(r.text, facts, minimal);
    if (v.ok) result = v.ok; else last = v;
  }
  if (!result) return json({ error: "invalid", detail: last && last.error }, 502);
  await env.DB.prepare("INSERT OR REPLACE INTO wrapped_cache (user_id, kind, period_key, json, created) VALUES (?, ?, ?, ?, ?)").bind(u.id, kind, key, JSON.stringify(result), Date.now()).run();
  return json(result);
}

async function compareRoute(request, env) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  const row = await env.DB.prepare("SELECT json FROM states WHERE user_id = ?").bind(u.id).first();
  if (row) { try { await updateCohort(env, u.id, row.json); } catch (e) {} }     // make sure my own numbers are current
  return json(await compare(env, u, new URL(request.url).searchParams.get("demo") === "1"));
}

async function putState(request, env) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  const text = await request.text();
  if (text.length > 400000) return json({ error: "too_big" }, 413);
  let s; try { s = JSON.parse(text); } catch (e) { return json({ error: "bad_request" }, 400); }
  if (!s || !Array.isArray(s.goals)) return json({ error: "bad_request" }, 400);
  await env.DB.prepare(
    "INSERT INTO states (user_id, json, updated) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET json = excluded.json, updated = excluded.updated"
  ).bind(u.id, text, Date.now()).run();
  try { await updateCohort(env, u.id, text); } catch (e) { /* comparison data is best-effort; saving must not fail */ }
  return json({ ok: true });
}


/* What other people may see of someone's state: goal names, plan length, spot NAME (never coordinates),
   and check-in answers with times and a verified flag. Daily steps, videos and locations stay private. */
function shareState(text, sinceMs) {
  let goals = [], log = [];
  if (text) {
    try {
      const s = JSON.parse(text);
      goals = (Array.isArray(s.goals) ? s.goals : []).slice(0, 10).map((g) => ({
        id: String(g.id), goal: String(g.goal || "").slice(0, 120),
        spot: g.proof && g.proof.type === "location" ? String(g.proof.name || "").slice(0, 40) : "",
        start: typeof g.start === "string" ? g.start.slice(0, 10) : "",
        len: Array.isArray(g.plan) ? g.plan.length : 0,
        habit: g.habit === true,
        links: (Array.isArray(g.links) ? g.links : []).slice(0, 10).map((l) => ({ c: Number(l && l.c), h: Number(l && l.h) })).filter((l) => Number.isFinite(l.c) && Number.isFinite(l.h)),
      }));
      log = (Array.isArray(s.log) ? s.log : []).slice(-3000)
        .map((e) => ({ gid: String(e.gid), answer: e.answer, ts: Number(e.ts) || 0, v: e.v ? 1 : 0 }))
        .filter((e) => !sinceMs || e.ts >= sinceMs);
    } catch (e) {}
  }
  return { goals, log };
}

/* ---------- profile and friends ---------- */
async function putProfile(request, env) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request" }, 400); }
  const name = String(b.name || "").trim().slice(0, 30);
  let pic = String(b.pic || "");
  if (pic && (pic.indexOf("data:image/jpeg;base64,") !== 0 || pic.length > 120000 || !/^[A-Za-z0-9+/=:;,\-a-z]+$/.test(pic))) pic = "";
  await env.DB.prepare("UPDATE users SET name = ?, pic = ? WHERE id = ?").bind(name, pic, u.id).run();
  return json({ ok: true });
}

function shape(r) { return { username: r.username, name: r.name || "", pic: r.pic || "", sample: !!r.demo }; }

async function listFriends(env, me) {
  const res = await env.DB.prepare(
    "SELECT f.requester AS requester, f.status AS status, u.username AS username, u.name AS name, u.pic AS pic, u.is_demo AS demo " +
    "FROM friends f JOIN users u ON u.id = (CASE WHEN f.requester = ? THEN f.addressee ELSE f.requester END) " +
    "WHERE f.requester = ? OR f.addressee = ?"
  ).bind(me.id, me.id, me.id).all();
  const out = { friends: [], incoming: [], outgoing: [] };
  for (const r of res.results || []) {
    if (r.status === "accepted") out.friends.push(shape(r));
    else if (Number(r.requester) === Number(me.id)) out.outgoing.push(shape(r));
    else out.incoming.push(shape(r));
  }
  const byName = (a, b) => (a.name || a.username).localeCompare(b.name || b.username);
  out.friends.sort(byName); out.incoming.sort(byName); out.outgoing.sort(byName);
  return out;
}

async function friendsRoute(path, request, env) {
  const me = await currentUser(request, env);
  if (!me) return json({ error: "unauthorized" }, 401);
  if (path === "/api/friends") return json(await listFriends(env, me));

  if (path === "/api/friends/lookup") {
    // Name and photo only, so a scanned code can be confirmed before a request is sent.
    const uname = cleanUsername(new URL(request.url).searchParams.get("username"));
    const t = uname ? await env.DB.prepare("SELECT username, name, pic FROM users WHERE username = ? AND is_demo = 0").bind(uname).first() : null;
    if (!t) return json({ error: "not_found", message: "No one has that username." }, 404);
    return json({ username: t.username, name: t.name || "", pic: t.pic || "" });
  }

  if (path === "/api/friends/feed") {
    const res = await env.DB.prepare(
      "SELECT u.username AS username, u.name AS name, u.pic AS pic, u.is_demo AS demo, s.json AS json " +
      "FROM friends f JOIN users u ON u.id = (CASE WHEN f.requester = ? THEN f.addressee ELSE f.requester END) " +
      "LEFT JOIN states s ON s.user_id = u.id WHERE f.status = 'accepted' AND (f.requester = ? OR f.addressee = ?)"
    ).bind(me.id, me.id, me.id).all();
    const friends = (res.results || []).slice(0, 100).map((r) => {
      const sh = shareState(r.json);
      return { username: r.username, name: r.name || "", pic: r.pic || "", sample: !!r.demo, goals: sh.goals, log: sh.log };
    });
    return json({ friends });
  }

  if (path === "/api/friends/profile") {
    const uname = cleanUsername(new URL(request.url).searchParams.get("username"));
    const t = uname ? await env.DB.prepare("SELECT id, username, name, pic, created, is_demo FROM users WHERE username = ?").bind(uname).first() : null;
    const ok = t && await env.DB.prepare(
      "SELECT 1 AS x FROM friends WHERE status = 'accepted' AND ((requester = ? AND addressee = ?) OR (requester = ? AND addressee = ?))"
    ).bind(me.id, t.id, t.id, me.id).first();
    if (!ok) return json({ error: "not_found", message: "You can only view friends' profiles." }, 404);
    const row = await env.DB.prepare("SELECT json FROM states WHERE user_id = ?").bind(t.id).first();
    const sh = shareState(row && row.json), goals = sh.goals, log = sh.log;
    return json({ username: t.username, name: t.name || "", pic: t.pic || "", sample: !!t.is_demo, created: t.created, goals, log });
  }

  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request", message: "Something went wrong. Try again." }, 400); }
  const username = cleanUsername(b.username);
  const t = username ? await env.DB.prepare("SELECT id, username, is_demo FROM users WHERE username = ?").bind(username).first() : null;
  // Simulated accounts can't be found or added by real users.
  if (t && t.is_demo && path !== "/api/friends/remove") return json({ error: "not_found", message: "No one has that username." }, 404);

  if (path === "/api/friends/add") {
    if (!t) return json({ error: "not_found", message: "No one has that username." }, 404);
    if (Number(t.id) === Number(me.id)) return json({ error: "self", message: "That's your own username." }, 400);
    const ex = await env.DB.prepare(
      "SELECT requester, status FROM friends WHERE (requester = ? AND addressee = ?) OR (requester = ? AND addressee = ?)"
    ).bind(me.id, t.id, t.id, me.id).first();
    if (ex) {
      if (ex.status === "accepted") return json({ status: "already", message: "You're already friends." });
      if (Number(ex.requester) === Number(me.id)) return json({ status: "waiting", message: "You already sent a request to @" + t.username + "." });
      await env.DB.prepare("UPDATE friends SET status = 'accepted' WHERE requester = ? AND addressee = ?").bind(t.id, me.id).run();
      return json({ status: "accepted", message: "You and @" + t.username + " are now friends." });
    }
    await env.DB.prepare("INSERT INTO friends (requester, addressee, status, created) VALUES (?, ?, 'pending', ?)").bind(me.id, t.id, Date.now()).run();
    return json({ status: "sent", message: "Request sent to @" + t.username + "." });
  }

  if (!t) return json({ error: "not_found", message: "No one has that username." }, 404);
  if (path === "/api/friends/accept") {
    const r = await env.DB.prepare("UPDATE friends SET status = 'accepted' WHERE requester = ? AND addressee = ? AND status = 'pending'").bind(t.id, me.id).run();
    if (!r.meta || !r.meta.changes) return json({ error: "not_found", message: "That request is gone." }, 404);
    return json({ ok: true });
  }
  if (path === "/api/friends/remove") {
    await env.DB.prepare("DELETE FROM friends WHERE (requester = ? AND addressee = ?) OR (requester = ? AND addressee = ?)").bind(me.id, t.id, t.id, me.id).run();
    return json({ ok: true });
  }
  return json({ error: "not_found" }, 404);
}


/* ---------- crews ---------- */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CREWS = 5, MAX_MEMBERS = 12, CREW_DAYS = 45, MAX_HABITS = 6;
function newCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(b).map((x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
}
async function isMember(env, crewId, userId) {
  return !!(await env.DB.prepare("SELECT 1 AS x FROM crew_members WHERE crew_id = ? AND user_id = ?").bind(crewId, userId).first());
}
async function crewsRoute(path, request, env) {
  const me = await currentUser(request, env);
  if (!me) return json({ error: "unauthorized" }, 401);

  if (path === "/api/crews") {
    const res = await env.DB.prepare(
      "SELECT c.id AS id, c.name AS name, c.code AS code, c.spot AS spot, c.owner AS owner, " +
      "(SELECT COUNT(*) FROM crew_members x WHERE x.crew_id = c.id) AS n " +
      "FROM crews c JOIN crew_members m ON m.crew_id = c.id WHERE m.user_id = ? ORDER BY c.created"
    ).bind(me.id).all();
    return json({ crews: (res.results || []).map((r) => ({ id: Number(r.id), name: r.name, code: r.code, spot: r.spot || "", members: Number(r.n), mine: Number(r.owner) === Number(me.id) })) });
  }

  if (path === "/api/crews/view") {
    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || !(await isMember(env, id, me.id))) return json({ error: "not_found", message: "You're not in that crew." }, 404);
    const crew = await env.DB.prepare("SELECT id, name, code, spot FROM crews WHERE id = ?").bind(id).first();
    const since = Date.now() - CREW_DAYS * 86400000;
    const res = await env.DB.prepare(
      "SELECT u.username AS username, u.name AS name, u.pic AS pic, s.json AS json FROM crew_members m " +
      "JOIN users u ON u.id = m.user_id LEFT JOIN states s ON s.user_id = u.id WHERE m.crew_id = ? ORDER BY m.joined"
    ).bind(id).all();
    const members = (res.results || []).slice(0, MAX_MEMBERS).map((r) => {
      const sh = shareState(r.json, since);
      return { username: r.username, name: r.name || "", pic: r.pic || "", goals: sh.goals, log: sh.log };
    });
    const ch = await env.DB.prepare(
      "SELECT fu.username AS from_name, tu.username AS to_name, c.ts AS ts FROM cheers c " +
      "JOIN users fu ON fu.id = c.from_user JOIN users tu ON tu.id = c.to_user WHERE c.crew_id = ? AND c.ts >= ?"
    ).bind(id, since).all();
    const hb = await env.DB.prepare("SELECT id, name, created_by FROM crew_habits WHERE crew_id = ? ORDER BY created").bind(id).all();
    const owner = await env.DB.prepare("SELECT owner FROM crews WHERE id = ?").bind(id).first();
    return json({
      habits: (hb.results || []).map((r) => ({ id: Number(r.id), name: r.name, mine: Number(r.created_by) === Number(me.id) || (owner && Number(owner.owner) === Number(me.id)) })),
      crew: { id: Number(crew.id), name: crew.name, code: crew.code, spot: crew.spot || "" },
      me: me.username, members,
      cheers: (ch.results || []).map((r) => ({ from: r.from_name, to: r.to_name, ts: Number(r.ts) })),
    });
  }

  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request", message: "Something went wrong. Try again." }, 400); }

  if (path === "/api/crews/create") {
    const name = String(b.name || "").trim().slice(0, 30), spot = String(b.spot || "").trim().slice(0, 40);
    if (!name) return json({ error: "bad_request", message: "Give your crew a name." }, 400);
    const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM crew_members WHERE user_id = ?").bind(me.id).first();
    if (Number(mine.n) >= MAX_CREWS) return json({ error: "limit", message: "You're in " + MAX_CREWS + " crews, which is the most. Leave one to make another." }, 400);
    let id = null, code = "";
    for (let i = 0; i < 6 && !id; i++) {
      code = newCode();
      try {
        const r = await env.DB.prepare("INSERT INTO crews (name, code, spot, owner, created) VALUES (?, ?, ?, ?, ?)").bind(name, code, spot, me.id, Date.now()).run();
        id = r.meta && r.meta.last_row_id;
      } catch (e) { /* code already used, try another */ }
    }
    if (!id) return json({ error: "server", message: "Couldn't make a crew right now. Try again." }, 500);
    await env.DB.prepare("INSERT INTO crew_members (crew_id, user_id, joined) VALUES (?, ?, ?)").bind(id, me.id, Date.now()).run();
    return json({ id: Number(id), code, name, message: "Crew made. Share the code " + code + " with your people." });
  }

  if (path === "/api/crews/join") {
    const code = String(b.code || "").trim().toUpperCase();
    const crew = /^[A-Z0-9]{6}$/.test(code) ? await env.DB.prepare("SELECT id, name FROM crews WHERE code = ?").bind(code).first() : null;
    if (!crew) return json({ error: "not_found", message: "No crew has that code. Check it and try again." }, 404);
    if (await isMember(env, crew.id, me.id)) return json({ id: Number(crew.id), message: "You're already in " + crew.name + "." });
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM crew_members WHERE crew_id = ?").bind(crew.id).first();
    if (Number(cnt.n) >= MAX_MEMBERS) return json({ error: "full", message: crew.name + " is full (" + MAX_MEMBERS + " people)." }, 400);
    const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM crew_members WHERE user_id = ?").bind(me.id).first();
    if (Number(mine.n) >= MAX_CREWS) return json({ error: "limit", message: "You're in " + MAX_CREWS + " crews, which is the most. Leave one first." }, 400);
    await env.DB.prepare("INSERT INTO crew_members (crew_id, user_id, joined) VALUES (?, ?, ?)").bind(crew.id, me.id, Date.now()).run();
    return json({ id: Number(crew.id), message: "You joined " + crew.name + "." });
  }

  if (path === "/api/crews/leave") {
    const id = Number(b.id);
    if (!Number.isInteger(id)) return json({ error: "bad_request" }, 400);
    await env.DB.prepare("DELETE FROM crew_members WHERE crew_id = ? AND user_id = ?").bind(id, me.id).run();
    await env.DB.prepare("DELETE FROM cheers WHERE crew_id = ? AND (from_user = ? OR to_user = ?)").bind(id, me.id, me.id).run();
    const left = await env.DB.prepare("SELECT user_id FROM crew_members WHERE crew_id = ? ORDER BY joined LIMIT 1").bind(id).first();
    if (!left) {
      await env.DB.prepare("DELETE FROM crews WHERE id = ?").bind(id).run();
      await env.DB.prepare("DELETE FROM crew_habits WHERE crew_id = ?").bind(id).run();
      await env.DB.prepare("DELETE FROM cheers WHERE crew_id = ?").bind(id).run();
    } else {
      await env.DB.prepare("UPDATE crews SET owner = ? WHERE id = ? AND owner = ?").bind(left.user_id, id, me.id).run();
    }
    return json({ ok: true });
  }

  if (path === "/api/crews/habit/add") {
    const id = Number(b.id), name = String(b.name || "").trim().slice(0, 40);
    if (!Number.isInteger(id) || !(await isMember(env, id, me.id))) return json({ error: "not_found", message: "You're not in that crew." }, 404);
    if (!name) return json({ error: "bad_request", message: "Name the habit, like Gym or Read 20 pages." }, 400);
    const have = await env.DB.prepare("SELECT id, name FROM crew_habits WHERE crew_id = ?").bind(id).all();
    const list = have.results || [];
    const dupe = list.find((r) => String(r.name).toLowerCase() === name.toLowerCase());
    if (dupe) return json({ id: Number(dupe.id), name: dupe.name, message: "Your crew already has that habit." });
    if (list.length >= MAX_HABITS) return json({ error: "limit", message: "A crew can have " + MAX_HABITS + " habits. Remove one to add another." }, 400);
    const r = await env.DB.prepare("INSERT INTO crew_habits (crew_id, name, created_by, created) VALUES (?, ?, ?, ?)").bind(id, name, me.id, Date.now()).run();
    return json({ id: Number(r.meta && r.meta.last_row_id), name, message: "Habit added. Everyone can link a goal to it." });
  }

  if (path === "/api/crews/habit/remove") {
    const id = Number(b.id), hid = Number(b.habit);
    if (!Number.isInteger(id) || !Number.isInteger(hid) || !(await isMember(env, id, me.id))) return json({ error: "not_found" }, 404);
    const hbt = await env.DB.prepare("SELECT created_by FROM crew_habits WHERE id = ? AND crew_id = ?").bind(hid, id).first();
    const owner = await env.DB.prepare("SELECT owner FROM crews WHERE id = ?").bind(id).first();
    if (!hbt) return json({ ok: true });
    if (Number(hbt.created_by) !== Number(me.id) && !(owner && Number(owner.owner) === Number(me.id))) return json({ error: "forbidden", message: "Only the person who added a habit, or the crew owner, can remove it." }, 403);
    await env.DB.prepare("DELETE FROM crew_habits WHERE id = ? AND crew_id = ?").bind(hid, id).run();
    return json({ ok: true });
  }

  if (path === "/api/crews/cheer") {
    const id = Number(b.id), ts = Number(b.ts), to = cleanUsername(b.to);
    if (!Number.isInteger(id) || !Number.isFinite(ts) || ts < Date.now() - CREW_DAYS * 86400000 || ts > Date.now() + 86400000) return json({ error: "bad_request" }, 400);
    if (!(await isMember(env, id, me.id))) return json({ error: "not_found", message: "You're not in that crew." }, 404);
    const t = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(to).first();
    if (!t || Number(t.id) === Number(me.id) || !(await isMember(env, id, t.id))) return json({ error: "bad_request", message: "You can cheer other people in your crew." }, 400);
    await env.DB.prepare("INSERT OR IGNORE INTO cheers (crew_id, from_user, to_user, ts, created) VALUES (?, ?, ?, ?, ?)").bind(id, me.id, t.id, Math.round(ts), Date.now()).run();
    return json({ ok: true });
  }
  return json({ error: "not_found" }, 404);
}

/* ---------- AI plan maker ---------- */
async function makePlan(request, env) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: "not_configured" }, 501);
  // When accounts are set up, only signed-in people can spend API credit.
  if (env.DB) {
    await ensureSchema(env);
    if (!(await currentUser(request, env))) return json({ error: "unauthorized" }, 401);
  }

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: "bad_request" }, 400); }
  const goal = String(body.goal || "").trim().slice(0, 120);
  const days = Number(body.days);
  if (!goal || !Number.isInteger(days) || days < 3 || days > 90) return json({ error: "bad_request" }, 400);

  const why = String(body.why || "").trim().slice(0, 160);
  const levels = { new: "a complete beginner", some: "someone who has done a little of this before", exp: "already experienced" };
  const level = levels[body.level] || "";
  const minutes = [5, 15, 30, 60].includes(Number(body.minutes)) ? Number(body.minutes) : 20;
  const habit = body.habit === true;
  const prompt =
    "You are a practical coach. The person's goal: \"" + goal + "\".\n" +
    (why ? "Why it matters to them: \"" + why + "\".\n" : "") +
    (level ? "They are " + level + ".\n" : "") +
    "They can spend about " + minutes + " minutes a day.\n" +
    "Break it into exactly " + days + " daily steps, one per day, in order. Each step is a small, concrete action " +
    "that fits in about " + minutes + " minutes, builds on the day before, and is written as an instruction (for example " +
    "\"Read 20 pages of your book\"). Keep each step under 60 characters. " +
    (habit
      ? "This is an ongoing habit with no end date, not a project. Ease in gradually so it feels doable, and make the final step the steady daily action they will keep repeating after the plan ends (not a wrap-up or review).\n"
      : "Make the last day a short review or wrap-up.\n") +
    "Reply with JSON only, no other text, in this shape: {\"steps\":[\"...\"]}";

  let res;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 4500, messages: [{ role: "user", content: prompt }] }),
    });
  } catch (e) { return json({ error: "upstream" }, 502); }
  if (!res.ok) {
    let detail = ""; try { detail = JSON.stringify(await res.json()).toLowerCase(); } catch (e) {}
    const kind = res.status === 401 ? "bad_key"
      : /credit|billing|balance/.test(detail) ? "no_credit"
      : res.status === 429 ? "rate_limited"
      : res.status === 404 ? "bad_model" : "upstream";
    return json({ error: kind, status: res.status }, 502);
  }

  const data = await res.json();
  const text = (data.content || []).map((b) => b.text || "").join("");
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return json({ error: "parse" }, 502);
  let steps;
  try { steps = JSON.parse(match[0]).steps; } catch (e) { return json({ error: "parse" }, 502); }
  if (!Array.isArray(steps) || !steps.length) return json({ error: "parse" }, 502);
  steps = steps.slice(0, days).map((s) => String(s).trim().slice(0, 80));
  return json({ steps });
}

/* ---------- router ---------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(request);

    try {
      // Block cross-site writes.
      if (request.method !== "GET") {
        const origin = request.headers.get("origin");
        if (origin && origin !== url.origin) return json({ error: "forbidden" }, 403);
      }

      if (path === "/api/plan") {
        if (request.method !== "POST") return json({ error: "method" }, 405);
        return await makePlan(request, env);
      }

      const accountRoutes = {
        "/api/signup": "POST", "/api/login": "POST", "/api/logout": "POST", "/api/me": "GET", "/api/admin/users": "GET", "/api/compare": "GET", "/api/wrapped": "POST", "/api/admin/demo/seed": "POST", "/api/admin/demo/reset": "POST", "/api/admin/settings": "POST", "/api/state": "PUT", "/api/profile": "PUT",
        "/api/crews": "GET", "/api/crews/view": "GET", "/api/crews/create": "POST", "/api/crews/join": "POST", "/api/crews/leave": "POST", "/api/crews/cheer": "POST", "/api/crews/habit/add": "POST", "/api/crews/habit/remove": "POST",
        "/api/friends": "GET", "/api/friends/lookup": "GET", "/api/friends/profile": "GET", "/api/friends/feed": "GET", "/api/friends/add": "POST", "/api/friends/accept": "POST", "/api/friends/remove": "POST",
      };
      if (accountRoutes[path]) {
        if (!env.DB) return json({ error: "not_configured" }, 501);
        if (request.method !== accountRoutes[path]) return json({ error: "method" }, 405);
        await ensureSchema(env);
        if (path === "/api/signup") return await signup(request, env);
        if (path === "/api/login") return await login(request, env);
        if (path === "/api/logout") return await logout(request, env);
        if (path === "/api/me") return await me(request, env);
        if (path === "/api/admin/users") return await adminUsers(request, env);
        if (path === "/api/compare") return await compareRoute(request, env);
        if (path === "/api/wrapped") return await wrappedRoute(request, env);
        if (path.indexOf("/api/admin/") === 0) return await demoAdmin(path, request, env);
        if (path === "/api/profile") return await putProfile(request, env);
        if (path.indexOf("/api/friends") === 0) return await friendsRoute(path, request, env);
        if (path.indexOf("/api/crews") === 0) return await crewsRoute(path, request, env);
        return await putState(request, env);
      }
      return json({ error: "not_found" }, 404);
    } catch (e) {
      return json({ error: "server" }, 500);
    }
  },
};
