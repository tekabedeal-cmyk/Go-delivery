/**
 * Shared types & enums (PROPOSAL-v1 §3): single source of truth across
 * customer/driver/admin/backend so status values never drift.
 * Values mirror `backend/prisma/schema.prisma` exactly — keep in sync.
 * zod schemas (F5/F6) land here at the API implementation pass.
 */

/** §10.1 — 12 states. PROBLEM is NOT a status; it is Delivery.problemFlag. */
export const DeliveryStatus = {
  REQUESTED: "REQUESTED",
  CONFIRMED: "CONFIRMED",
  DRIVER_ASSIGNED: "DRIVER_ASSIGNED",
  DRIVER_EN_ROUTE: "DRIVER_EN_ROUTE",
  ARRIVED_AT_PICKUP: "ARRIVED_AT_PICKUP",
  PICKED_UP: "PICKED_UP",
  IN_TRANSIT: "IN_TRANSIT",
  ARRIVED_AT_DROPOFF: "ARRIVED_AT_DROPOFF",
  DELIVERED: "DELIVERED",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
  FAILED: "FAILED",
} as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export const UserRole = {
  CUSTOMER: "CUSTOMER",
  DRIVER: "DRIVER",
  ADMIN: "ADMIN",
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

/** Driver approval status (§19.2) — not the online/offline flag. */
export const DriverStatus = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  SUSPENDED: "SUSPENDED",
} as const;
export type DriverStatus = (typeof DriverStatus)[keyof typeof DriverStatus];

/** Offer status lives on DriverAssignment, separate from Delivery.status (round 4). */
export const AssignmentStatus = {
  OFFERED: "OFFERED",
  ACCEPTED: "ACCEPTED",
  DECLINED: "DECLINED",
  EXPIRED: "EXPIRED",
  REASSIGNED: "REASSIGNED",
} as const;
export type AssignmentStatus = (typeof AssignmentStatus)[keyof typeof AssignmentStatus];

export const AssignmentSource = {
  AUTO: "AUTO",
  ADMIN: "ADMIN",
} as const;
export type AssignmentSource = (typeof AssignmentSource)[keyof typeof AssignmentSource];

/** In-app is the durable source of truth; push/SMS best-effort (§16.2). */
export const NotificationChannel = {
  IN_APP: "IN_APP",
  PUSH: "PUSH",
  SMS: "SMS",
} as const;
export type NotificationChannel =
  (typeof NotificationChannel)[keyof typeof NotificationChannel];

export const IncidentStatus = {
  OPEN: "OPEN",
  RESOLVED: "RESOLVED",
} as const;
export type IncidentStatus = (typeof IncidentStatus)[keyof typeof IncidentStatus];
