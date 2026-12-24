/**
 * Words that are said in an attribute, such as the name of a picture, are given
 * in both languages in data-said. Set those of the language that is shown
 * (DailyLang).
 */
export function say(within: ParentNode) {
  const language = document.documentElement.dataset.dailyLang === "en" ? "en" : "ko";
  for (const element of within.querySelectorAll<HTMLElement>("[data-said]")) {
    try {
      const said: Record<string, string> = JSON.parse(element.dataset.said ?? "{}")[language] ?? {};
      for (const [name, value] of Object.entries(said)) element.setAttribute(name, value);
    } catch {
      // The attribute keeps what it says.
    }
  }
}
