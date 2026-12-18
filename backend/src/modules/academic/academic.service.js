import { University } from './university.model.js';
import { Department } from './department.model.js';
import { Course } from './course.model.js';
import { Curriculum } from './curriculum.model.js';
import { Term } from './term.model.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';

function mapDuplicateError(err, code, message) {
  if (err && err.code === 11000) {
    return new AppError(message, HTTP_STATUS.CONFLICT, code);
  }
  return err;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAllowedUpdate(payload, allowedFields) {
  const suppliedFields = Object.keys(payload || {});
  if (suppliedFields.some((field) => !allowedFields.includes(field))) {
    throw new AppError(
      `Only ${allowedFields.join(', ')} can be updated`,
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }

  const update = {};
  for (const field of allowedFields) {
    if (payload[field] !== undefined) {
      update[field] = payload[field];
    }
  }

  if (Object.keys(update).length === 0) {
    throw new AppError(
      'At least one field must be provided for update',
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }

  return update;
}

async function paginateQuery(Model, filter, { page, limit, sortBy, order }, allowedSortFields) {
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : 'createdAt';
  const sortDir = order === 'desc' ? -1 : 1;
  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Model.find(filter).sort({ [sortField]: sortDir }).skip(skip).limit(limit),
    Model.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

/**
 * Create the Academic Structure service with injectable Mongoose models.
 */
export function createAcademicService(deps = {}) {
  const models = {
    University: deps.University || University,
    Department: deps.Department || Department,
    Course: deps.Course || Course,
    Curriculum: deps.Curriculum || Curriculum,
    Term: deps.Term || Term,
  };

  return {
    // --- Universities ---
    async listUniversities(query, universityId) {
      const filter = { _id: universityId };
      if (query.isActive !== undefined) {
        filter.isActive = query.isActive === 'true';
      }
      return paginateQuery(models.University, filter, query, ['name', 'emailDomain', 'createdAt']);
    },

    async createUniversity(payload) {
      try {
        return await models.University.create(payload);
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_EMAIL_DOMAIN',
          'A university with this email domain already exists'
        );
      }
    },

    async getUniversityById(id, universityId) {
      if (String(id) !== String(universityId)) {
        throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
      }
      const university = await models.University.findOne({ _id: id });
      if (!university) {
        throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
      }
      return university;
    },

    async updateUniversity(id, payload, universityId) {
      if (String(id) !== String(universityId)) {
        throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
      }
      const update = buildAllowedUpdate(payload, ['name', 'requestExpiryDays', 'isActive']);
      try {
        const updated = await models.University.findOneAndUpdate({ _id: id }, update, {
          new: true,
          runValidators: true,
        });
        if (!updated) {
          throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_EMAIL_DOMAIN',
          'A university with this email domain already exists'
        );
      }
    },

    // --- Departments ---
    async listDepartments(query, universityId) {
      const filter = { universityId };
      if (query.search) {
        filter.name = { $regex: escapeRegex(query.search), $options: 'i' };
      }
      return paginateQuery(models.Department, filter, query, ['name', 'createdAt']);
    },

    async createDepartment(payload, universityId) {
      const normalizedName = payload.name.trim().toLowerCase();
      try {
        return await models.Department.create({
          ...payload,
          universityId,
          normalizedName,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_DEPARTMENT',
          'A department with this name already exists in this university'
        );
      }
    },

    async getDepartmentById(id, universityId) {
      const department = await models.Department.findOne({ _id: id, universityId });
      if (!department) {
        throw new AppError('Department not found', HTTP_STATUS.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
      }
      return department;
    },

    async updateDepartment(id, payload, universityId) {
      const update = { ...payload };
      if (payload.name !== undefined) {
        update.normalizedName = payload.name.trim().toLowerCase();
      }
      try {
        const updated = await models.Department.findOneAndUpdate(
          { _id: id, universityId },
          update,
          { new: true, runValidators: true }
        );
        if (!updated) {
          throw new AppError('Department not found', HTTP_STATUS.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_DEPARTMENT',
          'A department with this name already exists in this university'
        );
      }
    },

    // --- Courses (v2.1 DEC-01: university-scoped, unique (universityId, code)) ---
    async listCourses(query, universityId) {
      const filter = { universityId };
      if (query.search) {
        const pattern = { $regex: escapeRegex(query.search), $options: 'i' };
        filter.$or = [{ code: pattern }, { name: pattern }];
      }
      if (query.hasOutline === 'true') {
        filter.outline = { $ne: '' };
      } else if (query.hasOutline === 'false') {
        filter.outline = '';
      }
      return paginateQuery(models.Course, filter, query, ['code', 'name', 'createdAt']);
    },

    async createCourse(payload, universityId) {
      try {
        return await models.Course.create({
          ...payload,
          universityId,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_COURSE_CODE',
          'A course with this code already exists in this university'
        );
      }
    },

    async getCourseById(id, universityId) {
      const course = await models.Course.findOne({ _id: id, universityId });
      if (!course) {
        throw new AppError('Course not found', HTTP_STATUS.NOT_FOUND, 'COURSE_NOT_FOUND');
      }
      return course;
    },

    async updateCourse(id, payload, universityId) {
      try {
        const updated = await models.Course.findOneAndUpdate(
          { _id: id, universityId },
          payload,
          { new: true, runValidators: true }
        );
        if (!updated) {
          throw new AppError('Course not found', HTTP_STATUS.NOT_FOUND, 'COURSE_NOT_FOUND');
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_COURSE_CODE',
          'A course with this code already exists in this university'
        );
      }
    },

    // --- Curriculums (v2.1 DEC-04) ---
    async listCurriculums(query, universityId) {
      const filter = { universityId };
      if (query.departmentId) filter.departmentId = query.departmentId;
      if (query.courseId) filter.courseId = query.courseId;
      if (query.academicYear !== undefined) filter.academicYear = query.academicYear;
      if (query.semester !== undefined) filter.semester = query.semester;

      return paginateQuery(models.Curriculum, filter, query, [
        'academicYear',
        'semester',
        'createdAt',
      ]);
    },

    async createCurriculum(payload, universityId) {
      const [department, course] = await Promise.all([
        models.Department.findOne({ _id: payload.departmentId, universityId }),
        models.Course.findOne({ _id: payload.courseId, universityId }),
      ]);

      if (!department) {
        throw new AppError(
          'Department not found in this university',
          HTTP_STATUS.NOT_FOUND,
          'DEPARTMENT_NOT_FOUND'
        );
      }
      if (!course) {
        throw new AppError(
          'Course not found in this university',
          HTTP_STATUS.NOT_FOUND,
          'COURSE_NOT_FOUND'
        );
      }

      try {
        return await models.Curriculum.create({
          ...payload,
          universityId,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_CURRICULUM_PLACEMENT',
          'This course is already placed in the specified department, year, and semester'
        );
      }
    },

    async getCurriculumById(id, universityId) {
      const curriculum = await models.Curriculum.findOne({ _id: id, universityId });
      if (!curriculum) {
        throw new AppError(
          'Curriculum placement not found',
          HTTP_STATUS.NOT_FOUND,
          'CURRICULUM_NOT_FOUND'
        );
      }
      return curriculum;
    },

    async updateCurriculum(id, payload, universityId) {
      const update = buildAllowedUpdate(payload, ['academicYear', 'semester']);

      try {
        const updated = await models.Curriculum.findOneAndUpdate(
          { _id: id, universityId },
          update,
          { new: true, runValidators: true }
        );
        if (!updated) {
          throw new AppError(
            'Curriculum placement not found',
            HTTP_STATUS.NOT_FOUND,
            'CURRICULUM_NOT_FOUND'
          );
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_CURRICULUM_PLACEMENT',
          'This course is already placed in the specified department, year, and semester'
        );
      }
    },

    async deleteCurriculum(id, universityId) {
      const deleted = await models.Curriculum.findOneAndDelete({ _id: id, universityId });
      if (!deleted) {
        throw new AppError(
          'Curriculum placement not found',
          HTTP_STATUS.NOT_FOUND,
          'CURRICULUM_NOT_FOUND'
        );
      }
      return { deleted: true, id: String(deleted._id || id) };
    },

    // --- Terms ---
    async listTerms(query, universityId) {
      const filter = { universityId };
      if (query.isCurrent !== undefined) {
        filter.isCurrent = query.isCurrent === 'true';
      }
      return paginateQuery(models.Term, filter, query, ['startDate', 'endDate', 'createdAt']);
    },

    async createTerm(payload, universityId) {
      if (payload.startDate >= payload.endDate) {
        throw new AppError(
          'startDate must be earlier than endDate',
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_DATE_RANGE'
        );
      }

      // Note: Without a confirmed MongoDB replica-set, we unset any existing current term
      // first; the partial unique index { universityId: 1, isCurrent: 1 } prevents two
      // concurrent requests from both setting isCurrent: true.
      if (payload.isCurrent) {
        await models.Term.updateMany(
          { universityId, isCurrent: true },
          { $set: { isCurrent: false } }
        );
      }

      try {
        return await models.Term.create({
          ...payload,
          universityId,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'CURRENT_TERM_CONFLICT',
          'Another term is already marked as current for this university'
        );
      }
    },

    async getTermById(id, universityId) {
      const term = await models.Term.findOne({ _id: id, universityId });
      if (!term) {
        throw new AppError('Term not found', HTTP_STATUS.NOT_FOUND, 'TERM_NOT_FOUND');
      }
      return term;
    },

    async updateTerm(id, payload, universityId) {
      const existing = await models.Term.findOne({ _id: id, universityId });
      if (!existing) {
        throw new AppError('Term not found', HTTP_STATUS.NOT_FOUND, 'TERM_NOT_FOUND');
      }

      const nextStart = payload.startDate ?? existing.startDate;
      const nextEnd = payload.endDate ?? existing.endDate;
      if (nextStart >= nextEnd) {
        throw new AppError(
          'startDate must be earlier than endDate',
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_DATE_RANGE'
        );
      }

      if (payload.isCurrent === true) {
        await models.Term.updateMany(
          { universityId, isCurrent: true, _id: { $ne: id } },
          { $set: { isCurrent: false } }
        );
      }

      try {
        const updated = await models.Term.findOneAndUpdate(
          { _id: id, universityId },
          payload,
          { new: true, runValidators: true }
        );
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'CURRENT_TERM_CONFLICT',
          'Another term is already marked as current for this university'
        );
      }
    },
  };
}

export const academicService = createAcademicService();
