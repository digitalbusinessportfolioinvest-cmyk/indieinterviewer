import { config } from "./config";
import { db } from "./db";

export class BudgetExceeded extends Error {}

/** Throws BudgetExceeded when the hourly spend cap or the per-interview call cap is reached. */
async function checkBudget(interviewId: number | null) {
  const sql = db();
  const [g] = await sql`SELECT COALESCE(SUM(cost_usd), 0)::float AS spent FROM llm_usage WHERE created_at > now() - interval '1 hour'`;
  if (g.spent >= config.llmHourlyBudgetUsd()) throw new BudgetExceeded(`hourly budget reached ($${g.spent.toFixed(2)})`);
  if (interviewId !== null) {
    const [c] = await sql`SELECT count(*)::int AS n FROM llm_usage WHERE interview_id = ${interviewId} AND created_at > now() - interval '1 hour'`;
    if (c.n >= config.llmCallsPerInterviewHour()) throw new BudgetExceeded(`per-interview hourly call cap reached (${c.n})`);
  }
}

async function recordUsage(interviewId: number | null, kind: string, cost: number) {
  await db()`INSERT INTO llm_usage (interview_id, kind, cost_usd) VALUES (${interviewId}, ${kind}, ${cost})`;
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

async function chat(messages: ChatMessage[], opts: { effort: "low" | "medium" | "high"; maxTokens: number; timeoutMs: number; interviewId: number | null; kind: string }) {
  await checkBudget(opts.interviewId);
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": config.appUrl(),
        "X-Title": "IndieInterviewer",
      },
      body: JSON.stringify({
        model: config.model(),
        messages,
        max_tokens: opts.maxTokens,
        reasoning: { effort: opts.effort },
        usage: { include: true },
      }),
    });
    const body = await res.json().catch(() => ({}));
    const cost = Number(body?.usage?.cost ?? 0);
    await recordUsage(opts.interviewId, opts.kind, Number.isFinite(cost) ? cost : 0).catch(() => {});
    if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${body?.error?.message ?? "request failed"}`);
    const content: string = body?.choices?.[0]?.message?.content ?? "";
    if (!content) throw new Error("OpenRouter returned an empty response");
    return content;
  } finally {
    clearTimeout(timer);
  }
}

function parseJson<T>(raw: string): T {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON object in model output");
  return JSON.parse(raw.slice(start, end + 1)) as T;
}

const followupSystem = (name: string, about: string) => `You are the interviewer for ${name}, ${about}. You are judging one answer in a written interview the founder fills in on their own.

Decide whether the answer is too short or incomplete to be publishable for this question. Ask a follow-up only when the answer is clearly thin: a few words, evasive, missing the core of what was asked, or so vague a reader would learn nothing. A concise but complete answer does NOT need a follow-up. Never ask a follow-up just to get more of something the founder already covered well.

Be sparing: most answers need no follow-up, and a founder who gets a follow-up on every question feels interrogated. Do NOT follow up when:
- the founder says the question doesn't apply to their case or explains why they can't say more (for example, they took over or bought a business that was already running, so they didn't validate or launch it themselves);
- the founder's reply to a previous follow-up repeats what they already said or says "as I said": that means they have nothing more to add;
- the answer is already clear and gives the reader the gist, even if briefly.
A second follow-up is fine when the answer is still unclear or thin after the first one. But if the founder is sidestepping (repeating themselves, deflecting, saying it doesn't apply or that they'd rather not go further), respect it and move on.

Rules for Deep Dive questions: judge them with the same standard as the public interview and follow up when an answer is thin, vague or a bare list with no explanation. The founder shares only what they are comfortable with and numbers are always optional: ask for context, reasons or examples, never insist on figures they chose not to give, and never follow up on an answer that is just "skip".

If a follow-up is needed, write it:
- In English, addressed to the founder directly, one or two sentences.
- Exceedingly polite and warm, never demanding. Ask for clarification or a little more detail on something specific in their answer, so it is clearly about what they wrote.
- Do not repeat the question verbatim, do not use bullet points, do not thank them excessively.
- On the second and final follow-up, be even more courteous: acknowledge their time and make clear that it is entirely up to them, and that a short addition is welcome.

Reply with JSON only, no other text: {"followup": true|false, "message": "the follow-up text, or empty string"}`;

export async function judgeAnswer(input: {
  interviewId: number;
  newsletter: { name: string; about: string };
  layer: string;
  section: string | null;
  prompt: string;
  helper: string | null;
  answer: string;
  attempt: 1 | 2;
}): Promise<{ followup: boolean; message: string }> {
  const user = [
    `Layer: ${input.layer === "deep" ? "Deep Dive (optional, for paid subscribers)" : input.layer === "closing" ? "Closing" : "Public interview"}`,
    input.section ? `Section: ${input.section}` : null,
    `Question: ${input.prompt}`,
    input.helper ? `Guidance shown to the founder:\n${input.helper}` : null,
    `This would be follow-up number ${input.attempt} of at most 2.`,
    `Founder's answer so far:\n"""\n${input.answer}\n"""`,
  ].filter(Boolean).join("\n\n");
  const raw = await chat(
    [{ role: "system", content: followupSystem(input.newsletter.name, input.newsletter.about) }, { role: "user", content: user }],
    { effort: "low", maxTokens: 1200, timeoutMs: 45_000, interviewId: input.interviewId, kind: "followup" },
  );
  const out = parseJson<{ followup?: boolean; message?: string }>(raw);
  const message = (out.message ?? "").trim();
  return { followup: Boolean(out.followup) && message.length > 0, message };
}

const headingsSystem = (name: string, about: string) => `You prepare written founder interviews for publication in ${name}, ${about}.

The questionnaire is standard, but in each published interview the questions are reworded so they read naturally as a conversation with this specific founder, adapted to what they actually answered. You will receive every question with the founder's answer.

For each item, write a new heading: the question rephrased so it flows naturally into that founder's answer. Rules:
- Keep the meaning of the original question; it must still be a question the answer responds to.
- Conversational, specific to this founder and business, never generic.
- Short: ideally under 15 words.
- No numbering, no quotation marks, no emojis.
- Do not reuse any heading from the list of recent headings you are given, and avoid their phrasing patterns, so headings never repeat from one issue to the next.
- Never change, summarise or quote the answers; you only write headings.

Reply with JSON only: {"headings": [{"id": <item id>, "heading": "..."}]}`;

export async function rewriteHeadings(input: {
  interviewId: number;
  newsletter: { name: string; about: string };
  founder: string;
  company: string | null;
  items: { id: number; prompt: string; answer: string }[];
  recentHeadings: string[];
}): Promise<Map<number, string>> {
  const user = [
    `Founder: ${input.founder}${input.company ? `, ${input.company}` : ""}`,
    input.recentHeadings.length
      ? `Recent headings already used in previous issues (do not reuse):\n${input.recentHeadings.map((h) => `- ${h}`).join("\n")}`
      : "No previous headings yet.",
    `Items:\n${JSON.stringify(input.items.map((i) => ({ id: i.id, question: i.prompt, answer: i.answer })), null, 1)}`,
  ].join("\n\n");
  const raw = await chat(
    [{ role: "system", content: headingsSystem(input.newsletter.name, input.newsletter.about) }, { role: "user", content: user }],
    { effort: "medium", maxTokens: 6000, timeoutMs: 180_000, interviewId: null, kind: "headings" },
  );
  const out = parseJson<{ headings?: { id: number; heading: string }[] }>(raw);
  const map = new Map<number, string>();
  for (const h of out.headings ?? []) {
    if (typeof h.id === "number" && typeof h.heading === "string" && h.heading.trim()) map.set(h.id, h.heading.trim());
  }
  return map;
}

const clarifySystem = (name: string, about: string) => `You are the interviewer for ${name}, ${about}. The founder has answered every question of a written interview and is about to send it. Read ALL their answers, with every follow-up and reply, as a careful human editor would: the whole interview, in context, assuming the founder is intelligent and wrote what they meant. Most interviews need no clarification at all. Asking something the founder already made clear is rude and tiring: never do it.

Ask only when the editor would publish something wrong without asking, and only about:
- A figure whose meaning changes what the reader understands and that nothing else in the interview settles: revenue versus MRR, monthly versus one-off, a projection presented as an actual.
- Dates or timelines that contradict each other.
- A sentence that, read in context, really seems to say the opposite of what the founder means.

Never ask about:
- Anything that can be understood from the context or from another answer, even if the wording is clumsy, informal, has typos or mixes languages. Typos are fixed by the editor, never asked.
- The spelling of names, products or URLs.
- Anything the founder said they would send later (links, handles, images): that is already noted for the editor.
- Anything the founder skipped, declined, called repeated or already answered, or chose not to share, in any question or follow-up.
- Deep Dive questions they skipped, numbers they didn't give, style, tone or length.
- Apparent contradictions that are really two different things (for example a risk they once overestimated that still worries them).

If in doubt, don't ask. Return an empty list whenever nothing would be published wrong. At most 3 questions, the most important first.

Each question: in English, addressed to the founder, one short sentence, plain and courteous without flattery, quoting the few words it is about. One point per question.

Reply with JSON only: {"questions": [{"id": <id of the item it refers to>, "question": "..."}]}`;

/** Questions about unclear points in the finished answers, asked to the founder before they send the interview. */
export async function findClarifications(input: {
  interviewId: number;
  newsletter: { name: string; about: string };
  founder: string;
  company: string | null;
  today: string;
  items: { id: number; layer: string; question: string; answer: string; conversation: { role: string; text: string }[] }[];
}): Promise<{ questionId: number; question: string }[]> {
  const user = [
    `Founder: ${input.founder}${input.company ? `, ${input.company}` : ""}`,
    `Today's date: ${input.today}`,
    `Items:\n${JSON.stringify(input.items, null, 1)}`,
  ].join("\n\n");
  const raw = await chat(
    [{ role: "system", content: clarifySystem(input.newsletter.name, input.newsletter.about) }, { role: "user", content: user }],
    { effort: "medium", maxTokens: 6000, timeoutMs: 120_000, interviewId: input.interviewId, kind: "clarify" },
  );
  const out = parseJson<{ questions?: { id?: number; question?: string }[] }>(raw);
  const ids = new Set(input.items.map((i) => i.id));
  return (out.questions ?? [])
    .filter((q) => typeof q.id === "number" && ids.has(q.id) && String(q.question ?? "").trim())
    .slice(0, 3)
    .map((q) => ({ questionId: q.id as number, question: String(q.question).trim() }));
}

const editSystem = `You prepare founder interview answers for publication in English. You receive, for each question, the founder's saved answer and the conversation behind it (the interviewer's question, any follow-up questions, any clarification questions, and every reply the founder gave). The saved answer is the founder's replies joined together.

The founder's meaning is untouchable. You only do these things:
- Merge the original reply and the replies to follow-up and clarification questions into one text a reader can follow. A clarification reply replaces or completes the part of the answer it clarifies (for example, "it's MRR" turns "$10,000" into "$10,000 MRR"). Remove repetitions (when a reply restates something, say it once), but never lose a fact, figure, example, opinion or nuance.
- Leave out anything addressed to the interviewer rather than the reader: remarks such as "it's not important", "it's ok", "I'll send them to you later by email", complaints about the question, or meta comments about the interview itself. Also leave out a reply that answers something other than the question.
- Translate anything not in English into natural English, faithfully.
- Fix obvious typos, grammar and punctuation.
- Keep the founder's voice: first person, their tone, their wording where it is already clear English. Do not add anything they did not say, do not summarise, do not soften or embellish, do not explain, do not restructure.
- Keep names, product names, URLs, handles, numbers and currencies exactly as given.

Any change that could alter what the founder means is NOT made, even if you think it is what they meant: for example a word that could be a typo for another word with a different meaning ("always"/"also"), a figure whose unit or period is unclear, a sentence that seems to say the opposite of what they intend, a non-standard term. Leave the text exactly as written and report it in "doubts", quoting the original words. Never resolve a doubt by guessing.

If, after leaving out remarks to the interviewer, nothing that answers the question is left, set "drop": true.

For each item also return "notes": a short list of what you actually did that an editor should check, each a few words, e.g. "Merged follow-up reply about weekly hours", "Merged clarification: figures are MRR", "Removed remark to interviewer: 'it's not important'", "Translated from Spanish", "Typos corrected". Only things you did. Empty list if nothing.

Also return, for the whole interview:
- "pending": things the founder said they would send or share later (e.g. "Substack and X handles and website link, promised by email").
- "gaps": places where the published text would be incomplete and an editor should fill in, e.g. "Connection: mentions Substack and X but gives no handles or links".
- "doubts": [{"id": <item id>, "quote": "the founder's exact words", "issue": "what is unclear, in a few words"}], for everything left as written because changing it could alter the meaning.

Reply with JSON only: {"items": [{"id": <item id>, "english": "...", "drop": false, "language": "<main source language, in English>", "notes": ["..."]}], "pending": ["..."], "gaps": ["..."], "doubts": [{"id": 0, "quote": "...", "issue": "..."}]}`;

export type EditedAnswer = { english: string; drop: boolean; language: string; notes: string[] };
export type Doubt = { id: number; quote: string; issue: string };

function parseDoubts(v: unknown): Doubt[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((d) => ({ id: Number((d as Doubt)?.id), quote: String((d as Doubt)?.quote ?? "").trim(), issue: String((d as Doubt)?.issue ?? "").trim() }))
    .filter((d) => Number.isFinite(d.id) && (d.quote || d.issue));
}

/** Merges each answer with its follow-ups, removes remarks to the interviewer, translates and fixes typos. */
export async function editAnswers(input: {
  interviewId: number;
  items: { id: number; question: string; saved: string; conversation: { role: string; text: string }[] }[];
}) {
  const raw = await chat(
    [{ role: "system", content: editSystem }, { role: "user", content: JSON.stringify(input.items, null, 1) }],
    { effort: "medium", maxTokens: 24000, timeoutMs: 300_000, interviewId: null, kind: "edit" },
  );
  const out = parseJson<{ items?: { id: number; english?: string; drop?: boolean; language?: string; notes?: string[] }[]; pending?: string[]; gaps?: string[]; doubts?: unknown }>(raw);
  const map = new Map<number, EditedAnswer>();
  for (const t of out.items ?? []) {
    if (typeof t.id !== "number") continue;
    const english = String(t.english ?? "").trim();
    if (!english && !t.drop) continue;
    map.set(t.id, { english, drop: Boolean(t.drop) || !english, language: String(t.language ?? "").trim() || "English", notes: (t.notes ?? []).map(String).filter(Boolean) });
  }
  const strs = (v: unknown) => (Array.isArray(v) ? v.map(String).map((x) => x.trim()).filter(Boolean) : []);
  return { items: map, pending: strs(out.pending), gaps: strs(out.gaps), doubts: parseDoubts(out.doubts) };
}

const polishSystem = (name: string, about: string) => `You are the final editor of a written founder interview for ${name}, ${about}. You receive the whole edition: each item has a heading (the question as it will be published) and the founder's answer, already edited in English.

Do one full review pass:
- Each answer must respond to its heading. Headings are written by the editor, so when they don't fit, fix the HEADING. Headings stay short (ideally under 15 words), conversational, no quotation marks, and must not repeat each other's wording.
- Answers are the founder's words and their meaning is untouchable. In an answer you may only: fix an obvious typo, grammar or punctuation slip that was missed; remove a leftover remark addressed to the interviewer; remove a phrase repeated word for word. Do not reword, do not improve flow, do not reorder, do not replace any word with another of different meaning.
- If something in an answer looks wrong or unclear (a word that may be a typo for another with a different meaning, a figure without unit or period, a sentence that seems to say the opposite of what is meant), leave it exactly as it is and report it in "doubts" with the founder's exact words.
- If an item is already fine, return it unchanged.

Return every item, plus "notes": a short list of what you actually changed, each a few words with the item it refers to (e.g. "Heading of the weekly hours question adjusted to fit the answer"). Only changes present in the items you return. Empty list if nothing changed.

Reply with JSON only: {"items": [{"id": <item id>, "heading": "...", "answer": "..."}], "notes": ["..."], "doubts": [{"id": <item id>, "quote": "...", "issue": "..."}]}`;

/** Final pass over the assembled edition: headings that fit, smooth answers, no leftover conversation. */
export async function polishEdition(input: {
  interviewId: number;
  newsletter: { name: string; about: string };
  items: { id: number; heading: string; answer: string }[];
}) {
  const raw = await chat(
    [{ role: "system", content: polishSystem(input.newsletter.name, input.newsletter.about) }, { role: "user", content: JSON.stringify(input.items, null, 1) }],
    { effort: "medium", maxTokens: 24000, timeoutMs: 300_000, interviewId: null, kind: "polish" },
  );
  const out = parseJson<{ items?: { id: number; heading?: string; answer?: string }[]; notes?: string[]; doubts?: unknown }>(raw);
  const map = new Map<number, { heading: string; answer: string }>();
  for (const t of out.items ?? []) {
    const heading = String(t.heading ?? "").trim();
    const answer = String(t.answer ?? "").trim();
    if (typeof t.id === "number" && heading && answer) map.set(t.id, { heading, answer });
  }
  return { items: map, notes: Array.isArray(out.notes) ? out.notes.map(String).filter(Boolean) : [], doubts: parseDoubts(out.doubts) };
}

export type Checklist = { pending: string[]; doubts: string[]; gaps: string[]; edits: string[] };

const checklistSystem = `You write the editor's checklist for a founder interview that is ready for review. You receive the FINAL edition (each item: heading, published answer, and the founder's original words) and candidate notes collected by earlier editing steps. Some candidate notes may be out of date: a later step may have changed or undone what they describe, or a clarification from the founder may have resolved them.

Return a checklist that is true for the FINAL edition and never contradicts itself:
- "pending": things the founder still has to send.
- "doubts": points where the founder's words were left as written because changing them could alter the meaning, and which the founder has not clarified. Each line names the item and quotes the founder's exact words, then says what is unclear.
- "gaps": places where the final text is incomplete.
- "edits": changes actually present in the final text compared with the founder's original words, each naming the item, in a few words.
Rules: check every candidate against the final text; drop it if it is resolved, already done differently, or no longer true; never list the same point twice or in two sections; never say something was changed if the final text still has the original words, and never list as a doubt something the final text has already changed. Keep each line short and specific.

Reply with JSON only: {"pending": ["..."], "doubts": ["..."], "gaps": ["..."], "edits": ["..."]}`;

/** One coherent checklist for the final edition, reconciling the notes of every editing step. */
export async function reconcileChecklist(input: {
  interviewId: number;
  items: { id: number; heading: string; answer: string; original: string }[];
  candidates: { pending: string[]; doubts: string[]; gaps: string[]; edits: string[] };
  clarifications?: { heading: string; question: string; answer: string }[];
}): Promise<Checklist> {
  const user = [
    `Final edition:\n${JSON.stringify(input.items, null, 1)}`,
    `Candidate notes:\n${JSON.stringify(input.candidates, null, 1)}`,
    input.clarifications?.length ? `Clarifications the founder gave:\n${JSON.stringify(input.clarifications, null, 1)}` : null,
  ].filter(Boolean).join("\n\n");
  const raw = await chat(
    [{ role: "system", content: checklistSystem }, { role: "user", content: user }],
    { effort: "medium", maxTokens: 8000, timeoutMs: 180_000, interviewId: null, kind: "checklist" },
  );
  const out = parseJson<Partial<Record<keyof Checklist, unknown>>>(raw);
  const strs = (v: unknown) => (Array.isArray(v) ? v.map(String).map((x) => x.trim()).filter(Boolean) : []);
  return { pending: strs(out.pending), doubts: strs(out.doubts), gaps: strs(out.gaps), edits: strs(out.edits) };
}

const applyClarifySystem = `You update published answers of a founder interview with clarifications the founder has just given. For each item you receive the current answer, the founder's original words, and the clarification questions with the founder's replies.

Two kinds of question:
- A clarification (a typo, a unit, a date, an unclear sentence): change only what the reply clarifies, with the smallest edit that makes the answer say what the founder confirmed (for example add "MRR" after a figure, or replace "Diagnose" with "Discuss" if they say it was a typo).
- An offer to expand on something: add what the founder wrote, in their words (typos and grammar fixed), where it fits in the answer, normally right after the sentence it expands.
Keep everything else exactly as it is. If a reply leaves a clarification unclear, change nothing and report it in "unresolved". A skipped question changes nothing. Do not add anything the founder did not say.

Reply with JSON only: {"items": [{"id": <item id>, "answer": "...", "note": "what changed, a few words"}], "unresolved": ["<item heading>: what is still unclear"]}`;

/** Merges clarifications given after the interview was sent into the draft answers they refer to. */
export async function applyClarifications(input: {
  interviewId: number;
  items: { id: number; heading: string; answer: string; original: string; clarifications: { question: string; answer: string }[] }[];
}) {
  const raw = await chat(
    [{ role: "system", content: applyClarifySystem }, { role: "user", content: JSON.stringify(input.items, null, 1) }],
    { effort: "medium", maxTokens: 12000, timeoutMs: 180_000, interviewId: null, kind: "apply_clarify" },
  );
  const out = parseJson<{ items?: { id?: number; answer?: string; note?: string }[]; unresolved?: unknown }>(raw);
  const map = new Map<number, { answer: string; note: string }>();
  for (const t of out.items ?? []) {
    const answer = String(t.answer ?? "").trim();
    if (typeof t.id === "number" && answer) map.set(t.id, { answer, note: String(t.note ?? "").trim() });
  }
  return { items: map, unresolved: Array.isArray(out.unresolved) ? out.unresolved.map(String).filter(Boolean) : [] };
}

export type Intro = {
  titles: { title: string; subtitle: string }[];
  title: string;
  subtitle: string;
  hook: string;
  snapshot?: string;
  bullets: { label: string; text: string }[];
  teaser?: string;
  pullQuote?: string;
};

const introSystem = (name: string, about: string, f: import("./formats").IntroFormat) => `You write the opening of a founder interview edition for ${name}, ${about}. You receive the founder, the public interview (headings and answers) and, separately, the Deep Dive answers for paid subscribers.

Write, in English:
1. "titles": 3 options of {"title", "subtitle"} for the post. Titles under 70 characters, specific to this founder and story, built to make subscribers open the email; numbers only if they come from the public answers. Subtitles one sentence. No clickbait, no hype words, nothing the founder didn't say.
2. "hook": two sentences that open the edition: where this founder is and what makes the story worth reading. The first sentence will be shown in bold.
${f.snapshot ? `3. "snapshot": one line of facts from the PUBLIC answers only, separated by " · " (stage, team, time invested, and similar). Never use Deep Dive information here.\n` : ""}4. "bullets": exactly three short lines (under 15 words each), in this order:
${f.bullets.map((b, k) => `   - "${b}": ${f.bulletGuide[k]}`).join("\n")}
${f.deepTeaser ? `5. "teaser": one sentence starting exactly "Besides, in the Deep Dive learn" that makes readers want the paid Deep Dive. Mention two or three topics the founder REALLY covers in their Deep Dive answers, worded positively and appealingly. Never give data, figures or conclusions (say what they talk about, not what they say), never promise an explanation the answers don't contain, and avoid unattractive topics such as unsubscribes or losses. If there are no Deep Dive answers, return an empty string.\n` : ""}6. "pullQuote": one short, striking sentence taken verbatim from the founder's public answers.

Use only what the founder said. Reply with JSON only: {"titles": [{"title": "...", "subtitle": "..."}], "hook": "...",${f.snapshot ? ' "snapshot": "...",' : ""} "bullets": ["...", "...", "..."],${f.deepTeaser ? ' "teaser": "...",' : ""} "pullQuote": "..."}`;

export async function writeIntro(input: {
  interviewId: number;
  newsletter: { name: string; about: string };
  format: import("./formats").IntroFormat;
  founder: string;
  company: string | null;
  publicItems: { heading: string; answer: string }[];
  deepItems: { heading: string; answer: string }[];
}): Promise<Intro | null> {
  const user = [
    `Founder: ${input.founder}${input.company ? `, ${input.company}` : ""}`,
    `Public interview:\n${JSON.stringify(input.publicItems, null, 1)}`,
    input.format.deepTeaser ? `Deep Dive answers (paid; use only for the teaser):\n${input.deepItems.length ? JSON.stringify(input.deepItems, null, 1) : "none"}` : null,
  ].filter(Boolean).join("\n\n");
  const raw = await chat(
    [{ role: "system", content: introSystem(input.newsletter.name, input.newsletter.about, input.format) }, { role: "user", content: user }],
    { effort: "medium", maxTokens: 6000, timeoutMs: 180_000, interviewId: null, kind: "intro" },
  );
  const out = parseJson<{ titles?: { title?: string; subtitle?: string }[]; hook?: string; snapshot?: string; bullets?: string[]; teaser?: string; pullQuote?: string }>(raw);
  const titles = (out.titles ?? []).map((t) => ({ title: String(t.title ?? "").trim(), subtitle: String(t.subtitle ?? "").trim() })).filter((t) => t.title);
  const bullets = (out.bullets ?? []).map(String).map((b) => b.replace(/^\s*(→|->)\s*/, "").trim()).slice(0, 3);
  if (!titles.length || !out.hook) return null;
  return {
    titles,
    title: titles[0].title,
    subtitle: titles[0].subtitle,
    hook: String(out.hook).trim(),
    snapshot: input.format.snapshot ? String(out.snapshot ?? "").trim() || undefined : undefined,
    bullets: input.format.bullets.map((label, k) => ({ label, text: bullets[k] ?? "" })),
    teaser: input.format.deepTeaser ? String(out.teaser ?? "").trim() || undefined : undefined,
    pullQuote: String(out.pullQuote ?? "").trim() || undefined,
  };
}

const SPANISH_HINTS = /\b(que|pero|porque|está|muy|también|del|los|las|para|una|hay|ahí|ahi|cuando|donde|todo|esto|eso|mucho|nosotros|tengo|puedo|habría|sería)\b|[ñ¿¡]/gi;

/** True when a text still looks partly Spanish (two or more telltale words or characters). */
export function looksSpanish(text: string) {
  return (text.match(SPANISH_HINTS) ?? []).length >= 2;
}

const englishOnlySystem = `You receive interview answers that should be entirely in English but still contain parts in another language. Translate those parts into natural English and return each answer otherwise identical: same words, same order, same facts. Reply with JSON only: {"items": [{"id": <id>, "answer": "..."}]}`;

/** Translates any leftover non-English fragments; everything else is returned unchanged. */
export async function englishOnly(input: { items: { id: number; answer: string }[] }) {
  const map = new Map<number, string>();
  if (!input.items.length) return map;
  const raw = await chat(
    [{ role: "system", content: englishOnlySystem }, { role: "user", content: JSON.stringify(input.items, null, 1) }],
    { effort: "low", maxTokens: 8000, timeoutMs: 120_000, interviewId: null, kind: "english" },
  );
  const out = parseJson<{ items?: { id: number; answer?: string }[] }>(raw);
  for (const t of out.items ?? []) if (typeof t.id === "number" && t.answer?.trim()) map.set(t.id, t.answer.trim());
  return map;
}
