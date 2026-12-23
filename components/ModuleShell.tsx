"use client";

import { useState } from "react";
import clsx from "clsx";
import type { Tab } from "@/lib/modules";
import ModuleClient from "./ModuleClient";
import { CardsView, FuelView, PartnersView, TransfersView } from "./LiveViews";
import PricingEditor from "./PricingEditor";

const LIVE = {
  partners: { label: "Cégek és címek", view: PartnersView },
  transfers: { label: "Utalásos fuvarok", view: TransfersView },
  cards: { label: "Kártyás fuvarok", view: CardsView },
  fuel: { label: "Menetlevelekről", view: FuelView },
  pricing: { label: "Partner árlisták", view: PricingEditor },
} as const;

export type LiveKind = keyof typeof LIVE;

/**
 * Egy modul: elöl a rendszerből jövő élő nézet (foglalások, menetlevelek, CRM), mögötte a pénzügy
 * saját, kézzel vezetett nyilvántartása. A kettő között felül lehet váltani.
 */
export default function ModuleShell({ tabs, live, ownLabel = "Saját nyilvántartás" }: { tabs: Tab[]; live: LiveKind; ownLabel?: string }) {
  const [mode, setMode] = useState<"live" | "own">("live");
  const View = LIVE[live].view;
  return (
    <div>
      <div className="mb-6 inline-flex rounded-2xl border border-white bg-white/80 p-1 shadow-sm">
        {([["live", LIVE[live].label], ["own", ownLabel]] as const).map(([key, label]) => (
          <button key={key} onClick={() => setMode(key)} className={clsx("inline-flex items-center gap-2 rounded-xl px-5 py-2.5 font-mono text-[11px] font-bold uppercase tracking-widest transition", mode === key ? "bg-slate-900 text-white" : "text-slate-500 hover:text-blue-700")}>
            {key === "live" && <span className={clsx("h-1.5 w-1.5 rounded-full", mode === key ? "bg-emerald-400" : "bg-emerald-500")} />}
            {label}
          </button>
        ))}
      </div>
      {mode === "live" ? <View /> : <ModuleClient tabs={tabs} />}
    </div>
  );
}
