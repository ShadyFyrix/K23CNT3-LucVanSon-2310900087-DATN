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
            position="top-right"
            containerStyle={{ zIndex: 99999 }}
            toastOptions={{
              duration: 4000,
              style: {
                background: 'var(--color-paper-2)',
                color: 'var(--color-ink)',
                border: '1px solid var(--color-rule)',
                borderRadius: '0.75rem',
                fontSize: '0.875rem',
                fontWeight: 500,
                padding: '12px 16px',
                boxShadow: 'inset 0 2px 0 0 var(--color-accent), var(--shadow-card)',
              },
              success: {
                iconTheme: {
                  primary: '#15803d',
                  secondary: '#ffffff',
                },
              },
              error: {
                duration: 5000,
                iconTheme: {
                  primary: '#b91c1c',
                  secondary: '#ffffff',
                },
              },
            }}
          />
          <ErrorBoundary>
            <Router>
              <Suspense fallback={<PageLoadingFallback />}>
                <Routes>
                  <Route path="/login" element={<Login />} />

                  {/* Workspace Thí sinh Làm bài Thi — Toàn màn hình & SEB Lockdown */}
                  <Route path="/exam/take" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />
                  <Route path="/take-exam/:sessionStudentId" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />
                  <Route path="/take-exam" element={<ProtectedRoute><TakeExam /></ProtectedRoute>} />

                  {/* Tra cứu Kết quả & Đối chiếu Đáp án */}
                  <Route path="/exam/result" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />
                  <Route path="/exam-result/:sessionStudentId" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />
                  <Route path="/exam-result" element={<ProtectedRoute><ExamResult /></ProtectedRoute>} />

                  {/* Đấu trường Quiz Gamification — Host & Player */}
                  <Route path="/quiz-arena/host/:sessionId" element={<ProtectedRoute><QuizArenaHost /></ProtectedRoute>} />
                  <Route path="/quiz-arena/play/:sessionId" element={<ProtectedRoute><QuizArenaPlayer /></ProtectedRoute>} />
                  <Route path="/quiz-arena/play" element={<ProtectedRoute><QuizArenaPlayer /></ProtectedRoute>} />

                  <Route
                    path="/*"
                    element={
                      <ProtectedRoute>
                        <Layout>
                          <Routes>
                            <Route path="/" element={<Dashboard />} />

                            {/* Khảo thí & Giám sát ExamGuard AI */}
                            <Route path="/exam-sessions" element={<ExamSessions />} />
                            <Route path="/exam-papers" element={<ExamPapers />} />
                            <Route path="/live-proctor/:sessionId" element={<LiveProctor />} />
                            <Route path="/live-proctor" element={<LiveProctor />} />
                            <Route path="/grading-review/:sessionId" element={<GradingReview />} />
                            <Route path="/grading-review" element={<GradingReview />} />

                            {/* Cổng Cá nhân Chuyên biệt Sinh viên & Giảng viên */}
                            <Route path="/student" element={<StudentPortalPage />} />
                            <Route path="/student-portal" element={<StudentPortalPage />} />
                            <Route path="/teacher" element={<TeacherPortalPage />} />
                            <Route path="/teacher-portal" element={<TeacherPortalPage />} />
                            <Route path="/lecturer" element={<TeacherPortalPage />} />
                            <Route path="/lecturer-portal" element={<TeacherPortalPage />} />

                            {/* Quản lý Đào tạo theo Phân cấp */}
                            <Route path="/students" element={<Students />} />
                            <Route path="/teachers" element={<Teachers />} />
                            <Route path="/classes" element={<Classes />} />
                            <Route path="/courses" element={<Courses />} />
                            <Route path="/campuses" element={<Campuses />} />

                            {/* Hệ thống & Phân quyền */}
                            <Route path="/users" element={<Users />} />
                            <Route path="/face-kyc" element={<FaceKyc />} />
                            <Route path="/permissions" element={<Permissions />} />
                            <Route path="/settings" element={<Settings />} />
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
