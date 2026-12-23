import type { Metadata } from "next";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { Providers } from "@/components/providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie — Your cravings. Your Genie. Your rules.",
  description: "Tell Genie what you’re craving. We’ll find the perfect meal.",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Providers><Suspense fallback={<div className="loading-page">Opening Twiggy Genie…</div>}><Shell>{children}</Shell></Suspense></Providers></body>
    </html>
  );
}
