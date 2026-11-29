"use client";

import { useParams } from "next/navigation";
import { AnalysisView } from "@/components/ResultView";

export default function AnalysisPage() {
  const { id } = useParams<{ id: string }>();
  return <AnalysisView id={id} />;
}
