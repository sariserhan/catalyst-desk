import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: { default: "Catalyst Desk", template: "%s · Catalyst Desk" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
