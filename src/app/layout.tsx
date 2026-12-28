import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Apartment Intelligence — Locator OS & AI Renter Concierge",
    template: "%s | Apartment Intelligence",
  },
  ...(process.env.PAI_ISOLATED_PREVIEW === "1" ? { robots: { index: false, follow: false } } : {}),
  description:
    "Modern operating system for independent apartment locators and grounded AI apartment concierge for Dallas–Fort Worth renters.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-background text-foreground font-sans antialiased">
        {process.env.PAI_ISOLATED_PREVIEW === "1" && (
          <div role="status" className="bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-950">
            Review preview · disposable fictional data only. Do not enter real renter details or passwords. Changes may not persist.
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
