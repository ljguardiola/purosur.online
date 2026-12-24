import { describe, expect, it } from "vitest";
import {
  COST_OF_SALE_MOVEMENT_KINDS,
  isCostOfSaleMovementKind,
  type MarginAllocation,
  type MarginSaleLine,
  marginReport,
} from "./margin-report.js";

const lot = {
  technical: false,
  costIncomplete: false,
  cost: { totalCents: 5_000, quantity: 1_000 },
  costChanges: [],
  occurredAt: new Date("2026-03-01T12:00:00Z"),
  saleOccurredAt: new Date("2026-03-01T12:00:00Z"),
};

const CORRECTED = { totalCents: 9_000, quantity: 1_000 };
const ORIGINAL = { totalCents: 5_000, quantity: 1_000 };
const BEFORE_CORRECTION = new Date("2026-03-05T12:00:00Z");
const AFTER_CORRECTION = new Date("2026-03-15T12:00:00Z");
const costChanges = [{ changedAt: new Date("2026-03-10T12:00:00Z"), previous: ORIGINAL }];

function correctedLot(overrides: Partial<MarginAllocation> & { quantity: number }) {
  return allocation({
    cost: CORRECTED,
    costChanges,
    saleOccurredAt: BEFORE_CORRECTION,
    ...overrides,
  });
}

function allocation(overrides: Partial<MarginAllocation> & { quantity: number }): MarginAllocation {
  return { lotId: "lot-1", movementKind: "sale", ...lot, ...overrides };
}

function line(overrides: Partial<MarginSaleLine> = {}): MarginSaleLine {
  return {
    saleId: "sale-1",
    id: "p1",
    path: ["Azúcar 1 kg"],
    brandName: null,
    netContent: null,
    amount: 9_000,
    allocations: [allocation({ quantity: -1_000 })],
    ...overrides,
  };
}

const NOTHING_COUNTED = { amount: 0, cost: 0, margin: 0 };
const ONE_SALE_LEFT_OUT = { salesWithoutCost: 1, amountWithoutCost: 9_000 };

describe("marginReport", () => {
  it("reports no rows and zero totals without sold lines", () => {
    expect(marginReport([])).toEqual({
      rows: [],
      totals: {
        amount: 0,
        cost: 0,
        margin: 0,
        marginTenthsOfPercent: null,
        salesWithoutCost: 0,
        amountWithoutCost: 0,
      },
    });
  });

  it("subtracts the cost of the units sold from the amount, as a positive cost of sales", () => {
    const report = marginReport([line({ allocations: [allocation({ quantity: -2_000 })] })]);

    expect(report.rows).toEqual([
      {
        id: "p1",
        path: ["Azúcar 1 kg"],
        brandName: null,
        netContent: null,
        amount: 9_000,
        cost: 10_000,
        margin: -1_000,
        marginTenthsOfPercent: -111,
        salesWithoutCost: 0,
        amountWithoutCost: 0,
      },
    ]);
    expect(report.totals).toEqual({
      amount: 9_000,
      cost: 10_000,
      margin: -1_000,
      marginTenthsOfPercent: -111,
      salesWithoutCost: 0,
      amountWithoutCost: 0,
    });
  });

  it("adds up the cost of every lot a line took from, valued at each lot's own cost", () => {
    const cheap = { lotId: "cheap", cost: { totalCents: 1_000, quantity: 1_000 } };
    const dear = { lotId: "dear", cost: { totalCents: 3_000, quantity: 1_000 } };

    const report = marginReport([
      line({
        allocations: [
          allocation({ ...cheap, quantity: -1_000 }),
          allocation({ ...dear, quantity: -500 }),
        ],
      }),
    ]);

    expect(report.rows[0]?.cost).toBe(2_500);
  });

  it("rounds each lot's value half up to the cent", () => {
    const report = marginReport([
      line({
        allocations: [
          allocation({ lotId: "a", quantity: -1, cost: { totalCents: 1, quantity: 2 } }),
          allocation({ lotId: "b", quantity: -1, cost: { totalCents: 1, quantity: 2 } }),
        ],
      }),
    ]);

    expect(report.rows[0]?.cost).toBe(2);
  });

  it("nets the return of a line against its sale on the same lot", () => {
    const report = marginReport([
      line({
        amount: 4_500,
        allocations: [
          allocation({ quantity: -2_000 }),
          allocation({ movementKind: "return", quantity: 1_000 }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ amount: 4_500, cost: 5_000, margin: -500 });
  });

  it("costs nothing for a line whose units all came back", () => {
    const report = marginReport([
      line({
        amount: 0,
        allocations: [
          allocation({ quantity: -2_000 }),
          allocation({ movementKind: "return", quantity: 2_000 }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ amount: 0, cost: 0, margin: 0, salesWithoutCost: 0 });
  });

  it("keeps the cost of a line whose unit was exchanged for one of the same lot", () => {
    const exchanged = marginReport([
      line({
        allocations: [
          allocation({ quantity: -2_000 }),
          allocation({ movementKind: "return", quantity: 1_000 }),
          allocation({ movementKind: "exchange_out", quantity: -1_000 }),
        ],
      }),
    ]);
    const untouched = marginReport([line({ allocations: [allocation({ quantity: -2_000 })] })]);

    expect(exchanged).toEqual(untouched);
  });

  it("keeps the cost of a line whose unit was exchanged for one of another lot of the same cost", () => {
    const exchanged = marginReport([
      line({
        allocations: [
          allocation({ quantity: -2_000 }),
          allocation({ movementKind: "return", quantity: 1_000 }),
          allocation({ movementKind: "exchange_out", lotId: "lot-2", quantity: -1_000 }),
        ],
      }),
    ]);
    const untouched = marginReport([line({ allocations: [allocation({ quantity: -2_000 })] })]);

    expect(exchanged).toEqual(untouched);
  });

  it("moves the cost of an exchanged line by the difference of the replacement's lot cost", () => {
    const report = marginReport([
      line({
        allocations: [
          allocation({ quantity: -2_000 }),
          allocation({ movementKind: "return", quantity: 1_000 }),
          allocation({
            movementKind: "exchange_out",
            lotId: "dear",
            quantity: -1_000,
            cost: { totalCents: 7_000, quantity: 1_000 },
          }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ cost: 12_000, margin: -3_000, salesWithoutCost: 0 });
  });

  it("values a sale made before a cost correction at the cost the lot had and one made after at the corrected cost", () => {
    const report = marginReport([
      line({
        amount: 20_000,
        allocations: [
          correctedLot({ quantity: -4_000, occurredAt: BEFORE_CORRECTION }),
          correctedLot({ quantity: -6_000, occurredAt: AFTER_CORRECTION }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ cost: 4 * 5_000 + 6 * 9_000, margin: 20_000 - 74_000 });
  });

  it("keeps the cost and margin of a sale made before a correction when the lot's cost is corrected", () => {
    const sold = { amount: 8_000, quantity: -4_000, occurredAt: BEFORE_CORRECTION };
    const beforeCorrection = marginReport([
      line({ amount: sold.amount, allocations: [allocation({ quantity: sold.quantity })] }),
    ]);

    const afterCorrection = marginReport([
      line({
        amount: sold.amount,
        allocations: [correctedLot({ quantity: sold.quantity, occurredAt: sold.occurredAt })],
      }),
    ]);

    expect(afterCorrection).toEqual(beforeCorrection);
  });

  it("cancels a return made after a correction against its sale made before it, at the cost the sale had", () => {
    const report = marginReport([
      line({
        amount: 0,
        allocations: [
          correctedLot({ quantity: -2_000, occurredAt: BEFORE_CORRECTION }),
          correctedLot({ movementKind: "return", quantity: 2_000, occurredAt: AFTER_CORRECTION }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ amount: 0, cost: 0, margin: 0, salesWithoutCost: 0 });
  });

  it("reverses part of a sale made before a correction at the old cost when it comes back after it", () => {
    const report = marginReport([
      line({
        amount: 4_500,
        allocations: [
          correctedLot({ quantity: -2_000, occurredAt: BEFORE_CORRECTION }),
          correctedLot({ movementKind: "return", quantity: 1_000, occurredAt: AFTER_CORRECTION }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ cost: 5_000 });
  });

  it("keeps each cost of an exchange made after a correction of the lot its sale took from before it", () => {
    const report = marginReport([
      line({
        allocations: [
          correctedLot({ quantity: -1_000, occurredAt: BEFORE_CORRECTION }),
          correctedLot({ movementKind: "return", quantity: 1_000, occurredAt: AFTER_CORRECTION }),
          correctedLot({
            movementKind: "exchange_out",
            quantity: -1_000,
            occurredAt: AFTER_CORRECTION,
          }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ cost: 9_000, salesWithoutCost: 0 });
  });

  it("keeps the old cost of a sale and the corrected cost of an exchange of the same lot apart", () => {
    const report = marginReport([
      line({
        allocations: [
          correctedLot({ quantity: -1_000, occurredAt: BEFORE_CORRECTION }),
          correctedLot({
            movementKind: "exchange_out",
            quantity: -1_000,
            occurredAt: AFTER_CORRECTION,
          }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ cost: 5_000 + 9_000 });
  });

  it("leaves out a line whose return is valued at a cost its sale never took from the lot", () => {
    const report = marginReport([
      line({
        allocations: [
          correctedLot({ quantity: -1_000, occurredAt: AFTER_CORRECTION }),
          correctedLot({ movementKind: "return", quantity: 1_000, occurredAt: AFTER_CORRECTION }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("values a return whose line has no sale movement at the instant it came back", () => {
    const report = marginReport([
      line({
        allocations: [
          correctedLot({ quantity: -1_000, occurredAt: AFTER_CORRECTION }),
          correctedLot({
            movementKind: "return",
            quantity: 1_000,
            occurredAt: AFTER_CORRECTION,
            saleOccurredAt: null,
          }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ cost: 0, salesWithoutCost: 0 });
  });

  it("leaves out a line whose lot cost is unknown however the lot's cost was corrected", () => {
    const report = marginReport([
      line({
        allocations: [
          allocation({ quantity: -1_000, cost: null, costIncomplete: true, costChanges }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("leaves out a line whose sale took from no lot", () => {
    const report = marginReport([line({ allocations: [] })]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
    expect(report.totals).toEqual({
      ...NOTHING_COUNTED,
      marginTenthsOfPercent: null,
      ...ONE_SALE_LEFT_OUT,
    });
  });

  it("leaves out a line with a return its sale never took from a lot", () => {
    const report = marginReport([
      line({ amount: 0, allocations: [allocation({ movementKind: "return", quantity: 1_000 })] }),
    ]);

    expect(report.totals).toEqual({
      ...NOTHING_COUNTED,
      marginTenthsOfPercent: null,
      salesWithoutCost: 1,
      amountWithoutCost: 0,
    });
  });

  it("leaves out the whole line when any of its quantity came from a lot with an unknown cost", () => {
    const report = marginReport([
      line({
        allocations: [
          allocation({ lotId: "known", quantity: -1_000 }),
          allocation({ lotId: "unknown", quantity: -1_000, cost: null, costIncomplete: true }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("treats a technical lot as unknown even when it carries a cost", () => {
    const report = marginReport([
      line({ allocations: [allocation({ quantity: -1_000, technical: true })] }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("treats a lot flagged incomplete as unknown even when it carries a cost", () => {
    const report = marginReport([
      line({ allocations: [allocation({ quantity: -1_000, costIncomplete: true })] }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("counts a sale as left out by the lots its sale movement took from, even when everything came back", () => {
    const report = marginReport([
      line({
        amount: 0,
        allocations: [
          allocation({ quantity: -1_000, costIncomplete: true }),
          allocation({ movementKind: "return", quantity: 1_000, costIncomplete: true }),
        ],
      }),
    ]);

    expect(report.totals).toMatchObject({ salesWithoutCost: 1, amountWithoutCost: 0 });
  });

  it("leaves out a line with a return on a lot its sale never took from", () => {
    const report = marginReport([
      line({
        allocations: [
          allocation({ quantity: -1_000 }),
          allocation({ movementKind: "return", quantity: 500, lotId: "other" }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("leaves out a line that returned more to a lot than its sale took from it", () => {
    const report = marginReport([
      line({
        allocations: [
          allocation({ quantity: -1_000 }),
          allocation({ movementKind: "return", quantity: 1_500 }),
        ],
      }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("computes the margin over the lines with a known cost and reports the others apart", () => {
    const report = marginReport([
      line({
        saleId: "sale-1",
        amount: 100_000,
        allocations: [
          allocation({ quantity: -1_000, cost: { totalCents: 60_000, quantity: 1_000 } }),
        ],
      }),
      line({
        saleId: "sale-2",
        amount: 50_000,
        allocations: [allocation({ quantity: -1_000, cost: null, costIncomplete: true })],
      }),
    ]);

    expect(report.totals).toEqual({
      amount: 100_000,
      cost: 60_000,
      margin: 40_000,
      marginTenthsOfPercent: 400,
      salesWithoutCost: 1,
      amountWithoutCost: 50_000,
    });
  });

  it("counts the line with a known cost of a sale whose other line is left out", () => {
    const report = marginReport([
      line({ amount: 9_000 }),
      line({ amount: 500, allocations: [allocation({ quantity: -1_000, technical: true })] }),
    ]);

    expect(report.rows[0]).toMatchObject({
      amount: 9_000,
      cost: 5_000,
      margin: 4_000,
      salesWithoutCost: 1,
      amountWithoutCost: 500,
    });
  });

  it("leaves out a line whose lot has no cost even when the lot is not flagged incomplete", () => {
    const report = marginReport([
      line({ allocations: [allocation({ quantity: -1_000, cost: null })] }),
    ]);

    expect(report.rows[0]).toMatchObject({ ...NOTHING_COUNTED, ...ONE_SALE_LEFT_OUT });
  });

  it("counts a sale once in a row however many of its lines are left out, adding their amounts", () => {
    const unknown = [allocation({ quantity: -1_000, costIncomplete: true })];

    const report = marginReport([
      line({ saleId: "sale-1", amount: 100, allocations: unknown }),
      line({ saleId: "sale-1", amount: 200, allocations: unknown }),
      line({ saleId: "sale-2", amount: 400, allocations: unknown }),
    ]);

    expect(report.rows[0]).toMatchObject({ salesWithoutCost: 2, amountWithoutCost: 700 });
    expect(report.totals).toMatchObject({ salesWithoutCost: 2, amountWithoutCost: 700 });
  });

  it("counts a sale once in the totals when its left out lines fall in different rows", () => {
    const unknown = [allocation({ quantity: -1_000, costIncomplete: true })];

    const report = marginReport([
      line({ saleId: "sale-1", id: "p1", amount: 100, allocations: unknown }),
      line({ saleId: "sale-1", id: "p2", path: ["Sal"], amount: 200, allocations: unknown }),
    ]);

    expect(report.rows.map((row) => [row.salesWithoutCost, row.amountWithoutCost])).toEqual([
      [1, 200],
      [1, 100],
    ]);
    expect(report.totals).toMatchObject({ salesWithoutCost: 1, amountWithoutCost: 300 });
  });

  it("groups the lines by id, adding amounts and costs, and sorts the largest amount first", () => {
    const report = marginReport([
      line({
        id: "p1",
        path: ["Azúcar"],
        amount: 1_000,
        allocations: [allocation({ quantity: -200 })],
      }),
      line({
        id: "p2",
        path: ["Sal"],
        amount: 5_000,
        allocations: [allocation({ quantity: -200 })],
      }),
      line({
        id: "p1",
        path: ["Azúcar"],
        amount: 2_000,
        allocations: [allocation({ quantity: -400 })],
      }),
    ]);

    expect(
      report.rows.map(({ id, amount, cost, margin }) => ({ id, amount, cost, margin })),
    ).toEqual([
      { id: "p2", amount: 5_000, cost: 1_000, margin: 4_000 },
      { id: "p1", amount: 3_000, cost: 3_000, margin: 0 },
    ]);
    expect(report.totals).toEqual({
      amount: 8_000,
      cost: 4_000,
      margin: 4_000,
      marginTenthsOfPercent: 500,
      salesWithoutCost: 0,
      amountWithoutCost: 0,
    });
  });

  it("breaks a tie of amounts by the path, then by the id", () => {
    const report = marginReport([
      line({ id: "b", path: ["Sal"], amount: 100 }),
      line({ id: "z", path: ["Arroz"], amount: 100 }),
      line({ id: "a", path: ["Arroz"], amount: 100 }),
    ]);

    expect(report.rows.map((row) => row.id)).toEqual(["a", "z", "b"]);
  });

  it("breaks a tie of amounts by the numbers in the path names by value", () => {
    const report = marginReport([
      line({ id: "ten", path: ["Piso 10"], amount: 100 }),
      line({ id: "two", path: ["Piso 2"], amount: 100 }),
    ]);

    expect(report.rows.map((row) => row.id)).toEqual(["two", "ten"]);
  });

  it("breaks a tie of amounts and path by the code units of the id", () => {
    const report = marginReport([
      line({ id: "a9", path: ["Arroz"], amount: 100 }),
      line({ id: "B1", path: ["Arroz"], amount: 100 }),
      line({ id: "a10", path: ["Arroz"], amount: 100 }),
    ]);

    expect(report.rows.map((row) => row.id)).toEqual(["B1", "a10", "a9"]);
  });

  it("breaks a tie of amounts by comparing the path name by name, a parent before its children", () => {
    const report = marginReport([
      line({ id: "child", path: ["Almacén", "Dulces"], amount: 100 }),
      line({ id: "longer", path: ["Almacenes"], amount: 100 }),
      line({ id: "parent", path: ["Almacén"], amount: 100 }),
      line({ id: null, path: [], amount: 100 }),
    ]);

    expect(report.rows.map((row) => row.id)).toEqual([null, "parent", "child", "longer"]);
  });

  it("breaks a tie of amounts by the first name of the path before the names after it", () => {
    const report = marginReport([
      line({ id: "a", path: ["AB"], amount: 100 }),
      line({ id: "b", path: ["A", "B"], amount: 100 }),
    ]);

    expect(report.rows.map((row) => row.id)).toEqual(["b", "a"]);
  });

  it("gives a row its margin as tenths of a percent of its own amount", () => {
    const report = marginReport([
      line({ amount: 1_000, allocations: [allocation({ quantity: -150 })] }),
    ]);

    expect(report.rows[0]).toMatchObject({ margin: 250, marginTenthsOfPercent: 250 });
    expect(report.totals).toMatchObject({ margin: 250, marginTenthsOfPercent: 250 });
  });

  it("gives a negative margin a negative percentage", () => {
    const report = marginReport([
      line({ amount: 100, allocations: [allocation({ quantity: -24 })] }),
    ]);

    expect(report.rows[0]).toMatchObject({ margin: -20, marginTenthsOfPercent: -200 });
    expect(report.totals).toMatchObject({ margin: -20, marginTenthsOfPercent: -200 });
  });

  it("computes the total's percentage from the total amount and cost, not from the rows' percentages", () => {
    const report = marginReport([
      line({ id: "big", amount: 1_000, allocations: [allocation({ quantity: -100 })] }),
      line({ id: "small", amount: 100, allocations: [allocation({ quantity: -18 })] }),
    ]);

    expect(report.rows.map((row) => [row.amount, row.cost, row.marginTenthsOfPercent])).toEqual([
      [1_000, 500, 500],
      [100, 90, 100],
    ]);
    expect(report.totals).toMatchObject({ margin: 510, marginTenthsOfPercent: 464 });
  });

  it("gives no percentage to a row or total whose amount is zero", () => {
    const report = marginReport([
      line({ amount: 0, allocations: [allocation({ quantity: -100 })] }),
    ]);

    expect(report.rows[0]).toMatchObject({ amount: 0, marginTenthsOfPercent: null });
    expect(report.totals.marginTenthsOfPercent).toBeNull();
  });

  it("keeps the lines without a category in one row", () => {
    const report = marginReport([
      line({ id: null, path: [], amount: 100 }),
      line({ id: null, path: [], amount: 200 }),
    ]);

    expect(report.rows).toEqual([
      {
        id: null,
        path: [],
        brandName: null,
        netContent: null,
        amount: 300,
        cost: 10_000,
        margin: -9_700,
        marginTenthsOfPercent: -32_333,
        salesWithoutCost: 0,
        amountWithoutCost: 0,
      },
    ]);
  });

  it("carries the brand name and net content of a product row", () => {
    const report = marginReport([
      line({ brandName: "Vitora", netContent: { quantity: 30, unit: "ML" } }),
    ]);

    expect(report.rows[0]).toMatchObject({
      brandName: "Vitora",
      netContent: { quantity: 30, unit: "ML" },
    });
  });
});

describe("COST_OF_SALE_MOVEMENT_KINDS", () => {
  it("lists the movements whose cost is cost of sale: the sale, the return of its units and their replacement", () => {
    expect(COST_OF_SALE_MOVEMENT_KINDS).toEqual(["sale", "return", "exchange_out"]);
  });
});

describe("isCostOfSaleMovementKind", () => {
  it.each(["sale", "return", "exchange_out"])("counts the cost of a %s movement", (kind) => {
    expect(isCostOfSaleMovementKind(kind)).toBe(true);
  });

  it.each(["loss", "sale_void", "receipt"])("never counts the cost of a %s movement", (kind) => {
    expect(isCostOfSaleMovementKind(kind)).toBe(false);
  });
});
