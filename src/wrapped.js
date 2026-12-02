/* AI-written Wrapped. The app computes every number; the model only writes sentences from them,
   and the server rejects any text that uses a number, name or phrase it was not given. */

export function cleanFacts(v, depth = 0) {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v.slice(0, 200);
  if (depth > 5) return null;
  if (Array.isArray(v)) return v.slice(0, 12).map((x) => cleanFacts(x, depth + 1));
  if (typeof v === "object") {
    const o = {}; let n = 0;
    for (const k of Object.keys(v)) { if (n++ >= 40) break; o[String(k).slice(0, 40)] = cleanFacts(v[k], depth + 1); }
    return o;
  }
  return null;
}

const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30,
  second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
// Digits and number words both count, so "third most" can't slip through when the rank isn't 3.
const numTokens = (text) => {
  const s = String(text), out = (s.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((t) => t.replace(/,/g, ""));
  for (const m of s.toLowerCase().match(/[a-z]+/g) || []) if (WORDS[m]) out.push(String(WORDS[m]));
  return out;
};
export function allowedNumbers(facts) {
  const set = new Set(["1"]);
  (function walk(v) {
    if (typeof v === "number") { set.add(String(v)); set.add(String(Math.round(v))); }
    else if (typeof v === "string") numTokens(v).forEach((t) => set.add(t));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  })(facts);
  return set;
}

export function isMinimal(facts) { return !facts || !facts.overall || Number(facts.overall.checkins) < 3; }

export function buildPrompt(facts, minimal) {
  const hasFriends = Array.isArray(facts.friends) && facts.friends.length > 0;
  const rules =
    "You write a short, warm, specific personal review of someone's " + (facts.period === "month" ? "month" : "week") + " using ONLY the facts below.\n" +
    "Rules:\n" +
    "- Every number and fact comes from the facts. Never invent, estimate, add up or recalculate a number. If you need a number that is not in the facts, leave it out.\n" +
    "- Warm, specific, short. Plain sentences, no emojis, no hype. Never shame anyone. Never say someone is behind, below, in the bottom half or rank people against each other.\n" +
    "- When a result is below the median or below plan, say they are \"building momentum\" and name one thing that went well.\n" +
    "- Do not mention any friend by name except inside crew_line.\n" +
    "- Refer to a goal by its name. Use the person's own \"why\" only when it is not null.\n";
  if (minimal) {
    return rules + "\nThere are very few check-ins, so write only a short encouraging headline and one concrete next_step.\n\nFacts:\n" + JSON.stringify(facts) +
      "\n\nReturn ONLY JSON: {\"headline\": string (max 90 chars), \"next_step\": string (max 140 chars)}";
  }
  return rules +
    "- Goals have onPace (true/false, computed for you). Do not decide pace yourself; just write around it.\n" +
    "- compare.sample = true means the comparison group is sample accounts, so write \"the sample group\" and never \"people\" or \"others\" for that goal.\n" +
    "- Only mention friends if the friends list has entries.\n\nFacts:\n" + JSON.stringify(facts) +
    "\n\nReturn ONLY JSON in this shape:\n{\n  \"headline\": one line summing up the period (max 90 chars),\n" +
    "  \"goals\": [{\"id\": goal id from the facts, \"blurb\": 1-2 sentences on what they did and where the goal stands (max 200 chars), \"on_pace\": boolean}],\n" +
    "  \"insight\": one pattern, such as which weekday they do best or how they compare with the previous period (max 160 chars),\n" +
    "  \"crew_line\": " + (hasFriends ? "one sentence about friends: \"matched\" when yourDaysMinusTheirs is 0 or \"ahead by N days\" when positive; when negative say you are cheering them on; no ranking (max 160 chars)" : "null") + ",\n" +
    "  \"compare_lines\": [{\"goal_id\": id, \"line\": one encouraging sentence for each goal whose compare.available is true (max 180 chars)}],\n" +
    "  \"next_step\": one concrete suggestion for next " + (facts.period === "month" ? "month" : "week") + " (max 140 chars)\n}";
}

const BAD = /\b(behind|bottom|worst|worse|lagging|failing|failed|lazy|slacking|loser|pathetic|disappointing)\b/i;

export function validate(text, facts, minimal) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) return { error: "parse" };
  let j; try { j = JSON.parse(m[0]); } catch (e) { return { error: "parse" }; }
  const str = (v, max) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);
  const headline = str(j.headline, 140), next_step = str(j.next_step, 200);
  if (!headline || !next_step) return { error: "invalid" };
  const out = { headline, next_step, minimal: !!minimal };
  const texts = [headline, next_step];
  if (!minimal) {
    const gById = new Map((facts.goals || []).map((g) => [String(g.id), g]));
    out.goals = [];
    for (const g of Array.isArray(j.goals) ? j.goals : []) {
      const f = g && gById.get(String(g.id)), blurb = f && str(g.blurb, 260);
      if (f && blurb) { out.goals.push({ id: String(f.id), blurb, on_pace: f.onPace === true }); texts.push(blurb); }   // pace comes from our numbers, not the model
    }
    out.insight = str(j.insight, 220) || "";
    if (out.insight) texts.push(out.insight);
    out.compare_lines = [];
    for (const c of Array.isArray(j.compare_lines) ? j.compare_lines : []) {
      const f = c && gById.get(String(c.goal_id)), line = f && f.compare && f.compare.available && str(c.line, 240);
      if (f && line) { out.compare_lines.push({ goal_id: String(f.id), line }); texts.push(line); }
    }
    const hasFriends = Array.isArray(facts.friends) && facts.friends.length > 0;
    out.crew_line = hasFriends ? (str(j.crew_line, 240) || null) : null;
  }
  const crew = out.crew_line ? [out.crew_line] : [];
  const allowed = allowedNumbers(facts);
  for (const t of texts.concat(crew)) {
    if (BAD.test(t)) return { error: "tone" };
    for (const n of numTokens(t)) if (!allowed.has(n)) return { error: "numbers", detail: n };
  }
  for (const f of facts.friends || []) {                      // friends' names stay out of everything but crew_line
    const nm = String(f.firstName || "").trim();
    if (nm.length > 1 && texts.some((t) => new RegExp("\\b" + nm.replace(/[^\w]/g, "") + "\\b", "i").test(t))) return { error: "names" };
  }
  return { ok: out };
}
