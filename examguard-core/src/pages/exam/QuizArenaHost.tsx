import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { apiClient } from '../../api/apiClient';
import { toast } from 'react-hot-toast';
import {
  Trophy,
  Award,
  Play,
  Pause,
  FastForward,
  Clock,
  Flame,
  Users,
  Settings,
  ArrowLeft,
  RefreshCw,
  ExternalLink,
  BookOpen,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  UserX,
  Check
} from 'lucide-react';
import { useQuizSound } from './hooks/useQuizSound';
import { Tabs as AceternityTabs } from '../../components/ui/tabs';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useAuthStore } from '../../store/useAuthStore';

interface Participant {
  studentId: string;
  name: string;
  candidateCode: string;
  score: number;
  streak: number;
  hearts: number;
  rank: number;
  isKnockedOut?: boolean;
}

interface Question {
  stt: number;
  type?: string;
  content: string;
  blankTemplate?: string;
  blankAnswers?: string[];
  options: string[];
  score: number;
  correctAnswer?: number;
  explanation?: string;
  imageUrl?: string;
}

const STATUS_LABELS: Record<'LOBBY' | 'QUESTION_ACTIVE' | 'QUESTION_REVEALED' | 'FINISHED', string> = {
  LOBBY: 'Sảnh chờ',
  QUESTION_ACTIVE: 'Đang trả lời',
  QUESTION_REVEALED: 'Mở đáp án',
  FINISHED: 'Đã kết thúc'
};

export default function QuizArenaHost() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  // Socket & State
  const socketRef = useRef<Socket | null>(null);
  const [arenaState, setArenaState] = useState<any>(null);
  const [status, setStatus] = useState<'LOBBY' | 'QUESTION_ACTIVE' | 'QUESTION_REVEALED' | 'FINISHED'>('LOBBY');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [totalQ, setTotalQ] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(30);
  const [isPaused, setIsPaused] = useState(false);
  const [pin, setPin] = useState('');
  const [currentQuestion, setCurrentQuestion] = useState<Question | null>(null);

  // Realtime Data
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [leaderboard, setLeaderboard] = useState<Participant[]>([]);
  const [distribution, setDistribution] = useState<{ [key: number]: number }>({ 0: 0, 1: 0, 2: 0, 3: 0 });
  const [answeredCount, setAnsweredCount] = useState(0);
  const [podium, setPodium] = useState<any>(null);

  // Settings & Modes
  const [viewMode, setViewMode] = useState<'PROJECTOR' | 'COCKPIT'>('COCKPIT');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedHotfixOption, setSelectedHotfixOption] = useState<number | null>(null);
  const [kickTarget, setKickTarget] = useState<Participant | null>(null);

  const { playQuizSound } = useQuizSound(soundEnabled);
  const playQuizSoundRef = useRef(playQuizSound);
  useEffect(() => {
    playQuizSoundRef.current = playQuizSound;
  }, [playQuizSound]);

  // Sync Escape key exiting fullscreen
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Load Initial REST Data
  useEffect(() => {
    if (!sessionId) return;

    apiClient.get(`/quiz-arena/state/${sessionId}`)
      .then(res => {
        if (res.data.success) {
          const d = res.data.data;
          setArenaState(d);
          setPin(d.quizPin);
          setStatus(d.arenaStatus);
          setCurrentIdx(d.currentQuestionIndex);
          setTotalQ(d.totalQuestions);
          if (d.topLeaderboard) setLeaderboard(d.topLeaderboard);
        }
      })
      .catch(err => {
        console.error('Lỗi tải trạng thái Arena:', err);
        toast.error('Không thể tải dữ liệu Đấu trường Quiz');
      });
  }, [sessionId]);

  // Connect Socket.IO
  useEffect(() => {
    if (!sessionId) return;

    const token = useAuthStore.getState().accessToken;
    const socket = io({
      transports: ['websocket', 'polling'],
      withCredentials: true,
      auth: token ? { token } : undefined,
    });
    socketRef.current = socket;

    socket.emit('arena:join', {
      sessionId,
      role: 'host',
    });

    socket.on('arena:sync_state', (data) => {
      setStatus(data.status);
      if (data.pin) setPin(data.pin);
      setCurrentIdx(data.currentQuestionIndex);
      setTotalQ(data.totalQuestions);
      setTimeRemaining(data.timeRemaining);
      setIsPaused(data.isPaused);
      if (data.currentQuestion) setCurrentQuestion(data.currentQuestion);
    });

    socket.on('arena:participant_joined', (data) => {
      setParticipants(data.participants);
      playQuizSoundRef.current('select');
    });

    socket.on('arena:participant_left', ({ studentId }) => {
      setParticipants((prev) => prev.filter((p) => p.studentId !== studentId));
    });

    socket.on('arena:state_changed', (data) => {
      setStatus(data.status);
      setCurrentIdx(data.currentQuestionIndex);
      setTotalQ(data.totalQuestions);
      setCurrentQuestion(data.currentQuestion);
      setTimeRemaining(data.timeRemaining);
      setDistribution({ 0: 0, 1: 0, 2: 0, 3: 0 });
      setAnsweredCount(0);
      playQuizSoundRef.current('flag');
    });

    socket.on('arena:distribution_update', (data) => {
      setDistribution(data.distribution);
      setAnsweredCount(data.totalAnswered);
    });

    socket.on('arena:leaderboard_update', (newLeaderboard) => {
      setLeaderboard(newLeaderboard);
    });

    socket.on('arena:timer_tick', (data) => {
      setTimeRemaining(data.timeRemaining);
      if (data.timeRemaining <= 5 && data.timeRemaining > 0) {
        playQuizSoundRef.current('tick');
      }
    });

    socket.on('arena:pause_toggled', (data) => {
      setIsPaused(data.isPaused);
      toast(data.isPaused ? 'Trận đấu đã tạm dừng' : 'Tiếp tục trận đấu');
    });

    socket.on('arena:time_added', (data) => {
      setTimeRemaining(data.timeRemaining);
      toast.success(`Đã cộng bù +${data.added}s cho cả lớp!`);
      playQuizSoundRef.current('flag');
    });

    socket.on('arena:question_timeup', (data) => {
      setStatus('QUESTION_REVEALED');
      setDistribution(data.distribution);
      if (data.leaderboard) {
        setLeaderboard(data.leaderboard);
      }
      setCurrentQuestion((prev) =>
        prev
          ? {
              ...prev,
              correctAnswer: data.correctAnswer,
              blankAnswers: Array.isArray(data.blankAnswers) ? data.blankAnswers : prev.blankAnswers,
              explanation: data.explanation
            }
          : prev
      );
      playQuizSoundRef.current('finish');
    });

    socket.on('arena:game_finished', (data) => {
      setStatus('FINISHED');
      setLeaderboard(data.leaderboard);
      setPodium(data.podium);
      playQuizSoundRef.current('fanfare');
    });

    return () => {
      socket.disconnect();
    };
  }, [sessionId]);

  // Host Actions
  const handleStartGame = () => {
    socketRef.current?.emit('arena:host_start', { sessionId });
  };

  const handleNextQuestion = () => {
    socketRef.current?.emit('arena:host_next', { sessionId });
  };

  const handleTogglePause = () => {
    socketRef.current?.emit('arena:host_toggle_pause', { sessionId });
  };

  const handleAddTime = (extraSec = 15) => {
    socketRef.current?.emit('arena:host_add_time', { sessionId, extraSeconds: extraSec });
  };

  const handleHotfixAnswer = (optionIdx: number) => {
    socketRef.current?.emit('arena:host_hotfix_answer', {
      sessionId,
      questionIndex: currentIdx,
      extraOptionIndex: optionIdx,
      validOptions: [currentQuestion?.correctAnswer, optionIdx].filter((v) => v !== undefined && v !== null)
    });
    toast.success(`Đã công nhận thêm phương án [${String.fromCharCode(65 + optionIdx)}] là đáp án hợp lệ!`);
    setSelectedHotfixOption(null);
  };

  const handleConfirmKick = () => {
    if (!kickTarget) return;
    socketRef.current?.emit('arena:host_moderate_student', {
      sessionId,
      studentId: kickTarget.studentId,
      action: 'KICK'
    });
    toast.error(`Đã trục xuất ${kickTarget.name} khỏi phòng đấu!`);
    setKickTarget(null);
  };

  const handleSyncOfficialGrades = async () => {
    try {
      const res = await apiClient.post(`/quiz-arena/sync-grades/${sessionId}`);
      if (res.data.success) {
        toast.success(res.data.message);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi đồng bộ điểm');
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setIsFullscreen(true);
    } else {
      if (document.exitFullscreen) document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  // Option colors for vibrant gamified feel
  const OPTION_THEMES = [
    { bg: 'bg-rose-500/15 border-rose-500/40 text-rose-300', bar: 'bg-rose-500', label: 'A' },
    { bg: 'bg-sky-500/15 border-sky-500/40 text-sky-300', bar: 'bg-sky-500', label: 'B' },
    { bg: 'bg-amber-500/15 border-amber-500/40 text-amber-300', bar: 'bg-amber-500', label: 'C' },
    { bg: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300', bar: 'bg-emerald-500', label: 'D' }
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* ── TOP NAVIGATION BAR ── */}
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur-md px-6 py-3.5 flex items-center justify-between sticky top-0 z-50 gap-3 flex-wrap">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => navigate('/exam-sessions')}
            aria-label="Quay lại danh sách ca thi"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
            title="Quay lại danh sách ca thi"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-xl font-bold text-white tracking-tight">
                Điều phối đấu trường
              </span>
              <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                {STATUS_LABELS[status]}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {arenaState?.title || 'Đấu trường trắc nghiệm'} • {arenaState?.subject || 'Môn học'}
            </p>
          </div>
        </div>

        {/* PIN Badge & View Switcher */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 rounded-xl bg-slate-900 border border-cyan-500/40 px-4 py-1.5">
            <span className="text-xs text-slate-400 uppercase tracking-wider font-semibold">Mã PIN:</span>
            <span className="text-xl font-mono font-black text-cyan-300 tracking-widest select-all">
              {pin || '------'}
            </span>
          </div>

          {/* Toggle Dual-Screen Mode */}
          <AceternityTabs
            showContent={false}
            value={viewMode}
            onValueChange={(val) => setViewMode(val as any)}
            tabs={[
              { title: 'Bảng Điều Khiển', value: 'COCKPIT', icon: <Settings className="w-3.5 h-3.5" /> },
              { title: 'Màn Hình Chiếu', value: 'PROJECTOR', icon: <ExternalLink className="w-3.5 h-3.5" /> },
            ]}
          />

          <button
            type="button"
            onClick={() => setSoundEnabled(!soundEnabled)}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
            title={soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
          >
            {soundEnabled ? <Volume2 className="w-5 h-5 text-cyan-400" /> : <VolumeX className="w-5 h-5 text-slate-400" />}
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
            title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
          >
            {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* ── MAIN CONTENT BASED ON STATUS ── */}
      <main className="flex-1 p-6 flex flex-col max-w-7xl mx-auto w-full">
        {/* 1. LOBBY STATUS */}
        {status === 'LOBBY' && (
          <div className="flex-1 flex flex-col items-center justify-center text-center">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-sm font-semibold mb-6">
              <Users className="w-4 h-4 text-cyan-400" /> Sảnh Chờ Đấu Trường Đang Mở
            </div>

            <h1 className="text-4xl md:text-5xl font-black mb-4 tracking-tight text-white">
              Sẵn sàng Khởi tranh Cuộc thi!
            </h1>
            <p className="text-slate-400 max-w-md mb-8 text-sm">
              Yêu cầu sinh viên truy cập cổng Quiz và nhập mã PIN dưới đây để cùng so tài:
            </p>

            {/* Giant PIN Banner */}
            <div className="bg-gradient-to-br from-slate-900 to-slate-950 border-2 border-cyan-500/40 rounded-2xl p-8 mb-10 shadow-2xl flex flex-col items-center">
              <span className="text-xs uppercase tracking-widest text-slate-400 font-bold mb-2">Mã phòng</span>
              <span className="text-6xl md:text-7xl font-mono font-black text-cyan-400 tracking-widest select-all">
                {pin || '------'}
              </span>
              <span className="text-xs text-slate-400 mt-3 flex items-center gap-1.5 tabular-nums">
                <Users className="w-4 h-4 text-emerald-400" /> Đã có {participants.length || arenaState?.participantsCount || 0} thí sinh vào phòng
              </span>
            </div>

            {/* Lobby Action Controls */}
            <div className="flex flex-wrap items-center justify-center gap-4">
              <button
                type="button"
                onClick={handleStartGame}
                className="px-8 py-4 rounded-2xl eg-btn-gradient text-white font-black text-lg shadow-xl shadow-[var(--accent-glow)] transition-all transform hover:-translate-y-0.5 active:translate-y-0 flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-6 h-6 fill-white" /> Bắt đầu trận đấu
              </button>
            </div>
          </div>
        )}

        {/* 2. QUESTION ACTIVE OR REVEALED STATUS */}
        {(status === 'QUESTION_ACTIVE' || status === 'QUESTION_REVEALED') && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1">
            {/* Left 2 Cols: Question & Distribution Bar Chart */}
            <div className="lg:col-span-2 flex flex-col gap-6">
              {/* Question Header & Timer */}
              <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 relative overflow-hidden">
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-wider tabular-nums">
                    CÂU {currentIdx + 1} TRÊN {totalQ}
                  </span>

                  {/* Circular Timer Display */}
                  <div className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full font-mono tabular-nums font-black text-lg border ${
                    timeRemaining <= 5
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                  }`}>
                    <Clock className="w-4 h-4" /> {timeRemaining}s
                  </div>
                </div>

                {/* Question Text */}
                <h2 className="text-xl md:text-2xl font-bold text-white leading-relaxed mb-4">
                  {currentQuestion?.content || 'Đang tải câu hỏi...'}
                </h2>

                {currentQuestion?.type === 'FILL_IN_BLANK' ? (
                  <div className="p-4 rounded-xl bg-slate-950/80 border border-cyan-500/30 space-y-2 mb-2">
                    {currentQuestion.blankTemplate && (
                      <p className="text-sm text-cyan-200 font-mono">{currentQuestion.blankTemplate}</p>
                    )}
                    {status === 'QUESTION_REVEALED' && Array.isArray(currentQuestion.blankAnswers) && currentQuestion.blankAnswers.length > 0 && (
                      <div className="pt-2 border-t border-slate-800 text-sm text-emerald-300 font-bold">
                        Đáp án chấp nhận: {currentQuestion.blankAnswers.join(' / ')}
                      </div>
                    )}
                  </div>
                ) : (
                /* 4 Interactive Answer Cards with Distribution */
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(currentQuestion?.options || ['Lựa chọn A', 'Lựa chọn B', 'Lựa chọn C', 'Lựa chọn D']).map((opt, idx) => {
                    const theme = OPTION_THEMES[idx % OPTION_THEMES.length];
                    const isCorrect = status === 'QUESTION_REVEALED' && currentQuestion?.correctAnswer === idx;
                    const count = distribution[idx] || 0;
                    const totalAnsweredNow = Math.max(1, answeredCount);
                    const pct = Math.round((count / totalAnsweredNow) * 100);

                    return (
                      <div
                        key={idx}
                        className={`p-4 rounded-xl border relative overflow-hidden transition-all flex flex-col justify-between min-h-[90px] ${
                          isCorrect
                            ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 ring-2 ring-emerald-400/50'
                            : theme.bg
                        }`}
                      >
                        {/* Distribution Progress Bar Fill */}
                        <div
                          className={`absolute left-0 bottom-0 top-0 opacity-15 pointer-events-none transition-all duration-500 ${theme.bar}`}
                          style={{ width: `${pct}%` }}
                        />

                        <div className="flex items-start justify-between relative z-10">
                          <span className="text-sm font-bold flex-1 pr-2">
                            <span className="inline-block w-6 h-6 rounded-md bg-slate-800 text-center leading-6 text-xs font-black mr-2">
                              {theme.label}
                            </span>
                            {opt}
                          </span>
                          {isCorrect && (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500 text-slate-950 font-black text-xs flex items-center gap-1 shadow">
                              <Check className="w-3.5 h-3.5 stroke-[3]" /> ĐÚNG
                            </span>
                          )}
                        </div>

                        {/* Answers Count Badge */}
                        <div className="flex items-center justify-between text-xs text-slate-400 mt-3 pt-2 border-t border-slate-800/60 relative z-10 tabular-nums">
                          <span>{count} sinh viên chọn</span>
                          <span className="font-mono font-bold">{pct}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                )}

                {/* Explanation Box (when revealed) */}
                {status === 'QUESTION_REVEALED' && currentQuestion?.explanation && (
                  <div className="mt-5 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-sm">
                    <span className="font-bold flex items-center gap-1.5 mb-1 text-amber-300">
                      <BookOpen className="w-4 h-4 shrink-0" />
                      <span>Lời giải thích sư phạm:</span>
                    </span>
                    {currentQuestion.explanation}
                  </div>
                )}
              </div>

              {/* Host Control Actions Bar (Visible in Cockpit Mode) */}
              {viewMode === 'COCKPIT' && (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-lg">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleTogglePause}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {isPaused ? <Play className="w-4 h-4 text-emerald-400" /> : <Pause className="w-4 h-4 text-amber-400" />}
                      {isPaused ? 'Tiếp tục' : 'Tạm dừng'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleAddTime(15)}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <Clock className="w-4 h-4 text-cyan-400" /> +15s Bù giờ
                    </button>

                    {/* Hotfix Option Dropdown (chỉ hiện với câu trắc nghiệm) */}
                    {currentQuestion?.type !== 'FILL_IN_BLANK' && (
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Công nhận thêm đáp án hợp lệ"
                          className="bg-slate-800 border border-slate-700 text-xs rounded-xl px-2.5 py-2 text-slate-200"
                          onChange={(e) => setSelectedHotfixOption(e.target.value === '' ? null : Number(e.target.value))}
                          value={selectedHotfixOption !== null ? selectedHotfixOption : ''}
                        >
                          <option value="">Công nhận thêm...</option>
                          <option value="0">Công nhận Đáp án A</option>
                          <option value="1">Công nhận Đáp án B</option>
                          <option value="2">Công nhận Đáp án C</option>
                          <option value="3">Công nhận Đáp án D</option>
                        </select>
                        {selectedHotfixOption !== null && (
                          <button
                            type="button"
                            onClick={() => handleHotfixAnswer(selectedHotfixOption)}
                            className="px-2.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition cursor-pointer"
                          >
                            Lưu
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {status === 'QUESTION_ACTIVE' && (
                      <button
                        type="button"
                        onClick={() => socketRef.current?.emit('arena:host_reveal', { sessionId })}
                        className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Check className="w-4 h-4" /> MỞ ĐÁP ÁN
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleNextQuestion}
                      className="px-6 py-2.5 rounded-xl eg-btn-gradient text-white font-black text-sm flex items-center gap-2 shadow-lg shadow-[var(--accent-glow)] transition transform hover:-translate-y-0.5 cursor-pointer"
                    >
                      CÂU TIẾP THEO <FastForward className="w-4 h-4 fill-white" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right 1 Col: Live Leaderboard Top 10 */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 flex flex-col h-full shadow-xl">
              <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-800">
                <span className="text-sm font-black flex items-center gap-2 text-amber-400">
                  <Trophy className="w-4 h-4 text-amber-400" /> Bảng xếp hạng Top 10
                </span>
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  {answeredCount}/{participants.length || arenaState?.participantsCount || 0} đã nộp
                </span>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
                {leaderboard.length === 0 ? (
                  <div className="text-center py-12 text-slate-400 text-xs">
                    Chưa có điểm số ghi nhận...
                  </div>
                ) : (
                  leaderboard.map((item, idx) => (
                    <div
                      key={item.studentId || idx}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-2 transition-all ${
                        idx === 0
                          ? 'bg-amber-500/10 border-amber-500/40 text-amber-200 shadow-sm'
                          : idx === 1
                          ? 'bg-slate-800/80 border-slate-600/50 text-slate-200'
                          : idx === 2
                          ? 'bg-amber-900/20 border-amber-700/30 text-amber-300'
                          : 'bg-slate-950/40 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`w-6 h-6 rounded-lg text-center leading-6 text-xs font-black shrink-0 ${
                          idx === 0 ? 'bg-amber-400 text-slate-950' :
                          idx === 1 ? 'bg-slate-300 text-slate-950' :
                          idx === 2 ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-400'
                        }`}>
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-xs truncate max-w-[130px]">{item.name}</div>
                          <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                            <span>{item.candidateCode}</span>
                            {item.streak >= 3 && (
                              <span className="text-rose-400 font-bold flex items-center gap-0.5 tabular-nums">
                                <Flame className="w-3 h-3 fill-rose-500" /> {item.streak}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <span className="font-mono tabular-nums font-black text-sm text-cyan-300">
                            {(item.score ?? 0).toLocaleString()}
                          </span>
                          <span className="block text-[11px] text-slate-400">điểm</span>
                        </div>

                        {viewMode === 'COCKPIT' && item.studentId && (
                          <button
                            type="button"
                            onClick={() => setKickTarget(item)}
                            aria-label={`Trục xuất ${item.name}`}
                            title="Trục xuất thí sinh"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 transition cursor-pointer shrink-0"
                          >
                            <UserX className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* 3. FINISHED ARENA PODIUM CEREMONY */}
        {status === 'FINISHED' && (
          <div className="flex-1 flex flex-col items-center justify-center py-6 text-center">
            <h1 className="text-4xl md:text-5xl font-black text-amber-300 mb-2 tracking-tight">
              Trận đấu kết thúc!
            </h1>
            <p className="text-slate-400 text-sm mb-10">Vinh danh các thí sinh xuất sắc nhất:</p>

            {/* 3-Tier Podium */}
            <div className="flex items-end justify-center gap-4 md:gap-8 mb-12 w-full max-w-2xl px-4">
              {/* Silver (Top 2) */}
              <div className="flex-1 flex flex-col items-center">
                <div className="w-14 h-14 rounded-2xl bg-slate-300 text-slate-950 flex items-center justify-center font-black shadow-lg mb-2">
                  <Award className="w-6 h-6" />
                </div>
                <span className="font-bold text-sm text-slate-200 truncate max-w-[120px]">
                  {podium?.top2?.name || 'Top 2'}
                </span>
                <span className="text-xs text-cyan-400 font-mono tabular-nums font-bold mb-3">
                  {(podium?.top2?.score ?? 0).toLocaleString()} đ
                </span>
                <div className="w-full h-32 bg-slate-800 rounded-t-2xl border-t border-slate-600 flex items-center justify-center font-black text-2xl text-slate-300">
                  #2
                </div>
              </div>

              {/* Gold (Top 1) */}
              <div className="flex-1 flex flex-col items-center -mt-6">
                <div className="w-16 h-16 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center font-black shadow-xl mb-2">
                  <Trophy className="w-8 h-8" />
                </div>
                <span title={podium?.top1?.name || 'Nhà Vô Địch'} className="font-black text-base text-amber-200 truncate max-w-[180px]">
                  {podium?.top1?.name || 'Nhà Vô Địch'}
                </span>
                <span className="text-xs text-amber-400 font-mono tabular-nums font-bold mb-3">
                  {(podium?.top1?.score ?? 0).toLocaleString()} đ
                </span>
                <div className="w-full h-44 bg-amber-600/30 rounded-t-2xl border border-amber-400/40 flex items-center justify-center font-black text-4xl text-amber-300 shadow-xl">
                  #1
                </div>
              </div>

              {/* Bronze (Top 3 — chỉ hiển thị khi có từ 3 thí sinh trở lên) */}
              {podium?.top3 && (
                <div className="flex-1 flex flex-col items-center">
                  <div className="w-14 h-14 rounded-2xl bg-amber-700 text-amber-100 flex items-center justify-center font-black shadow-lg mb-2">
                    <Award className="w-6 h-6" />
                  </div>
                  <span title={podium.top3.name} className="font-bold text-sm text-slate-200 truncate max-w-[160px]">
                    {podium.top3.name}
                  </span>
                  <span className="text-xs text-cyan-400 font-mono tabular-nums font-bold mb-3">
                    {(podium.top3.score ?? 0).toLocaleString()} đ
                  </span>
                  <div className="w-full h-24 bg-gradient-to-t from-amber-950 to-amber-900/60 rounded-t-2xl border-t border-amber-700 flex items-center justify-center font-black text-2xl text-amber-400">
                    #3
                  </div>
                </div>
              )}
            </div>

            {/* Sync Official Grades Buttons */}
            <div className="flex flex-wrap items-center justify-center gap-4">
              <button
                type="button"
                onClick={handleSyncOfficialGrades}
                className="px-6 py-3.5 rounded-xl eg-btn-gradient text-white font-bold text-sm flex items-center gap-2 shadow-lg shadow-[var(--accent-glow)] transition transform hover:-translate-y-0.5 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" /> Đồng bộ bảng điểm
              </button>
              <button
                type="button"
                onClick={() => navigate('/grading-review')}
                className="px-6 py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm transition cursor-pointer"
              >
                Rà soát &amp; chấm thi
              </button>
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        isOpen={!!kickTarget}
        onClose={() => setKickTarget(null)}
        onConfirm={handleConfirmKick}
        variant="danger"
        title="Trục xuất thí sinh"
        description={`Bạn có chắc muốn trục xuất thí sinh "${kickTarget?.name || ''}" (${kickTarget?.candidateCode || ''}) khỏi đấu trường?`}
        confirmLabel="Trục xuất"
        cancelLabel="Hủy"
      />
    </div>
  );
}
