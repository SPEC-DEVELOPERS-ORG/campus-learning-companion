import mongoose from 'mongoose';
import { ROLES } from '../../shared/constants/roles.js';

export const ACTIVITY_TARGET_TYPES = Object.freeze([
  'resource',
  'suggestion',
  'profile',
  'request',
  'report',
]);

const activityLogSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: [true, 'University ID is required'],
      index: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Actor ID is required'],
    },
    actorRole: {
      type: String,
      enum: {
        values: Object.values(ROLES),
        message: '{VALUE} is not a valid actor role',
      },
      required: [true, 'Actor role is required'],
    },
    action: {
      type: String,
      required: [true, 'Audit action is required'],
      trim: true,
      minlength: [2, 'Audit action must be at least 2 characters'],
      maxlength: [100, 'Audit action cannot exceed 100 characters'],
    },
    targetType: {
      type: String,
      enum: {
        values: ACTIVITY_TARGET_TYPES,
        message: '{VALUE} is not a valid audit target type',
      },
      required: [true, 'Audit targetType is required'],
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: [true, 'Audit targetId is required'],
    },
    reportId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Report',
    },
    reason: {
      type: String,
      default: '',
      trim: true,
      maxlength: [1000, 'Audit reason cannot exceed 1000 characters'],
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

activityLogSchema.index({ universityId: 1, createdAt: -1 });
activityLogSchema.index({ universityId: 1, targetType: 1, targetId: 1, createdAt: -1 });

activityLogSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const ActivityLog =
  mongoose.models.ActivityLog || mongoose.model('ActivityLog', activityLogSchema);

/**
 * Ensure ActivityLog query indexes exist during application startup.
 */
export async function ensureActivityLogIndexesReady(ActivityLogModel = ActivityLog) {
  if (typeof ActivityLogModel.createIndexes === 'function') {
    await ActivityLogModel.createIndexes();
  } else if (typeof ActivityLogModel.init === 'function') {
    await ActivityLogModel.init();
  }
}
