import mongoose from 'mongoose';

const CurriculumSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: true,
      immutable: true,
    },
    departmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Department',
      required: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
    },
    academicYear: {
      type: Number,
      required: true,
      min: 1,
    },
    semester: {
      type: Number,
      required: true,
      min: 1,
    },
  },
  {
    timestamps: true,
    collection: 'curriculums',
  }
);

CurriculumSchema.index(
  { universityId: 1, departmentId: 1, academicYear: 1, semester: 1, courseId: 1 },
  { unique: true }
);

export const Curriculum =
  mongoose.models.Curriculum || mongoose.model('Curriculum', CurriculumSchema);
