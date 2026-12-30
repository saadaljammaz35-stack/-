// node tests/ui/render.cjs <folder with *.json> [background.png]  -> يرسم كل لقطة واجهة إلى PNG ويطبع أي نص مقطوع أو زر خارج الشاشة.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
(async () => {
  const dir = path.resolve(process.argv[2]), fonts = process.env.UI_FONTS;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  const browser = await chromium.launch();
  const face = fonts ? [500, 700].map(w => ['arabic', 'latin'].map(k => { const f = path.join(fonts, `${k}-${w}.woff2`); return `@font-face{font-family:UI;font-weight:${w === 500 ? '100 600' : '700 900'};src:url(data:font/woff2;base64,${fs.readFileSync(f).toString('base64')});${k === 'arabic' ? 'unicode-range:U+0600-06FF,U+FB50-FEFF' : ''}}`; }).join('')).join('') : '';
  let bad = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (files.length) {
      const file = files.shift(), data = JSON.parse(fs.readFileSync(path.join(dir, file)));
      const page = await browser.newPage({ viewport: { width: data.width, height: data.height } });
      page.on('pageerror', e => { bad++; console.log(file, 'ERROR', e.message); });
      await page.setContent(`<style>${face}*{margin:0}body{background:linear-gradient(#5a7c9c,#c9a878 55%,#8d7350);font-family:UI,'DejaVu Sans',sans-serif;overflow:hidden}</style>`);
      await page.addScriptTag({ path: path.join(__dirname, 'layout.js') });
      await page.evaluate(() => Promise.all(['500 16px UI', '700 16px UI'].flatMap(f => [document.fonts.load(f, 'س'), document.fonts.load(f, 'a')])));
      const report = await page.evaluate(d => window.render(d), data);
      for (const line of new Set(report)) { bad++; console.log(file, line); }
      await page.screenshot({ path: path.join(dir, file.replace('.json', '.png')) });
      await page.close();
    }
  }));
  await browser.close();
  console.log(`ui layout: ${bad} problems`);
  process.exit(bad ? 1 : 0);
})();
