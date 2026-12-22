import mongoose from 'mongoose';

const activityLogSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: [true, 'University ID is required'],
    },

    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },

    action: {
      type: String,
      required: [true, 'Action is required'],
      trim: true,
      uppercase: true,
      maxlength: [100, 'Action cannot exceed 100 characters'],
    },

    entityType: {
      type: String,
      required: [true, 'Entity type is required'],
      trim: true,
      maxlength: [100, 'Entity type cannot exceed 100 characters'],
    },

    entityId: {
      type: String,
      default: null,
      trim: true,
      maxlength: [128, 'Entity ID cannot exceed 128 characters'],
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },

    ipAddress: {
      type: String,
      default: null,
      trim: true,
      maxlength: [100, 'IP address cannot exceed 100 characters'],
    },

    userAgent: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, 'User agent cannot exceed 500 characters'],
    },

    requestId: {
      type: String,
      default: null,
      trim: true,
      maxlength: [100, 'Request ID cannot exceed 100 characters'],
    },
  },
  {
    timestamps: true,
    collection: 'activityLogs',
  }
);

activityLogSchema.index({ universityId: 1, createdAt: -1 });
activityLogSchema.index({ actorId: 1, createdAt: -1 });
activityLogSchema.index({ action: 1, createdAt: -1 });
activityLogSchema.index({ entityType: 1, entityId: 1 });

export const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);
