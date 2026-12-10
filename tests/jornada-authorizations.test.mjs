import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as dateFns from "date-fns";
import * as constants from "../modules/planner/lib/payroll/laborConstants.js";

const context = vm.createContext({ ...dateFns, ...constants, Date, Map, Set });
function load(path) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
    .replace(/^import[\s\S]*?from ["'][^"']+["'];\n/gm, "").replace(/export /g, "");
  vm.runInContext(source, context);
}
load("lib/datetime/ecuador.js");
load("modules/planner/lib/planning/holidays.js");
load("modules/planner/lib/planning/jornadaAuthorizations.js");
load("modules/planner/lib/attendance/punchIdentity.js");
load("modules/planner/lib/attendance/exemptions.js");
load("modules/planner/api/attendance/comparison/route.js");
const version = { effectiveFromDateKey: "2026-11-01", startDateKey: "2026-11-01", endDateKey: "2026-12-31", isEnabled: true,
  baseMinutes: 360, maxAdditionalMinutes: 60, weekdays: [1,2,3,4,5], intervals: [{startTime:"12:30",endTime:"13:00"},{startTime:"17:30",endTime:"18:00"}] };
const schedule = { dateKey: "2026-11-04", dayOfWeek: 3, dayType: "workday", source: "operational", startTime: "09:30", endTime:"17:30", lunchStartTime:"12:30", lunchEndTime:"14:30", lunchDurationMinutes:120, tags:[] };
function compare(times, config = version, plannedDay = schedule) {
  const day = config && context.canApplyJornada(plannedDay, config) ? { ...plannedDay, jornadaAuthorization: config } : { ...plannedDay };
  const punches = times.map((time, i) => ({ _id: String(i), punchedAt: new Date(`${day.dateKey}T${time}:00-05:00`) }));
  const result = context.compareDay(day, punches);
  const classified = context.applyMonthlyHourTarget(context.applyWeeklyExtraByAttendance([result]))[0];
  return context.applyJornadaApproval(context.applyDayDecision(classified), config);
}

test("individual authorization counts 6 ordinary hours and 1 authorized additional hour", () => {
  const result = compare(["09:30","13:00","14:30","18:00"]);
  assert.equal(result.workedMinutes,420);
  assert.equal(result.regularWorkedMinutes,360);
  assert.equal(result.supplementaryMinutes,60);
  assert.equal(result.additionalSupplementaryMinutes,0);
  assert.equal(result.lunchDiscountMinutes,90);
  assert.equal(result.authorization.source,"jornada_authorization");
});

test("retroactive December closure changes only the employee with an authorization", async () => {
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08", "2026-12-09"];
  const record = { versions: [{ ...version, effectiveFromDateKey: "2026-12-01", startDateKey: "2026-12-01" }] };
  function row(employeeId, records) {
    const days = dates.map(dateKey => compare(["09:30", "13:00", "14:30", "18:00"],
      context.resolveJornadaVersion(records.get(employeeId), dateKey), { ...schedule, dateKey }));
    const supplementaryMinutes = days.reduce((sum, day) => sum + day.supplementaryMinutes, 0);
    return { employee: { id: employeeId, fullName: employeeId, salary: 480 }, days,
      summary: { plannedDays: days.length, daysWithPunches: days.length, missingPunchDays: 0, unplannedWorkDays: 0, lateDays: 0, lateMinutes: 0,
        regularWorkedMinutes: days.reduce((sum, day) => sum + day.regularWorkedMinutes, 0), regularTargetMinutes: 360 * days.length,
        hourlyRateRaw: 2, salaryExpectedRaw: 480, salaryBaseAfterAttendanceRaw: 480, salaryProjected: 480 + supplementaryMinutes / 60 * 3 } };
  }
  const ids = ["authorized", "other-1", "other-2"];
  const before = ids.map(id => row(id, new Map()));
  const after = ids.map(id => row(id, new Map([["authorized", record]])));
  assert.deepEqual(after.slice(1), before.slice(1));
  assert.equal(after[0].summary.regularWorkedMinutes, 2520);
  assert.equal(after[0].days.reduce((sum, day) => sum + day.supplementaryMinutes, 0), 420);
  const closure = vm.createContext({ URL, MONTHLY_HOURLY_DIVISOR: 240,
    fetch: async () => ({ ok: true, json: async () => ({ rows: after }) }) });
  const loadClosure = path => vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
    .replace(/^import[\s\S]*?from ["'][^"']+["'];\n/gm, "").replace(/export /g, ""), closure);
  loadClosure("modules/planner/lib/payroll/rates.js");
  loadClosure("modules/planner/api/attendance/monthly-closure/route.js");
  for (const completeBaseHours of [false, true]) {
    const snapshot = await closure.buildComparisonSnapshot({ url: "http://localhost/closure", headers: new Headers() }, "2026-12", { completeBaseHours });
    assert.equal(snapshot.rows[0].supplementaryMinutes, 420);
    assert.equal(snapshot.rows[0].regularWorkedMinutes, 2520);
    assert.equal(snapshot.rows[0].salaryTotal, 501);
    assert.equal(snapshot.rows[1].supplementaryMinutes, 0);
    assert.equal(snapshot.rows[2].supplementaryMinutes, 0);
    assert.equal(snapshot.totals.supplementaryMinutes, 420);
    assert.equal(snapshot.totals.supplementaryAmount, 21);
  }
});
test("the identical punches keep the existing lunch rule for other employees", () => {
  const result = compare(["09:30","13:00","14:30","18:00"], null);
  assert.equal(result.workedMinutes,390);
  assert.equal(result.lunchDiscountMinutes,120);
  assert.equal(result.supplementaryMinutes,0);
});
test("partial work, late arrival and excess time are bounded without duplicate extras", () => {
  assert.equal(compare(["09:30","12:45","14:30","17:45"]).supplementaryMinutes,30);
  assert.equal(compare(["09:35","12:40","14:32","17:42"]).supplementaryMinutes,15);
  assert.equal(compare(["09:35","13:00","14:30","18:00"]).supplementaryMinutes,55);
  const result = compare(["09:30","13:15","14:30","18:30"]);
  assert.equal(result.supplementaryMinutes,60);
  assert.equal(result.additionalSupplementaryMinutes,45);
  assert.equal(context.applyJornadaApproval(result,version).supplementaryMinutes,60);
});
test("incomplete punches never grant automatic additional time", () => {
  assert.equal(compare(["09:30","18:00"]).supplementaryMinutes,0);
  assert.equal(compare(["09:30","13:00","18:00"]).supplementaryMinutes,0);
});
test("manual resolutions, holidays and payroll exemptions are respected", () => {
  const result = compare(["09:30","13:00","14:30","18:00"]);
  assert.equal(context.applyJornadaApproval(result,version,true),result);
  assert.equal(context.canApplyJornada({...schedule,isHoliday:true},version),false);
  assert.equal(context.canApplyJornada({...schedule,dayType:"off_day"},version),false);
  assert.equal(context.canApplyJornada(schedule,version,{punchesAffectHours:false}),false);
});
test("validity, weekdays and historical versions survive edits and termination", () => {
  const record = { versions: [version, {...version,effectiveFromDateKey:"2026-12-10",maxAdditionalMinutes:30}, {...version,effectiveFromDateKey:"2026-12-11",isEnabled:false}] };
  assert.equal(context.resolveJornadaVersion(record,"2026-11-04").maxAdditionalMinutes,60);
  assert.equal(context.resolveJornadaVersion(record,"2026-12-10").maxAdditionalMinutes,30);
  assert.equal(context.resolveJornadaVersion(record,"2026-12-11"),null);
  assert.equal(context.resolveJornadaVersion({versions:[version]},"2027-01-04"),null);
  assert.equal(context.resolveJornadaVersion({versions:[version]},"2026-11-07"),null);
  assert.equal(context.resolveJornadaVersion(null,"2026-11-04"),null);
});
test("invalid dates, overlapping windows and excessive caps are rejected", () => {
  assert.throws(()=>context.normalizeJornadaVersion({...version,endDateKey:"2026-10-01"}));
  assert.throws(()=>context.normalizeJornadaVersion({...version,intervals:[{startTime:"25:00",endTime:"26:00"}]}));
  assert.throws(()=>context.normalizeJornadaVersion({...version,intervals:[{startTime:"12:30",endTime:"13:00"},{startTime:"12:45",endTime:"13:30"}]}));
  assert.throws(()=>context.normalizeJornadaVersion({...version,maxAdditionalMinutes:61}));
  assert.throws(()=>context.normalizeJornadaVersion({...version,weekdays:[]}));
});

test("authorized time reaches monthly closure without becoming ordinary time", () => {
  const day = compare(["09:30","13:00","14:30","18:00"]);
  const closureContext = vm.createContext({ calculatePayrollAdditionalRate: (rate, multiplier) => rate * multiplier });
  const source = readFileSync(new URL("../modules/planner/api/attendance/monthly-closure/route.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?from ["'][^"']+["'];\n/gm, "").replace(/export /g, "");
  vm.runInContext(source,closureContext);
  const [row] = closureContext.snapshotRows([{employee:{id:"employee-1",fullName:"Empleado",salary:480},days:[day],summary:{regularWorkedMinutes:day.regularWorkedMinutes,regularTargetMinutes:360,hourlyRateRaw:2,salaryExpectedRaw:480,salaryBaseAfterAttendanceRaw:480,salaryProjected:483}}]);
  const [completed] = closureContext.completeBaseHoursFromAdditional([row]);
  assert.equal(completed.regularWorkedMinutes,360);
  assert.equal(completed.supplementaryMinutes,60);
  assert.equal(completed.salaryTotal,483);
  assert.equal(completed.baseCompletionMinutes,0);
});
