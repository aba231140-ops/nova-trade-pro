
import "./globals.css";

export const metadata = {
  title: "NOVA TRADE PRO | Next Generation Trading",
  description:
    "Trade smarter with NOVA TRADE PRO. Your next-generation multi-asset trading platform.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
