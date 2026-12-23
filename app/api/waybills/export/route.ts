import ExcelJS from "exceljs";
import { fail, requireUser, unauthorized } from "@/lib/api";
import { BREAKDOWNS, buildBreakdown, buildChecks, buildTeljesites, dateOf, DEFAULT_EUR_RATE, distanceOf, jaratlapRows, minutesOf, monthName, sharedDuplicateIds, VAT } from "@/lib/waybills";
import { loadWaybillPayload } from "@/lib/waybills-server";

export const dynamic = "force-dynamic";

const THIN = { style: "thin" as const, color: { argb: "FFBFC7D1" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const HEAD_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF0B1A2A" } };
const SOFT_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFF3F6FA" } };
const FT = '#,##0" Ft"';

/** Excel időérték (a nap törtrésze) "ÓÓ:PP"-ből. */
const timeValue = (t: string) => {
  const m = minutesOf(t);
  return m === null ? null : m / 1440;
};
/** Helyi idő szerinti dátum az Excelnek (UTC éjfél, hogy ne csússzon el egy nappal). */
const dateValue = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00Z`) : d);

/**
 * A havi Járatlap és a Teljesítés letöltése Excelben – ugyanazzal az elrendezéssel és képletekkel,
 * mint a pénzügy eddigi táblái, így Excelben tovább szerkeszthető.
 * ?type=jaratlap|teljesites|full&month=ÉÉÉÉ-HH&rate=365&tests=1
 * A "full" egy fájlban adja a Járatlapot, a Teljesítést, a Kimutatást és az Ellenőrző listát.
 */
export async function GET(req: Request) {
  try {
    if (!(await requireUser())) return unauthorized();
    const url = new URL(req.url);
    const month = url.searchParams.get("month") || "";
    const asked = url.searchParams.get("type");
    const type = asked === "teljesites" || asked === "full" ? asked : "jaratlap";
    const rate = Number(url.searchParams.get("rate")) > 0 ? Number(url.searchParams.get("rate")) : DEFAULT_EUR_RATE;
    const tests = url.searchParams.get("tests") === "1";
    if (!/^\d{4}-\d{2}$/.test(month)) return fail("Hiányzó hónap.", 400);

    const data = await loadWaybillPayload();
    const wb = new ExcelJS.Workbook();
    wb.creator = "PannonTransfer Magic – Pénzügy";
    wb.created = new Date();

    const addJaratlap = () => {
      const rows = jaratlapRows(data, month, tests);
      const ws = wb.addWorksheet("Jaratlap", { views: [{ state: "frozen", ySplit: 1, xSplit: 1 }] });
      const headers = [
        "Dátum", "Indulási hely", "Köztes megálló", "Célállomás", "Belföld", "Külföld", "Indulás", "Érkezés", "Kezdő km", "Záró km", "Megtett km.", "Utas km.",
        "Külföldi viteldíj/EUR", "Készpénz (nettó)", "Készpénz (bruttó)", "Bankkártya (nettó)", "Bankkártya (bruttó)", "Utalás (nettó)", "Utalás (bruttó)",
        "Viteldíj (nettó)", "Viteldíj (bruttó)", "Viteldíj/km", "Utasok száma", "Készenlét/vezetés ideje", "Transzfer időigénye", "Sofőr neve", "Autó rendszáma", "Cég",
      ];
      const widths = [12, 30, 26, 34, 8, 8, 9, 9, 11, 11, 11, 10, 12, 15, 15, 15, 15, 15, 15, 15, 15, 12, 9, 13, 13, 22, 14, 26];
      ws.columns = headers.map((h, i) => ({ header: h, width: widths[i] }));
      const head = ws.getRow(1);
      head.height = 42;
      head.eachCell((c) => {
        c.fill = HEAD_FILL;
        c.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
        c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
        c.border = BORDER;
      });

      rows.forEach((r, i) => {
        const x = i + 2;
        const row = ws.getRow(x);
        row.values = [
          dateValue(r.date), r.from, r.stops, r.to, r.scope === "domestic" ? "x" : "", r.scope === "foreign" ? "x" : "",
          timeValue(r.startTime), timeValue(r.endTime), r.startKm, r.endKm,
          // A képletek ugyanazok, mint az eddigi táblában; az elírt km-állású sorban a megtett km üresen marad.
          { formula: `IF(AND(I${x}>0,J${x}>=I${x}),J${x}-I${x},"")`, result: r.km ?? "" },
          r.paxKm,
          r.eurFee || null,
          { formula: `O${x}/${VAT}`, result: r.cashNet }, r.cashGross || null,
          { formula: `Q${x}/${VAT}`, result: r.cardNet }, r.cardGross || null,
          { formula: `S${x}/${VAT}`, result: r.transferNet }, r.transferGross || null,
          { formula: `N${x}+P${x}+R${x}`, result: r.fareNet },
          { formula: `O${x}+Q${x}+S${x}`, result: r.fareGross },
          { formula: `IF(N(K${x})>0,T${x}/K${x},"")`, result: r.ratePerKm ?? "" },
          r.passengers || null,
          { formula: `IF(AND(G${x}<>"",H${x}<>""),MOD(H${x}-G${x},1),"")`, result: r.duration === null ? "" : r.duration / 1440 },
          r.transferTime, r.driver, r.plate, r.company,
        ];
        row.getCell(1).numFmt = "yyyy.mm.dd";
        for (const c of [7, 8, 24]) row.getCell(c).numFmt = "hh:mm";
        for (const c of [9, 10, 11, 12]) row.getCell(c).numFmt = "#,##0";
        row.getCell(13).numFmt = '#,##0.00" €"';
        for (let c = 14; c <= 22; c++) row.getCell(c).numFmt = FT;
        row.eachCell({ includeEmpty: true }, (c, col) => {
          if (col > headers.length) return;
          c.border = BORDER;
          c.alignment = { vertical: "middle", horizontal: col >= 5 && col <= 8 ? "center" : col >= 9 && col <= 24 ? "right" : "left", wrapText: col <= 4 };
          if (i % 2 === 1) c.fill = SOFT_FILL;
        });
      });

      const last = rows.length + 1;
      const totalRow = last + 2;
      const total = ws.getRow(totalRow);
      total.getCell(10).value = "ÖSSZESEN:";
      // Közös fuvar: több menetlevél ugyanarra az útra – a megtett km összegében az út csak egyszer számít.
      const shared = sharedDuplicateIds(rows.map((r) => r.w));
      const sharedKm = rows.filter((r) => shared.has(r.w._id)).reduce((s, r) => s + (distanceOf(r.w) || 0), 0);
      for (const [col, letter] of [[11, "K"], [12, "L"], [13, "M"], [14, "N"], [15, "O"], [16, "P"], [17, "Q"], [18, "R"], [19, "S"], [20, "T"], [21, "U"], [23, "W"]] as const) {
        total.getCell(col).value = rows.length ? { formula: `SUM(${letter}2:${letter}${last})${col === 11 && sharedKm ? `-${sharedKm}` : ""}` } : 0;
        total.getCell(col).numFmt = col === 13 ? '#,##0.00" €"' : col <= 12 || col === 23 ? "#,##0" : FT;
      }
      total.eachCell((c) => {
        c.font = { bold: true };
        c.border = BORDER;
        c.fill = SOFT_FILL;
      });

      if (sharedKm) {
        ws.getCell(`A${totalRow + 1}`).value = `A megtett km összegéből ${sharedKm} km le van vonva: közös fuvar (${shared.size} menetlevél olyan útra, amely egy másik lapon már szerepel).`;
        ws.getCell(`A${totalRow + 1}`).font = { italic: true, color: { argb: "FF64748B" }, size: 9 };
      }

      // Pénzügyi összesítő, mint az eddigi tábla alján.
      const s = totalRow + 2;
      const summary: [string, string | number][] = [
        ["Bankkártya", `Q${totalRow}`],
        ["Utalás", `S${totalRow}`],
        ["Készpénz", `O${totalRow}`],
        [`EUR-${rate}`, `ROUND(M${totalRow}*${rate},0)`],
      ];
      summary.forEach(([label, formula], i) => {
        ws.getCell(`T${s + i}`).value = label;
        ws.getCell(`U${s + i}`).value = { formula: String(formula) };
        ws.getCell(`U${s + i}`).numFmt = FT;
      });
      ws.getCell(`T${s + 4}`).value = "Összesen:";
      ws.getCell(`U${s + 4}`).value = { formula: `SUM(U${s}:U${s + 3})` };
      ws.getCell(`U${s + 4}`).numFmt = FT;
      for (const c of [`T${s + 4}`, `U${s + 4}`]) ws.getCell(c).font = { bold: true };
      ws.autoFilter = { from: "A1", to: { row: 1, column: headers.length } };
      ws.pageSetup = { orientation: "landscape", paperSize: 8 as ExcelJS.PaperSize, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    };

    const addTeljesites = () => {
      const t = buildTeljesites(data, month, rate, tests);
      const ws = wb.addWorksheet("Teljesítés");
      ws.columns = [{ width: 30 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 24 }, { width: 20 }, { width: 24 }];
      const bold = (addr: string) => (ws.getCell(addr).font = { bold: true });
      const box = (r: number, from = 1, to = 7) => {
        for (let c = from; c <= to; c++) ws.getRow(r).getCell(c).border = BORDER;
      };

      ws.mergeCells("A1:G1");
      ws.getCell("A1").value = `Gépjárművek km óra állása – ${month.slice(0, 4)}. ${monthName(month)}`;
      ws.getCell("A1").font = { bold: true, size: 13 };
      ws.getRow(2).values = ["Rendszám", "Nyitó km", "Záró km", "Futott km", "Össz. tankolt mennyiség", "Össz. tankolás ára", "Átlag fogyasztás (liter)"];
      ws.getRow(2).eachCell((c) => {
        c.fill = HEAD_FILL;
        c.font = { bold: true, color: { argb: "FFFFFFFF" } };
        c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        c.border = BORDER;
      });
      ws.getRow(2).height = 32;
      let r = 3;
      for (const v of t.vehicles) {
        const none = "nincs adat";
        ws.getRow(r).values = [
          v.plate,
          v.openKm ?? none,
          v.closeKm ?? none,
          { formula: `IF(AND(ISNUMBER(B${r}),ISNUMBER(C${r})),C${r}-B${r},"")`, result: v.km ?? "" },
          v.liters ?? none,
          v.fuelCost ?? none,
          { formula: `IF(AND(ISNUMBER(D${r}),ISNUMBER(E${r}),N(D${r})>0),(E${r}/D${r})*100,0)`, result: v.consumption ?? 0 },
        ];
        for (const c of [2, 3, 4, 5]) ws.getRow(r).getCell(c).numFmt = "#,##0";
        ws.getRow(r).getCell(6).numFmt = FT;
        ws.getRow(r).getCell(7).numFmt = "0.00";
        for (let c = 2; c <= 7; c++) ws.getRow(r).getCell(c).alignment = { horizontal: "right" };
        box(r);
        r++;
      }
      const firstV = 3;
      const lastV = Math.max(r - 1, firstV);
      ws.getRow(r).values = ["Összesen:", null, null, null, { formula: `SUM(E${firstV}:E${lastV})`, result: t.totalLiters }, { formula: `SUM(F${firstV}:F${lastV})`, result: t.totalFuelCost }];
      ws.getRow(r).getCell(5).numFmt = "#,##0";
      ws.getRow(r).getCell(6).numFmt = FT;
      ws.getRow(r).font = { bold: true };
      box(r);
      const totalFuelRow = r;

      r += 2;
      ws.mergeCells(`A${r}:B${r}`);
      ws.getCell(`A${r}`).value = "Sofőrök által vezetett km";
      bold(`A${r}`);
      r++;
      const firstD = r;
      for (const d of t.drivers) {
        ws.getRow(r).values = [d.name, d.km];
        ws.getRow(r).getCell(2).numFmt = "#,##0";
        box(r, 1, 2);
        r++;
      }
      const lastD = r - 1;
      const side = firstD;
      ws.getCell(`D${side}`).value = "Tankolás:";
      ws.getCell(`E${side}`).value = { formula: `F${totalFuelRow}`, result: t.totalFuelCost };
      ws.getCell(`E${side}`).numFmt = FT;
      ws.getCell(`D${side + 2}`).value = "Sofőrök:";
      ws.getCell(`E${side + 2}`).value = t.drivers.length ? { formula: `SUM(B${firstD}:B${lastD})`, result: t.driversKm } : 0;
      ws.getCell(`D${side + 3}`).value = "EFO:";
      ws.getCell(`E${side + 3}`).value = t.efoKm;
      ws.getCell(`D${side + 4}`).value = "Összesen:";
      ws.getCell(`E${side + 4}`).value = { formula: `SUM(E${side + 2}:E${side + 3})`, result: t.driversKm + t.efoKm };
      for (const i of [2, 3, 4]) ws.getCell(`E${side + i}`).numFmt = '#,##0" km"';
      for (const i of [0, 2, 3, 4]) bold(`D${side + i}`);

      r = Math.max(r, side + 5) + 2;
      ws.mergeCells(`A${r}:C${r}`);
      ws.getCell(`A${r}`).value = `Pénzügyi jelentés ${monthName(month)} hónapra:`;
      ws.getCell(`A${r}`).font = { bold: true, size: 12 };
      const fin: [string, number][] = [
        ["Bankkártyás kifizetések értéke:", t.finance.card],
        ["Utalással kiegyenlített érték:", t.finance.transfer],
        ["Készpénzes viteldíj:", t.finance.cash],
        [`EUR: (${rate}-el számolva)`, t.finance.eurHuf],
      ];
      const firstF = r + 1;
      fin.forEach(([label, value], i) => {
        ws.getCell(`A${firstF + i}`).value = label;
        ws.getCell(`C${firstF + i}`).value = value;
        ws.getCell(`C${firstF + i}`).numFmt = FT;
      });
      const totalF = firstF + fin.length;
      ws.mergeCells(`A${totalF}:B${totalF}`);
      ws.getCell(`A${totalF}`).value = "TELJES BEVÉTEL (bruttó):";
      ws.getCell(`C${totalF}`).value = { formula: `SUM(C${firstF}:C${totalF - 1})`, result: t.finance.total };
      ws.getCell(`C${totalF}`).numFmt = FT;
      bold(`A${totalF}`);
      bold(`C${totalF}`);
      ws.pageSetup = { orientation: "portrait", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    };

    const headRow = (ws: ExcelJS.Worksheet, r: number, labels: string[]) => {
      ws.getRow(r).values = labels;
      ws.getRow(r).height = 30;
      ws.getRow(r).eachCell((c) => {
        c.fill = HEAD_FILL;
        c.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
        c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
        c.border = BORDER;
      });
    };

    /** Bontás cég, sofőr, autó és nap szerint – egymás alatt, mindegyik saját összesítő sorral. */
    const addKimutatas = () => {
      const rows = jaratlapRows(data, month, tests);
      const ws = wb.addWorksheet("Kimutatás");
      ws.columns = [{ width: 34 }, { width: 9 }, { width: 13 }, { width: 12 }, { width: 10 }, { width: 14 }, { width: 17 }, { width: 17 }, { width: 13 }, { width: 13 }];
      let r = 1;
      for (const [by, label] of BREAKDOWNS) {
        ws.getCell(`A${r}`).value = `${label} – ${month.slice(0, 4)}. ${monthName(month)}`;
        ws.getCell(`A${r}`).font = { bold: true, size: 13 };
        r++;
        headRow(ws, r, [({ company: "Cég", driver: "Sofőr", plate: "Autó", day: "Nap" })[by], "Utak", "Megtett km", "Utas km", "Utasok", "Vezetési idő", "Viteldíj (nettó)", "Viteldíj (bruttó)", "EUR", "Nettó Ft/km"]);
        r++;
        const first = r;
        for (const b of buildBreakdown(rows, by)) {
          ws.getRow(r).values = [by === "day" ? dateValue(b.key) : b.key, b.trips, b.km, b.paxKm, b.passengers, b.minutes / 1440, b.net, b.gross, b.eur || null, { formula: `IF(N(C${r})>0,G${r}/C${r},"")`, result: b.km ? b.net / b.km : "" }];
          if (by === "day") ws.getRow(r).getCell(1).numFmt = "yyyy.mm.dd";
          r++;
        }
        const lastRow = r - 1;
        if (lastRow >= first) {
          ws.getRow(r).values = ["Összesen", ...["B", "C", "D", "E", "F", "G", "H", "I"].map((l) => ({ formula: `SUM(${l}${first}:${l}${lastRow})` }))];
          ws.getRow(r).font = { bold: true };
          ws.getRow(r).eachCell((c) => (c.fill = SOFT_FILL));
        }
        for (let x = first; x <= r; x++) {
          const row = ws.getRow(x);
          for (const c of [2, 3, 4, 5]) row.getCell(c).numFmt = "#,##0";
          row.getCell(6).numFmt = "[h]:mm";
          for (const c of [7, 8, 10]) row.getCell(c).numFmt = FT;
          row.getCell(9).numFmt = '#,##0.00" €"';
          for (let c = 1; c <= 10; c++) row.getCell(c).border = BORDER;
        }
        r += 3;
      }
      ws.getCell(`A${r}`).value = "A megtett km-ben és a vezetési időben a közös fuvar (több menetlevél ugyanarra az útra) egyszer számít. A cégenkénti bontásban ezért a megtett km összege több lehet a havi összesnél, ha egy úton több cég utasa ült.";
      ws.getCell(`A${r}`).font = { italic: true, color: { argb: "FF64748B" }, size: 9 };
      ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    };

    /** Mit kell még rendbe tenni a hónapban – ugyanaz a lista, mint az oldal Ellenőrzés fülén. */
    const addEllenorzes = () => {
      const checks = buildChecks(data, month, tests);
      const names = new Map(data.drivers.map((d) => [d.id, d.name]));
      const ws = wb.addWorksheet("Ellenőrzés");
      ws.columns = [{ width: 14 }, { width: 28 }, { width: 12 }, { width: 22 }, { width: 14 }, { width: 24 }, { width: 90 }];
      headRow(ws, 1, ["Súlyosság", "Mi a gond", "Dátum", "Sofőr", "Rendszám", "Cég", "Részletek"]);
      checks.forEach((c, i) => {
        const row = ws.getRow(i + 2);
        row.values = [c.severity === "error" ? "Javítandó" : "Ellenőrizd", c.title, dateValue(dateOf(c.w)), names.get(c.w.driverId) || c.w.driverName || "", c.w.licensePlate || "", c.w.companyName || "", c.text];
        row.getCell(3).numFmt = "yyyy.mm.dd";
        row.getCell(1).font = { bold: true, color: { argb: c.severity === "error" ? "FFB91C1C" : "FF92400E" } };
        row.getCell(7).alignment = { wrapText: true, vertical: "top" };
        row.eachCell((cell) => (cell.border = BORDER));
      });
      if (!checks.length) ws.getCell("A2").value = "Nincs javítanivaló ebben a hónapban.";
      ws.views = [{ state: "frozen", ySplit: 1 }];
      ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    };

    if (type === "jaratlap") addJaratlap();
    else if (type === "teljesites") addTeljesites();
    else {
      addJaratlap();
      addTeljesites();
      addKimutatas();
      addEllenorzes();
    }

    const buffer = await wb.xlsx.writeBuffer();
    const name = type === "jaratlap" ? `Jaratlap-${month}.xlsx` : type === "teljesites" ? `Teljesites-${month}.xlsx` : `Havi-jelentes-${month}.xlsx`;
    return new Response(buffer as ArrayBuffer, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
