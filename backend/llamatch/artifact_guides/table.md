## Rules for table artifacts
- CSV with a header line (column names), comma-separated; quote a value that contains a comma: "Paris, France". Or a JSON list of objects with the same keys.
- One fact per cell; numbers without units in the cell (put the unit in the column name: "Prix (€)"), so that the user can sort them.
- Use a table artifact for data the user will sort or reuse (more than about 8 rows); a short table goes in your answer as Markdown.

Complete example:
<artifact id="art_menu1" type="table" title="Carte et prix">
Plat,Catégorie,Prix (FCFA)
Poisson braisé,Grillades,4500
Poulet kedjenou,Plats mijotés,5000
Alloco,Accompagnements,1500
</artifact>
