import mongoose from 'mongoose';

/**
 * University schema for multi-tenancy support.
 *
 * Purpose:
 * - Store university information and configuration
 * - Support multi-tenant architecture
 * - Enable university-scoped user authentication
 * - Provide university metadata for the application
 *
 * @module University
 */

const universitySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'University name is required'],
      trim: true,
      unique: true,
      minlength: [2, 'University name must be at least 2 characters'],
      maxlength: [200, 'University name cannot exceed 200 characters'],
    },

    shortName: {
      type: String,
      trim: true,
      maxlength: [50, 'Short name cannot exceed 50 characters'],
    },

    emailDomains: {
      type: [String],
      default: [],
      validate: {
        validator: function(domains) {
          return domains.every(domain => /^[a-zA-Z0-9][a-zA-Z0-9-]{0,61}[a-zA-Z0-9]\.[a-zA-Z]{2,}$/.test(domain));
        },
        message: 'Invalid email domain format',
      },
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

    isActive: {
      type: Boolean,
      default: true,
    },

    settings: {
      allowPersonalEmails: {
        type: Boolean,
        default: false, // By default, only university emails allowed
      },
      requireEmailVerification: {
        type: Boolean,
        default: true,
      },
      allowedRoles: {
        type: [String],
        default: ['student', 'instructor'],
      },
    },
  },
  {
    timestamps: true,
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
 * Check if an email domain is allowed for this university.
 * @param {string} email - Email address to check
 * @returns {boolean} True if email domain is allowed
 */
universitySchema.methods.isEmailAllowed = function(email) {
  if (this.settings.allowPersonalEmails) {
    return true;
  }

  if (this.emailDomains.length === 0) {
    // If no domains specified, allow all
    return true;
  }

  const emailDomain = email.split('@')[1]?.toLowerCase();
  return this.emailDomains.some(domain => domain.toLowerCase() === emailDomain);
};

// ============================================================================
// STATIC METHODS
// ============================================================================

/**
 * Find universities by email domain.
 * @param {string} email - Email address
 * @returns {Promise<Array>} Universities that allow this email
 */
universitySchema.statics.findByEmailDomain = async function(email) {
  const emailDomain = email.split('@')[1]?.toLowerCase();
  
  if (!emailDomain) {
    return [];
  }

  // Find universities that:
  // 1. Allow personal emails, OR
  // 2. Have this specific domain in their emailDomains list, OR
  // 3. Have no emailDomains restriction (empty array)
  return await this.find({
    isActive: true,
    $or: [
      { 'settings.allowPersonalEmails': true },
      { emailDomains: emailDomain },
      { emailDomains: { $size: 0 } },
    ],
  });
};

export const University = mongoose.model('University', universitySchema);
