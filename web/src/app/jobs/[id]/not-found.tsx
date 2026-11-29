import Link from "next/link";

export default function JobDetailNotFound() {
  return (
    <section className="space-y-3 rounded-lg border border-dashed border-neutral-300 p-10 text-center dark:border-neutral-700">
      <h1 className="text-xl font-semibold">Job not found</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        That job link is not valid.
      </p>
      <Link
        href="/"
        className="inline-block text-sm text-blue-700 hover:underline dark:text-blue-300"
      >
        Back to jobs
      </Link>
    </section>
  );
}
