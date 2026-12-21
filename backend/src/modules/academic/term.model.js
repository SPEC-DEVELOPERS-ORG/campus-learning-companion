import mongoose from 'mongoose';

const TERM_DATE_FIELDS = ['startDate', 'endDate'];
const TERM_DATE_RANGE_MESSAGE = 'startDate must be earlier than endDate';
const TERM_INVALID_DATE_MESSAGE = 'startDate and endDate must be valid dates';
const TERM_SUPPORTED_UPDATE_OPERATORS = new Set(['$set', '$inc']);

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

function touchesDateFieldName(field) {
  return TERM_DATE_FIELDS.some(
    (dateField) => field === dateField || field.startsWith(`${dateField}.`)
  );
}

function isValidDateValue(value) {
  if (value == null) {
    return false;
  }
  if (value instanceof Date) {
    return !Number.isNaN(value.getTime());
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return !Number.isNaN(new Date(value).getTime());
  }
  return false;
}

function toDate(value) {
  return value instanceof Date ? value : new Date(value);
}

function makeValidationError(path, message) {
  const err = new mongoose.Error.ValidationError();
  err.addError(
    path,
    new mongoose.Error.ValidatorError({
      path,
      message,
    })
  );
  return err;
}

function assertValidPayloadFieldNames(keys) {
  for (const key of keys) {
    if (!key || key.startsWith('$')) {
      throw makeValidationError('update', 'Malformed term update field name');
    }
    if (touchesDateFieldName(key) && !TERM_DATE_FIELDS.includes(key)) {
      throw makeValidationError(
        'update',
        'startDate and endDate must be updated directly, not through nested paths'
      );
    }
  }
}

// Returns the $set-equivalent payload (plain update or $set) for date validation,
// or null when the update only contains supported non-date metadata operators.
function inspectTermUpdate(update) {
  if (Array.isArray(update)) {
    throw makeValidationError(
      'update',
      'Aggregation pipeline updates are not supported for term writes'
    );
  }
  if (!isPlainObject(update)) {
    throw makeValidationError('update', 'Term updates must be plain objects');
  }

  const keys = Object.keys(update);
  if (keys.length === 0) {
    throw makeValidationError('update', 'Term updates must contain at least one field or operator');
  }

  const operatorKeys = keys.filter((key) => key.startsWith('$'));
  const fieldKeys = keys.filter((key) => !key.startsWith('$'));

  if (operatorKeys.length > 0 && fieldKeys.length > 0) {
    throw makeValidationError(
      'update',
      'Mixed operator and field update structures are not supported for term writes'
    );
  }

  if (operatorKeys.length === 0) {
    assertValidPayloadFieldNames(fieldKeys);
    return update;
  }

  for (const op of operatorKeys) {
    if (!TERM_SUPPORTED_UPDATE_OPERATORS.has(op)) {
      throw makeValidationError('update', `Update operator ${op} is not supported on terms`);
    }
    const payload = update[op];
    if (!isPlainObject(payload)) {
      throw makeValidationError('update', `Update operator ${op} must be a plain object`);
    }
    const payloadKeys = Object.keys(payload);
    if (payloadKeys.length === 0) {
      throw makeValidationError('update', `Update operator ${op} must not be empty`);
    }
    assertValidPayloadFieldNames(payloadKeys);

    if (op === '$inc') {
      for (const field of payloadKeys) {
        if (touchesDateFieldName(field)) {
          throw makeValidationError(
            'update',
            'startDate and endDate cannot be modified with $inc'
          );
        }
        if (typeof payload[field] !== 'number' || !Number.isFinite(payload[field])) {
          throw makeValidationError('update', '$inc values must be finite numbers');
        }
      }
    }
  }

  return update.$set || null;
}

function assertNoUpsert(query) {
  const options =
    typeof query.getOptions === 'function' ? query.getOptions() : query.options;
  if (options && options.upsert) {
    throw makeValidationError('options.upsert', 'Upsert is not supported for term writes');
  }
}

function rejectDateFieldsInMetadataUpdate(setPayload, method) {
  if (!setPayload) {
    return;
  }
  const touchesDate = Object.keys(setPayload).some(touchesDateFieldName);
  if (touchesDate) {
    throw makeValidationError(
      'update',
      `startDate and endDate updates are not supported through ${method}; use findOneAndUpdate for a single term`
    );
  }
}

async function validateTermDateSet(query, setPayload) {
  if (!setPayload) {
    return;
  }

  const hasStart = Object.prototype.hasOwnProperty.call(setPayload, 'startDate');
  const hasEnd = Object.prototype.hasOwnProperty.call(setPayload, 'endDate');
  if (!hasStart && !hasEnd) {
    return;
  }

  let startDate = hasStart ? setPayload.startDate : undefined;
  let endDate = hasEnd ? setPayload.endDate : undefined;

  if (hasStart && !isValidDateValue(startDate)) {
    throw makeValidationError('startDate', TERM_INVALID_DATE_MESSAGE);
  }
  if (hasEnd && !isValidDateValue(endDate)) {
    throw makeValidationError('endDate', TERM_INVALID_DATE_MESSAGE);
  }

  const pinnedDates = {};
  if (startDate === undefined || endDate === undefined) {
    let queryRead = query.model.findOne(query.getFilter()).select('startDate endDate');
    if (query.options?.sort) {
      queryRead = queryRead.sort(query.options.sort);
    }
    const session = query.options?.session;
    if (session) {
      queryRead = queryRead.session(session);
    }
    const existing = await queryRead;
    if (!existing) {
      // Guard against a concurrent insert/update making a term match before the
      // atomic write executes by requiring the counterpart stored date to remain valid.
      if (startDate === undefined) {
        query.and([{ startDate: { $lt: toDate(endDate) } }]);
      } else {
        query.and([{ endDate: { $gt: toDate(startDate) } }]);
      }
      return;
    }
    if (startDate === undefined) {
      startDate = existing.startDate;
      if (!isValidDateValue(startDate)) {
        throw makeValidationError('startDate', TERM_INVALID_DATE_MESSAGE);
      }
      pinnedDates.startDate = existing.startDate;
    }
    if (endDate === undefined) {
      endDate = existing.endDate;
      if (!isValidDateValue(endDate)) {
        throw makeValidationError('endDate', TERM_INVALID_DATE_MESSAGE);
      }
      pinnedDates.endDate = existing.endDate;
    }
  }

  if (toDate(startDate) >= toDate(endDate)) {
    throw makeValidationError('startDate', TERM_DATE_RANGE_MESSAGE);
  }

  if (Object.keys(pinnedDates).length > 0) {
    query.and([pinnedDates]);
  }
}

const TermSchema = new mongoose.Schema(
  {
    universityId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'University',
      required: true,
      immutable: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    startDate: {
      type: Date,
      required: true,
      validate: {
        validator(value) {
          if (!isValidDateValue(value)) {
            return false;
          }
          if (this.endDate == null) {
            return true;
          }
          return isValidDateValue(this.endDate) && value < this.endDate;
        },
        message: 'startDate must be a valid date earlier than endDate',
      },
    },
    endDate: {
      type: Date,
      required: true,
      validate: {
        validator(value) {
          if (!isValidDateValue(value)) {
            return false;
          }
          if (this.startDate == null) {
            return true;
          }
          return isValidDateValue(this.startDate) && this.startDate < value;
        },
        message: 'startDate must be a valid date earlier than endDate',
      },
    },
    isCurrent: {
      type: Boolean,
      default: false,
    },
  },
  {
    collection: 'terms',
  }
);

// Validate the complete resulting date range for partial findOneAndUpdate calls.
// Document create/save validation is covered by the path validators above.
// Supported shapes: plain field updates and $set/$inc updates for non-date
// metadata. Aggregation pipelines, upserts, replacements, malformed/mixed
// structures, unknown operators and date-changing unsupported operators are
// rejected by middleware.
function ensureVersionIncrement(query) {
  const update = query.getUpdate();
  if (!isPlainObject(update)) {
    return;
  }
  const hasOperators = Object.keys(update).some((key) => key.startsWith('$'));
  if (!hasOperators) {
    query.setUpdate({ $set: { ...update }, $inc: { __v: 1 } });
    return;
  }
  if (!isPlainObject(update.$inc) || update.$inc.__v === undefined) {
    query.setUpdate({
      ...update,
      $inc: { ...(isPlainObject(update.$inc) ? update.$inc : {}), __v: 1 },
    });
  }
}

TermSchema.pre('findOneAndUpdate', async function validateTermUpdateDateRange() {
  assertNoUpsert(this);
  const setPayload = inspectTermUpdate(this.getUpdate());
  await validateTermDateSet(this, setPayload);
  ensureVersionIncrement(this);
});

TermSchema.pre(['updateOne', 'updateMany'], function validateTermMetadataUpdate() {
  const method = this.op || 'updateOne/updateMany';
  assertNoUpsert(this);
  const setPayload = inspectTermUpdate(this.getUpdate());
  rejectDateFieldsInMetadataUpdate(setPayload, method);
  ensureVersionIncrement(this);
});

TermSchema.pre(['replaceOne', 'findOneAndReplace'], function rejectTermReplacement() {
  throw makeValidationError(
    'update',
    `${this.op || 'Replacement'} operations are not supported for term writes; use findOneAndUpdate or updateOne/updateMany for metadata updates`
  );
});

TermSchema.pre('bulkWrite', function rejectTermBulkWrite() {
  throw makeValidationError(
    'update',
    'Bulk write operations are not supported for term writes; use findOneAndUpdate or updateOne/updateMany for metadata updates'
  );
});

// Register Mongoose timestamps after the validation hooks so the middleware
// validates the caller-provided update shape before Mongoose injects
// updatedAt/$setOnInsert.createdAt fields.
TermSchema.set('timestamps', true);

// Guarantees at most one current term per university.
TermSchema.index(
  { universityId: 1, isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true } }
);

export const Term = mongoose.models.Term || mongoose.model('Term', TermSchema);
