import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ProjectSuggestion } from '../src/modules/buildlab/projectSuggestion.model.js';
import { Project, PROJECT_PROGRESS_STATES } from '../src/modules/buildlab/project.model.js';

const UNIV_A = '675f00000000000000000001';
const COURSE_A = '675f00000000000000000021';
const TERM_A = '675f00000000000000000041';
const STUDENT_A = '675f00000000000000000101';
const SUGGESTION_A = '675f00000000000000000201';

describe('BuildLab ProjectSuggestion model', () => {
  it('uses the documented collection name and enables timestamps', () => {
    assert.equal(ProjectSuggestion.collection.collectionName, 'projectsuggestions');
    assert.equal(ProjectSuggestion.schema.options.timestamps, true);
    assert.ok(ProjectSuggestion.schema.path('createdAt'));
    assert.ok(ProjectSuggestion.schema.path('updatedAt'));
  });

  it('requires universityId, courseId, termId, and content', () => {
    const doc = new ProjectSuggestion({});
    const error = doc.validateSync();

    assert.ok(error);
    assert.ok(error.errors.universityId);
    assert.ok(error.errors.courseId);
    assert.ok(error.errors.termId);
    assert.ok(error.errors.content);
  });

  it('rejects whitespace-only content after trimming', () => {
    const doc = new ProjectSuggestion({
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: '   ',
    });
    const error = doc.validateSync();

    assert.ok(error);
    assert.ok(error.errors.content);
  });

  it('applies documented defaults for valid suggestions', () => {
    const doc = new ProjectSuggestion({
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: '  Build a campus study planner REST API  ',
    });
    const error = doc.validateSync();

    assert.equal(error, undefined);
    assert.equal(doc.content, 'Build a campus study planner REST API');
    assert.equal(doc.isPublished, false);
    assert.equal(doc.isAIGenerated, true);
    assert.equal(doc.isArchived, false);
    assert.equal(doc.isHidden, false);
  });

  it('marks universityId as immutable and sets schema refs', () => {
    const universityPath = ProjectSuggestion.schema.path('universityId');
    const coursePath = ProjectSuggestion.schema.path('courseId');
    const termPath = ProjectSuggestion.schema.path('termId');

    assert.equal(universityPath.options.immutable, true);
    assert.equal(universityPath.options.ref, 'University');
    assert.equal(coursePath.options.ref, 'Course');
    assert.equal(termPath.options.ref, 'Term');
  });

  it('defines university-scoped query indexes without restricting one suggestion per course/term', () => {
    const indexes = ProjectSuggestion.schema.indexes();

    assert.ok(
      indexes.some(
        ([fields, opts]) =>
          fields.universityId === 1 &&
          fields.courseId === 1 &&
          fields.termId === 1 &&
          !opts.unique
      )
    );

    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.universityId === 1 &&
          fields.termId === 1 &&
          fields.isPublished === 1 &&
          fields.isArchived === 1 &&
          fields.isHidden === 1
      )
    );
  });
});

describe('BuildLab Project model', () => {
  it('uses the documented collection name and enables timestamps', () => {
    assert.equal(Project.collection.collectionName, 'projects');
    assert.equal(Project.schema.options.timestamps, true);
    assert.ok(Project.schema.path('createdAt'));
    assert.ok(Project.schema.path('updatedAt'));
  });

  it('requires universityId, studentId, and suggestionId', () => {
    const doc = new Project({});
    const error = doc.validateSync();

    assert.ok(error);
    assert.ok(error.errors.universityId);
    assert.ok(error.errors.studentId);
    assert.ok(error.errors.suggestionId);
  });

  it('applies documented defaults for a valid project', () => {
    const doc = new Project({
      universityId: UNIV_A,
      studentId: STUDENT_A,
      suggestionId: SUGGESTION_A,
    });
    const error = doc.validateSync();

    assert.equal(error, undefined);
    assert.equal(doc.progress, 'not_started');
    assert.equal(doc.githubUrl, '');
  });

  it('accepts all documented progress enum states and rejects invalid ones', () => {
    for (const progress of PROJECT_PROGRESS_STATES) {
      const doc = new Project({
        universityId: UNIV_A,
        studentId: STUDENT_A,
        suggestionId: SUGGESTION_A,
        progress,
      });
      assert.equal(doc.validateSync(), undefined);
    }

    const invalidDoc = new Project({
      universityId: UNIV_A,
      studentId: STUDENT_A,
      suggestionId: SUGGESTION_A,
      progress: 'archived',
    });
    const error = invalidDoc.validateSync();
    assert.ok(error);
    assert.ok(error.errors.progress);
  });

  it('accepts valid HTTPS GitHub repository URLs and rejects invalid URLs', () => {
    const validUrls = [
      '',
      'https://github.com/kalid/campus-planner',
      'https://www.github.com/kalid-dev/nexora_api/',
      'https://github.com/kalid/nexora.git',
    ];

    for (const githubUrl of validUrls) {
      const doc = new Project({
        universityId: UNIV_A,
        studentId: STUDENT_A,
        suggestionId: SUGGESTION_A,
        githubUrl,
      });
      assert.equal(doc.validateSync(), undefined, `Expected valid URL: ${githubUrl}`);
    }

    const invalidUrls = [
      'http://github.com/kalid/repo',
      'https://gitlab.com/kalid/repo',
      'https://github.com/kalid',
      'javascript:alert(1)',
      'not-a-url',
    ];

    for (const githubUrl of invalidUrls) {
      const doc = new Project({
        universityId: UNIV_A,
        studentId: STUDENT_A,
        suggestionId: SUGGESTION_A,
        githubUrl,
      });
      const error = doc.validateSync();
      assert.ok(error, `Expected invalid URL: ${githubUrl}`);
      assert.ok(error.errors.githubUrl);
    }
  });

  it('marks universityId, studentId, and suggestionId as immutable and sets schema refs', () => {
    const universityPath = Project.schema.path('universityId');
    const studentPath = Project.schema.path('studentId');
    const suggestionPath = Project.schema.path('suggestionId');

    assert.equal(universityPath.options.immutable, true);
    assert.equal(universityPath.options.ref, 'University');
    assert.equal(studentPath.options.immutable, true);
    assert.equal(studentPath.options.ref, 'User');
    assert.equal(suggestionPath.options.immutable, true);
    assert.equal(suggestionPath.options.ref, 'ProjectSuggestion');
  });

  it('enforces BL-04 unique compound index on (studentId, suggestionId) and university query index', () => {
    const indexes = Project.schema.indexes();

    assert.ok(
      indexes.some(
        ([fields, opts]) =>
          fields.studentId === 1 &&
          fields.suggestionId === 1 &&
          Object.keys(fields).length === 2 &&
          opts.unique === true
      )
    );

    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.universityId === 1 && fields.studentId === 1 && fields.updatedAt === -1
      )
    );
  });
});
