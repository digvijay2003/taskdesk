// The design gallery (#/design, G D, ⌘K "Design system"): every token of design/tokens.json and every shared part
// of web/ui.tsx in all its states, in the theme the computer uses (light or dark). It is the page the design audit
// (scripts/design-audit.mjs) and the screenshot check run on first, and the place to look before building new UI:
// docs/design-system.md.
import { ariaKeys } from "./keys.ts";
import { useEffect, useState } from "react";
import { inOverlay } from "./typing.ts";
import { Page } from "./Page.tsx";
import { I } from "./icons.tsx";
import { Badge, Button, Card, CloseX, Chip, Dialog, Dot, Empty, Icon, IconButton, Kbd, Notice, Progress, Segmented, Select, Shimmer, Skeleton, SkeletonRows, Switch, type IconName } from "./ui.tsx";
import { Card as UiCard, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./components/ui/card.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.tsx";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "./components/ui/context-menu.tsx";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { RadioGroup, RadioGroupItem } from "./components/ui/radio-group.tsx";
import { Separator } from "./components/ui/separator.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./components/ui/tooltip.tsx";
import { BADGE_TONES, BUTTON_SIZES, BUTTON_VARIANTS, DOT_TONES, NOTICE_TONES, PROGRESS_SIZES, PROGRESS_TONES } from "./ui/classes.ts";
import { groupTokens, type TokenRow } from "./designsystem.ts";
import { SetupRail } from "./SetupChecklist.tsx";
import { Toast } from "./Toast.tsx";
import { UpdatePanel } from "./UpdateProgress.tsx";
import { useT } from "./i18n.ts";

const groups = groupTokens();
const ICONS = Object.keys(I).filter((k) => typeof (I as Record<string, unknown>)[k] === "function").sort() as IconName[];

function ChipDemo() {
  const tr = useT();
  const [on, setOn] = useState<string[]>(["Work"]); // i18n-ignore
  const flip = (g: string) => setOn((l) => (l.includes(g) ? l.filter((x) => x !== g) : [...l, g]));
  return (
    <div className="dg-line">
      {["Work", "Private", "Home"].map((g) => ( // i18n-ignore: sample group names
        <Chip key={g} on={on.includes(g)} onClick={() => flip(g)}>
          {g}
        </Chip>
      ))}
      <Chip square aria-label={tr("New group")} data-tip={tr("New group")}>
        <Icon name="plus" />
      </Chip>
      <Chip size="sm" on>
        sm
      </Chip>
    </div>
  );
}

function SegDemo() {
  const tr = useT();
  const [a, setA] = useState<"economy" | "balanced" | "quality">("balanced");
  const [b, setB] = useState<"backlog" | "doing" | "done">("doing");
  return (
    <>
      <Segmented label={tr("Automatic leans to")} value={a} onChange={setA} options={[{ value: "economy", label: tr("Economy") }, { value: "balanced", label: tr("Balanced") }, { value: "quality", label: tr("Quality") }]} />
      <Segmented tabs label={tr("Bot work")} value={b} onChange={setB} options={[{ value: "backlog", label: tr("Backlog"), count: 4 }, { value: "doing", label: tr("Now"), count: 1 }, { value: "done", label: tr("Done"), count: 12 }]} />
    </>
  );
}

function MenuDemo() {
  const tr = useT();
  const [shown, setShown] = useState(true);
  const [sort, setSort] = useState("new");
  return (
    <div className="dg-line">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button icon={<I.more />}>{tr("Actions")}</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label={tr("Actions")}>
          <DropdownMenuLabel>{tr("Show")}</DropdownMenuLabel>
          <DropdownMenuItem><Icon name="pin" /> {tr("Pin")}</DropdownMenuItem>
          <DropdownMenuItem aria-keyshortcuts={ariaKeys("R")}><Icon name="pencil" /> {tr("Rename")} <DropdownMenuShortcut aria-hidden="true">R</DropdownMenuShortcut></DropdownMenuItem>
          <DropdownMenuItem disabled><Icon name="folder" /> {tr("Move to project…")}</DropdownMenuItem>
          <DropdownMenuCheckboxItem checked={shown} onCheckedChange={setShown}>{tr("Show archived")}</DropdownMenuCheckboxItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{tr("Sort by")}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
                <DropdownMenuRadioItem value="new">{tr("Newest first")}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="old">{tr("Oldest first")}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive"><Icon name="trash" /> {tr("Delete…")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          {/* Focusable, so the menu key (or ⇧F10) opens it from the keyboard too. */}
          <div className="dg-context" tabIndex={0} aria-label={tr("Right-click here")}>
            {tr("Right-click here")}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent aria-label={tr("Context menu")}>
          <ContextMenuLabel>{tr("Task")}</ContextMenuLabel>
          <ContextMenuItem><Icon name="pin" /> {tr("Pin")}</ContextMenuItem>
          <ContextMenuItem aria-keyshortcuts={ariaKeys("E")}><Icon name="archive" /> {tr("Archive##verb")} <Kbd hint>E</Kbd></ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger>{tr("Move to project…")}</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem>taskdesk</ContextMenuItem>
              <ContextMenuItem>website</ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive"><Icon name="trash" /> {tr("Delete…")}</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

function PopoverDemo() {
  const tr = useT();
  const [name, setName] = useState("");
  return (
    <div className="dg-line">
      <Popover>
        <PopoverTrigger asChild>
          <Button>{tr("Rename…")}</Button>
        </PopoverTrigger>
        <PopoverContent aria-label={tr("Rename")} className="dg-popover">
          <Label htmlFor="dg-pop-name">{tr("New name")}</Label>
          <Input id="dg-pop-name" autoFocus value={name} placeholder={tr("What needs doing")} onChange={(e) => setName(e.target.value)} />
          <Button variant="primary" size="sm">{tr("Save")}</Button>
        </PopoverContent>
      </Popover>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost">{tr("Hover or focus me")}</Button>
          </TooltipTrigger>
          <TooltipContent>
            {tr("A rich tip")} <Kbd>⌘K</Kbd>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <Button variant="ghost" tip={tr("A plain tip from data-tip · T")}>
        data-tip
      </Button>
    </div>
  );
}

function CollapsibleDemo() {
  const tr = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="dg-stack">
      <Collapsible open={open} onOpenChange={setOpen} className="dg-collapsible">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" icon={<span className={`dg-chev${open ? " open" : ""}`}><I.chevron /></span>}>
            {tr("Other ways to sign in")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="dg-line">
          <Button size="sm">{tr("Use a terminal")}</Button>
          <Button size="sm">{tr("Use an API key")}</Button>
        </CollapsibleContent>
      </Collapsible>
      <Separator />
      <div className="dg-line dg-seps">
        <span>{tr("Light")}</span>
        <Separator orientation="vertical" />
        <span>{tr("Dark")}</span>
        <Separator orientation="vertical" />
        <span>{tr("System")}</span>
      </div>
    </div>
  );
}

function FormDemo() {
  const tr = useT();
  const [on, setOn] = useState(true);
  const [pick, setPick] = useState("b");
  const [checked, setChecked] = useState<boolean | "indeterminate">(true);
  const [radio, setRadio] = useState("balanced");
  return (
    <>
      <div className="dg-form">
        <div className="dg-field">
          <Label htmlFor="dg-text">{tr("Text")}</Label>
          <Input id="dg-text" placeholder={tr("What needs doing")} />
        </div>
        <div className="dg-field">
          <Label htmlFor="dg-bad">{tr("Invalid")}</Label>
          <Input id="dg-bad" aria-invalid defaultValue="sk-…" />
        </div>
        <div className="dg-field">
          <Label htmlFor="dg-notes">{tr("Notes")}</Label>
          <Textarea id="dg-notes" rows={2} placeholder={tr("Optional")} />
        </div>
        <div className="dg-field">
          <span>{tr("Select")}</span>
          <Select ariaLabel={tr("Example choice")} value={pick} onChange={setPick} options={[{ value: "a", label: "Opus" }, { value: "b", label: "Sonnet" }, { value: "c", label: "Haiku", disabled: true }]} />
        </div>
        <div className="dg-field">
          <Label htmlFor="dg-bare">{tr("Bare")}</Label>
          <Input id="dg-bare" bare placeholder={tr("A field without a box (search, titles)")} />
        </div>
        <div className="dg-field">
          <Label htmlFor="dg-off">{tr("Disabled")}</Label>
          <Input id="dg-off" disabled placeholder={tr("Disabled")} />
        </div>
      </div>
      <div className="dg-line">
        <span className="dg-check">
          <Switch id="dg-switch" checked={on} onCheckedChange={setOn} />
          <Label htmlFor="dg-switch">{tr("Switch")}</Label>
        </span>
        <span className="dg-check">
          <Checkbox id="dg-cb" checked={checked} onCheckedChange={setChecked} />
          <Label htmlFor="dg-cb">{tr("Checkbox")}</Label>
        </span>
        <span className="dg-check">
          <Checkbox id="dg-cb-mixed" checked="indeterminate" />
          <Label htmlFor="dg-cb-mixed">{tr("Some")}</Label>
        </span>
        <span className="dg-check">
          <Checkbox id="dg-cb-off" disabled />
          <Label htmlFor="dg-cb-off">{tr("Disabled")}</Label>
        </span>
      </div>
      <RadioGroup value={radio} onValueChange={setRadio} aria-label={tr("Automatic leans to")} className="dg-line">
        {(["economy", "balanced", "quality"] as const).map((v) => (
          <span key={v} className="dg-check">
            <RadioGroupItem id={`dg-r-${v}`} value={v} />
            <Label htmlFor={`dg-r-${v}`}>{tr(v === "economy" ? "Economy" : v === "balanced" ? "Balanced" : "Quality")}</Label>
          </span>
        ))}
        <span className="dg-check">
          <RadioGroupItem id="dg-r-off" value="off" disabled />
          <Label htmlFor="dg-r-off">{tr("Disabled")}</Label>
        </span>
      </RadioGroup>
    </>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="dg-sec" id={`dg-${id}`} data-design-section={id}>
      <h2>{title}</h2>
      {note && <p className="dg-note">{note}</p>}
      {children}
    </section>
  );
}

function Name({ r }: { r: TokenRow }) {
  const tr = useT();
  return (
    <span className="dg-name">
      <code>--{r.name}</code>
      <span className="dg-val">{r.light === r.dark ? r.light : `${r.light} / ${r.dark}`}</span>
      {r.phone && <span className="dg-phone" data-tip={tr("The phone apps use another value (design/tokens.json names why)")}>{tr("phone {value}", { value: r.phone })}</span>}
    </span>
  );
}

export function DesignGallery({ onBack }: { onBack: () => void }) {
  const tr = useT();
  const [dialog, setDialog] = useState(false);
  const [q, setQ] = useState("");
  // Esc goes back (Page.tsx), unless the example dialog or a field has it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || inOverlay(e)) return;
      if (dialog) return setDialog(false);
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea")) return;
      onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, onBack]);
  const icons = ICONS.filter((n) => n.toLowerCase().includes(q.toLowerCase()));
  return (
    <Page title={tr("Design system")} lede={tr("The tokens and shared parts every screen uses. Source: design/tokens.json and web/ui.tsx.")} onBack={onBack} back={false} className="dg">
      <Section id="colors" title={tr("Colors")} note={tr("Shown in the theme this computer uses. A value pair reads light / dark.")}>
        <div className="dg-swatches">
          {groups.colors.map((r) => (
            <div key={r.name} className="dg-swatch">
              <span className="dg-chip" style={{ background: `var(--${r.name})` }} />
              <Name r={r} />
            </div>
          ))}
        </div>
      </Section>

      <Section id="type" title={tr("Type")} note={tr("The only font sizes of the app.")}>
        <div className="dg-rows">
          {groups.type.filter((r) => r.name.startsWith("fs-")).map((r) => (
            <div key={r.name} className="dg-row">
              <span className="dg-sample" style={{ fontSize: `var(--${r.name})` }}>{tr("Needs you · 3 tasks")}</span>
              <Name r={r} />
            </div>
          ))}
          {groups.type.filter((r) => r.name.startsWith("font-")).map((r) => (
            <div key={r.name} className="dg-row">
              <span className="dg-sample" style={{ fontFamily: `var(--${r.name})` }}>{/* i18n-ignore */}Taskdesk 0123456789</span>
              <Name r={r} />
            </div>
          ))}
        </div>
      </Section>

      <Section id="shape" title={tr("Radii, spacing, shadows")}>
        <div className="dg-grid">
          {groups.radii.map((r) => (
            <div key={r.name} className="dg-tile">
              <span className="dg-box" style={{ borderRadius: `var(--${r.name})` }} />
              <Name r={r} />
            </div>
          ))}
          {groups.shadows.map((r) => (
            <div key={r.name} className="dg-tile">
              <span className="dg-box raised" style={{ boxShadow: `var(--${r.name})` }} />
              <Name r={r} />
            </div>
          ))}
        </div>
        <div className="dg-rows">
          {groups.space.map((r) => (
            <div key={r.name} className="dg-row">
              <span className="dg-bar" style={{ width: `var(--${r.name})` }} />
              <Name r={r} />
            </div>
          ))}
        </div>
      </Section>

      <Section id="layers" title={tr("Layers and motion")} note={tr("z-index 0–9 orders things inside one part; above that, use a layer.")}>
        <div className="dg-rows">
          {[...groups.layers, ...groups.motion, ...groups.other].map((r) => (
            <div key={r.name} className="dg-row">
              <Name r={r} />
            </div>
          ))}
        </div>
      </Section>

      <Section id="buttons" title={tr("Buttons")} note={tr("One primary per area. Row actions outline, minor ones ghost, destructive ones danger.")}>
        {BUTTON_SIZES.map((size) => (
          <div key={size} className="dg-line">
            {BUTTON_VARIANTS.map((v) => (
              <Button key={v} variant={v} size={size}>
                {v}
              </Button>
            ))}
            <span className="dg-cap">{size}</span>
          </div>
        ))}
        <div className="dg-line">
          <Button variant="primary" kbd="⌘↵">
            {tr("Send")}
          </Button>
          <Button icon={<I.plus />}>{tr("New task")}</Button>
          <Button disabled>{tr("Disabled")}</Button>
          <Button variant="primary" disabled>
            {tr("Disabled")}
          </Button>
        </div>
        <div className="dg-line">
          <IconButton label={tr("Archive##verb")}>
            <I.archive />
          </IconButton>
          <IconButton label={tr("Pinned")} on>
            <I.pin />
          </IconButton>
          <IconButton label={tr("Delete")} danger>
            <I.trash />
          </IconButton>
          <IconButton label={tr("Small")} size="sm">
            <I.plus />
          </IconButton>
          <IconButton label={tr("Disabled")} disabled>
            <I.archive />
          </IconButton>
          <IconButton label={tr("Extra small")} size="xs">
            <I.plus />
          </IconButton>
          <CloseX label={tr("Close the example")} onClick={() => {}} />
          <span className="dg-cap">{tr("icon buttons")}</span>
        </div>
        <div className="dg-line dg-media">
          <IconButton glass label={tr("Zoom in")}>
            <I.plus />
          </IconButton>
          <IconButton glass label={tr("Close")}>
            <I.close />
          </IconButton>
          <span className="dg-cap">glass</span>
        </div>
      </Section>

      <Section id="states" title={tr("Badges and states")}>
        <div className="dg-line">
          {BADGE_TONES.map((t) => (
            <Badge key={t} tone={t}>
              {t}
            </Badge>
          ))}
          <Badge tone="warn" size="sm">
            <Dot tone="warn" size="sm" /> sm
          </Badge>
        </div>
        <div className="dg-line">
          {DOT_TONES.map((t) => (
            <span key={t} className="dg-check">
              <Dot tone={t} /> {t}
            </span>
          ))}
          <span className="dg-check">
            <Dot tone="ok" pulse /> pulse
          </span>
          <span className="dg-check">
            <Dot tone="info" size="sm" /> sm
          </span>
        </div>
        <div className="dg-stack">
          {PROGRESS_TONES.map((t, i) => (
            <span key={t} className="dg-check dg-progress">
              <Progress tone={t} value={20 + i * 12} /> {t}
            </span>
          ))}
          {PROGRESS_SIZES.map((z) => (
            <span key={z} className="dg-check dg-progress">
              <Progress size={z} value={55} /> {z}
            </span>
          ))}
          <span className="dg-check dg-progress">
            <Progress tone="info" value={70} moving /> moving
          </span>
        </div>
        <div className="dg-line">
          <Kbd>⌘K</Kbd>
          <Kbd>⇧⌘,</Kbd>
          <Kbd>⌥⌘L</Kbd>
          <Kbd>↵</Kbd>
          <Kbd>⌫</Kbd>
          <Kbd>↑</Kbd>
          <Kbd>esc</Kbd>
        </div>
      </Section>
      <Section id="loading" title={tr("Loading and motion")} note={tr("Waiting is a shimmer, never a spinner: <Skeleton> and <SkeletonRows> while content loads, <Shimmer> for a line that waits, <Button busy> while a click is answered. Things come in with one short fade and rise.")}>
        <div className="dg-col">
          <SkeletonRows rows={3} label={tr("Loading")} />
          <div className="dg-line">
            <Skeleton shape="circle" />
            <Skeleton className="dg-skel-w" />
          </div>
          <div className="dg-line">
            <Shimmer>{tr("Checking the code…")}</Shimmer>
          </div>
          <div className="dg-line">
            <Button variant="primary" busy>
              {tr("Saving…")}
            </Button>
            <Button busy>{tr("Checking…")}</Button>
          </div>
        </div>
      </Section>
      <Section id="segmented" title={tr("Segmented and chips")} note={tr("<Segmented>: one pick out of a few (a radio group), or tabs over one view with an optional count. <Chip>: a round toggle in a row of choices.")}>
        <div className="dg-stack">
          <SegDemo />
          <ChipDemo />
        </div>
      </Section>
      <Section id="card" title={tr("Cards")} note={tr("<Card>: a surface for a block of content, or with onClick a whole card that is a choice (hover lift, focus ring). sm for tiles; selected for the picked one of a set.")}>
        <div className="dg-cards">
          <Card>
            <b>{tr("Blank Bot")}</b>
            <span className="muted">{tr("Describe any job in your own words. The Bot works out its name, schedule and how much it does alone with you in its chat.")}</span>
          </Card>
          <Card size="sm" onClick={() => {}}>
            <b>{tr("Templates")}</b>
            <span className="muted">{tr("Ready-made Bots. Pick one, then change anything before you create it.")}</span>
          </Card>
          <Card size="sm" selected onClick={() => {}}>
            <b>{tr("Recommended")}</b>
            <span className="muted">{tr("model calls")}</span>
          </Card>
          <UiCard>
            <CardHeader>
              <CardTitle>{tr("Nightly care")}</CardTitle>
              <CardDescription>{tr("Every night at 03:30")}</CardDescription>
            </CardHeader>
            <CardContent className="muted">{tr("Checks the failed runs of the day and fixes what it can.")}</CardContent>
            <CardFooter>
              <Button size="sm">{tr("Open")}</Button>
            </CardFooter>
          </UiCard>
        </div>
      </Section>
      <Section id="menu" title={tr("Menus")} note={tr("<DropdownMenu>: the actions of a button (⋯ menus, sort). <ContextMenu>: the same at the pointer, on a right-click or the menu key. ↑ ↓ move, → opens a submenu, ↵ picks, esc closes.")}>
        <MenuDemo />
      </Section>
      <Section id="popover" title={tr("Popover and tooltip")} note={tr("<Popover>: a small card next to its button for a picker or a field (esc or a click outside closes it). <Tooltip>: a rich tip on hover or focus; most buttons name theirs with data-tip.")}>
        <PopoverDemo />
      </Section>
      <Section id="collapsible" title={tr("Collapsible and separator")} note={tr("<Collapsible>: a part that opens and closes below its button (instead of <details>). <Separator>: a thin line across or down.")}>
        <CollapsibleDemo />
      </Section>
      <Section id="empty" title={tr("Empty states")} note={tr("<Empty>: what a list, panel or page says when it has nothing or is loading.")}>
        <div className="dg-stack">
          <Empty>{tr("No folder matches.")}</Empty>
          <Empty size="sm">{tr("Nothing open in this group.")}</Empty>
          <Empty size="sm" center boxed>{tr("Nothing waiting. Add one above.")}</Empty>
          <div className="dg-empty-page">
            <Empty page icon={<Icon name="check" />} title={tr("Inbox zero")} actions={<Button size="sm">{tr("Open Channels")}</Button>}>
              {tr("New messages come in here by themselves, every 2 minutes.")}
            </Empty>
          </div>
        </div>
      </Section>

      <Section id="notices" title={tr("Notices")} note={tr("<Notice tone>: a box for a state the person should know about; inline for an error under a field or in a row.")}>
        <div className="dg-stack">
          {NOTICE_TONES.map((t) => (
            <Notice key={t} tone={t}>
              {tr("{tone}: the server browser is not running. Start it from Settings › Browser, or ask the agent to start it for you.", { tone: t })}
            </Notice>
          ))}
          <Notice tone="warn" action={<Button size="sm">{tr("Update")}</Button>} onClose={() => {}}>
            {tr("Taskdesk is 23 changes behind. Update now, tasks resume by themselves.")}
          </Notice>
          {NOTICE_TONES.map((t) => (
            <Notice key={t} tone={t} inline>
              {tr("{tone} inline: that token was not accepted.", { tone: t })}
            </Notice>
          ))}
        </div>
      </Section>

      <Section id="forms" title={tr("Form controls")} note={tr("<Input>, <Textarea>, <Select>, <Switch>, <Checkbox>, <RadioGroup>, each named by a <Label htmlFor>. A click on a label focuses or toggles its control.")}>
        <FormDemo />
      </Section>

      <Section id="dialog" title={tr("Dialog")}>
        <div className="dg-line">
          <Button onClick={() => setDialog(true)}>{tr("Open a dialog")}</Button>
        </div>
        {dialog && (
          <Dialog onClose={() => setDialog(false)} className="dg-dialog">
            <h2>{tr("Archive this task?")}</h2>
            <p className="dialog-lede">{tr("It moves to the archive. Undo with Z.")}</p>
            <div className="dialog-bar">
              <Button variant="ghost" kbd="esc" onClick={() => setDialog(false)}>
                {tr("Cancel")}
              </Button>
              <Button variant="primary" onClick={() => setDialog(false)}>
                {tr("Archive##verb")}
              </Button>
            </div>
          </Dialog>
        )}
      </Section>

      <Section id="live" title={tr("Notices in place")} note={tr("The app's floating parts with long texts, so the design audit checks how they wrap at every width.")}>
        <div className="dg-live">
          <Toast toast={{ text: tr("Archived {title}", { title: `“${tr("Connect the Google account of the team and check the shared calendars")}”` }), undo: true, next: "x" }} onUndo={() => {}} onOpen={() => {}} onNext={() => {}} />
          {/* i18n-ignore: what the server says, as it says it */}
          <UpdatePanel feed={{ where: "server", phase: "installing", message: "Installing ff3862f again (the last install did not finish before the restart)." }} startedAt={Date.now()} onClose={() => {}} />
          {/* i18n-ignore */}
          <UpdatePanel feed={{ where: "server", phase: "failed", message: "pnpm install failed: ERR_PNPM_OUTDATED_LOCKFILE Cannot install with frozen-lockfile because pnpm-lock.yaml is not up to date" }} startedAt={Date.now()} onClose={() => {}} onRetry={() => {}} />
          <div className="dg-rail">
            <SetupRail onOpenSection={() => false} onTerminal={() => {}} flash={() => {}} />
          </div>
        </div>
      </Section>

      <Section id="icons" title={tr("Icons ({n})", { n: ICONS.length })} note={tr("web/icons.tsx. Use them by name: <Icon name=… />.")}>
        <Input type="search" className="dg-filter" placeholder={tr("Filter icons")} aria-label={tr("Filter icons")} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="dg-icons">
          {icons.map((n) => (
            <div key={n} className="dg-icon" data-tip={n}>
              <Icon name={n} />
              <span>{n}</span>
            </div>
          ))}
        </div>
      </Section>
    </Page>
  );
}
