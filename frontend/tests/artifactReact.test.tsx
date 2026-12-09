import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { reactError } from "../src/artifacts/browserCheck.ts";
import { FRAME_CSP } from "../src/artifacts/frameCsp.ts";
import { frameDocument, hasPreview, readFrameMessage } from "../src/artifacts/frameDocument.ts";
import { clearLibraries, LIBRARY_URLS } from "../src/artifacts/libraries.ts";
import { assembleMiniApp, isMiniApp } from "../src/artifacts/miniApp.ts";
import { compileReact, REACT_MODULES, unknownModules } from "../src/artifacts/reactCompile.ts";
import ArtifactFrame from "../src/chat/ArtifactFrame.tsx";
import { server } from "./server.ts";

afterEach(() => clearLibraries());

const COUNTER = `import { useState } from "react";
import { Plus } from "lucide-react";

export default function Compteur(): JSX.Element {
  const [count, setCount] = useState<number>(0);
  return <button onClick={() => setCount(count + 1)}><Plus /> {count}</button>;
}`;

function metaPolicy(html: string) {
  return /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1].replace(/&quot;/g, '"');
}

describe("React components are compiled (step 37)", () => {
  it("JSX and TypeScript become plain JavaScript using the frame's modules", async () => {
    const compiled = await compileReact(COUNTER);
    if (!("code" in compiled)) throw new Error(compiled.error);
    expect(compiled.code).toMatch(/require\(["']react["']\)/);
    expect(compiled.code).toMatch(/require\(["']react\/jsx-runtime["']\)/);
    expect(compiled.code).toMatch(/exports\.\s*default = Compteur/);
    expect(compiled.code).not.toMatch(/<button|: JSX\.Element|<number>/);
    expect(unknownModules(compiled.code)).toEqual([]);
  });

  it("a JSX mistake gives its place", async () => {
    const compiled = await compileReact("export default function A() {\n  return <div><p>x</div>;\n}");
    expect(compiled).toEqual({ error: expect.stringMatching(/\(2:\d+\)/) });
  });

  it("a component named App without export default is still shown", async () => {
    const compiled = await compileReact("function Bouton() { return <b/>; }\nfunction App() { return <Bouton/>; }");
    expect("code" in compiled && compiled.code).toMatch(/exports\.\s*default = App/);
  });

  it("the browser's check names a module that is not there", async () => {
    expect(await reactError(COUNTER)).toBeNull();
    expect(await reactError('import { LineChart } from "recharts";\nexport default () => <LineChart/>;')).toBe(
      "le module « recharts » n'est pas disponible (disponibles : react, react-dom, lucide-react ; Tailwind est déjà chargé).",
    );
    expect(await reactError("export default () => <div>")).toMatch(/\(1:\d+\)/);
  });
});

describe("the document of a React component (step 37)", () => {
  const libraries = [...REACT_MODULES.map((name) => `/* ${name} */`), "/* tailwind */"];

  it("gives the libraries as modules, then Tailwind, then the component, without 'unsafe-eval'", () => {
    expect(hasPreview("react")).toBe(true);
    expect(LIBRARY_URLS.react).toHaveLength(REACT_MODULES.length + 1);
    const html = frameDocument("react", COUNTER, {
      libraries,
      compiled: { code: 'exports.default = 1; var s = "</script><script>alert(1)</script>";' },
    });
    expect(metaPolicy(html)).toBe(FRAME_CSP);
    const places = [
      ...REACT_MODULES.map((name) => html.indexOf(`define("${name}", function (module, exports, require) {\n/* ${name} */`)),
      html.indexOf("<script>/* tailwind */</script>"),
      html.indexOf('define("artifact"'),
      html.indexOf("createRoot(root"),
    ];
    expect(places.every((place) => place > 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(html).not.toContain("</script><script>alert(1)");
    expect(html).toContain('<div id="root"></div>');
  });

  it("a component that does not compile shows why, and nothing of it runs", () => {
    const html = frameDocument("react", "<div>", { libraries, compiled: { error: "Unexpected token (1:5)" } });
    expect(html).not.toContain('define("artifact"');
    expect(html).toContain('"compileError":"Unexpected token (1:5)"');
  });

  it("is shown once compiled", async () => {
    server.use(http.get("*/node_modules/*", () => HttpResponse.text("/* lib */")));
    render(<ArtifactFrame type="react" content={COUNTER} title="Compteur" />);
    await waitFor(() => expect(screen.getByTitle("Aperçu : Compteur")).toBeInTheDocument(), { timeout: 5000 });
  });
});

describe("mini-applications (step 37)", () => {
  const app = JSON.stringify({
    files: {
      "index.html":
        '<html><head><link rel="stylesheet" href="./style.css"><link rel="icon" href="x.png"></head>' +
        '<body><img src="logo.svg" alt="Logo"><script src="app.js"></script><script src="manque.js"></script></body></html>',
      "style.css": "h1 { color: red; } /* </style><script>alert(1)</script> */",
      "app.js": 'document.title = "</script><script>alert(2)</script>";',
      "logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>',
    },
  });

  it("are put back into one page", () => {
    expect(isMiniApp(app)).toBe(true);
    expect(isMiniApp("<!DOCTYPE html><p>{x}</p>")).toBe(false);
    const result = assembleMiniApp(app);
    if (!("html" in result)) throw new Error(result.error);
    expect(result.html).toContain("<style>h1 { color: red; } /* <\\/style><script>alert(1)</script> */</style>");
    expect(result.html).toContain('<link rel="icon" href="x.png">'); // not a file of the app
    expect(result.html).toContain('<script>document.title = "\\u003c/script><script>alert(2)\\u003c/script>";</script>');
    expect(result.html).toContain('<script src="manque.js"></script>'); // missing: left (and blocked)
    expect(result.html).toContain('src="data:image/svg+xml;charset=utf-8,%3Csvg');
  });

  it("say what is wrong with them", () => {
    expect(assembleMiniApp('{"files": {"index.html": "a",}}')).toMatchObject({ error: "json" });
    expect(assembleMiniApp('{"pages": {}}')).toEqual({ error: "shape" });
    expect(assembleMiniApp('{"files": {"index.html": 1}}')).toEqual({ error: "shape" });
    expect(assembleMiniApp('{"files": {"app.js": "1"}}')).toEqual({ error: "index" });
    expect(assembleMiniApp('{"files": {"accueil.html": "<p>ok</p>"}}')).toEqual({ html: "<p>ok</p>" });
    const html = frameDocument("html", '{"files": {"app.js": "<b>"}}');
    expect(html).toContain('<p id="artifact-error" role="alert">Invalid application: index.html is missing</p>');
  });
});

it("only the frame's own messages are accepted (step 37)", () => {
  expect(readFrameMessage({ type: "artifact:error", message: "x" })).toEqual({ type: "artifact:error", message: "x" });
  for (const data of [
    { type: "artifact:render", html: "<p>" },
    { type: "artifact:navigate", url: "https://x.org" },
    { type: "artifact:error", message: 3 },
    "artifact:error",
    null,
  ])
    expect(readFrameMessage(data)).toBeNull();
});
