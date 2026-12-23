/**
 * Menetlevelek – közös típusok és számolás (kliens és szerver is ezt használja).
 *
 * A menetlevél a Sofőr app `driver_waybills` kollekciójában él. A sofőr a mentés után már nem
 * módosíthatja (a Sofőr appban lezárt), ezért a javítás, a fizetés megbontása és az új menetlevél
 * rögzítése a pénzügy dolga. A pénzügyi adatok a dokumentum `fin` mezőjében vannak.
 *
 * A havi Járatlap és a Teljesítés ugyanazokkal a képletekkel számol, mint a pénzügy eddigi Excel
 * táblája (JELENTÉS / Teljesítés): nettó = bruttó / 1,27; viteldíj/km = nettó viteldíj / megtett km;
 * az EUR-ban fizetett viteldíj rögzített árfolyamon (alapból 365 Ft) számít a bevételbe.
 */

export const VAT = 1.27;
export const DEFAULT_EUR_RATE = 365;
/** Egy menetlevélen ennél több km már biztosan elírás a km-óra állásban. */
export const MAX_PLAUSIBLE_KM = 3000;

export interface Stop {
  address: string;
  time?: string;
  km?: number;
}

/** A pénzügy által rögzített / javított adatok. */
export interface WaybillFin {
  scope?: "domestic" | "foreign";
  /** Bruttó Ft, fizetési módonként – így egy út több módra is megbontható. */
  cashGross?: number;
  cardGross?: number;
  transferGross?: number;
  /** Külföldi viteldíj EUR-ban. */
  eurFee?: number;
  /** Utas km kézi felülírása (alapból a megállók km-állásaiból számoljuk). */
  paxKm?: number | null;
  transferTime?: string;
  updatedAt?: number;
  updatedBy?: string;
  updatedByName?: string;
}

export interface WaybillChange {
  label: string;
  from: string;
  to: string;
}

export interface WaybillHistoryEntry {
  at: number;
  by: string;
  byName: string;
  action: "created" | "edited";
  changes: WaybillChange[];
}

export interface Waybill {
  _id: string;
  driverId: string;
  driverName: string;
  driverEmail?: string;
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
  bookingId?: string;
  bookingCode?: string;
  createdAt?: number;
  updatedAt?: number;
  /** "finance" = a pénzügy rögzítette; különben a sofőr a Sofőr appban. */
  source?: string;
  fin?: WaybillFin;
  finHistory?: WaybillHistoryEntry[];
  /** A szerver számolja: a viteldíj pénzneme és hogy teszt-e. */
  currency: string;
  isTest: boolean;
}

export interface Driver {
  id: string;
  name: string;
  driverType: "permanent" | "substitute";
  /** Be tud lépni a Sofőr appba, tehát tud menetlevelet rögzíteni. */
  canUseApp: boolean;
}

export interface Vehicle {
  plates: string;
  type: string;
}

export interface FuelRecord {
  date: string;
  plates: string;
  liters: number;
  amount: number;
}

/** A Teljesítés jármű-sorainak kézi felülírása egy hónapra. */
export interface VehicleOverride {
  month: string;
  plateKey: string;
  openKm?: number | null;
  closeKm?: number | null;
  liters?: number | null;
  fuelCost?: number | null;
}

export interface WaybillPayload {
  waybills: Waybill[];
  drivers: Driver[];
  vehicles: Vehicle[];
  fuelRecords: FuelRecord[];
  vehicleOverrides: VehicleOverride[];
  /** EFO-s (egyszerűsített foglalkoztatású) sofőrök azonosítói – a Teljesítésben külön soron összesítve. */
  efoDriverIds: string[];
  generatedAt: number;
}

export const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/** Rendszám összehasonlításhoz: "AO DM-004", "AODM-004" és "aodm004" ugyanaz az autó. */
export const plateKey = (p: unknown) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export const dateOf = (w: Waybill) => w.startDate || (w.entryDateTime || "").slice(0, 10);
export const monthOf = (w: Waybill) => dateOf(w).slice(0, 7);

export const pickupsOf = (w: Waybill): Stop[] =>
  w.pickupStops?.length ? w.pickupStops : (w.pickupAddresses || []).filter(Boolean).map((address) => ({ address }));
export const destinationsOf = (w: Waybill): Stop[] =>
  w.destinationStops?.length
    ? w.destinationStops
    : (w.destinationAddresses || []).filter(Boolean).map((address) => ({ address }));

/** Megtett km – csak ha mindkét óraállás megvan és nem ellentmondásos. */
export function distanceOf(w: Waybill): number | null {
  const a = n(w.startKm);
  const b = n(w.endKm);
  return a > 0 && b >= a && b - a <= MAX_PLAUSIBLE_KM ? b - a : null;
}

/** Mindkét óraállás meg van adva, de ellentmondanak egymásnak (elírás). */
export function kmSuspect(w: Waybill): boolean {
  const a = n(w.startKm);
  const b = n(w.endKm);
  return a > 0 && b > 0 && (b < a || b - a > MAX_PLAUSIBLE_KM);
}

/** Utas km a megállók km-állásaiból: az első felvételtől az utolsó célállomásig. */
export function computedPaxKm(w: Waybill): number | null {
  const from = pickupsOf(w).map((s) => n(s.km)).find((k) => k > 0);
  const to = [...destinationsOf(w)].reverse().map((s) => n(s.km)).find((k) => k > 0);
  if (!from || !to) return null;
  const d = to - from;
  return d >= 0 && d <= MAX_PLAUSIBLE_KM ? d : null;
}

export function paxKmOf(w: Waybill): number | null {
  const manual = w.fin?.paxKm;
  return manual !== null && manual !== undefined ? n(manual) : computedPaxKm(w);
}

export interface Payments {
  cashGross: number;
  cardGross: number;
  transferGross: number;
  eurFee: number;
  /** Olyan pénznem (pl. RON), amelynek a Járatlapon nincs oszlopa – kézzel kell könyvelni. */
  unbooked: { amount: number; currency: string } | null;
  /** Igaz, ha a pénzügy már megadta a bontást; különben a sofőr által beírt egy összegből származik. */
  fromFinance: boolean;
}

/**
 * Fizetés fizetési módonként. Ha a pénzügy megadta (fin), az érvényes; különben a sofőr által
 * rögzített viteldíjból és fizetési módból ("Készpénz - HUF", "Bankkártya", "Utalás - EUR"…).
 */
export function paymentsOf(w: Waybill): Payments {
  const f = w.fin;
  if (f && [f.cashGross, f.cardGross, f.transferGross, f.eurFee].some((v) => v !== undefined && v !== null)) {
    return { cashGross: n(f.cashGross), cardGross: n(f.cardGross), transferGross: n(f.transferGross), eurFee: n(f.eurFee), unbooked: null, fromFinance: true };
  }
  const amount = n(w.fareAmount);
  const method = String(w.farePaymentMethod || "").toLowerCase();
  const out: Payments = { cashGross: 0, cardGross: 0, transferGross: 0, eurFee: 0, unbooked: null, fromFinance: false };
  if (!amount) return out;
  if (w.currency === "EUR") out.eurFee = amount;
  else if (w.currency !== "HUF") out.unbooked = { amount, currency: w.currency };
  else if (method.includes("készpénz")) out.cashGross = amount;
  else if (method.includes("kártya")) out.cardGross = amount;
  else out.transferGross = amount;
  return out;
}

export const scopeOf = (w: Waybill): "domestic" | "foreign" => w.fin?.scope || (w.currency !== "HUF" ? "foreign" : "domestic");

const TIME_RE = /^(\d{1,2}):(\d{2})/;
export function minutesOf(t: unknown): number | null {
  const m = TIME_RE.exec(String(t || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
}

/** Készenlét/vezetés ideje percben (éjfélen átnyúló útnál is). */
export function durationOf(w: Waybill): number | null {
  const a = minutesOf(w.startTime);
  const b = minutesOf(w.endTime);
  if (a === null || b === null) return null;
  return b >= a ? b - a : b + 1440 - a;
}

/** A havi Járatlap egy sora – ugyanazok az oszlopok, mint a pénzügy Excel táblájában. */
export interface JaratlapRow {
  w: Waybill;
  date: string;
  from: string;
  stops: string;
  to: string;
  scope: "domestic" | "foreign";
  startTime: string;
  endTime: string;
  startKm: number | null;
  endKm: number | null;
  km: number | null;
  paxKm: number | null;
  eurFee: number;
  cashNet: number;
  cashGross: number;
  cardNet: number;
  cardGross: number;
  transferNet: number;
  transferGross: number;
  fareNet: number;
  fareGross: number;
  ratePerKm: number | null;
  passengers: number;
  duration: number | null;
  transferTime: string;
  driver: string;
  plate: string;
  company: string;
  suspect: boolean;
  unbooked: Payments["unbooked"];
}

export function rowOf(w: Waybill, driverName?: string): JaratlapRow {
  const p = paymentsOf(w);
  const pickups = pickupsOf(w);
  const dests = destinationsOf(w);
  const km = distanceOf(w);
  const fareNet = (p.cashGross + p.cardGross + p.transferGross) / VAT;
  // Indulási hely = az első felvételi cím; célállomás = az utolsó célállomás; ami közte van, köztes megálló.
  const from = pickups[0]?.address || w.startLocation || w.startBaseLocation || "";
  const to = dests[dests.length - 1]?.address || w.endBaseLocation || "";
  const between = [...pickups.slice(1), ...dests.slice(0, -1)].map((s) => s.address).filter(Boolean);
  return {
    w,
    date: dateOf(w),
    from,
    stops: between.join("; "),
    to,
    scope: scopeOf(w),
    startTime: w.startTime || "",
    endTime: w.endTime || "",
    startKm: n(w.startKm) || null,
    endKm: n(w.endKm) || null,
    km,
    paxKm: paxKmOf(w),
    eurFee: p.eurFee,
    cashNet: p.cashGross / VAT,
    cashGross: p.cashGross,
    cardNet: p.cardGross / VAT,
    cardGross: p.cardGross,
    transferNet: p.transferGross / VAT,
    transferGross: p.transferGross,
    fareNet,
    fareGross: p.cashGross + p.cardGross + p.transferGross,
    ratePerKm: km ? fareNet / km : null,
    passengers: n(w.transportedPassengers),
    duration: durationOf(w),
    transferTime: w.fin?.transferTime || "",
    driver: driverName || w.driverName || "",
    plate: w.licensePlate || "",
    company: w.companyName || "",
    suspect: kmSuspect(w),
    unbooked: p.unbooked,
  };
}

export interface FinanceSummary {
  card: number;
  transfer: number;
  cash: number;
  eur: number;
  eurHuf: number;
  total: number;
}

export function financeSummary(rows: JaratlapRow[], eurRate: number): FinanceSummary {
  const card = rows.reduce((s, r) => s + r.cardGross, 0);
  const transfer = rows.reduce((s, r) => s + r.transferGross, 0);
  const cash = rows.reduce((s, r) => s + r.cashGross, 0);
  const eur = rows.reduce((s, r) => s + r.eurFee, 0);
  const eurHuf = Math.round(eur * eurRate);
  return { card, transfer, cash, eur, eurHuf, total: card + transfer + cash + eurHuf };
}

/** Egy hónap menetlevelei időrendben (teszt menetlevelek nélkül, hacsak nem kérjük). */
export function monthWaybills(data: WaybillPayload, month: string, includeTests = false): Waybill[] {
  return data.waybills
    .filter((w) => monthOf(w) === month && (includeTests || !w.isTest))
    .sort((a, b) => (dateOf(a) + (a.startTime || "")).localeCompare(dateOf(b) + (b.startTime || "")) || n(a.createdAt) - n(b.createdAt));
}

export function jaratlapRows(data: WaybillPayload, month: string, includeTests = false): JaratlapRow[] {
  const names = new Map(data.drivers.map((d) => [d.id, d.name]));
  return monthWaybills(data, month, includeTests).map((w) => rowOf(w, names.get(w.driverId)));
}

export interface VehicleRow {
  plate: string;
  plateKey: string;
  /** null = nincs adat. */
  openKm: number | null;
  closeKm: number | null;
  km: number | null;
  liters: number | null;
  fuelCost: number | null;
  consumption: number | null;
  /** Melyik értéket írta felül kézzel a pénzügy. */
  overridden: { openKm: boolean; closeKm: boolean; liters: boolean; fuelCost: boolean };
  waybillCount: number;
}

export interface Teljesites {
  month: string;
  vehicles: VehicleRow[];
  totalLiters: number;
  totalFuelCost: number;
  drivers: { id: string; name: string; km: number }[];
  driversKm: number;
  efoKm: number;
  efoNames: string[];
  finance: FinanceSummary;
  suspectCount: number;
}

export function buildTeljesites(data: WaybillPayload, month: string, eurRate: number, includeTests = false): Teljesites {
  const list = monthWaybills(data, month, includeTests);
  const names = new Map(data.drivers.map((d) => [d.id, d.name]));
  const efo = new Set(data.efoDriverIds);

  // Járművek: a flotta minden autója + ami a hónap menetlevelein még szerepel.
  const plates = new Map<string, string>();
  for (const v of data.vehicles) if (plateKey(v.plates)) plates.set(plateKey(v.plates), v.plates);
  for (const w of list) {
    const k = plateKey(w.licensePlate);
    if (k && !plates.has(k)) plates.set(k, String(w.licensePlate));
  }
  const overrides = new Map(data.vehicleOverrides.filter((o) => o.month === month).map((o) => [o.plateKey, o]));
  const set = (v: number | null | undefined) => v !== null && v !== undefined;

  const vehicles: VehicleRow[] = [...plates.entries()]
    .map(([key, plate]) => {
      const mine = list.filter((w) => plateKey(w.licensePlate) === key);
      // Nyitó = a hónap legkisebb induló km-állása, záró = a legnagyobb érkező; az elírt (ellentmondó) lapok kimaradnak.
      const ok = mine.filter((w) => !kmSuspect(w));
      const starts = ok.map((w) => n(w.startKm)).filter((k) => k > 0);
      const ends = ok.map((w) => n(w.endKm)).filter((k) => k > 0);
      const fuel = data.fuelRecords.filter((f) => f.date.slice(0, 7) === month && plateKey(f.plates) === key);
      const o = overrides.get(key);
      const openKm = set(o?.openKm) ? n(o?.openKm) : starts.length ? Math.min(...starts) : null;
      const closeKm = set(o?.closeKm) ? n(o?.closeKm) : ends.length ? Math.max(...ends) : null;
      // Tankolás: ha van rögzített tankolás az Üzemanyag modulban, az számít; különben a menetlevelekre írt liter.
      const liters = set(o?.liters) ? n(o?.liters) : fuel.length ? fuel.reduce((s, f) => s + n(f.liters), 0) : mine.length ? mine.reduce((s, w) => s + n(w.fuelLiters), 0) : null;
      const fuelCost = set(o?.fuelCost) ? n(o?.fuelCost) : fuel.length ? fuel.reduce((s, f) => s + n(f.amount), 0) : null;
      const km = openKm !== null && closeKm !== null && closeKm >= openKm ? closeKm - openKm : null;
      return {
        plate,
        plateKey: key,
        openKm,
        closeKm,
        km,
        liters,
        fuelCost,
        consumption: km && liters ? (liters / km) * 100 : null,
        overridden: { openKm: set(o?.openKm), closeKm: set(o?.closeKm), liters: set(o?.liters), fuelCost: set(o?.fuelCost) },
        waybillCount: mine.length,
      };
    })
    .sort((a, b) => a.plate.localeCompare(b.plate, "hu"));

  const kmByDriver = new Map<string, number>();
  for (const w of list) kmByDriver.set(w.driverId, (kmByDriver.get(w.driverId) || 0) + (distanceOf(w) || 0));
  const all = [...kmByDriver.entries()].map(([id, km]) => ({ id, name: names.get(id) || list.find((w) => w.driverId === id)?.driverName || "Ismeretlen", km }));
  const drivers = all.filter((d) => !efo.has(d.id)).sort((a, b) => a.name.localeCompare(b.name, "hu"));
  const efoList = all.filter((d) => efo.has(d.id));

  return {
    month,
    vehicles,
    totalLiters: vehicles.reduce((s, v) => s + (v.liters || 0), 0),
    totalFuelCost: vehicles.reduce((s, v) => s + (v.fuelCost || 0), 0),
    drivers,
    driversKm: drivers.reduce((s, d) => s + d.km, 0),
    efoKm: efoList.reduce((s, d) => s + d.km, 0),
    efoNames: efoList.map((d) => d.name).sort((a, b) => a.localeCompare(b, "hu")),
    finance: financeSummary(list.map((w) => rowOf(w)), eurRate),
    suspectCount: list.filter(kmSuspect).length,
  };
}

export const HU_MONTHS = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
export const monthName = (month: string) => HU_MONTHS[Number(month.slice(5, 7)) - 1] || month;

/** A Sofőr app fizetési mód listája – új menetlevélnél ezekből származtatunk kompatibilis értéket. */
export function legacyFare(p: { cashGross: number; cardGross: number; transferGross: number; eurFee: number }, previousMethod = ""): { fareAmount: number; farePaymentMethod: string } {
  const parts: [number, string][] = [
    [p.cashGross, "Készpénz - HUF"],
    [p.cardGross, "Bankkártya"],
    [p.transferGross, "Utalás - HUF"],
    [p.eurFee, /készpénz/i.test(previousMethod) ? "Készpénz - EUR" : "Utalás - EUR"],
  ];
  const used = parts.filter(([v]) => v > 0);
  if (used.length === 0) return { fareAmount: 0, farePaymentMethod: previousMethod || "Utalás - HUF" };
  if (used.length === 1) return { fareAmount: used[0][0], farePaymentMethod: used[0][1] };
  return { fareAmount: p.cashGross + p.cardGross + p.transferGross, farePaymentMethod: `Megbontva: ${used.map(([, label]) => label).join(" + ")}` };
}
