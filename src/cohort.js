/* Anonymous comparison: one row per user goal (category, plan length, start, weekly completion).
   Only aggregates ever leave the server; no other user's goal text, name or data is returned. */

export const CATEGORIES = ["fitness", "study", "reading", "sleep", "mindfulness", "money", "creative", "career", "social", "health", "other"];
const RELATED = {
  fitness: ["health", "sleep"], health: ["fitness", "sleep", "mindfulness"], sleep: ["health", "mindfulness"],
  mindfulness: ["sleep", "health"], study: ["reading", "career"], reading: ["study", "creative"],
  career: ["study", "money"], money: ["career"], creative: ["reading", "social"], social: ["creative", "mindfulness"], other: [],
};
const KEYWORDS = [
  ["fitness", /gym|run|jog|workout|lift|exercise|push-?up|pull-?up|walk|steps|yoga|swim|cardio|stretch|sport|bike|cycl/i],
  ["reading", /read|book|pages|chapter/i],
  ["study", /study|homework|class|course|exam|learn|flashcard|language|practice|math|assignment/i],
  ["sleep", /sleep|bed\b|bedtime|wake|nap/i],
  ["mindfulness", /medit|mindful|breath|journal|gratitude|pray/i],
  ["money", /save|saving|budget|money|spend|invest|debt/i],
  ["creative", /write|writing|draw|paint|music|guitar|piano|art|sketch|photo|create/i],
  ["career", /resume|job|career|interview|network|linkedin|apply|portfolio|skill/i],
  ["social", /friend|call|family|text|reach out|social|meet/i],
  ["health", /water|hydrat|eat|meal|vegetable|diet|vitamin|medic|doctor|floss|sugar/i],
];
export function guessCategory(name) {
  const t = String(name || "");
  for (const [c, re] of KEYWORDS) if (re.test(t)) return c;
  return "other";
}

const TZ_MS = 6 * 3600000;   // approximate: day boundaries assume US Central time
const dayOf = (ts) => Math.floor((ts - TZ_MS) / 86400000);
const sc = (a) => (a === "Yes" ? 1 : a === "Partly" ? 0.5 : 0);

export function cohortRows(stateText, nowMs) {
  let s; try { s = JSON.parse(stateText); } catch (e) { return []; }
  if (!s || !Array.isArray(s.goals)) return [];
  const log = Array.isArray(s.log) ? s.log : [];
  const nowN = dayOf(nowMs), out = [];
  for (const g of s.goals.slice(0, 10)) {
    if (!g || typeof g.start !== "string" || !/^\d{4}-\d\d-\d\d$/.test(g.start)) continue;
    const startN = Math.floor(Date.parse(g.start + "T00:00:00Z") / 86400000);
    if (!Number.isFinite(startN)) continue;
    const perDay = {};
    for (const e of log) {
      if (String(e.gid) !== String(g.id)) continue;
      const n = dayOf(Number(e.ts) || 0);
      if (n >= startN && n <= nowN) perDay[n] = e;                       // last answer of the day wins
    }
    const last = perDay[nowN] ? nowN : nowN - 1, elapsed = Math.min(35, last - startN + 1);
    if (elapsed < 1) continue;
    const weeks = [];
    for (let w = 0; w * 7 < elapsed; w++) {
      let c = 0, sSum = 0;
      for (let d = 0; d < 7 && w * 7 + d < elapsed; d++) {
        const e = perDay[startN + w * 7 + d];
        if (e && (e.answer === "Yes" || e.answer === "Partly")) c++;
        if (e) sSum += sc(e.answer);
      }
      weeks.push({ d: Math.min(7, elapsed - w * 7), c, s: sSum });
    }
    out.push({
      goal_id: String(g.id), start: g.start,
      category: CATEGORIES.includes(g.category) ? g.category : guessCategory(g.goal),
      difficulty: ["easy", "medium", "hard"].includes(g.difficulty) ? g.difficulty : "medium",
      plan_days: Number(g.plan_days) || (Array.isArray(g.plan) ? g.plan.length : 0),
      weeks,
    });
  }
  return out;
}

export function cohortStatements(env, userId, rows, nowMs) {
  const st = [env.DB.prepare("DELETE FROM goal_cohort WHERE user_id = ?").bind(userId)];
  for (const r of rows) {
    st.push(env.DB.prepare(
      "INSERT INTO goal_cohort (user_id, goal_id, category, difficulty, plan_days, start, weeks, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(userId, r.goal_id, r.category, r.difficulty, r.plan_days, r.start, JSON.stringify(r.weeks), nowMs));
  }
  return st;
}
export async function updateCohort(env, userId, stateText) {
  const now = Date.now();
  await env.DB.batch(cohortStatements(env, userId, cohortRows(stateText, now), now));
}

async function getSetting(env, key, dflt) {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = ?").bind(key).first();
  return r ? r.value : dflt;
}
export async function minCohort(env) { const n = parseInt(await getSetting(env, "min_cohort", "30"), 10); return n >= 2 ? n : 30; }

const median = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const stat = (weeks, k) => {
  let d = 0, s = 0, c = 0;
  for (const w of weeks.slice(0, k)) { d += w.d; s += w.s; c += w.c; }
  return { pct: d ? s / d * 100 : 0, days: c };
};

export async function compare(env, me, includeDemo) {
  const min = await minCohort(env);
  const mine = (await env.DB.prepare("SELECT goal_id, category, plan_days, weeks FROM goal_cohort WHERE user_id = ?").bind(me.id).all()).results || [];
  const comparisons = [];
  for (const row of mine) {
    let weeks; try { weeks = JSON.parse(row.weeks); } catch (e) { continue; }
    const k = Math.min(4, weeks.length); if (!k) continue;
    const my = stat(weeks, k), p = Number(row.plan_days) || 0;
    const lo = p ? Math.floor(p * 0.75) : 0, hi = p ? Math.ceil(p * 1.25) : 0;
    let found = null, widened = false;
    for (const cats of [[row.category], [row.category].concat(RELATED[row.category] || [])]) {
      if (widened && cats.length === 1) break;
      const q = "SELECT gc.user_id AS uid, gc.weeks AS weeks, u.is_demo AS demo FROM goal_cohort gc JOIN users u ON u.id = gc.user_id " +
        "WHERE gc.category IN (" + cats.map(() => "?").join(",") + ") AND gc.plan_days BETWEEN ? AND ? AND gc.user_id != ? AND u.cmp_out = 0" + (includeDemo ? "" : " AND u.is_demo = 0");
      const res = (await env.DB.prepare(q).bind(...cats, lo, hi, me.id).all()).results || [];
      const byUser = new Map();
      for (const r of res) {
        let w; try { w = JSON.parse(r.weeks); } catch (e) { continue; }
        if (w.length < k || byUser.has(r.uid)) continue;                 // same days-since-start window; one goal per person
        byUser.set(r.uid, { st: stat(w, k), demo: !!r.demo });
      }
      if (byUser.size >= min) { found = [...byUser.values()]; break; }
      widened = true;
    }
    if (!found) { comparisons.push({ goalId: row.goal_id, category: row.category, available: false, minCohort: min }); continue; }
    const pcts = found.map((x) => x.st.pct), below = pcts.filter((v) => v < my.pct).length, eq = pcts.filter((v) => v === my.pct).length;
    const demoCount = found.filter((x) => x.demo).length;
    comparisons.push({
      goalId: row.goal_id, category: row.category, available: true, widened: !!widened, weeks: k, minCohort: min,
      cohortSize: found.length, medianPct: Math.round(median(pcts)), myPct: Math.round(my.pct),
      percentile: Math.round(100 * (below + 0.5 * eq) / found.length), medianDays: Math.round(median(found.map((x) => x.st.days)) * 10) / 10, myDays: my.days,
      // Anonymous shape of the group: a 10-bucket histogram of completion % and the check-in days the top 10% reached. No individual rows.
      hist: (() => { const hs = Array(10).fill(0); pcts.forEach((v) => { hs[Math.min(9, Math.floor(v / 10))]++; }); return hs; })(),
      myBucket: Math.min(9, Math.floor(my.pct / 10)),
      top10Days: (() => { const d = found.map((x) => x.st.days).sort((a, b) => b - a); return d[Math.max(0, Math.ceil(d.length * 0.1) - 1)]; })(),
      daysRank: (() => { const rank = 1 + found.filter((x) => x.st.days > my.days).length, outOf = found.length + 1; return { rank, outOf, highlight: rank <= 3 || rank / outOf <= 0.1 }; })(),
      simulated: demoCount > 0, simulatedCount: demoCount,
    });
  }
  return { minCohort: min, includeDemo: !!includeDemo, comparisons };
}
