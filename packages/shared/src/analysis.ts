import { z } from 'zod';
import { ACTIVITY_CATEGORIES, activityCategorySchema, focusLevelSchema, FOCUS_LEVELS } from './categories.ts';

/**
 * What the vision model must return for one screenshot. Kept flat and small:
 * every field either shows up in the dashboard or gates a storage decision.
 */
export const screenAnalysisSchema = z.object({
  /** One or two sentences, written in the third person ("The user is …"). */
  summary: z.string().min(1).max(600),
  /** Short imperative label for the timeline row, e.g. "Reviewing a pull request". */
  activity: z.string().min(1).max(120),
  category: activityCategorySchema,
  /** The product or site in view, as the model reads it off the screen. */
  appOrSite: z.string().max(120),
  /** Up to a handful of concrete nouns — repo names, doc titles, subjects. */
  topics: z.array(z.string().max(60)).max(6),
  focusLevel: focusLevelSchema,
  /**
   * Set when the screen shows credentials, payment details, medical or other
   * clearly private content. Drives suppression of the summary text.
   */
  containsSensitiveContent: z.boolean(),
  sensitiveReason: z.string().max(200).nullable(),
  confidence: z.number().min(0).max(1),
});

export type ScreenAnalysis = z.infer<typeof screenAnalysisSchema>;

/**
 * JSON Schema handed to the Messages API via `output_config.format`.
 *
 * Written by hand rather than generated because the API's schema subset is
 * narrower than JSON Schema: every object needs `additionalProperties: false`
 * and an exhaustive `required`, and numeric/length constraints (`maximum`,
 * `maxItems`, `maxLength`) are not supported. Those bounds are still enforced —
 * by `screenAnalysisSchema` above, once the response comes back.
 */
export const SCREEN_ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'One or two sentences describing what the user is doing, in the third person.',
    },
    activity: {
      type: 'string',
      description: 'A short label for this activity, e.g. "Reviewing a pull request".',
    },
    category: {
      type: 'string',
      enum: [...ACTIVITY_CATEGORIES],
      description: 'The single best-fitting category.',
    },
    appOrSite: {
      type: 'string',
      description: 'The application or website visible on screen. Empty string if unclear.',
    },
    topics: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 6 concrete topics, repository names, or document titles visible on screen.',
    },
    focusLevel: {
      type: 'string',
      enum: [...FOCUS_LEVELS],
      description:
        'focused = actively producing work; browsing = reading or navigating; idle = nothing meaningful on screen.',
    },
    containsSensitiveContent: {
      type: 'boolean',
      description:
        'True if the screen shows credentials, payment or banking details, medical information, or other clearly private personal data.',
    },
    sensitiveReason: {
      type: ['string', 'null'],
      description: 'Why the screen is sensitive. Null when containsSensitiveContent is false.',
    },
    confidence: {
      type: 'number',
      description: 'Confidence between 0 and 1 that this reading of the screen is correct.',
    },
  },
  required: [
    'summary',
    'activity',
    'category',
    'appOrSite',
    'topics',
    'focusLevel',
    'containsSensitiveContent',
    'sensitiveReason',
    'confidence',
  ],
  additionalProperties: false,
} as const;

/** Where an analysis came from — surfaced in the dashboard so AI rows are labelled. */
export const analysisSourceSchema = z.enum(['claude', 'heuristic', 'skipped']);
export type AnalysisSource = z.infer<typeof analysisSourceSchema>;

export const storedAnalysisSchema = screenAnalysisSchema.extend({
  source: analysisSourceSchema,
  model: z.string().nullable(),
  /** True when redaction rewrote the summary before storage. */
  redacted: z.boolean(),
});

export type StoredAnalysis = z.infer<typeof storedAnalysisSchema>;
