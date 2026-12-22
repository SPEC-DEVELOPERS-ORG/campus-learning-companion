import mongoose from 'mongoose';

/**
 * ProjectSuggestion Mongoose schema (Module 7: BuildLab).
 *
 * Contract alignment (docs/finalDoc.pdf §6.8, §8.2, §8.3, §8.6, BL-01–BL-06):
 * - Scoped to one university (`universityId` immutable for tenant isolation).
 * - Linked to one Course and one Term.
 * - `isAIGenerated` marks suggestions for UI disclosure (BL-03).
 * - `isPublished` controls visibility at semester start.
 * - `isArchived` supports soft-archiving; suggestions are never deleted (BL-06).
 * - `isHidden` allows moderators to hide inappropriate suggestions after publication (BL-03).
 */
const ProjectSuggestionSchema = new mongoose.Schema(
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
    termId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Term',
      required: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
    },
    isPublished: {
      type: Boolean,
      default: false,
    },
    isAIGenerated: {
      type: Boolean,
      default: true,
    },
    isArchived: {
      type: Boolean,
      default: false,
    },
    isHidden: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    collection: 'projectsuggestions',
  }
);

// Supports university-scoped lookups by course and term (including idempotency checks).
// Intentionally non-unique because a course may have multiple suggestions per term.
ProjectSuggestionSchema.index({ universityId: 1, courseId: 1, termId: 1 });

// Supports fast listing of visible, active suggestions for a university and term.
ProjectSuggestionSchema.index({
  universityId: 1,
  termId: 1,
  isPublished: 1,
  isArchived: 1,
  isHidden: 1,
});

export const ProjectSuggestion =
  mongoose.models.ProjectSuggestion ||
  mongoose.model('ProjectSuggestion', ProjectSuggestionSchema);
