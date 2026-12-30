export interface Household {
  id: number;
  name: string;
  archives: { id: number; name: string }[];
  members: { id: number; name: string; role: "owner" | "adult"; can_invite: boolean }[];
  profiles: { id: number; name: string; portions: number }[];
  invitations: { id: number; expires_at: string }[];
}

export function inviteFragment() {
  const match = /^#foyer=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
  return match?.[1] ?? "";
}
