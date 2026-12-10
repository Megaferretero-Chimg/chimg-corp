import ModuleShell from "@/components/shell/ModuleShell";
import JornadaAuthorizationsManager from "@/modules/planner/components/planning/JornadaAuthorizationsManager";

export const metadata = {
  title: "Autorizaciones | Control de Asistencia",
};

export default function SettingsAuthorizationsPage() {
  return (
    <ModuleShell
      title="Autorizaciones"
      description="Configura vigencias y tramos adicionales autorizados por empleado."
    >
      <JornadaAuthorizationsManager />
    </ModuleShell>
  );
}
