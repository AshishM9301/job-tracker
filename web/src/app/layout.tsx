import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Providers } from "./providers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Job Tracker",
  description: "Local-only job application tracker",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <div className="mx-auto max-w-6xl px-6 py-8">
            <header className="mb-8 flex items-center gap-6 border-b border-neutral-200 pb-4 dark:border-neutral-800">
              <span className="font-semibold tracking-tight">Job Tracker</span>
              <nav className="flex gap-4 text-sm text-neutral-600 dark:text-neutral-400">
                <a href="/" className="hover:underline">
                  Jobs
                </a>
                <a href="/board" className="hover:underline">
                  Board
                </a>
                <a href="/emails" className="hover:underline">
                  Sync
                </a>
              </nav>
            </header>
            <main>{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}
