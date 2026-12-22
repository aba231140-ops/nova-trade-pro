
import "./globals.css";

export const metadata = {
  title: "NOVA TRADE PRO | Next Generation Trading",
  description:
    "NOVA TRADE PRO — Une nouvelle génération de plateforme multi-marchés, d'analyse et de trading.",
  applicationName: "NOVA TRADE PRO",
  themeColor: "#070914",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#070914",
};

export default function RootLayout({ children }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
