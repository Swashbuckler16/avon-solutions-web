import type { Metadata } from "next";
import "./globals.css";
import "./workspace.css";
import "./dark-workspace.css";
import "./cloudhandz.css";

export const metadata: Metadata = {
  title: "Cloudhandz | Operations workspace",
  description:
    "A clearer way to manage your shipping operations. Local development workspace.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
