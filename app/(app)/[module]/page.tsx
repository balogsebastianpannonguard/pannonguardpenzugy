import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight, CalendarRange, Coins, Contact, CreditCard, FileSignature, Fuel, Landmark, Wallet } from "lucide-react";
import { getModule } from "@/lib/modules";
import ModuleClient from "@/components/ModuleClient";
import ModuleShell from "@/components/ModuleShell";
import CashClient from "@/components/CashClient";
import MonthlyClient from "@/components/MonthlyClient";
import { Eyebrow } from "@/components/ui";

const ICONS = { CalendarRange, Coins, Contact, CreditCard, FileSignature, Fuel, Landmark, Wallet } as const;
export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const mod = getModule((await params).module);
  if (!mod) notFound();
  const Icon = ICONS[mod.icon as keyof typeof ICONS];
  return (
    <div className={`mx-auto ${mod.kind === "monthly" ? "max-w-[1600px]" : mod.live ? "max-w-7xl" : "max-w-6xl"}`}>
      <header className="mb-10 flex items-start gap-5">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[1.25rem] bg-blue-600 text-white shadow-[0_12px_28px_-10px_rgba(37,99,235,0.6)]">
          <Icon className="h-6 w-6" />
        </span>
        <div>
          <Eyebrow>Modul</Eyebrow>
          <h1 className="mt-3 text-4xl font-light tracking-tighter text-slate-900 sm:text-5xl">{mod.title}</h1>
          <p className="mt-3 max-w-2xl text-base text-slate-500">{mod.description}</p>
        </div>
      </header>
      {mod.kind === "monthly" && (
        <Link href="/menetlevelek" className="group mb-6 flex flex-wrap items-center gap-3 rounded-[1.5rem] border border-blue-200 bg-blue-50/80 px-5 py-4 text-sm text-blue-900 transition hover:bg-blue-50">
          <span className="font-semibold">A sofőrök menetleveleiből készülő havi Járatlap, Teljesítés és Kimutatás a Menetlevelek oldalon van</span>
          <span className="text-blue-700">– ott az adatok maguktól jönnek a Sofőr appból. Ez a tábla a kézzel vezetett fuvarnapló.</span>
          <ArrowUpRight className="ml-auto h-4 w-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </Link>
      )}
      {mod.kind === "cash" ? <CashClient currency={mod.currency!} /> : mod.kind === "monthly" ? <MonthlyClient tab={mod.tabs[0]} /> : mod.live ? <ModuleShell tabs={mod.tabs} live={mod.live} ownLabel={mod.ownLabel} /> : <ModuleClient tabs={mod.tabs} />}
    </div>
  );
}
