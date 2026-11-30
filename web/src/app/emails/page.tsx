/**
 * Sync health page. Run status comes from Redis; processed email IDs are still
 * unimplemented (emails.list throws NOT_IMPLEMENTED). No bodies are ever shown.
 */
import { SyncNowPanel } from "@/components/sync/SyncNowPanel";

export default function EmailsPage() {
  return (
    <section className="space-y-3">
      <h1 className="text-2xl font-semibold tracking-tight">Sync</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Recent processed email IDs and statuses. Message bodies are never stored.
      </p>
      <SyncNowPanel />
      <div className="rounded-lg border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500 dark:border-neutral-700">
        Processed emails are not listed yet — <code>emails.list</code> remains NOT_IMPLEMENTED.
      </div>
    </section>
  );
}
