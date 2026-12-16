import { z } from 'zod';
import { INCIDENT_STATUSES, PROJECT_ENVIRONMENTS, SEVERITIES, TIME_RANGES } from './constants.js';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'Enter a valid email address' }));

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .refine((v) => /[a-z]/i.test(v) && /\d/.test(v), 'Include at least one letter and one number');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(80),
  email,
  password: passwordSchema,
  organizationName: z.string().trim().min(2, 'Enter an organization name').max(80),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(80),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password').max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

export const switchOrganizationSchema = z.object({ organizationId: objectIdSchema });

export const projectCreateSchema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters').max(60, 'Use at most 60 characters'),
  description: z.string().trim().max(280, 'Use at most 280 characters').default(''),
  environment: z.enum(PROJECT_ENVIRONMENTS).default('development'),
});
export type ProjectCreateInput = z.input<typeof projectCreateSchema>;

export const projectUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(280),
    environment: z.enum(PROJECT_ENVIRONMENTS),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update');
export type ProjectUpdateInput = z.infer<typeof projectUpdateSchema>;

export const simulationStartSchema = z.object({
  projectId: objectIdSchema,
  scenario: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
});
export type SimulationStartInput = z.infer<typeof simulationStartSchema>;

export const simulationProjectSchema = z.object({ projectId: objectIdSchema });

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)));

export const incidentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: csv(INCIDENT_STATUSES).optional(),
  severity: csv(SEVERITIES).optional(),
  projectId: objectIdSchema.optional(),
  category: z.coerce.number().int().min(1).max(3).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type IncidentQuery = z.infer<typeof incidentQuerySchema>;

export const overviewQuerySchema = z.object({
  projectId: objectIdSchema.optional(),
  range: z.enum(TIME_RANGES).default('1h'),
});

export const metricsQuerySchema = z.object({
  projectId: objectIdSchema,
  range: z.enum(TIME_RANGES).default('15m'),
});
