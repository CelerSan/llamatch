## Rules for mermaid artifacts
- Only Mermaid text: no ```mermaid fence, no HTML, no %%{init}%% block (Llamatch sets the theme and colours).
- Start with the diagram kind: `flowchart TD` (top-down) or `flowchart LR` (left-right), `sequenceDiagram`, `classDiagram`, `stateDiagram-v2`, `erDiagram`, `gantt`, `pie`, `mindmap`, `timeline`.
- Node ids are short words without spaces or accents (A, cmd, kitchen); put the visible label in brackets: `cmd[Commande du client]`. Quote labels that contain ( ) : ; , or #: `cmd["Commande (sur place)"]`.
- Arrows: `-->`, with a label `-->|oui|`. At most about 15 nodes; split a bigger diagram in two.
- Labels short (under 30 characters), in the user's language. Explanations go in your answer, not in the diagram.

Complete example:
<artifact id="art_flow1" type="mermaid" title="Parcours d'une commande">
flowchart LR
  client[Client] -->|commande| salle[Serveur]
  salle --> cuisine[Cuisine]
  cuisine -->|plat prêt| salle
  salle -->|addition| caisse{Paiement}
  caisse -->|espèces| fin[Fin]
  caisse -->|mobile money| fin
</artifact>
