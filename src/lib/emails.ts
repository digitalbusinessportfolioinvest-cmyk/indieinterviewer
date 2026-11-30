import { escapeHtml, layout, sendEmail, textWithLink } from "./email";
import type { Draft } from "./interview";
import { introLines, buildEdition, type Edition } from "./edition";
import { linkParts } from "./links";
import { checklistSections } from "./checklist";
import { db } from "./db";
import { estimatePublication, formatDay } from "./schedule";
import { config } from "./config";
import { brandForQuestionnaire, fromHeader, type Brand } from "./brand";

type Button = { label: string; url: string };

function send(kind: string, to: string | string[], subject: string, paragraphs: string[], button?: Button, interviewId?: number, idempotencyKey?: string, brand?: Brand) {
  return sendEmail({
    kind,
    to,
    subject,
    text: textWithLink(paragraphs, button),
    html: layout(paragraphs, button, brand?.name),
    interviewId,
    idempotencyKey,
    from: brand ? fromHeader(brand) : undefined,
    replyTo: brand?.replyTo,
  });
}

type WithQn = { id: number; questionnaire_id: number };

export function sendMagicLink(email: string, url: string) {
  return send("magic_link", email, "Your IndieInterviewer sign-in link", [
    "Use the button below to sign in to IndieInterviewer. The link works once and expires in 20 minutes.",
    "If you didn't ask for it, you can ignore this email.",
  ], { label: "Sign in", url });
}

export async function sendInvitation(i: WithQn & { founder_name: string; founder_email: string; token: string }) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/i/${i.token}`;
  return send("invitation", i.founder_email, `Your ${b.name} interview`, [
    `Hi ${i.founder_name},`,
    `Thanks for agreeing to be interviewed for ${b.name}. The interview runs on the page below: the questions come one at a time, everything you write is saved as you go, and you can pause and come back to it whenever you like using the same link.`,
  ], { label: "Start the interview", url }, i.id, `invite-${i.id}-${i.token.slice(0, 8)}`, b);
}

export async function sendReminder(i: WithQn & { founder_name: string; founder_email: string; token: string }, answered: number, total: number) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/i/${i.token}`;
  return send("reminder", i.founder_email, `Your ${b.name} interview is waiting for you`, [
    `Hi ${i.founder_name},`,
    `Just a friendly reminder: your ${b.name} interview is waiting where you left it. You've answered ${answered} of ${total} questions, and everything you wrote is saved.`,
    "Whenever you have a moment, you can pick it up with the same link.",
  ], { label: "Continue the interview", url }, i.id, `reminder-${i.id}`, b);
}

/** The founder is asked to clarify a few points of an interview already sent; they answer on their interview page. */
export function clarificationEmailContent(b: Brand, i: { founder_name: string; token: string }, questions: string[]) {
  const url = `${config.appUrl()}/i/${i.token}`;
  return {
    subject: `A few quick questions about your ${b.name} interview`,
    paragraphs: [
      `Hi ${i.founder_name},`,
      `Thanks again for your interview. While preparing it for publication we found ${questions.length === 1 ? "one point" : `${questions.length} points`} we'd rather confirm with you than guess, so the edition says exactly what you mean:`,
      questions.map((q, k) => `${k + 1}. ${q}`).join("\n"),
      "You can answer them on your interview page, one at a time; it only takes a few minutes. If you'd rather leave something as it is, just reply \"skip\" to that question.",
    ],
    button: { label: "Answer the questions", url },
  };
}

export async function sendClarificationRequest(i: WithQn & { founder_name: string; founder_email: string; token: string }, questions: string[]) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const c = clarificationEmailContent(b, i, questions);
  return send("clarification", i.founder_email, c.subject, c.paragraphs, c.button, i.id, `clarify-${i.id}-${questions.length}-${Date.now().toString(36).slice(0, 6)}`, b);
}

export async function sendCompletedToAdmins(i: WithQn & { founder_name: string; company: string | null; deep_skipped_count: number }) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/admin/interviews/${i.id}`;
  const deep = i.deep_skipped_count > 0
    ? `The founder skipped ${i.deep_skipped_count} Deep Dive question(s), so this one needs an analysis.`
    : "The founder answered every Deep Dive question.";
  return send("completed", config.adminEmails(), `Interview finished: ${i.founder_name}${i.company ? ` (${i.company})` : ""}`, [
    `${i.founder_name} has finished the ${b.name} interview.`,
    deep,
    "The draft with the rewritten question headings is being generated and will be ready for review in a few minutes.",
  ], { label: "Review the interview", url }, i.id, `completed-${i.id}`, b);
}

export async function sendApprovalRequest(i: WithQn & { founder_name: string; founder_email: string; approval_token: string; draft: Draft | null; analysis: string | null }) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/approve/${i.approval_token}`;
  const paragraphs = [
    `Hi ${i.founder_name},`,
    "Your interview is ready: this is the edition we will publish, with the cover and your photos. You can read it below or on the page linked from the button.",
    "If everything reflects your answers, approve it with the button, or simply reply OK to this email. Either way, by approving you accept the terms at the end of this email.",
    "If anything needs changing, just reply to this email and tell us what.",
  ];
  const est = await estimatePublication(i.id).catch(() => null);
  if (est) paragraphs.splice(2, 0, est.from === est.to
    ? `Planned publication: ${formatDay(est.from)}.`
    : `Estimated publication: between ${formatDay(est.from)} and ${formatDay(est.to)}. We'll confirm the exact date once you approve.`);
  const button = { label: "Read and approve", url };
  if (!i.draft) return send("approval_request", i.founder_email, `Your ${b.name} interview is ready for your approval`, paragraphs, button, i.id, undefined, b);
  const edition = await buildEdition(i.id, i.draft, i.analysis);
  const [{ rights_clause: clause }] = await db()`SELECT rights_clause FROM questionnaires WHERE id = ${i.questionnaire_id}`;
  const termsHtml = `<div style="border-top:1px solid #ddd;margin-top:32px;padding-top:12px"><p style="font-weight:700;margin:0 0 8px">Terms you accept by approving</p><p style="font-size:14px;line-height:1.5;color:#333;margin:0">${escapeHtml(clause)}</p></div>`;
  return sendEmail({
    kind: "approval_request",
    to: i.founder_email,
    subject: `Your ${b.name} interview is ready for your approval`,
    text: `${textWithLink(paragraphs, button)}\n\n---\n\n${editionText(edition, false)}\n\n---\n\nTERMS YOU ACCEPT BY APPROVING\n\n${clause}`,
    html: layout(paragraphs, button, b.name, editionHtml(edition, false) + termsHtml),
    interviewId: i.id,
    from: fromHeader(b),
    replyTo: b.replyTo,
  });
}

export async function sendChangeRequestToAdmins(i: WithQn & { founder_name: string; company: string | null }, heading: string, text: string) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/admin/interviews/${i.id}`;
  return send("change_request", config.adminEmails(), `Change requested: ${i.founder_name}${i.company ? ` (${i.company})` : ""} · ${b.name}`, [
    `${i.founder_name} asked for a change in the ${b.name} interview.`,
    `Answer: ${heading || "(general)"}`,
    `Request: ${text}`,
    "Edit the draft in the panel and send it for approval again; the founder will get the updated edition.",
  ], { label: "Open the interview", url }, i.id, undefined, b);
}

export async function sendDraftFailedToAdmins(i: WithQn & { founder_name: string; company: string | null }, failures: string[]) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/admin/interviews/${i.id}`;
  const credits = failures.some((f) => /\b402\b|credits/i.test(f));
  return send("draft_failed", config.adminEmails(), `Draft not ready: ${i.founder_name}${i.company ? ` (${i.company})` : ""} · ${b.name}`, [
    `The edition of the ${b.name} interview with ${i.founder_name} could not be prepared, so nothing has been sent for review.`,
    credits ? "Reason: the OpenRouter account has run out of credits. Add credits, then regenerate the draft from the panel." : "Some steps failed. Regenerate the draft from the panel.",
    ...failures.map((f) => `· ${f.slice(0, 300)}`),
  ], { label: "Open the interview", url }, i.id, undefined, b);
}

export async function sendApprovedToAdmins(i: WithQn & { founder_name: string; company: string | null }) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const url = `${config.appUrl()}/admin/interviews/${i.id}`;
  return send("approved", config.adminEmails(), `Approved: ${i.founder_name}${i.company ? ` (${i.company})` : ""}`, [
    `${i.founder_name} has approved the ${b.name} interview and accepted the rights clause.`,
    "The next step is to send them the estimated publication date.",
  ], { label: "Open the interview", url }, i.id, `approved-${i.id}`, b);
}

export async function sendPublicationDate(i: WithQn & { founder_name: string; founder_email: string }, dateLabel: string) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  return send("publication_date", i.founder_email, `Your ${b.name} interview: publication date`, [
    `Hi ${i.founder_name},`,
    `Thanks for approving your interview. It is scheduled to be published in ${b.name} on ${dateLabel}.`,
    "We'll let you know if anything changes.",
  ], undefined, i.id, undefined, b);
}

function linkedHtml(text: string) {
  return linkParts(text).map((p) => (p.href ? `<a href="${escapeHtml(p.href)}" style="color:#2b5d8a">${escapeHtml(p.text)}</a>` : escapeHtml(p.text))).join("");
}

function editionHtml(e: Edition, forAdmin = true) {
  const img = (u: string, alt: string) => `<img src="${escapeHtml(u)}" alt="${escapeHtml(alt)}" style="display:block;width:100%;max-width:560px;height:auto;border:1px solid #ddd;border-radius:6px;margin:18px 0">`;
  let html = "";
  if (e.intro) {
    html += `<h1 style="font-size:24px;line-height:1.25;margin:20px 0 6px">${escapeHtml(e.intro.title)}</h1>`;
    if (e.intro.subtitle) html += `<p style="font-size:16px;color:#555;margin:0 0 8px">${escapeHtml(e.intro.subtitle)}</p>`;
  }
  html += e.cover ? img(e.cover.url, "Cover") : forAdmin ? `<p style="color:#a3271c;font-size:14px">No cover yet (homepage screenshot missing).</p>` : "";
  if (e.intro) {
    const [first, ...rest] = e.intro.hook.split(/(?<=[.!?])\s+/);
    html += `<p style="line-height:1.55;margin:0 0 10px"><strong>${escapeHtml(first)}</strong>${rest.length ? ` ${escapeHtml(rest.join(" "))}` : ""}</p>`;
    if (e.intro.snapshot) html += `<p style="color:#555;margin:0 0 10px">Snapshot: ${escapeHtml(e.intro.snapshot)}</p>`;
    for (const bl of e.intro.bullets) if (bl.text) html += `<p style="margin:0 0 8px"><strong>${escapeHtml(bl.label)}:</strong> → ${escapeHtml(bl.text)}</p>`;
    if (e.intro.teaser) html += `<p style="margin:10px 0 0">${escapeHtml(e.intro.teaser)}</p>`;
  }
  for (const bl of e.blocks) {
    if (bl.type === "section") html += `<div style="margin:40px 0 8px;padding:14px 16px;border-top:3px solid #c9725f;border-bottom:1px solid #e3c4bb;background:#fbf1ee"><div style="font-size:20px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#a24e3c">${escapeHtml(bl.label)}</div><div style="font-size:14px;color:#6b4a42;margin-top:2px">For paid subscribers</div></div>`;
    else if (bl.type === "image") html += img(bl.image.url, bl.image.filename);
    else html += `<h3 style="font-size:16px;margin:22px 0 6px">${escapeHtml(bl.heading)}</h3><p style="margin:0;line-height:1.55;white-space:pre-wrap">${linkedHtml(bl.answer.trim())}</p>`;
  }
  return `<div style="border-top:1px solid #ddd;margin-top:28px;padding-top:4px">${html}</div>`;
}

function editionText(e: Edition, forAdmin = true) {
  const parts: string[] = [];
  if (e.intro) parts.push(e.intro.title.toUpperCase(), e.intro.subtitle);
  if (e.cover) parts.push(`[Cover: ${e.cover.url}]`);
  else if (forAdmin) parts.push("[No cover yet]");
  if (e.intro) parts.push(...introLines(e.intro, "text"));
  for (const bl of e.blocks) {
    if (bl.type === "section") parts.push(`==============================\n${bl.label.toUpperCase()} · FOR PAID SUBSCRIBERS\n==============================`);
    else if (bl.type === "image") parts.push(`[Image: ${bl.image.url}]`);
    else parts.push(`${bl.heading}\n${bl.answer.trim()}`);
  }
  return parts.filter(Boolean).join("\n\n");
}

/** Editor's checklist for the review email: title options, pull quote, pending items, doubts, gaps, links, edits. */
function reviewNotes(d: Draft) {
  return checklistSections(d, { intro: true, edits: true });
}

function reviewNotesHtml(d: Draft) {
  return reviewNotes(d).map((sct) => `<p style="margin:16px 0 4px;font-weight:600;font-size:14px">${escapeHtml(sct.title)}</p><ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.5">${sct.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`).join("");
}

function reviewNotesText(d: Draft) {
  return reviewNotes(d).map((sct) => `${sct.title.toUpperCase()}\n${sct.lines.map((l) => `- ${l}`).join("\n")}`).join("\n\n");
}

/** Sends the finished draft to the admins with a one-click link to approve it and send it to the founder. */
export async function sendDraftForReview(i: WithQn & {
  founder_name: string; company: string | null; deep_skipped_count: number;
  draft: Draft; analysis: string | null; review_token: string; homepage_url: string | null;
}, opts: { lead?: string } = {}) {
  const b = await brandForQuestionnaire(i.questionnaire_id);
  const panel = `${config.appUrl()}/admin/interviews/${i.id}`;
  const needsAnalysis = i.deep_skipped_count > 0 && !i.analysis?.trim();
  const paragraphs = [
    opts.lead ?? `${i.founder_name}${i.company ? ` (${i.company})` : ""} has finished the ${b.name} interview. Below is the edition as subscribers will read it, followed by the editor's checklist. The founder's original answers are in the panel.`,
    needsAnalysis
      ? `The founder skipped ${i.deep_skipped_count} Deep Dive question(s), so it needs your analysis before it can go to the founder. Write it in the panel and send it from there.`
      : "If it's good to go, approve it with the button and it will be sent to the founder for their approval. To change anything first, edit it in the panel.",
  ];
  const est = await estimatePublication(i.id).catch(() => null);
  if (est) paragraphs.push(est.from === est.to
    ? `Publication date already set: ${formatDay(est.from)}.`
    : `Estimated publication: ${formatDay(est.from)} (next free slot), with a margin up to ${formatDay(est.to)}.`);
  const edition = await buildEdition(i.id, i.draft, i.analysis);
  const button = needsAnalysis
    ? { label: "Open in the panel", url: panel }
    : { label: "Approve and send to founder", url: `${config.appUrl()}/review/${i.review_token}` };
  const extra = `${needsAnalysis ? "" : `<p style="margin:0 0 8px;font-size:14px"><a href="${escapeHtml(panel)}" style="color:#333">Edit in the panel</a></p>`}${editionHtml(edition)}${reviewNotes(i.draft).length ? `<div style="border-top:3px solid #333;margin-top:36px;padding-top:6px"><p style="font-size:18px;font-weight:700;margin:12px 0 0">Editor's checklist</p>${reviewNotesHtml(i.draft)}</div>` : ""}`;
  return sendEmail({
    kind: "draft_review",
    to: config.adminEmails(),
    subject: `Review: ${i.founder_name}${i.company ? ` (${i.company})` : ""} · ${b.name}`,
    text: `${textWithLink(paragraphs, button)}\n\nPanel: ${panel}\n\n---\n\n${editionText(edition)}\n\n---\n\nEDITOR'S CHECKLIST\n\n${reviewNotesText(i.draft)}`,
    html: layout(paragraphs, button, b.name, extra),
    interviewId: i.id,
    from: fromHeader(b),
    replyTo: b.replyTo,
  });
}
