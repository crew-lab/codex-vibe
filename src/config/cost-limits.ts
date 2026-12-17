export const COST_LIMIT_SETTING = "limits.max_cost_usd";
export const BUDGET_COST_SETTING = "budgets.<root>.max_cost_usd_per_day";

export function costLimitUnavailable(setting: string): string {
  return `${setting} cannot be enforced: no backend reports a price the supervisor can rely on. Remove it; to bound a run, use limits.max_tokens on the app-server backend.`;
}
