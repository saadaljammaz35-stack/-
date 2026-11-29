"use client";

import { notFound, useParams } from "next/navigation";
import { ScanForm } from "@/components/ScanForm";

const KINDS = ["audio", "video", "image", "text", "link", "case"] as const;
type Kind = (typeof KINDS)[number];

export default function ScanKindPage() {
  const { kind } = useParams<{ kind: string }>();
  if (!KINDS.includes(kind as Kind)) notFound();
  return <ScanForm kind={kind as Kind} />;
}
