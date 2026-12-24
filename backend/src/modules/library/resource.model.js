import mongoose from 'mongoose';

export const RESOURCE_TYPES = Object.freeze(['notes', 'slides', 'book', 'video', 'exam']);

export const RESOURCE_STATUSES = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  UNPUBLISHED: 'unpublished',
  DELETING: 'deleting',
});

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

const resourceSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: [true, 'University ID is required'],
      index: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: [true, 'Course ID is required'],
      index: true,
    },
    uploaderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Uploader ID is required'],
      index: true,
    },
    type: {
      type: String,
      enum: {
        values: RESOURCE_TYPES,
        message: '{VALUE} is not a valid resource type',
      },
      required: [true, 'Resource type is required'],
    },
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      minlength: [2, 'Title must be at least 2 characters'],
      maxlength: [200, 'Title cannot exceed 200 characters'],
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: [2000, 'Description cannot exceed 2000 characters'],
    },
    // Intentionally omit `default: null` so video resources do not populate
    // string keys in the partial unique index `{ universityId: 1, fileHash: 1 }`.
    fileHash: {
      type: String,
      lowercase: true,
      trim: true,
      match: [SHA256_HEX_REGEX, 'fileHash must be a valid SHA-256 hex digest'],
    },
    gridFsId: {
      type: mongoose.Schema.Types.ObjectId,
    },
    externalUrl: {
      type: String,
      trim: true,
      maxlength: [2048, 'External URL cannot exceed 2048 characters'],
    },
    fileName: {
      type: String,
      trim: true,
      maxlength: [255, 'File name cannot exceed 255 characters'],
    },
    mimeType: {
      type: String,
      trim: true,
      maxlength: [150, 'MIME type cannot exceed 150 characters'],
    },
    fileSize: {
      type: Number,
      min: [1, 'File size must be greater than zero'],
    },
    status: {
      type: String,
      enum: {
        values: Object.values(RESOURCE_STATUSES),
        message: '{VALUE} is not a valid resource status',
      },
      default: RESOURCE_STATUSES.PENDING,
      required: true,
    },
    examYear: {
      type: Number,
      min: [1990, 'examYear must be 1990 or later'],
      max: [2100, 'examYear must be 2100 or earlier'],
      validate: {
        validator(value) {
          return value === undefined || Number.isInteger(value);
        },
        message: 'examYear must be an integer',
      },
    },
    // Internal lifecycle flag: tracks pending downstream vector cleanup after unpublish (LIB-07).
    vectorCleanupPending: {
      type: Boolean,
      default: false,
    },
    vectorCleanupVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Internal outbox-style delivery state for post-approval hooks (AI indexing / Request fulfillment).
    approvalDeliveryPending: {
      type: Boolean,
      default: false,
    },
    approvalDeliveryState: {
      type: String,
      enum: ['not_applicable', 'pending', 'delivering', 'completed'],
      default: 'not_applicable',
    },
    approvalDeliveredAt: {
      type: Date,
    },
    approvalDeliveryAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    approvalDeliveryLastError: {
      type: String,
      maxlength: 500,
    },
    approvalDeliveringAt: {
      type: Date,
    },
    approvalDeliveryVersion: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

/**
 * LIB-04 / LIB-05 / LIB-06 domain invariants enforced at persistence boundary.
 */
resourceSchema.pre('validate', function validateResourceVariant(next) {
  if (this.status === RESOURCE_STATUSES.DELETING) {
    return next();
  }

  if (this.type === 'video') {
    if (!this.externalUrl) {
      this.invalidate('externalUrl', 'Video resources require an externalUrl');
    }
    if (this.fileHash !== undefined) {
      this.invalidate('fileHash', 'Video resources must not contain a fileHash');
    }
    if (this.gridFsId !== undefined) {
      this.invalidate('gridFsId', 'Video resources must not reference a GridFS file');
    }
    if (this.examYear !== undefined) {
      this.invalidate('examYear', 'examYear is only supported for exam resources');
    }
    return next();
  }

  if (this.externalUrl !== undefined) {
    this.invalidate('externalUrl', 'Only video resources may set externalUrl');
  }
  if (!this.fileHash) {
    this.invalidate('fileHash', 'File-backed resources require a SHA-256 fileHash');
  }
  if (!this.gridFsId) {
    this.invalidate('gridFsId', 'File-backed resources require a gridFsId');
  }
  if (this.type !== 'exam' && this.examYear !== undefined) {
    this.invalidate('examYear', 'examYear is only supported for exam resources');
  }

  return next();
});

// LIB-06: Block duplicate uploaded files per university while allowing multiple
// video resources (which omit `fileHash`) inside the same university.
resourceSchema.index(
  { universityId: 1, fileHash: 1 },
  {
    unique: true,
    partialFilterExpression: { fileHash: { $type: 'string' } },
  }
);

// Fast lookup of approved resources per university and course.
resourceSchema.index({ universityId: 1, status: 1, courseId: 1 });

// Search/filtering by type, examYear, and chronological sort within a university.
resourceSchema.index({ universityId: 1, status: 1, type: 1, examYear: 1, createdAt: -1 });

// Outbox query index for retrying durable post-approval deliveries without full collection scans.
resourceSchema.index({ status: 1, approvalDeliveryPending: 1, updatedAt: 1 });

// Supports fast owner checks during GridFS orphan reconciliation without scanning full collection.
resourceSchema.index({ gridFsId: 1 }, { sparse: true });

resourceSchema.set('toJSON', {
  transform(_doc, ret) {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    delete ret.vectorCleanupPending;
    delete ret.vectorCleanupVersion;
    delete ret.approvalDeliveryPending;
    delete ret.approvalDeliveryState;
    delete ret.approvalDeliveredAt;
    delete ret.approvalDeliveryAttempts;
    delete ret.approvalDeliveryLastError;
    delete ret.approvalDeliveringAt;
    delete ret.approvalDeliveryVersion;
    return ret;
  },
});

export const Resource = mongoose.models.Resource || mongoose.model('Resource', resourceSchema);

/**
 * Startup readiness contract for Phase 7:
 * Ensures MongoDB has built `{ universityId: 1, fileHash: 1 }` partial unique index
 * before Library write endpoints accept traffic. Call after `connectDB()` and before `app.listen()`.
 */
export async function ensureResourceIndexesReady(ResourceModel = Resource) {
  if (typeof ResourceModel.createIndexes === 'function') {
    await ResourceModel.createIndexes();
  } else if (typeof ResourceModel.init === 'function') {
    await ResourceModel.init();
  }

  if (typeof ResourceModel.collection?.indexes === 'function') {
    const indexes = await ResourceModel.collection.indexes();
    const hasUniqueHashIndex = indexes.some(
      (idx) =>
        idx?.unique === true &&
        idx?.key?.universityId === 1 &&
        idx?.key?.fileHash === 1 &&
        idx?.partialFilterExpression?.fileHash?.$type === 'string'
    );
    if (!hasUniqueHashIndex) {
      throw new Error(
        'Missing required unique partial index { universityId: 1, fileHash: 1 } on resources collection'
      );
    }
  }
}
