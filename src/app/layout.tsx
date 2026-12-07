import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { UndoProvider } from "@/components/providers/undo";
import { ToastProvider } from "@/components/ui/toast";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Canopy", template: "%s · Canopy" },
  description: "Share, review and approve creative work — a calm studio for visual feedback.",
  applicationName: "Canopy",
  // Opened from the iPhone home screen it runs full screen, with the clock and battery on the eggshell bar.
  appleWebApp: { capable: true, title: "Canopy", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Lets the layout reach under the iPhone notch and home bar; the phone shell pads with safe-area insets.
  viewportFit: "cover",
  themeColor: "#faf9f6",
};

const INSTALL_PROMPT_CATCHER =
  'addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__canopyInstallPrompt=e});';

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        {/* Chrome can offer to install before the app's code loads; hold the offer for Install Canopy (shell/install.tsx). */}
        <script dangerouslySetInnerHTML={{ __html: INSTALL_PROMPT_CATCHER }} />
      </head>
      <body className="h-full bg-canvas text-ink">
        <ToastProvider>
          <UndoProvider>{children}</UndoProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
