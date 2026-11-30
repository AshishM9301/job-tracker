import { TRPCError } from "@trpc/server";
import { notFound } from "next/navigation";

import { CreateDraftPanel } from "@/components/jobs/CreateDraftPanel";
import { JobDetailView } from "@/components/jobs/JobDetailView";
import { getJobById } from "@/server/jobs/detail";
import { jobIdInputSchema } from "@/server/trpc/contracts";

export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = jobIdInputSchema.safeParse({ id });
  if (!parsed.success) notFound();

  const job = await getJobById(parsed.data.id).catch((error: unknown) => {
    if (error instanceof TRPCError && error.code === "NOT_FOUND") return null;
    throw error;
  });
  if (!job) notFound();

  return (
    <>
      <JobDetailView jobId={parsed.data.id} />
      <CreateDraftPanel
        jobId={job.id}
        hasApplyEmail={job.applyEmail !== null}
        draftId={job.draftId}
      />
    </>
  );
}
