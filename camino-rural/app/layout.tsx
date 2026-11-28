import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Enjambre Rural",
  description: "Logística compartida entre vecinos rurales.",
  icons: {
    icon: "/enjambre-rural.png",
    shortcut: "/enjambre-rural.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es-AR">
      <body className="antialiased">{children}</body>
    </html>
  );
}
