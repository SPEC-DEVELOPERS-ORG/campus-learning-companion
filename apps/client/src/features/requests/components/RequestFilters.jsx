import { useEffect, useState } from 'react';
import { REQUEST_STATUS_OPTIONS } from '../requestConstants.js';

/**
 * Search + course/status filters. Selects apply immediately; the search term is
 * applied on submit (or via the Clear button) to avoid noisy requests.
 */
export function RequestFilters({
  search,
  courseId,
  status,
  courses,
  onSearch,
  onChangeCourse,
  onChangeStatus,
  onClear,
  hasActiveFilters,
}) {
  const [searchValue, setSearchValue] = useState(search);

  useEffect(() => {
    setSearchValue(search);
  }, [search]);

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    onSearch(searchValue.trim());
  };

  const handleClear = () => {
    // Reset the local draft too, otherwise an unsubmitted search term stays in
    // the input while the applied filters are cleared.
    setSearchValue('');
    onClear();
  };

  return (
    <section className="filters" aria-label="Search and filter requests">
      <form className="filters-search" onSubmit={handleSearchSubmit} role="search">
        <label className="sr-only" htmlFor="request-search">
          Search requests by title
        </label>
        <input
          id="request-search"
          className="field-input"
          type="search"
          value={searchValue}
          onChange={(event) => setSearchValue(event.target.value)}
          placeholder="Search requests by title…"
        />
        <button type="submit" className="button button-primary button-small">
          Search
        </button>
      </form>

      <div className="filters-row">
        <div className="field">
          <label className="field-label" htmlFor="request-course-filter">
            Course
          </label>
          <select
            id="request-course-filter"
            className="field-input"
            value={courseId}
            onChange={(event) => onChangeCourse(event.target.value)}
          >
            <option value="">All courses</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.code} · {course.title}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="request-status-filter">
            Status
          </label>
          <select
            id="request-status-filter"
            className="field-input"
            value={status}
            onChange={(event) => onChangeStatus(event.target.value)}
          >
            {REQUEST_STATUS_OPTIONS.map((option) => (
              <option key={option.value || 'all'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {hasActiveFilters ? (
        <div className="filters-actions">
          <button type="button" className="button button-secondary button-small" onClick={handleClear}>
            Clear filters
          </button>
        </div>
      ) : null}
    </section>
  );
}
