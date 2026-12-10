import type { Metadata } from "next";
import "@fontsource/poppins/latin-400.css";
import "@fontsource/poppins/latin-600.css";
import "./style.css";

export const metadata: Metadata = {
  title: "Tomada | Estúdio de anúncios",
  description: "Crie roteiros para os anúncios do seu negócio.",
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
