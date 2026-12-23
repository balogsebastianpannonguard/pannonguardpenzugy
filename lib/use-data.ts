"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Lekérdezés gyorsítótárral: ha egy oldalt már megnyitottak, visszatéréskor az előző adat azonnal
 * megjelenik, és a háttérben frissül. Így a modulok közti váltás nem áll meg "Betöltés…" feliraton.
 * A gyorsítótár csak a böngészőfül memóriájában él.
 */
const cache = new Map<string, { text: string; data: unknown }>();

export function invalidate(prefix: string) {
  for (const key of [...cache.keys()]) if (key.startsWith(prefix)) cache.delete(key);
}

export function useData<T>(url: string, refreshMs = 0) {
  const [data, setData] = useState<T | null>(() => (cache.get(url)?.data as T) ?? null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!cache.has(url));
  const [tick, setTick] = useState(0);
  const urlRef = useRef(url);

  useEffect(() => {
    let cancelled = false;
    if (urlRef.current !== url) {
      urlRef.current = url;
      setData((cache.get(url)?.data as T) ?? null);
      setLoading(!cache.has(url));
    }
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const text = await res.text();
        if (cancelled) return;
        if (!res.ok) {
          let message = "Nem sikerült betölteni az adatokat.";
          try { message = JSON.parse(text).error || message; } catch {}
          return setError(message);
        }
        setError("");
        // Ha semmi nem változott, nem rajzoljuk újra az oldalt.
        const stable = text.replace(/"generatedAt":\d+/, "");
        if (cache.get(url)?.text === stable) return;
        const parsed = JSON.parse(text) as T;
        cache.set(url, { text: stable, data: parsed });
        setData(parsed);
      })
      .catch(() => !cancelled && setError("Hálózati hiba – próbáld újra."))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [url, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  // Élő frissítés: időzítve, és amikor a lapra visszatérnek.
  useEffect(() => {
    if (!refreshMs) return;
    const run = () => document.visibilityState === "visible" && setTick((t) => t + 1);
    const timer = window.setInterval(run, refreshMs);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [refreshMs]);

  return { data, error, loading, reload };
}
