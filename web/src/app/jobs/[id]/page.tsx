import { JobDetailView } from "@/components/jobs/JobDetailView";
import { jobIdInputSchema } from "@/server/trpc/contracts";
import { notFound } from "next/navigation";

export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = jobIdInputSchema.safeParse({ id });
  if (!parsed.success) notFound();

  return <JobDetailView jobId={parsed.data.id} />;
}
