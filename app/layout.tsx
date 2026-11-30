import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Claude Tracking — Claude Code Usage Monitor",
  description: "Privacy-conscious Claude Code usage analytics for engineering teams",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
