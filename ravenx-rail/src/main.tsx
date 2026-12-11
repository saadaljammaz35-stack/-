import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import ClothingRailHero, { type ClothingRailHeroLabels, type RailGarment } from "@/components/ui/product-rail-gallery";
import "./index.css";

type Lang = "ar" | "en";

const IMG = {
  jerseyFront: "assets/kit/jersey-rail.webp",
  jerseyBack: "assets/kit/jersey-back.webp",
  jacketFront: "assets/kit/jacket-front.webp",
  jacketBack: "assets/kit/jacket-back.webp",
};

// Only what the owner's photos show. Price, sizes and the jacket's release are still to come.
const COPY: Record<Lang, { items: RailGarment[]; caption: string; labels: ClothingRailHeroLabels; rail: string }> = {
  ar: {
    rail: "شماعة RAVENX",
    caption: "مرّر على الشماعة، واضغط على أي قطعة تشوفها من قريب.",
    labels: { front: "قدّام", back: "ورا", close: "سكّر", show: "اعرض" },
    items: [
      {
        id: "ravenx-jersey",
        name: "جيرسي RAVENX الجديد",
        description: "شبك أسود عليه خدوش رمادية، وأكتافه بنفسجي، وعلى الكمّين علامة X. وعلى الظهر RAVENX وشعار الغراب.",
        tag: "قريّب",
        details: ["الياقة والأكمام بنفسجي", "علامة X على الكمّين", "خدوش مخلب بنفسجية وبيضا", "شعار الغراب على الصدر", "RAVENX والشعار على الظهر"],
        kind: "tee",
        color: "#15141B",
        image: IMG.jerseyFront,
        backImage: IMG.jerseyBack,
      },
      {
        id: "ravenx-jacket",
        name: "جاكيت RAVENX",
        description: "جاكيت أسود بسحّاب بنفسجي، وخط بنفسجي على كل كم، وشعار الغراب على الصدر.",
        details: ["سحّاب بنفسجي", "ياقة واقفة", "خط بنفسجي على الأكمام", "شعار الغراب على الصدر", "علامة X ورا الرقبة"],
        kind: "jacket",
        color: "#15141B",
        image: IMG.jacketFront,
        backImage: IMG.jacketBack,
      },
    ],
  },
  en: {
    rail: "The RAVENX rail",
    caption: "Brush the rail, then tap a piece to see it up close.",
    labels: { front: "Front", back: "Back", close: "Close", show: "Show" },
    items: [
      {
        id: "ravenx-jersey",
        name: "The new RAVENX jersey",
        description: "Black mesh with grey brush strokes, violet shoulders and an X on both sleeves. RAVENX and the raven crest across the back.",
        tag: "Soon",
        details: ["Violet collar and cuffs", "An X on both sleeves", "Violet and white claw slashes", "The raven crest on the chest", "RAVENX and the crest on the back"],
        kind: "tee",
        color: "#15141B",
        image: IMG.jerseyFront,
        backImage: IMG.jerseyBack,
      },
      {
        id: "ravenx-jacket",
        name: "The RAVENX jacket",
        description: "Black jacket with a violet zip, a violet stripe down each sleeve and the raven crest on the chest.",
        details: ["Violet zip", "Stand-up collar", "Violet sleeve stripes", "The raven crest on the chest", "An X at the back of the neck"],
        kind: "jacket",
        color: "#15141B",
        image: IMG.jacketFront,
        backImage: IMG.jacketBack,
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
  // The front/back switch only shows for a piece that has a real photo of its back.
  const onOpenChange = (index: number | null) => {
    const item = index === null ? undefined : c.items[index];
    document.documentElement.toggleAttribute("data-rail-no-back", !!item && !item.backImage);
  };
  return (
    <ClothingRailHero
      key={lang}
      items={c.items}
      hanger="matte"
      caption={c.caption}
      labels={c.labels}
      aria-label={c.rail}
      autoplay
      onOpenChange={onOpenChange}
    />
  );
}

const mount = document.getElementById("rx-rail");
if (mount) {
  document.documentElement.classList.add("dark");
  createRoot(mount).render(<StrictMode><Rail /></StrictMode>);
  mount.classList.add("is-ready");
}
