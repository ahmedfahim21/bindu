import { themeBootScript } from "@/lib/theme";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
export const metadata: Metadata = {
  title: "Bindu",
  description: "Your personal assistant that keeps working.",
  icons: { apple: "/bindu-apple.png", icon: { url: "/bindu.svg", type: "image/svg+xml", sizes: "any" } },
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en" data-style="doodle" className="h-full antialiased" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /></head>
    <body className="min-h-full">{children}</body>
  </html>;
}
