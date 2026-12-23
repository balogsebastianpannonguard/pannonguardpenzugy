import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Banknote, Building2, ClipboardCheck, ClipboardList, CreditCard, FileSignature, Fuel, HandCoins, Landmark, Receipt, Route, Wallet } from "lucide-react";
import { loadLivePayload } from "@/lib/live-server";
import { cardRows, cashRows, monthBookings, thisMonth } from "@/lib/live";
import { buildChecks, DEFAULT_EUR_RATE, drivenKm, financeSummary, jaratlapRows, monthName } from "@/lib/waybills";
import { getCurrentSession } from "@/lib/auth";
import { getMongoDb } from "@/lib/mongodb";
import { CASH_COLLECTIONS } from "@/lib/modules";
import { Eyebrow, fmtMoney } from "@/components/ui";

export const dynamic = "force-dynamic";

async function load() {
  const db = await getMongoDb();
  const today = new Date().toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const cashBalance = async (currency: string) => {
    const mv = await db.collection(CASH_COLLECTIONS.movements).find({ currency }).toArray();
    const sign: Record<string, number> = { income: 1, exchange_in: 1, expense: -1, exchange_out: -1 };
    return mv.reduce((s, m) => s + (m.type === "adjustment" ? m.amount : (sign[m.type] ?? 0) * m.amount), 0);
  };
  const [live, expiringContracts, expiringOffers, unmatched, openInvoices, pendingCards, huf, ron, fuelMonth, capturedMonth, openCash] = await Promise.all([
    loadLivePayload(),
    db.collection("fin_contracts").countDocuments({ status: "active", validTo: { $gte: today, $lte: in30 } }),
    db.collection("fin_offers").countDocuments({ status: "sent", validTo: { $gte: today, $lte: in30 } }),
    db.collection("fin_bank_transfers").countDocuments({ status: "unmatched" }),
    db.collection("fin_invoices").countDocuments({ status: { $in: ["open", "overdue"] } }),
    db.collection("fin_card_transactions").countDocuments({ status: { $in: ["pending", "authorized"] } }),
    cashBalance("HUF"),
    cashBalance("RON"),
    db.collection("fin_fuel_records").aggregate([{ $match: { date: { $gte: today.slice(0, 7) + "-01" } } }, { $group: { _id: null, sum: { $sum: "$amount" } } }]).toArray(),
    db.collection("fin_card_transactions").aggregate([{ $match: { status: "captured", createdDate: { $gte: today.slice(0, 7) + "-01" } } }, { $group: { _id: null, sum: { $sum: "$amount" } } }]).toArray(),
    db.collection(CASH_COLLECTIONS.movements).countDocuments({ closingId: { $exists: false } }),
  ]);
  // Élő számok a hónapról: menetlevelek (Sofőr app) és foglalások (foglalási rendszer).
  const month = thisMonth();
  const rows = jaratlapRows(live, month);
  const finance = financeSummary(rows, DEFAULT_EUR_RATE);
  const transfers = monthBookings(live, month, "bank").filter((b) => b.status !== "cancelled");
  const cashOpen = cashRows(live, "HUF").filter((r) => !r.booked);
  const liveMonth = {
    month,
    waybills: rows.length,
    km: drivenKm(rows.map((r) => r.w)),
    revenue: finance.total,
    finance,
    transferCount: transfers.length,
    transferSum: transfers.reduce((s, b) => s + b.price, 0),
    transferDone: transfers.filter((b) => b.status === "completed").reduce((s, b) => s + b.price, 0),
    checks: buildChecks(live, month).length,
    cardIssues: cardRows(live, month).filter((r) => r.issue).length,
    cashOpenCount: cashOpen.length,
    cashOpenSum: cashOpen.reduce((s, r) => s + r.amount, 0),
    partnersNoContact: live.partners.filter((p) => p.bookingCount > 0 && !p.contacts.some((c) => c.active)).length,
  };
  return {
    liveMonth,
    expiringContracts, expiringOffers, unmatched, openInvoices, pendingCards,
    huf, ron, fuel: fuelMonth[0]?.sum ?? 0, captured: capturedMonth[0]?.sum ?? 0, openCash,
  };
}

/** A fejléc azonnal megjelenik; a számok (adatbázis-lekérdezések) utána érkeznek. */
export default async function Dashboard() {
  const user = await getCurrentSession();
  const firstName = (user?.name || "").split(/\s+/)[0] || "";
  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-14">
        <Eyebrow>{new Date().toLocaleDateString("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "long", day: "numeric", weekday: "long" })}</Eyebrow>
        <h1 className="mt-6 text-5xl font-light leading-[1.1] tracking-tighter text-slate-900 sm:text-6xl">
          Üdv, <span className="relative inline-block font-semibold text-blue-600">{firstName || "kolléga"}.
            <span className="absolute bottom-1 left-0 -z-10 h-3 w-full bg-[#FFD700] mix-blend-multiply" />
          </span>
        </h1>
        <p className="mt-5 max-w-lg text-base text-slate-500">Egyenlegek, teendők és határidők – a PannonTransfer Magic pénzügyi áttekintése egy helyen.</p>
      </header>
      <Suspense
        fallback={
          <div className="grid gap-5 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-40 animate-pulse rounded-[2rem] border border-white bg-white/50" />
            ))}
          </div>
        }
      >
        <DashboardBody />
      </Suspense>
    </div>
  );
}

async function DashboardBody() {
  const d = await load();

  const balances = [
    { href: "/hazipenztar", label: "Házipénztár (HUF)", value: fmtMoney(d.huf), icon: Wallet, accent: "" },
    { href: "/hazipenztar-ron", label: "RON pénztár", value: fmtMoney(d.ron, "RON"), icon: Banknote, accent: "" },
    { href: "/bankkartya", label: "Kártyás bevétel (e havi)", value: fmtMoney(d.captured), icon: CreditCard, accent: "" },
    { href: "/uzemanyag", label: "Üzemanyag (e havi)", value: fmtMoney(d.fuel), icon: Fuel, accent: "" },
  ];

  const m = d.liveMonth;
  const monthCards = [
    { href: "/menetlevelek", label: "Menetlevelek", value: String(m.waybills), hint: `${m.km.toLocaleString("hu-HU")} km megtéve`, icon: ClipboardList },
    { href: "/menetlevelek", label: "Bevétel a menetleveleken", value: fmtMoney(m.revenue), hint: `kártya ${fmtMoney(m.finance.card)} · utalás ${fmtMoney(m.finance.transfer)} · készpénz ${fmtMoney(m.finance.cash)}`, icon: Route },
    { href: "/banki-utalasok", label: "Utalásos fuvarok", value: fmtMoney(m.transferSum), hint: `${m.transferCount} foglalás · teljesítve ${fmtMoney(m.transferDone)}`, icon: Landmark },
  ];

  const tasks = [
    { href: "/menetlevelek", label: "Ellenőrizendő menetlevél", value: m.checks, hint: "elírás, hiányzó adat", icon: ClipboardCheck, warn: m.checks > 0 },
    { href: "/hazipenztar", label: "Bevételezendő készpénz", value: m.cashOpenCount, hint: m.cashOpenCount ? fmtMoney(m.cashOpenSum) + " a sofőröknél" : "a sofőröknél", icon: HandCoins, warn: m.cashOpenCount > 0 },
    { href: "/bankkartya", label: "Kártyás eltérés", value: m.cardIssues, hint: "foglalás ≠ menetlevél", icon: CreditCard, warn: m.cardIssues > 0 },
    { href: "/kapcsolattartok", label: "Cég pénzügyi cím nélkül", value: m.partnersNoContact, hint: "foglaló partner", icon: Building2, warn: m.partnersNoContact > 0 },
    { href: "/szerzodesek", label: "Lejáró szerződés", value: d.expiringContracts, hint: "30 napon belül", icon: FileSignature, warn: d.expiringContracts > 0 },
    { href: "/szerzodesek", label: "Lejáró ajánlat", value: d.expiringOffers, hint: "hamarosan", icon: Receipt, warn: d.expiringOffers > 0 },
    { href: "/banki-utalasok", label: "Egyeztetetlen utalás", value: d.unmatched, hint: "párosításra vár", icon: Landmark, warn: d.unmatched > 0 },
    { href: "/banki-utalasok", label: "Nyitott számla", value: d.openInvoices, hint: "fizetésre vár", icon: Receipt, warn: false },
    { href: "/bankkartya", label: "Függő tranzakció", value: d.pendingCards, hint: "feldolgozás alatt", icon: CreditCard, warn: d.pendingCards > 0 },
  ];

  return (
    <>
      {d.openCash > 0 && (
        <Link href="/hazipenztar" className="group mb-2 inline-flex items-center gap-3 rounded-[1.5rem] border border-[#FFD700]/60 bg-[#FFD700]/15 px-5 py-4 text-sm font-semibold text-amber-900 shadow-sm transition hover:bg-[#FFD700]/25">
          <AlertTriangle className="h-5 w-5" />
          {d.openCash} lezáratlan készpénzmozgás
          <ArrowUpRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </Link>
      )}

      <SectionTitle n="01">{monthName(m.month).replace(/^./, (c) => c.toUpperCase())} – a rendszerből</SectionTitle>
      <div className="grid gap-5 lg:grid-cols-3">
        {monthCards.map((c) => (
          <Link key={c.label} href={c.href} className="group relative overflow-hidden rounded-[2rem] border border-white bg-white/80 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] transition-shadow duration-300 hover:shadow-[0_30px_60px_-15px_rgba(37,99,235,0.18)]">
            <div className="flex items-start justify-between">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-900 text-white"><c.icon className="h-5 w-5" /></span>
              <ArrowUpRight className="h-4 w-4 text-slate-300 transition group-hover:text-blue-600" />
            </div>
            <div className="mt-6 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{c.label}</div>
            <div className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{c.value}</div>
            <div className="mt-1 text-xs text-slate-500">{c.hint}</div>
          </Link>
        ))}
      </div>

      <SectionTitle n="02">Egyenlegek és bevételek</SectionTitle>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {balances.map((c) => (
          <Link key={c.label} href={c.href} className="group relative overflow-hidden rounded-[2rem] border border-white bg-white/80 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] transition-shadow duration-300 hover:shadow-[0_30px_60px_-15px_rgba(37,99,235,0.18)]">
            <div className="flex items-start justify-between">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/30"><c.icon className="h-5 w-5" /></span>
              <ArrowUpRight className="h-4 w-4 text-slate-300 transition group-hover:text-blue-600" />
            </div>
            <div className="mt-8 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{c.label}</div>
            <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">{c.value}</div>
          </Link>
        ))}
      </div>

      <SectionTitle n="03">Teendők és határidők</SectionTitle>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {tasks.map((t) => (
          <Link key={t.label} href={t.href} className="group flex items-center gap-4 rounded-[2rem] border border-white bg-white/80 p-6 shadow-[0_8px_30px_rgb(0,0,0,0.04)] transition-shadow duration-300 hover:shadow-[0_30px_60px_-15px_rgba(37,99,235,0.18)]">
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${t.warn ? "bg-[#FFD700]/25 text-amber-700" : "bg-slate-100 text-slate-400"}`}><t.icon className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900">{t.label}</div>
              <div className="font-mono text-[10px] uppercase tracking-widest text-slate-400">{t.hint}</div>
            </div>
            <div className={`text-4xl font-light tabular-nums tracking-tighter ${t.warn ? "text-blue-600" : "text-slate-300"}`}>{t.value}</div>
          </Link>
        ))}
      </div>
    </>
  );
}

function SectionTitle({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <div className="mb-6 mt-14 flex items-center gap-4 first:mt-0">
      <span className="font-mono text-xs font-bold text-[#c9a400]">{n}</span>
      <h2 className="text-2xl font-semibold tracking-tight text-slate-900">{children}</h2>
      <span className="h-px flex-1 bg-gradient-to-r from-slate-200 to-transparent" />
    </div>
  );
}
