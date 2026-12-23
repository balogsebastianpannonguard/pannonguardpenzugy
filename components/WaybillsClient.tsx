"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ArrowLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { Badge, btnGhost, fmtMoney, inputClass, Modal } from "./ui";

interface Stop {
  address: string;
  time?: string;
  km?: number;
}

interface Waybill {
  _id: string;
  driverId: string;
  driverName: string;
  entryDateTime?: string;
  startDate?: string;
  deviationStatus?: string;
  licensePlate?: string;
  startLocation?: string;
  startBaseLocation?: string;
  startTime?: string;
  startKm?: number;
  pickupStops?: Stop[];
  destinationStops?: Stop[];
  pickupAddresses?: string[];
  destinationAddresses?: string[];
  endBaseLocation?: string;
  endTime?: string;
  endKm?: number;
  transportedPassengers?: number;
  transportedPackages?: number;
  fareAmount?: number;
  farePaymentMethod?: string;
  electronicInvoice?: string;
  fuelLiters?: number;
  parkingCardBalance?: number;
  washCardBalance?: number;
  adBlue?: string;
  notes?: string;
  companyName?: string;
  bookingCode?: string;
  createdAt?: number;
  updatedAt?: number;
  currency: string;
  isTest: boolean;
}

interface Driver {
  id: string;
  name: string;
  driverType: "permanent" | "substitute";
  /** Be tud lépni a Sofőr appba, tehát tud menetlevelet rögzíteni. */
  canUseApp: boolean;
}

/** Egy sofőr a hozzá tartozó (szűrt) menetlevelekkel, a legfrissebbel elöl. */
interface Person {
  id: string;
  name: string;
  driver?: Driver;
  list: Waybill[];
}

const card = "rounded-[2rem] border border-white bg-white/70 shadow-[0_8px_30px_rgb(0,0,0,0.04)] backdrop-blur-xl";
const initialsOf = (name: string) => name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();

interface Payload {
  waybills: Waybill[];
  drivers: Driver[];
  generatedAt: number;
}

/** Ilyen gyakran kérdezzük le újra a menetleveleket, amíg a lap látszik. */
const REFRESH_MS = 15_000;

const num = (n: number) => n.toLocaleString("hu-HU", { maximumFractionDigits: 1 });
const unitOf = (currency: string) => (currency === "HUF" ? "Ft" : currency);
const dateOf = (w: Waybill) => w.startDate || (w.entryDateTime || "").slice(0, 10);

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

/** Egy menetlevélen ennél több km már biztosan elírás a km-óra állásban. */
const MAX_PLAUSIBLE_KM = 3000;

/** Megtett km – csak ha mindkét óraállás megvan és nem ellentmondásos. */
function distanceOf(w: Waybill): number | null {
  const a = Number(w.startKm) || 0;
  const b = Number(w.endKm) || 0;
  return a > 0 && b >= a && b - a <= MAX_PLAUSIBLE_KM ? b - a : null;
}

/** Mindkét óraállás meg van adva, de ellentmondanak egymásnak (elírás) – a pénzügynek érdemes ránézni. */
function kmSuspect(w: Waybill): boolean {
  const a = Number(w.startKm) || 0;
  const b = Number(w.endKm) || 0;
  return a > 0 && b > 0 && (b < a || b - a > MAX_PLAUSIBLE_KM);
}

const pickupsOf = (w: Waybill): Stop[] =>
  w.pickupStops?.length ? w.pickupStops : (w.pickupAddresses || []).filter(Boolean).map((address) => ({ address }));
const destinationsOf = (w: Waybill): Stop[] =>
  w.destinationStops?.length
    ? w.destinationStops
    : (w.destinationAddresses || []).filter(Boolean).map((address) => ({ address }));

function fareTotals(list: Waybill[]) {
  const sums = new Map<string, number>();
  for (const w of list) {
    const amount = Number(w.fareAmount) || 0;
    if (amount) sums.set(w.currency, (sums.get(w.currency) || 0) + amount);
  }
  return [...sums.entries()].sort(([a], [b]) => (a === "HUF" ? -1 : b === "HUF" ? 1 : a.localeCompare(b)));
}

const fareLabel = (list: Waybill[]) =>
  fareTotals(list)
    .map(([currency, sum]) => fmtMoney(sum, unitOf(currency)))
    .join(" + ") || "–";

export default function WaybillsClient() {
  const [data, setData] = useState<Payload | null>(null);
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
  const knownIds = useRef<Set<string> | null>(null);

  const reload = useCallback(() => {
    setRefreshing(true);
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/waybills", { cache: "no-store" })
      .then(async (res) => {
        const j = await res.json();
        if (cancelled) return;
        if (!res.ok) return setError(j.error || "Nem sikerült betölteni a menetleveleket.");
        const payload = j as Payload;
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

  const testCount = useMemo(() => (data?.waybills || []).filter((w) => w.isTest).length, [data]);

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
    const km = list.reduce((s, w) => s + (distanceOf(w) || 0), 0);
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
                </div>
                <div className="mt-1.5 text-sm text-slate-500">
                  {person.list.length ? `Utolsó menetlevél: ${fmtDate(dateOf(person.list[0]))}` : "Még nem rögzített menetlevelet."}
                </div>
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
                  <table className="w-full min-w-[920px] text-sm">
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
                            <td className="whitespace-nowrap px-3 py-3.5 text-right">
                              <div className="font-semibold tabular-nums text-slate-900">{fmtMoney(Number(w.fareAmount) || 0, unitOf(w.currency))}</div>
                              <div className="text-[11px] text-slate-400">{w.farePaymentMethod || "–"}</div>
                            </td>
                            <td className="px-6 py-3.5">
                              <div className="flex flex-wrap gap-1.5">
                                {freshIds.has(w._id) && <Badge tone="amber" dot>Új</Badge>}
                                {w.deviationStatus === "deviation" ? <Badge tone="rose">Eltérés</Badge> : <Badge tone="emerald">Rendben</Badge>}
                                {kmSuspect(w) && <Badge tone="amber">Km elírás?</Badge>}
                                {w.isTest && <Badge tone="slate">Teszt</Badge>}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            {list.length > 0 && <p className="mt-3 text-xs text-slate-400">Egy sorra kattintva megnyílik a teljes menetlevél.</p>}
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
      const km = p.list.reduce((s, w) => s + (distanceOf(w) || 0), 0);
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
          Utoljára frissítve: {new Date(data.generatedAt).toLocaleTimeString("hu-HU", { timeZone: "Europe/Budapest" })} · {REFRESH_MS / 1000} másodpercenként magától frissül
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

      {body}

      {opened && <WaybillModal w={opened} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function WaybillModal({ w, onClose }: { w: Waybill; onClose: () => void }) {
  const d = distanceOf(w);
  const stopLine = (s: Stop) => [s.time, s.address, s.km ? `${num(s.km)} km` : ""].filter(Boolean).join(" · ");
  const pickups = pickupsOf(w).map(stopLine).join("\n") || "–";
  const destinations = destinationsOf(w).map(stopLine).join("\n") || w.endBaseLocation || "–";
  const unit = unitOf(w.currency);
  const sections: { title: string; rows: [string, string][] }[] = [
    {
      title: "Út",
      rows: [
        ["Cég neve (akit vittek)", w.companyName || "–"],
        ["Foglalás", w.bookingCode ? `#${w.bookingCode}` : "–"],
        ["Rendszám", w.licensePlate || "–"],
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
        ["Szállított utasok", String(w.transportedPassengers ?? 0)],
        ["Szállított csomagok", String(w.transportedPackages ?? 0)],
      ],
    },
    {
      title: "Pénzügy",
      rows: [
        ["Viteldíj", fmtMoney(Number(w.fareAmount) || 0, unit)],
        ["Fizetési mód", w.farePaymentMethod || "–"],
        ["Elektronikus számla", w.electronicInvoice === "no" ? "Nem" : "Igen"],
        ["Tankolt üzemanyag", `${num(Number(w.fuelLiters) || 0)} liter`],
        ["Parkolókártya egyenleg", fmtMoney(Number(w.parkingCardBalance) || 0)],
        ["Mosókártya egyenleg", fmtMoney(Number(w.washCardBalance) || 0)],
        ["AdBlue", w.adBlue || "–"],
        ["Megjegyzés", w.notes || "–"],
      ],
    },
  ];
  return (
    <Modal title={`Menetlevél · ${w.driverName}`} subtitle={`Rögzítve: ${fmtStamp(w.createdAt)}${w.updatedAt && w.createdAt && w.updatedAt - w.createdAt > 60_000 ? ` · módosítva: ${fmtStamp(w.updatedAt)}` : ""}`} onClose={onClose}>
      <div className="space-y-6">
        {w.isTest && <Badge tone="slate">Teszt menetlevél – az összesítésekben csak akkor számít, ha a teszteket bekapcsolod</Badge>}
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
      </div>
    </Modal>
  );
}
