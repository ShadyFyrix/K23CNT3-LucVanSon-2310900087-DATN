import { RoomReminder } from './pages/exam/RoomReminder';
import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Toaster } from 'react-hot-toast';

// Eager load Login for instantaneous first-paint
import Login from './pages/Login';

// Dynamic Lazy Loading (Code-splitting cho Production)
const Dashboard = lazy(() => import('./pages/Dashboard'));

// ExamGuard AI Modules
const TakeExam = lazy(() => import('./pages/exam/TakeExam'));
const GradingReview = lazy(() => import('./pages/exam/GradingReview'));
const ExamResult = lazy(() => import('./pages/exam/ExamResult'));
const LiveProctor = lazy(() => import('./pages/exam/LiveProctor'));
const ExamSessions = lazy(() => import('./pages/exam/ExamSessions'));
const ExamPapers = lazy(() => import('./pages/exam/ExamPapers'));
const QuizArenaHost = lazy(() => import('./pages/exam/QuizArenaHost'));
const QuizArenaPlayer = lazy(() => import('./pages/exam/QuizArenaPlayer'));
const ExamTimelinePage = lazy(() => import('./pages/exam/ExamTimelinePage'));
const ConsolidatedReportsPage = lazy(() => import('./pages/exam/ConsolidatedReportsPage'));
const VerifyReportPage = lazy(() => import('./pages/VerifyReportPage'));

// Academic & System Modules
const Students = lazy(() => import('./pages/Students'));
const Teachers = lazy(() => import('./pages/Teachers'));
const StudentPortalPage = lazy(() => import('./pages/student/StudentPortalPage'));
const TeacherPortalPage = lazy(() => import('./pages/teacher/TeacherPortalPage'));
const Classes = lazy(() => import('./pages/Classes'));
const Courses = lazy(() => import('./pages/Courses'));
const Campuses = lazy(() => import('./pages/Campuses'));
const Users = lazy(() => import('./pages/Users'));
const FaceKyc = lazy(() => import('./pages/FaceKyc'));
const Permissions = lazy(() => import('./pages/Permissions'));
const Settings = lazy(() => import('./pages/Settings'));
const Newsfeed = lazy(() => import('./pages/Newsfeed'));

function PageLoadingFallback() {
  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex flex-col items-center justify-center p-6 font-sans">
      <div className="flex flex-col items-center gap-3">
        <img
          src="/logo.png"
          alt="ExamGuard AI"
          className="w-12 h-12 object-contain drop-shadow-md"
        />
        <Loader2 className="w-5 h-5 animate-spin text-[var(--color-accent)]" aria-hidden="true" />
        <span className="text-xs font-medium text-[var(--color-muted)]">
          Đang khởi tạo phân hệ…
        </span>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <AuthProvider>
          <Toaster
            position="top-center"
            gutter={8}
            containerStyle={{ zIndex: 99999, top: 64 }}
            toastOptions={{
              duration: 3200,
              style: {
                background: 'var(--color-paper-2)',
                color: 'var(--color-ink)',
                border: '1px solid var(--color-rule)',
                borderLeft: '3px solid var(--color-accent)',
                borderRadius: '0.625rem',
                fontSize: '0.8125rem',
                fontWeight: 500,
                lineHeight: 1.4,
                padding: '9px 13px',
                maxWidth: '360px',
                boxShadow: '0 8px 24px -6px rgba(15, 23, 42, 0.22)',
              },
              success: {
                iconTheme: {
                  primary: '#15803d',
                  secondary: '#ffffff',
                },
              },
              error: {
                duration: 4500,
                iconTheme: {
                  primary: '#b91c1c',
                  secondary: '#ffffff',
                },
              },
            }}
          />
          <ErrorBoundary>
            <Router>
              <RoomReminder />
              <Suspense fallback={<PageLoadingFallback />}>
                <Routes>
                  <Route path="/login" element={<Login />} />
                  <Route path="/verify-report/:qrToken" element={<VerifyReportPage />} />

                  {/* Workspace Thí sinh Làm bài Thi — Toàn màn hình & SEB Lockdown */}
                  <Route path="/exam/take" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />
                  <Route path="/take-exam/:sessionStudentId" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />
                  <Route path="/take-exam" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />
                  <Route path="/exam-lobby/:sessionStudentId" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />
                  <Route path="/exam-lobby" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />

                  {/* Tra cứu Kết quả & Đối chiếu Đáp án */}
                  <Route path="/exam/result" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />
                  <Route path="/exam-result/:sessionStudentId" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />
                  <Route path="/exam-result" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />

                  {/* Đấu trường Quiz Gamification — Host & Player (hỗ trợ cả sinh viên đăng nhập & khách PIN) */}
                  <Route path="/quiz-arena/host/:sessionId" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><QuizArenaHost /></ProtectedRoute>} />
                  <Route path="/quiz-arena/play/:sessionId" element={<QuizArenaPlayer />} />
                  <Route path="/quiz-arena/play" element={<QuizArenaPlayer />} />

                  <Route
                    path="/*"
                    element={
                      <ProtectedRoute>
                        <Layout>
                          <Routes>
                            <Route path="/" element={<Dashboard />} />

                            {/* Khảo thí & Giám sát ExamGuard AI */}
                            <Route path="/exam-sessions" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><ExamSessions /></ProtectedRoute>} />
                            <Route path="/exam-papers" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'academic', 'lecturer']} requiredPermission={['papers.view', 'papers.manage']} matchMode="any"><ExamPapers /></ProtectedRoute>} />
                            <Route path="/live-proctor/:sessionId" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><LiveProctor /></ProtectedRoute>} />
                            <Route path="/live-proctor" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><LiveProctor /></ProtectedRoute>} />
                            <Route path="/grading-review/:sessionId" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'academic', 'lecturer']}><GradingReview /></ProtectedRoute>} />
                            <Route path="/grading-review" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'academic', 'lecturer']}><GradingReview /></ProtectedRoute>} />
                            <Route path="/exam-timeline/:sessionId" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer', 'inspector', 'thanh_tra']}><ExamTimelinePage /></ProtectedRoute>} />
                            <Route path="/exam-timeline" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer', 'inspector', 'thanh_tra']}><ExamTimelinePage /></ProtectedRoute>} />
                            <Route path="/consolidated-reports" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'academic', 'giao_vu', 'academic_staff']}><ConsolidatedReportsPage /></ProtectedRoute>} />

                            {/* Cổng Cá nhân Chuyên biệt Sinh viên & Giảng viên */}
                            <Route path="/student" element={<StudentPortalPage />} />
                            <Route path="/student-portal" element={<StudentPortalPage />} />
                            <Route path="/teacher" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><TeacherPortalPage /></ProtectedRoute>} />
                            <Route path="/teacher-portal" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><TeacherPortalPage /></ProtectedRoute>} />
                            <Route path="/lecturer" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><TeacherPortalPage /></ProtectedRoute>} />
                            <Route path="/lecturer-portal" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'proctor', 'academic', 'lecturer']}><TeacherPortalPage /></ProtectedRoute>} />

                            {/* Quản lý Đào tạo theo Phân cấp */}
                            <Route path="/students" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'academic', 'lecturer']}><Students /></ProtectedRoute>} />
                            <Route path="/teachers" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'academic']}><Teachers /></ProtectedRoute>} />
                            <Route path="/classes" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'academic', 'lecturer']}><Classes /></ProtectedRoute>} />
                            <Route path="/courses" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'teacher', 'academic', 'lecturer']}><Courses /></ProtectedRoute>} />
                            <Route path="/campuses" element={<ProtectedRoute allowedRoles={['admin', 'superadmin', 'academic']}><Campuses /></ProtectedRoute>} />

                            {/* Hệ thống & Phân quyền */}
                            <Route path="/users" element={<ProtectedRoute allowedRoles={['admin', 'superadmin']} requiredPermission="users.manage"><Users /></ProtectedRoute>} />
                            <Route path="/face-kyc" element={<FaceKyc />} />
                            <Route path="/permissions" element={<ProtectedRoute allowedRoles={['admin', 'superadmin']} requiredPermission="permissions.manage"><Permissions /></ProtectedRoute>} />
                            <Route path="/settings" element={<ProtectedRoute allowedRoles={['admin', 'superadmin']} requiredPermission="settings.edit"><Settings /></ProtectedRoute>} />
                            <Route path="/newsfeed" element={<Newsfeed />} />

                            {/* Fallback */}
                            <Route path="*" element={<Navigate to="/" replace />} />
                          </Routes>
                        </Layout>
                      </ProtectedRoute>
                    }
                  />
                </Routes>
              </Suspense>
            </Router>
          </ErrorBoundary>
        </AuthProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}
