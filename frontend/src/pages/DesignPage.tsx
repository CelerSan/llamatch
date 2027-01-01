import {
  Copy,
  Ellipsis,
  Lightbulb,
  Moon,
  Pencil,
  Plus,
  Send,
  Settings,
  Sun,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useAuth } from "../auth/AuthContext.ts";
import Logo from "../components/Logo.tsx";
import Avatar from "../components/ui/Avatar.tsx";
import Badge from "../components/ui/Badge.tsx";
import Button from "../components/ui/Button.tsx";
import Collapsible from "../components/ui/Collapsible.tsx";
import Dialog from "../components/ui/Dialog.tsx";
import DropdownMenu from "../components/ui/DropdownMenu.tsx";
import IconButton from "../components/ui/IconButton.tsx";
import SegmentedControl from "../components/ui/SegmentedControl.tsx";
import Select from "../components/ui/Select.tsx";
import Spinner from "../components/ui/Spinner.tsx";
import Switch from "../components/ui/Switch.tsx";
import TextArea from "../components/ui/TextArea.tsx";
import TextField from "../components/ui/TextField.tsx";
import { useToast } from "../components/ui/toastContext.ts";
import Tooltip from "../components/ui/Tooltip.tsx";
import { canSeeDesignPage } from "../designAccess.ts";
import { applyTheme, effectiveTheme } from "../theme/theme.ts";

const COLOR_GROUPS: { title: string; tokens: string[] }[] = [
  { title: "Surfaces", tokens: ["bg", "surface", "surface-muted", "surface-hover"] },
  { title: "Texte et bordures", tokens: ["fg", "fg-muted", "border", "border-strong"] },
  {
    title: "Accent Llamatch",
    tokens: ["accent", "accent-hover", "accent-fg", "accent-soft", "accent-strong", "focus"],
  },
  {
    title: "États",
    tokens: [
      "success",
      "success-soft",
      "warning",
      "warning-soft",
      "danger",
      "danger-soft",
      "info",
      "info-soft",
    ],
  },
];

const TYPE_SCALE = [
  ["text-3xl", "Titre de page"],
  ["text-2xl", "Titre de section"],
  ["text-xl", "Sous-titre"],
  ["text-lg", "Texte mis en avant"],
  ["text-base", "Texte courant de l'interface"],
  ["text-sm", "Libellés, boutons, menus"],
  ["text-xs", "Mentions discrètes"],
] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = `design-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="space-y-4">
      <h2 id={id} className="text-xl font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Demo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">{label}</p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/** Shows the swatches with the colours of one theme, whatever the page theme is. */
function ThemePanel({ theme }: { theme: "light" | "dark" }) {
  return (
    <div
      data-theme={theme}
      className="space-y-5 rounded-xl border border-border bg-bg p-5 text-fg"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{theme === "light" ? "Thème clair" : "Thème sombre"}</h3>
        <Logo size={24} />
      </div>
      {COLOR_GROUPS.map((group) => (
        <div key={group.title} className="space-y-2">
          <p className="text-sm text-fg-muted">{group.title}</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {group.tokens.map((token) => (
              <li key={token} className="space-y-1">
                <div
                  className="h-10 rounded-md border border-border"
                  style={{ backgroundColor: `var(--ll-${token})` }}
                />
                <code className="block text-xs text-fg-muted">{token}</code>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ComponentsShowcase() {
  const notify = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [lastAction, setLastAction] = useState("aucune");
  const [mode, setMode] = useState<"confirm" | "auto" | "forbidden">("confirm");
  return (
    <div className="space-y-8">
      <Demo label="Boutons">
        <Button icon={<Send size={16} aria-hidden />}>Envoyer</Button>
        <Button variant="secondary">Annuler</Button>
        <Button variant="ghost" icon={<Plus size={16} aria-hidden />}>
          Nouvelle conversation
        </Button>
        <Button variant="danger" icon={<Trash2 size={16} aria-hidden />}>
          Supprimer
        </Button>
        <Button size="sm">Petit</Button>
        <Button loading>Envoi…</Button>
        <Button disabled>Désactivé</Button>
      </Demo>

      <Demo label="Boutons icônes (avec infobulle)">
        <IconButton label="Copier" icon={<Copy size={18} aria-hidden />} />
        <IconButton label="Modifier" icon={<Pencil size={18} aria-hidden />} />
        <IconButton label="Réglages" icon={<Settings size={18} aria-hidden />} size="sm" />
        <IconButton label="Indisponible" icon={<Trash2 size={18} aria-hidden />} disabled />
      </Demo>

      <div className="grid gap-6 sm:grid-cols-2">
        <TextField label="Nom" placeholder="Ada Lovelace" hint="Affiché dans la conversation." />
        <TextField label="Adresse" defaultValue="http//:mauvaise" error="Adresse invalide." />
        <TextField label="Champ désactivé" defaultValue="Non modifiable" disabled />
        <Select label="Modèle" defaultValue="fake-echo">
          <option value="fake-echo">fake-echo</option>
          <option value="fake-thinker">fake-thinker</option>
          <option value="qwen">Qwen3.6-35B-A3B</option>
        </Select>
        <div className="sm:col-span-2">
          <TextArea label="Message" placeholder="Écris ton message…" />
        </div>
      </div>

      <Demo label="Interrupteurs">
        <Switch label="Afficher les réflexions" defaultChecked />
        <Switch label="Mode compact" />
        <Switch label="Désactivé" disabled />
      </Demo>

      <Demo label="Contrôle segmenté (choix exclusifs ; flèches puis Espace)">
        <SegmentedControl
          label="Mode de démonstration"
          value={mode}
          onChange={setMode}
          options={[
            { value: "confirm", label: "Sur confirmation", hint: "Demande avant chaque appel.", tone: "accent" },
            { value: "auto", label: "Automatique", hint: "Sans rien demander.", tone: "warning" },
            { value: "forbidden", label: "Interdit", tone: "neutral" },
          ]}
        />
      </Demo>

      <Demo label="Menu déroulant, dialogue, infobulle">
        <DropdownMenu
          label="Actions"
          trigger={
            <Button variant="secondary" icon={<Ellipsis size={16} aria-hidden />}>
              Actions
            </Button>
          }
          items={[
            { label: "Renommer", icon: <Pencil aria-hidden />, onSelect: () => setLastAction("Renommer") },
            { label: "Dupliquer", icon: <Copy aria-hidden />, onSelect: () => setLastAction("Dupliquer") },
            "separator",
            {
              label: "Supprimer",
              icon: <Trash2 aria-hidden />,
              danger: true,
              onSelect: () => setLastAction("Supprimer"),
            },
          ]}
        />
        <Dialog
          title="Supprimer la conversation ?"
          description="Cette action est définitive."
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          trigger={<Button variant="secondary">Ouvrir un dialogue</Button>}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialogOpen(false)}>
                Annuler
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDialogOpen(false);
                  setLastAction("Suppression confirmée");
                }}
              >
                Supprimer
              </Button>
            </>
          }
        />
        <Tooltip content="Je suis une infobulle">
          <Button variant="ghost">Survole-moi</Button>
        </Tooltip>
        <span className="text-sm text-fg-muted" aria-live="polite">
          Dernière action : {lastAction}
        </span>
      </Demo>

      <Demo label="Notifications">
        <Button
          variant="secondary"
          onClick={() => notify({ title: "Enregistré", description: "Tes réglages sont à jour.", tone: "success" })}
        >
          Succès
        </Button>
        <Button
          variant="secondary"
          onClick={() => notify({ title: "Le serveur ne répond pas", tone: "error" })}
        >
          Erreur
        </Button>
        <Button variant="secondary" onClick={() => notify({ title: "Nouveau modèle disponible" })}>
          Information
        </Button>
      </Demo>

      <Demo label="Badges">
        <Badge>Brouillon</Badge>
        <Badge tone="accent">Nouveau</Badge>
        <Badge tone="success">Connecté</Badge>
        <Badge tone="warning">Lent</Badge>
        <Badge tone="danger">Erreur</Badge>
        <Badge tone="info">Admin</Badge>
      </Demo>

      <Demo label="Avatars et chargement">
        <Avatar name="Ada Lovelace" />
        <Avatar name="admin" size={40} />
      </Demo>

      <Demo label="Indicateur de chargement (formes qui se transforment)">
        <Spinner size={20} />
        <Spinner size={32} />
        <Spinner size={48} contained />
        <span className="text-accent">
          <Spinner size={48} />
        </span>
        <Button loading>Envoi…</Button>
      </Demo>

      <Collapsible title="Réflexion (3 secondes)" icon={<Lightbulb size={16} aria-hidden />}>
        L'utilisateur demande la capitale de la France. C'est Paris.
      </Collapsible>
    </div>
  );
}

export default function DesignPage() {
  const { user } = useAuth();
  const [theme, setTheme] = useState(() => effectiveTheme());

  if (!canSeeDesignPage(user, import.meta.env.DEV)) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          Accès réservé aux administrateurs
        </h1>
        <p className="mt-2 text-fg-muted">Cette page n'est pas accessible avec ton compte.</p>
      </main>
    );
  }

  const next = theme === "dark" ? "light" : "dark";
  return (
    <main className="mx-auto max-w-5xl space-y-12 px-6 py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Logo size={36} />
          <h1 className="text-3xl font-semibold tracking-tight">Système de design</h1>
          <p className="text-fg-muted">
            Les jetons et composants dont toute l'interface est faite.
          </p>
        </div>
        <Button
          variant="secondary"
          icon={next === "dark" ? <Moon size={16} aria-hidden /> : <Sun size={16} aria-hidden />}
          onClick={() => {
            applyTheme(next);
            setTheme(next);
          }}
        >
          {next === "dark" ? "Passer au thème sombre" : "Passer au thème clair"}
        </Button>
      </header>

      <Section title="Couleurs">
        <div className="grid gap-4 lg:grid-cols-2">
          <ThemePanel theme="light" />
          <ThemePanel theme="dark" />
        </div>
      </Section>

      <Section title="Logo">
        <div className="grid gap-4 sm:grid-cols-2">
          {(["light", "dark"] as const).map((variant) => (
            <div
              key={variant}
              data-theme={variant}
              className="flex flex-wrap items-center gap-6 rounded-xl border border-border bg-bg p-6"
            >
              <Logo size={48} />
              <Logo size={32} withName={false} />
              <Logo size={16} withName={false} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Typographie">
        <div className="space-y-6 rounded-xl border border-border bg-surface p-6 shadow-card">
          <div className="space-y-2">
            <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">
              Interface — Google Sans Flex
            </p>
            {TYPE_SCALE.map(([size, text]) => (
              <p key={size} className={size}>
                {text} <code className="text-xs text-fg-muted">{size}</code>
              </p>
            ))}
          </div>
          <div className="max-w-reading space-y-2">
            <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">
              Réponses — Source Serif 4
            </p>
            <p className="answer-text">
              Le lama est un camélidé domestique des Andes. Il est utilisé depuis des siècles
              comme animal de bât et pour sa laine, et se distingue de l'alpaga par sa grande
              taille et ses oreilles en forme de banane.
            </p>
          </div>
        </div>
      </Section>

      <Section title="Formes et espaces">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(["rounded-sm", "rounded-md", "rounded-xl", "rounded-2xl"] as const).map((radius) => (
            <div key={radius} className={`border border-border bg-surface p-4 ${radius}`}>
              <code className="text-xs text-fg-muted">{radius}</code>
            </div>
          ))}
          <div className="rounded-lg bg-surface p-4 shadow-card">
            <code className="text-xs text-fg-muted">shadow-card</code>
          </div>
          <div className="rounded-lg bg-surface p-4 shadow-pop">
            <code className="text-xs text-fg-muted">shadow-pop</code>
          </div>
          <div className="space-y-1 rounded-lg border border-border bg-surface p-4 sm:col-span-2">
            <code className="text-xs text-fg-muted">espacements : 1 = 4 px</code>
            <div className="flex items-end gap-2">
              {[1, 2, 3, 4, 6, 8, 12].map((n) => (
                <div key={n} className="bg-accent-soft" style={{ width: n * 4, height: n * 4 }} />
              ))}
            </div>
          </div>
        </div>
        <div className="max-w-reading rounded-lg border border-dashed border-border-strong p-3 text-center text-sm text-fg-muted">
          Colonne de lecture : max-w-reading (760 px)
        </div>
      </Section>

      <Section title="Composants">
        <div className="rounded-xl border border-border bg-surface p-6 shadow-card">
          <ComponentsShowcase />
        </div>
      </Section>
    </main>
  );
}
