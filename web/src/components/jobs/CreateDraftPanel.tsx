"use client";

import { useState } from "react";

import { trpc } from "@/lib/trpc";
import { trpcErrorCode } from "@/lib/trpc-error";

const buttonClass =
  "rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-blue-400";

const NOT_CONFIGURED = "Draft creation is not configured on this machine.";

interface Props {
  jobId: string;
  hasApplyEmail: boolean;
  draftId: string | null;
}

/** Preview and create a draft. There is deliberately no send path or mailto. */
export function CreateDraftPanel({ jobId, hasApplyEmail, draftId }: Props) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [createdDraftId, setCreatedDraftId] = useState<string | null>(null);
  const preview = trpc.drafts.preview.useQuery({ jobId }, { enabled: open, retry: false });
  const create = trpc.drafts.create.useMutation();

  const existingDraftId = draftId ?? createdDraftId;
  if (existingDraftId) {
    return (
      <section className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-sm font-semibold">Draft</h2>
        <p className="text-sm text-neutral-700 dark:text-neutral-300">Draft already created</p>
        <a
          href="https://mail.google.com/mail/u/0/#drafts"
          target="_blank"
          rel="noreferrer"
          className="text-sm text-blue-700 hover:underline dark:text-blue-300"
        >
          Review drafts in Gmail
        </a>
        {message ? (
          <p role="status" aria-live="polite" className="text-sm">
            {message}
          </p>
        ) : null}
      </section>
    );
  }

  if (!hasApplyEmail) {
    return (
      <section className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-sm font-semibold">Draft</h2>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          This job needs an application email before a draft can be created.
        </p>
      </section>
    );
  }

  async function createDraft() {
    setMessage(null);
    try {
      const result = await create.mutateAsync({ jobId });
      setCreatedDraftId(result.draftId);
      setMessage("Draft created — review it in Gmail before sending");
      void utils.jobs.byId.invalidate({ id: jobId });
    } catch (error) {
      setMessage(
        trpcErrorCode(error) === "PRECONDITION_FAILED"
          ? NOT_CONFIGURED
          : "Draft could not be created. Please try again.",
      );
    }
  }

  const data = preview.data;
  const unavailable = data !== undefined && !data.available;

  return (
    <section className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 className="text-sm font-semibold">Draft</h2>
      {!open ? (
        <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
          Create draft
        </button>
      ) : (
        <div className="space-y-3">
          {preview.isPending ? (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">Loading preview…</p>
          ) : null}
          {preview.isError ? (
            <p role="alert" className="text-sm">
              {trpcErrorCode(preview.error) === "PRECONDITION_FAILED"
                ? NOT_CONFIGURED
                : "Draft preview could not be loaded. Please try again."}
            </p>
          ) : null}
          {data ? (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">To</dt>
                <dd className="break-all">{data.to}</dd>
              </div>
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">Subject</dt>
                <dd className="break-all">{data.subject}</dd>
              </div>
              <div>
                <dt className="text-neutral-500 dark:text-neutral-400">Body</dt>
                <dd className="whitespace-pre-wrap rounded border border-neutral-200 p-2 dark:border-neutral-700">
                  {data.body}
                </dd>
              </div>
            </dl>
          ) : null}
          {unavailable ? (
            <p role="status" className="text-sm text-neutral-600 dark:text-neutral-400">
              {NOT_CONFIGURED}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={!data?.available || create.isPending}
              onClick={() => void createDraft()}
            >
              {create.isPending ? "Creating…" : "Create in Gmail"}
            </button>
            <button type="button" className={buttonClass} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {message ? (
        <p role="status" aria-live="polite" className="text-sm">
          {message}
        </p>
      ) : null}
    </section>
  );
}
