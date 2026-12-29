import { z } from 'zod';

/** Tasks to archive or restore in one go. */
export const taskIdsSchema = z.object({
  ids: z.array(z.string().uuid('Invalid task id')).min(1, 'Choose at least one task').max(2000, 'Choose at most 2000 tasks at a time'),
});

export const taskInitiativeSchema = z.object({
  programId: z.string(),
  stepId: z.string().optional(),
  dayNumber: z.number().int().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  deliverables: z.string().optional(),
  contentUrl: z.string().optional(),
  basePoints: z.number().int().default(100),
  proofType: z.string().default('text'),
  estimatedMinutes: z.number().int().default(15),
  timerSeconds: z.number().int().min(60).nullish(),
  isMilestone: z.boolean().default(false),
  milestoneLabel: z.string().optional(),
  bonusPoints: z.number().int().default(0),
  sortOrder: z.number().int().default(0),
  memberId: z.string().uuid().optional().nullable(),
});

export const updateTaskSchema = taskInitiativeSchema.partial().omit({ programId: true });
