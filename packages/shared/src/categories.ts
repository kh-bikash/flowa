import { z } from 'zod';

/**
 * The bucket an observation gets filed under. Deliberately small: a long tail of
 * categories makes the model waver between near-synonyms, and makes the
 * dashboard's grouping useless.
 */
export const ACTIVITY_CATEGORIES = [
  'coding',
  'code_review',
  'documentation',
  'research',
  'communication',
  'design',
  'data_analysis',
  'project_management',
  'learning',
  'media',
  'shopping',
  'social',
  'personal_admin',
  'idle',
  'other',
] as const;

export const activityCategorySchema = z.enum(ACTIVITY_CATEGORIES);
export type ActivityCategory = z.infer<typeof activityCategorySchema>;

/** How engaged the user looks, as judged from the screen. */
export const FOCUS_LEVELS = ['focused', 'browsing', 'idle'] as const;
export const focusLevelSchema = z.enum(FOCUS_LEVELS);
export type FocusLevel = z.infer<typeof focusLevelSchema>;

/** Human-readable labels for the dashboard. */
export const CATEGORY_LABELS: Record<ActivityCategory, string> = {
  coding: 'Coding',
  code_review: 'Code review',
  documentation: 'Documentation',
  research: 'Research',
  communication: 'Communication',
  design: 'Design',
  data_analysis: 'Data & analytics',
  project_management: 'Project management',
  learning: 'Learning',
  media: 'Media',
  shopping: 'Shopping',
  social: 'Social',
  personal_admin: 'Personal admin',
  idle: 'Idle',
  other: 'Other',
};
