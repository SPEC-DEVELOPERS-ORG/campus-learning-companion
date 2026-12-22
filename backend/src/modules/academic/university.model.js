import mongoose from 'mongoose';
import { ROLES } from '../../shared/constants/roles.js';

/**
 * University schema for multi-tenancy support.
 *
 * CANONICAL CONTRACT (Phase 1 - Wezir):
 * - name: String, required, trimmed
 * - emailDomain: String, required, lowercase, trimmed, unique
 * - requestExpiryDays: Number, default 90, min 1 (Request Center)
 * - isActive: Boolean, default true
 * - timestamps: true
 * - collection: 'universities'
 *
 * AUTHENTICATION EXTENSIONS:
 * - shortName, country, website, logo: Optional metadata
 * - settings.allowPersonalEmails: Allow Gmail, Yahoo, etc. (default true)
 * - settings.requireEmailVerification: Email verification requirement (default true)
 *
 * @module University
 */

const universitySchema = new mongoose.Schema(
  {
    // ========================================================================
    // CANONICAL FIELDS (Phase 1 - Required by Academic & Request Center)
    // ========================================================================

    name: {
      type: String,
      required: [true, 'University name is required'],
      trim: true,
      minlength: [2, 'University name must be at least 2 characters'],
      maxlength: [200, 'University name cannot exceed 200 characters'],
    },

    emailDomain: {
      type: String,
      required: [true, 'Email domain is required'],
      lowercase: true,
      trim: true,
      match: [
        /^[a-zA-Z0-9]+([.-][a-zA-Z0-9]+)*\.[a-zA-Z]{2,}$/,
        'Invalid email domain format (e.g., ju.edu.et)',
      ],
    },

    requestExpiryDays: {
      type: Number,
      default: 90,
      min: [1, 'Request expiry days must be at least 1'],
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    // ========================================================================
    // OPTIONAL AUTHENTICATION EXTENSIONS
    // ========================================================================

    shortName: {
      type: String,
      trim: true,
      maxlength: [50, 'Short name cannot exceed 50 characters'],
    },

    country: {
      type: String,
      trim: true,
      maxlength: [100, 'Country name cannot exceed 100 characters'],
    },

    website: {
      type: String,
      trim: true,
      match: [
        /^(https?:\/\/)?([\da-z\.-]+)\.([a-z\.]{2,6})([\/\w \.-]*)*\/?$/,
        'Please provide a valid website URL',
      ],
    },

    logo: {
      type: String,
      trim: true,
    },

    settings: {
      allowPersonalEmails: {
        type: Boolean,
        default: true, // Allow Gmail, Yahoo, etc. by default
      },
      requireEmailVerification: {
        type: Boolean,
        default: true,
      },
      allowedRoles: {
        type: [String],
        enum: {
          values: Object.values(ROLES),
          message: '{VALUE} is not a valid role',
        },
        default: [ROLES.STUDENT, ROLES.MODERATOR],
      },
    },
  },
  {
    timestamps: true,
    collection: 'universities',
    toJSON: {
      transform: function(doc, ret) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// ============================================================================
// INDEXES
// ============================================================================

/**
 * Canonical unique index on emailDomain (Phase 1 contract).
 */
universitySchema.index({ emailDomain: 1 }, { unique: true });

/**
 * Index for university name lookups.
 */
universitySchema.index({ name: 1 });

/**
 * Index for active universities.
 */
universitySchema.index({ isActive: 1 });

/**
 * Text index for university search.
 */
universitySchema.index({ name: 'text', shortName: 'text' });

// ============================================================================
// INSTANCE METHODS
// ============================================================================

/**
 * Get public university information.
 * @returns {object} Public university fields
 */
universitySchema.methods.getPublicInfo = function() {
  return {
    id: this._id,
    name: this.name,
    shortName: this.shortName,
    country: this.country,
    website: this.website,
    logo: this.logo,
  };
};

/**
 * Check if an email is allowed for this university.
 * 
 * Personal emails (Gmail, Yahoo, etc.) are allowed when:
 * - settings.allowPersonalEmails is true
 * 
 * University emails are matched against the canonical emailDomain field.
 * 
 * @param {string} email - Email address to check
 * @returns {boolean} True if email is allowed
 */
universitySchema.methods.isEmailAllowed = function(email) {
  if (this.settings.allowPersonalEmails) {
    return true;
  }

  const emailDomainFromAddress = email.split('@')[1]?.toLowerCase();
  return emailDomainFromAddress === this.emailDomain;
};

// ============================================================================
// STATIC METHODS
// ============================================================================

/**
 * Find universities by email address.
 * 
 * This supports personal email registration flow:
 * - University emails: Return universities with exact emailDomain match
 * - Non-university emails: Return all universities with allowPersonalEmails=true
 * 
 * This ensures discovery is consistent with registration's isEmailAllowed() logic,
 * which accepts ANY email when allowPersonalEmails=true (not just known providers).
 *
 * @param {string} email - Email address
 * @returns {Promise<Array>} Universities that allow this email
 */
universitySchema.statics.findByEmailDomain = async function(email) {
  const emailDomainFromAddress = email.split('@')[1]?.toLowerCase();
  
  if (!emailDomainFromAddress) {
    return [];
  }

  // First check for exact university domain match
  const domainMatch = await this.find({
    isActive: true,
    emailDomain: emailDomainFromAddress,
  });

  if (domainMatch.length > 0) {
    // University email - return exact match only
    return domainMatch;
  }

  // Not a university email - return all universities that allow personal emails
  // This matches registration behavior: when allowPersonalEmails=true,
  // isEmailAllowed() returns true for ANY email, not just known providers
  return await this.find({
    isActive: true,
    'settings.allowPersonalEmails': true,
  });
};

export const University =
  mongoose.models.University || mongoose.model('University', universitySchema);
