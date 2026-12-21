import mongoose from 'mongoose';

export const REQUEST_STATUSES = Object.freeze(['open', 'fulfilled', 'closed']);
export const WANTED_RESOURCE_TYPES = Object.freeze([
  'notes',
  'slides',
  'book',
  'video_link',
  'exam',
]);

const RequestSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: true,
      immutable: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
    },
    requesterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
    },
    wantedType: {
      type: String,
      enum: WANTED_RESOURCE_TYPES,
      required: true,
    },
    status: {
      type: String,
      enum: REQUEST_STATUSES,
      default: 'open',
    },
    voteCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'voteCount must be an integer',
      },
    },
    fulfilledResourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Resource',
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    isRemoved: {
      type: Boolean,
      default: false,
    },
    removedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    removalReason: {
      type: String,
      default: null,
    },
    removedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'requests',
  }
);

// Popularity sorting within a university (status-filtered and default listing).
RequestSchema.index({ universityId: 1, status: 1, voteCount: -1 });
RequestSchema.index({ universityId: 1, isRemoved: 1, voteCount: -1, _id: 1 });
// Recency sorting within a university.
RequestSchema.index({ universityId: 1, isRemoved: 1, createdAt: -1, _id: 1 });
// Scheduled expiry job support (expired requests become closed; never TTL-deleted).
RequestSchema.index({ status: 1, expiresAt: 1 });

export const Request = mongoose.models.Request || mongoose.model('Request', RequestSchema);
