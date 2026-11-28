/**
 * Coach walkthroughs (Phase 3.9): a few short tips the first time the user
 * opens each main page. Each tip can point at an element marked
 * data-tour="<target>"; if it isn't on screen, the tip shows centered.
 * Fixed text (no AI call): instant and free.
 */
export type TourStep = { target?: string; title: string; text: string };
export type Tour = { page: string; label: string; steps: TourStep[] };

export const TOURS: Record<string, Tour> = {
  home: {
    page: "home",
    label: "Home",
    steps: [
      { target: "home-stats", title: "Your numbers", text: "Weight, distance to goal, your weekly workout streak and macro streak, at a glance." },
      { target: "home-macros", title: "Today's macros", text: "How today's food stacks up against your targets. No targets yet? Tap Set your goals and I'll walk you through it." },
      { target: "home-trophy", title: "Progress", text: "Your logs and achievements live here." },
      { target: "home-menu", title: "Menu", text: "Settings, recipes, your profile and more." },
      { target: "coach-fab", title: "That's me", text: "Tap me any time to ask questions, log food, or change your targets. I never change anything until you tap Apply." },
      { target: "nav", title: "Get around", text: "Workout, Today (food), Log (body metrics) and Cardio. I'll show you each one the first time you open it." },
    ],
  },
  workout: {
    page: "workout",
    label: "Workout",
    steps: [
      { target: "workout-tabs", title: "Two ways to train", text: "My program follows a plan, set by set. Free log is for anything off-plan." },
      { target: "workout-program", title: "Your program", text: "Upload your plan (photo, PDF or text) or have me build one. Then today's workout shows up here." },
      { text: "Tap an exercise name for a form video. Log each set's weight and reps with ✓; I'll suggest your next weights.", title: "Logging sets" },
      { target: "rest-timer", title: "Rest timer", text: "Starts automatically when you log a set." },
    ],
  },
  meals: {
    page: "meals",
    label: "Today",
    steps: [
      { target: "meals-tabs", title: "Food, four ways", text: "Today's log, your meal plan, history, and saved recipes." },
      { text: "Log what you eat to track macros against your targets. You can also tell me what you ate and I'll log it after you tap Apply.", title: "Logging food" },
    ],
  },
  progress: {
    page: "progress",
    label: "Log",
    steps: [
      { target: "progress-entry", title: "Log an entry", text: "Weigh-ins and any metric you track: body fat, waist, energy, sleep…" },
      { target: "progress-metrics", title: "Your metrics", text: "Each metric's history and trend. Weigh in on your schedule; I use the trend, not one day." },
    ],
  },
  cardio: {
    page: "cardio",
    label: "Cardio",
    steps: [
      { target: "cardio-live", title: "Live session", text: "Start a timer and track a session as it happens. Any kind of cardio counts." },
      { target: "cardio-manual", title: "Log manually", text: "Already done? Enter the time and whatever you tracked." },
      { target: "cardio-history", title: "History", text: "Every session you've logged." },
    ],
  },
};

/** Main pages with a tour (exact paths: sub-pages like /workout/custom have their own buttons). */
const TOUR_PATHS: Record<string, string> = {
  "/": "home",
  "/workout": "workout",
  "/meals": "meals",
  "/progress": "progress",
  "/cardio": "cardio",
};

/** Which tour belongs to a path, if any. */
export function tourKeyFor(pathname: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return TOUR_PATHS[path] ?? null;
}

/** Friendly page name for the "Ask Coach" question; null on pages without one. */
export function pageLabelFor(pathname: string): string | null {
  const key = tourKeyFor(pathname);
  if (key) return TOURS[key]!.label;
  const first = pathname.split("/")[1] ?? "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1).replace(/-/g, " ") : null;
}

/** The question the whistle pre-fills for the Coach (the user still taps send). */
export function askCoachDraft(pathname: string): string {
  const label = pageLabelFor(pathname);
  return label
    ? `How can I get the most out of the ${label} page? Give me tips based on my goals and what I've logged.`
    : "How can I get the most out of this app? Give me tips based on my goals and what I've logged.";
}

/** Preference keys (per user). Prefix "tour_" is never a macro target and hidden from the Coach. */
export const TOUR_SEEN_PREFIX = "tour_seen_";
export const TOUR_WHISTLE_INTRO_KEY = "tour_whistle_intro";
export const tourSeenKey = (page: string) => `${TOUR_SEEN_PREFIX}${page}`;

/** Pages where neither the tour nor the whistle appears. */
export function tourHiddenOn(pathname: string): boolean {
  return pathname.startsWith("/onboarding");
}
