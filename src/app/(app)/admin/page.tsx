import Link from "next/link";
import { ArrowUpRight, BarChart3, CalendarDays, MessageCircle, ShieldCheck, Trophy, Trash2 } from "lucide-react";

const tools = [
  {
    title: "Daily Questions",
    description: "Create the editorial queue, review drafts, approve questions and pause a published question.",
    href: "/admin/daily-prompts",
    icon: MessageCircle,
    action: "Open question manager",
  },
  {
    title: "Daily Challenges, Giveaways & Prizes",
    description: "Create challenges, set YRDLY reward budgets, approve prizes, select winners and track fulfilment.",
    href: "/admin/daily-challenges",
    icon: Trophy,
    action: "Manage challenges and prizes",
  },
  {
    title: "Daily Engagement Calendar",
    description: "Choose whether each Nigeria-local day features a Daily Prompt or a Daily Challenge. Only the selected activity appears that day.",
    href: "/admin/daily-engagement",
    icon: CalendarDays,
    action: "Schedule daily activities",
  },
  {
    title: "Challenge Performance",
    description: "Review participation, engagement, retention and reward fulfilment metrics.",
    href: "/admin/daily-challenges/analytics",
    icon: BarChart3,
    action: "View challenge analytics",
  },
  {
    title: "Account Deletion Requests",
    description: "Review user erasure requests, contact requesters and track cases through verified completion.",
    href: "/admin/requests",
    icon: Trash2,
    action: "Review deletion requests",
  },
];

export default function AdminCentrePage() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 pb-28 sm:p-8">
      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
          <ShieldCheck className="h-4 w-4" /> Authorised staff
        </div>
        <h1 className="font-yrdly-display text-3xl font-bold">Admin Centre</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Manage YRDLY community prompts, challenges, funded giveaways and account deletion requests.
          Each tool keeps its existing server-side permission checks and audit controls.
        </p>
      </header>
      <section className="grid gap-4 md:grid-cols-2">
        {tools.map(({ title, description, href, icon: Icon, action }) => (
          <Link key={href} href={href} className="group flex min-h-48 flex-col justify-between rounded-3xl border bg-card p-5 transition-colors hover:border-primary/60">
            <div className="space-y-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="h-5 w-5" /></div>
              <div className="space-y-1"><h2 className="text-lg font-bold">{title}</h2><p className="text-sm leading-6 text-muted-foreground">{description}</p></div>
            </div>
            <span className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-primary">
              {action} <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </section>
      <section className="rounded-2xl border p-4 text-sm text-muted-foreground">
        <p className="font-semibold text-foreground">Reward handling safeguards</p>
        <p className="mt-1">Giveaway rewards are YRDLY-funded. Winner approval is required before fulfilment, recipient contact access is audited, and cash transfers must be confirmed by a different administrator from the one who recorded the transfer.</p>
      </section>
    </main>
  );
}
