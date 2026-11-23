import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function load(context, path) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
    .replace(/^import[\s\S]*?from ["'][^"']+["'];\n/gm, "")
    .replace(/export /g, "");
  vm.runInContext(source, context);
}

function comparisonRow(branchCode, isHoliday) {
  return {
    employee: { id: branchCode, fullName: branchCode, branchCode, salary: 480 },
    days: [{ dateKey: "2026-11-13", dayType: "workday", isHoliday,
      extraordinaryMinutes: isHoliday ? 480 : 0, supplementaryMinutes: 0 }],
    summary: {
      plannedDays: 1, daysWithPunches: 1, missingPunchDays: 0, unplannedWorkDays: 0, lateDays: 0,
      regularWorkedMinutes: isHoliday ? 0 : 480, regularTargetMinutes: isHoliday ? 0 : 480,
      plannedExtraordinaryMinutes: isHoliday ? 480 : 0,
      detectedExtraordinaryMinutes: isHoliday ? 480 : 0,
      lateMinutes: 0, salaryExpectedRaw: 480, salaryBaseAfterAttendanceRaw: 480,
      hourlyRateRaw: 2, salaryProjected: isHoliday ? 512 : 480,
    },
  };
}

function closureContext(rows) {
  const context = vm.createContext({
    URL,
    fetch: async (url, options) => {
      assert.equal(url.pathname, "/api/planner/attendance/comparison");
      assert.equal(url.searchParams.get("month"), "2026-11");
      assert.equal(options.cache, "no-store");
      return { ok: true, json: async () => ({ rows }) };
    },
  });
  vm.runInContext("const MONTHLY_HOURLY_DIVISOR = 240;", context);
  load(context, "modules/planner/lib/payroll/rates.js");
  load(context, "modules/planner/api/attendance/monthly-closure/route.js");
  return context;
}

for (const completeBaseHours of [false, true]) {
  test(`monthly closure preserves branch-specific hours and amounts (completeBaseHours=${completeBaseHours})`, async () => {
    const rows = [comparisonRow("SAL", false), comparisonRow("AMB", true)];
    const original = JSON.stringify(rows);
    const context = closureContext(rows);
    const snapshot = await context.buildComparisonSnapshot({
      url: "http://localhost/closure", headers: new Headers(),
    }, "2026-11", { completeBaseHours });
    const [salcedo, ambato] = snapshot.rows;
    assert.equal(salcedo.extraordinaryMinutes, 0);
    assert.equal(salcedo.holidayExtraordinaryMinutes, 0);
    assert.equal(salcedo.regularWorkedMinutes, 480);
    assert.equal(salcedo.salaryTotal, 480);
    assert.equal(ambato.extraordinaryMinutes, 480);
    assert.equal(ambato.holidayExtraordinaryMinutes, 480);
    assert.equal(ambato.salaryTotal, 512);
    assert.equal(snapshot.totals.extraordinaryMinutes, 480);
    assert.equal(snapshot.totals.holidayExtraordinaryMinutes, 480);
    assert.equal(snapshot.totals.extraordinaryAmount, 32);
    assert.equal(snapshot.totals.salaryTotal, 992);
    assert.equal(JSON.stringify(rows), original);
  });
}

test("closure keeps legitimate overtime separate from holiday overtime and supports old snapshots", () => {
  const context = closureContext([]);
  const salcedo = comparisonRow("SAL", false);
  salcedo.days[0].supplementaryMinutes = 60;
  salcedo.days[0].extraordinaryMinutes = 30;
  const [snapshot] = context.snapshotRows([salcedo]);
  assert.equal(snapshot.supplementaryMinutes, 60);
  assert.equal(snapshot.extraordinaryMinutes, 30);
  assert.equal(snapshot.holidayExtraordinaryMinutes, 0);
  assert.equal(context.holidayExtraordinaryMinutes([{ dayType: "holiday", extraordinaryMinutes: 60 }]), 60);
  assert.equal(context.holidayExtraordinaryMinutes([{ dayType: "holiday", isHoliday: false, extraordinaryMinutes: 60 }]), 0);
});
