export const newsletters = [
  {
    slug: "indie-hustle",
    name: "Indie Hustle",
    publisher: "Founders Courier",
    website: "https://indiehustle.co",
    logo: "/brand/horizontal_color.svg",
    senderName: "Indie Hustle",
    replyTo: "the@indiehustle.co",
    publishWeekday: 2,
    launchDate: null,
    about: "a newsletter that publishes written interviews with founders of established, profitable online businesses",
  },
  {
    slug: "founders-struggles",
    name: "Founders Struggles",
    publisher: "Founders Courier",
    website: "https://foundersstruggles.com",
    logo: "/brand/founders-struggles-logo-color.svg",
    senderName: "Founders Struggles",
    replyTo: "the@indiehustle.co",
    publishWeekday: 4,
    launchDate: "2026-12-03",
    about: "a newsletter that publishes written interviews with founders in the middle of the journey: projects still being built, not yet consolidated, where the interest is in real difficulties, open decisions and honest numbers",
  },
];

export const questionnaires = [
  {
    newsletter: "indie-hustle",
    version: "v2",
    welcome:
      "Welcome, and thanks for taking part in Indie Hustle.\n\nThe questions are in English, but if you're more comfortable writing in another language, that's no problem: the final version will be in English.\n\nDon't worry about typos either: everything will be corrected in the final version, and we'll send it to you for your review and final approval prior to its publication.\n\nYou'll receive the questions one at a time, and at the end you'll be able to review and edit all your answers. You can pause the interview at any time: everything you write is saved as you go, and you can pick up where you left off.\n\nIf the system detects that an answer is short or incomplete, it may ask you to clarify or expand on it.",
    deepDiveIntro:
      "That's the end of the public interview. The next questions are for the newsletter's paid subscribers, where founders usually share (voluntarily) more complete information. This part is optional: you can skip any or all of the questions by replying \"skip\". That said, I really appreciate it when founders do answer, because it helps me give my most loyal readers more detailed information. When a founder doesn't answer these questions, I write an analysis instead, which is also sent to them for review before publication.",
    closing:
      "Thank you, that's the whole interview.\n\nOne last thing before you send it: please add a photo of yourself. We strongly recommend it, because readers like to put a face to the story. You can also add your logo, screenshots or any other visuals. If you'd rather send images or links later, just reply to any of our emails.",
    rightsClause:
      "By approving (clicking Approve or replying OK to our email), you confirm that this interview reflects your answers and you assign to Founders Courier, publisher of Indie Hustle, all rights in this interview (including authorization to use your name, photo, logo and any images provided together with the interview). Founders Courier may publish, edit, adapt and reproduce it, in whole or in part, in its newsletter, website, social media and any other format, including compilations, reports and books, provided that it respects the integrity of the original message and does not manipulate or misrepresent it. You may republish your interview anywhere, as long as you credit Indie Hustle as the original source.",
    questions: [
      { layer: "public", prompt: "Who are you and what are you building?", helper: "Tell us as much as you like: who you are, what you do, what the business is and how you got here. Don't worry about order or polish, just tell it the way it comes to mind." },
      { layer: "public", prompt: "What was the original problem, and what made you confident it was worth solving?", helper: "We want to hear about validation, not just inspiration. What signal told you this was real?" },
      { layer: "public", prompt: "What almost killed the business in the early days?", helper: "The first real friction. The moment things got uncomfortable. Be specific." },
      { layer: "public", prompt: "How did you get your first 100 customers?", helper: "Channel + action + result. Not theory, what you actually did." },
      { layer: "public", prompt: "What tools or systems run your business today?", helper: "Tech stack, AI tools, automations, platforms. What would break if you lost access to them?" },
      { layer: "public", prompt: "How are you using AI in your workflow right now?", helper: "Be honest. If you're barely using it, say so. If it's core to your operations, walk us through it." },
      { layer: "public", prompt: "At what point did this stop feeling fragile?", helper: "Was it an MRR number? A specific milestone? When did you start sleeping better?" },
      { layer: "public", prompt: "Current Snapshot", helper: "Give us the numbers:\n- Current MRR\n- Growth rate (last 3 months)\n- Business model (subscription / ads / product sales / hybrid)\n- Team size" },
      { layer: "public", prompt: "Since launch, what marketing strategies or channels have moved the needle most?", helper: "What's working now? Any channel that surprised you? Anything that looked promising but flopped?" },
      { layer: "public", prompt: "Where can readers learn more about you and your business?", helper: "Drop your links: website, X, newsletter, YouTube, whatever matters." },

      { layer: "deep", section: "Inflection Points", prompt: "What single decision changed the growth curve?" },
      { layer: "deep", section: "Inflection Points", prompt: "What metric told you something real was happening, beyond vanity numbers?" },
      { layer: "deep", section: "Inflection Points", prompt: "When did growth start feeling predictable instead of lucky?" },
      { layer: "deep", section: "Acquisition System", prompt: "Walk us through how customers actually find you today.", helper: "- Main acquisition channel and why it works for you\n- Rough % breakdown by channel\n- CAC estimate (even ballpark helps)\n- Conversion rate: visitor to customer\n- A channel that looked promising but didn't pan out" },
      { layer: "deep", section: "Unit Economics", prompt: "The numbers that actually matter. Share what you're comfortable with.", helper: "- ARPU (average revenue per user)\n- LTV (lifetime value)\n- Churn rate\n- Margin\n- How long did it take to reach profitability?" },
      { layer: "deep", section: "How It Actually Runs", prompt: "How many hours a week does this take you right now?" },
      { layer: "deep", section: "How It Actually Runs", prompt: "What's systemized vs. what still needs your hands on it?" },
      { layer: "deep", section: "How It Actually Runs", prompt: "If you disappeared for 30 days, what would break first?" },
      { layer: "deep", section: "AI & Tools Deep Dive", prompt: "What AI tool has had the biggest ROI impact on your business?" },
      { layer: "deep", section: "AI & Tools Deep Dive", prompt: "Is there a workflow you've automated with AI that you'd never go back to doing manually?" },
      { layer: "deep", section: "AI & Tools Deep Dive", prompt: "What's one AI tool or trend you're watching closely for the next 6 months?" },
      { layer: "deep", section: "Risk Reassessment", prompt: "What risk did you overestimate early on?" },
      { layer: "deep", section: "Risk Reassessment", prompt: "What risk do you see clearly now that you didn't before?" },
      { layer: "deep", section: "Risk Reassessment", prompt: "What could realistically hurt your growth in the next 12 months?" },
      { layer: "deep", section: "Strategic Outlook", prompt: "Is this a lifestyle business or are you building to scale?" },
      { layer: "deep", section: "Strategic Outlook", prompt: "Does this have exit potential? Have you thought about it?" },
      { layer: "deep", section: "Strategic Outlook", prompt: "What would double the valuation?" },

      { layer: "closing", prompt: "Give one tactical move someone building today could implement this week.", helper: "No theory, something they can start on Monday." },
    ],
  },

  {
    newsletter: "founders-struggles",
    version: "v1",
    welcome:
      "Welcome, and thanks for taking part in Founders Struggles.\n\nThe questions are in English, but if you're more comfortable writing in another language, that's no problem: the final version will be in English.\n\nDon't worry about typos either: everything will be corrected in the final version, and we'll send it to you for your review and final approval prior to its publication.\n\nYou'll receive the questions one at a time, and at the end you'll be able to review and edit all your answers. You can pause the interview at any time: everything you write is saved as you go, and you can pick up where you left off.\n\nIf the system detects that an answer is short or incomplete, it may ask you to clarify or expand on it.",
    deepDiveIntro:
      "That's the end of the public interview. The next questions are for the newsletter's paid subscribers, where founders usually share (voluntarily) more complete information. This part is optional: you can skip any or all of the questions by replying \"skip\". That said, I really appreciate it when founders do answer, because it helps me give my most loyal readers more detailed information. When a founder doesn't answer these questions, I write an analysis instead, which is also sent to them for review before publication.",
    closing:
      "Thank you, that's the whole interview.\n\nOne last thing before you send it: please add a photo of yourself. We strongly recommend it, because readers like to put a face to the story. You can also add your logo, screenshots or any other visuals. If you'd rather send images or links later, just reply to any of our emails.",
    rightsClause:
      "By approving (clicking Approve or replying OK to our email), you confirm that this interview reflects your answers and you assign to Founders Courier, publisher of Founders Struggles, all rights in this interview (including authorization to use your name, photo, logo and any images provided together with the interview). Founders Courier may publish, edit, adapt and reproduce it, in whole or in part, in its newsletter, website, social media and any other format, including compilations, reports and books, provided that it respects the integrity of the original message and does not manipulate or misrepresent it. You may republish your interview anywhere, as long as you credit Founders Struggles as the original source.",
    questions: [
      { layer: "public", prompt: "Who are you and what are you building?", helper: "Tell us as much as you like: who you are, what you do, what the business is and how you got here. Don't worry about order or polish, just tell it the way it comes to mind." },
      { layer: "public", prompt: "Are you doing this alone? If so, what's the loneliest part?" },
      { layer: "public", prompt: "Is this your first project? If not, what did previous attempts teach you?" },
      { layer: "public", prompt: "What problem made you start this project?" },
      { layer: "public", prompt: "What is one decision that materially changed the trajectory of your project?" },
      { layer: "public", prompt: "What are you optimizing for right now?" },
      { layer: "public", prompt: "How much time are you putting into this per week?" },
      { layer: "public", prompt: "What specific challenges are you facing in the next 30–60 days?" },
      { layer: "public", prompt: "What would have to be true in 12 months for you to consider this a success?" },
      { layer: "public", prompt: "What mistake cost you the most, and why didn't you see it coming?" },
      { layer: "public", prompt: "What kind of customers are not a good fit for you?" },
      { layer: "public", prompt: "If this fails in 12 months, what will most likely be the reason?" },
      { layer: "public", prompt: "Do you see AI as a risk, as an opportunity, or both? Please explain." },
      { layer: "public", prompt: "Where can readers learn more about your project?" },

      { layer: "deep", section: "Strategic", prompt: "What metric truly determines whether this works, beyond vanity metrics?" },
      { layer: "deep", section: "Strategic", prompt: "Where is this project structurally fragile right now?" },
      { layer: "deep", section: "Strategic", prompt: "What decision are you postponing, and why?" },
      { layer: "deep", section: "Strategic", prompt: "If your revenue stopped for three months, what would you do first?" },
      { layer: "deep", section: "Strategic", prompt: "What assumption about your business could turn out to be completely wrong?" },
      { layer: "deep", section: "Strategic", prompt: "What important question about your business do most people fail to ask you?" },
      { layer: "deep", section: "Financial", prompt: "What does your revenue look like right now? Give us the real numbers." },
      { layer: "deep", section: "Financial", prompt: "Which is your main source of income?" },
      { layer: "deep", section: "Financial", prompt: "How long can you keep going at the current burn rate?" },
      { layer: "deep", section: "Financial", prompt: "What's your churn telling you, and are you listening?" },
      { layer: "deep", section: "Financial", prompt: "How much money did you need to get started?" },
      { layer: "deep", section: "Operational", prompt: "Walk us through your current customer acquisition: where do they come from and where do you lose them?" },
      { layer: "deep", section: "Strategic Outlook", prompt: "Are you building this to keep, to sell, or you haven't decided yet? What's your timeline?" },
      { layer: "deep", section: "Connection", prompt: "Are you open to hearing from our readers directly? If so, where can they follow you?", helper: "Please share the links (website, X, LinkedIn, Substack…). If you don't have them at hand, you can reply to any of our emails later." },

      { layer: "closing", prompt: "Give one concrete, actionable plan someone building a project right now could implement this week." },
    ],
  },
];

// Founders Struggles v2: after the fragility question, ask how the founder protects against it.
// A new version so that interviews on v1 keep their question ids.
{
  const v1 = questionnaires.find((q) => q.newsletter === "founders-struggles" && q.version === "v1");
  const at = v1.questions.findIndex((q) => q.prompt === "Where is this project structurally fragile right now?");
  const questions = [...v1.questions];
  questions.splice(at + 1, 0, { layer: "deep", section: "Strategic", prompt: "How are you protecting yourself against that?" });
  questionnaires.push({ ...v1, version: "v2", questions });
}

// Indie Hustle v3: the Deep Dive asked three questions per block on the same topic, which in a chat,
// one at a time, felt repetitive. One question per block, with the other angles as guidance.
{
  const v2 = questionnaires.find((q) => q.newsletter === "indie-hustle" && q.version === "v2");
  const keep = (start) => v2.questions.find((q) => q.layer === "deep" && q.prompt.startsWith(start));
  const deep = [
    { layer: "deep", section: "Inflection Points", prompt: "What single decision changed the growth curve, and what told you it was really working?", helper: "The metric that mattered beyond vanity numbers, and when growth started feeling predictable instead of lucky." },
    keep("Walk us through how customers actually find you today."),
    keep("The numbers that actually matter."),
    { layer: "deep", section: "How It Actually Runs", prompt: "How many hours a week does this take you, and what would break first if you disappeared for 30 days?", helper: "What's systemized and what still needs your hands on it." },
    { layer: "deep", section: "AI & Tools", prompt: "Which AI tool or automation has had the biggest impact on your business, and what are you watching for the next 6 months?" },
    { layer: "deep", section: "Risk Reassessment", prompt: "Which risk did you misjudge early on, and what could realistically hurt your growth in the next 12 months?" },
    { layer: "deep", section: "Strategic Outlook", prompt: "Lifestyle business or building to scale? Have you thought about an exit, and what would double the valuation?" },
  ];
  if (deep.some((q) => !q)) throw new Error("Indie Hustle v3: a kept Deep Dive question was not found in v2");
  const questions = [
    ...v2.questions.filter((q) => q.layer === "public"),
    ...deep,
    ...v2.questions.filter((q) => q.layer === "closing"),
  ];
  questionnaires.push({ ...v2, version: "v3", questions });
}
