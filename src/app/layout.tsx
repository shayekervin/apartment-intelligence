import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Apartment Intelligence — Locator OS & AI Renter Concierge",
    template: "%s | Apartment Intelligence",
  },
  description:
    "Modern operating system for independent apartment locators and grounded AI apartment concierge for Dallas–Fort Worth renters.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-background text-foreground font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
