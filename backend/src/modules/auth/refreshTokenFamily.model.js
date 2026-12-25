import mongoose from 'mongoose';

const refreshTokenFamilySchema = new mongoose.Schema(
  {
    familyId: {
      type: String,
      required: [true, 'Family ID is required'],
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },

    revokedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'refreshtokenfamilies',
  }
);

refreshTokenFamilySchema.index({ familyId: 1 }, { unique: true });
refreshTokenFamilySchema.index({ userId: 1 });

refreshTokenFamilySchema.statics.ensureFamily = async function (familyId, userId) {
  try {
    return await this.findOneAndUpdate(
      { familyId },
      {
        $setOnInsert: {
          familyId,
          userId,
          revokedAt: null,
        },
      },
      {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      }
    );
  } catch (err) {
    if (err && err.code === 11000) {
      return await this.findOne({ familyId });
    }
    throw err;
  }
};

refreshTokenFamilySchema.statics.isActive = async function (familyId) {
  if (!familyId || typeof familyId !== 'string') {
    return false;
  }
  const family = await this.findOne({ familyId, revokedAt: null }).select('_id').lean();
  return Boolean(family);
};

refreshTokenFamilySchema.statics.revokeFamily = async function (familyId, userId) {
  const revokedAt = new Date();
  const update = { $set: { revokedAt } };
  if (userId) {
    update.$setOnInsert = { userId };
  }

  try {
    return await this.findOneAndUpdate(
      { familyId },
      update,
      { upsert: true, new: true }
    );
  } catch (err) {
    if (err && err.code === 11000) {
      return await this.findOneAndUpdate(
        { familyId },
        { $set: { revokedAt } },
        { new: true }
      );
    }
    throw err;
  }
};

export const RefreshTokenFamily =
  mongoose.models.RefreshTokenFamily ||
  mongoose.model('RefreshTokenFamily', refreshTokenFamilySchema);
