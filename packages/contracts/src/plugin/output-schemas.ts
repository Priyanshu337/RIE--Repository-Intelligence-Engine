/**
 * Versioned Output Schemas (ADR-011): the envelope every plugin Output must
 * satisfy, plus per-schemaId refinements for the first-party schemas. The
 * host validates outputs against these before accepting them (RIE3004 on
 * violation) — consumers (CI, agents, tools) can rely on output shape.
 */
import { z } from "zod";
import type { Output } from "./plugin.js";

const artifactSchema = z.object({
  path: z.string().min(1),
  content: z.union([z.string(), z.instanceof(Buffer)]),
});

/** the envelope every Output must satisfy, regardless of schemaId */
export const outputEnvelopeSchema = z.object({
  pluginName: z.string().min(1),
  schemaId: z.string().regex(/^[a-z][a-z0-9-]*\/v\d+$/, "schemaId must look like 'name/v1'"),
  schemaVersion: z.string().regex(/^\d+\.\d+\.\d+$/, "schemaVersion must be semver"),
  deterministic: z.boolean(),
  artifacts: z.array(artifactSchema),
  meta: z.record(z.string(), z.unknown()).optional(),
});

/** per-schemaId structural refinements for the first-party output schemas */
export const OUTPUT_SCHEMAS: Record<string, z.ZodType> = {
  "report/v1": z.object({
    deterministic: z.literal(true),
    artifacts: z.array(artifactSchema).min(1),
    meta: z.object({ nodes: z.number(), edges: z.number() }).passthrough().optional(),
  }),
  "ai-context/v1": z.object({
    artifacts: z
      .array(artifactSchema)
      .min(1)
      .refine((a) => /^context\.(md|xml|json)$/.test(a[0]?.path ?? ""), {
        message: "first artifact must be context.(md|xml|json)",
      }),
    meta: z
      .object({
        seeds: z.number(),
        nodes: z.number(),
        edges: z.number(),
        estTokens: z.number(),
      })
      .passthrough()
      .optional(),
  }),
};

/** all violations, envelope first then schemaId-specific; empty = valid */
export function validateOutput(output: Output): string[] {
  const issues: string[] = [];
  const envelope = outputEnvelopeSchema.safeParse(output);
  if (!envelope.success) {
    issues.push(...envelope.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const schema = OUTPUT_SCHEMAS[output.schemaId];
  if (schema) {
    const refined = schema.safeParse(output);
    if (!refined.success) {
      issues.push(
        ...refined.error.issues.map(
          (i) => `[${output.schemaId}] ${i.path.join(".")}: ${i.message}`,
        ),
      );
    }
  }
  return issues;
}
