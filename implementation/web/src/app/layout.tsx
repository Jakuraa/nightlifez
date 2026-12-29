import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Ga } from "@/components/Ga";
import { DemoModeBanner } from "@/components/DemoModeBanner";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { PwaRuntime } from "@/components/PwaRuntime";
import { ReportHost } from "@/components/report/ReportHost";
import { VisitTracker } from "@/components/VisitTracker";
import { SiteFooter } from "@/components/SiteFooter";
import { isDemoMode } from "@/lib/runtimeEnv";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0b0d14",
  viewportFit: "cover"
};

export const metadata: Metadata = {
  // Canonical and Open Graph URLs resolve against the public site (no new env var is required:
  // NEXT_PUBLIC_SITE_URL only overrides it).
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://nightlifez.com"),
  title: "nightlifez — discover. connect. experience.",
  description:
    "Discover and book live events, free RSVPs, exclusive access clubs, trips and creator drops on nightlifez.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/icons/icon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/icon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-48x48.png", sizes: "48x48", type: "image/png" }
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }]
  },
  openGraph: {
    title: "nightlifez — discover. connect. experience.",
    description:
      "Explore curated live events, free RSVPs, exclusive access clubs and creator drops on nightlifez.",
    siteName: "nightlifez",
    type: "website",
    images: [{ url: "/og-nightlifez.png", width: 1200, height: 630, alt: "nightlifez" }]
  }
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  const demoActive = isDemoMode();
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-[#f7f8fa] text-[#111319] antialiased selection:bg-[#ebf0ff] selection:text-[#1f4fe0]">
        <DemoModeBanner serverDemoMode={demoActive} />
        <div className="flex-1 pb-16 md:pb-0">{children}</div>
        <SiteFooter />
        <MobileBottomNav />
        <PwaRuntime />
        <VisitTracker />
        <Ga />
        <ReportHost />
      </body>
    </html>
  );
}
