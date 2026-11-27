export type Role = "super_admin" | "billing" | "support";

export type Permission =
  | "tenant:create"
  | "tenant:payment"
  | "tenant:suspend"
  | "tenant:extend_trial"
  | "tenant:change_plan"
  | "tenant:features"
  | "tenant:cancel"
  | "tenant:provision"
  | "tenant:reset_owner"
  | "plans:edit"
  | "tenant:domains";

const MATRIX: Record<Role, readonly Permission[]> = {
  super_admin: ["tenant:create", "tenant:payment", "tenant:suspend", "tenant:extend_trial", "tenant:change_plan", "tenant:features", "tenant:cancel", "tenant:provision", "tenant:reset_owner", "plans:edit", "tenant:domains"],
  billing: ["tenant:create", "tenant:payment", "tenant:suspend", "tenant:extend_trial", "tenant:change_plan", "tenant:features", "tenant:provision", "tenant:domains"],
  support: ["tenant:extend_trial", "tenant:reset_owner"],
};

export function can(role: Role, p: Permission): boolean {
  return MATRIX[role].includes(p);
}
