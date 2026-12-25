import mongoose from 'mongoose';

const activityLogSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: [true, 'University ID is required'],
    },

    actorUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Actor user ID is required'],
    },

    action: {
      type: String,
      required: [true, 'Action is required'],
      trim: true,
      uppercase: true,
      maxlength: [100, 'Action cannot exceed 100 characters'],
    },

    targetType: {
      type: String,
      trim: true,
      maxlength: [100, 'Target type cannot exceed 100 characters'],
    },

    targetId: {
      type: mongoose.Schema.Types.ObjectId,
    },

    reason: {
      type: String,
      trim: true,
      maxlength: [500, 'Reason cannot exceed 500 characters'],
    },

    requestId: {
      type: String,
      trim: true,
      maxlength: [100, 'Request ID cannot exceed 100 characters'],
    },
  },
  {
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },
    collection: 'activityLogs',
  }
);

activityLogSchema.index({ universityId: 1, createdAt: -1 });
activityLogSchema.index({ actorUserId: 1, createdAt: -1 });

export const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);
