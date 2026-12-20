import mongoose from 'mongoose';

export const REPORT_TARGET_TYPES = Object.freeze(['resource', 'suggestion', 'profile']);

export const REPORT_CATEGORIES = Object.freeze([
  'inappropriate',
  'copyright',
  'wrong_course',
  'corrupted',
  'duplicate',
  'other',
]);

export const REPORT_STATUSES = Object.freeze({
  OPEN: 'open',
  RESOLVING: 'resolving',
  RESOLVED: 'resolved',
  DISMISSED: 'dismissed',
});

export const RESOLUTION_OUTCOMES = Object.freeze(['dismiss', 'action_taken']);

export const RESOLUTION_ACTIONS = Object.freeze([
  'none',
  'unpublish_resource',
  'hide_suggestion',
  'edit_suggestion',
  'moderate_profile',
]);

const reportSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: [true, 'University ID is required'],
      index: true,
    },
    reporterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Reporter ID is required'],
      index: true,
    },
    targetType: {
      type: String,
      enum: {
        values: REPORT_TARGET_TYPES,
        message: '{VALUE} is not a valid report target type',
      },
      required: [true, 'Target type is required'],
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: [true, 'Target ID is required'],
    },
    category: {
      type: String,
      enum: {
        values: REPORT_CATEGORIES,
        message: '{VALUE} is not a valid report category',
      },
      default: 'other',
      required: true,
    },
    reason: {
      type: String,
      required: [true, 'Report reason is required'],
      trim: true,
      minlength: [5, 'Report reason must be at least 5 characters'],
      maxlength: [1000, 'Report reason cannot exceed 1000 characters'],
    },
    status: {
      type: String,
      enum: {
        values: Object.values(REPORT_STATUSES),
        message: '{VALUE} is not a valid report status',
      },
      default: REPORT_STATUSES.OPEN,
      required: true,
    },
    resolvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    resolvedAt: {
      type: Date,
    },
    resolutionNote: {
      type: String,
      trim: true,
      maxlength: [1000, 'Resolution note cannot exceed 1000 characters'],
    },
    resolutionAction: {
      type: String,
      enum: {
        values: RESOLUTION_ACTIONS,
        message: '{VALUE} is not a valid resolution action',
      },
    },
    resolvingBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    resolvingAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

reportSchema.pre('validate', function validateReportResolutionState(next) {
  const isFinalized =
    this.status === REPORT_STATUSES.RESOLVED || this.status === REPORT_STATUSES.DISMISSED;

  if (this.status === REPORT_STATUSES.DISMISSED) {
    if (this.resolutionAction && this.resolutionAction !== 'none') {
      this.invalidate('resolutionAction', 'Dismissed reports cannot specify a moderation action');
    }
  }

  if (this.status === REPORT_STATUSES.RESOLVED) {
    if (!this.resolutionAction || this.resolutionAction === 'none') {
      this.invalidate('resolutionAction', 'Resolved reports must specify the moderation action');
    }
  }

  if (isFinalized && !this.resolvedBy) {
    this.invalidate('resolvedBy', 'Finalized reports must record resolvedBy');
  }

  return next();
});

// MOD-02: University-scoped moderation report queue sorted oldest-first.
reportSchema.index({ universityId: 1, status: 1, createdAt: 1 });

// Lookup reports targeting a specific resource, suggestion, or profile inside a university.
reportSchema.index({ universityId: 1, targetType: 1, targetId: 1, status: 1 });

// Prevent a single reporter from opening duplicate open reports against the same target
// within the same university while allowing new reports after previous ones are closed.
reportSchema.index(
  { universityId: 1, reporterId: 1, targetType: 1, targetId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: REPORT_STATUSES.OPEN },
  }
);

reportSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    delete ret.resolvingBy;
    delete ret.resolvingAt;
    return ret;
  },
});

export const Report = mongoose.models.Report || mongoose.model('Report', reportSchema);

/**
 * Verify that the `reports` collection has built its unique partial compound index
 * guarding against duplicate open reports before accepting traffic.
 */
export async function ensureReportIndexesReady(ReportModel = Report) {
  if (typeof ReportModel.createIndexes === 'function') {
    await ReportModel.createIndexes();
  } else if (typeof ReportModel.init === 'function') {
    await ReportModel.init();
  }

  if (typeof ReportModel.collection?.indexes === 'function') {
    const indexes = await ReportModel.collection.indexes();
    const hasDuplicateGuardIndex = indexes.some(
      (idx) =>
        idx?.unique === true &&
        idx?.key?.universityId === 1 &&
        idx?.key?.reporterId === 1 &&
        idx?.key?.targetType === 1 &&
        idx?.key?.targetId === 1 &&
        idx?.partialFilterExpression?.status === REPORT_STATUSES.OPEN
    );
    if (!hasDuplicateGuardIndex) {
      throw new Error(
        'Missing required unique partial index { universityId: 1, reporterId: 1, targetType: 1, targetId: 1 } on reports collection'
      );
    }
  }
}
