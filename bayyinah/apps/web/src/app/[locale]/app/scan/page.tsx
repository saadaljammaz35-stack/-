"use client";

import { KindTiles } from "@/components/KindTiles";
import { useI18n } from "@/lib/i18n";

export default function ScanChooser() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <h1 className="display text-2xl font-bold">{t("scan.title")}</h1>
      <p className="text-[var(--text-2)]">{t("scan.choose")}</p>
      <KindTiles />
    </div>
  );
}
