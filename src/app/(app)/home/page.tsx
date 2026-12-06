import type { Metadata } from "next";
import { FernHome } from "@/components/fern/fern-home";

export const metadata: Metadata = { title: "Fern" };

export default function HomePage() {
  return <FernHome />;
}
