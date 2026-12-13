// Settings › Behavior: which sound plays when a task needs you. A click on a sound picks it and plays it (this
// device); "Add a sound…" shares an audio file (MP3, WAV, M4A, …) with everyone on this Taskdesk; × removes a sound
// you added.
import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { Button, IconButton } from "./ui.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { addOwnSound, loadSharedSounds, pickedSound, pickSound, playSound, removeOwnSound, soundChoices } from "./sound.ts";

export function SoundPick({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [, redraw] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void loadSharedSounds().then(() => redraw((n) => n + 1));
  }, []);
  const picked = pickedSound();
  const choices = soundChoices();
  const pick = (id: string) => {
    pickSound(id);
    playSound(id);
    redraw((n) => n + 1);
  };
  const add = async (f: File | undefined) => {
    if (!f) return;
    try {
      const s = await addOwnSound(f);
      playSound(s.id);
      flash(tr("“{name}” plays when a task needs you, and everyone on this Taskdesk can pick it now.", { name: s.name }));
    } catch (e) {
      flash((e as Error).message);
    }
    redraw((n) => n + 1);
  };
  return (
    <div className="mrow set-row sound-row">
      <span className="set-label">{tr("Sound")}</span>
      <span className="sound-pick" role="radiogroup" aria-label={tr("Sound")}>
        {choices.map((c) => (
          <span key={c.id} className={`sound-chip ${c.id === picked ? "on" : ""}`}>
            {/* The chip draws the face (styles.css .sound-chip); the plain shadcn button inside keeps no .btn hook class,
                so the Settings group's own .btn rules do not paint over it. */}
            <UiButton variant="ghost" size="sm" role="radio" aria-checked={c.id === picked} onClick={() => pick(c.id)} data-tip={c.own ? (c.mine ? tr("Pick and play · you shared it") : tr("Pick and play · shared on this Taskdesk")) : tr("Pick and play")}>
              {c.id === picked && <I.check />}
              <span className="sound-name">{c.own ? c.name : tr(c.name)}</span>
            </UiButton>
            {c.removable && (
              <IconButton
                size="xs"
                className="sound-x"
                label={`${tr("Remove")} ${c.own ? c.name : tr(c.name)}`}
                tip={tr("Remove this sound for everyone")}
                onClick={() => {
                  void removeOwnSound(c.id).then(
                    () => redraw((n) => n + 1),
                    (e) => flash((e as Error).message),
                  );
                }}
              >
                <I.close />
              </IconButton>
            )}
          </span>
        ))}
        <Button variant="ghost" size="sm" className="sound-chip sound-add" onClick={() => file.current?.click()} data-tip={tr("An MP3, WAV or M4A up to 1 MB; everyone on this Taskdesk can pick it")}>
          <I.plus />
          {tr("Add a sound…")}
        </Button>
        <input
          ref={file}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            void add(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </span>
    </div>
  );
}
