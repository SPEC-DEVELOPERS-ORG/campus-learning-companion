import mongoose from 'mongoose';

const RequestVoteSchema = new mongoose.Schema(
  {
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Request',
      required: true,
      immutable: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'requestvotes',
  }
);

// REQ-03: one vote per user per request.
RequestVoteSchema.index({ requestId: 1, userId: 1 }, { unique: true });

export const RequestVote =
  mongoose.models.RequestVote || mongoose.model('RequestVote', RequestVoteSchema);
