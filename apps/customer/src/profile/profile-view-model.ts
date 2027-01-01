/**
 * §7 screens 20–22 — Profile / Settings / Help presentation.
 *
 * Pure module so the screen stays declarative. The name rule mirrors the
 * server's `PATCH /me` schema exactly (users.controller: 2–120 chars) — the
 * client never invents a constraint the API does not enforce, and never
 * blocks a value it would accept.
 */
import type { Me } from "../api/client";

export const NAME_MIN = 2;
export const NAME_MAX = 120;

/** Returns the first problem with the name, or null when it is submittable. */
export function validateName(raw: string): string | null {
  const name = raw.trim();
  if (name.length < NAME_MIN) return `Enter your name (at least ${NAME_MIN} characters).`;
  if (name.length > NAME_MAX) return `Keep your name under ${NAME_MAX} characters.`;
  return null;
}

export function initials(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

const ROLE_LABELS: Record<Me["role"], string> = {
  CUSTOMER: "Customer",
  DRIVER: "Driver",
  ADMIN: "Admin",
};

export interface ProfileRow {
  label: string;
  value: string;
  /** Phone is the identity — read-only in the MVP (§7.1.20, §15.3). */
  readOnly?: boolean;
}

/** Identity block (§7 screen 20): name, phone (read-only), account type. */
export function profileRows(me: Me | null): ProfileRow[] {
  if (!me) return [];
  return [
    { label: "Name", value: me.name?.trim() || "Not set yet" },
    { label: "Phone", value: me.phone, readOnly: true },
    { label: "Account", value: ROLE_LABELS[me.role] },
    { label: "Status", value: me.status === "ACTIVE" ? "Active" : me.status },
  ];
}

export interface FaqEntry {
  question: string;
  answer: string;
}

/**
 * §7 screen 22 FAQ-lite — static and offline-viewable by design (§7.1.22
 * "FAQ viewable offline; tickets need network"). Answers only restate
 * approved behaviour; nothing here promises a rule the spec does not have.
 */
export const FAQ: readonly FaqEntry[] = [
  {
    question: "How do I pay?",
    answer: "Cash on delivery — you hand the driver the exact amount shown on the delivery.",
  },
  {
    question: "Can I cancel my delivery?",
    answer: "Yes, before pickup: open the delivery and choose Cancel with a reason. After pickup the driver is already on the way, so cancel is no longer available.",
  },
  {
    question: "Where is my item right now?",
    answer: "Open History and tap the delivery to follow its status timeline — it updates as the driver moves through pickup and drop-off.",
  },
  {
    question: "The status says support is handling this delivery",
    answer: "A report is open on your delivery. The status shown is still the true status; support resolves it and the note disappears.",
  },
  {
    question: "The driver never arrived",
    answer: "Open the delivery and report an issue with a description — it reaches the support queue and an admin follows up.",
  },
];
