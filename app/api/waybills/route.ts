import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { fail, requireUser, unauthorized } from "@/lib/api";
import { getMongoDb } from "@/lib/mongodb";
import { legacyFare, type WaybillChange } from "@/lib/waybills";
import { loadWaybillPayload, normalizeFinanceWaybill, validateFinanceWaybill, VEHICLE_OVERRIDES, WAYBILL_SETTINGS, WAYBILLS } from "@/lib/waybills-server";

export const dynamic = "force-dynamic";

/**
 * A Sofőr appban (pannontransfersoforok) rögzített menetlevelek. Ugyanabból a közös adatbázisból
 * jön (driver_waybills), ezért amit a sofőr ment, az a következő lekérdezésnél már itt is látszik.
 */
export async function GET() {
  try {
    if (!(await requireUser())) return unauthorized();
    return NextResponse.json(await loadWaybillPayload());
  } catch (e) {
    return fail(e);
  }
}

async function findDriver(id: string) {
  if (!ObjectId.isValid(id)) return null;
  const db = await getMongoDb();
  return db.collection("staff_users").findOne({ _id: new ObjectId(id), role: "driver" }, { projection: { name: 1, email: 1 } });
}

/** Új menetlevél a pénzügyből (pl. a sofőr elfelejtette, vagy utólag kell rögzíteni). */
export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const body = (await req.json()) as Record<string, unknown>;
    const driverId = String(body.driverId || "");
    const w = normalizeFinanceWaybill(body);
    const error = validateFinanceWaybill(w, driverId);
    if (error) return fail(error, 400);
    const driver = await findDriver(driverId);
    if (!driver) return fail("A sofőr nem található.", 400);

    const now = Date.now();
    const db = await getMongoDb();
    const r = await db.collection(WAYBILLS).insertOne({
      driverId,
      driverName: String(driver.name || driver.email || ""),
      driverEmail: String(driver.email || ""),
      ...w.base,
      ...legacyFare(w.fin),
      bookingId: "",
      fin: { ...w.fin, updatedAt: now, updatedBy: user.email, updatedByName: user.name },
      finHistory: [{ at: now, by: user.email, byName: user.name, action: "created", changes: [] }],
      source: "finance",
      createdBy: user.email,
      createdAt: now,
      updatedAt: now,
    });
    return NextResponse.json({ ok: true, id: r.insertedId.toString() });
  } catch (e) {
    return fail(e, 400);
  }
}

const LABELS: Record<string, string> = {
  startDate: "Dátum", licensePlate: "Rendszám", startLocation: "Indulás helye", startTime: "Indulás ideje", startKm: "Kezdő km",
  endTime: "Érkezés ideje", endKm: "Záró km", transportedPassengers: "Utasok száma", transportedPackages: "Csomagok",
  electronicInvoice: "Elektronikus számla", fuelLiters: "Tankolt liter", parkingCardBalance: "Parkolókártya egyenleg",
  washCardBalance: "Mosókártya egyenleg", adBlue: "AdBlue", notes: "Megjegyzés", companyName: "Cég", bookingCode: "Foglalás",
  deviationStatus: "Eltérés", pickupStops: "Felvételi címek", destinationStops: "Célállomások",
  scope: "Belföld / külföld", cashGross: "Készpénz (bruttó)", cardGross: "Bankkártya (bruttó)", transferGross: "Utalás (bruttó)",
  eurFee: "Külföldi viteldíj (EUR)", paxKm: "Utas km", transferTime: "Transzfer időigénye", fuelCost: "Tankolás ára (Ft)", driverName: "Sofőr",
};
const WORDS: Record<string, string> = { domestic: "Belföld", foreign: "Külföld", ok: "Nincs eltérés", deviation: "Eltérés", yes: "Igen", no: "Nem" };
const DEFAULTS: Record<string, unknown> = { electronicInvoice: "yes", deviationStatus: "ok" };
const blank = (v: unknown) => v === null || v === undefined || v === "" || v === 0 || (Array.isArray(v) && v.length === 0);
const show = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "–";
  if (typeof v === "string" && WORDS[v]) return WORDS[v];
  if (Array.isArray(v)) return v.map((s) => [s?.time, s?.address, s?.km ? `${s.km} km` : ""].filter(Boolean).join(" · ")).join(" | ") || "–";
  return String(v);
};

/** Menetlevél javítása a pénzügyből. Minden változás bekerül a menetlevél előzményei közé. */
export async function PATCH(req: Request) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const body = (await req.json()) as Record<string, unknown>;
    const id = String(body.id || "");
    if (!ObjectId.isValid(id)) return fail("Hiányzó azonosító.", 400);
    const db = await getMongoDb();
    const col = db.collection(WAYBILLS);
    const existing = await col.findOne({ _id: new ObjectId(id) });
    if (!existing) return fail("A menetlevél nem található.", 404);

    // Vissza a sofőr által eredetileg rögzített adatokra: a pénzügyi javítás eltűnik, az előzmény megmarad.
    if (body.restoreOriginal === true) {
      const original = existing.finOriginal as Record<string, unknown> | undefined;
      if (!original) return fail("Ehhez a menetlevélhez nincs eltett eredeti.", 400);
      const now = Date.now();
      await col.updateOne(
        { _id: existing._id },
        {
          $set: { ...original, updatedAt: now },
          $unset: { fin: "", finOriginal: "" },
          $push: { finHistory: { at: now, by: user.email, byName: user.name, action: "edited", changes: [{ label: "Visszaállítás", from: "pénzügyi javítás", to: "a sofőr eredeti adatai" }] } },
        } as never
      );
      return NextResponse.json({ ok: true });
    }

    const driverId = String(body.driverId || existing.driverId || "");
    const w = normalizeFinanceWaybill(body);
    const error = validateFinanceWaybill(w, driverId);
    if (error) return fail(error, 400);

    const set: Record<string, unknown> = { ...w.base };
    if (driverId !== String(existing.driverId)) {
      const driver = await findDriver(driverId);
      if (!driver) return fail("A sofőr nem található.", 400);
      Object.assign(set, { driverId, driverName: String(driver.name || driver.email || ""), driverEmail: String(driver.email || "") });
    }

    // Mi változott – a korábbi fizetési bontás a sofőr által beírt összegből származik, ha a pénzügy még nem nyúlt hozzá.
    const changes: WaybillChange[] = [];
    const before: Record<string, unknown> = { ...existing, ...(existing.fin || {}) };
    const after: Record<string, unknown> = { ...set, ...w.fin };
    const hadFin = !!existing.fin;
    for (const key of Object.keys(LABELS)) {
      if (!(key in after)) continue;
      if (!hadFin && ["scope", "cashGross", "cardGross", "transferGross", "eurFee", "paxKm", "transferTime"].includes(key)) continue;
      if (key === "fuelCost" && (Number(before[key]) || 0) === (Number(after[key]) || 0)) continue;
      // Ami a sofőr lapján hiányzott, az ugyanaz, mint az űrlap alapértéke (0, "Igen", "Nincs eltérés") – ez nem változás.
      const a = show(before[key] ?? DEFAULTS[key]);
      const b = show(after[key] ?? DEFAULTS[key]);
      if (a !== b && !(blank(before[key]) && blank(after[key]))) changes.push({ label: LABELS[key], from: a, to: b });
    }
    if (!hadFin) {
      const parts = [w.fin.cashGross && `készpénz ${w.fin.cashGross} Ft`, w.fin.cardGross && `bankkártya ${w.fin.cardGross} Ft`, w.fin.transferGross && `utalás ${w.fin.transferGross} Ft`, w.fin.eurFee && `${w.fin.eurFee} EUR`].filter(Boolean);
      changes.push({ label: "Fizetés bontása", from: `${show(existing.fareAmount)} · ${show(existing.farePaymentMethod)}`, to: parts.join(" + ") || "nincs díj" });
    }

    const now = Date.now();
    const update: Record<string, unknown> = {
      $set: { ...set, ...legacyFare(w.fin, String(existing.farePaymentMethod || "")), fin: { ...w.fin, updatedAt: now, updatedBy: user.email, updatedByName: user.name }, updatedAt: now },
      $push: { finHistory: { at: now, by: user.email, byName: user.name, action: "edited", changes } },
    };
    // Az első javítás előtt eltesszük, amit a sofőr eredetileg rögzített – így bármikor visszanézhető.
    if (!existing.finOriginal && existing.source !== "finance") {
      const { _id, finHistory, fin, ...original } = existing;
      void _id; void finHistory; void fin;
      (update.$set as Record<string, unknown>).finOriginal = original;
    }
    await col.updateOne({ _id: existing._id }, update);
    return NextResponse.json({ ok: true, changes: changes.length });
  } catch (e) {
    return fail(e, 400);
  }
}

/**
 * Beállítások: EFO-s sofőr jelölése, és a Teljesítés jármű-sorainak havi kézi felülírása.
 * Body: { efoDriverId, efo } vagy { month, plateKey, field, value } (value üres → visszaáll a számolt értékre).
 */
export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const body = (await req.json()) as Record<string, unknown>;
    const db = await getMongoDb();
    const now = Date.now();

    if (typeof body.efoDriverId === "string") {
      if (!(await findDriver(body.efoDriverId))) return fail("A sofőr nem található.", 400);
      await db.collection(WAYBILL_SETTINGS).updateOne(
        { key: "settings" },
        { ...(body.efo ? { $addToSet: { efoDriverIds: body.efoDriverId } } : { $pull: { efoDriverIds: body.efoDriverId } }), $set: { updatedAt: now, updatedBy: user.email } } as never,
        { upsert: true }
      );
      return NextResponse.json({ ok: true });
    }

    const month = String(body.month || "");
    const plateKey = String(body.plateKey || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const field = String(body.field || "");
    if (!/^\d{4}-\d{2}$/.test(month) || !plateKey || !["openKm", "closeKm", "liters", "fuelCost"].includes(field)) return fail("Hibás kérés.", 400);
    const raw = String(body.value ?? "").replace(/\s/g, "").replace(",", ".");
    const value = raw === "" ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0)) return fail("Érvénytelen szám.", 400);
    await db.collection(VEHICLE_OVERRIDES).updateOne(
      { month, plateKey },
      { $set: { [field]: value, updatedAt: now, updatedBy: user.email } },
      { upsert: true }
    );
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e, 400);
  }
}

/**
 * Törlés: csak a pénzügy által rögzített menetlevél törölhető (a sofőr által rögzített nem).
 * A törölt lap átkerül a fin_waybills_deleted kollekcióba, így szükség esetén visszaállítható,
 * a Sofőr appból viszont eltűnik.
 */
export async function DELETE(req: Request) {
  try {
    const user = await requireUser();
    if (!user) return unauthorized();
    const { id } = (await req.json()) as { id?: string };
    if (!id || !ObjectId.isValid(id)) return fail("Hiányzó azonosító.", 400);
    const db = await getMongoDb();
    const doc = await db.collection(WAYBILLS).findOne({ _id: new ObjectId(id) });
    if (!doc) return fail("A menetlevél nem található.", 404);
    if (doc.source !== "finance") return fail("Csak a pénzügy által rögzített menetlevél törölhető.", 403);
    await db.collection("fin_waybills_deleted").insertOne({ ...doc, deletedAt: Date.now(), deletedBy: user.email });
    await db.collection(WAYBILLS).deleteOne({ _id: doc._id, source: "finance" });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail(e, 400);
  }
}
