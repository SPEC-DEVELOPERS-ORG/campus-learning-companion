import mongoose from 'mongoose';

const DepartmentSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: true,
      immutable: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    normalizedName: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'departments',
  }
);

DepartmentSchema.index({ universityId: 1, normalizedName: 1 }, { unique: true });

export const Department =
  mongoose.models.Department || mongoose.model('Department', DepartmentSchema);
