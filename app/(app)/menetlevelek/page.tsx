import { ClipboardList } from "lucide-react";
import WaybillsClient from "@/components/WaybillsClient";
import { Eyebrow } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function WaybillsPage() {
  return (
    <div className="mx-auto max-w-[1400px] animate-[rise_0.4s_cubic-bezier(0.16,1,0.3,1)]">
      <header className="mb-10 flex items-start gap-5">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[1.25rem] bg-blue-600 text-white shadow-[0_12px_28px_-10px_rgba(37,99,235,0.6)]">
          <ClipboardList className="h-6 w-6" />
        </span>
        <div>
          <Eyebrow>Sofőr app</Eyebrow>
          <h1 className="mt-3 text-4xl font-light tracking-tighter text-slate-900 sm:text-5xl">Menetlevelek</h1>
          <p className="mt-3 max-w-2xl text-base text-slate-500">
            A Sofőr appban rögzített menetlevelek sofőrönként – javíthatók, a fizetés megbontható, és új is rögzíthető. Hó végén innen tölthető le a Járatlap és a Teljesítés. A lista magától frissül.
          </p>
        </div>
      </header>
      <WaybillsClient />
    </div>
  );
}
