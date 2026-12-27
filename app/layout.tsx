import type { Metadata, Viewport } from "next";
import { Overpass } from "next/font/google";
import "./globals.css";

const overpass = Overpass({ variable: "--font-overpass", subsets: ["latin", "latin-ext"] });

const title = "Trace: draw a route, run it";
const description =
  "Draw a line on the map and Trace fits it to real roads and paths. Or ask for a loop of any distance. Send it to your watch, no account needed.";

export const metadata: Metadata = {
  // Netlify sets URL at build time.
  metadataBase: new URL(process.env.URL ?? "http://localhost:3000"),
  title,
  description,
  openGraph: { title, description, type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#17231f" },
  ],
};

/** Runs before first paint, so a dark-theme visitor never sees a white flash. */
const themeScript = `try{var t=(JSON.parse(localStorage.getItem("trace.prefs.v1"))||{}).theme}catch(e){}
document.documentElement.dataset.theme=t==="light"||t==="dark"?t:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${overpass.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="h-full overflow-hidden bg-well font-sans text-ink">{children}</body>
    </html>
  );
}
