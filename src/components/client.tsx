"use client";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import type { Result } from "@/server/actions";
type Action = (prev: Result, data: FormData) => Promise<Result>;
export function ActionForm({ action, children, className, confirm }: { action: Action; children: ReactNode; className?: string; confirm?: string }) {
  const [state, run, pending] = useActionState(action, {} as Result);
  return (
    <form
      action={run}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      <fieldset disabled={pending} className={`min-w-0 ${className ?? ""}`}>
        {children}
      </fieldset>
      <div role="status" className="mt-2 w-full text-sm empty:hidden">
        {pending ? (
          <span className="text-soft">Working…</span>
        ) : state.error ? (
          <span className="text-bad">✕ {state.error}</span>
        ) : state.ok ? (
          <span className="text-good">✓ {state.ok}</span>
        ) : null}
        {!pending && state.detail && (
          <ul className="mt-1 list-disc pl-5 text-soft">
            {state.detail.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
      </div>
    </form>
  );
}
export function SearchKey() {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName))) {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
  return null;
}
/** Checks for change and refreshes the page data. Browser alerts only work while this page is open. */
export function Live({ version, every }: { version: string; every: number }) {
  const router = useRouter(),
    last = useRef(version),
    told = useRef<Set<string> | null>(null),
    [lost, setLost] = useState(false);
  useEffect(() => {
    const check = async () => {
      if (document.hidden && Notification?.permission !== "granted") return;
      try {
        const r = await fetch("/api/live", { cache: "no-store" });
        if (r.status === 401) {
          location.href = "/login";
          return;
        }
        if (!r.ok) throw new Error();
        const v = await r.json();
        setLost(false);
        const n = v.notifications,
          first = !told.current;
        told.current ??= new Set();
        for (const a of v.alerts) {
          if (told.current.has(a.id)) continue;
          told.current.add(a.id);
          const t = new Date(v.now).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }),
            quiet = n?.quietFrom && n.quietTo && (n.quietFrom < n.quietTo ? t >= n.quietFrom && t < n.quietTo : t >= n.quietFrom || t < n.quietTo);
          if (!first && v.mode === "research" && n?.browser && Notification.permission === "granted" && (!quiet || (a.severity === "urgent" && n.urgentAlways)))
            new Notification("Catalyst Desk · Research", { body: a.title, tag: a.id });
        }
        if (last.current && last.current !== v.version && !document.querySelector("form :focus")) router.refresh();
        last.current = v.version;
      } catch {
        setLost(true);
      }
    };
    const t = setInterval(check, every);
    return () => clearInterval(t);
  }, [every, router]);
  return lost ? (
    <p role="alert" className="bg-bad-wash px-4 py-1.5 text-center text-sm text-bad">
      The app is not responding. What you see may be out of date.
    </p>
  ) : null;
}
export function AskNotify() {
  const [s, set] = useState<string | null>(null);
  useEffect(() => {
    queueMicrotask(() => set("Notification" in window ? Notification.permission : "unsupported"));
  }, []);
  return s === "default" ? (
    <button type="button" className="btn" onClick={async () => set(await Notification.requestPermission())}>
      Allow browser notifications
    </button>
  ) : (
    <p className="text-sm text-soft">
      {s === "granted" ? "This browser allows notifications." : s === "denied" ? "This browser blocks notifications. Change it in the site settings." : ""}
    </p>
  );
}
