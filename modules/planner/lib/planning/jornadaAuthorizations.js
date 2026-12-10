import { parseDateKey } from "@/modules/planner/lib/planning/holidays";

const minute = (time) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) throw new Error("Escribe las horas en formato HH:mm.");
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export function normalizeJornadaVersion(body) {
  const startDateKey = parseDateKey(body.startDateKey).dateKey;
  const endDateKey = parseDateKey(body.endDateKey).dateKey;
  if (endDateKey < startDateKey) throw new Error("La fecha final debe ser igual o posterior al inicio.");
  const baseMinutes = Number(body.baseMinutes);
  const maxAdditionalMinutes = Number(body.maxAdditionalMinutes);
  if (!Number.isInteger(baseMinutes) || baseMinutes < 1 || baseMinutes > 480) throw new Error("La base diaria debe estar entre 1 y 480 minutos.");
  if (!Number.isInteger(maxAdditionalMinutes) || maxAdditionalMinutes < 1 || maxAdditionalMinutes > 720) throw new Error("El máximo adicional debe estar entre 1 y 720 minutos.");
  if (!Array.isArray(body.weekdays)) throw new Error("Selecciona los días de aplicación.");
  const weekdays = [...new Set(body.weekdays)];
  if (!weekdays.length || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) throw new Error("Selecciona los días de aplicación.");
  if (!Array.isArray(body.intervals) || !body.intervals.length || body.intervals.length > 8) throw new Error("Agrega entre 1 y 8 tramos.");
  const intervals = body.intervals.map(({ startTime, endTime }) => {
    if (minute(endTime) <= minute(startTime)) throw new Error("Cada tramo debe terminar después de su inicio, en el mismo día.");
    return { startTime, endTime };
  }).sort((a, b) => a.startTime.localeCompare(b.startTime));
  if (intervals.some((range, index) => index && range.startTime < intervals[index - 1].endTime)) throw new Error("Los tramos no pueden superponerse.");
  const available = intervals.reduce((sum, range) => sum + minute(range.endTime) - minute(range.startTime), 0);
  if (maxAdditionalMinutes > available) throw new Error("El máximo diario no puede superar la duración de los tramos.");
  return { startDateKey, endDateKey, baseMinutes, maxAdditionalMinutes, weekdays, intervals, isEnabled: true };
}

export function resolveJornadaVersion(record, dateKey) {
  const version = (record?.versions || []).filter(v => v.effectiveFromDateKey <= dateKey).at(-1);
  const weekday = new Date(`${dateKey}T12:00:00-05:00`).getUTCDay();
  return version?.isEnabled !== false && version?.startDateKey <= dateKey && version?.endDateKey >= dateKey && version.weekdays.includes(weekday)
    ? version : null;
}

export function canApplyJornada(day, version, employee = {}) {
  return Boolean(version && day.dayType === "workday" && !day.isHoliday &&
    !["employment_pending", "employment_ended", "vacation"].includes(day.source) &&
    employee.punchesAffectHours !== false && day.startTime && day.endTime && day.lunchStartTime && day.lunchEndTime);
}

// Intersect real work with the authorized windows, excluding ordinary schedule time.
export function jornadaAdditionalMinutes(day, version) {
  const punches = (day.punches || []).filter(p => !p.isIgnored && !p.isPermissionPunch);
  if (!version || punches.length !== 4 || day.punchCount !== 4 || day.actualLunchMinutes === null) return 0;
  const times = punches.map(p => minute(p.originalTime || p.time));
  if (times.some((time, index) => index && time <= times[index - 1])) return 0;
  const scheduled = [[minute(day.startTime), minute(day.lunchStartTime)], [minute(day.lunchEndTime), minute(day.endTime)]];
  let authorized = 0;
  for (const [start, end] of [[times[0], times[1]], [times[2], times[3]]]) {
    for (const range of version.intervals) {
      const from = Math.max(start, minute(range.startTime));
      const to = Math.min(end, minute(range.endTime));
      if (to <= from) continue;
      const ordinary = scheduled.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(to, b) - Math.max(from, a)), 0);
      authorized += Math.max(0, to - from - ordinary);
    }
  }
  return Math.min(version.maxAdditionalMinutes, authorized, Math.max(0, (Number(day.workedMinutes) || 0) - version.baseMinutes));
}

export function applyJornadaApproval(day, version, hasManualResolution = false) {
  if (!day.jornadaAuthorization || !version || hasManualResolution || day.dayType !== "workday" || day.isHoliday || day.payrollPolicy?.appliesSupplementaryHours === false) return day;
  const approved = jornadaAdditionalMinutes(day, version);
  if (!approved) return day;
  const supplementaryMinutes = Math.max(Number(day.supplementaryMinutes) || 0, approved);
  const detected = Math.max(Number(day.detectedSupplementaryMinutes) || 0, supplementaryMinutes);
  const pending = Math.max(0, detected - supplementaryMinutes);
  const label = value => value ? `${Math.floor(value / 60) ? `${Math.floor(value / 60)}h ` : ""}${value % 60 ? `${value % 60}m` : ""}`.trim() : "--";
  const tags = (day.tags || []).filter(tag => pending || !["Tiempo adicional", "Tiempo adicional sin justificar"].includes(tag));
  return {
    ...day, supplementaryMinutes, supplementaryLabel: label(supplementaryMinutes),
    detectedSupplementaryMinutes: detected, detectedSupplementaryLabel: label(detected),
    additionalSupplementaryMinutes: pending, additionalSupplementaryLabel: label(pending),
    tags, hasIssue: pending > 0 || day.hasIssue && tags.length > 0,
    authorization: { ...day.authorization, source: "jornada_authorization", statusLabel: pending ? "Aprobado parcial" : "Aprobado",
      authorizedSupplementaryMinutes: supplementaryMinutes, additionalResolved: pending === 0,
      note: "Autorización individual de jornada", },
  };
}
