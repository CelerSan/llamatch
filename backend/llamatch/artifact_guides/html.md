## Rules for html artifacts
- A complete page: <!DOCTYPE html>, <html>, <head> with <meta charset="utf-8"> and <title>, <body>. One file: styles in <style>, code in <script> at the end of <body>.
- Nothing from the internet: no CDN (no Tailwind, Bootstrap, jQuery, Google Fonts…), no fetch, no form sent anywhere. The page runs alone in an isolated frame.
- Colours and font: use Llamatch's CSS variables so the page follows the light or dark theme: var(--bg), var(--fg), var(--fg-muted), var(--surface), var(--border), var(--font-sans), and the palette var(--c-teal), var(--c-teal-soft), var(--c-teal-text) (also blue, amber, red, purple, green, gray).
- Width: the page must work from 320 px wide (phone) to 1200 px; no fixed widths above 320 px, no position: fixed.
- No alert(), confirm() or prompt(), no localStorage: show messages in the page.
- Interactive pages: every control has a visible label; computed values are rounded and shown with their unit.

A bigger application may be split into files: the content of the html artifact is then JSON (and only JSON) `{"files": {"index.html": "…", "style.css": "…", "app.js": "…"}}`. index.html links them as usual (`<link rel="stylesheet" href="style.css">`, `<script src="app.js"></script>`, `<img src="logo.svg">`): Llamatch puts them back into the page. Classic scripts only (no `import` between files). Use one page instead when the code is short.

Complete example:
<artifact id="art_tip1" type="html" title="Partage de l'addition">
<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Partage de l'addition</title>
<style>
body { font-family: var(--font-sans); padding: 16px; }
label { display: block; margin: 8px 0 4px; color: var(--fg-muted); }
input { font: inherit; padding: 6px 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--fg); }
.result { margin-top: 16px; padding: 12px; border-radius: 8px; background: var(--c-teal-soft); color: var(--c-teal-text); font-size: 20px; }
</style></head>
<body>
<label for="total">Total (FCFA)</label><input id="total" type="number" value="24000" min="0">
<label for="people">Convives</label><input id="people" type="number" value="4" min="1">
<p class="result" id="result"></p>
<script>
const total = document.getElementById("total"), people = document.getElementById("people");
function update() {
  const share = Math.round(Number(total.value) / Math.max(1, Number(people.value)));
  document.getElementById("result").textContent = "Par personne : " + share.toLocaleString("fr-FR") + " FCFA";
}
total.addEventListener("input", update); people.addEventListener("input", update); update();
</script>
</body>
</html>
</artifact>
