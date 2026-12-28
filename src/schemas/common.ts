import { z } from "zod";

// Never let a comma-separated list through a single-target action.
export const singleTargetId = z
  .string()
  .regex(/^[-\w=.]{1,250}$/, "One target ID is required.");

export const videoIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{11}$/)
  .describe("YouTube video ID (e.g. 'dQw4w9WgXcQ').");

export const channelIdSchema = z
  .string()
  .min(8)
  .describe("YouTube channel ID (starts with 'UC...').");

export const playlistIdSchema = z
  .string()
  .min(8)
  .describe("YouTube playlist ID.");

export const commentIdSchema = singleTargetId
  .min(8)
  .describe("YouTube comment ID.");

export const pageTokenSchema = z
  .string()
  .optional()
  .describe(
    "Opaque pagination token from a previous response's nextPageToken.",
  );

export const maxResultsSchema = z
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .describe("Max items per page (1-50, default 25).");

export const dateRangeSchema = z
  .string()
  .describe(
    "Date range: preset ('last_7_days', 'last_14_days', 'last_28_days', 'last_30_days', 'last_90_days', 'last_365_days') or 'YYYY-MM-DD..YYYY-MM-DD'.",
  );
