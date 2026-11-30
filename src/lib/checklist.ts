import type { Draft } from "./interview";

/** The editor's checklist, the same in the review email and the panel. Drafts made before the reconciled
 *  checklist existed fall back to the separate lists each editing step produced. */
export function checklistSections(d: Draft, opts: { intro: boolean; edits: boolean }): { title: string; lines: string[] }[] {
  const out: { title: string; lines: string[] }[] = [];
  if (opts.intro && d.intro?.titles?.length) out.push({ title: "Title options (the first one is used)", lines: d.intro.titles.map((t) => `${t.title} | ${t.subtitle}`) });
  if (opts.intro && d.intro?.pullQuote) out.push({ title: "Suggested pull quote", lines: [d.intro.pullQuote] });
  const c = d.checklist;
  const pending = c ? c.pending : d.pending ?? [];
  const gaps = c ? c.gaps : d.gaps ?? [];
  if (pending.length) out.push({ title: "Pending from the founder", lines: pending });
  if (c?.doubts.length) out.push({ title: "Left as the founder wrote it, to check with them", lines: c.doubts });
  if (gaps.length) out.push({ title: "Gaps to fill", lines: gaps });
  const broken = (d.links ?? []).filter((l) => !l.ok);
  if (broken.length) out.push({ title: "Links that didn't load", lines: broken.map((l) => `${l.url} (${l.status})`) });
  if (d.dropped?.length) out.push({ title: "Answers left out", lines: d.dropped.map((x) => `${x.heading}: ${x.reason}`) });
  if (opts.edits) {
    if (c) {
      if (c.edits.length) out.push({ title: "Edits to the answers", lines: c.edits });
    } else {
      const edits = d.items.filter((it) => it.notes?.length).map((it) => `${it.heading}: ${it.notes!.join("; ")}`);
      if (edits.length) out.push({ title: "Edits to the answers", lines: edits });
      if (d.polishNotes?.length) out.push({ title: "Final review pass", lines: d.polishNotes });
    }
  }
  return out;
}
