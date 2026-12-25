/**
 * Mock data for the Request Center (frontend-only phase).
 *
 * This module simulates data that will later come from the backend. It is used
 * ONLY by the request service layer, never directly by page components.
 *
 * ASSUMED entity shape (to confirm with the backend contract):
 *   { id, title, description, courseId, wantedType, status,
 *     requester: { id, fullName }, voterIds, fulfilledResourceId,
 *     createdAt, updatedAt }
 */

import { REQUEST_STATUS } from '../requestConstants.js';

export const MOCK_COURSES = [
  {
    id: 'course_se201',
    code: 'SE201',
    title: 'Data Structures & Algorithms',
    department: 'Software Engineering',
  },
  {
    id: 'course_se310',
    code: 'SE310',
    title: 'Database Systems',
    department: 'Software Engineering',
  },
  {
    id: 'course_cs101',
    code: 'CS101',
    title: 'Introduction to Programming',
    department: 'Computer Science',
  },
  {
    id: 'course_ee220',
    code: 'EE220',
    title: 'Digital Electronics',
    department: 'Electrical Engineering',
  },
  {
    id: 'course_math150',
    code: 'MATH150',
    title: 'Discrete Mathematics',
    department: 'Mathematics',
  },
];

export const MOCK_USERS = [
  { id: 'user_sudeys', fullName: 'Sudeys K.', role: 'student' },
  { id: 'user_wezir', fullName: 'Wezir M.', role: 'student' },
  { id: 'user_fuad', fullName: 'Fuad S.', role: 'admin' },
  { id: 'user_amina', fullName: 'Amina T.', role: 'student' },
  { id: 'user_kalid', fullName: 'Kalid B.', role: 'student' },
  { id: 'user_abdulhamid', fullName: 'Abdulhamid J.', role: 'moderator' },
];

/** Demonstration identity used for manual UI review while auth is not integrated. */
export const DEMO_CURRENT_USER = MOCK_USERS[0];

function daysAgo(days, hours = 0) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(date.getHours() - hours);
  return date.toISOString();
}

/**
 * Build a fresh seed set. A factory (not a shared array) keeps every service
 * instance independent, so tests cannot leak state into each other.
 */
export function createSeedRequests() {
  return [
    {
      id: 'req_1001',
      title: 'Past exam papers for Data Structures midterm',
      description:
        'Looking for the last three midterm papers for SE201 with solutions if possible. I want to practice before the exam next week.',
      courseId: 'course_se201',
      wantedType: 'exam',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_wezir', fullName: 'Wezir M.' },
      voterIds: ['user_sudeys', 'user_amina', 'user_kalid'],
      fulfilledResourceId: null,
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    },
    {
      id: 'req_1002',
      title: 'Database normalization lecture slides',
      description:
        'The slides from the 1NF to 3NF lectures were not shared in class. Could someone upload them for SE310?',
      courseId: 'course_se310',
      wantedType: 'slides',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_amina', fullName: 'Amina T.' },
      voterIds: ['user_wezir'],
      fulfilledResourceId: null,
      createdAt: daysAgo(5),
      updatedAt: daysAgo(4),
    },
    {
      id: 'req_1003',
      title: 'Database Systems textbook (Elmasri)',
      description:
        'Need the Fundamentals of Database Systems reference book for the semester project. PDF or scanned chapters are fine.',
      courseId: 'course_se310',
      wantedType: 'book',
      status: REQUEST_STATUS.FULFILLED,
      requester: { id: 'user_sudeys', fullName: 'Sudeys K.' },
      voterIds: ['user_wezir', 'user_amina', 'user_kalid', 'user_fuad'],
      fulfilledResourceId: 'res_5012',
      createdAt: daysAgo(12),
      updatedAt: daysAgo(6),
    },
    {
      id: 'req_1004',
      title: 'Recorded video lectures for CS101',
      description:
        'Any recordings of the introduction to programming lectures would help. I missed two sessions because of a lab clash.',
      courseId: 'course_cs101',
      wantedType: 'video',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_kalid', fullName: 'Kalid B.' },
      voterIds: [],
      fulfilledResourceId: null,
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
    },
    {
      id: 'req_1005',
      title: 'Discrete Mathematics proof techniques notes',
      description:
        'Concise notes on direct proof, contradiction and induction. The textbook chapter is too long.',
      courseId: 'course_math150',
      wantedType: 'notes',
      status: REQUEST_STATUS.CLOSED,
      requester: { id: 'user_sudeys', fullName: 'Sudeys K.' },
      voterIds: ['user_amina'],
      fulfilledResourceId: null,
      createdAt: daysAgo(40),
      updatedAt: daysAgo(10),
    },
    {
      id: 'req_1006',
      title: 'Digital Electronics lab manual',
      description:
        'The EE220 lab manual with the logic gate exercises. A clean scan of the current edition would be great.',
      courseId: 'course_ee220',
      wantedType: 'notes',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_amina', fullName: 'Amina T.' },
      voterIds: ['user_kalid', 'user_sudeys'],
      fulfilledResourceId: null,
      createdAt: daysAgo(3),
      updatedAt: daysAgo(2),
    },
    {
      id: 'req_1007',
      title: 'SE201 final project sample reports',
      description:
        'Examples of well-graded final project reports for Data Structures so our group can follow the expected structure.',
      courseId: 'course_se201',
      wantedType: 'other',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_sudeys', fullName: 'Sudeys K.' },
      voterIds: ['user_wezir'],
      fulfilledResourceId: null,
      createdAt: daysAgo(7),
      updatedAt: daysAgo(7),
    },
    {
      id: 'req_1008',
      title: 'CS101 assignment solutions (2025)',
      description:
        'Solutions for last year’s programming assignments, with comments explaining each step.',
      courseId: 'course_cs101',
      wantedType: 'other',
      status: REQUEST_STATUS.FULFILLED,
      requester: { id: 'user_wezir', fullName: 'Wezir M.' },
      voterIds: ['user_kalid'],
      fulfilledResourceId: 'res_5020',
      createdAt: daysAgo(20),
      updatedAt: daysAgo(14),
    },
    {
      id: 'req_1009',
      title: 'MATH150 past quizzes',
      description:
        'Short quizzes from previous semesters with answers, to prepare for the midterm.',
      courseId: 'course_math150',
      wantedType: 'exam',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_kalid', fullName: 'Kalid B.' },
      voterIds: ['user_sudeys', 'user_amina', 'user_wezir'],
      fulfilledResourceId: null,
      createdAt: daysAgo(4),
      updatedAt: daysAgo(4),
    },
    {
      id: 'req_1010',
      title: 'EE220 circuit simulation slides',
      description:
        'Slides from the SPICE simulation sessions. The diagrams are hard to read from photos of the board.',
      courseId: 'course_ee220',
      wantedType: 'slides',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_sudeys', fullName: 'Sudeys K.' },
      voterIds: [],
      fulfilledResourceId: null,
      createdAt: daysAgo(9),
      updatedAt: daysAgo(9),
    },
    {
      id: 'req_1011',
      title: 'Database Systems lab SQL scripts',
      description:
        'The SQL scripts used in the SE310 lab sessions, especially the joins and transaction examples.',
      courseId: 'course_se310',
      wantedType: 'other',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_amina', fullName: 'Amina T.' },
      voterIds: ['user_sudeys'],
      fulfilledResourceId: null,
      createdAt: daysAgo(6),
      updatedAt: daysAgo(6),
    },
    {
      id: 'req_1012',
      title: 'SE201 sorting algorithm notes',
      description:
        'Handwritten or typed notes comparing quick sort, merge sort and heap sort with complexity tables.',
      courseId: 'course_se201',
      wantedType: 'notes',
      status: REQUEST_STATUS.OPEN,
      requester: { id: 'user_kalid', fullName: 'Kalid B.' },
      voterIds: ['user_wezir', 'user_amina'],
      fulfilledResourceId: null,
      createdAt: daysAgo(8),
      updatedAt: daysAgo(8),
    },
    {
      id: 'req_1013',
      title: 'MATH150 graph theory textbook',
      description: 'A graph theory book suitable for the discrete math course. Any edition is fine.',
      courseId: 'course_math150',
      wantedType: 'book',
      status: REQUEST_STATUS.CLOSED,
      requester: { id: 'user_amina', fullName: 'Amina T.' },
      voterIds: [],
      fulfilledResourceId: null,
      createdAt: daysAgo(35),
      updatedAt: daysAgo(12),
    },
    {
      id: 'req_1014',
      title: 'CS101 Python practice problems',
      description:
        'Beginner Python exercises with test cases so I can practice loops, functions and lists.',
      courseId: 'course_cs101',
      wantedType: 'notes',
      status: REQUEST_STATUS.FULFILLED,
      requester: { id: 'user_sudeys', fullName: 'Sudeys K.' },
      voterIds: ['user_kalid', 'user_wezir'],
      fulfilledResourceId: 'res_5033',
      createdAt: daysAgo(15),
      updatedAt: daysAgo(9),
    },
  ];
}
