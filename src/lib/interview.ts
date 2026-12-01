import { db } from "./db";
import { judgeAnswer, rewriteHeadings, editAnswers, polishEdition, writeIntro, englishOnly, looksSpanish, findClarifications, reconcileChecklist, applyClarifications, type Intro, type Checklist, type Doubt } from "./llm";
import { sendCompletedToAdmins, sendDraftFailedToAdmins, sendDraftForReview } from "./emails";
import { randomToken } from "./tokens";
import { introFormat } from "./formats";
import { checkLinks, findLinks, type LinkCheck } from "./links";
import { brandForQuestionnaire } from "./brand";
import { takeHomepageScreenshot } from "./screenshot";
import { config } from "./config";

export type Interview = {
  id: number;
  token: string;
  approval_token: string;
  questionnaire_id: number;
  founder_name: string;
  founder_email: string;
  company: string | null;
  status: string;
  current_position: number;
  deep_intro_shown: boolean;
  deep_skipped_count: number;
  analysis: string | null;
  draft: Draft | null;
  draft_status: string;
  approval_clause: string | null;
  approval_email: string | null;
  approved_at: Date | null;
  published_at: Date | null;
  homepage_url: string | null;
  review_token: string | null;
  closing_step: "photo" | "clarify" | "review_ask" | "review";
  clarifications: Clarification[] | null;
  clarify_mode: "live" | "email" | null;
  screenshot_error: string | null;
  publication_date: string | null;
  completed_at: Date | null;
  created_at: Date;
};

export type Question = {
  id: number;
  position: number;
  layer: "public" | "deep" | "closing";
  section: string | null;
  prompt: string;
  helper: string | null;
};

export type DraftItem = {
  questionId: number;
  layer: "public" | "deep" | "closing";
  section: string | null;
  original: string;
  heading: string;
  answer: string;
  /** The founder's answer as written, when it was translated into English or typo-corrected for the draft. */
  sourceAnswer?: string;
  sourceLanguage?: string;
  sourceMode?: "translated" | "corrected" | "edited";
  /** What the editing steps did to this answer, for the editor to check. */
  notes?: string[];
};

export type Draft = {
  items: DraftItem[];
  generatedAt: string;
  headingsRewritten: boolean;
  /** Manual placement of the founder's images: upload id -> question id it follows, or "none" to leave it out. */
  imagePlacement?: Record<string, number | "none">;
  intro?: Intro;
  /** Things the founder promised to send later. */
  pending?: string[];
  /** Places where the edition is incomplete and the editor should check. */
  gaps?: string[];
  /** Questions left out because nothing in the answer was for the reader. */
  dropped?: { heading: string; reason: string }[];
  /** Changes made by the final review pass. */
  polishNotes?: string[];
  links?: LinkCheck[];
  /** One coherent editor's checklist for the final text (replaces pending, gaps, item notes and polishNotes in the emails). */
  checklist?: Checklist;
};

/** A question the interviewer asks about an unclear point, before the founder finishes or later by email. */
export type Clarification = { questionId: number; question: string; answer?: string; skipped?: boolean };

export type Message = { id: number; role: "interviewer" | "founder"; kind: string; content: string; question_id: number | null };

const SKIP_WORDS = new Set(["skip", "skip.", "skip!", "pass", "pass."]);

export function isSkip(text: string) {
  return SKIP_WORDS.has(text.trim().toLowerCase());
}

export async function getInterviewByToken(token: string): Promise<Interview | null> {
  const [row] = await db()`SELECT * FROM interviews WHERE token = ${token}`;
  return (row as unknown as Interview) ?? null;
}

export async function getInterviewById(id: number): Promise<Interview | null> {
  const [row] = await db()`SELECT * FROM interviews WHERE id = ${id}`;
  return (row as unknown as Interview) ?? null;
}

export async function getQuestionnaire(id: number) {
  const [row] = await db()`SELECT * FROM questionnaires WHERE id = ${id}`;
  return row as unknown as { id: number; welcome: string; deep_dive_intro: string; closing: string; rights_clause: string; version: string };
}

export async function getQuestions(questionnaireId: number): Promise<Question[]> {
  const rows = await db()`SELECT id, position, layer, section, prompt, helper FROM questions WHERE questionnaire_id = ${questionnaireId} ORDER BY position`;
  return rows as unknown as Question[];
}

export function questionText(q: Question) {
  const head = q.section ? `${q.section}\n\n${q.prompt}` : q.prompt;
  return q.helper ? `${head}\n\n${q.helper}` : head;
}

async function addMessage(interviewId: number, role: "interviewer" | "founder", kind: string, content: string, questionId: number | null = null) {
  await db()`INSERT INTO messages (interview_id, question_id, role, kind, content) VALUES (${interviewId}, ${questionId}, ${role}, ${kind}, ${content})`;
}

export async function getMessages(interviewId: number): Promise<Message[]> {
  const rows = await db()`SELECT id, role, kind, content, question_id FROM messages WHERE interview_id = ${interviewId} ORDER BY id`;
  return rows as unknown as Message[];
}

/** First visit: post the welcome and the first question. Idempotent. */
export async function ensureStarted(i: Interview) {
  if (i.status !== "invited") return;
  const sql = db();
  const [claimed] = await sql`
    UPDATE interviews SET status = 'in_progress', started_at = now(), updated_at = now()
    WHERE id = ${i.id} AND status = 'invited' RETURNING id`;
  if (!claimed) return;
  const qn = await getQuestionnaire(i.questionnaire_id);
  const questions = await getQuestions(i.questionnaire_id);
  await addMessage(i.id, "interviewer", "welcome", qn.welcome);
  const first = questions[0];
  if (first) await addMessage(i.id, "interviewer", "question", questionText(first), first.id);
}

async function advance(i: Interview, questions: Question[], fromPosition: number) {
  const sql = db();
  const next = questions.find((q) => q.position > fromPosition);
  if (!next) {
    const qn = await getQuestionnaire(i.questionnaire_id);
    await addMessage(i.id, "interviewer", "closing", qn.closing);
    await sql`UPDATE interviews SET current_position = ${fromPosition + 1}, updated_at = now() WHERE id = ${i.id}`;
    return;
  }
  if (next.layer === "deep" && !i.deep_intro_shown) {
    const qn = await getQuestionnaire(i.questionnaire_id);
    await addMessage(i.id, "interviewer", "deep_intro", qn.deep_dive_intro);
    await sql`UPDATE interviews SET deep_intro_shown = true WHERE id = ${i.id}`;
  }
  await addMessage(i.id, "interviewer", "question", questionText(next), next.id);
  await sql`UPDATE interviews SET current_position = ${next.position}, updated_at = now() WHERE id = ${i.id}`;
}

export type SubmitResult = { ok: true } | { ok: false; error: string };

/**
 * Handles one founder message for the question currently open.
 * Answers are saved before any AI call, so nothing is lost if the model is slow or down.
 */
export async function submitAnswer(token: string, rawText: string): Promise<SubmitResult> {
  const text = rawText.replace(/\r\n/g, "\n").trim();
  if (!text) return { ok: false, error: "Please write an answer first." };
  if (text.length > 20000) return { ok: false, error: "That answer is too long. Please shorten it a little." };

  const sql = db();
  const i = await getInterviewByToken(token);
  if (!i) return { ok: false, error: "Interview not found." };
  if (i.clarify_mode && openClarification(i)) return answerClarification(i, text);
  if (i.status !== "in_progress") return { ok: false, error: "This interview is not open for answers." };

  const questions = await getQuestions(i.questionnaire_id);
  const q = questions.find((x) => x.position === i.current_position);
  if (!q) return { ok: false, error: "There is no open question. You can review your answers and finish." };

  const [{ n: recentAnswers }] = await sql`
    SELECT count(*)::int AS n FROM messages
    WHERE interview_id = ${i.id} AND role = 'founder' AND created_at > now() - interval '1 hour'`;
  if (recentAnswers >= config.answersPerInterviewHour()) {
    return { ok: false, error: "You're sending answers very quickly. Please wait a little and try again; nothing you've written so far is lost." };
  }

  await addMessage(i.id, "founder", "answer", text, q.id);

  if (q.layer === "deep" && isSkip(text)) {
    const [existing] = await sql`SELECT text FROM answers WHERE interview_id = ${i.id} AND question_id = ${q.id}`;
    if (!existing || !existing.text) {
      await sql`
        INSERT INTO answers (interview_id, question_id, text, skipped) VALUES (${i.id}, ${q.id}, '', true)
        ON CONFLICT (interview_id, question_id) DO UPDATE SET skipped = true, updated_at = now()`;
      await sql`UPDATE interviews SET deep_skipped_count = deep_skipped_count + 1 WHERE id = ${i.id}`;
    }
    await advance(i, questions, q.position);
    return { ok: true };
  }

  const [ans] = await sql`
    INSERT INTO answers (interview_id, question_id, text) VALUES (${i.id}, ${q.id}, ${text})
    ON CONFLICT (interview_id, question_id) DO UPDATE
      SET text = CASE WHEN answers.text = '' THEN EXCLUDED.text ELSE answers.text || E'\n\n' || EXCLUDED.text END,
          skipped = false, updated_at = now()
    RETURNING text, followups_used`;

  if (ans.followups_used < 2) {
    try {
      const b = await brandForQuestionnaire(i.questionnaire_id);
      const verdict = await judgeAnswer({
        interviewId: i.id,
        newsletter: { name: b.name, about: b.about },
        layer: q.layer,
        section: q.section,
        prompt: q.prompt,
        helper: q.helper,
        answer: ans.text,
        attempt: (ans.followups_used + 1) as 1 | 2,
      });
      if (verdict.followup) {
        await sql`UPDATE answers SET followups_used = followups_used + 1 WHERE interview_id = ${i.id} AND question_id = ${q.id}`;
        await addMessage(i.id, "interviewer", "followup", verdict.message, q.id);
        return { ok: true };
      }
    } catch (err) {
      // If the model is unavailable the interview simply moves on.
      console.error("[followup] skipped:", err instanceof Error ? err.message : err);
    }
  }

  await advance(i, questions, q.position);
  return { ok: true };
}

export async function getAnswers(interviewId: number) {
  const rows = await db()`
    SELECT a.question_id, a.text, a.skipped, q.position, q.layer, q.section, q.prompt, q.helper
    FROM answers a JOIN questions q ON q.id = a.question_id
    WHERE a.interview_id = ${interviewId} ORDER BY q.position`;
  return rows as unknown as { question_id: number; text: string; skipped: boolean; position: number; layer: string; section: string | null; prompt: string; helper: string | null }[];
}

/** Founder edits an answer from the review screen before finishing. */
export async function editAnswer(token: string, questionId: number, rawText: string): Promise<SubmitResult> {
  const sql = db();
  const i = await getInterviewByToken(token);
  if (!i || i.status !== "in_progress") return { ok: false, error: "This interview can no longer be edited." };
  const questions = await getQuestions(i.questionnaire_id);
  const q = questions.find((x) => x.id === questionId);
  if (!q || q.position >= i.current_position) return { ok: false, error: "You can only edit questions you have already answered." };
  const text = rawText.replace(/\r\n/g, "\n").trim();
  if (text.length > 20000) return { ok: false, error: "That answer is too long." };
  if (!text && q.layer !== "deep") return { ok: false, error: "This answer can't be empty." };
  const skipped = q.layer === "deep" && !text;
  const [prev] = await sql`SELECT skipped FROM answers WHERE interview_id = ${i.id} AND question_id = ${q.id}`;
  await sql`
    INSERT INTO answers (interview_id, question_id, text, skipped) VALUES (${i.id}, ${q.id}, ${text}, ${skipped})
    ON CONFLICT (interview_id, question_id) DO UPDATE SET text = EXCLUDED.text, skipped = EXCLUDED.skipped, updated_at = now()`;
  const wasSkipped = prev ? Boolean(prev.skipped) : false;
  if (wasSkipped !== skipped) {
    await sql`UPDATE interviews SET deep_skipped_count = GREATEST(0, deep_skipped_count + ${skipped ? 1 : -1}) WHERE id = ${i.id}`;
  }
  return { ok: true };
}

const REVIEW_ASK = "Would you like to review your answers before sending the interview? You can read them all and edit anything you want.";

/** Moves the founder through the closing steps: photo, then the review question, then (optionally) the review screen. */
export async function closingStep(token: string, action: "photo_done" | "photo_skip" | "review"): Promise<SubmitResult> {
  const sql = db();
  const i = await getInterviewByToken(token);
  if (!i) return { ok: false, error: "Interview not found." };
  const questions = await getQuestions(i.questionnaire_id);
  const last = questions[questions.length - 1];
  if (i.status !== "in_progress" || !last || i.current_position <= last.position) return { ok: false, error: "Please answer all the questions first." };
  if (action === "review") {
    if (i.closing_step !== "review_ask") return { ok: true };
    await addMessage(i.id, "founder", "note", "I'd like to review my answers.");
    await sql`UPDATE interviews SET closing_step = 'review', updated_at = now() WHERE id = ${i.id}`;
    return { ok: true };
  }
  if (i.closing_step !== "photo") return { ok: true };
  // Claim the step first so a double click doesn't start two clarification rounds.
  const [claimed] = await sql`UPDATE interviews SET closing_step = 'clarify', updated_at = now() WHERE id = ${i.id} AND closing_step = 'photo' RETURNING id`;
  if (!claimed) return { ok: true };
  await addMessage(i.id, "founder", "note", action === "photo_done" ? "Done with the images." : "No photo, thanks.");
  const found = await clarificationsFor(i).catch((err) => {
    // If the model is unavailable the founder is not held up: the editor's checklist will carry the doubts instead.
    console.error("[clarify] skipped:", err instanceof Error ? err.message : err);
    return [] as Clarification[];
  });
  // At most three clarifications, then always the chance to add anything we didn't ask about.
  const questionsToAsk: Clarification[] = [...found.slice(0, 3), { questionId: ADD_QUESTION_ID, question: ADD_QUESTION }];
  await sql`UPDATE interviews SET clarifications = ${sql.json(questionsToAsk as never)}, clarify_mode = 'live', updated_at = now() WHERE id = ${i.id}`;
  if (found.length) await addMessage(i.id, "interviewer", "note", CLARIFY_INTRO_LIVE(Math.min(found.length, 3)));
  await addMessage(i.id, "interviewer", "clarify", questionsToAsk[0].question, questionsToAsk[0].questionId > 0 ? questionsToAsk[0].questionId : null);
  return { ok: true };
}

/** The last question of the clarification round: anything the founder wants to add. Its reply becomes an item of its own. */
export const ADD_QUESTION_ID = -1;
export const ADD_HEADING = "Anything else you'd like to add?";
const ADD_QUESTION = `One last thing: is there anything else you'd like to add, something we didn't ask about? Reply "skip" if not.`;

const CLARIFY_INTRO_LIVE = (n: number) =>
  `Before you send it, ${n === 1 ? "one quick question" : `${n} quick questions`} so we publish exactly what you mean and don't have to guess. Reply "skip" to any you'd rather leave as it is.`;
const CLARIFY_DONE_EMAIL = "Thank you, that's everything we needed. We'll update the edition with your answers and send it to you for approval.";

function openClarification(i: Pick<Interview, "clarifications">) {
  return (i.clarifications ?? []).find((c) => c.answer === undefined && !c.skipped) ?? null;
}

/** Conversation per question (question, follow-ups, clarifications and every founder reply), as the editing steps read it. */
async function conversations(interviewId: number) {
  const msgs = await db()`SELECT question_id, role, kind, content FROM messages WHERE interview_id = ${interviewId} AND question_id IS NOT NULL ORDER BY id`;
  const conv = new Map<number, { role: string; text: string }[]>();
  for (const m of msgs) {
    const role = m.role === "founder"
      ? (m.kind === "clarify_answer" ? "founder (reply to clarification)" : "founder")
      : m.kind === "followup" ? "interviewer follow-up" : m.kind === "clarify" ? "interviewer clarification question" : "interviewer question";
    conv.set(m.question_id, [...(conv.get(m.question_id) ?? []), { role, text: m.content }]);
  }
  return conv;
}

/** Asks the model what in the finished answers is unclear enough to need the founder. */
async function clarificationsFor(i: Interview): Promise<Clarification[]> {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const answers = (await getAnswers(i.id)).filter((a) => !a.skipped && a.text.trim());
  if (!answers.length) return [];
  const conv = await conversations(i.id);
  const found = await findClarifications({
    interviewId: i.id,
    newsletter: { name: b.name, about: b.about },
    founder: i.founder_name,
    company: i.company,
    today: new Date().toISOString().slice(0, 10),
    items: answers.map((a) => ({ id: a.question_id, layer: a.layer, question: a.prompt, answer: a.text, conversation: conv.get(a.question_id) ?? [] })),
  });
  return found.map((f) => ({ questionId: f.questionId, question: f.question }));
}

/** One founder reply to the open clarification question; moves to the next one or closes the round. */
async function answerClarification(i: Interview, text: string): Promise<SubmitResult> {
  const sql = db();
  const list = [...(i.clarifications ?? [])];
  const k = list.findIndex((c) => c.answer === undefined && !c.skipped);
  if (k === -1) return { ok: false, error: "There is no open question." };
  if (i.clarify_mode === "live" && i.status !== "in_progress") return { ok: false, error: "This interview is not open for answers." };
  const c = list[k];
  const skipped = isSkip(text);
  await addMessage(i.id, "founder", "clarify_answer", text, c.questionId > 0 ? c.questionId : null);
  list[k] = skipped ? { ...c, skipped: true } : { ...c, answer: text };
  // During the interview the reply also joins the saved answer, like a follow-up reply, so the founder sees it on the review screen.
  if (!skipped && i.clarify_mode === "live" && c.questionId > 0) {
    await sql`UPDATE answers SET text = CASE WHEN text = '' THEN ${text} ELSE text || E'\n\n' || ${text} END, updated_at = now()
      WHERE interview_id = ${i.id} AND question_id = ${c.questionId}`;
  }
  const next = list.find((x) => x.answer === undefined && !x.skipped);
  if (next) {
    await sql`UPDATE interviews SET clarifications = ${sql.json(list as never)}, updated_at = now() WHERE id = ${i.id}`;
    await addMessage(i.id, "interviewer", "clarify", next.question, next.questionId > 0 ? next.questionId : null);
    return { ok: true };
  }
  if (i.clarify_mode === "live") {
    await sql`UPDATE interviews SET clarifications = ${sql.json(list as never)}, clarify_mode = NULL, closing_step = 'review_ask', updated_at = now() WHERE id = ${i.id}`;
    await addMessage(i.id, "interviewer", "note", `Thanks, that's all clear. ${REVIEW_ASK}`);
    return { ok: true };
  }
  await sql`UPDATE interviews SET clarifications = ${sql.json(list as never)}, clarify_mode = NULL, updated_at = now() WHERE id = ${i.id}`;
  await addMessage(i.id, "interviewer", "note", CLARIFY_DONE_EMAIL);
  void mergeEmailClarifications(i.id).catch((err) => console.error("[clarify] merge failed:", err));
  return { ok: true };
}

/** Opens a clarification round by email on an interview already sent: the questions appear on the founder's interview page. */
export async function openEmailClarifications(interviewId: number): Promise<SubmitResult> {
  const sql = db();
  const i = await getInterviewById(interviewId);
  if (!i) return { ok: false, error: "Interview not found." };
  if (i.status === "in_progress" || i.status === "invited") return { ok: false, error: "The founder is still in the interview; questions are asked there." };
  const first = openClarification(i);
  if (!first) return { ok: false, error: "There are no unanswered clarification questions." };
  if (i.clarify_mode === "email") return { ok: true };
  const n = (i.clarifications ?? []).filter((c) => c.answer === undefined && !c.skipped).length;
  await sql`UPDATE interviews SET clarify_mode = 'email', updated_at = now() WHERE id = ${i.id}`;
  await addMessage(i.id, "interviewer", "note",
    `Thanks again for your interview. We have ${n === 1 ? "one question" : `${n} questions`} about it, one at a time. Reply "skip" to any you'd rather leave as it is.`);
  await addMessage(i.id, "interviewer", "clarify", first.question, first.questionId);
  return { ok: true };
}

/** Clarifications answered after the draft exists: each answer is updated with the smallest change, then the checklist is rebuilt and the admins get the new edition. */
export async function mergeEmailClarifications(interviewId: number) {
  const sql = db();
  const i = await getInterviewById(interviewId);
  if (!i?.draft) return;
  const answered = (i.clarifications ?? []).filter((c) => c.answer !== undefined);
  const byItem = new Map<number, { question: string; answer: string }[]>();
  for (const c of answered) byItem.set(c.questionId, [...(byItem.get(c.questionId) ?? []), { question: c.question, answer: c.answer! }]);
  const items = i.draft.items;
  const notes: string[] = [];
  let unresolved: string[] = [];
  if (byItem.size) {
    const res = await applyClarifications({
      interviewId,
      items: items.filter((it) => byItem.has(it.questionId)).map((it) => ({
        id: it.questionId, heading: it.heading, answer: it.answer, original: it.sourceAnswer ?? it.answer, clarifications: byItem.get(it.questionId)!,
      })),
    }).catch((err) => {
      // The model is unavailable: nothing is changed and every answer goes to the checklist to apply by hand.
      console.error("[clarify] apply failed:", err instanceof Error ? err.message : err);
      return {
        items: new Map<number, { answer: string; note: string }>(),
        unresolved: answered.map((c) => `${headingOf(items, c.questionId)}: founder answered "${c.question}" with "${c.answer}" (not applied, do it by hand)`),
      };
    });
    unresolved = res.unresolved;
    for (const it of items) {
      const r = res.items.get(it.questionId);
      if (!r || r.answer === it.answer) continue;
      if (!it.sourceAnswer) { it.sourceAnswer = it.answer; it.sourceMode = "edited"; }
      it.answer = r.answer;
      const note = `Clarified by the founder${r.note ? `: ${r.note}` : ""}`;
      it.notes = [...(it.notes ?? []), note];
      notes.push(`${it.heading}: ${note}`);
    }
  }
  const skipped = (i.clarifications ?? []).filter((c) => c.skipped);
  const draft = i.draft;
  const prev = draft.checklist ?? { pending: draft.pending ?? [], doubts: [], gaps: draft.gaps ?? [], edits: [] };
  try {
    draft.checklist = await reconcileChecklist({
      interviewId,
      items: items.map((it) => ({ id: it.questionId, heading: it.heading, answer: it.answer, original: it.sourceAnswer ?? it.answer })),
      candidates: {
        pending: prev.pending,
        doubts: [...prev.doubts, ...unresolved, ...skipped.map((c) => `${headingOf(items, c.questionId)}: founder preferred not to clarify (${c.question})`)],
        gaps: prev.gaps,
        edits: [...prev.edits, ...notes],
      },
      clarifications: answered.map((c) => ({ heading: headingOf(items, c.questionId), question: c.question, answer: c.answer! })),
    });
  } catch (err) {
    console.error("[clarify] checklist failed:", err instanceof Error ? err.message : err);
    draft.checklist = { ...prev, edits: [...prev.edits, ...notes], doubts: [...prev.doubts, ...unresolved] };
  }
  await sql`UPDATE interviews SET draft = ${sql.json(draft as never)}, updated_at = now() WHERE id = ${interviewId}`;
  const fresh = await getInterviewById(interviewId);
  if (fresh?.draft && ["in_review", "completed"].includes(fresh.status)) {
    const reviewToken = randomToken(18);
    await sql`UPDATE interviews SET review_token = ${reviewToken} WHERE id = ${interviewId}`;
    await sendDraftForReview({ ...fresh, review_token: reviewToken, draft: fresh.draft }, {
      lead: `${fresh.founder_name}${fresh.company ? ` (${fresh.company})` : ""} has answered the clarification questions. Below is the edition updated with the answers, followed by the editor's checklist; the questions and answers are in the panel.`,
    });
  }
}

function headingOf(items: DraftItem[], questionId: number) {
  return items.find((it) => it.questionId === questionId)?.heading ?? `Question ${questionId}`;
}

function doubtLines(items: DraftItem[], doubts: Doubt[]) {
  return doubts.map((d) => `${headingOf(items, d.id)}: ${d.quote ? `"${d.quote}"` : ""}${d.quote && d.issue ? ", " : ""}${d.issue}`);
}

export async function finishInterview(token: string): Promise<SubmitResult> {
  const sql = db();
  const i = await getInterviewByToken(token);
  if (!i) return { ok: false, error: "Interview not found." };
  const questions = await getQuestions(i.questionnaire_id);
  const last = questions[questions.length - 1];
  if (i.status !== "in_progress" || !last || i.current_position <= last.position) {
    return { ok: false, error: "Please answer all the questions before finishing." };
  }
  const [row] = await sql`
    UPDATE interviews SET status = 'completed', completed_at = now(), draft_status = 'generating', clarify_mode = NULL, updated_at = now()
    WHERE id = ${i.id} AND status = 'in_progress' RETURNING *`;
  if (!row) return { ok: true };
  void generateDraft(i.id);
  void takeHomepageScreenshot(i.id).catch((err) => console.error("[screenshot]", err));
  return { ok: true };
}

/** Builds the review draft: answers merged with their follow-ups and cleaned (translated, typos fixed, remarks to the
 *  interviewer removed), headings rewritten, a final review pass, the intro and a check of the links. */
export async function generateDraft(interviewId: number) {
  const sql = db();
  const i = await getInterviewById(interviewId);
  if (!i) return;
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const newsletter = { name: b.name, about: b.about };
  const answers = await getAnswers(interviewId);
  const answered = answers.filter((a) => !a.skipped && a.text.trim());
  let items: DraftItem[] = answered.map((a) => ({
    questionId: a.question_id,
    layer: a.layer as DraftItem["layer"],
    section: a.section,
    original: a.prompt,
    heading: a.prompt,
    answer: a.text,
  }));
  // What the founder added at the end, when asked if there was anything else: its own item, before the closing question.
  const added = (i.clarifications ?? []).find((c) => c.questionId === ADD_QUESTION_ID && c.answer?.trim());
  if (added) {
    const at = items.findIndex((it) => it.layer === "closing");
    const lastPublic = [...items].reverse().find((it) => it.layer === "public");
    const extra: DraftItem = { questionId: ADD_QUESTION_ID, layer: "public", section: lastPublic?.section ?? null, original: ADD_HEADING, heading: ADD_HEADING, answer: added.answer!.trim() };
    if (at === -1) items.push(extra); else items.splice(at, 0, extra);
  }
  const dropped: { heading: string; reason: string }[] = [];
  const failures: string[] = [];
  let pending: string[] = [];
  let gaps: string[] = [];
  const doubts: Doubt[] = [];

  // 1. One coherent English answer per question: replies to follow-ups merged in, remarks to the interviewer left out.
  try {
    const conv = await conversations(interviewId);
    const ed = await editAnswers({
      interviewId,
      items: items.map((it) => ({
        id: it.questionId, question: it.original, saved: it.answer,
        conversation: it.questionId === ADD_QUESTION_ID ? [{ role: "interviewer question", text: ADD_QUESTION }, { role: "founder", text: it.answer }] : conv.get(it.questionId) ?? [],
      })),
    });
    pending = ed.pending;
    gaps = ed.gaps;
    doubts.push(...ed.doubts);
    const kept: DraftItem[] = [];
    for (const it of items) {
      const e = ed.items.get(it.questionId);
      if (!e) { kept.push(it); continue; }
      if (e.drop) { dropped.push({ heading: it.original, reason: e.notes.join("; ") || "Nothing in the answer was for the reader" }); continue; }
      if (e.english !== it.answer) { it.sourceAnswer = it.answer; it.sourceLanguage = e.language; it.sourceMode = "edited"; it.answer = e.english; }
      if (e.notes.length) it.notes = e.notes;
      kept.push(it);
    }
    items = kept;
  } catch (err) {
    console.error("[draft] answer editing failed:", err instanceof Error ? err.message : err);
    failures.push(`Answer editing: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Headings rewritten so they don't repeat from one issue to the next.
  let rewritten = false;
  try {
    const recent = await sql`
      SELECT i.draft FROM interviews i
      JOIN questionnaires q ON q.id = i.questionnaire_id
      WHERE i.id <> ${interviewId} AND i.draft IS NOT NULL
        AND q.newsletter_id = (SELECT newsletter_id FROM questionnaires WHERE id = ${i.questionnaire_id})
      ORDER BY i.completed_at DESC NULLS LAST LIMIT 8`;
    const recentHeadings: string[] = [];
    for (const r of recent) {
      const d = r.draft as Draft;
      for (const it of d?.items ?? []) if (it.heading !== it.original) recentHeadings.push(it.heading);
    }
    const map = await rewriteHeadings({
      interviewId: i.id,
      newsletter,
      founder: i.founder_name,
      company: i.company,
      items: items.map((it) => ({ id: it.questionId, prompt: it.original, answer: it.answer })),
      recentHeadings: recentHeadings.slice(0, 150),
    });
    for (const it of items) {
      const h = map.get(it.questionId);
      if (h) it.heading = h;
    }
    rewritten = map.size > 0;
  } catch (err) {
    console.error("[draft] heading rewrite failed:", err instanceof Error ? err.message : err);
    failures.push(`Headings: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3. Final review pass over the whole edition.
  let polishNotes: string[] = [];
  try {
    const p = await polishEdition({ interviewId, newsletter, items: items.map((it) => ({ id: it.questionId, heading: it.heading, answer: it.answer })) });
    for (const it of items) {
      const r = p.items.get(it.questionId);
      if (!r) continue;
      if (r.answer !== it.answer) { if (!it.sourceAnswer) { it.sourceAnswer = it.answer; it.sourceMode = "edited"; } it.answer = r.answer; }
      it.heading = r.heading;
    }
    polishNotes = p.notes;
    doubts.push(...p.doubts);
  } catch (err) {
    console.error("[draft] final review failed:", err instanceof Error ? err.message : err);
    failures.push(`Final review: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3b. Nothing may be left in another language: re-translate any answer that still looks Spanish, flag what remains.
  try {
    const left = items.filter((it) => looksSpanish(it.answer) || looksSpanish(it.heading));
    if (left.length) {
      const fixed = await englishOnly({ items: left.map((it) => ({ id: it.questionId, answer: it.answer })) });
      for (const it of left) {
        const f = fixed.get(it.questionId);
        if (f) { it.answer = f; it.notes = [...(it.notes ?? []), "Leftover non-English text translated"]; }
      }
    }
    for (const it of items) if (looksSpanish(it.answer)) gaps.push(`${it.heading}: may still contain text that isn't in English`);
  } catch (err) {
    console.error("[draft] language check failed:", err instanceof Error ? err.message : err);
    failures.push(`Language check: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 4. Intro in the publication's format.
  let intro: Intro | undefined;
  try {
    intro = (await writeIntro({
      interviewId,
      newsletter,
      format: introFormat(b.slug),
      founder: i.founder_name,
      company: i.company,
      publicItems: items.filter((it) => it.layer !== "deep").map((it) => ({ heading: it.heading, answer: it.answer })),
      deepItems: items.filter((it) => it.layer === "deep").map((it) => ({ heading: it.heading, answer: it.answer })),
    })) ?? undefined;
  } catch (err) {
    console.error("[draft] intro failed:", err instanceof Error ? err.message : err);
    failures.push(`Intro: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 5. Links the founder mentions: checked so a broken one is flagged before publishing.
  let links: LinkCheck[] = [];
  try {
    links = await checkLinks([...new Set(items.flatMap((it) => findLinks(it.answer)))]);
  } catch (err) {
    console.error("[draft] link check failed:", err instanceof Error ? err.message : err);
  }

  // 6. One checklist that is true for the final text: notes from every step reconciled, nothing contradicting anything else.
  let checklist: Checklist | undefined;
  try {
    const clar = (i.clarifications ?? []).filter((c) => c.answer !== undefined);
    checklist = await reconcileChecklist({
      interviewId,
      items: items.map((it) => ({ id: it.questionId, heading: it.heading, answer: it.answer, original: it.sourceAnswer ?? it.answer })),
      candidates: {
        pending,
        doubts: [
          ...doubtLines(items, doubts),
          ...(i.clarifications ?? []).filter((c) => c.skipped).map((c) => `${headingOf(items, c.questionId)}: founder preferred not to clarify (${c.question})`),
        ],
        gaps,
        edits: [...items.filter((it) => it.notes?.length).map((it) => `${it.heading}: ${it.notes!.join("; ")}`), ...polishNotes],
      },
      clarifications: clar.map((c) => ({ heading: headingOf(items, c.questionId), question: c.question, answer: c.answer! })),
    });
  } catch (err) {
    console.error("[draft] checklist failed:", err instanceof Error ? err.message : err);
    failures.push(`Checklist: ${err instanceof Error ? err.message : String(err)}`);
  }

  const draft: Draft = { items, generatedAt: new Date().toISOString(), headingsRewritten: rewritten, intro, pending, gaps, dropped, polishNotes, links, checklist };
  if (i.draft?.imagePlacement) draft.imagePlacement = i.draft.imagePlacement; // keep manual photo placement
  await sql`
    UPDATE interviews SET draft = ${sql.json(draft as never)}, draft_status = ${failures.length ? "failed" : "ready"},
      status = CASE WHEN status = 'completed' THEN 'in_review' ELSE status END, updated_at = now()
    WHERE id = ${interviewId}`;

  // A draft with failed steps is never emailed as if it were ready: the admins get a short alert instead.
  if (failures.length) {
    await sendDraftFailedToAdmins(i, failures).catch((err) => console.error("[draft] failure alert failed:", err));
    return;
  }

  // Email the draft to the admins with a one-click approve link (replaces the plain "finished" notice).
  try {
    // Give the homepage screenshot (taken in parallel) up to a minute so the edition has its cover.
    for (let t = 0; t < 12; t++) {
      const [s] = await sql`
        SELECT (SELECT count(*) FROM uploads WHERE interview_id = ${interviewId} AND kind = 'screenshot')::int AS shots, screenshot_error
        FROM interviews WHERE id = ${interviewId}`;
      if (!s || s.shots > 0 || s.screenshot_error) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
    const fresh = await getInterviewById(interviewId);
    if (fresh?.draft && ["in_review", "completed"].includes(fresh.status)) {
      const reviewToken = randomToken(18);
      await sql`UPDATE interviews SET review_token = ${reviewToken} WHERE id = ${interviewId}`;
      await sendDraftForReview({ ...fresh, review_token: reviewToken, draft: fresh.draft });
    } else if (fresh && !fresh.draft) {
      await sendCompletedToAdmins(fresh);
    }
  } catch (err) {
    console.error("[draft] review email failed:", err instanceof Error ? err.message : err);
  }
}
