"use client";

import { FileStack, Image as ImageIcon, Link2, MessageSquareText, Mic, Video } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n";

const TILES = [
  ["audio", Mic, "scan.audioDesc"],
  ["text", MessageSquareText, "scan.textDesc"],
  ["link", Link2, "scan.linkDesc"],
  ["image", ImageIcon, "scan.imageDesc"],
  ["video", Video, "scan.videoDesc"],
  ["case", FileStack, "scan.caseDesc"],
] as const;

export function KindTiles() {
  const { t, href } = useI18n();
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {TILES.map(([kind, Icon, desc]) => (
        <li key={kind}>
          <Link
            href={href(`/app/scan/${kind}`)}
            className="pressable flex h-full items-start gap-4 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-5 hover:border-[var(--accent-ink)]"
          >
            <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-ink)]">
              <Icon aria-hidden className="size-5" />
            </span>
            <span>
              <span className="block font-semibold">{t(`kinds.${kind}`)}</span>
              <span className="mt-1 block text-sm text-[var(--text-2)]">{t(desc)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
