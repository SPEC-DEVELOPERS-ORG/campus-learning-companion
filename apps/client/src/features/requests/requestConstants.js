/**
 * Request Center domain constants.
 *
 * Status values and wanted resource types are ASSUMPTIONS until the backend
 * Request Center contract is finalized. They are kept here (not in components)
 * so they can be aligned in one place later.
 */

export const REQUEST_STATUS = Object.freeze({
  OPEN: 'open',
  FULFILLED: 'fulfilled',
  CLOSED: 'closed',
});

export const REQUEST_STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'All statuses' },
  { value: REQUEST_STATUS.OPEN, label: 'Open' },
  { value: REQUEST_STATUS.FULFILLED, label: 'Fulfilled' },
  { value: REQUEST_STATUS.CLOSED, label: 'Closed' },
]);

export const WANTED_TYPES = Object.freeze([
  { value: 'notes', label: 'Lecture notes' },
  { value: 'slides', label: 'Slides' },
  { value: 'book', label: 'Book' },
  { value: 'video', label: 'Video' },
  { value: 'exam', label: 'Past exam' },
  { value: 'other', label: 'Other' },
]);

export const REQUEST_LIMITS = Object.freeze({
  TITLE_MIN: 5,
  TITLE_MAX: 120,
  DESCRIPTION_MIN: 10,
  DESCRIPTION_MAX: 1000,
  PAGE_SIZE: 6,
  SIMILAR_RESULTS_LIMIT: 5,
});

export function getWantedTypeLabel(value) {
  const match = WANTED_TYPES.find((type) => type.value === value);
  return match ? match.label : 'Unknown type';
}

export function getStatusLabel(value) {
  const match = REQUEST_STATUS_OPTIONS.find((option) => option.value === value);
  return match ? match.label : value;
}
