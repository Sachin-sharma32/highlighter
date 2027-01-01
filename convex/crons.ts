import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "dispatch due todo notifications",
  { minutes: 5 },
  internal.notificationsDispatch.dispatchDueTodos,
);

crons.interval(
  "purge expired archive items",
  { hours: 12 },
  internal.archive.purgeExpiredArchive,
);

export default crons;
