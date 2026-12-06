import "./globals.css";
import localFont from "next/font/local";
import { ThemeProvider } from "@/components/ui/theme-provider";

const anek = localFont({
  src: "./fonts/AnekLatin-Variable.ttf",
  weight: "100 800",
  display: "swap",
  variable: "--font-sms",
});

export const metadata = { title: "SMS | School Management System", description: "School Management System" };
export const viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F7F7F4" }, { media: "(prefers-color-scheme: dark)", color: "#0F1522" }] };
export default function RootLayout({children}:{children:React.ReactNode}){
  return <html lang="en" className={anek.variable} suppressHydrationWarning><body><ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>{children}</ThemeProvider></body></html>;
}
