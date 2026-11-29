import { BoardView } from "@/components/board/BoardView";

export default function BoardPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">Board</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        One column per status in lifecycle order. Moving a card records a status history entry.
      </p>
      <BoardView />
    </section>
  );
}
