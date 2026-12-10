import mongoose, { Schema } from "mongoose";

const versionSchema = new Schema({
  effectiveFromDateKey: { type: String, required: true },
  startDateKey: { type: String, required: true },
  endDateKey: { type: String, required: true },
  baseMinutes: { type: Number, required: true, min: 1, max: 480 },
  maxAdditionalMinutes: { type: Number, required: true, min: 1, max: 720 },
  weekdays: [Number],
  intervals: [{ startTime: String, endTime: String, _id: false }],
  isEnabled: { type: Boolean, default: true },
  changedBy: String,
  changedAt: { type: Date, default: Date.now },
}, { _id: false });
const schema = new Schema({
  employee: { type: Schema.Types.ObjectId, ref: "Employee", required: true, unique: true },
  versions: { type: [versionSchema], default: [] },
}, { timestamps: true });
if (process.env.NODE_ENV !== "production" && mongoose.models.JornadaAuthorization) delete mongoose.models.JornadaAuthorization;
export default mongoose.models.JornadaAuthorization || mongoose.model("JornadaAuthorization", schema);
