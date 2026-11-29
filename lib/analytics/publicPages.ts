/**
 * Public pages listed in the dashboard's page selectors, even before they have data. Pages that are
 * tracked but not listed here (new pages) are added automatically from the collected data.
 */
export const PUBLIC_PAGES = [
  "/",
  "/test-my-child",
  "/train-with-us",
  "/adult",
  "/for-organisations",
  "/early-years-pe-conference",
  "/about",
  "/report",
  "/privacy",
  "/terms",
  "/cookies",
] as const;

/** Paths the admin may request: an absolute path with safe characters only. */
export function isValidPath(path: string): boolean {
  return /^\/[A-Za-z0-9\-_/.:]{0,199}$/.test(path) && !path.includes("..");
}
