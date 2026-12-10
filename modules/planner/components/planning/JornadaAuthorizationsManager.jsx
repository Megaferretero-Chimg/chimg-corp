"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Clock3, Pencil, Plus, Square, Trash2 } from "lucide-react";
import EmployeeAutocomplete from "@/components/ui/EmployeeAutocomplete";
import FloatingModal from "@/components/ui/FloatingModal";
import FloatingNotice from "@/components/ui/FloatingNotice";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import TimeInput24 from "@/components/ui/TimeInput24";
import { formatEcuadorDateKey } from "@/lib/datetime/ecuador";
import styles from "@/modules/planner/styles/components/planning/JornadaAuthorizationsManager.module.scss";

const ENDPOINT = "/api/planner/planning/authorizations/jornadas";
const DAYS = [[1, "Lun"], [2, "Mar"], [3, "Mié"], [4, "Jue"], [5, "Vie"], [6, "Sáb"], [0, "Dom"]];
const dateLabel = value => value?.split("-").reverse().join("/") || "—";
const duration = minutes => `${Number((minutes / 60).toFixed(2))} h`;
function status(version, today) {
  if (!version.isEnabled) return "Finalizada";
  if (version.endDateKey < today) return "Vencida";
  if (version.startDateKey > today) return "Programada";
  return "Vigente";
}
export default function JornadaAuthorizationsManager() {
  const [records, setRecords] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [ending, setEnding] = useState(null);
  const today = formatEcuadorDateKey(new Date());

  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setRecords(data.authorizations); setEmployees(data.employees); setCanManage(data.canManage);
    }).catch(error => {
      if (error.name !== "AbortError") setNotice({ type: "error", message: error.message });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  function open(record) {
    const version = record?.versions.at(-1);
    setError("");
    setQuery(employees.find(employee => employee.id === record?.employeeId)?.fullName || "");
    setDraft({ id: record?.id, revision: record?.revision, employeeId: record?.employeeId || "",
      startDateKey: version?.startDateKey || today, endDateKey: version?.endDateKey || "",
      baseHours: (version?.baseMinutes || 360) / 60, maxAdditionalMinutes: version?.maxAdditionalMinutes || 60,
      weekdays: version?.weekdays || [1, 2, 3, 4, 5],
      intervals: (version?.intervals || [{ startTime: "12:30", endTime: "13:00" }, { startTime: "17:30", endTime: "18:00" }]).map(range => ({ ...range, key: crypto.randomUUID() })),
    });
  }
  function update(name, value) { setDraft(current => ({ ...current, [name]: value })); }
  async function save(event, recordToEnd) {
    event?.preventDefault();
    if (pending) return;
    setPending(true); setError("");
    const body = recordToEnd ? { id: recordToEnd.id, revision: recordToEnd.revision, action: "end" }
      : { ...draft, baseMinutes: Math.round(Number(draft.baseHours) * 60) };
    try {
      const response = await fetch(ENDPOINT, { method: body.id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo guardar la autorización.");
      setRecords(current => [...current.filter(record => record.id !== data.authorization.id), data.authorization]);
      setDraft(null); setEnding(null);
      setNotice({ type: "success", message: recordToEnd ? "Autorización finalizada desde hoy." : "Autorización guardada." });
    } catch (error) {
      if (recordToEnd) setNotice({ type: "error", message: error.message });
      else setError(error.message);
    } finally { setPending(false); }
  }
  return (
    <section className={styles.panel}>
      <FloatingNotice notice={notice} onClose={() => setNotice(null)} />
      <div className={styles.header}>
        <div><h2>Autorizaciones de jornada</h2><p>Base ordinaria y tramos adicionales por empleado, con vigencia definida.</p></div>
        {canManage && <button className={styles.primary} type="button" onClick={() => open()}><Plus size={17} /> Nueva autorización</button>}
      </div>
      {loading ? <p className={styles.empty}>Cargando autorizaciones…</p> : !records.length ? <p className={styles.empty}>Aún no hay autorizaciones individuales.</p> : (
        <div className={styles.list}>{records.map(record => {
          const version = record.versions.at(-1);
          const employee = employees.find(employee => employee.id === record.employeeId);
          const state = status(version, today);
          return <article className={styles.card} key={record.id}>
            <div className={styles.cardHeader}>
              <div><h3>{employee?.fullName || "Empleado"}</h3><span className={styles.meta}>{[employee?.branchName, employee?.roleName].filter(Boolean).join(" · ")}</span></div>
              <span className={`${styles.badge} ${state === "Vigente" ? styles.active : ""}`}>{state}</span>
              {canManage && <div className={styles.iconActions}>
                <button type="button" className={styles.icon} title="Editar autorización" aria-label={`Editar autorización de ${employee?.fullName}`} onClick={() => open(record)}><Pencil size={17} /></button>
                {["Vigente", "Programada"].includes(state) && <button type="button" className={`${styles.icon} ${styles.danger}`} title="Finalizar desde hoy" aria-label={`Finalizar autorización de ${employee?.fullName}`} onClick={() => setEnding(record)}><Square size={17} /></button>}
              </div>}
            </div>
            <div className={styles.summary}><span><CalendarDays size={15} />{dateLabel(version.startDateKey)} – {dateLabel(version.endDateKey)}</span><span><Clock3 size={15} />{duration(version.baseMinutes)} base · hasta {version.maxAdditionalMinutes} min adicionales</span></div>
            <div className={styles.ranges}>{version.intervals.map((range, index) => <span key={index}>{range.startTime}–{range.endTime}</span>)}<small>{DAYS.filter(([day]) => version.weekdays.includes(day)).map(([, label]) => label).join(" · ")}</small></div>
            {record.versions.length > 1 && <details className={styles.history}><summary>Historial de cambios ({record.versions.length})</summary>{record.versions.map((item, index) => <div key={index}><strong>Desde {dateLabel(item.effectiveFromDateKey)} · {item.isEnabled ? `${duration(item.baseMinutes)} base / ${item.maxAdditionalMinutes} min adicionales` : "Finalizada"}</strong><span>{dateLabel(item.startDateKey)} – {dateLabel(item.endDateKey)} · {item.intervals.map(range => `${range.startTime}–${range.endTime}`).join(" / ")}</span></div>)}</details>}
          </article>;
        })}</div>
      )}
      <FloatingModal isOpen={Boolean(draft)} title={draft?.id ? "Editar autorización" : "Nueva autorización de jornada"} isPending={pending} showCloseButton={false} onClose={() => setDraft(null)}>
        {draft && <form className={styles.form} onSubmit={save}>
          <EmployeeAutocomplete employees={employees.filter(employee => draft.id ? employee.id === draft.employeeId : employee.isActive !== false && !records.some(record => record.employeeId === employee.id))} value={draft.employeeId} query={query} onQueryChange={setQuery} onSelect={employee => update("employeeId", employee.id)} onClearSelection={() => update("employeeId", "")} disabled={pending || Boolean(draft.id)} />
          <div className={styles.grid}>
            <label className={styles.field}><span>Desde</span><input type="date" required value={draft.startDateKey} disabled={pending} onChange={e => update("startDateKey", e.target.value)} /></label>
            <label className={styles.field}><span>Hasta</span><input type="date" required min={draft.startDateKey} value={draft.endDateKey} disabled={pending} onChange={e => update("endDateKey", e.target.value)} /></label>
            <label className={styles.field}><span>Horas ordinarias diarias</span><input type="number" required min="0.25" max="8" step="0.25" value={draft.baseHours} disabled={pending} onChange={e => update("baseHours", e.target.value)} /></label>
            <label className={styles.field}><span>Máximo adicional diario (min)</span><input type="number" required min="1" max="720" step="1" value={draft.maxAdditionalMinutes} disabled={pending} onChange={e => update("maxAdditionalMinutes", e.target.value)} /></label>
          </div>
          <fieldset className={styles.weekdays} disabled={pending}><legend>Días de aplicación</legend>{DAYS.map(([day, label]) => <button key={day} type="button" aria-pressed={draft.weekdays.includes(day)} onClick={() => update("weekdays", draft.weekdays.includes(day) ? draft.weekdays.filter(value => value !== day) : [...draft.weekdays, day])}>{label}</button>)}</fieldset>
          <div className={styles.intervalHeader}><strong>Tramos adicionales</strong><button type="button" className={styles.secondary} disabled={pending || draft.intervals.length >= 8} onClick={() => update("intervals", [...draft.intervals, { startTime: "", endTime: "", key: crypto.randomUUID() }])}><Plus size={15} /> Agregar tramo</button></div>
          {draft.intervals.map((range, index) => <div className={styles.intervalRow} key={range.key}>
            <label className={styles.field}><span>Inicio</span><TimeInput24 required value={range.startTime} disabled={pending} onChange={e => update("intervals", draft.intervals.map((item, i) => i === index ? { ...item, startTime: e.target.value } : item))} /></label>
            <label className={styles.field}><span>Fin</span><TimeInput24 required value={range.endTime} disabled={pending} onChange={e => update("intervals", draft.intervals.map((item, i) => i === index ? { ...item, endTime: e.target.value } : item))} /></label>
            <button type="button" className={`${styles.icon} ${styles.danger}`} aria-label={`Eliminar tramo ${index + 1}`} disabled={pending || draft.intervals.length === 1} onClick={() => update("intervals", draft.intervals.filter((_, i) => i !== index))}><Trash2 size={18} /></button>
          </div>)}
          <p className={styles.hint}>Se reconocen minutos realmente trabajados, fuera del horario base y dentro de estos tramos, después de completar la base diaria. Las marcaciones incompletas requieren revisión.</p>
          {draft.id && <p className={styles.hint}>Los cambios se aplican desde hoy. Las condiciones anteriores se conservan para las fechas pasadas.</p>}
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.footer}><button type="button" className={styles.secondary} disabled={pending} onClick={() => setDraft(null)}>Cancelar</button><button className={styles.primary} disabled={pending || !draft.employeeId}>{pending ? "Guardando…" : "Guardar autorización"}</button></div>
        </form>}
      </FloatingModal>
      <ConfirmDialog isOpen={Boolean(ending)} title="Finalizar autorización" message="Dejará de aplicarse desde hoy. Los días anteriores conservarán su autorización." confirmLabel="Finalizar" isPending={pending} onCancel={() => setEnding(null)} onConfirm={() => save(null, ending)} />
    </section>
  );
}
