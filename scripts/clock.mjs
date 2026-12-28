// The clock of the daily briefing. It is run by .github/workflows/clock.yml.
//
// GitHub starts the scheduled runs of this repository hours late, but a run
// started through the API begins at once. So a run of the Clock workflow waits
// behind the wait timer of the "clock" environment, and when it wakes it does
// two things here:
//
//   1. it starts the GitHub Pages workflow when Notion is to be read: once
//      after each of the times below, again an hour later while a run failed
//      or the page of the day is not in Notion yet;
//   2. it starts the next run of the Clock workflow, so the chain goes on.
//
//   node scripts/clock.mjs tick     a run that has waited behind the timer
//   node scripts/clock.mjs revive   a run started by the schedule: it starts
//                                   the chain again if it has stopped
//
// It needs GITHUB_TOKEN (actions: write), GITHUB_REPOSITORY and GITHUB_RUN_ID,
// which a workflow run has. Nothing here reads Notion or holds a secret.

import { pathToFileURL } from "node:url";

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;
/** Korea is nine hours ahead of UTC all year. */
const korea = 9 * hour;

export const settings = {
  publisher: "gh-pages.yml",
  clock: "clock.yml",
  branch: "main",
  /**
   * The times of the Korean day after which Notion is read. The day's page is
   * written a little after 04:00 and often revised late in the morning; what
   * else belongs to the day is added to at about 06:20, 12:15 and 18:15. The
   * clock wakes just after the hour, so it reads at about 06:02, 07:02, 12:02,
   * 13:02 and 19:02.
   */
  times: ["06:00", "06:40", "11:40", "12:40", "18:40"],
  /** The minute of the hour at which the next run is started, so a run wakes just after the hour. */
  mark: 3 * minute,
  /** A run that wakes this long after the mark does not wait for the next one. */
  late: 5 * minute,
  /** Only a run that waited about an hour keeps to the mark; a short timer is a test. */
  hourly: 50 * minute,
  /** Runs of the publisher that this clock and the schedule may start in a day. */
  startsADay: 14,
  /** Of those, how many may be spent on asking again for a page that is not there. */
  startsForAMissingPage: 5,
  /** A run that has not finished after this long is taken to be stuck. */
  stuck: 30 * minute,
  /** A waiting run of the clock older than this is taken to be lost. */
  lost: 3 * hour,
  /** A run that waited less than this has no timer in front of it: the chain stops. */
  shortestWait: 45 * second,
  /** More runs of the clock than this in ten minutes: the chain stops. */
  mostInTenMinutes: 8,
  /**
   * How long a fault of GitHub's own is waited out. What the chain hangs on is
   * tried for as long as the job may run (timeout-minutes in clock.yml, less a
   * margin); the look at the briefing comes again with the next run.
   */
  patience: { tick: 60 * minute, revive: 5 * minute, briefing: 3 * minute },
};

/** The UTC time, in ms, at which the Korean day that holds `now` began. */
export function koreanDayStart(now) {
  return Math.floor((now + korea) / day) * day - korea;
}

/** How long after midnight a time of the day like "06:40" is, in ms. */
function sinceMidnight(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * hour + minutes * minute;
}

/** The Korean date of `now`, as YYYY-MM-DD. */
export function koreanDate(now) {
  return new Date(now + korea).toISOString().slice(0, 10);
}

/** The Korean time of `now`, for the log. */
function koreanTime(now) {
  return `${new Date(now + korea).toISOString().slice(11, 19)} in Korea`;
}

/**
 * Why the publisher should be started now, or null if it should not.
 * `runs` are its recent runs ({ event, status, conclusion, created }, created
 * in ms); `hasToday` says whether the page of the Korean day is on the site.
 * A run started by a push does not read Notion, so it does not count.
 */
export function publishDue(now, runs, hasToday) {
  const start = koreanDayStart(now);
  const last = settings.times.findLast((time) => now >= start + sinceMidnight(time));
  if (!last) return null;

  const reading = runs.filter((run) => run.event !== "push");
  // A run that is on its way will do the work.
  if (reading.some((run) => run.status !== "completed" && now - run.created < settings.stuck)) return null;

  const today = reading.filter((run) => run.created >= start + sinceMidnight(settings.times[0]));
  if (today.length >= settings.startsADay) return null;

  const done = today.some((run) => run.created >= start + sinceMidnight(last) && run.status === "completed" && run.conclusion === "success");
  if (!done) return `it is past ${last} in Korea`;

  if (!hasToday && today.length < settings.startsForAMissingPage) {
    const newest = Math.max(...today.map((run) => run.created));
    if (now - newest >= settings.hourly) return "the page of the day is not on the site yet";
  }
  return null;
}

/**
 * Whether another run of the clock will carry the chain on, so this one must
 * not start a next run. `runs` are the clock's runs that were started through
 * the API ({ id, status, created }).
 */
export function chainGoesOn(now, runs, self, mode) {
  const others = runs.filter((run) => run.id !== self && run.status !== "completed" && now - run.created < settings.lost);
  const awake = others.filter((run) => run.status === "in_progress");
  const waiting = others.filter((run) => run.status !== "in_progress");
  if (waiting.length > 0) return true;
  // A run started by the schedule leaves the chain to any run that is awake.
  // Of two runs of the chain awake at once, the older goes on.
  return mode === "revive" ? awake.length > 0 : awake.some((run) => run.id < self);
}

/** Ms to wait before starting the next run, so that it is started on the mark. */
export function untilMark(now) {
  const sinceMark = (((now - settings.mark) % hour) + hour) % hour;
  return sinceMark <= settings.late ? 0 : hour - sinceMark;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One call to GitHub; a 5xx or a network error is tried again, three times in
 * all. With `once` it is not: a request that starts a run may have started it
 * although the answer was lost, so the caller looks before it asks again.
 */
async function github(path, { method = "GET", body, missingIsNull = false, once = false } = {}) {
  const url = `${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${process.env.GITHUB_REPOSITORY}${path}`;
  for (let attempt = 1; ; attempt += 1) {
    let failure;
    try {
      const response = await fetch(url, {
        method,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          "x-github-api-version": "2022-11-28",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30 * second),
      });
      if (response.status === 404 && missingIsNull) return null;
      if (response.ok) return response.status === 204 ? {} : await response.json();
      failure = new Error(`${method} ${path}: ${response.status} ${(await response.text()).slice(0, 200)}`);
      // GitHub means it, except where it only asks for fewer requests.
      if (response.status < 500 && response.status !== 429) throw Object.assign(failure, { final: true });
    } catch (error) {
      if (error.final) throw error;
      failure = error;
    }
    if (once || attempt === 3) throw failure;
    await sleep(10 * second);
  }
}

/**
 * Do a step again while GitHub itself is at fault, until `until`. GitHub is
 * out of order for minutes now and then, and a run that gave up then would
 * end the chain: nothing else starts the next run on time.
 */
async function patiently(what, step, until) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step();
    } catch (error) {
      const pause = Math.min(attempt * 10 * second, minute);
      if (error.final || Date.now() + pause > until) throw error;
      console.log(`${what} did not work (${String(error.message).slice(0, 160)}); again in ${pause / second} s.`);
      await sleep(pause);
    }
  }
}

/** The recent runs of a workflow, with times in ms. */
async function runsOf(workflow, query = "") {
  const answer = await github(`/actions/workflows/${workflow}/runs?per_page=40${query}`);
  return answer.workflow_runs.map((run) => ({
    id: run.id,
    event: run.event,
    status: run.status,
    conclusion: run.conclusion,
    created: Date.parse(run.created_at),
  }));
}

async function start(workflow) {
  await github(`/actions/workflows/${workflow}/dispatches`, { method: "POST", body: { ref: settings.branch }, once: true });
}

/** Start the publisher if the briefing is due. */
async function lookAfterTheBriefing() {
  const now = Date.now();
  const runs = await runsOf(settings.publisher);
  const page = await github(`/contents/src/data/daily/${koreanDate(now)}.json?ref=${settings.branch}`, { missingIsNull: true });
  const why = publishDue(now, runs, page !== null);
  if (!why) {
    console.log(`${koreanTime(now)}: nothing to publish now.`);
    return;
  }
  await start(settings.publisher);
  console.log(`::notice::${koreanTime(now)}: started ${settings.publisher}, because ${why}.`);
}

/** Look after the briefing, for a few minutes if GitHub is at fault. A failure here must not stop the chain. */
async function publishIfDue() {
  try {
    await patiently("Looking after the briefing", lookAfterTheBriefing, Date.now() + settings.patience.briefing);
  } catch (error) {
    console.log(`::warning::Could not look after the briefing this time: ${error.message}`);
  }
}

/** Start the next run of the clock, unless another run already carries the chain. */
async function carryOn(mode) {
  const self = Number(process.env.GITHUB_RUN_ID);
  const runs = await runsOf(settings.clock, "&event=workflow_dispatch");
  const now = Date.now();
  const lately = runs.filter((run) => now - run.created < 10 * minute).length;
  if (lately > settings.mostInTenMinutes) {
    // Meant: not to be tried again.
    throw Object.assign(new Error(`${lately} runs of the clock in ten minutes: the chain is stopped here.`), { final: true });
  }
  if (chainGoesOn(now, runs, self, mode)) {
    console.log("Another run carries the chain on; no new run is started.");
    return;
  }
  await start(settings.clock);
  console.log(`::notice::${koreanTime(now)}: started the next run of the clock.`);
}

async function main() {
  const mode = process.argv[2];
  if (mode !== "tick" && mode !== "revive") throw new Error("Say tick or revive.");
  for (const name of ["GITHUB_TOKEN", "GITHUB_REPOSITORY", "GITHUB_RUN_ID"]) {
    if (!process.env[name]) throw new Error(`${name} is not set; this is run by the Clock workflow.`);
  }

  // What the chain hangs on is tried for as long as the job has.
  const woke = Date.now();
  const lastMoment = woke + settings.patience[mode];

  if (mode === "revive") {
    await publishIfDue();
    await patiently("Starting the next run", () => carryOn(mode), lastMoment);
    return;
  }

  const self = await patiently("Reading this run", () => github(`/actions/runs/${process.env.GITHUB_RUN_ID}`), lastMoment);
  // Counted to the moment this run woke: time spent asking GitHub is not time behind the timer.
  const waited = woke - Date.parse(self.created_at);
  console.log(`This run waited ${Math.round(waited / second)} s behind the timer.`);
  if (waited < settings.shortestWait) {
    throw new Error('The "clock" environment has no wait timer in front of this run: the chain is stopped here, or it would start itself without end.');
  }

  await publishIfDue();
  if (waited >= settings.hourly) {
    const wait = untilMark(Date.now());
    if (wait > 0) {
      console.log(`Waiting ${Math.round(wait / second)} s, to start the next run at ${settings.mark / minute} past the hour.`);
      await sleep(wait);
      // A time to publish may have passed during a long wait.
      if (wait > 2 * minute) await publishIfDue();
    }
  }
  await patiently("Starting the next run", () => carryOn(mode), lastMoment);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
