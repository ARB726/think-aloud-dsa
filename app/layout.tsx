import type { Metadata, Viewport } from "next";
import "../web/style.css";

export const metadata: Metadata = {
  title: "Think Aloud · Your interview studio",
  description:
    "A focused space to solve original Python problems, explain your reasoning, and build interview confidence.",
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = {
  themeColor: "#112a28",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
