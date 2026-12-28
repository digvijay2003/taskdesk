// Settings › Notifications: which sound plays when a task needs you. One dropdown (ui.tsx Select): picking a sound plays
// it (this device); its last item, "Add a sound…", shares an audio file (MP3, WAV, M4A, …) with everyone on this
// Dreamshift. A sound someone added gets a remove button next to the dropdown while it is the picked one.
import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { IconButton, Select } from "./ui.tsx";
import { addOwnSound, loadSharedSounds, pickedSound, pickSound, playSound, removeOwnSound, soundChoices } from "./sound.ts";

const ADD = "__add";

export function SoundPick({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [, redraw] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void loadSharedSounds().then(() => redraw((n) => n + 1));
  }, []);
  const picked = pickedSound();
  const choices = soundChoices();
  const cur = choices.find((c) => c.id === picked);
  const name = (c: (typeof choices)[number]) => (c.own ? c.name : tr(c.name));
  const pick = (id: string) => {
    if (id === ADD) return file.current?.click();
    pickSound(id);
    playSound(id);
    redraw((n) => n + 1);
  };
  const add = async (f: File | undefined) => {
    if (!f) return;
    try {
      const s = await addOwnSound(f);
      playSound(s.id);
      flash(tr("“{name}” plays when a chat needs you, and everyone on this Dreamshift can pick it now.", { name: s.name }));
    } catch (e) {
      flash((e as Error).message);
    }
    redraw((n) => n + 1);
  };
  return (
    <div className="mrow set-row">
      <span className="set-label">
        <span className="set-label-text">{tr("Sound")}</span>
      </span>
      <span className="set-value">
        {cur?.removable && (
          <IconButton
            size="sm"
            label={`${tr("Remove")} ${name(cur)}`}
            tip={tr("Remove this sound for everyone")}
            onClick={() => {
              void removeOwnSound(cur.id).then(
                () => redraw((n) => n + 1),
                (e) => flash((e as Error).message),
              );
            }}
          >
            <I.close />
          </IconButton>
        )}
        <Select
          value={picked}
          ariaLabel={tr("Sound")}
          tip={tr("Pick and play")}
          onChange={pick}
          options={[
            ...choices.map((c) => ({ value: c.id, label: name(c) })),
            { value: ADD, label: tr("Add a sound…"), icon: <I.plus /> },
          ]}
        />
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
