import type { Metadata } from "next";
import "./globals.css";
import "./lib/envSetup";
import { OrchardAnalytics } from "./lib/orchardEvents";
import { voiceAvailable } from "./lib/voiceBudget";

export const metadata: Metadata = {
  metadataBase: new URL("https://www.gameorchard.beer"),
  title: "Game Orchard | Three-Round AI Voice Game",
  description:
    "Hold to talk your way through three quick rounds with an AI host. Woo aliens, sell a lemon or befriend a paranoid turkey. Play in your browser with a microphone.",
  referrer: "strict-origin",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Game Orchard | Talk Your Way Out of Anything",
    description:
      "Woo aliens, sell a lemon, befriend a paranoid turkey. Quick, witty, and slightly unhinged—powered by realtime AI.",
    url: "https://www.gameorchard.beer",
    siteName: "Game Orchard",
    images: [
      {
        url: "/og-image.png",
        width: 3016,
        height: 1642,
        alt: "Game Orchard",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Game Orchard | Talk Your Way Out of Anything",
    description:
      "Woo aliens, sell a lemon, befriend a paranoid turkey. Quick, witty, and slightly unhinged—powered by realtime AI.",
    images: ["/og-image.png"],
  },
  icons: {
    icon: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`antialiased`}>
        {children}
        <OrchardAnalytics gamesAvailable={voiceAvailable()} />
      </body>
    </html>
  );
}
