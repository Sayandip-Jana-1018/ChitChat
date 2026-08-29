import type { Metadata, Viewport } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import Script from "next/script";
import "./globals.css";

// The display face. Playfair is a high-contrast Didone built for large sizes --
// it earns its place on the wordmark, hero and empty states, and nowhere small.
const playfair = Playfair_Display({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "900"],
  style: ["normal", "italic"],
  variable: "--font-playfair",
  display: "swap",
});

// The interface face. A neutral grotesque with true UI weights and tabular
// figures, legible down to 11px where Playfair turns to mud. This is the body
// font for the entire app; the serif is applied deliberately via `.font-display`.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-ui",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ChitChat",
  description: "Real-time messenger with a glassmorphic twist.",
};

// viewport-fit=cover is what makes `env(safe-area-inset-*)` resolve to real
// values on notched phones; without it the safe-area tokens are all 0 and the
// composer sits under the home indicator. themeColor paints the browser chrome
// to match each theme so the status bar does not clash with the glass.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f7" },
    { media: "(prefers-color-scheme: dark)", color: "#1a1a1c" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${playfair.variable} ${inter.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <Script
          id="vellum-initial-theme"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
                const setAccent = (raw) => {
                  const hex = /^#[0-9a-f]{6}$/i.test(raw) ? raw.toUpperCase() : '#5227FF';
                  const r = parseInt(hex.slice(1, 3), 16) / 255; const g = parseInt(hex.slice(3, 5), 16) / 255; const b = parseInt(hex.slice(5, 7), 16) / 255;
                  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2; const d = max - min;
                  let h = d === 0 ? 0 : max === r ? ((g - b) / d) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
                  if (h < 0) h += 360; const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
                  const hsl = (hh, ss, ll) => { const c = (1 - Math.abs(2 * ll - 1)) * ss; const x = c * (1 - Math.abs((hh / 60) % 2 - 1)); const m = ll - c / 2; const q = hh < 60 ? [c,x,0] : hh < 120 ? [x,c,0] : hh < 180 ? [0,c,x] : hh < 240 ? [0,x,c] : hh < 300 ? [x,0,c] : [c,0,x]; return '#' + q.map(v => toHex((v + m) * 255)).join('').toUpperCase(); };
                  const lum = [r,g,b].map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); const contrast = lum[0] * .2126 + lum[1] * .7152 + lum[2] * .0722;
                  document.documentElement.style.setProperty('--accent', hex); document.documentElement.style.setProperty('--accent-fg', contrast > .38 ? '#101015' : '#FFFFFF'); document.documentElement.style.setProperty('--molten-color-1', hex); document.documentElement.style.setProperty('--molten-color-2', hsl(h, Math.max(.22, s * .78), .72)); document.documentElement.style.setProperty('--molten-color-3', hsl(h, Math.max(.08, s * .38), .94));
                };
                const savedMode = localStorage.getItem('theme_mode');
                let theme = savedMode === 'system'
                  ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
                  : (savedMode || localStorage.getItem('theme'));
                const bgMode = localStorage.getItem('background_mode');
                const isVideo = bgMode === 'world' || bgMode === 'chocolate' || bgMode === 'headphone' || bgMode === 'scroll';
                if (isVideo) theme = 'dark';
                document.documentElement.setAttribute('data-theme', theme);
                document.documentElement.setAttribute('data-reduce-motion', localStorage.getItem('reduce_motion') === 'true' ? 'true' : 'false');
                document.documentElement.setAttribute('data-background-mode', bgMode || 'metal');
                
                setAccent(localStorage.getItem('accent_hex') || '#5227FF');
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
