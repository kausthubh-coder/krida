import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Catalog rows change through the day (Top 10, trending); refreshing them also recomputes picks.
crons.interval("refresh catalogs", { hours: 6 }, internal.catalogs.refresh, {});

// Party housekeeping: expire invites, drop people who left without leaving, end idle parties.
crons.interval("sweep parties", { minutes: 1 }, internal.rooms.sweep, {});

export default crons;
