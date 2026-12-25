import mongoose from 'mongoose';

/**
 * Allowed project progress states (docs/finalDoc.pdf §3.4 "Project progress state").
 * Exported so validation and service layers share a single source of truth.
 */
export const PROJECT_PROGRESS_STATES = Object.freeze([
  'not_started',
  'in_progress',
  'completed',
]);

// Matches HTTPS GitHub repository URLs (optional www., .git suffix, or trailing slash).
const GITHUB_REPO_URL_REGEX =
  /^https:\/\/(www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?\/?$/;

/**
 * Project Mongoose schema (Module 7: BuildLab).
 *
 * Contract alignment (docs/finalDoc.pdf §6.8, §7.4, §8.2, §8.3, §8.4, §8.6, BL-04, BL-05):
 * - Individual-only student project referencing one ProjectSuggestion.
 * - `universityId` is required and immutable for strict multi-university isolation.
 * - `studentId` and `suggestionId` are immutable to preserve ownership and reference integrity.
 * - Compound unique index `{ studentId: 1, suggestionId: 1 }` enforces BL-04.
 * - Optional `githubUrl` stores one GitHub repository link for public profile display (BL-05).
 */
const ProjectSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: true,
      immutable: true,
    },
    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    suggestionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProjectSuggestion',
      required: true,
      immutable: true,
    },
    progress: {
      type: String,
      enum: PROJECT_PROGRESS_STATES,
      default: 'not_started',
      required: true,
    },
    githubUrl: {
      type: String,
      default: '',
      trim: true,
      validate: {
        validator(value) {
          return value === '' || GITHUB_REPO_URL_REGEX.test(value);
        },
        message: 'githubUrl must be a valid GitHub repository URL (https://github.com/<owner>/<repo>)',
      },
    },
  },
  {
    timestamps: true,
    collection: 'projects',
  }
);

// BL-04 (docs/finalDoc.pdf §8.4): A student can create at most one project per suggestion.
ProjectSchema.index({ studentId: 1, suggestionId: 1 }, { unique: true });

// Supports university-scoped listing of a student's own projects and public profile queries.
ProjectSchema.index({ universityId: 1, studentId: 1, updatedAt: -1 });

export const Project = mongoose.models.Project || mongoose.model('Project', ProjectSchema);
