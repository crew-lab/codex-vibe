import type { EditStartToolInput, ReviewStartToolInput, WaitOptions } from "../../src/contracts.js";
import { RunManager } from "../../src/core/run-manager.js";

type DispatchMode = "review" | "edit";

async function authorizedStart<T extends DispatchMode>(manager: RunManager, mode: T, input: T extends "review" ? Omit<ReviewStartToolInput, "authorization_id" | "attempt_id"> : Omit<EditStartToolInput, "authorization_id" | "attempt_id">, wait?: WaitOptions) {
  return mode === "review"
    ? manager.reviewStart(input as ReviewStartToolInput, wait)
    : manager.editStart(input as EditStartToolInput, wait);
}

export function authorizedReviewStart(manager: RunManager, input: Omit<ReviewStartToolInput, "authorization_id" | "attempt_id">, wait?: WaitOptions) {
  return authorizedStart(manager, "review", input, wait);
}

export function authorizedEditStart(manager: RunManager, input: Omit<EditStartToolInput, "authorization_id" | "attempt_id">, wait?: WaitOptions) {
  return authorizedStart(manager, "edit", input, wait);
}
