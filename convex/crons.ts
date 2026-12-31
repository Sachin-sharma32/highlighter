import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "dispatch due todo notifications",
  { minutes: 1 },
  internal.notificationsDispatch.dispatchDueTodos,
);

export default crons;
