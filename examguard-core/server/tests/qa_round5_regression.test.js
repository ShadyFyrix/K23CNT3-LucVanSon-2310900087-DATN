const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const ClassModel = require('../models/class.model');
const ScheduleModel = require('../models/schedule.model');
const classService = require('../services/class.service');
const scheduleController = require('../controllers/schedule.controller');

const CORE_ROOT = path.resolve(__dirname, '..', '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(CORE_ROOT, relPath), 'utf8');
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

// ============================================================================
// BUG-R5-01: ClassSchema & classService sync code, teacher/advisor, campus, room, capacity, schedule
// ============================================================================
test('BUG-R5-01: ClassSchema persists full UI class fields and classService normalizes aliases cleanly', () => {
  const teacherId = new mongoose.Types.ObjectId();
  const campusId = new mongoose.Types.ObjectId();
  const roomId = new mongoose.Types.ObjectId();
  const courseId = new mongoose.Types.ObjectId();

  const sanitized = classService.sanitizeClassPayload({
    code: '  qa5-cls01  ',
    name: 'Lớp Kiểm thử Vòng 5',
    course: String(courseId),
    teacher: String(teacherId),
    campus: String(campusId),
    room: String(roomId),
    startDate: '2026-12-28',
    maxStudents: 35,
    department: '',
    batch: '',
    schedule: [{ day: 1, startTime: '08:00', endTime: '10:00' }],
  });

  assert.equal(sanitized.code, 'QA5-CLS01');
  assert.equal(sanitized.advisor, String(teacherId));
  assert.equal(sanitized.teacher, String(teacherId));
  assert.equal(sanitized.capacity, 35);
  assert.equal('department' in sanitized, false);
  assert.equal('batch' in sanitized, false);

  const doc = new ClassModel(sanitized);
  assert.equal(doc.validateSync(), undefined, 'ClassSchema must validate full UI class payload');
  assert.equal(doc.code, 'QA5-CLS01');
  assert.equal(String(doc.teacher), String(teacherId));
  assert.equal(String(doc.advisor), String(teacherId));
  assert.equal(String(doc.campus), String(campusId));
  assert.equal(String(doc.room), String(roomId));
  assert.equal(doc.capacity, 35);
  assert.equal(doc.schedule.length, 1);
  assert.equal(ClassModel.schema.path('room').options.ref, 'ExamRoom');

  // Verify Classes.tsx exposes required class-code input & double-submit guard
  const classesUi = readSource('src/pages/Classes.tsx');
  assert.match(classesUi, /id="class-code"/);
  assert.match(classesUi, /savingRef\s*=\s*useRef<boolean>\(false\)/);
  assert.match(classesUi, /type="submit"[\s\S]{0,120}disabled=\{saving\}/);
});

// ============================================================================
// BUG-R5-02: /api/schedules endpoint returns 400/404/200 and cleans up on class delete
// ============================================================================
test('BUG-R5-02: scheduleController handles invalid ID (400), missing class (404), stored/computed schedules (200), and deleteClass cleans schedules', async () => {
  const origClassFindById = ClassModel.findById;
  const origClassDelete = ClassModel.findByIdAndDelete;
  const origScheduleFind = ScheduleModel.find;
  const origScheduleUpsert = ScheduleModel.findOneAndUpdate;
  const origScheduleDeleteMany = ScheduleModel.deleteMany;

  const validClassId = '507f1f77bcf86cd799439951';
  const missingClassId = '507f1f77bcf86cd799439952';

  try {
    // 1. Invalid ObjectId -> 400
    {
      const res = createMockRes();
      await scheduleController.getSchedulesByClass({ params: { classId: 'not-an-id' } }, res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.code, 'INVALID_CLASS_ID');
    }

    // 2. Missing class -> 404
    {
      ClassModel.findById = () => ({
        populate: () => ({
          populate: () => ({
            lean: async () => null,
          }),
        }),
      });
      const res = createMockRes();
      await scheduleController.getSchedulesByClass({ params: { classId: missingClassId } }, res);
      assert.equal(res.statusCode, 404);
      assert.equal(res.body.code, 'CLASS_NOT_FOUND');
    }

    // 3. Valid class with empty stored Schedule falls back cleanly to computed weekly schedule (200)
    {
      ClassModel.findById = () => ({
        populate: () => ({
          populate: () => ({
            lean: async () => ({
              _id: validClassId,
              name: 'Lớp CNTT 5',
              startDate: new Date('2026-12-28T00:00:00Z'),
              course: { name: 'Kỹ thuật lập trình', credits: 2 },
              room: { name: 'Phòng Lab 01', code: 'LAB01' },
              schedule: [{ day: 1, startTime: '08:00', endTime: '10:00' }],
            }),
          }),
        }),
      });
      ScheduleModel.find = () => ({
        sort: () => ({
          lean: async () => [],
        }),
      });
      const res = createMockRes();
      await scheduleController.getSchedulesByClass({ params: { classId: validClassId } }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(Array.isArray(res.body.data), true);
      assert.equal(res.body.data.length, 10, '2 credits * 5 sessions = 10 computed sessions');
      assert.equal(res.body.data[0].room, 'Phòng Lab 01');
    }

    // 4. POST /api/schedules upserts session cleanly (200)
    {
      ScheduleModel.findOneAndUpdate = async (_filter, update) => ({
        _id: '507f1f77bcf86cd799439959',
        ...update.$set,
      });
      const res = createMockRes();
      await scheduleController.createSchedule(
        {
          body: {
            class: validClassId,
            sessionNumber: 1,
            title: 'Buổi 1: Nhập môn',
            startTime: '2026-12-28T08:00:00Z',
            endTime: '2026-12-28T10:00:00Z',
            room: 'LAB01',
          },
        },
        res
      );
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.sessionNumber, 1);
    }

    // 5. classService.deleteClass cascades Schedule.deleteMany({ class: id })
    {
      let deletedScheduleFilter = null;
      ClassModel.findByIdAndDelete = async (id) => ({ _id: id });
      ScheduleModel.deleteMany = async (filter) => {
        deletedScheduleFilter = filter;
        return { deletedCount: 2 };
      };
      const deleted = await classService.deleteClass(validClassId);
      assert.ok(deleted);
      assert.deepEqual(deletedScheduleFilter, { class: validClassId });
    }

    // 6. Route mounted at /schedules in server/routes/index.js
    const routesIdx = readSource('server/routes/index.js');
    assert.match(routesIdx, /router\.use\(\s*['"]\/schedules['"]\s*,\s*scheduleRoutes\s*\)/);
  } finally {
    ClassModel.findById = origClassFindById;
    ClassModel.findByIdAndDelete = origClassDelete;
    ScheduleModel.find = origScheduleFind;
    ScheduleModel.findOneAndUpdate = origScheduleUpsert;
    ScheduleModel.deleteMany = origScheduleDeleteMany;
  }
});

// ============================================================================
// BUG-R5-03, BUG-R5-04, BUG-R5-05, BUG-R5-06: Frontend A11y & UX Regression Checks
// ============================================================================
test('BUG-R5-03..06: Heading order, TakeExam <main> landmark, ExamTimelinePage <Modal>, and Classes immediate capacity refresh', () => {
  // BUG-R5-03: ResourceTimelineView uses <h3> (no <h4> skip under <h2>)
  const timelineViewSrc = readSource('src/pages/exam/ResourceTimelineView.tsx');
  assert.doesNotMatch(timelineViewSrc, /<h4\b/);
  assert.match(timelineViewSrc, /<h3[^>]*>\{room\.code\}<\/h3>/);

  // BUG-R5-04: TakeExam renders semantic <main> landmark across all 3 exam workspace modes
  const takeExamSrc = readSource('src/pages/exam/TakeExam.tsx');
  const mainOpenCount = (takeExamSrc.match(/<main\b/g) || []).length;
  const mainCloseCount = (takeExamSrc.match(/<\/main>/g) || []).length;
  assert.equal(mainOpenCount, 3, 'Expected <main> in SPLIT_FILE, isClassroomLayout, and QUIZ_CARDS');
  assert.equal(mainCloseCount, 3, 'Expected matching </main> closing tags');

  // BUG-R5-05: ExamTimelinePage event detail uses standard <Modal> instead of raw fixed inset-0 overlay
  const timelinePageSrc = readSource('src/pages/exam/ExamTimelinePage.tsx');
  assert.match(timelinePageSrc, /import\s+\{\s*Modal\s*\}\s+from\s+['"]\.\.\/\.\.\/components\/Modal['"]/);
  assert.match(timelinePageSrc, /<Modal[\s\S]{0,160}isOpen=\{Boolean\(selectedEventDetail\)\}/);
  assert.doesNotMatch(timelinePageSrc, /fixed inset-0/);

  // BUG-R5-06: Classes.tsx calls fetchData(true) immediately after adding and removing a student
  const classesUi = readSource('src/pages/Classes.tsx');
  const silentRefreshMatches = classesUi.match(/fetchData\(true\)/g) || [];
  assert.ok(silentRefreshMatches.length >= 3, 'Classes.tsx must refresh class counts silently on save, addStudent, and removeStudent');
});
