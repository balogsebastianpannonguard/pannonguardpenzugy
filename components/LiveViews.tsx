"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ArrowUpRight, Check, ChevronDown, Copy, Download, ExternalLink, Pencil, Plus, Search } from "lucide-react";
import { Badge, btnGhost, btnPrimary, fmtMoney, inputClass, Label, Modal } from "./ui";
import { invalidate, useData } from "@/lib/use-data";
import { buildTeljesites, dateOf, DEFAULT_EUR_RATE, paymentsOf } from "@/lib/waybills";
import { cardRows, cashRows, CRM_CLIENT_KEYS, CRM_URL, downloadCsv, fuelRows, liveMonths, monthBookings, STATUS_LABEL, thisMonth, waybillByBooking, type LiveBooking, type LivePayload, type Partner } from "@/lib/live";
import type { Tone } from "@/lib/modules";

const card = "rounded-[2rem] border border-white bg-white/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)]";
const th = "whitespace-nowrap px-4 py-3 text-left font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400";
const td = "px-4 py-3 align-middle";
const num = "text-right tabular-nums";
const fmtDay = (d: string) => (d ? d.replace(/-/g, ".") + "." : "–");
const fmtStamp = (ts: number | null) => (ts ? new Date(ts).toLocaleDateString("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "short", day: "numeric" }) : "még nem lépett be");
const fmtMonth = (m: string) => {
  const s = new Date(`${m}-15T12:00:00`).toLocaleDateString("hu-HU", { year: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const STATUS_TONE: Record<string, Tone> = { pending: "amber", confirmed: "blue", modified: "violet", "in-progress": "blue", completed: "emerald", cancelled: "rose" };

/** Az összes élő adat – egyszer töltjük le, a modulok közt váltva azonnal megvan, és félpercenként frissül. */
export const useLive = () => useData<LivePayload>("/api/live", 30_000);

function Shell({ live, children }: { live: ReturnType<typeof useLive>; children: (data: LivePayload) => React.ReactNode }) {
  if (live.data) return <>{live.error && <ErrorBox>{live.error}</ErrorBox>}{children(live.data)}</>;
  if (live.error) return <ErrorBox>{live.error}</ErrorBox>;
  return (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className={clsx(card, "h-24 animate-pulse !bg-white/50")} />
      ))}
    </div>
  );
}

const ErrorBox = ({ children }: { children: React.ReactNode }) => <p className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-medium text-rose-700">{children}</p>;

function Stat({ label, value, hint, strong = false }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className={clsx("rounded-3xl border px-5 py-4", strong ? "border-blue-600 bg-blue-600 text-white shadow-lg shadow-blue-600/25" : "border-white bg-white/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)]")}>
      <div className={clsx("font-mono text-[10px] font-bold uppercase tracking-widest", strong ? "text-blue-100" : "text-slate-400")}>{label}</div>
      <div className={clsx("mt-1 text-xl font-semibold tabular-nums tracking-tight", strong ? "text-white" : "text-slate-900")}>{value}</div>
      {hint && <div className={clsx("mt-0.5 text-xs", strong ? "text-blue-100" : "text-slate-400")}>{hint}</div>}
    </div>
  );
}

function MonthSelect({ data, month, setMonth }: { data: LivePayload; month: string; setMonth: (m: string) => void }) {
  return (
    <select value={month} onChange={(e) => setMonth(e.target.value)} className={clsx(inputClass, "!w-52")} aria-label="Hónap">
      {liveMonths(data).map((m) => (
        <option key={m} value={m}>{fmtMonth(m)}</option>
      ))}
    </select>
  );
}

function CopyButton({ text, label = "Másolás" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-500 transition hover:border-blue-300 hover:text-blue-700"
    >
      {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />} {done ? "Kimásolva" : label}
    </button>
  );
}

const Source = ({ children }: { children: React.ReactNode }) => <p className="mt-3 text-xs text-slate-400">{children}</p>;

/* ------------------------------------------------------------------ */
/*  Kapcsolattartók – a CRM ügyféllistája + a pénzügy saját címei       */
/* ------------------------------------------------------------------ */

export function PartnersView() {
  const live = useLive();
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<{ partner: Partner; contactId?: string } | null>(null);
  return (
    <Shell live={live}>
      {(data) => {
        const needle = q.trim().toLowerCase();
        const list = data.partners.filter((p) => !needle || [p.name, p.key, ...p.users.map((u) => u.email), ...p.bookers.map((b) => b.email), ...p.contacts.flatMap((c) => c.emails)].join(" ").toLowerCase().includes(needle));
        const financeEmails = (p: Partner) => p.contacts.filter((c) => c.active).flatMap((c) => c.emails);
        const allEmails = (p: Partner) => [...new Set([...financeEmails(p), ...p.users.map((u) => u.email), ...p.bookers.map((b) => b.email)])];
        return (
          <div>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Cég" value={String(data.partners.length)} hint="CRM-ügyfelek és saját lista" />
              <Stat label="Portál-felhasználó" value={String(data.partners.reduce((s, p) => s + p.users.length, 0))} hint={`${data.partners.reduce((s, p) => s + p.users.filter((u) => u.activated).length, 0)} aktivált`} />
              <Stat label="Pénzügyi e-mail cím" value={String(data.partners.reduce((s, p) => s + financeEmails(p).length, 0))} hint="a saját listádból" />
              <Stat label="Nincs pénzügyi cím" value={String(data.partners.filter((p) => p.bookingCount > 0 && !financeEmails(p).length).length)} hint="foglaló cég, cím nélkül" />
            </div>
            <div className="relative mb-5">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Keresés cégre vagy e-mail címre…" className={clsx(inputClass, "!pl-11")} />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              {list.map((p) => (
                <div key={p.key} className={clsx(card, "p-6")}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-lg font-semibold tracking-tight text-slate-900">{p.name}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {p.bookingCount > 0 ? <Badge tone="blue">{p.bookingCount} foglalás</Badge> : <Badge tone="slate">Még nem foglalt</Badge>}
                        {p.hasPortal && <Badge tone="emerald">Van portálja</Badge>}
                        {p.hasPricing && <Badge tone="violet">Van árlistája</Badge>}
                      </div>
                    </div>
                    {allEmails(p).length > 0 && <CopyButton text={allEmails(p).join("; ")} label="Minden cím" />}
                  </div>

                  <div className="mt-5">
                    <div className="mb-2 flex items-center gap-2">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600">Pénzügyi kapcsolattartó (saját lista)</span>
                      <button onClick={() => setEdit({ partner: p })} className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600 hover:underline">
                        <Plus className="h-3.5 w-3.5" /> Cím hozzáadása
                      </button>
                    </div>
                    {p.contacts.length === 0 && <p className="rounded-2xl border border-dashed border-slate-200 px-4 py-3 text-sm text-slate-400">Ehhez a céghez még nincs pénzügyi e-mail cím megadva.</p>}
                    {p.contacts.map((c) => (
                      <div key={c.id} className={clsx("mb-2 rounded-2xl border px-4 py-3", c.active ? "border-blue-100 bg-blue-50/60" : "border-slate-100 bg-slate-50")}>
                        <div className="flex flex-wrap items-center gap-2">
                          {c.active ? <Badge tone="emerald" dot>Aktív</Badge> : <Badge tone="slate">Nem aktív</Badge>}
                          <button onClick={() => setEdit({ partner: p, contactId: c.id })} className="ml-auto text-slate-400 hover:text-blue-700" title="Szerkesztés"><Pencil className="h-4 w-4" /></button>
                          <CopyButton text={c.emails.join("; ")} />
                        </div>
                        <div className="mt-2 space-y-0.5">
                          {c.emails.map((e) => (
                            <div key={e} className="break-all text-sm font-medium text-slate-800">{e}</div>
                          ))}
                        </div>
                        {c.note && <div className="mt-1.5 text-xs text-slate-500">{c.note}</div>}
                      </div>
                    ))}
                  </div>

                  {p.hasPortal && (
                    <div className="mt-4">
                      <div className="mb-2 flex items-center gap-2">
                        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">Portál-felhasználók a CRM-ből · {p.users.length}</span>
                        {CRM_CLIENT_KEYS.includes(p.key) && (
                          <a href={`${CRM_URL}/admin#${p.key}-invites`} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-blue-700">
                            Megnyitás a CRM-ben <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      {p.users.length === 0 ? (
                        <p className="text-sm text-slate-400">Még senki nincs meghívva a portálra.</p>
                      ) : (
                        <div className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-white">
                          {p.users.map((u) => (
                            <div key={u.email} className="flex items-center gap-3 px-4 py-2 text-sm">
                              <div className="min-w-0 flex-1">
                                <div className="break-all text-slate-800">{u.email}</div>
                                {u.activated && <div className="text-xs text-slate-400">utolsó belépés: {fmtStamp(u.lastLoginAt)}</div>}
                              </div>
                              {u.activated ? <Badge tone="emerald">Aktivált</Badge> : <Badge tone="amber">Meghívva</Badge>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {p.bookers.length > 0 && (
                    <details className="group mt-4">
                      <summary className="flex cursor-pointer list-none items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400 hover:text-blue-700">
                        <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" /> Akik foglalni szoktak · {p.bookers.length}
                      </summary>
                      <div className="mt-2 divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-white">
                        {p.bookers.map((b) => (
                          <div key={b.email} className="flex items-center gap-3 px-4 py-2 text-sm">
                            <span className="min-w-0 flex-1 break-all text-slate-800">{b.email}</span>
                            <span className="whitespace-nowrap text-xs text-slate-400">{b.count} foglalás · utolsó: {fmtDay(b.last)}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              ))}
            </div>
            {list.length === 0 && <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>Nincs a keresésnek megfelelő cég.</div>}
            <Source>A cégek és a portál-felhasználók a CRM „Ügyfelek” oldaláról jönnek, és maguktól frissülnek. A pénzügyi kapcsolattartó címeket te adod meg; ezek a „Saját lista” fülön is szerkeszthetők.</Source>
            {edit && <ContactForm partner={edit.partner} contactId={edit.contactId} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); invalidate("/api/records/fin_contacts"); live.reload(); }} />}
          </div>
        );
      }}
    </Shell>
  );
}

function ContactForm({ partner, contactId, onClose, onSaved }: { partner: Partner; contactId?: string; onClose: () => void; onSaved: () => void }) {
  const existing = partner.contacts.find((c) => c.id === contactId);
  const [emails, setEmails] = useState(existing ? existing.emails.join("\n") : "");
  const [note, setNote] = useState(existing?.note || "");
  const [active, setActive] = useState(existing ? existing.active : true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Felajánljuk a CRM-ből és a foglalásokból ismert címeket, hogy ne kelljen gépelni.
  const known = [...new Set([...partner.users.map((u) => u.email), ...partner.bookers.map((b) => b.email)])];
  const current = emails.split(/[;,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const list = emails.split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean);
    const bad = list.find((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (!list.length) return setError("Adj meg legalább egy e-mail címet.");
    if (bad) return setError(`Nem tűnik e-mail címnek: ${bad}`);
    setSaving(true);
    const body = { company: partner.name, email: list.join(";"), active: active ? "active" : "inactive", note };
    const res = await fetch("/api/records/fin_contacts", { method: existing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(existing ? { id: existing.id, ...body } : body) });
    setSaving(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error || "A mentés nem sikerült.");
    onSaved();
  }

  return (
    <Modal title={existing ? "Kapcsolattartó szerkesztése" : "Pénzügyi kapcsolattartó hozzáadása"} subtitle={partner.name} onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <div>
          <Label>E-mail címek (soronként egy, vagy pontosvesszővel)</Label>
          <textarea value={emails} onChange={(e) => setEmails(e.target.value)} rows={4} className={inputClass} placeholder="penzugy@ceg.hu" autoFocus />
        </div>
        {known.filter((k) => !current.includes(k)).length > 0 && (
          <div>
            <Label>Ismert címek ennél a cégnél – kattints a hozzáadáshoz</Label>
            <div className="flex flex-wrap gap-1.5">
              {known.filter((k) => !current.includes(k)).map((k) => (
                <button key={k} type="button" onClick={() => setEmails((v) => (v.trim() ? `${v.trim()}\n${k}` : k))} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 transition hover:border-blue-400 hover:text-blue-700">
                  + {k}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 accent-blue-600" />
          Ez az aktív cím ennél a cégnél <span className="font-normal text-slate-400">(a cég többi bejegyzése inaktív lesz)</span>
        </label>
        <div>
          <Label>Megjegyzés</Label>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={inputClass} />
        </div>
        {error && <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btnGhost} onClick={onClose}>Mégse</button>
          <button className={btnPrimary} disabled={saving}>{saving ? "Mentés…" : "Mentés"}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*  Banki utalások – utalásos fuvarok cégenként (számlázási alap)        */
/* ------------------------------------------------------------------ */

function BookingTable({ rows, extra }: { rows: LiveBooking[]; extra?: (b: LiveBooking) => React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-[13px]">
        <thead className="border-b border-slate-100">
          <tr>
            <th className={th}>Dátum</th>
            <th className={th}>Foglalás</th>
            <th className={th}>Utas · sofőr</th>
            <th className={th}>Útvonal</th>
            <th className={th}>Állapot</th>
            <th className={clsx(th, "text-right")}>Foglalási ár</th>
            {extra && <th className={clsx(th, "text-right")}>Menetlevélen</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((b) => (
            <tr key={b.id} className={clsx(b.status === "cancelled" && "text-slate-400")}>
              <td className={clsx(td, "whitespace-nowrap font-medium text-slate-900")}>{fmtDay(b.date)} <span className="font-normal text-slate-400">{b.time}</span></td>
              <td className={clsx(td, "whitespace-nowrap font-mono text-xs font-bold text-blue-700")}>#{b.code}</td>
              <td className={clsx(td, "max-w-[200px]")}>
                <div className="truncate" title={b.traveler}>{b.traveler || "–"}</div>
                <div className="truncate text-xs text-slate-400">{[b.driver, b.vehicle].filter(Boolean).join(" · ") || "nincs sofőr kiosztva"}</div>
              </td>
              <td className={clsx(td, "max-w-[240px] text-slate-600")} title={`${b.from} → ${b.to}`}>
                <div className="truncate">{b.from}</div>
                <div className="truncate text-xs text-slate-400">→ {b.to}</div>
              </td>
              <td className={td}><Badge tone={STATUS_TONE[b.status] || "slate"}>{STATUS_LABEL[b.status] || b.status}</Badge></td>
              <td className={clsx(td, num, "whitespace-nowrap font-semibold", b.status === "cancelled" ? "line-through" : "text-slate-900")}>{b.price ? fmtMoney(b.price, b.currency === "HUF" ? "Ft" : b.currency) : "–"}</td>
              {extra && <td className={clsx(td, num, "whitespace-nowrap")}>{extra(b)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TransfersView() {
  const live = useLive();
  const [month, setMonth] = useState(thisMonth());
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Shell live={live}>
      {(data) => {
        const all = monthBookings(data, month, "bank");
        const rows = all.filter((b) => b.status !== "cancelled");
        const byBooking = waybillByBooking(data);
        const onWaybill = (b: LiveBooking) => {
          const w = byBooking.get(b.id);
          return w ? paymentsOf(w).transferGross : null;
        };
        const groups = [...new Set(all.map((b) => b.company || "(nincs cég megadva)"))]
          .map((company) => {
            const mine = all.filter((b) => (b.company || "(nincs cég megadva)") === company);
            const live2 = mine.filter((b) => b.status !== "cancelled");
            return {
              company,
              all: mine,
              count: live2.length,
              done: live2.filter((b) => b.status === "completed").length,
              cancelled: mine.length - live2.length,
              sum: live2.reduce((s, b) => s + b.price, 0),
              doneSum: live2.filter((b) => b.status === "completed").reduce((s, b) => s + b.price, 0),
              waybillSum: live2.reduce((s, b) => s + (onWaybill(b) || 0), 0),
              emails: data.partners.find((p) => p.name === company)?.contacts.filter((c) => c.active).flatMap((c) => c.emails) || [],
            };
          })
          .sort((a, b) => b.sum - a.sum);
        const csv = () =>
          downloadCsv(
            `Utalasos-fuvarok-${month}.csv`,
            ["Cég", "Dátum", "Idő", "Foglalás", "Utas", "Honnan", "Hova", "Sofőr", "Autó", "Állapot", "Foglalási ár", "Pénznem", "Menetlevélen utalás"],
            all.map((b) => [b.company, b.date, b.time, b.code, b.traveler, b.from, b.to, b.driver, b.vehicle, STATUS_LABEL[b.status] || b.status, b.price, b.currency, onWaybill(b) ?? ""])
          );
        return (
          <div>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <MonthSelect data={data} month={month} setMonth={setMonth} />
              <button onClick={csv} disabled={!all.length} className={clsx(btnGhost, "ml-auto")}><Download className="h-4 w-4" /> Letöltés (Excel/CSV)</button>
            </div>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat strong label="Utalásos fuvarok értéke" value={fmtMoney(rows.reduce((s, b) => s + b.price, 0))} hint={`${rows.length} foglalás, lemondottak nélkül`} />
              <Stat label="Ebből teljesítve" value={fmtMoney(rows.filter((b) => b.status === "completed").reduce((s, b) => s + b.price, 0))} hint={`${rows.filter((b) => b.status === "completed").length} fuvar – számlázható`} />
              <Stat label="Még hátravan" value={String(rows.filter((b) => b.status !== "completed").length)} hint="visszaigazolt / függő fuvar" />
              <Stat label="Lemondva" value={String(all.length - rows.length)} hint="a hónapban" />
            </div>
            {groups.length === 0 && <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>Ebben a hónapban nincs utalásos foglalás.</div>}
            <div className="space-y-3">
              {groups.map((g) => (
                <div key={g.company} className={clsx(card, "overflow-hidden")}>
                  <button onClick={() => setOpen(open === g.company ? null : g.company)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4 text-left transition hover:bg-blue-50/40">
                    <ChevronDown className={clsx("h-4 w-4 shrink-0 text-slate-400 transition", open === g.company && "rotate-180")} />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900">{g.company}</div>
                      <div className="text-xs text-slate-400">{g.count} fuvar · {g.done} teljesítve{g.cancelled ? ` · ${g.cancelled} lemondva` : ""}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">Teljesítve</div>
                      <div className="font-semibold tabular-nums text-emerald-700">{fmtMoney(g.doneSum)}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">Összesen</div>
                      <div className="text-lg font-semibold tabular-nums text-slate-900">{fmtMoney(g.sum)}</div>
                    </div>
                  </button>
                  {open === g.company && (
                    <div className="border-t border-slate-100">
                      <div className="flex flex-wrap items-center gap-3 bg-slate-50/70 px-6 py-3 text-sm">
                        <span className="text-slate-500">Pénzügyi kapcsolattartó:</span>
                        {g.emails.length ? <><span className="break-all font-medium text-slate-800">{g.emails.join("; ")}</span><CopyButton text={g.emails.join("; ")} /></> : <Link href="/kapcsolattartok" className="font-medium text-blue-700 hover:underline">nincs megadva – hozzáadás</Link>}
                      </div>
                      <BookingTable rows={g.all} extra={(b) => { const v = onWaybill(b); return v === null ? <span className="text-slate-300">nincs menetlevél</span> : v ? fmtMoney(v) : <span className="text-amber-700">nem utalás</span>; }} />
                    </div>
                  )}
                </div>
              ))}
            </div>
            <Source>Forrás: a foglalási rendszer „utalás” fizetési módú foglalásai, a felvétel napja szerint. A „Menetlevélen” oszlop azt mutatja, mit rögzített a sofőr vagy a pénzügy utalásként az adott útról. A beérkezett utalásokat és a kiállított számlákat a többi fülön vezetheted.</Source>
          </div>
        );
      }}
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/*  Bankkártya – kártyás fuvarok egyeztetése a menetlevelekkel           */
/* ------------------------------------------------------------------ */

const CARD_ISSUE: Record<string, { label: string; tone: Tone }> = {
  "no-waybill": { label: "Teljesítve, de nincs menetlevél", tone: "rose" },
  "other-method": { label: "A menetlevélen más fizetési mód", tone: "amber" },
  amount: { label: "Eltérő összeg", tone: "amber" },
  "no-booking": { label: "Nincs hozzá foglalás", tone: "slate" },
};

export function CardsView() {
  const live = useLive();
  const [month, setMonth] = useState(thisMonth());
  const [onlyIssues, setOnlyIssues] = useState(false);
  return (
    <Shell live={live}>
      {(data) => {
        const all = cardRows(data, month);
        const rows = all.filter((r) => !onlyIssues || r.issue);
        const issues = all.filter((r) => r.issue).length;
        const booked = all.reduce((s, r) => s + (r.b && r.b.payment === "card" ? r.b.price : 0), 0);
        const recorded = all.reduce((s, r) => s + r.cardOnWaybill, 0);
        return (
          <div>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <MonthSelect data={data} month={month} setMonth={setMonth} />
              <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white bg-white/80 px-4 py-3 text-sm font-medium text-slate-600 shadow-sm">
                <input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} className="h-4 w-4 accent-blue-600" />
                Csak az eltérések ({issues})
              </label>
              <button
                onClick={() => downloadCsv(`Kartyas-fuvarok-${month}.csv`, ["Dátum", "Foglalás", "Cég", "Utas", "Sofőr", "Állapot", "Foglalási ár", "Menetlevélen kártya", "Megjegyzés"], all.map((r) => [r.b?.date || (r.w ? dateOf(r.w) : ""), r.b?.code || r.w?.bookingCode || "", r.b?.company || r.w?.companyName || "", r.b?.traveler || "", r.b?.driver || r.w?.driverName || "", r.b ? STATUS_LABEL[r.b.status] || r.b.status : "", r.b?.price ?? "", r.cardOnWaybill || "", r.issue ? CARD_ISSUE[r.issue].label : ""]))}
                disabled={!all.length}
                className={clsx(btnGhost, "ml-auto")}
              >
                <Download className="h-4 w-4" /> Letöltés (Excel/CSV)
              </button>
            </div>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat strong label="Kártyás foglalások értéke" value={fmtMoney(booked)} hint="a foglalások szerint" />
              <Stat label="Menetlevélen kártyával" value={fmtMoney(recorded)} hint="amit a sofőrök rögzítettek" />
              <Stat label="Különbség" value={fmtMoney(recorded - booked)} hint="rögzített − foglalt" />
              <Stat label="Egyeztetendő" value={String(issues)} hint="eltérés a kettő között" />
            </div>
            {rows.length === 0 ? (
              <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>{all.length ? "Nincs eltérés – minden kártyás fuvar egyezik a menetlevéllel." : "Ebben a hónapban nincs kártyás fuvar."}</div>
            ) : (
              <div className={clsx(card, "overflow-hidden")}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-[13px]">
                    <thead className="border-b border-slate-100 bg-slate-50/70">
                      <tr>
                        <th className={th}>Dátum</th><th className={th}>Foglalás</th><th className={th}>Cég · utas · sofőr</th><th className={th}>Állapot</th>
                        <th className={clsx(th, "text-right")}>Foglalási ár</th><th className={clsx(th, "text-right")}>Menetlevélen kártya</th><th className={th}>Egyeztetés</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((r, i) => (
                        <tr key={(r.b?.id || "") + (r.w?._id || "") + i}>
                          <td className={clsx(td, "whitespace-nowrap font-medium text-slate-900")}>{fmtDay(r.b?.date || (r.w ? dateOf(r.w) : ""))}</td>
                          <td className={clsx(td, "whitespace-nowrap font-mono text-xs font-bold text-blue-700")}>{r.b?.code || r.w?.bookingCode ? `#${r.b?.code || r.w?.bookingCode}` : "–"}</td>
                          <td className={clsx(td, "max-w-[230px]")}>
                            <div className="truncate">{[r.b?.company || r.w?.companyName, r.b?.traveler].filter(Boolean).join(" · ") || "–"}</div>
                            <div className="truncate text-xs text-slate-400">{r.b?.driver || r.w?.driverName || "nincs sofőr kiosztva"}</div>
                          </td>
                          <td className={td}>{r.b ? <Badge tone={STATUS_TONE[r.b.status] || "slate"}>{STATUS_LABEL[r.b.status] || r.b.status}</Badge> : "–"}</td>
                          <td className={clsx(td, num, "whitespace-nowrap font-semibold text-slate-900")}>{r.b ? <>{fmtMoney(r.b.price)}{r.b.payment !== "card" && <div className="text-[11px] font-normal text-slate-400">{r.b.payment === "bank" ? "utalásos foglalás" : "készpénzes foglalás"}</div>}</> : "–"}</td>
                          <td className={clsx(td, num, "whitespace-nowrap")}>{r.w ? (r.cardOnWaybill ? fmtMoney(r.cardOnWaybill) : <span className="text-slate-400">0 Ft</span>) : <span className="text-slate-300">nincs menetlevél</span>}</td>
                          <td className={td}>{r.issue ? <Badge tone={CARD_ISSUE[r.issue].tone}>{CARD_ISSUE[r.issue].label}</Badge> : r.w ? <Badge tone="emerald">Egyezik</Badge> : <span className="text-xs text-slate-400">még nem teljesült</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <Source>Forrás: a „bankkártya” fizetési módú foglalások és a menetlevelekre rögzített kártyás összegek. A rendszerben nincs online kártyaelfogadás – a terminálos terhelést a banki kivonattal kell egyeztetni, a „Tranzakciók” fülön vezetheted. A menetlevél a <Link href="/menetlevelek" className="text-blue-600 hover:underline">Menetlevelek</Link> oldalon javítható.</Source>
          </div>
        );
      }}
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/*  Üzemanyag – tankolások a menetlevelekről                             */
/* ------------------------------------------------------------------ */

export function FuelView() {
  const live = useLive();
  const [month, setMonth] = useState(thisMonth());
  return (
    <Shell live={live}>
      {(data) => {
        const rows = fuelRows(data, month);
        const vehicles = buildTeljesites(data, month, DEFAULT_EUR_RATE).vehicles.filter((v) => v.waybillCount > 0 || v.liters);
        const liters = rows.reduce((s, r) => s + r.liters, 0);
        const cost = rows.reduce((s, r) => s + r.cost, 0);
        const missing = rows.filter((r) => !r.cost).length;
        return (
          <div>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <MonthSelect data={data} month={month} setMonth={setMonth} />
              <Link href="/menetlevelek" className={clsx(btnGhost, "ml-auto")}>Ár megadása a menetlevélen <ArrowUpRight className="h-4 w-4" /></Link>
            </div>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat strong label="Tankolt mennyiség" value={`${liters.toLocaleString("hu-HU", { maximumFractionDigits: 1 })} l`} hint={`${rows.length} tankolás a menetleveleken`} />
              <Stat label="Tankolás ára" value={cost ? fmtMoney(cost) : "–"} hint={missing ? `${missing} tankolásnál nincs ár megadva` : "minden tankolásnál megvan"} />
              <Stat label="Átlagár" value={cost && liters ? `${Math.round(cost / rows.filter((r) => r.cost).reduce((s, r) => s + r.liters, 0) || 0).toLocaleString("hu-HU")} Ft/l` : "–"} hint="ahol van ár megadva" />
              <Stat label="Tankolt autó" value={String(new Set(rows.map((r) => r.w.licensePlate)).size)} />
            </div>

            <div className={clsx(card, "mb-5 overflow-hidden")}>
              <div className="border-b border-slate-100 px-6 py-4 font-semibold text-slate-900">Fogyasztás autónként</div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-[13px]">
                  <thead className="border-b border-slate-100 bg-slate-50/70"><tr><th className={th}>Rendszám</th><th className={clsx(th, "text-right")}>Futott km</th><th className={clsx(th, "text-right")}>Tankolt liter</th><th className={clsx(th, "text-right")}>Tankolás ára</th><th className={clsx(th, "text-right")}>l / 100 km</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {vehicles.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-400">Ebben a hónapban nincs menetlevél.</td></tr>}
                    {vehicles.map((v) => (
                      <tr key={v.plateKey}>
                        <td className={clsx(td, "font-mono text-xs font-bold text-slate-700")}>{v.plate}</td>
                        <td className={clsx(td, num)}>{v.km === null ? "–" : v.km.toLocaleString("hu-HU")}</td>
                        <td className={clsx(td, num)}>{v.liters ? v.liters.toLocaleString("hu-HU") : "–"}</td>
                        <td className={clsx(td, num)}>{v.fuelCost ? fmtMoney(Math.round(v.fuelCost)) : "–"}</td>
                        <td className={clsx(td, num, "font-semibold text-slate-900")}>{v.consumption === null ? "–" : v.consumption.toLocaleString("hu-HU", { maximumFractionDigits: 1 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className={clsx(card, "overflow-hidden")}>
              <div className="border-b border-slate-100 px-6 py-4 font-semibold text-slate-900">Tankolások a menetlevelekről</div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-[13px]">
                  <thead className="border-b border-slate-100 bg-slate-50/70"><tr><th className={th}>Dátum</th><th className={th}>Rendszám</th><th className={th}>Sofőr</th><th className={clsx(th, "text-right")}>Km-óra</th><th className={clsx(th, "text-right")}>Liter</th><th className={clsx(th, "text-right")}>Ár</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">Ebben a hónapban a sofőrök nem rögzítettek tankolást.</td></tr>}
                    {rows.map((r) => (
                      <tr key={r.w._id}>
                        <td className={clsx(td, "whitespace-nowrap font-medium text-slate-900")}>{fmtDay(dateOf(r.w))}</td>
                        <td className={clsx(td, "font-mono text-xs font-bold text-slate-700")}>{r.w.licensePlate}</td>
                        <td className={td}>{r.w.driverName}</td>
                        <td className={clsx(td, num)}>{r.odometer ? r.odometer.toLocaleString("hu-HU") : "–"}</td>
                        <td className={clsx(td, num, "font-semibold text-slate-900")}>{r.liters.toLocaleString("hu-HU", { maximumFractionDigits: 1 })}</td>
                        <td className={clsx(td, num)}>{r.cost ? fmtMoney(r.cost) : <span className="text-amber-700">nincs megadva</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <Source>Forrás: a sofőrök a menetlevélen rögzítik a tankolt litert; az árat a Menetlevelek oldalon, a menetlevél javításánál lehet megadni. A blokkokkal alátámasztott tankolásokat és az üzemanyagkártyákat a többi fülön vezetheted.</Source>
          </div>
        );
      }}
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/*  Szerződések – partner árlisták a CRM-ből                             */
/* ------------------------------------------------------------------ */

export function PricingView() {
  const live = useLive();
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  return (
    <Shell live={live}>
      {(data) => {
        const list = data.pricing.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
        const money = (v: number | null, c: string) => (v === null ? "–" : fmtMoney(v, c === "HUF" ? "Ft" : c));
        return (
          <div>
            <div className="relative mb-5">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Keresés partnerre…" className={clsx(inputClass, "!pl-11")} />
            </div>
            <div className="space-y-3">
              {list.map((p) => (
                <div key={p.key} className={clsx(card, "overflow-hidden")}>
                  <button onClick={() => setOpen(open === p.key ? null : p.key)} className="flex w-full flex-wrap items-center gap-4 px-6 py-4 text-left transition hover:bg-blue-50/40">
                    <ChevronDown className={clsx("h-4 w-4 shrink-0 text-slate-400 transition", open === p.key && "rotate-180")} />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-400">{p.vehicles.length ? `${p.vehicles.length} járműkategória · ${p.currency}` : "egyedi árazás"}{p.updatedAt ? ` · frissítve: ${fmtStamp(p.updatedAt)}` : ""}</div>
                    </div>
                    {p.active ? <Badge tone="emerald" dot>Aktív</Badge> : <Badge tone="slate">Nem aktív</Badge>}
                  </button>
                  {open === p.key && (
                    <div className="border-t border-slate-100">
                      {p.vehicles.length > 0 ? (
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[980px] text-[13px]">
                            <thead className="border-b border-slate-100 bg-slate-50/70">
                              <tr>
                                <th className={th}>Jármű</th><th className={th}>Férőhely</th>
                                {["Bp. / reptér", "Debrecen / reptér", "2026-os ár", "Módosítás 12–24 ó", "Módosítás 0–12 ó", "Lemondás 12–24 ó", "Lemondás 0–12 ó", "Várakozás / óra", "Napidíj"].map((h) => <th key={h} className={clsx(th, "text-right")}>{h}</th>)}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {p.vehicles.map((v) => (
                                <tr key={v.name}>
                                  <td className={clsx(td, "whitespace-nowrap font-semibold text-slate-900")}>{v.name}</td>
                                  <td className={clsx(td, "whitespace-nowrap text-slate-500")}>{v.capacity}</td>
                                  {[v.bpBudAirport, v.dbDbAirport, v.newPrice2026, v.modification12to24h, v.modification0to12h, v.cancellation12to24h, v.cancellation0to12h, v.extraWaitingPerHour, v.dailyRate].map((x, i) => <td key={i} className={clsx(td, num, "whitespace-nowrap", i === 2 && "font-semibold text-slate-900")}>{money(x, p.currency)}</td>)}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="px-6 py-4 text-sm text-slate-500">Ennél a partnernél egyedi árazás van, járműkategóriák nélkül – a részletek a CRM-ben láthatók.</p>
                      )}
                      {p.terms.length > 0 && <div className="flex flex-wrap gap-1.5 border-t border-slate-100 px-6 py-3">{p.terms.map((t) => <Badge key={t} tone="slate">{t}</Badge>)}</div>}
                      <div className="border-t border-slate-100 px-6 py-3">
                        {CRM_CLIENT_KEYS.includes(p.key) ? <a href={`${CRM_URL}/admin#terms/${p.key}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-blue-700">Szerződéses feltételek a CRM-ben <ExternalLink className="h-3 w-3" /></a> : <span className="text-xs text-slate-400">Régebbi árlista – a CRM Ügyfelek oldalán már nem szerepel.</span>}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            <Source>Forrás: a CRM-ben beállított partner árlisták – ezekkel számol a foglalási rendszer. Itt csak megtekinthetők; módosítani a CRM-ben lehet. A szerződések és ajánlatok iratait a többi fülön vezetheted.</Source>
          </div>
        );
      }}
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/*  Házipénztár – a sofőröknél lévő készpénz bevételezése                */
/* ------------------------------------------------------------------ */

export function CashFromWaybills({ currency, onBooked }: { currency: "HUF" | "RON"; onBooked: () => void }) {
  const live = useLive();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const unit = currency === "HUF" ? "Ft" : "RON";
  const rows = useMemo(() => (live.data ? cashRows(live.data, currency) : []), [live.data, currency]);
  const open = rows.filter((r) => !r.booked);
  if (!live.data || rows.length === 0) return null;

  async function book(id: string) {
    const r = rows.find((x) => x.w._id === id);
    if (!r) return;
    setBusy(id);
    setError("");
    const res = await fetch(`/api/cash/${currency}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "income", date: dateOf(r.w), amount: r.amount, partner: r.w.driverName, description: `Készpénzes viteldíj – ${[r.w.companyName, r.w.bookingCode ? `#${r.w.bookingCode}` : "", r.w.licensePlate].filter(Boolean).join(" · ")}`, waybillId: id }),
    });
    setBusy("");
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error || "A bevételezés nem sikerült.");
    live.reload();
    onBooked();
  }

  return (
    <div className={clsx(card, "mb-5 overflow-hidden")}>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-6 py-4">
        <div>
          <div className="font-semibold text-slate-900">Sofőröknél lévő készpénz a menetlevelek alapján</div>
          <div className="text-xs text-slate-500">{open.length ? `${open.length} készpénzes fuvar vár bevételezésre – összesen ${fmtMoney(open.reduce((s, r) => s + r.amount, 0), unit)}.` : "Minden készpénzes fuvar be van vételezve."} {rows.length - open.length > 0 && `Már bevételezve: ${rows.length - open.length}.`}</div>
        </div>
      </div>
      {error && <p className="bg-rose-50 px-6 py-2.5 text-sm font-medium text-rose-700">{error}</p>}
      {open.length > 0 && (
        <div className="divide-y divide-slate-100">
          {open.map((r) => (
            <div key={r.w._id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3 text-sm">
              <span className="whitespace-nowrap font-medium text-slate-900">{fmtDay(dateOf(r.w))}</span>
              <span className="min-w-0 flex-1 truncate text-slate-600">{r.w.driverName} · {[r.w.companyName, r.w.bookingCode ? `#${r.w.bookingCode}` : "", r.w.licensePlate].filter(Boolean).join(" · ")}</span>
              <span className="font-semibold tabular-nums text-emerald-700">+{fmtMoney(r.amount, unit)}</span>
              <button onClick={() => book(r.w._id)} disabled={busy === r.w._id} className={clsx(btnPrimary, "!px-4 !py-2")}>{busy === r.w._id ? "…" : "Bevételezés"}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
