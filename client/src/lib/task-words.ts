/**
 * A task's status and priority, in words and tones, wherever a task is drawn:
 * My Workspace (features/workspace/labels.ts) and the card in a chat message
 * (features/comms/chat/task-card.tsx). Tones are the UI kit's, never a colour.
 */
import type { Tone } from "@/components/ui/pill";
import type { workspaceTask } from "@shared";

type TaskStatus = (typeof workspaceTask.STATUSES)[number];
type TaskPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

export const STATUS_LABEL: Record<TaskStatus, string> = {
  TO_DO: "To Do",
  IN_PROGRESS: "In Progress",
  IN_REVIEW: "In Review",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

export const STATUS_TONE: Record<TaskStatus, Tone> = {
  TO_DO: "mute",
  IN_PROGRESS: "blue",
  IN_REVIEW: "warn",
  DONE: "ok",
  CANCELLED: "bad",
};

export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  LOW: "Low",
  NORMAL: "Normal",
  HIGH: "High",
  URGENT: "Urgent",
};

export const PRIORITY_TONE: Record<TaskPriority, Tone> = {
  LOW: "mute",
  NORMAL: "mute",
  HIGH: "warn",
  URGENT: "bad",
};
