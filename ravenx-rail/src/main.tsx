import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import ClothingRailHero, { type ClothingRailHeroLabels, type RailGarment } from "@/components/ui/product-rail-gallery";
import "./index.css";

type Lang = "ar" | "en";

// Only facts visible in the owner's photos. Price, sizes and a back photo are still to come.
const COPY: Record<Lang, { items: RailGarment[]; caption: string; cta: string; labels: ClothingRailHeroLabels; rail: string }> = {
  ar: {
    rail: "شماعة RAVENX",
    caption: "مرّر على الشماعة، واضغط على الجيرسي تشوفه من قريب.",
    cta: "خلك أول من يلبسه",
    labels: { front: "قدّام", back: "ورا", close: "سكّر", show: "اعرض" },
    items: [
      {
        id: "ravenx-kit",
        name: "جيرسي RAVENX الجديد",
        description: "شبك أسود عليه خدوش رمادية، وأكتافه بنفسجي، وعلى الكمّين علامة X.",
        tag: "قريّب",
        details: ["الياقة والأكمام بنفسجي", "علامة X على الكمّين", "خدوش مخلب بنفسجية وبيضا", "شعار الغراب على الصدر"],
        kind: "tee",
        color: "#15141B",
        image: "assets/kit/jersey-rail.webp",
      },
    ],
  },
  en: {
    rail: "The RAVENX rail",
    caption: "Brush the rail, then tap the kit to see it up close.",
    cta: "Be first to wear it",
    labels: { front: "Front", back: "Back", close: "Close", show: "Show" },
    items: [
      {
        id: "ravenx-kit",
        name: "The new RAVENX kit",
        description: "Black mesh with grey brush strokes, violet shoulders and an X on both sleeves.",
        tag: "Soon",
        details: ["Violet collar and cuffs", "An X on both sleeves", "Violet and white claw slashes", "The raven crest on the chest"],
        kind: "tee",
        color: "#15141B",
        image: "assets/kit/jersey-rail.webp",
      },
    ],
  },
};

const readLang = (): Lang => (document.documentElement.lang === "en" ? "en" : "ar");

function Rail() {
  const [lang, setLang] = useState<Lang>(readLang);
  useEffect(() => {
    const onLang = () => setLang(readLang());
    document.addEventListener("rx:lang", onLang);
    return () => document.removeEventListener("rx:lang", onLang);
  }, []);
  const c = COPY[lang];
  return (
    <ClothingRailHero
      key={lang}
      items={c.items}
      hanger="matte"
      caption={c.caption}
      labels={c.labels}
      aria-label={c.rail}
      autoplay
      action={<a className="btn" href="#waitlist">{c.cta}</a>}
    />
  );
}

const mount = document.getElementById("rx-rail");
if (mount) {
  document.documentElement.classList.add("dark");
  if (!COPY.ar.items.some((item) => item.backImage)) document.documentElement.setAttribute("data-rail-no-back", "");
  createRoot(mount).render(<StrictMode><Rail /></StrictMode>);
  mount.classList.add("is-ready");
}
