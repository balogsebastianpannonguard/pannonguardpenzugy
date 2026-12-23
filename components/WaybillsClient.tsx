"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ArrowLeft, ChevronRight, Copy, Download, Pencil, Plus, RefreshCw, Search } from "lucide-react";
import { Badge, btnGhost, btnPrimary, fmtMoney, inputClass, Modal } from "./ui";
import WaybillForm from "./WaybillForm";
import { BreakdownView, ChecksView, JaratlapView, TeljesitesView } from "./WaybillReports";
import { buildChecks, dateOf, DEFAULT_EUR_RATE, destinationsOf, distanceOf, drivenKm, kmSuspect, lastKmByPlate, paxKmOf, paymentsOf, pickupsOf, scopeOf, VAT, type Driver, type Stop, type Waybill, type WaybillPayload } from "@/lib/waybills";

/** Egy sofőr a hozzá tartozó (szűrt) menetlevelekkel, a legfrissebbel elöl. */
interface Person {
  id: string;
  name: string;
  driver?: Driver;
  list: Waybill[];
}

type Payload = WaybillPayload;
type View = "people" | "jaratlap" | "teljesites" | "kimutatas" | "ellenorzes";

const card = "rounded-[2rem] border border-white bg-white/70 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl";
const initialsOf = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

/** Az utoljára letöltött adat a fül memóriájában: visszatéréskor azonnal megjelenik, és a háttérben frissül. */
const remembered: { payload: Payload | null; text: string } = { payload: null, text: "" };

/** Ilyen gyakran kérdezzük le újra a menetleveleket, amíg a lap látszik. */
const REFRESH_MS = 15_000;

const num = (n: number) => n.toLocaleString("hu-HU", { maximumFractionDigits: 1 });

function fmtDate(d: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || "–";
  return new Date(`${d}T12:00:00`).toLocaleDateString("hu-HU", { year: "numeric", month: "short", day: "numeric", weekday: "short" });
}

function fmtDateShort(d: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || "–";
  return d.replace(/-/g, ".") + ".";
}

function fmtMonth(m: string) {
  const label = new Date(`${m}-15T12:00:00`).toLocaleDateString("hu-HU", { year: "numeric", month: "long" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function fmtStamp(ts?: number) {
  if (!ts) return "–";
  return new Date(ts).toLocaleString("hu-HU", { timeZone: "Europe/Budapest", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Viteldíj egy menetlevélen: Ft (készpénz + kártya + utalás) és külön az EUR. */
function fareOf(w: Waybill): string {
  const p = paymentsOf(w);
  const huf = p.cashGross + p.cardGross + p.transferGross;
  const parts = [huf ? fmtMoney(huf) : "", p.eurFee ? fmtMoney(p.eurFee, "EUR") : "", p.unbooked ? fmtMoney(p.unbooked.amount, p.unbooked.currency) : ""].filter(Boolean);
  return parts.join(" + ") || "–";
}

/** Fizetési módok egy menetlevélen – megbontott fizetésnél mindegyik összeggel. */
function methodsOf(w: Waybill): string {
  const p = paymentsOf(w);
  const parts: [number, string][] = [[p.cashGross, "Készpénz"], [p.cardGross, "Bankkártya"], [p.transferGross, "Utalás"], [p.eurFee, "EUR"]];
  const used = parts.filter(([v]) => v > 0);
  if (used.length <= 1) return used[0]?.[1] || w.farePaymentMethod || "–";
  return used.map(([v, label]) => `${label}: ${label === "EUR" ? fmtMoney(v, "EUR") : fmtMoney(v)}`).join(" · ");
}

const isSplit = (w: Waybill) => {
  const p = paymentsOf(w);
  return [p.cashGross, p.cardGross, p.transferGross, p.eurFee].filter((v) => v > 0).length > 1;
};

const fareLabel = (list: Waybill[]) => {
  let huf = 0;
  let eur = 0;
  for (const w of list) {
    const p = paymentsOf(w);
    huf += p.cashGross + p.cardGross + p.transferGross;
    eur += p.eurFee;
  }
  return [huf ? fmtMoney(huf) : "", eur ? fmtMoney(eur, "EUR") : ""].filter(Boolean).join(" + ") || "–";
};

export default function WaybillsClient() {
  const [data, setData] = useState<Payload | null>(() => remembered.payload);
  const [updatedAt, setUpdatedAt] = useState(() => remembered.payload?.generatedAt || 0);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [month, setMonth] = useState("all");
  const [query, setQuery] = useState("");
  const [showTests, setShowTests] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<View>("people");
  const [reportMonth, setReportMonth] = useState("");
  const [rate, setRate] = useState(String(DEFAULT_EUR_RATE));
  /** A szerkesztő űrlap: meglévő menetlevél, vagy új (opcionálisan előre kiválasztott sofőrrel). */
  const [form, setForm] = useState<{ waybill: Waybill | null; driverId?: string; template?: Waybill } | null>(null);
  const [flash, setFlash] = useState("");
  const knownIds = useRef<Set<string> | null>(null);

  const reload = useCallback(() => {
    setRefreshing(true);
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/waybills", { cache: "no-store" })
      .then(async (res) => {
        const text = await res.text();
        if (cancelled) return;
        const j = JSON.parse(text);
        if (!res.ok) return setError(j.error || "Nem sikerült betölteni a menetleveleket.");
        setError("");
        setUpdatedAt(Date.now());
        // Ha semmi nem változott az előző lekérdezés óta, nem rajzoljuk újra a teljes oldalt.
        const stable = text.replace(/"generatedAt":\d+/, "");
        if (remembered.text === stable && remembered.payload) return;
        const payload = j as Payload;
        remembered.payload = payload;
        remembered.text = stable;
        const ids = new Set(payload.waybills.map((w) => w._id));
        // Ami az előző lekérdezés óta érkezett: kiemeljük, és szólunk róla.
        if (knownIds.current) {
          const known = knownIds.current;
          const added = payload.waybills.filter((w) => !known.has(w._id));
          if (added.length) {
            setFreshIds((prev) => new Set([...prev, ...added.map((w) => w._id)]));
            setNotice(
              added.length === 1
                ? `Új menetlevél érkezett: ${added[0].driverName}${added[0].licensePlate ? ` · ${added[0].licensePlate}` : ""}`
                : `${added.length} új menetlevél érkezett`
            );
          }
        }
        knownIds.current = ids;
        setError("");
        setData(payload);
      })
      .catch(() => !cancelled && setError("Hálózati hiba – a lista a következő frissítésnél újrapróbálkozik."))
      .finally(() => !cancelled && setRefreshing(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Élő frissítés: időzítve, és amikor a lapra visszatérnek.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, []);

  // A megnyitott sofőr a címsorban is benne van (#sofor=…), így a böngésző Vissza gombja a listára visz,
  // és a lap frissítése után is ugyanaz a sofőr marad nyitva.
  useEffect(() => {
    const fromHash = () => {
      const id = window.location.hash.match(/^#sofor=([A-Za-z0-9]+)$/)?.[1] || null;
      setSelectedId(id);
      setQuery("");
    };
    fromHash();
    window.addEventListener("popstate", fromHash);
    window.addEventListener("hashchange", fromHash);
    return () => {
      window.removeEventListener("popstate", fromHash);
      window.removeEventListener("hashchange", fromHash);
    };
  }, []);

  const openPerson = (id: string) => {
    window.history.pushState(null, "", `#sofor=${id}`);
    setSelectedId(id);
    setQuery("");
    window.scrollTo({ top: 0 });
  };
  const backToList = () => {
    window.history.pushState(null, "", window.location.pathname + window.location.search);
    setSelectedId(null);
    setQuery("");
  };

  const months = useMemo(() => {
    const set = new Set<string>();
    for (const w of data?.waybills || []) {
      const m = dateOf(w).slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) set.add(m);
    }
    return [...set].sort().reverse();
  }, [data]);

  const currentMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Budapest" }).format(new Date()).slice(0, 7);
  const reportMonths = useMemo(() => [...new Set([currentMonth, ...months])].sort().reverse(), [currentMonth, months]);
  const activeMonth = reportMonth || (months.includes(currentMonth) ? currentMonth : months[0] || currentMonth);
  const eurRate = Number(rate.replace(",", ".")) > 0 ? Number(rate.replace(",", ".")) : DEFAULT_EUR_RATE;

  const saved = (message: string) => {
    // A saját mentésünk ne jelenjen meg "új menetlevél érkezett" értesítésként.
    knownIds.current = null;
    setForm(null);
    setOpenId(null);
    setFlash(message);
    reload();
    window.setTimeout(() => setFlash(""), 6000);
  };
  const toggleEfo = async (driverId: string, efo: boolean) => {
    await fetch("/api/waybills", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ efoDriverId: driverId, efo }) }).catch(() => undefined);
    reload();
  };

  const testCount = useMemo(() => (data?.waybills || []).filter((w) => w.isTest).length, [data]);
  // Az űrlap segítségei: a már használt cégnevek és autónként az utolsó ismert záró km.
  const companies = useMemo(() => [...new Set((data?.waybills || []).filter((w) => !w.isTest).map((w) => (w.companyName || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "hu")), [data]);
  const lastKm = useMemo(() => lastKmByPlate(data?.waybills || []), [data]);
  const checks = useMemo(() => (data ? buildChecks(data, activeMonth, showTests) : []), [data, activeMonth, showTests]);
  const errorCount = checks.filter((c) => c.severity === "error").length;

  /** A hónap- és teszt-szűrő utáni menetlevelek (keresés nélkül). */
  const inScope = useMemo(
    () => (data?.waybills || []).filter((w) => (showTests || !w.isTest) && (month === "all" || dateOf(w).slice(0, 7) === month)),
    [data, month, showTests]
  );

  /** Mindenki, aki tud menetlevelet rögzíteni (van Sofőr app hozzáférése), és akinek már van menetlevele. */
  const people = useMemo<Person[]>(() => {
    const map = new Map<string, Person>();
    for (const d of data?.drivers || []) {
      if (d.canUseApp) map.set(d.id, { id: d.id, name: d.name, driver: d, list: [] });
    }
    const byId = new Map((data?.drivers || []).map((d) => [d.id, d]));
    for (const w of inScope) {
      const driver = byId.get(w.driverId);
      const p = map.get(w.driverId) || { id: w.driverId, name: driver?.name || w.driverName || "Ismeretlen sofőr", driver, list: [] };
      p.list.push(w);
      map.set(w.driverId, p);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "hu"));
  }, [data, inScope]);

  const selected = useMemo(() => people.find((p) => p.id === selectedId) || null, [people, selectedId]);
  const opened = useMemo(() => (data?.waybills || []).find((w) => w._id === openId) || null, [data, openId]);

  if (!data) {
    return (
      <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>{error || "Menetlevelek betöltése…"}</div>
    );
  }

  const q = query.trim().toLowerCase();
  const scopeLabel = month === "all" ? "összesen" : fmtMonth(month);

  const stat = (label: string, value: string, hint?: string) => (
    <div className={clsx(card, "p-6")}>
      <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-400">{hint}</div>}
    </div>
  );

  const stats = (list: Waybill[], first: React.ReactNode) => {
    const km = drivenKm(list);
    const fuel = list.reduce((s, w) => s + (Number(w.fuelLiters) || 0), 0);
    const suspect = list.filter(kmSuspect).length;
    return (
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {first}
        {stat("Megtett út", `${num(km)} km`, suspect ? `${suspect} menetlevél km-állása hibás, az nincs benne` : "a km-óra állásokból")}
        {stat("Viteldíj", fareLabel(list), "a menetlevelek szerint")}
        {stat("Tankolás", `${num(fuel)} liter`, "a menetlevelek szerint")}
      </div>
    );
  };

  const filters = (placeholder: string) => (
    <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} className={clsx(inputClass, "pl-11")} />
      </div>
      <select value={month} onChange={(e) => setMonth(e.target.value)} className={clsx(inputClass, "lg:w-56")} aria-label="Hónap">
        <option value="all">Minden hónap</option>
        {months.map((m) => (
          <option key={m} value={m}>{fmtMonth(m)}</option>
        ))}
      </select>
      {testCount > 0 && (
        <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white bg-white/70 px-4 py-3 text-sm font-medium text-slate-600 shadow-sm">
          <input type="checkbox" checked={showTests} onChange={(e) => setShowTests(e.target.checked)} className="h-4 w-4 accent-blue-600" />
          Teszt menetlevelek is ({testCount})
        </label>
      )}
    </div>
  );

  const typeBadge = (p: Person) =>
    p.driver ? <Badge tone={p.driver.driverType === "substitute" ? "violet" : "blue"}>{p.driver.driverType === "substitute" ? "Beugrós" : "Állandós"}</Badge> : null;

  /* ---------- Egy sofőr megnyitva ---------- */
  let body: React.ReactNode;
  if (selectedId) {
    const person = selected;
    const list = (person?.list || []).filter(
      (w) =>
        !q ||
        [w.licensePlate, w.companyName, w.bookingCode, w.notes, dateOf(w), ...pickupsOf(w).map((s) => s.address), ...destinationsOf(w).map((s) => s.address)]
          .join(" ")
          .toLowerCase()
          .includes(q)
    );
    body = (
      <div>
        <button onClick={backToList} className={clsx(btnGhost, "mb-6 !px-4 !py-2.5")}>
          <ArrowLeft className="h-3.5 w-3.5" /> Vissza a sofőrökhöz
        </button>

        {!person ? (
          <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>Ez a sofőr nem található a listában.</div>
        ) : (
          <>
            <div className={clsx(card, "flex flex-wrap items-center gap-5 p-6")}>
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[1.25rem] bg-gradient-to-br from-blue-500 to-blue-700 font-mono text-lg font-bold text-white shadow-lg shadow-blue-600/30">{initialsOf(person.name)}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-3xl font-semibold tracking-tight text-slate-900">{person.name}</h2>
                  {typeBadge(person)}
                  {person.driver && !person.driver.canUseApp && <Badge tone="slate">Nincs app-hozzáférése</Badge>}
                  {data.efoDriverIds.includes(person.id) && <Badge tone="amber">EFO</Badge>}
                </div>
                <div className="mt-1.5 text-sm text-slate-500">
                  {person.list.length ? `Utolsó menetlevél: ${fmtDate(dateOf(person.list[0]))}` : "Még nem rögzített menetlevelet."}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {person.driver && (
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-600" title="Az EFO-s sofőr km-e a Teljesítésben külön soron, összesítve szerepel.">
                    <input type="checkbox" checked={data.efoDriverIds.includes(person.id)} onChange={(e) => toggleEfo(person.id, e.target.checked)} className="h-4 w-4 accent-blue-600" />
                    EFO-s sofőr
                  </label>
                )}
                {person.driver && (
                  <button onClick={() => setForm({ waybill: null, driverId: person.id })} className={btnPrimary}>
                    <Plus className="h-4 w-4" /> Új menetlevél
                  </button>
                )}
              </div>
            </div>

            <div className="mt-6">{stats(person.list, stat("Menetlevél", String(person.list.length), scopeLabel))}</div>
            {filters("Keresés ennél a sofőrnél: rendszám, cég, foglalás, cím…")}

            <div className={clsx(card, "mt-6 overflow-hidden")}>
              {list.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  {person.list.length === 0
                    ? month === "all"
                      ? "Ennek a sofőrnek még nincs menetlevele. Amint rögzít egyet a Sofőr appban, itt megjelenik."
                      : `Ebben a hónapban (${fmtMonth(month)}) nincs menetlevele.`
                    : "Nincs a keresésnek megfelelő menetlevél."}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[980px] text-sm">
                    <thead>
                      <tr className="text-left font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        <th className="px-6 py-4">Dátum</th>
                        <th className="px-3 py-4">Idő</th>
                        <th className="px-3 py-4">Rendszám</th>
                        <th className="px-3 py-4">Cég · foglalás</th>
                        <th className="px-3 py-4">Útvonal</th>
                        <th className="px-3 py-4 text-right">Km</th>
                        <th className="px-3 py-4 text-right">Utas</th>
                        <th className="px-3 py-4 text-right">Viteldíj</th>
                        <th className="px-6 py-4">Állapot</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((w) => {
                        const from = pickupsOf(w)[0]?.address || w.startLocation || w.startBaseLocation || "–";
                        const dest = destinationsOf(w);
                        const to = dest[dest.length - 1]?.address || w.endBaseLocation || "–";
                        const d = distanceOf(w);
                        return (
                          <tr key={w._id} onClick={() => setOpenId(w._id)} className={clsx("cursor-pointer border-t border-slate-100 align-top transition hover:bg-blue-50/60", freshIds.has(w._id) && "bg-[#FFD700]/15")}>
                            <td className="whitespace-nowrap px-6 py-3.5 font-medium text-slate-900">{fmtDate(dateOf(w))}</td>
                            <td className="whitespace-nowrap px-3 py-3.5 tabular-nums text-slate-600">{w.startTime || "–"}{w.endTime ? ` – ${w.endTime}` : ""}</td>
                            <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs font-bold text-slate-700">{w.licensePlate || "–"}</td>
                            <td className="px-3 py-3.5">
                              <div className="font-medium text-slate-800">{w.companyName || "–"}</div>
                              {w.bookingCode && <div className="whitespace-nowrap font-mono text-[11px] text-slate-400">#{w.bookingCode}</div>}
                            </td>
                            <td className="max-w-[320px] px-3 py-3.5 text-slate-600">
                              <div className="truncate" title={from}>{from}</div>
                              <div className="truncate text-slate-400" title={to}>→ {to}</div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3.5 text-right tabular-nums text-slate-700">{d === null ? "–" : num(d)}</td>
                            <td className="px-3 py-3.5 text-right tabular-nums text-slate-700">{w.transportedPassengers ?? 0}</td>
                            <td className="px-3 py-3.5 text-right">
                              <div className="whitespace-nowrap font-semibold tabular-nums text-slate-900">{fareOf(w)}</div>
                              <div className="text-[11px] text-slate-400">{methodsOf(w)}</div>
                            </td>
                            <td className="px-6 py-3.5">
                              <div className="flex flex-wrap gap-1.5">
                                {freshIds.has(w._id) && <Badge tone="amber" dot>Új</Badge>}
                                {w.deviationStatus === "deviation" ? <Badge tone="rose">Eltérés</Badge> : <Badge tone="emerald">Rendben</Badge>}
                                {kmSuspect(w) && <Badge tone="amber">Km elírás?</Badge>}
                                {isSplit(w) && <Badge tone="violet">Megbontott fizetés</Badge>}
                                {w.source === "finance" ? <Badge tone="blue">Pénzügy rögzítette</Badge> : w.finHistory?.length ? <Badge tone="blue">Javítva</Badge> : null}
                                {w.isTest && <Badge tone="slate">Teszt</Badge>}
                              </div>
                            </td>
                            <td className="py-3.5 pr-5">
                              <button onClick={(e) => { e.stopPropagation(); setForm({ waybill: w }); }} title="Javítás" aria-label="Menetlevél javítása" className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-blue-600 hover:text-white">
                                <Pencil className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {list.length > 0 && <p className="mt-3 text-xs text-slate-400">Egy sorra kattintva megnyílik a teljes menetlevél; a ceruzával javítható.</p>}
          </>
        )}
      </div>
    );
  } else {
    /* ---------- Sofőrök listája ---------- */
    const shown = people.filter((p) => !q || p.name.toLowerCase().includes(q));
    const withAny = shown.filter((p) => p.list.length > 0);
    const without = shown.filter((p) => p.list.length === 0);
    const personCard = (p: Person) => {
      const km = drivenKm(p.list);
      const hasFresh = p.list.some((w) => freshIds.has(w._id));
      const empty = p.list.length === 0;
      return (
        <button
          key={p.id}
          onClick={() => openPerson(p.id)}
          className={clsx(
            "group flex flex-col rounded-[2rem] border bg-white/70 p-6 text-left shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:bg-white hover:shadow-[0_30px_60px_-15px_rgba(37,99,235,0.18)]",
            hasFresh ? "border-[#FFD700]" : "border-white"
          )}
        >
          <div className="flex w-full items-center gap-4">
            <span className={clsx("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl font-mono text-sm font-bold", empty ? "bg-slate-100 text-slate-400" : "bg-gradient-to-br from-blue-500 to-blue-700 text-white shadow-md shadow-blue-600/30")}>{initialsOf(p.name)}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-semibold tracking-tight text-slate-900">{p.name}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {typeBadge(p)}
                {hasFresh && <Badge tone="amber" dot>Új</Badge>}
              </div>
            </div>
            <ChevronRight className="h-5 w-5 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-blue-600" />
          </div>
          {empty ? (
            <div className="mt-5 text-sm text-slate-400">Még nincs menetlevele{month === "all" ? "" : " ebben a hónapban"}.</div>
          ) : (
            <>
              <div className="mt-5 grid w-full grid-cols-3 gap-3 border-t border-slate-100 pt-4">
                <div>
                  <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-slate-400">Menetlevél</div>
                  <div className="mt-0.5 text-xl font-semibold tabular-nums text-slate-900">{p.list.length}</div>
                </div>
                <div>
                  <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-slate-400">Megtett út</div>
                  <div className="mt-0.5 text-xl font-semibold tabular-nums text-slate-900">{num(km)} km</div>
                </div>
                <div>
                  <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-slate-400">Utolsó</div>
                  <div className="mt-1.5 whitespace-nowrap text-sm font-semibold tabular-nums text-slate-900">{fmtDateShort(dateOf(p.list[0]))}</div>
                </div>
              </div>
              <div className="mt-3 text-sm text-slate-500">Viteldíj: <span className="font-semibold text-slate-800">{fareLabel(p.list)}</span></div>
            </>
          )}
        </button>
      );
    };
    body = (
      <div>
        {stats(inScope, stat("Menetlevél", String(inScope.length), `${scopeLabel} · ${people.filter((p) => p.list.length).length} sofőrtől`))}
        {filters("Sofőr keresése név szerint…")}

        <div className="mb-4 mt-10 flex items-center gap-4">
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">Sofőrök</h2>
          <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-400">{shown.length} fő · kattints egy névre a menetleveleihez</span>
          <span className="h-px flex-1 bg-gradient-to-r from-slate-200 to-transparent" />
        </div>
        {shown.length === 0 ? (
          <div className={clsx(card, "p-10 text-center text-sm text-slate-500")}>Nincs ilyen nevű sofőr.</div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{[...withAny, ...without].map(personCard)}</div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-700">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Élő
        </span>
        <span className="text-xs text-slate-500">
          Utoljára frissítve: {new Date(updatedAt || data.generatedAt).toLocaleTimeString("hu-HU", { timeZone: "Europe/Budapest" })} · {REFRESH_MS / 1000} másodpercenként magától frissül
        </span>
        <button onClick={reload} disabled={refreshing} className={clsx(btnGhost, "ml-auto !px-4 !py-2.5")}>
          <RefreshCw className={clsx("h-3.5 w-3.5", refreshing && "animate-spin")} /> Frissítés
        </button>
      </div>

      {error && <div className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-medium text-rose-700">{error}</div>}
      {notice && (
        <div className="mb-5 flex items-center justify-between gap-4 rounded-2xl border border-[#FFD700]/60 bg-[#FFD700]/15 px-5 py-3 text-sm font-semibold text-amber-900">
          <span>{notice}</span>
          <button onClick={() => { setNotice(""); setFreshIds(new Set()); }} className="font-mono text-[10px] font-bold uppercase tracking-widest text-amber-800 hover:underline">
            Rendben
          </button>
        </div>
      )}

      {flash && <div className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm font-semibold text-emerald-800">{flash}</div>}

      <div className="mb-8 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-2xl border border-white bg-white/70 p-1 shadow-sm backdrop-blur">
          {([["people", "Sofőrök"], ["jaratlap", "Havi járatlap"], ["teljesites", "Teljesítés"], ["kimutatas", "Kimutatás"], ["ellenorzes", "Ellenőrzés"]] as const).map(([key, label]) => (
            <button key={key} onClick={() => setView(key)} className={clsx("inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-mono text-[11px] font-bold uppercase tracking-widest transition", view === key ? "bg-blue-600 text-white shadow-md shadow-blue-600/30" : "text-slate-500 hover:text-blue-700")}>
              {label}
              {key === "ellenorzes" && checks.length > 0 && (
                <span className={clsx("rounded-full px-1.5 py-0.5 text-[10px] leading-none", view === key ? "bg-white/25 text-white" : errorCount ? "bg-rose-100 text-rose-700" : "bg-[#FFD700]/40 text-amber-900")} title={`${activeMonth}: ${errorCount} javítandó, ${checks.length - errorCount} ellenőrizendő`}>
                  {checks.length}
                </span>
              )}
            </button>
          ))}
        </div>
        {view !== "people" && (
          <>
            <select value={activeMonth} onChange={(e) => setReportMonth(e.target.value)} className={clsx(inputClass, "!w-52")} aria-label="Hónap">
              {reportMonths.map((m) => (
                <option key={m} value={m}>{fmtMonth(m)}</option>
              ))}
            </select>
            <label className="flex items-center gap-2 rounded-2xl border border-white bg-white/70 px-4 py-2 text-sm text-slate-600 shadow-sm" title="Az EUR-ban fizetett viteldíj ezen az árfolyamon számít a bevételbe.">
              1 EUR =
              <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right font-semibold tabular-nums text-slate-900 outline-none focus:border-blue-500" aria-label="EUR árfolyam" />
              Ft
            </label>
            {testCount > 0 && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white bg-white/70 px-4 py-3 text-sm font-medium text-slate-600 shadow-sm">
                <input type="checkbox" checked={showTests} onChange={(e) => setShowTests(e.target.checked)} className="h-4 w-4 accent-blue-600" />
                Teszt is
              </label>
            )}
            <a href={`/api/waybills/export?type=full&month=${activeMonth}&rate=${eurRate}${showTests ? "&tests=1" : ""}`} className={btnGhost} title="Egy Excel fájlban a Járatlap, a Teljesítés, a Kimutatás és az Ellenőrző lista">
              <Download className="h-4 w-4" /> Teljes havi Excel
            </a>
          </>
        )}
        <button onClick={() => setForm({ waybill: null, driverId: view === "people" ? selectedId || undefined : undefined })} className={clsx(btnPrimary, "ml-auto")}>
          <Plus className="h-4 w-4" /> Új menetlevél
        </button>
      </div>

      {view === "people" && body}
      {view === "jaratlap" && <JaratlapView data={data} month={activeMonth} rate={eurRate} tests={showTests} onEdit={(w) => setForm({ waybill: w })} />}
      {view === "teljesites" && <TeljesitesView data={data} month={activeMonth} rate={eurRate} tests={showTests} onChanged={reload} />}
      {view === "kimutatas" && <BreakdownView data={data} month={activeMonth} rate={eurRate} tests={showTests} />}
      {view === "ellenorzes" && <ChecksView data={data} checks={checks} month={activeMonth} onEdit={(w) => setForm({ waybill: w })} />}

      {opened && !form && <WaybillModal w={opened} onClose={() => setOpenId(null)} onEdit={() => setForm({ waybill: opened })} onCopy={() => setForm({ waybill: null, template: opened })} />}
      {form && <WaybillForm waybill={form.waybill} template={form.template} companies={companies} lastKm={lastKm} defaultDriverId={form.driverId} drivers={data.drivers} vehicles={data.vehicles} onClose={() => setForm(null)} onSaved={saved} />}
    </div>
  );
}

function WaybillModal({ w, onClose, onEdit, onCopy }: { w: Waybill; onClose: () => void; onEdit: () => void; onCopy: () => void }) {
  const d = distanceOf(w);
  const p = paymentsOf(w);
  const pax = paxKmOf(w);
  const stopLine = (s: Stop) => [s.time, s.address, s.km ? `${num(s.km)} km` : ""].filter(Boolean).join(" · ");
  const pickups = pickupsOf(w).map(stopLine).join("\n") || "–";
  const destinations = destinationsOf(w).map(stopLine).join("\n") || w.endBaseLocation || "–";
  const gross = p.cashGross + p.cardGross + p.transferGross;
  const money = (v: number) => (v ? `${fmtMoney(v)} (nettó ${fmtMoney(Math.round(v / VAT))})` : "–");
  const sections: { title: string; rows: [string, string][] }[] = [
    {
      title: "Út",
      rows: [
        ["Cég neve (akit vittek)", w.companyName || "–"],
        ["Foglalás", w.bookingCode ? `#${w.bookingCode}` : "–"],
        ["Rendszám", w.licensePlate || "–"],
        ["Belföld / külföld", scopeOf(w) === "foreign" ? "Külföld" : "Belföld"],
        ["Indulás", [fmtDate(dateOf(w)), w.startTime].filter(Boolean).join(" · ")],
        ["Indulás helye", w.startLocation || w.startBaseLocation || "–"],
        ["Felvételi címek", pickups],
        ["Célállomások", destinations],
        ["Érkezés időpontja", w.endTime || "–"],
        ["Eltérés", w.deviationStatus === "deviation" ? "Eltérés" : "Nincs"],
      ],
    },
    {
      title: "Km és utasok",
      rows: [
        ["Indulási km-óra állás", w.startKm ? `${num(w.startKm)} km` : "–"],
        ["Érkezési km-óra állás", w.endKm ? `${num(w.endKm)} km` : "–"],
        ["Megtett távolság", d !== null ? `${num(d)} km` : kmSuspect(w) ? "Nem számolható – a két km-óra állás ellentmond egymásnak (valószínűleg elírás)" : "–"],
        ["Utas km", pax === null ? "–" : `${num(pax)} km`],
        ["Szállított utasok", String(w.transportedPassengers ?? 0)],
        ["Szállított csomagok", String(w.transportedPackages ?? 0)],
      ],
    },
    {
      title: "Fizetés",
      rows: [
        ["Készpénz", money(p.cashGross)],
        ["Bankkártya", money(p.cardGross)],
        ["Utalás", money(p.transferGross)],
        ["Külföldi viteldíj", p.eurFee ? fmtMoney(p.eurFee, "EUR") : p.unbooked ? `${fmtMoney(p.unbooked.amount, p.unbooked.currency)} – kézzel könyvelendő` : "–"],
        ["Viteldíj összesen", gross ? `${fmtMoney(gross)} bruttó · ${fmtMoney(Math.round(gross / VAT))} nettó` : "–"],
        ["Elektronikus számla", w.electronicInvoice === "no" ? "Nem" : "Igen"],
        ...(p.fromFinance ? [] : ([["A sofőr így rögzítette", `${fmtMoney(Number(w.fareAmount) || 0, w.currency === "HUF" ? "Ft" : w.currency)} · ${w.farePaymentMethod || "–"}`]] as [string, string][])),
      ],
    },
    {
      title: "Tankolás, kártyák, megjegyzés",
      rows: [
        ["Tankolt üzemanyag", `${num(Number(w.fuelLiters) || 0)} liter${w.fin?.fuelCost ? ` · ${fmtMoney(w.fin.fuelCost)}` : ""}`],
        ["Parkolókártya egyenleg", fmtMoney(Number(w.parkingCardBalance) || 0)],
        ["Mosókártya egyenleg", fmtMoney(Number(w.washCardBalance) || 0)],
        ["AdBlue", w.adBlue || "–"],
        ["Megjegyzés", w.notes || "–"],
      ],
    },
  ];
  const history = [...(w.finHistory || [])].reverse();
  return (
    <Modal title={`Menetlevél · ${w.driverName}`} subtitle={`${w.source === "finance" ? "A pénzügy rögzítette" : "A sofőr rögzítette"}: ${fmtStamp(w.createdAt)}`} onClose={onClose}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          {w.isTest && <Badge tone="slate">Teszt menetlevél</Badge>}
          {isSplit(w) && <Badge tone="violet">Megbontott fizetés</Badge>}
          <button onClick={onCopy} className={clsx(btnGhost, "ml-auto !py-2.5")} title="Új menetlevél ennek a másolataként">
            <Copy className="h-4 w-4" /> Másolás
          </button>
          <button onClick={onEdit} className={clsx(btnPrimary, "!py-2.5")}>
            <Pencil className="h-4 w-4" /> Javítás
          </button>
        </div>
        {sections.map((s) => (
          <div key={s.title}>
            <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600">{s.title}</div>
            <dl className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-white">
              {s.rows.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[42%_1fr] gap-3 px-4 py-2.5 text-sm">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="whitespace-pre-line break-words font-medium text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        {history.length > 0 && (
          <div>
            <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-widest text-blue-600">Előzmények</div>
            <div className="space-y-2">
              {history.map((h, i) => (
                <div key={i} className="rounded-2xl border border-slate-100 bg-white px-4 py-3 text-sm">
                  <div className="font-semibold text-slate-900">{h.action === "created" ? "Rögzítette" : "Javította"}: {h.byName || h.by} <span className="font-normal text-slate-400">· {fmtStamp(h.at)}</span></div>
                  {h.changes.map((c, j) => (
                    <div key={j} className="mt-1 break-words text-xs text-slate-600">
                      <span className="font-semibold text-slate-700">{c.label}:</span> <span className="text-slate-400 line-through">{c.from}</span> → {c.to}
                    </div>
                  ))}
                  {h.action === "edited" && h.changes.length === 0 && <div className="mt-1 text-xs text-slate-400">Nem változott adat.</div>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
