import type { ReactNode } from "react";
import { TopNav } from "../components/top-nav";
import "./globals.css";

export const metadata = {
  title: "shortTrading",
  description: "Local MVP for short-opportunity discovery, risk review, and broker execution."
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <TopNav />
        <div id="main-content">{children}</div>
      </body>
    </html>
  );
}
