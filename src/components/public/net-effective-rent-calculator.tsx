"use client";

import React, { useMemo, useState } from "react";
import { Calculator } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/primitives";
import { formatCurrency } from "@/lib/utils";

export function NetEffectiveRentCalculator() {
  const [baseRent, setBaseRent] = useState("1800");
  const [leaseTerm, setLeaseTerm] = useState("12");
  const [freeWeeks, setFreeWeeks] = useState("4");
  const [flatCredit, setFlatCredit] = useState("0");

  const math = useMemo(() => {
    const rent = Math.max(0, Number(baseRent) || 0);
    const months = Math.max(1, Number(leaseTerm) || 12);
    const weeksFree = Math.max(0, Number(freeWeeks) || 0);
    const credit = Math.max(0, Number(flatCredit) || 0);

    const grossTotal = rent * months;
    // Approximate value of free weeks using average 4.333 weeks/month
    const freeRentValue = Math.round((rent / 4.3333) * weeksFree);
    const totalConcession = Math.min(grossTotal, freeRentValue + credit);
    const netTotal = Math.max(0, grossTotal - totalConcession);
    const netEffectiveMonthly = Math.round(netTotal / months);
    const monthlySavings = Math.max(0, rent - netEffectiveMonthly);

    return {
      grossTotal,
      freeRentValue,
      totalConcession,
      netTotal,
      netEffectiveMonthly,
      monthlySavings,
    };
  }, [baseRent, leaseTerm, freeWeeks, flatCredit]);

  return (
    <Card className="border-brand-blue-border bg-white shadow-subtle">
      <CardHeader>
        <div className="flex items-center gap-2 text-brand-blue-hover">
          <Calculator className="h-4 w-4" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Interactive Calculator
          </span>
        </div>
        <CardTitle className="text-lg">Net Effective Rent Calculator</CardTitle>
        <CardDescription>
          Compare a community&apos;s advertised base rent against its true average monthly cost after upfront concessions.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="ner_base">Base Monthly Rent ($)</Label>
            <Input
              id="ner_base"
              type="number"
              min="0"
              step="25"
              value={baseRent}
              onChange={(e) => setBaseRent(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="ner_term">Lease Term (Months)</Label>
            <Select
              id="ner_term"
              value={leaseTerm}
              onChange={(e) => setLeaseTerm(e.target.value)}
            >
              <option value="12">12 months</option>
              <option value="13">13 months</option>
              <option value="14">14 months</option>
              <option value="15">15 months</option>
              <option value="18">18 months</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="ner_weeks">Free Rent (Weeks)</Label>
            <Select
              id="ner_weeks"
              value={freeWeeks}
              onChange={(e) => setFreeWeeks(e.target.value)}
            >
              <option value="0">None</option>
              <option value="2">2 weeks free</option>
              <option value="4">4 weeks (1 mo) free</option>
              <option value="6">6 weeks free</option>
              <option value="8">8 weeks (2 mo) free</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="ner_credit">Flat Look-&amp;-Lease Credit ($)</Label>
            <Input
              id="ner_credit"
              type="number"
              min="0"
              step="50"
              value={flatCredit}
              onChange={(e) => setFlatCredit(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-xl border border-brand-blue-border bg-brand-blue-subtle/50 p-4">
          <div>
            <span className="text-xs font-medium text-brand-slate block">
              Est. Net Effective Rent
            </span>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-brand-blue-hover">
              {formatCurrency(math.netEffectiveMonthly)}
              <span className="text-xs font-normal text-brand-slate">/mo</span>
            </p>
          </div>
          <div>
            <span className="text-xs font-medium text-brand-slate block">
              Total Concession Value
            </span>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-emerald-700">
              {formatCurrency(math.totalConcession)}
            </p>
          </div>
          <div>
            <span className="text-xs font-medium text-brand-slate block">
              Avg. Monthly Savings
            </span>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-brand-charcoal">
              {formatCurrency(math.monthlySavings)}
              <span className="text-xs font-normal text-brand-slate">/mo</span>
            </p>
          </div>
        </div>

        <p className="type-supporting">
          Estimate only: leasing offices often apply free weeks upfront in month 1 or 2 rather than discounting every invoice equally. Remember to budget for the full base rent ({formatCurrency(Number(baseRent) || 0)}/mo) upon lease renewal when concessions expire.
        </p>
      </CardContent>
    </Card>
  );
}
