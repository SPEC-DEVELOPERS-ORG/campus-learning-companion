import mongoose from 'mongoose';

const CourseSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: true,
      immutable: true,
    },
    code: {
      type: String,
      required: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    outline: {
      type: String,
      default: '',
    },
  },
  {
    timestamps: true,
    collection: 'courses',
  }
);

// DEC-01 (v2.1): Course codes are unique per university.
CourseSchema.index({ universityId: 1, code: 1 }, { unique: true });

export const Course = mongoose.models.Course || mongoose.model('Course', CourseSchema);
