import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { toastWriteError } from "@/lib/cloud-episodes";
import { MAX_AUDIO_NOTE, saveAudioDraft, type useAudioDraft } from "@/lib/audio-servers";
import { cn } from "@/lib/utils";

/**
 * "Audio is chosen inside the player": for a server whose own player has an audio / language menu. Ticking it replaces
 * the SUB / DUB pair on the site with ONE "Audio" option, and shows the instructions written here to viewers.
 * It follows the server's button name and is saved with its own Save button (one shared list for every server).
 */
export function AudioOption({ name, audio }: { name: string; audio: ReturnType<typeof useAudioDraft> }) {
  const entry = audio.get(name);
  const on = Boolean(entry);
  const [saving, setSaving] = useState(false);
  const clean = name.trim();

  async function save() {
    setSaving(true);
    try {
      await saveAudioDraft();
      toast.success("Audio settings saved.");
    } catch (error) {
      await toastWriteError(error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-3 rounded-xl border border-border/70 bg-surface/50 p-3">
      <label className={cn("flex items-center gap-2 text-sm font-semibold", !clean && "opacity-50")}>
        <input
          type="checkbox"
          className="size-5 accent-[var(--primary)]"
          checked={on}
          disabled={!clean}
          onChange={(e) => audio.set(clean, { enabled: e.target.checked })}
        />
        Audio is chosen inside the player
      </label>
      <p className="mt-1 text-xs text-muted-foreground">
        For a player that has its own audio or language menu. Viewers see one “Audio” option instead of Sub and Dub, with your
        instructions. This follows the server’s name “{clean || "…"}”.
      </p>
      {on && (
        <label className="mt-2 block text-xs font-semibold text-muted-foreground">
          Instructions for viewers
          <textarea
            value={entry?.note ?? ""}
            maxLength={MAX_AUDIO_NOTE}
            rows={2}
            placeholder="Example: Click the gear icon in the player, choose Audio, then pick English."
            onChange={(e) => audio.set(clean, { note: e.target.value })}
            className="mt-1 w-full resize-y rounded-xl border border-border bg-surface px-3 py-2 text-sm font-normal text-foreground outline-none transition focus:border-primary"
          />
          <span className="mt-0.5 block text-right font-normal">{(entry?.note ?? "").length}/{MAX_AUDIO_NOTE}</span>
        </label>
      )}
      {audio.dirty && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:brightness-110 disabled:opacity-60"
          >
            {saving && <Loader2 className="size-4 animate-spin" />}
            Save audio settings
          </button>
          <span className="text-xs text-muted-foreground">Not saved yet.</span>
        </div>
      )}
    </div>
  );
}
