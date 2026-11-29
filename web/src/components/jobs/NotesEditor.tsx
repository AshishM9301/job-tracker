"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { normalizeNotes } from "@/lib/notes";
import { trpc } from "@/lib/trpc";

type SaveState = "idle" | "unsaved" | "saving" | "saved" | "error";

interface NotesEditorProps {
  jobId: string;
  initialNotes: string | null;
}

/** Debounced, serialized notes saving with a flush on blur. */
export function NotesEditor({ jobId, initialNotes }: NotesEditorProps) {
  const utils = trpc.useUtils();
  const update = trpc.jobs.update.useMutation();
  const [value, setValue] = useState(initialNotes ?? "");
  const [state, setState] = useState<SaveState>("idle");

  const valueRef = useRef(value);
  const savedRef = useRef(initialNotes ?? "");
  const dirtyRef = useRef(false);
  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  // Adopt server changes only when there are no unsaved local edits.
  useEffect(() => {
    const serverValue = initialNotes ?? "";
    if (!dirtyRef.current && !inFlightRef.current) {
      savedRef.current = serverValue;
      valueRef.current = serverValue;
      setValue(serverValue);
    }
  }, [initialNotes]);

  const save = useCallback(
    async (text: string) => {
      if (inFlightRef.current) {
        pendingRef.current = true;
        return;
      }
      inFlightRef.current = true;
      setState("saving");
      try {
        const notes = normalizeNotes(text);
        await update.mutateAsync({ id: jobId, notes });
        if (!mountedRef.current) return;
        savedRef.current = notes ?? "";
        utils.jobs.byId.setData({ id: jobId }, (old) => (old ? { ...old, notes } : old));
        if (normalizeNotes(valueRef.current) === notes) {
          dirtyRef.current = false;
          setState("saved");
        } else {
          dirtyRef.current = true;
          pendingRef.current = true;
        }
      } catch {
        if (!mountedRef.current) return;
        setState("error");
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && pendingRef.current) {
          pendingRef.current = false;
          void save(valueRef.current);
        }
      }
    },
    [jobId, update, utils],
  );

  const handleChange = (next: string) => {
    setValue(next);
    valueRef.current = next;
    dirtyRef.current = normalizeNotes(next) !== savedRef.current;
    setState("unsaved");
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void save(valueRef.current);
    }, 700);
  };

  const handleBlur = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (dirtyRef.current) void save(valueRef.current);
  };

  const label =
    state === "unsaved"
      ? "Unsaved changes"
      : state === "saving"
        ? "Saving…"
        : state === "saved"
          ? "Saved"
          : state === "error"
            ? "Could not save"
            : "";

  return (
    <section className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <label htmlFor="job-notes" className="block text-sm font-semibold">
        Notes
      </label>
      <textarea
        id="job-notes"
        value={value}
        maxLength={10000}
        placeholder="Add notes…"
        onChange={(event) => handleChange(event.target.value)}
        onBlur={handleBlur}
        rows={6}
        className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100 dark:focus-visible:outline-blue-400"
      />
      <div aria-live="polite" className="flex items-center gap-3 text-xs text-neutral-500 dark:text-neutral-400">
        <span>{label}</span>
        {state === "error" && (
          <button
            type="button"
            onClick={() => void save(valueRef.current)}
            className="rounded border border-neutral-300 px-2 py-1 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-neutral-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400"
          >
            Retry
          </button>
        )}
      </div>
    </section>
  );
}
