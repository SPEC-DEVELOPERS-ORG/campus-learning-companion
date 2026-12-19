import mongoose from 'mongoose';

const UniversitySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    emailDomain: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    requestExpiryDays: {
      type: Number,
      default: 90,
      min: 1,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    collection: 'universities',
  }
);

UniversitySchema.index({ emailDomain: 1 }, { unique: true });

export const University =
  mongoose.models.University || mongoose.model('University', UniversitySchema);
