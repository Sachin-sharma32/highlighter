import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "dispatch due todo notifications",
  { minutes: 1 },
  internal.notificationsDispatch.dispatchDueTodos,
);

crons.interval(
  "backfill semantic embeddings",
  { minutes: 30 },
  internal.embeddings.cronBackfillAll,
);

crons.interval(
  "purge expired archive items",
  { hours: 12 },
  internal.archive.purgeExpiredArchive,
);

export default crons;
