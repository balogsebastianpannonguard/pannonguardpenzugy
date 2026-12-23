import { ObjectId } from "mongodb";
import { getMongoDb } from "./mongodb";
import type { Stop, VehicleOverride, Waybill, WaybillPayload } from "./waybills";

export const WAYBILLS = "driver_waybills";
/** A Teljesítés jármű-sorainak havi kézi felülírásai. */
export const VEHICLE_OVERRIDES = "fin_waybill_vehicle_months";
/** Egyetlen beállítás-dokumentum (key: "settings"): EFO-s sofőrök. */
export const WAYBILL_SETTINGS = "fin_waybill_settings";

/**
 * Minden, ami a Menetlevelek laphoz, a havi Járatlaphoz és a Teljesítéshez kell.
 * A menetlevelek a Sofőr app közös kollekciójából jönnek (driver_waybills).
 */
export async function loadWaybillPayload(): Promise<WaybillPayload> {
  const db = await getMongoDb();
  const [docs, staff, vehicles, fuel, overrides, settings] = await Promise.all([
    db.collection(WAYBILLS).find().sort({ startDate: -1, startTime: -1, createdAt: -1 }).toArray(),
    db
      .collection("staff_users")
      .find({ role: "driver" }, { projection: { name: 1, email: 1, driverType: 1, source: 1, driverAppDisabled: 1 } })
      .sort({ name: 1 })
      .toArray(),
    db.collection("vehicles").find({}, { projection: { plates: 1, name: 1, type: 1 } }).toArray(),
    db.collection("fin_fuel_records").find({}, { projection: { date: 1, plates: 1, liters: 1, amount: 1 } }).toArray(),
    db.collection(VEHICLE_OVERRIDES).find().toArray(),
    db.collection(WAYBILL_SETTINGS).findOne({ key: "settings" }),
  ]);

  // A foglalásból: teszt-e, és milyen pénznemben van az ár (a bankkártyás fizetésnél a menetlevél nem mondja meg).
  const bookingIds = [...new Set(docs.map((d) => String(d.bookingId || "")).filter((id) => ObjectId.isValid(id)))];
  const bookings = bookingIds.length
    ? await db
        .collection("bookings")
        .find({ _id: { $in: bookingIds.map((id) => new ObjectId(id)) } }, { projection: { isTest: 1, priceCurrency: 1 } })
        .toArray()
    : [];
  const bookingById = new Map(bookings.map((b) => [b._id.toString(), b]));
  const driverIds = new Set(staff.map((s) => s._id.toString()));

  const waybills = docs.map((d) => {
    const booking = bookingById.get(String(d.bookingId || ""));
    const method = String(d.farePaymentMethod || "");
    const fromMethod = method.match(/\b(HUF|EUR|RON)\b/)?.[1];
    const currency = fromMethod || (typeof booking?.priceCurrency === "string" && booking.priceCurrency) || "HUF";
    const company = String(d.companyName || "");
    return {
      ...d,
      _id: d._id.toString(),
      currency,
      // Teszt: teszt foglalásból készült, vagy nem sofőr fiókból (fejlesztői próba) rögzítették.
      isTest: booking?.isTest === true || /^teszt\b/i.test(company) || !driverIds.has(String(d.driverId || "")),
    } as unknown as Waybill;
  });

  return {
    waybills,
    drivers: staff.map((s) => ({
      id: s._id.toString(),
      name: String(s.name || s.email || "Ismeretlen"),
      driverType: s.driverType === "substitute" ? "substitute" : "permanent",
      // Aki be tud lépni a Sofőr appba (Jelenléti ív fiókja van, és a hozzáférése nincs kikapcsolva),
      // az tud menetlevelet rögzíteni. Ugyanez a szabály, mint a diszpécser "Sofőr applikáció" oldalán.
      canUseApp: s.source === "jelenleti_iv" && s.driverAppDisabled !== true,
    })),
    vehicles: vehicles.map((v) => ({ plates: String(v.plates || v.name || ""), type: String(v.type || "") })).filter((v) => v.plates),
    fuelRecords: fuel.map((f) => ({ date: String(f.date || ""), plates: String(f.plates || ""), liters: Number(f.liters) || 0, amount: Number(f.amount) || 0 })),
    vehicleOverrides: overrides.map((o) => ({
      month: String(o.month),
      plateKey: String(o.plateKey),
      openKm: o.openKm ?? null,
      closeKm: o.closeKm ?? null,
      liters: o.liters ?? null,
      fuelCost: o.fuelCost ?? null,
    })) as VehicleOverride[],
    efoDriverIds: Array.isArray(settings?.efoDriverIds) ? settings.efoDriverIds.map(String) : [],
    generatedAt: Date.now(),
  };
}

const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** Üres → 0; a szám nem lehet negatív. */
const num = (v: unknown) => {
  const x = Number(String(v ?? "").replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(x) && x > 0 ? x : 0;
};
const time = (v: unknown) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(str(v));
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
};

function stops(v: unknown): Stop[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((s): s is Record<string, unknown> => !!s && typeof s === "object")
    .map((s) => {
      const km = num(s.km);
      return { address: str(s.address), time: time(s.time), ...(km ? { km } : {}) };
    })
    .filter((s) => s.address)
    .slice(0, 12);
}

/** A pénzügyi űrlap adatai → a menetlevél mezői (ugyanaz az alak, amit a Sofőr app is ment). */
export function normalizeFinanceWaybill(body: Record<string, unknown>) {
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(str(body.startDate)) ? str(body.startDate) : "";
  const startTime = time(body.startTime);
  const pickupStops = stops(body.pickupStops);
  const destinationStops = stops(body.destinationStops);
  const startLocation = str(body.startLocation);
  const paxRaw = String(body.paxKm ?? "").trim();
  return {
    base: {
      startDate,
      entryDateTime: startDate ? `${startDate}T${startTime || "00:00"}` : "",
      deviationStatus: body.deviationStatus === "deviation" ? "deviation" : "ok",
      licensePlate: str(body.licensePlate, 20).toUpperCase(),
      startLocation,
      startBaseLocation: startLocation,
      startTime,
      startKm: num(body.startKm),
      pickupStops,
      destinationStops,
      pickupAddresses: pickupStops.map((s) => s.address),
      destinationAddresses: destinationStops.map((s) => s.address),
      endBaseLocation: destinationStops.at(-1)?.address || "",
      endTime: time(body.endTime),
      endKm: num(body.endKm),
      transportedPassengers: num(body.transportedPassengers),
      transportedPackages: num(body.transportedPackages),
      electronicInvoice: body.electronicInvoice === "no" ? "no" : "yes",
      fuelLiters: num(body.fuelLiters),
      parkingCardBalance: num(body.parkingCardBalance),
      washCardBalance: num(body.washCardBalance),
      adBlue: str(body.adBlue, 60),
      notes: str(body.notes, 2000),
      companyName: str(body.companyName, 160),
      bookingCode: str(body.bookingCode, 40).replace(/^#/, ""),
    },
    fin: {
      scope: body.scope === "foreign" ? ("foreign" as const) : ("domestic" as const),
      cashGross: num(body.cashGross),
      cardGross: num(body.cardGross),
      transferGross: num(body.transferGross),
      eurFee: num(body.eurFee),
      paxKm: paxRaw === "" ? null : num(paxRaw),
      transferTime: str(body.transferTime, 40),
      fuelCost: num(body.fuelCost),
    },
  };
}

export function validateFinanceWaybill(w: ReturnType<typeof normalizeFinanceWaybill>, driverId: string): string | null {
  if (!driverId) return "Válaszd ki a sofőrt.";
  if (!w.base.startDate) return "A dátum megadása kötelező.";
  if (!w.base.licensePlate) return "A rendszám megadása kötelező.";
  if (w.base.startKm && w.base.endKm && w.base.endKm < w.base.startKm) return "A záró km nem lehet kisebb a kezdő km-nél.";
  return null;
}
