// Everything the city says about Ifiok. Descriptions are the ones on the GitHub
// profile; the short tags and interface labels were written by ChatGPT.
const DEMOS = "https://github.com/Jeff5812/ifiok-automation-demos/tree/main";

export const NAME = "Hi, I’m Ifiok Columba";
export const BIO = "Building from 2078";

export const PROJECTS = [
  { id: "chatreceipt", name: "Chat Receipt", tag: "Records agreed, paid, and owed",
    line: "Turns WhatsApp deal screenshots or chat exports into a record of what was agreed, paid, and is still owed.",
    live: "https://chatreceipt.vercel.app", code: "https://github.com/Jeff5812/chatreceipt" },
  { id: "mayoredits", name: "Mayor Edits", tag: "Video studio site with subtitle tools",
    line: "Website for a video editing studio, with a back office for uploads and automatic subtitle generation and translation.",
    live: "https://mayor-edits.vercel.app", code: "https://github.com/Jeff5812/mayor-edits" },
  { id: "meridian", name: "Meridian Scheduling Agent", tag: "Books and manages consultations on Telegram",
    line: "Telegram AI receptionist for booking, rescheduling, and cancelling consultations. The database decides what’s allowed.",
    code: `${DEMOS}/meridian-scheduling-agent` },
  { id: "stripebot", name: "Stripe Docs Support Bot", tag: "Answers Stripe questions from its docs",
    line: "Telegram bot that answers Stripe integration questions from Stripe’s docs and says when it doesn’t know.",
    code: `${DEMOS}/stripe-docs-support-bot` },
  { id: "labresults", name: "Lab Results Follow-Up", tag: "Follows up on unconfirmed lab results",
    line: "Reminds patients about lab results and brings in a community health worker when nobody confirms.",
    code: `${DEMOS}/clinic-lab-escalation-system` },
  { id: "loans", name: "Loan Collections Router", tag: "Routes overdue accounts for collection",
    line: "Daily micro-lender collections workflow where AI reads overdue accounts, code routes them, and unclear cases go to a person.",
    code: `${DEMOS}/loan-collection-system` },
  { id: "invoices", name: "Invoice Intake & Anomaly Detection", tag: "Finds invoice errors and duplicate payments",
    line: "Catches invoice math errors and duplicate payments without manual data entry.",
    code: `${DEMOS}/invoice-intake-anomaly-detection` },
  { id: "leads", name: "AI Lead Scoring and Routing", tag: "Scores and routes inbound leads",
    line: "Scores inbound leads on intent and fit, then routes them to the right regional team with an SLA.",
    code: `${DEMOS}/ai-lead-scoring-and-routing` },
  { id: "formflow", name: "Formflow", tag: "React and FastAPI form builder",
    line: "Form builder built with React, FastAPI, and PostgreSQL, deployed to AWS EC2 with CI/CD, versioned images, and a tested rollback.",
    code: "https://github.com/Jeff5812/Formflow" },
  { id: "quicktill", name: "QuickTill", tag: "Point-of-sale app with blue-green deployment",
    line: "Point-of-sale app. I built its CI workflow and blue-green deployment on Azure.",
    code: "https://github.com/Onifaith22/QuickTill" },
];
export const ALL_PROJECTS = "https://github.com/Jeff5812/ifiok-automation-demos";

export const ABOUT = [
  "I’m a software and AI automation engineer in Nigeria, working remotely. I build web apps, AI agents, and n8n workflows for real businesses.",
  "I trained as a nurse and completed TechCrush’s AI Automation program in 2026. I’m open to remote roles and freelance work.",
];
export const TOOLS = ["Python", "FastAPI", "TypeScript", "Next.js", "React", "n8n", "PostgreSQL", "Supabase", "Claude", "Gemini", "Hugging Face", "WhatsApp", "Telegram", "Docker", "GitHub Actions", "AWS", "Azure", "Cloudflare", "Vercel"];
export const NODE_NAMES = ["WhatsApp", "Telegram", "n8n"];
export const CONTACT = [
  { label: "Email", text: "wizicolumba@gmail.com", href: "mailto:wizicolumba@gmail.com" },
  { label: "X", text: "@rust_automates", href: "https://x.com/rust_automates" },
  { label: "Upwork", text: "Profile", href: "https://www.upwork.com/freelancers/~01c94dc22db54d989f" },
  { label: "Portfolio", text: "ifiok-portfolio.vercel.app", href: "https://ifiok-portfolio.vercel.app" },
];

export const BANNER = { intro: "A city built from the work", outro: "Click the banner to explore the city" };
export const UI = {
  hint: "Hover or tap landmarks to explore; drag to look around, pinch or scroll to zoom.",
  about: "About Ifiok", projects: "Projects", tools: "Tools", contact: "Contact",
  tour: "Start tour", stopTour: "Stop tour", next: "Next", previous: "Previous", close: "Close",
  live: "Live site", code: "View code", email: "Email Ifiok", allProjects: "All n8n projects",
};

// Where each landmark stands: angle in degrees around the core (0 = +z), distance from it.
export const LAYOUT = [
  { id: "chatreceipt", kind: "project", angle: 97.5, radius: 13.5, h: 12.5, w: 2.8, shape: "taper" },
  { id: "mayoredits", kind: "project", angle: 135.5, radius: 20, h: 11, w: 2.7, shape: "round" },
  { id: "meridian", kind: "project", angle: 170.5, radius: 13.5, h: 13, w: 2.7, shape: "hex" },
  { id: "stripebot", kind: "project", angle: 198.5, radius: 22.5, h: 10.5, w: 2.5, shape: "box" },
  { id: "labresults", kind: "project", angle: 235.5, radius: 17, h: 11.5, w: 2.6, shape: "round" },
  { id: "loans", kind: "project", angle: 267.5, radius: 12.5, h: 12, w: 2.6, shape: "box" },
  { id: "invoices", kind: "project", angle: 297.5, radius: 20.5, h: 10, w: 2.7, shape: "taper" },
  { id: "leads", kind: "project", angle: 335.5, radius: 13, h: 11, w: 2.5, shape: "hex" },
  { id: "formflow", kind: "project", angle: 13.5, radius: 19, h: 10.5, w: 2.7, shape: "box" },
  { id: "quicktill", kind: "project", angle: 59.5, radius: 21, h: 9.5, w: 2.5, shape: "round" },
  { id: "contact", kind: "contact", angle: 119.5, radius: 28, h: 15, w: 1.6 },
];
