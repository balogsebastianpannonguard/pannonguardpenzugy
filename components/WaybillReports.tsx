"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Download, Pencil, RotateCcw, Search } from "lucide-react";
import { Badge, btnGhost, btnPrimary, fmtMoney, inputClass } from "./ui";
import { BREAKDOWNS, buildBreakdown, buildTeljesites, dateOf, drivenKm, financeSummary, jaratlapRows, monthName, sharedDuplicateIds, type BreakdownBy, type Check, type JaratlapRow, type VehicleRow, type Waybill, type WaybillPayload } from "@/lib/waybills";

const card = "rounded-[2rem] border border-white bg-white/70 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl";
const int = (v: number | null | undefined) => (v === null || v === undefined ? "" : Math.round(v).toLocaleString("hu-HU"));
const ft = (v: number) => (v ? fmtMoney(Math.round(v)) : "–");
const dur = (min: number | null) => (min === null ? "" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);
const exportUrl = (type: string, month: string, rate: number, tests: boolean) => `/api/waybills/export?type=${type}&month=${month}&rate=${rate}${tests ? "&tests=1" : ""}`;

function SummaryBlock({ rows, rate }: { rows: JaratlapRow[]; rate: number }) {
  const s = financeSummary(rows, rate);
  const line = (label: string, value: number, strong = false) => (
    <div className={clsx("flex items-center justify-between gap-6 px-5 py-3", strong && "bg-blue-600 text-white")}>
      <span className={clsx("text-sm", strong ? "font-bold" : "text-slate-600")}>{label}</span>
      <span className={clsx("tabular-nums", strong ? "text-lg font-bold" : "font-semibold text-slate-900")}>{fmtMoney(value)}</span>
    </div>
  );
  return (
    <div className={clsx(card, "divide-y divide-slate-100 overflow-hidden")}>
      {line("Bankkártyás kifizetések értéke", s.card)}
      {line("Utalással kiegyenlített érték", s.transfer)}
      {line("Készpénzes viteldíj", s.cash)}
      {line(`EUR (${fmtMoney(s.eur, "EUR")} × ${rate} Ft)`, s.eurHuf)}
      {line("TELJES BEVÉTEL (bruttó)", s.total, true)}
    </div>
  );
}

/** A hónap Járatlapja – ugyanazok az oszlopok, mint a pénzügy Excel táblájában. Egy sorra kattintva javítható. */
export function JaratlapView({ data, month, rate, tests, onEdit }: { data: WaybillPayload; month: string; rate: number; tests: boolean; onEdit: (w: Waybill) => void }) {
  const all = useMemo(() => jaratlapRows(data, month, tests), [data, month, tests]);
  const [q, setQ] = useState("");
  const [driver, setDriver] = useState("");
  const [company, setCompany] = useState("");
  const [plate, setPlate] = useState("");
  const [pay, setPay] = useState("");
  const uniq = (f: (r: JaratlapRow) => string) => [...new Set(all.map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b, "hu"));
  const paid = (r: JaratlapRow) => ({ cash: r.cashGross > 0, card: r.cardGross > 0, transfer: r.transferGross > 0, eur: r.eurFee > 0 });
  const rows = all.filter((r) => {
    if (driver && r.driver !== driver) return false;
    if (company && r.company !== company) return false;
    if (plate && r.plate !== plate) return false;
    const p = paid(r);
    if (pay === "split" ? Object.values(p).filter(Boolean).length < 2 : pay === "none" ? Object.values(p).some(Boolean) : pay && !p[pay as keyof typeof p]) return false;
    const needle = q.trim().toLowerCase();
    return !needle || [r.from, r.stops, r.to, r.driver, r.plate, r.company, r.w.bookingCode, r.w.notes, r.date].join(" ").toLowerCase().includes(needle);
  });
  const filtered = rows.length !== all.length;
  const clear = () => { setQ(""); setDriver(""); setCompany(""); setPlate(""); setPay(""); };
  const shared = sharedDuplicateIds(rows.map((r) => r.w));
  const sum = (f: (r: JaratlapRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  const select = (value: string, set: (v: string) => void, label: string, options: string[]) => (
    <select value={value} onChange={(e) => set(e.target.value)} className={clsx(inputClass, "!w-auto min-w-[9rem] !py-2.5", value && "!border-blue-500 !bg-blue-50")} aria-label={label}>
      <option value="">{label}: mind</option>
      {options.map((o) => (
        <option key={o} value={o}>{o}</option>
      ))}
    </select>
  );
  const th = "whitespace-nowrap border-b border-slate-200 bg-slate-50 px-3 py-3 text-left font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500";
  const td = "whitespace-nowrap px-3 py-2.5";
  const r = "text-right tabular-nums";
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">Járatlap – {month.slice(0, 4)}. {monthName(month)}</h2>
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{filtered ? `${rows.length} / ${all.length}` : rows.length} menetlevél · egy sorra kattintva javítható</span>
        <a href={exportUrl("jaratlap", month, rate, tests)} className={clsx(btnPrimary, "ml-auto !py-2.5", !all.length && "pointer-events-none opacity-50")} title="A letöltés mindig a teljes hónapot tartalmazza; Excelben minden oszlop szűrhető.">
          <Download className="h-4 w-4" /> Excel letöltése
        </a>
      </div>

      {all.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Keresés: cím, cég, foglalás, megjegyzés…" className={clsx(inputClass, "!py-2.5 !pl-11")} />
          </div>
          {select(driver, setDriver, "Sofőr", uniq((r) => r.driver))}
          {select(company, setCompany, "Cég", uniq((r) => r.company))}
          {select(plate, setPlate, "Autó", uniq((r) => r.plate))}
          <select value={pay} onChange={(e) => setPay(e.target.value)} className={clsx(inputClass, "!w-auto !py-2.5", pay && "!border-blue-500 !bg-blue-50")} aria-label="Fizetési mód">
            <option value="">Fizetés: mind</option>
            <option value="cash">Készpénz</option>
            <option value="card">Bankkártya</option>
            <option value="transfer">Utalás</option>
            <option value="eur">EUR</option>
            <option value="split">Megbontott</option>
            <option value="none">Nincs viteldíj</option>
          </select>
          {filtered && <button onClick={clear} className={clsx(btnGhost, "!py-2.5")}>Szűrők törlése</button>}
        </div>
      )}

      {rows.length === 0 ? (
        <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>{all.length ? "A szűrésnek egy menetlevél sem felel meg." : "Ebben a hónapban nincs menetlevél."}</div>
      ) : (
        <div className={clsx(card, "overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {["", "Dátum", "Indulási hely", "Célállomás", "Bel/Kül", "Indulás", "Érkezés", "Kezdő km", "Záró km", "Megtett km", "Utas km", "EUR", "Készpénz br.", "Bankkártya br.", "Utalás br.", "Viteldíj nettó", "Viteldíj bruttó", "Ft/km", "Utas", "Vezetés", "Sofőr", "Rendszám", "Cég"].map((h, i) => (
                    <th key={i} className={clsx(th, i >= 7 && i <= 19 && "text-right")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.w._id} onClick={() => onEdit(x.w)} className="cursor-pointer border-t border-slate-100 transition hover:bg-blue-50/60">
                    <td className={clsx(td, "text-slate-300")}><Pencil className="h-3.5 w-3.5" /></td>
                    <td className={clsx(td, "font-medium text-slate-900")}>{x.date.replace(/-/g, ".")}.</td>
                    <td className={clsx(td, "max-w-[220px] truncate")} title={x.from}>{x.from || "–"}</td>
                    <td className={clsx(td, "max-w-[240px] truncate")} title={[x.stops, x.to].filter(Boolean).join(" → ")}>{x.to || "–"}{x.stops && <span className="ml-1 text-xs text-slate-400">(+megálló)</span>}</td>
                    <td className={td}>{x.scope === "foreign" ? <Badge tone="amber">Külföld</Badge> : <span className="text-slate-400">Belföld</span>}</td>
                    <td className={clsx(td, "tabular-nums")}>{x.startTime}</td>
                    <td className={clsx(td, "tabular-nums")}>{x.endTime}</td>
                    <td className={clsx(td, r)}>{int(x.startKm)}</td>
                    <td className={clsx(td, r)}>{int(x.endKm)}</td>
                    <td className={clsx(td, r, "font-semibold")}>{x.suspect ? <Badge tone="amber">Km elírás?</Badge> : shared.has(x.w._id) ? <span className="font-normal text-slate-400" title="Közös fuvar: ez az út egy másik menetlevélen már szerepel, a megtett km összegébe egyszer számít.">({int(x.km)})</span> : int(x.km)}</td>
                    <td className={clsx(td, r)}>{int(x.paxKm)}</td>
                    <td className={clsx(td, r)}>{x.eurFee ? fmtMoney(x.eurFee, "€") : ""}</td>
                    <td className={clsx(td, r)}>{x.cashGross ? fmtMoney(x.cashGross) : ""}</td>
                    <td className={clsx(td, r)}>{x.cardGross ? fmtMoney(x.cardGross) : ""}</td>
                    <td className={clsx(td, r)}>{x.transferGross ? fmtMoney(x.transferGross) : ""}</td>
                    <td className={clsx(td, r)}>{ft(x.fareNet)}</td>
                    <td className={clsx(td, r, "font-semibold text-slate-900")}>{ft(x.fareGross)}{x.unbooked && <div className="text-[11px] font-normal text-amber-700">{fmtMoney(x.unbooked.amount, x.unbooked.currency)} – kézzel könyvelendő</div>}</td>
                    <td className={clsx(td, r)}>{x.ratePerKm === null ? "" : int(x.ratePerKm)}</td>
                    <td className={clsx(td, r)}>{x.passengers || ""}</td>
                    <td className={clsx(td, r)}>{dur(x.duration)}</td>
                    <td className={td}>{x.driver}</td>
                    <td className={clsx(td, "font-mono text-xs font-bold text-slate-700")}>{x.plate}</td>
                    <td className={td}>{x.company}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <td className={td} colSpan={9}>{filtered ? "SZŰRT ÖSSZESEN" : "ÖSSZESEN"}</td>
                  <td className={clsx(td, r)}>{int(drivenKm(rows.map((x) => x.w)))}</td>
                  <td className={clsx(td, r)}>{int(sum((x) => x.paxKm || 0))}</td>
                  <td className={clsx(td, r)}>{sum((x) => x.eurFee) ? fmtMoney(sum((x) => x.eurFee), "€") : ""}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.cashGross))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.cardGross))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.transferGross))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.fareNet))}</td>
                  <td className={clsx(td, r)}>{ft(sum((x) => x.fareGross))}</td>
                  <td className={td} />
                  <td className={clsx(td, r)}>{sum((x) => x.passengers) || ""}</td>
                  <td className={td} colSpan={4} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {shared.size > 0 && <p className="mt-3 text-xs text-slate-400">A zárójeles km közös fuvar: több menetlevél ugyanarra az útra (ugyanaz a sofőr, autó és km-állás). A megtett km összegébe az út egyszer számít.</p>}

      {rows.length > 0 && (
        <div className="mt-6 max-w-xl">
          {filtered && <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600">A szűrt {rows.length} menetlevél összesítője</div>}
          <SummaryBlock rows={rows} rate={rate} />
        </div>
      )}
    </div>
  );
}

/** Kézzel felülírható cella a Teljesítés jármű-táblájában. Üresre törölve visszaáll a számolt értékre. */
function OverrideCell({ row, field, month, unit, onSaved }: { row: VehicleRow; field: "openKm" | "closeKm" | "liters" | "fuelCost"; month: string; unit?: string; onSaved: () => void }) {
  const value = row[field];
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const overridden = row.overridden[field];

  async function save(next: string) {
    setDraft(null);
    const current = value === null ? "" : String(value);
    if (next.trim() === current && overridden) return;
    if (next.trim() === current && !overridden) return;
    setBusy(true);
    await fetch("/api/waybills", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, plateKey: row.plateKey, field, value: next }) }).catch(() => undefined);
    setBusy(false);
    onSaved();
  }

  return (
    <div className="flex items-center justify-end gap-1">
      {overridden && (
        <button type="button" title="Vissza a számolt értékre" onClick={() => save("")} className="text-slate-300 hover:text-blue-600">
          <RotateCcw className="h-3 w-3" />
        </button>
      )}
      <input
        value={draft ?? (value === null ? "" : Math.round(value * 100) / 100)}
        placeholder="nincs adat"
        inputMode="decimal"
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => draft !== null && save(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={clsx(
          "w-28 rounded-lg border px-2 py-1.5 text-right text-sm tabular-nums outline-none transition placeholder:text-slate-300 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/10",
          overridden ? "border-[#FFD700] bg-[#FFD700]/15 font-semibold text-slate-900" : "border-transparent bg-transparent text-slate-700 hover:border-slate-200"
        )}
        title={overridden ? "Kézzel megadott érték" : "A menetlevelekből számolt érték – átírható"}
      />
      {unit && <span className="w-5 text-xs text-slate-400">{unit}</span>}
    </div>
  );
}

/** Havi Teljesítés: járművek km-állása és tankolása, sofőrök km-e, pénzügyi jelentés. */
export function TeljesitesView({ data, month, rate, tests, onChanged }: { data: WaybillPayload; month: string; rate: number; tests: boolean; onChanged: () => void }) {
  const t = buildTeljesites(data, month, rate, tests);
  const rows = jaratlapRows(data, month, tests);
  const th = "px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500";
  const used = t.vehicles.filter((v) => v.waybillCount > 0 || Object.values(v.overridden).some(Boolean)).length;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">Teljesítés – {month.slice(0, 4)}. {monthName(month)}</h2>
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{t.vehicles.length} jármű · {used} futott a hónapban</span>
        <a href={exportUrl("teljesites", month, rate, tests)} className={clsx(btnPrimary, "ml-auto !py-2.5")}>
          <Download className="h-4 w-4" /> Excel letöltése
        </a>
      </div>

      {t.suspectCount > 0 && (
        <div className="mb-5 rounded-2xl border border-[#FFD700]/60 bg-[#FFD700]/15 px-5 py-3 text-sm font-medium text-amber-900">
          {t.suspectCount} menetlevélen ellentmond egymásnak a kezdő és a záró km – ezek kimaradtak a km-számításból. A Járatlapon „Km elírás?” jelzi őket; javítás után a számok maguktól helyreállnak.
        </div>
      )}

      <div className={clsx(card, "overflow-hidden")}>
        <div className="border-b border-slate-100 px-6 py-4">
          <div className="font-semibold text-slate-900">Gépjárművek km óra állása</div>
          <div className="mt-0.5 text-xs text-slate-500">A nyitó és záró km a hónap menetleveleiből jön; ha egy autó nem futott, az előző ismert záró állását visszük tovább. Bármelyik mező átírható (sárga = kézzel megadott); üresre törölve visszaáll a számolt értékre. A tankolás ára az Üzemanyag modulból vagy a menetlevelekre beírt árból jön, vagy ide írható be.</div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-right">
                <th className={clsx(th, "px-6 text-left")}>Rendszám</th>
                <th className={th}>Nyitó km</th>
                <th className={th}>Záró km</th>
                <th className={th}>Futott km</th>
                <th className={th}>Tankolt liter</th>
                <th className={th}>Tankolás ára</th>
                <th className={clsx(th, "px-6")}>Átlag fogy. (l/100 km)</th>
              </tr>
            </thead>
            <tbody>
              {t.vehicles.map((v) => (
                <tr key={v.plateKey} className={clsx("border-t border-slate-100", v.waybillCount === 0 && !Object.values(v.overridden).some(Boolean) && "text-slate-400")}>
                  <td className="whitespace-nowrap px-6 py-1.5 font-mono text-xs font-bold text-slate-700">{v.plate}{v.waybillCount > 0 ? <span className="ml-2 font-sans font-normal text-slate-400">{v.waybillCount} lap</span> : v.carried ? <span className="ml-2 font-sans font-normal text-slate-400" title="Ebben a hónapban nincs menetlevele; a km-állás az előző ismert záró állás.">állt</span> : null}</td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="openKm" month={month} onSaved={onChanged} /></td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="closeKm" month={month} onSaved={onChanged} /></td>
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-slate-900">{v.km === null ? "–" : int(v.km)}</td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="liters" month={month} unit="l" onSaved={onChanged} /></td>
                  <td className="px-3 py-1.5"><OverrideCell row={v} field="fuelCost" month={month} unit="Ft" onSaved={onChanged} /></td>
                  <td className="px-6 py-1.5 text-right tabular-nums">{v.consumption === null ? "–" : v.consumption.toLocaleString("hu-HU", { maximumFractionDigits: 2 })}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                <td className="px-6 py-3" colSpan={3}>Összesen</td>
                <td className="px-3 py-3 text-right tabular-nums">{int(t.vehicles.reduce((s, v) => s + (v.km || 0), 0))}</td>
                <td className="px-3 py-3 pr-9 text-right tabular-nums">{int(t.totalLiters)} l</td>
                <td className="px-3 py-3 pr-9 text-right tabular-nums">{fmtMoney(Math.round(t.totalFuelCost))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className={clsx(card, "overflow-hidden")}>
          <div className="border-b border-slate-100 px-6 py-4 font-semibold text-slate-900">Sofőrök által vezetett km</div>
          <div className="divide-y divide-slate-100">
            {t.drivers.length === 0 && <div className="px-6 py-4 text-sm text-slate-500">Ebben a hónapban nincs menetlevél.</div>}
            {t.drivers.map((d) => (
              <div key={d.id} className="flex items-center justify-between px-6 py-2.5 text-sm">
                <span className="text-slate-700">{d.name}</span>
                <span className="font-semibold tabular-nums text-slate-900">{int(d.km)} km</span>
              </div>
            ))}
          </div>
          <div className="space-y-1.5 border-t-2 border-slate-200 bg-slate-50 px-6 py-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-600">Sofőrök</span><span className="font-semibold tabular-nums">{int(t.driversKm)} km</span></div>
            <div className="flex justify-between"><span className="text-slate-600">EFO{t.efoNames.length ? ` (${t.efoNames.join(", ")})` : ""}</span><span className="font-semibold tabular-nums">{int(t.efoKm)} km</span></div>
            <div className="flex justify-between text-base font-bold text-slate-900"><span>Összesen</span><span className="tabular-nums">{int(t.driversKm + t.efoKm)} km</span></div>
            <p className="pt-1 text-xs text-slate-400">EFO-s sofőrt a Sofőrök fülön, a sofőr megnyitása után lehet megjelölni.</p>
          </div>
        </div>
        <div>
          <div className="mb-3 font-semibold text-slate-900">Pénzügyi jelentés {monthName(month)} hónapra</div>
          <SummaryBlock rows={rows} rate={rate} />
          <div className={clsx(card, "mt-4 flex items-center justify-between px-5 py-3 text-sm")}>
            <span className="text-slate-600">Tankolás összesen</span>
            <span className="font-semibold tabular-nums text-slate-900">{fmtMoney(Math.round(t.totalFuelCost))}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Kimutatás: a hónap bontása cég, sofőr, autó és nap szerint. */
export function BreakdownView({ data, month, rate, tests }: { data: WaybillPayload; month: string; rate: number; tests: boolean }) {
  const [by, setBy] = useState<BreakdownBy>("company");
  const rows = useMemo(() => jaratlapRows(data, month, tests), [data, month, tests]);
  const list = buildBreakdown(rows, by);
  const totalGross = rows.reduce((s, x) => s + x.fareGross, 0);
  const totalKm = drivenKm(rows.map((x) => x.w));
  const totalMin = list.reduce((s, x) => s + x.minutes, 0);
  const max = Math.max(1, ...list.map((x) => x.gross));
  const th = "whitespace-nowrap px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500";
  const td = "whitespace-nowrap px-3 py-3 text-right tabular-nums";
  const hours = (min: number) => (min ? `${Math.floor(min / 60)} ó ${String(min % 60).padStart(2, "0")} p` : "–");
  const tiles: [string, string][] = [
    ["Menetlevél", String(rows.length)],
    ["Megtett km", `${int(totalKm)} km`],
    ["Utas", int(rows.reduce((s, x) => s + x.passengers, 0)) || "0"],
    ["Vezetési idő", by === "company" ? hours(buildBreakdown(rows, "driver").reduce((s, x) => s + x.minutes, 0)) : hours(totalMin)],
    ["Bevétel (bruttó)", fmtMoney(financeSummary(rows, rate).total)],
    ["Nettó Ft / km", totalKm ? fmtMoney(Math.round(rows.reduce((s, x) => s + x.fareNet, 0) / totalKm)) : "–"],
  ];
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">Kimutatás – {month.slice(0, 4)}. {monthName(month)}</h2>
        <a href={exportUrl("full", month, rate, tests)} className={clsx(btnPrimary, "ml-auto !py-2.5", !rows.length && "pointer-events-none opacity-50")}>
          <Download className="h-4 w-4" /> Excel letöltése
        </a>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map(([label, value]) => (
          <div key={label} className={clsx(card, "!rounded-3xl px-5 py-4")}>
            <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</div>
          </div>
        ))}
      </div>

      <div className="mb-4 inline-flex rounded-2xl border border-white bg-white/70 p-1 shadow-sm">
        {BREAKDOWNS.map(([key, label]) => (
          <button key={key} onClick={() => setBy(key)} className={clsx("rounded-xl px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-widest transition", by === key ? "bg-slate-900 text-white" : "text-slate-500 hover:text-blue-700")}>
            {label}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>Ebben a hónapban nincs menetlevél.</div>
      ) : (
        <div className={clsx(card, "overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-right">
                  <th className={clsx(th, "px-6 text-left")}>{BREAKDOWNS.find(([k]) => k === by)?.[1]}</th>
                  <th className={th}>Lap</th>
                  <th className={th}>Megtett km</th>
                  <th className={th}>Utas km</th>
                  <th className={th}>Utas</th>
                  <th className={th}>Vezetési idő</th>
                  <th className={th}>Nettó</th>
                  <th className={th}>Bruttó</th>
                  <th className={th}>EUR</th>
                  <th className={th}>Nettó Ft/km</th>
                  <th className={clsx(th, "px-6 text-left")}>Arány</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.key} className="border-t border-slate-100">
                    <td className="max-w-[260px] truncate px-6 py-3 font-medium text-slate-900" title={x.key}>{by === "day" ? x.key.replace(/-/g, ".") + "." : x.key}</td>
                    <td className={td}>{x.trips}</td>
                    <td className={td}>{int(x.km) || "–"}</td>
                    <td className={td}>{int(x.paxKm) || "–"}</td>
                    <td className={td}>{x.passengers || "–"}</td>
                    <td className={td}>{hours(x.minutes)}</td>
                    <td className={td}>{ft(x.net)}</td>
                    <td className={clsx(td, "font-semibold text-slate-900")}>{ft(x.gross)}</td>
                    <td className={td}>{x.eur ? fmtMoney(x.eur, "€") : ""}</td>
                    <td className={td}>{x.km && x.net ? int(x.net / x.km) : "–"}</td>
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600" style={{ width: `${(x.gross / max) * 100}%` }} /></div>
                        <span className="w-10 text-right text-xs tabular-nums text-slate-500">{totalGross ? Math.round((x.gross / totalGross) * 100) : 0}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-400">A megtett km-ben és a vezetési időben a közös fuvar (több menetlevél ugyanarra az útra) egyszer számít. Az EUR-ban fizetett díj külön oszlopban van, a bevétel csempében {rate} Ft-os árfolyamon szerepel.</p>
    </div>
  );
}

/** Ellenőrzés: mit kell hó végéig rendbe tenni – minden tétel egy kattintással javítható. */
export function ChecksView({ data, checks, month, onEdit }: { data: WaybillPayload; checks: Check[]; month: string; onEdit: (w: Waybill) => void }) {
  const [only, setOnly] = useState<"" | "error" | "warn">("");
  const names = new Map(data.drivers.map((d) => [d.id, d.name]));
  const errors = checks.filter((c) => c.severity === "error").length;
  const list = checks.filter((c) => !only || c.severity === only);
  const chip = (key: "" | "error" | "warn", label: string, count: number) => (
    <button onClick={() => setOnly(key)} className={clsx("rounded-xl px-4 py-2 font-mono text-[11px] font-bold uppercase tracking-widest transition", only === key ? "bg-slate-900 text-white" : "text-slate-500 hover:text-blue-700")}>
      {label} · {count}
    </button>
  );
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-slate-900">Ellenőrzés – {month.slice(0, 4)}. {monthName(month)}</h2>
      </div>
      {checks.length === 0 ? (
        <div className={clsx(card, "flex items-center gap-4 p-8")}>
          <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-500" />
          <div>
            <div className="font-semibold text-slate-900">Minden rendben</div>
            <div className="text-sm text-slate-500">Ebben a hónapban nincs elírt km, hiányzó adat vagy lyuk az autók km-órájában. Mehet a Járatlap és a Teljesítés.</div>
          </div>
        </div>
      ) : (
        <>
          <p className="mb-4 max-w-3xl text-sm text-slate-500">Hó végi zárás előtt érdemes ezeken végigmenni. A <strong className="text-rose-700">javítandó</strong> tételek torzítják a km- és a bevétel-számokat; az <strong className="text-amber-800">ellenőrizendők</strong> csak figyelmeztetések. Javítás után a tétel magától eltűnik a listáról.</p>
          <div className="mb-4 inline-flex rounded-2xl border border-white bg-white/70 p-1 shadow-sm">
            {chip("", "Mind", checks.length)}
            {chip("error", "Javítandó", errors)}
            {chip("warn", "Ellenőrizendő", checks.length - errors)}
          </div>
          <div className="space-y-3">
            {list.map((c, i) => (
              <div key={`${c.w._id}-${c.kind}-${i}`} className={clsx(card, "!rounded-3xl flex flex-wrap items-start gap-4 px-6 py-4")}>
                <AlertTriangle className={clsx("mt-0.5 h-5 w-5 shrink-0", c.severity === "error" ? "text-rose-600" : "text-amber-500")} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{c.title}</span>
                    <Badge tone={c.severity === "error" ? "rose" : "amber"}>{c.severity === "error" ? "Javítandó" : "Ellenőrizd"}</Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {dateOf(c.w).replace(/-/g, ".")}. {c.w.startTime} · {names.get(c.w.driverId) || c.w.driverName} · <span className="font-mono font-bold">{c.w.licensePlate || "nincs rendszám"}</span>{c.w.companyName ? ` · ${c.w.companyName}` : ""}
                  </div>
                  <div className="mt-1.5 break-words text-sm text-slate-700">{c.text}</div>
                </div>
                <button onClick={() => onEdit(c.w)} className={clsx(btnGhost, "!py-2.5")}>
                  <Pencil className="h-4 w-4" /> Javítás
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
