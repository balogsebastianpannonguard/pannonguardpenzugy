import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { fail, requireUser, unauthorized } from "@/lib/api";
import { getMongoDb } from "@/lib/mongodb";

export const dynamic = "force-dynamic";

/**
 * A Sofőr appban (pannontransfersoforok) rögzített menetlevelek – csak olvasás.
 * Ugyanabból a közös adatbázisból jön (driver_waybills), ezért amit a sofőr ment,
 * az a következő lekérdezésnél már itt is látszik. Innen semmit nem írunk vissza.
 */
export async function GET() {
  try {
    if (!(await requireUser())) return unauthorized();
    const db = await getMongoDb();
    const [docs, staff] = await Promise.all([
      db.collection("driver_waybills").find().sort({ startDate: -1, startTime: -1, createdAt: -1 }).toArray(),
      db
        .collection("staff_users")
        .find({ role: "driver" }, { projection: { name: 1, email: 1, driverType: 1, source: 1, driverAppDisabled: 1 } })
        .sort({ name: 1 })
        .toArray(),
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
      };
    });

    return NextResponse.json({
      waybills,
      drivers: staff.map((s) => ({
        id: s._id.toString(),
        name: String(s.name || s.email || "Ismeretlen"),
        driverType: s.driverType === "substitute" ? "substitute" : "permanent",
        // Aki be tud lépni a Sofőr appba (Jelenléti ív fiókja van, és a hozzáférése nincs kikapcsolva),
        // az tud menetlevelet rögzíteni. Ugyanez a szabály, mint a diszpécser "Sofőr applikáció" oldalán.
        canUseApp: s.source === "jelenleti_iv" && s.driverAppDisabled !== true,
      })),
      generatedAt: Date.now(),
    });
  } catch (e) {
    return fail(e);
  }
}
