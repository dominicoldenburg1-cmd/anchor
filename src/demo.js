/* Sample demo accounts. Every one is is_demo = 1, has a "demo_" username and a random hash nobody
   knows (so it can never be logged into). The app marks them with a "Sample" badge. */
import { cohortRows, cohortStatements } from "./cohort.js";

const FIRST = ["Maya","Liam","Noor","Mateo","Ava","Jonas","Priya","Ethan","Zara","Lucas","Amara","Owen","Sofia","Kai","Leila","Diego","Ruth","Theo","Imani","Felix","Nina","Caleb","Yuki","Hana","Omar","Elise","Marcus","Tessa","Rohan","Gia","Ben","Camila","Dev","Alma","Jude","Mira","Andre","Ivy","Sam","Lena","Nico","Rosa","Eli","Tara","Arjun","June","Cole","Dina","Remy","Paige","Hugo","Aisha","Wes","Lila","Tomas","Cora","Isaac","Selma","Finn","Anika","Joel","Bea","Rafa","Willa","Dante","Esme","Kofi","Maren","Pablo","Nadia","Reed","Faith","Idris","Clara","Gabe","Sunny","Ravi","Opal","Enzo","Greta","Malik","Poppy","Jacob","Yara","Leo","Vera","Sage","Hiro","Daria","Tobias","Wren","Amir","Lucia","Beau","Talia","Ozzie","Rina","Cyrus","Joy","Milo","Kira","Abel","Neve"];
const LAST = "ABCDEFGHJKLMNOPRSTVW".split("");

// Goal templates: name, why, what Partly means, and a short ladder of steps stretched across the plan.
const T = {
  fitness: [
    ["Work out 4 times a week", "More energy for the day", "A short walk or 10 minutes of movement", ["Put on workout clothes and do 10 minutes", "Do a 20 minute workout", "Do a 30 minute workout", "Do a full 40 minute session"]],
    ["Run a 5K", "Finish a race this spring", "Run or walk at least 10 minutes", ["Walk and jog for 15 minutes", "Jog 20 minutes without stopping", "Run 2 miles", "Run 3 miles"]],
    ["Lift weights", "Get stronger and feel it", "Do at least one set", ["Do 2 warm-up sets", "Do 3 sets of 8 on a main lift", "Do a full upper body day", "Do a full lower body day"]],
    ["Walk 8,000 steps", "Clear my head midday", "Walk 15 minutes", ["Walk 10 minutes after lunch", "Walk 20 minutes", "Walk 30 minutes", "Take a 45 minute walk"]],
    ["Stretch every morning", "Stop waking up stiff", "Stretch for 3 minutes", ["Stretch 3 minutes", "Stretch 5 minutes", "Stretch 8 minutes", "Stretch 10 minutes"]],
    ["Do 20 push-ups a day", "Prove I can stick with it", "Do 5 push-ups", ["Do 5 push-ups", "Do 10 push-ups", "Do 15 push-ups", "Do 20 push-ups"]],
  ],
  study: [
    ["Study for 45 minutes", "Raise my grade this semester", "Study 15 minutes", ["Review notes for 15 minutes", "Study 25 minutes with a timer", "Study 35 minutes", "Study 45 minutes"]],
    ["Review flashcards", "Remember what I learn", "Do 5 cards", ["Make 10 flashcards", "Review 20 cards", "Review 30 cards", "Review the full deck"]],
    ["Practice Spanish", "Talk with my grandmother", "Do one short exercise", ["Learn 5 new words", "Do one lesson", "Write 3 sentences", "Have a short chat practice"]],
    ["Finish homework before dinner", "Stop the late-night scramble", "Start one assignment", ["Pick the first assignment and start", "Finish one assignment", "Finish all of today's work", "Review it once before submitting"]],
    ["Work through practice problems", "Feel ready for the exam", "Do 2 problems", ["Do 3 easy problems", "Do 5 problems", "Do a timed set", "Do a mini practice test"]],
    ["Learn to code a little each day", "Build a small project", "Read one lesson", ["Complete one short lesson", "Write a small function", "Fix one bug", "Add one feature to my project"]],
  ],
  reading: [
    ["Read 20 pages", "Read more books and fewer feeds", "Read for 5 minutes", ["Read 5 pages", "Read 10 pages", "Read 15 pages", "Read 20 pages"]],
    ["Read before bed", "Wind down without my phone", "Read one page", ["Read 1 chapter section", "Read 10 minutes", "Read 15 minutes", "Read 20 minutes"]],
    ["Finish one book this month", "Finally get through my pile", "Read for 10 minutes", ["Read 15 pages", "Read 20 pages", "Read 25 pages", "Read 30 pages"]],
    ["Read the news thoughtfully", "Understand what is going on", "Read one article", ["Read one long article", "Read two articles", "Read and write one takeaway", "Read and share one idea"]],
    ["Listen to an audiobook on my commute", "Make the drive count", "Listen for 10 minutes", ["Listen 15 minutes", "Listen 25 minutes", "Listen 35 minutes", "Listen for the whole commute"]],
  ],
  sleep: [
    ["In bed by 10:30", "Wake up less tired", "In bed by 11:15", ["Set a wind-down alarm", "Phone down at 10", "In bed by 10:45", "In bed by 10:30"]],
    ["No screens after 10", "Fall asleep faster", "Screens off by 10:30", ["Screens off by 11", "Screens off by 10:30", "Screens off by 10:15", "Screens off by 10"]],
    ["Wake up at 6:30", "Have a calm morning", "Up within 30 minutes of my alarm", ["Wake at 7:15", "Wake at 7:00", "Wake at 6:45", "Wake at 6:30"]],
  ],
  mindfulness: [
    ["Meditate 10 minutes", "Feel calmer through the day", "Meditate 3 minutes", ["Sit and breathe 3 minutes", "Meditate 5 minutes", "Meditate 8 minutes", "Meditate 10 minutes"]],
    ["Write in my journal", "Know what I actually think", "Write one line", ["Write 2 sentences", "Write a short paragraph", "Write about today", "Write a full page"]],
    ["Write down three gratitudes", "Notice the good stuff", "Write one", ["Write one gratitude", "Write two", "Write three", "Write three with a reason"]],
  ],
  money: [
    ["Track every expense", "Know where my money goes", "Log the big ones", ["Log today's spending", "Log everything and tag it", "Review the week", "Review and adjust the budget"]],
    ["Save $10 a day", "Build an emergency fund", "Skip one purchase", ["Move $5 to savings", "Move $10 to savings", "Skip one impulse buy", "Check my savings total"]],
    ["No takeout on weekdays", "Save money and eat better", "Cook once instead of ordering", ["Plan tonight's dinner", "Cook a simple meal", "Prep tomorrow's lunch", "Cook and pack leftovers"]],
  ],
  creative: [
    ["Write 300 words", "Finish my short story", "Write 50 words", ["Write 100 words", "Write 200 words", "Write 300 words", "Write and revise a scene"]],
    ["Practice guitar", "Play a full song for friends", "Play for 5 minutes", ["Practice chords 10 minutes", "Practice a riff 15 minutes", "Play through a song", "Play the full song"]],
    ["Draw something small", "Get back into art", "Doodle for 5 minutes", ["Sketch for 10 minutes", "Draw one object", "Draw from a photo", "Finish a small piece"]],
    ["Take one photo I like", "Practice noticing", "Take one photo", ["Take 3 photos", "Edit one photo", "Shoot a themed set", "Share my favorite"]],
  ],
  career: [
    ["Apply to 2 jobs", "Land an internship", "Look at one posting", ["Find 3 postings", "Tailor my resume for one", "Apply to one", "Apply to two"]],
    ["Reach out to someone in my field", "Grow my network", "Draft one message", ["Find one person to contact", "Draft a short message", "Send it", "Follow up on a past message"]],
    ["Work on my portfolio", "Have something to show", "Spend 10 minutes on it", ["List my best projects", "Write one project summary", "Improve one page", "Get feedback on it"]],
  ],
  social: [
    ["Text one friend", "Stay close to people I care about", "Send a quick hello", ["Send a hello", "Ask how a friend is doing", "Suggest a plan", "Call instead of texting"]],
    ["Call family", "Keep in touch with home", "Send a message", ["Send a message", "Call for 5 minutes", "Call for 10 minutes", "Call for a long catch-up"]],
  ],
  health: [
    ["Drink 8 glasses of water", "Fewer headaches, more focus", "Drink 4 glasses", ["Fill a water bottle in the morning", "Drink 4 glasses", "Drink 6 glasses", "Drink 8 glasses"]],
    ["Eat a vegetable with every meal", "Feel better about food", "Eat one vegetable serving", ["Add a veggie to dinner", "Add a veggie to lunch", "Veggies at two meals", "Veggies at every meal"]],
    ["Floss and take vitamins", "Small habits that add up", "Do one of the two", ["Floss tonight", "Take vitamins with breakfast", "Do both", "Do both and log it"]],
  ],
};
// Weights chosen so fitness, study and reading each reach 20+ goals across 100 accounts.
const CAT_W = [["fitness", 24], ["study", 21], ["reading", 17], ["sleep", 8], ["mindfulness", 8], ["money", 6], ["creative", 7], ["career", 5], ["social", 2], ["health", 4]];
const STYLE_COUNTS = [["steady", 20], ["regular", 25], ["sporadic", 20], ["improving", 12], ["fading", 11], ["streaky", 12]];
const TIMES = [7.5, 12.5, 19.5];    // typical local hour: morning, lunch, evening
const TZ_H = 6;                     // local time is US Central; stored as UTC

function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const wpick = (r, pairs) => { let t = pairs.reduce((s, p) => s + p[1], 0) * r(); for (const [v, w] of pairs) { if ((t -= w) < 0) return v; } return pairs[0][0]; };
function shuffle(r, a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

// Everything below that is not a check-in is decided by the master seed, so the same seed always makes the same people.
export function plan(seed, total) {
  const r = mulberry32(seed), names = shuffle(r, FIRST).slice(0, total);
  const styles = shuffle(r, STYLE_COUNTS.flatMap(([s, n]) => Array(Math.round(n * total / 100)).fill(s)));
  while (styles.length < total) styles.push("regular");
  const people = names.map((first, i) => ({
    i, first, username: "demo_" + first.toLowerCase() + "_" + String(i + 1).padStart(2, "0"),
    name: first + " " + pick(r, LAST) + ".", style: styles[i], hour: pick(r, TIMES),
    rate: null, nGoals: wpick(r, [[1, 30], [2, 35], [3, 25], [4, 10]]),
  }));
  const pairs = new Set();
  while (pairs.size < 80) { const a = Math.floor(r() * total), b = Math.floor(r() * total); if (a !== b) pairs.add(Math.min(a, b) + "-" + Math.max(a, b)); }
  return { people, pairs: [...pairs].map((p) => p.split("-").map(Number)), sample: shuffle(r, [...Array(total).keys()]) };
}

function flagsFor(r, style, rate, n) {
  const p = []; let streakOn = r() < 0.5, left = 3 + Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 1; let pr;
    if (style === "improving") pr = 0.2 + 0.7 * t;
    else if (style === "fading") pr = 0.95 - 0.8 * t;
    else if (style === "streaky") { if (left-- <= 0) { streakOn = !streakOn; left = streakOn ? 3 + Math.floor(r() * 5) : 2 + Math.floor(r() * 4); } pr = streakOn ? 0.97 : 0.04; }
    else pr = rate;
    p.push({ on: r() < pr, pr });
  }
  return p;
}
function answerFor(r, level) {
  const x = r(), d = level === "high" ? [0.78, 0.95] : level === "medium" ? [0.5, 0.8] : [0.25, 0.65];
  return x < d[0] ? "Yes" : x < d[1] ? "Partly" : "No";
}

function buildUser(seed, person, now) {
  const r = mulberry32(seed + (person.i + 1) * 7919);
  const rate = { steady: 0.85 + r() * 0.1, regular: 0.6 + r() * 0.15, sporadic: 0.3 + r() * 0.2 }[person.style] || 0;
  const todayN = Math.floor((now - TZ_H * 3600000) / 86400000), cats = [], goals = [], log = [];
  while (cats.length < person.nGoals) { const c = wpick(r, CAT_W); if (!cats.includes(c)) cats.push(c); }
  cats.forEach((cat, k) => {
    const [name, why, partly, ladder] = pick(r, T[cat]);
    const planDays = pick(r, [14, 21, 30]), daysIn = 10 + Math.floor(r() * 21), startN = todayN - daysIn + 1;
    const id = "dg" + person.i + "_" + k, steps = [];
    for (let i = 0; i < planDays; i++) steps.push(ladder[Math.min(ladder.length - 1, Math.floor(i * ladder.length / planDays))]);
    const iso = new Date(startN * 86400000).toISOString().slice(0, 10);
    goals.push({ id, goal: name, why, partly, plan: steps, start: iso, category: cat, difficulty: pick(r, ["easy", "medium", "hard"]), plan_days: planDays });
    flagsFor(r, person.style, rate, daysIn).forEach((f, i) => {
      if (!f.on) return;
      const jitter = (r() + r() - 1) * 45 * 60000, ts = Math.round((startN + i) * 86400000 + (person.hour + TZ_H) * 3600000 + jitter);
      if (ts > now) return;
      const level = person.style === "steady" ? "high" : person.style === "regular" ? "medium" : person.style === "sporadic" ? "low" : person.style === "streaky" ? "medium" : f.pr >= 0.75 ? "high" : f.pr >= 0.45 ? "medium" : "low";
      log.push({ gid: id, goal: name, step: steps[Math.min(i, steps.length - 1)], answer: answerFor(r, level), ts });
    });
  });
  log.sort((a, b) => a.ts - b.ts);
  return { goals, log };
}

export async function seedDemo(env, o) {
  const now = Date.now(), total = 100, seed = Number.isFinite(o.seed) ? o.seed : 20261130;
  const parts = Math.max(1, Math.min(10, o.parts || 1)), part = Math.max(1, Math.min(parts, o.part || 1));
  const P = plan(seed, total), per = Math.ceil(total / parts), slice = P.people.slice((part - 1) * per, part * per);
  const stats = { users: 0, goals: 0, checkins: 0, byCategory: {}, friendLinks: 0 };
  const run = async (list) => { for (let i = 0; i < list.length; i += 25) await env.DB.batch(list.slice(i, i + 25)); };

  const users = [], states = [], cohort = [];
  for (const p of slice) {
    users.push(env.DB.prepare("INSERT OR IGNORE INTO users (username, salt, hash, created, name, pic, is_demo) VALUES (?, ?, ?, ?, ?, NULL, 1)")
      .bind(p.username, hex(16), hex(32), now - Math.floor((p.i * 37 % 40 + 1) * 86400000), p.name));
  }
  await run(users);
  // Re-seeding an older seed: keep names current (no label in the name; the app shows a "Sample" badge).
  await run(slice.map((p) => env.DB.prepare("UPDATE users SET name = ? WHERE username = ? AND is_demo = 1").bind(p.name, p.username)));
  const idRows = (await env.DB.prepare("SELECT id, username FROM users WHERE is_demo = 1").all()).results || [];
  const idOf = new Map(idRows.map((x) => [x.username, x.id]));
  for (const p of slice) {
    const id = idOf.get(p.username); if (!id) continue;
    const u = buildUser(seed, p, now), text = JSON.stringify({ goals: u.goals, log: u.log, seenAch: [], wsize: "lock", profile: { name: p.name, demo: true } });
    states.push(env.DB.prepare("INSERT OR REPLACE INTO states (user_id, json, updated) VALUES (?, ?, ?)").bind(id, text, now));
    for (const s of cohortStatements(env, id, cohortRows(text, now), now)) cohort.push(s);
    stats.users++; stats.goals += u.goals.length; stats.checkins += u.log.length;
    u.goals.forEach((g) => { stats.byCategory[g.category] = (stats.byCategory[g.category] || 0) + 1; });
  }
  await run(states); await run(cohort);

  let message = "Part " + part + " of " + parts + " done.";
  if (part === parts) {
    const links = [], t = now;
    const link = (a, b) => env.DB.prepare("INSERT OR IGNORE INTO friends (requester, addressee, status, created) SELECT a.id, b.id, 'accepted', ? FROM users a, users b WHERE a.username = ? AND b.username = ? AND a.is_demo = 1 AND b.is_demo = 1").bind(t, P.people[a].username, P.people[b].username);
    for (const [a, b] of P.pairs) links.push(link(a, b));
    stats.friendLinks = links.length;
    if (o.friendUsername) {
      // The real person adds them; demo accounts never send a request to a real user.
      const n = Math.max(1, Math.min(20, o.friendCount || 8));
      for (const i of P.sample.slice(0, n)) {
        links.push(env.DB.prepare("INSERT OR IGNORE INTO friends (requester, addressee, status, created) SELECT r.id, d.id, 'accepted', ? FROM users r, users d WHERE r.username = ? AND r.is_demo = 0 AND d.username = ? AND d.is_demo = 1").bind(t, o.friendUsername, P.people[i].username));
      }
      stats.realFriendLinks = n;
    }
    await run(links);
    const cur = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'min_cohort'").first();
    if (!cur) await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('min_cohort', ?)").bind(String(o.minCohort || 15)),
      env.DB.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('min_cohort_from_demo', '1')"),
    ]);
    message = "Seed complete.";
  }
  return { message, part, parts, ...stats };
}

export async function resetDemo(env) {
  const demo = "(SELECT id FROM users WHERE is_demo = 1)";
  const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE is_demo = 1").first();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM goal_cohort WHERE user_id IN " + demo),
    env.DB.prepare("DELETE FROM friends WHERE requester IN " + demo + " OR addressee IN " + demo),
    env.DB.prepare("DELETE FROM crew_members WHERE user_id IN " + demo),
    env.DB.prepare("DELETE FROM cheers WHERE from_user IN " + demo + " OR to_user IN " + demo),
    env.DB.prepare("DELETE FROM sessions WHERE user_id IN " + demo),
    env.DB.prepare("DELETE FROM states WHERE user_id IN " + demo),
    env.DB.prepare("DELETE FROM users WHERE is_demo = 1"),
    // Only the cohort size the seed itself set; a value you chose yourself stays.
    env.DB.prepare("DELETE FROM app_settings WHERE key = 'min_cohort' AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'min_cohort_from_demo')"),
    env.DB.prepare("DELETE FROM app_settings WHERE key = 'min_cohort_from_demo'"),
  ]);
  return { message: "Removed all simulated accounts and their data.", usersRemoved: cnt ? cnt.n : 0 };
}
