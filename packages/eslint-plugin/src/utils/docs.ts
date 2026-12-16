/** Repository page that documents a TestDrift rule (`docs/rules/<rule>.md`). */
export function ruleDocsUrl(ruleName: string): string {
  return `https://github.com/Sorevalo/testdrift/blob/main/docs/rules/${ruleName}.md`;
}
