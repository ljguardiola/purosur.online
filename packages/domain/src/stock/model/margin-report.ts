import type { ProductBrandAndNetContent } from "../../catalog/index.js";
import {
  compareCodeUnits,
  compareSpanishPaths,
  marginTenthsOfPercent,
} from "../../shared/index.js";
import { type LotCostChange, lotCostAt } from "./lot-cost-at.js";
import { isLotCostIncomplete, type LotCost, lotValueCents } from "./lot-value.js";
import type { StockMovementKind } from "./stock-movement-kind.js";

export const COST_OF_SALE_MOVEMENT_KINDS = [
  "sale",
  "return",
  "exchange_out",
] as const satisfies readonly StockMovementKind[];

export type CostOfSaleMovementKind = (typeof COST_OF_SALE_MOVEMENT_KINDS)[number];

export function isCostOfSaleMovementKind(kind: string): kind is CostOfSaleMovementKind {
  return COST_OF_SALE_MOVEMENT_KINDS.some((costOfSaleKind) => costOfSaleKind === kind);
}

export interface MarginAllocation {
  lotId: string;
  movementKind: CostOfSaleMovementKind;
  quantity: number;
  technical: boolean;
  costIncomplete: boolean;
  cost: LotCost | null;
  costChanges: readonly LotCostChange[];
  occurredAt: Date;
  saleOccurredAt: Date | null;
}

export interface MarginSaleLine extends ProductBrandAndNetContent {
  saleId: string;
  id: string | null;
  path: readonly string[];
  amount: number;
  allocations: readonly MarginAllocation[];
}

export interface MarginTotals {
  amount: number;
  cost: number;
  margin: number;
  marginTenthsOfPercent: number | null;
  salesWithoutCost: number;
  amountWithoutCost: number;
}

export interface MarginOfGroup extends MarginTotals, ProductBrandAndNetContent {
  id: string | null;
  path: readonly string[];
}

export interface MarginReport {
  rows: MarginOfGroup[];
  totals: MarginTotals;
}

function valuedAt({ movementKind, occurredAt, saleOccurredAt }: MarginAllocation): Date {
  return movementKind === "return" ? (saleOccurredAt ?? occurredAt) : occurredAt;
}

interface LotNet {
  net: number;
  allocation: MarginAllocation;
}

function netByLotAndCost(allocations: readonly MarginAllocation[]): LotNet[] {
  const lots = new Map<string, LotNet>();
  for (const allocation of allocations) {
    const cost = lotCostAt(allocation, valuedAt(allocation));
    const key = `${allocation.lotId}:${cost?.totalCents}/${cost?.quantity}`;
    const lot = lots.get(key);
    lots.set(key, {
      net: (lot?.net ?? 0) + allocation.quantity,
      allocation: lot?.allocation ?? { ...allocation, cost },
    });
  }
  return [...lots.values()];
}

function knownCostOfSales(allocations: readonly MarginAllocation[]): number | null {
  const lots = netByLotAndCost(allocations);
  if (lots.length === 0) {
    return null;
  }
  let cost = 0;
  for (const { net, allocation } of lots) {
    const value = lotValueCents({
      remaining: net,
      cost: allocation.cost,
      costIncomplete: isLotCostIncomplete(allocation),
    });
    if (value === null || net > 0) {
      return null;
    }
    cost -= value;
  }
  return cost;
}

function marginOverAmount(amount: number, cost: number): number | null {
  return marginTenthsOfPercent(
    { numerator: BigInt(amount), denominator: 1n },
    { numerator: BigInt(cost), denominator: 1n },
  );
}

function rowOrder(a: MarginOfGroup, b: MarginOfGroup): number {
  return (
    b.amount - a.amount ||
    compareSpanishPaths(a.path, b.path) ||
    compareCodeUnits(String(a.id), String(b.id))
  );
}

export function marginReport(lines: readonly MarginSaleLine[]): MarginReport {
  const groups = new Map<string | null, MarginOfGroup>();
  const salesWithoutCostOfGroup = new Map<string | null, Set<string>>();
  const salesWithoutCost = new Set<string>();
  for (const line of lines) {
    const group = groups.get(line.id) ?? {
      id: line.id,
      path: line.path,
      brandName: line.brandName,
      netContent: line.netContent,
      amount: 0,
      cost: 0,
      margin: 0,
      marginTenthsOfPercent: null,
      salesWithoutCost: 0,
      amountWithoutCost: 0,
    };
    let { amount, cost, amountWithoutCost } = group;
    const leftOut = salesWithoutCostOfGroup.get(line.id) ?? new Set<string>();
    const lineCost = knownCostOfSales(line.allocations);
    if (lineCost === null) {
      amountWithoutCost += line.amount;
      leftOut.add(line.saleId);
      salesWithoutCost.add(line.saleId);
    } else {
      amount += line.amount;
      cost += lineCost;
    }
    salesWithoutCostOfGroup.set(line.id, leftOut);
    groups.set(line.id, {
      ...group,
      amount,
      cost,
      margin: amount - cost,
      marginTenthsOfPercent: marginOverAmount(amount, cost),
      salesWithoutCost: leftOut.size,
      amountWithoutCost,
    });
  }
  const rows = [...groups.values()].sort(rowOrder);
  const amount = rows.reduce((sum, row) => sum + row.amount, 0);
  const cost = rows.reduce((sum, row) => sum + row.cost, 0);
  return {
    rows,
    totals: {
      amount,
      cost,
      margin: amount - cost,
      marginTenthsOfPercent: marginOverAmount(amount, cost),
      salesWithoutCost: salesWithoutCost.size,
      amountWithoutCost: rows.reduce((sum, row) => sum + row.amountWithoutCost, 0),
    },
  };
}
