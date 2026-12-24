import { z } from "zod";
import {
  answeredRangeSchema,
  netContentSchema,
  recordIdSchema,
  reportGroupSchema,
  reportQuerySchema,
} from "../shared/index.js";

const cents = z.int();
const count = z.int().nonnegative();

export const marginReportQuerySchema = reportQuerySchema.and(
  z.object({ group: reportGroupSchema }),
);

export const marginReportSchema = z.object({
  range: answeredRangeSchema,
  group: reportGroupSchema,
  rows: z.array(
    z.object({
      id: recordIdSchema().nullable(),
      path: z.array(z.string()),
      brandName: z.string().nullable(),
      netContent: netContentSchema.nullable(),
      amount: cents.nonnegative(),
      cost: cents.nonnegative(),
      margin: cents,
      marginTenthsOfPercent: z.int().nullable(),
      salesWithoutCost: count,
      amountWithoutCost: cents.nonnegative(),
    }),
  ),
  totals: z.object({
    amount: cents.nonnegative(),
    cost: cents.nonnegative(),
    margin: cents,
    marginTenthsOfPercent: z.int().nullable(),
    salesWithoutCost: count,
    amountWithoutCost: cents.nonnegative(),
  }),
});

export type MarginReportQuery = z.output<typeof marginReportQuerySchema>;
export type MarginReportBody = z.output<typeof marginReportSchema>;
