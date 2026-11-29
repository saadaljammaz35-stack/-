// Shared header/footer/icons for the MISBAR 2027 posters.
// ZAYD logo: drop the official file at assets/brand/zayd-logo.png and re-render; until then a
// plain typographic team name is shown (no logo is invented).
(function () {
  const b = document.body;
  const total = b.dataset.total || "08";
  window.icon = function (name, size, stroke) {
    const s = size || 28;
    const w = stroke || 1.8;
    const inner = (window.ICONS || {})[name] || "";
    return `<svg class="icon" viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  };
  document.querySelectorAll("[data-icon]").forEach((el) => {
    el.insertAdjacentHTML("afterbegin", window.icon(el.dataset.icon, +(el.dataset.size || 28), +(el.dataset.stroke || 1.8)));
  });
  const zayd = `<div class="zayd" id="zayd">
      <img src="../assets/brand/zayd-logo.png" alt="ZAYD" onerror="this.parentElement.classList.add('text-only');this.remove()">
      <span class="z-ar">فريق زَيْد</span><span class="z-sep"></span><span class="z-en">ZAYD<br>INNOVATION TEAM</span>
    </div>`;
  window.ZAYD_LOCKUP = zayd;
  if (!b.hasAttribute("data-noheader")) {
    const frame = document.querySelector(".frame");
    frame.insertAdjacentHTML("afterbegin", `<header class="hdr">
        <div class="brand"><div class="plate"><img src="../assets/brand/bayyinah-logo-original.png" alt="شعار بَيِّنة BAYYINAH"></div>
          <div class="bname"><b>بَيِّنة</b><span>BAYYINAH</span></div></div>
        <div class="idx"><b>${b.dataset.idx}</b> <span>/ ${total}</span></div>
        ${zayd}
      </header>`);
  }
  document.body.insertAdjacentHTML("beforeend", `<footer class="ftr">
      <span>بَيِّنة × فريق زَيْد · مسابقة مسبار 2027</span>
      <span class="en">BAYYINAH × ZAYD · MISBAR 2027 · SAUDI ARABIA</span>
      <span>${b.dataset.topic || ""}</span>
    </footer>`);
  const style = document.createElement("style");
  style.textContent = `.zayd:not(.text-only) .z-ar, .zayd:not(.text-only) .z-sep, .zayd:not(.text-only) .z-en { display: none; }`;
  document.head.appendChild(style);
  // readiness flag for the renderer: fonts + every image settled
  // (listeners, not on* properties: overwriting onerror would break the ZAYD logo fallback)
  Promise.all([document.fonts.ready, ...[...document.images].map((im) => (im.complete ? 1 : new Promise((r) => {
    im.addEventListener("load", r, { once: true }); im.addEventListener("error", r, { once: true });
  })))])
    .then(() => requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; })));
})();
