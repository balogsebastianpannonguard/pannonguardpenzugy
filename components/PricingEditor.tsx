"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { ChevronDown, ExternalLink, History, RotateCcw, Save, Search } from "lucide-react";
import { Badge, btnGhost, btnPrimary, inputClass } from "./ui";
import { invalidate, useData } from "@/lib/use-data";
import { CRM_CLIENT_KEYS, CRM_URL } from "@/lib/live";
import { NI_TABLES, PRICE_FIELDS, TERM_SLOTS, type PricingDoc, type PricingHistory, type PricingRow } from "@/lib/pricing";
import { useLive } from "./LiveViews";

const card = "rounded-[2rem] border border-white bg-white/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)]";
const th = "px-1.5 py-3 text-right align-bottom font-mono text-[10px] font-bold uppercase leading-tight tracking-wider text-slate-400";
const stamp = (ts?: number) => (ts ? new Date(ts).toLocaleString("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const same = (a: unknown, b: unknown) => str(a).replace(/\s/g, "").replace(",", ".") === str(b).replace(/\s/g, "").replace(",", ".");

type Terms = Record<string, Record<string, { percentage: string; description: string }>>;
interface Draft {
  vehicles: Record<string, string>[];
  terms: Terms;
  tables: Record<string, Record<string, string>[]>;
  note: string;
}

function toDraft(doc: PricingDoc): Draft {
  const terms: Terms = {};
  for (const s of TERM_SLOTS) {
    terms[s.group] ||= {};
    terms[s.group][s.window] = { percentage: str(doc.terms?.[s.group]?.[s.window]?.percentage), description: str(doc.terms?.[s.group]?.[s.window]?.description) };
  }
  const tables: Draft["tables"] = {};
  for (const t of NI_TABLES) {
    const rows = doc.meta?.[t.key];
    if (Array.isArray(rows)) tables[t.key] = (rows as PricingRow[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, str(v)])));
  }
  return {
    vehicles: doc.vehicles.map((v) => Object.fromEntries(Object.entries(v).map(([k, val]) => [k, str(val)]))),
    terms,
    tables,
    note: str(doc.meta?.note),
  };
}

/** Egy szerkeszthető cella: a megváltoztatott érték sárga, amíg nincs elmentve. */
function Cell({ value, original, onChange, align = "right", label }: { value: string; original: unknown; onChange: (v: string) => void; align?: "left" | "right"; label: string }) {
  const changed = !same(value, original);
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      inputMode={align === "right" ? "decimal" : undefined}
      aria-label={label}
      title={changed ? `Eredeti: ${str(original) || "üres"}` : label}
      placeholder="–"
      className={clsx(
        "rounded-lg border px-1.5 py-1.5 text-[13px] outline-none transition focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/10",
        align === "right" ? "w-[5.3rem] text-right tabular-nums" : "w-full min-w-[6.5rem]",
        changed ? "border-[#e6b800] bg-[#FFD700]/20 font-semibold text-slate-900" : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"
      )}
    />
  );
}

function PartnerEditor({ doc, name, history, onSaved }: { doc: PricingDoc; name: string; history: PricingHistory[]; onSaved: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(doc));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const base = useMemo(() => toDraft(doc), [doc]);
  const currency = doc.meta?.currency || (doc.partnerKey === "enterair" ? "EUR" : "HUF");

  // Hány mező tér el a mentett állapottól.
  const changed = useMemo(() => {
    let nr = 0;
    draft.vehicles.forEach((v, i) => Object.keys(v).forEach((k) => !same(v[k], base.vehicles[i]?.[k]) && nr++));
    for (const s of TERM_SLOTS) for (const k of ["percentage", "description"] as const) if (!same(draft.terms[s.group][s.window][k], base.terms[s.group][s.window][k])) nr++;
    for (const [key, rows] of Object.entries(draft.tables)) rows.forEach((r, i) => Object.keys(r).forEach((k) => !same(r[k], base.tables[key]?.[i]?.[k]) && nr++));
    if (!same(draft.note, base.note)) nr++;
    return nr;
  }, [draft, base]);

  const setVehicle = (i: number, key: string, value: string) => setDraft((d) => ({ ...d, vehicles: d.vehicles.map((v, j) => (j === i ? { ...v, [key]: value } : v)) }));
  const setTerm = (group: string, window: string, key: "percentage" | "description", value: string) => setDraft((d) => ({ ...d, terms: { ...d.terms, [group]: { ...d.terms[group], [window]: { ...d.terms[group][window], [key]: value } } } }));
  const setTable = (table: string, i: number, key: string, value: string) => setDraft((d) => ({ ...d, tables: { ...d.tables, [table]: d.tables[table].map((r, j) => (j === i ? { ...r, [key]: value } : r)) } }));

  async function save() {
    if (!confirm(`${changed} mezőt módosítasz a(z) ${name} árlistájában.\n\nA mentés után a foglalási rendszer az ÚJ foglalásoknál már ezekkel az árakkal számol. A meglévő foglalások ára nem változik.\n\nMented?`)) return;
    setSaving(true);
    setError("");
    const res = await fetch("/api/pricing", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ partnerKey: doc.partnerKey, vehicles: draft.vehicles, terms: draft.terms, meta: { ...draft.tables, ...(doc.meta && "note" in doc.meta ? { note: draft.note } : {}) } }),
    });
    setSaving(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error || "A mentés nem sikerült.");
    onSaved();
  }

  async function restore(h: PricingHistory) {
    if (!confirm(`Visszaállítod a(z) ${name} árlistáját a ${stamp(h.at)}-i módosítás ELŐTTI állapotra?\n\nAz új foglalások ettől kezdve megint a régi árakkal számolnak.`)) return;
    setSaving(true);
    const res = await fetch("/api/pricing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ restore: h._id }) });
    setSaving(false);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error || "A visszaállítás nem sikerült.");
    onSaved();
  }

  return (
    <div className="border-t border-slate-100">
      {draft.vehicles.length > 0 && (
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full text-[13px]">
            <thead>
              <tr>
                <th className={clsx(th, "text-left")}>Jármű</th>
                <th className={clsx(th, "text-left")}>Férőhely</th>
                {PRICE_FIELDS.map((f) => <th key={f.key} className={th}>{f.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {draft.vehicles.map((v, i) => (
                <tr key={v.id}>
                  <td className="px-1 py-1"><Cell align="left" value={v.name} original={base.vehicles[i]?.name} onChange={(x) => setVehicle(i, "name", x)} label="Jármű megnevezése" /></td>
                  <td className="px-1 py-1"><Cell align="left" value={v.capacity} original={base.vehicles[i]?.capacity} onChange={(x) => setVehicle(i, "capacity", x)} label="Férőhely" /></td>
                  {PRICE_FIELDS.map((f) => (
                    <td key={f.key} className="px-1 py-1 text-right"><Cell value={v[f.key] ?? ""} original={base.vehicles[i]?.[f.key]} onChange={(x) => setVehicle(i, f.key, x)} label={`${v.name} – ${f.label} (${currency})`} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 px-1 text-xs text-slate-400">Az árak {currency === "HUF" ? "forintban" : `${currency}-ban`} értendők. Az új foglalás ára a „2026-os ár”-ból jön; reptéri útnál a „Bp. / reptér” ár számít, ha meg van adva.</p>
        </div>
      )}

      {Object.entries(draft.tables).map(([key, rows]) => {
        const table = NI_TABLES.find((t) => t.key === key)!;
        return (
          <div key={key} className="overflow-x-auto border-t border-slate-100 px-4 py-3">
            <div className="mb-1 px-1 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600">{table.label}</div>
            <table className="w-full text-[13px]">
              <thead>
                <tr>
                  <th className={clsx(th, "text-left")} colSpan={2}>Útvonal</th>
                  {table.columns.map((c) => <th key={c.key} className={th}>{c.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-2 py-1 text-slate-700" colSpan={2}>{r.origin} <span className="text-slate-400">→</span> {r.destination}</td>
                    {table.columns.map((c) => (
                      <td key={c.key} className="px-1 py-1 text-right"><Cell value={r[c.key] ?? ""} original={base.tables[key]?.[i]?.[c.key]} onChange={(x) => setTable(key, i, c.key, x)} label={c.label} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}

      <div className="grid gap-3 border-t border-slate-100 px-5 py-4 md:grid-cols-2">
        {TERM_SLOTS.map((s) => (
          <div key={s.group + s.window} className="flex flex-wrap items-center gap-2">
            <span className="w-52 text-sm text-slate-600">{s.label}</span>
            <Cell value={draft.terms[s.group][s.window].percentage} original={base.terms[s.group][s.window].percentage} onChange={(x) => setTerm(s.group, s.window, "percentage", x)} label={`${s.label} – százalék`} />
            <span className="text-sm text-slate-400">%</span>
            <div className="min-w-[12rem] flex-1"><Cell align="left" value={draft.terms[s.group][s.window].description} original={base.terms[s.group][s.window].description} onChange={(x) => setTerm(s.group, s.window, "description", x)} label={`${s.label} – szöveg`} /></div>
          </div>
        ))}
        {doc.meta && "note" in doc.meta && (
          <div className="flex flex-wrap items-center gap-2 md:col-span-2">
            <span className="w-52 text-sm text-slate-600">Megjegyzés az árlistához</span>
            <div className="min-w-[12rem] flex-1"><Cell align="left" value={draft.note} original={base.note} onChange={(x) => setDraft((d) => ({ ...d, note: x }))} label="Megjegyzés" /></div>
          </div>
        )}
      </div>

      {error && <p className="mx-5 mb-3 rounded-xl bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700">{error}</p>}

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-slate-100 bg-white/95 px-5 py-3">
        <button onClick={() => setShowHistory((v) => !v)} className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-blue-700">
          <History className="h-3.5 w-3.5" /> Előzmények · {history.length}
        </button>
        {CRM_CLIENT_KEYS.includes(doc.partnerKey) && (
          <a href={`${CRM_URL}/admin#terms/${doc.partnerKey}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-widest text-slate-500 hover:text-blue-700">Megnyitás a CRM-ben <ExternalLink className="h-3 w-3" /></a>
        )}
        <span className={clsx("ml-auto text-sm", changed ? "font-semibold text-amber-800" : "text-slate-400")}>{changed ? `${changed} nem mentett módosítás` : "Nincs módosítás"}</span>
        <button onClick={() => setDraft(toDraft(doc))} disabled={!changed || saving} className={clsx(btnGhost, "!px-4 !py-2.5")}>Elvetés</button>
        <button onClick={save} disabled={!changed || saving} className={clsx(btnPrimary, "!py-2.5")}><Save className="h-4 w-4" /> {saving ? "Mentés…" : "Mentés"}</button>
      </div>

      {showHistory && (
        <div className="space-y-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
          {history.length === 0 && <p className="text-sm text-slate-400">Ezt az árlistát innen még senki nem módosította.</p>}
          {history.map((h) => (
            <div key={h._id} className="rounded-2xl border border-slate-100 bg-white px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">{h.action === "restore" ? "Visszaállította" : "Módosította"}: {h.byName || h.by}</span>
                <span className="text-slate-400">· {stamp(h.at)}</span>
                <button onClick={() => restore(h)} disabled={saving} className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600 hover:underline" title="Az árlista visszaáll a módosítás előtti állapotra">
                  <RotateCcw className="h-3.5 w-3.5" /> Visszaállítás az ez előttire
                </button>
              </div>
              {h.changes.map((c, i) => (
                <div key={i} className="mt-1 break-words text-xs text-slate-600"><span className="font-semibold text-slate-700">{c.label}:</span> <span className="text-slate-400 line-through">{c.from}</span> → {c.to}</div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Partner árlisták: megtekintés és szerkesztés. Ugyanazt az adatot írja, amit a CRM és a foglalási rendszer használ. */
export default function PricingEditor() {
  const { data, error, reload } = useData<{ pricing: PricingDoc[]; history: PricingHistory[] }>("/api/pricing");
  const live = useLive();
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [flash, setFlash] = useState("");

  if (!data) return error ? <p className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-medium text-rose-700">{error}</p> : <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className={clsx(card, "h-20 animate-pulse !bg-white/50")} />)}</div>;

  const nameOf = (d: PricingDoc) => live.data?.pricing.find((p) => p.key === d.partnerKey)?.name || d.partnerName;
  const bookings = (d: PricingDoc) => live.data?.partners.find((p) => p.key === d.partnerKey)?.bookingCount || 0;
  // Elöl azok, akik tényleg foglalnak; a CRM-ből már kivezetett, régi árlisták a végén.
  const list = data.pricing
    .filter((d) => !q.trim() || nameOf(d).toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => bookings(b) - bookings(a) || Number(CRM_CLIENT_KEYS.includes(b.partnerKey)) - Number(CRM_CLIENT_KEYS.includes(a.partnerKey)) || nameOf(a).localeCompare(nameOf(b), "hu"));

  return (
    <div>
      {flash && <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm font-semibold text-emerald-800">{flash}</div>}
      <div className="relative mb-5">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Keresés partnerre…" className={clsx(inputClass, "!pl-11")} />
      </div>
      <div className="space-y-3">
        {list.map((d) => {
          const history = data.history.filter((h) => h.partnerKey === d.partnerKey);
          return (
            <div key={d.partnerKey} className={clsx(card, "overflow-hidden")}>
              <button onClick={() => setOpen(open === d.partnerKey ? null : d.partnerKey)} className="flex w-full flex-wrap items-center gap-3 px-6 py-4 text-left transition hover:bg-blue-50/40">
                <ChevronDown className={clsx("h-4 w-4 shrink-0 text-slate-400 transition", open === d.partnerKey && "rotate-180")} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900">{nameOf(d)}</div>
                  <div className="text-xs text-slate-400">
                    {d.vehicles.length ? `${d.vehicles.length} járműkategória` : "útvonalankénti árazás"} · {d.meta?.currency || (d.partnerKey === "enterair" ? "EUR" : "HUF")}
                    {d.updatedAt ? ` · utoljára módosítva: ${stamp(d.updatedAt)}` : ""}
                  </div>
                </div>
                {bookings(d) > 0 && <Badge tone="blue">{bookings(d)} foglalás</Badge>}
                {!CRM_CLIENT_KEYS.includes(d.partnerKey) && <Badge tone="slate">Régi árlista</Badge>}
                {history.length > 0 && <Badge tone="amber">{history.length} módosítás</Badge>}
              </button>
              {open === d.partnerKey && (
                <PartnerEditor
                  key={`${d.partnerKey}-${d.updatedAt || 0}`}
                  doc={d}
                  name={nameOf(d)}
                  history={history}
                  onSaved={() => {
                    invalidate("/api/live");
                    reload();
                    live.reload();
                    setFlash(`${nameOf(d)} árlistája elmentve – az új foglalások már ezzel számolnak.`);
                    window.setTimeout(() => setFlash(""), 7000);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-slate-400">Ezek ugyanazok az árlisták, amelyeket a CRM és a foglalási rendszer használ: amit itt elmentesz, az az új foglalások árában azonnal érvényes. A meglévő foglalások ára nem változik. Minden módosítás bekerül az előzmények közé, és visszaállítható. Új járműkategória vagy útvonal felvétele, törlése, átnevezése nem itt történik, mert a foglalási rendszer ezekre hivatkozik – ha ilyen kell, szólj a fejlesztőnek.</p>
    </div>
  );
}
