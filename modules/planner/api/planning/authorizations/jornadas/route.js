import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import connectToDatabase from "@/lib/db/mongodb";
import { formatEcuadorDateKey } from "@/lib/datetime/ecuador";
import { hasAccessPermission } from "@/modules/company/submodules/access/lib/permissions";
import { Employee } from "@/modules/company/models";
import JornadaAuthorization from "@/modules/planner/models/JornadaAuthorization";
import { normalizeJornadaVersion } from "@/modules/planner/lib/planning/jornadaAuthorizations";

async function access(permission) {
  const user = await getAuthenticatedUser();
  if (!user) return { error: NextResponse.json({ error: "Sesión inválida." }, { status: 401 }) };
  if (!hasAccessPermission(user, permission)) return { error: NextResponse.json({ error: "No tienes permiso para esta configuración." }, { status: 403 }) };
  await connectToDatabase();
  return { user };
}
function serialize(record) {
  return { id: String(record._id), employeeId: String(record.employee), versions: record.versions, revision: record.__v || 0 };
}
export async function GET() {
  const auth = await access("planner.settings.view");
  if (auth.error) return auth.error;
  const [records, employees] = await Promise.all([
    JornadaAuthorization.find({}).lean(),
    Employee.find({}).select({ fullName: 1, branchName: 1, areaName: 1, roleName: 1, isActive: 1 }).sort({ fullName: 1 }).lean(),
  ]);
  return NextResponse.json({ authorizations: records.map(serialize), canManage: hasAccessPermission(auth.user, "planner.settings.manage"), employees: employees.map(e => ({ ...e, id: String(e._id), _id: undefined })) });
}
export async function POST(request) { return save(request, false); }
export async function PUT(request) { return save(request, true); }
async function save(request, editing) {
  const auth = await access("planner.settings.manage");
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const today = formatEcuadorDateKey(new Date());
    const changedBy = String(auth.user.employeeName || auth.user.username || auth.user.id);
    let record;
    if (editing) {
      if (!mongoose.isValidObjectId(body.id)) throw new Error("Autorización inválida.");
      if (!Number.isInteger(body.revision) || body.revision < 0) throw new Error("Actualiza la página antes de editar la autorización.");
      const current = await JornadaAuthorization.findById(body.id).lean();
      if (!current) return NextResponse.json({ error: "La autorización ya no existe." }, { status: 404 });
      const previous = current.versions.at(-1);
      const version = body.action === "end" ? { ...previous, isEnabled: false } : normalizeJornadaVersion(body);
      record = await JornadaAuthorization.findOneAndUpdate({ _id: current._id, __v: Number(body.revision) }, {
        $push: { versions: { ...version, effectiveFromDateKey: today, changedBy, changedAt: new Date() } }, $inc: { __v: 1 },
      }, { new: true, runValidators: true }).lean();
      if (!record) return NextResponse.json({ error: "La autorización cambió. Actualiza la página antes de editarla." }, { status: 409 });
    } else {
      if (!mongoose.isValidObjectId(body.employeeId) || !await Employee.exists({ _id: body.employeeId, isActive: { $ne: false } })) throw new Error("Selecciona un empleado activo.");
      const version = normalizeJornadaVersion(body);
      record = (await JornadaAuthorization.create({ employee: body.employeeId, versions: [{ ...version,
        effectiveFromDateKey: version.startDateKey < today ? version.startDateKey : today, changedBy,
      }] })).toObject();
    }
    return NextResponse.json({ authorization: serialize(record) }, { status: editing ? 200 : 201 });
  } catch (error) {
    return NextResponse.json({ error: error.code === 11000 ? "Este empleado ya tiene una autorización. Edita la existente." : error.message }, { status: 400 });
  }
}
