# RAVENX rail

The clothing rail on the RAVENX site, as a small React + TypeScript + Tailwind island using the shadcn layout
(`components.json`, `src/components/ui`, `src/lib/utils.ts`).

The site itself stays plain HTML. This project builds two files into `../ravenx-esports/assets/rail/`
(`rail.js`, `rail.css`), and the page loads them only when the rail section gets close.

```
npm install
npm run build
```

- The component: `src/components/ui/product-rail-gallery.tsx`
- What hangs on the rail, in Arabic and English: `src/main.tsx`
- Photos: `../ravenx-esports/assets/kit/`. A cut-out on a transparent 800 x 1141 canvas, collar at the top, so the drawn hanger lines up.
- Adding `backImage` to the kit in `src/main.tsx` brings back the front/back switch in the detail view.
