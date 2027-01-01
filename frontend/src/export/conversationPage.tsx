/**
 * A conversation as a web page that works on its own (step 66): one file, opened offline
 * anywhere, printed (or saved as a PDF) by the browser. Made here, in the browser, by the code
 * that already draws the answers: nothing is sent. The page runs no script and loads nothing:
 * styles, fonts and images are written inside.
 */
import { renderToStaticMarkup } from "react-dom/server";
import katexCss from "../../node_modules/katex/dist/katex.min.css?raw";
import { readArtifact } from "../api/artifacts.ts";
import { attachmentUrl, isImageType } from "../api/attachments.ts";
import { type Conversation, getConversation } from "../api/conversations.ts";
import { captureImage, fileBase, saveFile } from "../artifacts/artifactExport.ts";
import { dataUrl } from "../artifacts/dataUrl.ts";
import { FRAMED_TYPES } from "../artifacts/frameDocument.ts";
import { fontData, readFont } from "../artifacts/libraries.ts";
import { chartCardConfig } from "../cards/chartConfig.ts";
import { frameLabels } from "../chat/frameLabels.ts";
import { formatDate } from "../i18n/format.ts";
import i18n, { currentLanguage } from "../i18n/index.ts";
import markdownCss from "../styles/markdown.css?raw";
import tokensCss from "../styles/tokens.css?raw";
import { answerPieces, answerTexts, artifactKey, chartKey, pictureKey, type Ready } from "./answerPieces.ts";
import pageCss from "./page.css?raw";
import { ConversationBody } from "./pageParts.tsx";

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const VIEWPORT = "width=device-width, initial-scale=1";
/** Width a visual is drawn at: about the reading column. */
const VISUAL_WIDTH = 720;
const PICTURE = /^data:image\/(png|svg\+xml)[;,]/;

const katexFonts = import.meta.glob<string>("../../node_modules/katex/dist/fonts/*.woff2", {
  query: "?url",
  import: "default",
  eager: true,
});

/** KaTeX's styles with its fonts inside. */
async function formulaCss(): Promise<string> {
  const fonts = new Map<string, string>();
  await Promise.all(
    Object.entries(katexFonts).map(async ([path, url]) => {
      fonts.set(path.slice(path.lastIndexOf("/") + 1), await readFont(url));
    }),
  );
  return katexCss.replace(/src:url\(fonts\/([\w-]+\.woff2)\)[^;}]*/g, (_all, name: string) => {
    return `src:url(${fonts.get(name) ?? "data:,"}) format("woff2")`;
  });
}

/** Reads the artifacts and images the branch shows, and draws what is drawn. What cannot be is
 * left out: the page then shows its text. */
async function prepare(conversation: Conversation): Promise<Ready> {
  const ready: Ready = { artifacts: new Map(), pictures: new Map(), images: new Map() };
  const labels = frameLabels(i18n.getFixedT(currentLanguage(), "chat"));
  const draw = async (key: string, ...drawing: Parameters<typeof captureImage>) => {
    if (ready.pictures.has(key)) return;
    try {
      const picture = await captureImage(...drawing);
      if (PICTURE.test(picture.data)) ready.pictures.set(key, picture);
    } catch {
      // shown as text
    }
  };
  // One after the other: a drawing may hold megabytes of libraries.
  for (const message of conversation.messages) {
    for (const file of message.attachments.filter((a) => isImageType(a.mime_type))) {
      try {
        const response = await fetch(attachmentUrl(file.id), { credentials: "same-origin" });
        if (response.ok) ready.images.set(file.id, dataUrl(await response.arrayBuffer(), file.mime_type));
      } catch {
        // its name is shown
      }
    }
    if (message.role !== "assistant") continue;
    for (const piece of answerTexts(message).flatMap(answerPieces)) {
      if (piece.kind === "visual") {
        const { type, content } = piece;
        await draw(pictureKey(type, content), type, content, "png", labels, VISUAL_WIDTH);
      } else if (piece.kind === "card" && piece.card.kind === "chart") {
        const chart = JSON.stringify(chartCardConfig(piece.card.data, "light"));
        await draw(chartKey(piece.card), "chartjs", chart, "png", labels, VISUAL_WIDTH);
      } else if (piece.kind === "artifact") {
        const key = artifactKey(piece.id, piece.version);
        if (ready.artifacts.has(key)) continue;
        try {
          const artifact = await readArtifact(piece.id, piece.version);
          ready.artifacts.set(key, artifact);
          const { type, content } = artifact;
          if (FRAMED_TYPES.has(type)) await draw(pictureKey(type, content), type, content, "png", labels);
        } catch {
          // « Artefact introuvable »
        }
      }
    }
  }
  return ready;
}

/** The page of a conversation (the branch being shown). */
export async function conversationPage(conversation: Conversation, now = new Date()): Promise<string> {
  const lang = currentLanguage();
  const [ready, font] = await Promise.all([prepare(conversation), fontData()]);
  const body = renderToStaticMarkup(
    <ConversationBody
      conversation={conversation}
      ready={ready}
      lang={lang}
      t={i18n.getFixedT(lang, "chat")}
      documents={i18n.getFixedT(lang, "documents")}
      exportedOn={i18n.t("layout:conversations.exported_on", { date: formatDate(now, { dateStyle: "long" }) })}
    />,
  );
  const styles = [
    font && `@font-face { font-family: "Google Sans Flex Variable"; src: url(${font}) format("woff2"); font-weight: 100 1000; }`,
    body.includes('class="katex') && (await formulaCss()),
    [tokensCss, pageCss, markdownCss].join("\n").replace(/\/\*[\s\S]*?\*\/\s*/g, ""), // without their comments
  ].filter(Boolean);
  const head = renderToStaticMarkup(
    <head>
      <meta charSet="utf-8" />
      <meta httpEquiv="Content-Security-Policy" content={PAGE_CSP} />
      <meta name="viewport" content={VIEWPORT} />
      <title>{conversation.title}</title>
      <style dangerouslySetInnerHTML={{ __html: styles.join("\n") }} />
    </head>,
  );
  return `<!DOCTYPE html>\n<html lang="${lang}" data-theme="light">${head}<body>${body}</body></html>\n`;
}

/** Makes the page and hands it to the browser's downloads; returns the file's name. */
export async function savePage(id: string): Promise<string> {
  const conversation = await getConversation(id);
  const name = `llamatch-${fileBase(conversation.title, "conversation")}.html`;
  saveFile(name, new Blob([await conversationPage(conversation)], { type: "text/html;charset=utf-8" }));
  return name;
}
