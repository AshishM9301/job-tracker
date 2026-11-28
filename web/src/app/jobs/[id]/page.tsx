/**
 * Job detail — PLACEHOLDER.
 * Implement in NOTES.md task 6: status timeline, editable notes, posting link.
 */
export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <section className="space-y-3">
      <h1 className="text-2xl font-semibold tracking-tight">Job {id}</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Timeline from status_history, editable notes, link to the posting.
      </p>
      <div className="rounded-lg border border-dashed border-neutral-300 p-10 text-center text-sm text-neutral-500 dark:border-neutral-700">
        Not implemented yet — see NOTES.md task 6.
      </div>
    </section>
  );
}
