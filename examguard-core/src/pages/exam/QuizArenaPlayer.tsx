import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { toast } from 'react-hot-toast';
import {
  Trophy,
  Clock,
  Heart,
  Flame,
  CheckCircle2,
  XCircle,
  Zap,
  Volume2,
  VolumeX,
  ArrowLeft,
  Info,
  Award
} from 'lucide-react';
import { useQuizSound } from './hooks/useQuizSound';
import { useAuth } from '../../context/AuthContext';
import { useAuthStore } from '../../store/useAuthStore';
import { apiClient } from '../../api/apiClient';

interface Question {
  stt: number;
  type?: string;
  content: string;
  options: string[];
  blankTemplate?: string;
  blankCount?: number;
  blankAnswers?: string[];
  score: number;
  correctAnswer?: number;
  explanation?: string;
}

export default function QuizArenaPlayer() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  // Socket & State
  const socketRef = useRef<Socket | null>(null);
  const [status, setStatus] = useState<'LOBBY' | 'QUESTION_ACTIVE' | 'QUESTION_REVEALED' | 'FINISHED'>('LOBBY');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [totalQ, setTotalQ] = useState(0);
  const [timeRemaining, setTimeRemaining] = useState(30);
  const [currentQuestion, setCurrentQuestion] = useState<Question | null>(null);

  // Student Personal Gameplay Stats
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [hearts, setHearts] = useState(3);
  const [maxHearts, setMaxHearts] = useState(3);
  const [rank, setRank] = useState(1);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [isAnswered, setIsAnswered] = useState(false);
  const [answerFeedback, setAnswerFeedback] = useState<any>(null);
  const [isKnockedOut, setIsKnockedOut] = useState(false);
  const [eliminatedOptions, setEliminatedOptions] = useState<number[]>([]);
  const [used5050, setUsed5050] = useState(false);
  const [questionStartTime, setQuestionStartTime] = useState<number>(Date.now());
  const [isWrongFlash, setIsWrongFlash] = useState(false);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [pinInput, setPinInput] = useState(() => searchParams.get('pin') || '');
  const [guestNameInput, setGuestNameInput] = useState(() => searchParams.get('guestName') || '');
  const [fillAnswerInput, setFillAnswerInput] = useState('');
  const [joiningByPin, setJoiningByPin] = useState(false);
  const { playQuizSound } = useQuizSound(soundEnabled);

  const handleJoinByPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPin = pinInput.replace(/\D/g, '').trim();
    if (cleanedPin.length < 4) {
      toast.error('Vui lòng nhập mã PIN phòng đấu (6 chữ số)!');
      return;
    }
    try {
      setJoiningByPin(true);
      const res = await apiClient.get(`/quiz-arena/resolve-pin/${encodeURIComponent(cleanedPin)}`);
      const resolvedId = res.data?.data?.sessionId;
      if (res.data?.success && resolvedId) {
        toast.success(`Đã tìm thấy phòng đấu: ${res.data.data.title || cleanedPin}`);
        const qs = new URLSearchParams({ pin: cleanedPin });
        if (!user && guestNameInput.trim()) {
          qs.set('guestName', guestNameInput.trim().slice(0, 60));
        }
        navigate(`/quiz-arena/play/${resolvedId}?${qs.toString()}`);
      } else {
        toast.error(res.data?.message || 'Không tìm thấy phòng đấu với mã PIN này!');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Mã PIN không hợp lệ hoặc phòng đấu đã kết thúc!');
    } finally {
      setJoiningByPin(false);
    }
  };
  const playQuizSoundRef = useRef(playQuizSound);
  useEffect(() => {
    playQuizSoundRef.current = playQuizSound;
  }, [playQuizSound]);

  useEffect(() => {
    if (!sessionId) return;

    const token = useAuthStore.getState().accessToken;
    const socket = io({
      transports: ['websocket', 'polling'],
      withCredentials: true,
      auth: token ? { token } : undefined,
    });
    socketRef.current = socket;

    const u = user as any;
    const urlPin = searchParams.get('pin') || pinInput || '';
    const urlGuestName = searchParams.get('guestName') || guestNameInput || '';
    const fallbackCandidateCode =
      u?.studentCode ||
      u?.code ||
      (u?.email
        ? String(u.email).split('@')[0].toUpperCase()
        : (u?._id || u?.id ? `SV-${String(u?._id || u?.id).slice(-6).toUpperCase()}` : 'GUEST'));
    let persistentGuestId: string | undefined;
    if (!u?._id && !u?.id && typeof window !== 'undefined') {
      const storageKey = `eg_arena_guest_${sessionId}`;
      try {
        persistentGuestId = window.sessionStorage.getItem(storageKey) || undefined;
        if (!persistentGuestId) {
          persistentGuestId = `guest_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          window.sessionStorage.setItem(storageKey, persistentGuestId);
        }
      } catch (_) {}
    }
    socket.emit('arena:join', {
      sessionId,
      role: 'student',
      studentId: u?._id || u?.id || undefined,
      guestId: persistentGuestId,
      studentName: u?.fullName || u?.name || urlGuestName.trim() || 'Khách Quiz',
      candidateCode: fallbackCandidateCode,
      pin: urlPin.trim() || undefined
    });

    socket.on('arena:error', (errData) => {
      if (errData?.message) toast.error(errData.message);
    });

    socket.on('arena:sync_state', (data) => {
      setStatus(data.status);
      setCurrentIdx(data.currentQuestionIndex);
      setTotalQ(data.totalQuestions);
      setTimeRemaining(data.timeRemaining);
      if (data.rules?.maxHearts) {
        setMaxHearts(Math.max(1, Number(data.rules.maxHearts) || 3));
      }
      if (data.currentQuestion) setCurrentQuestion(data.currentQuestion);
      if (data.myStats) {
        setScore(data.myStats.score || 0);
        setStreak(data.myStats.streak || 0);
        setMaxStreak((prev) => Math.max(prev, data.myStats.maxStreak || data.myStats.streak || 0));
        setHearts(data.myStats.hearts !== undefined ? data.myStats.hearts : (data.rules?.maxHearts || 3));
        setRank(data.myStats.rank || 1);
        if (typeof data.myStats.isKnockedOut === 'boolean') {
          setIsKnockedOut(data.myStats.isKnockedOut);
        }
      }
    });

    socket.on('arena:state_changed', (data) => {
      setStatus(data.status);
      setCurrentIdx(data.currentQuestionIndex);
      setTotalQ(data.totalQuestions);
      setCurrentQuestion(data.currentQuestion);
      setTimeRemaining(data.timeRemaining);
      setSelectedOption(null);
      setFillAnswerInput('');
      setIsAnswered(false);
      setAnswerFeedback(null);
      setEliminatedOptions([]);
      setQuestionStartTime(Date.now());
      playQuizSoundRef.current('flag');
    });

    socket.on('arena:timer_tick', (data) => {
      setTimeRemaining(data.timeRemaining);
      if (data.timeRemaining <= 5 && data.timeRemaining > 0) {
        playQuizSoundRef.current('tick');
      }
    });

    socket.on('arena:time_added', (data) => {
      if (typeof data?.timeRemaining === 'number') {
        setTimeRemaining(data.timeRemaining);
      }
      if (data?.added) {
        toast.success(`Giảng viên vừa cộng thêm +${data.added} giây!`);
      }
    });

    socket.on('arena:pause_toggled', (data) => {
      toast(data?.isPaused ? 'Giảng viên đã tạm dừng đồng hồ.' : 'Đồng hồ đã tiếp tục chạy.');
    });

    socket.on('arena:answer_feedback', (fb) => {
      setAnswerFeedback(fb);
      setScore(fb.currentScore);
      setStreak(fb.currentStreak);
      setMaxStreak((prev) => Math.max(prev, fb.currentStreak || 0));
      setHearts(fb.heartsRemaining);
      setRank(fb.rank);
      setIsKnockedOut(fb.isKnockedOut);

      if (fb.isCorrect) {
        playQuizSoundRef.current('correct');
        if (fb.currentStreak >= 3) {
          setTimeout(() => playQuizSoundRef.current('streak'), 300);
        }
      } else {
        playQuizSoundRef.current('wrong');
        setIsWrongFlash(true);
        setTimeout(() => setIsWrongFlash(false), 500);
      }
    });

    socket.on('arena:question_timeup', (data) => {
      setStatus('QUESTION_REVEALED');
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
    });

    socket.on('arena:game_finished', () => {
      setStatus('FINISHED');
      playQuizSoundRef.current('fanfare');
    });

    socket.on('arena:powerup_50_50_result', (data) => {
      setEliminatedOptions(data.eliminated || []);
      toast.success('Đã loại bỏ 2 phương án sai!');
      playQuizSoundRef.current('select');
    });

    socket.on('arena:warned', (data) => {
      if (typeof data.hearts === 'number') setHearts(data.hearts);
      if (typeof data.isKnockedOut === 'boolean') setIsKnockedOut(data.isKnockedOut);
      toast.error(data.message || 'Bạn nhận cảnh báo từ Giảng viên');
    });

    socket.on('arena:kicked', (data) => {
      toast.error(`Bạn đã bị Giảng viên trục xuất khỏi trận đấu! Lý do: ${data.reason}`, { duration: 6000 });
      navigate(user ? '/student-portal' : '/quiz-arena/play');
    });

    return () => {
      socket.disconnect();
    };
  }, [sessionId, user, navigate]);

  // Submit Answer
  const handleSelectOption = (idx: number) => {
    if (isAnswered || status !== 'QUESTION_ACTIVE' || isKnockedOut) return;

    setSelectedOption(idx);
    setIsAnswered(true);
    playQuizSoundRef.current('select');

    const timeSpentMs = Date.now() - questionStartTime;
    const u = user as any;
    socketRef.current?.emit('arena:submit_answer', {
      sessionId,
      studentId: u?._id || u?.id || 'demo_student',
      questionIndex: currentIdx,
      selectedOption: idx,
      timeSpentMs
    });
  };

  // Submit Fill-in-Blank Answer
  const handleSubmitFillAnswer = (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnswered || status !== 'QUESTION_ACTIVE' || isKnockedOut) return;
    const trimmed = fillAnswerInput.trim();
    if (!trimmed) {
      toast.error('Vui lòng nhập đáp án trước khi gửi!');
      return;
    }

    setIsAnswered(true);
    playQuizSoundRef.current('select');
    const timeSpentMs = Date.now() - questionStartTime;
    const u = user as any;
    socketRef.current?.emit('arena:submit_answer', {
      sessionId,
      studentId: u?._id || u?.id || undefined,
      questionIndex: currentIdx,
      textAnswer: trimmed,
      timeSpentMs
    });
  };

  // Use 50:50 Power-up
  const handleUse5050 = () => {
    if (used5050 || isAnswered || status !== 'QUESTION_ACTIVE') return;
    setUsed5050(true);
    const u = user as any;
    socketRef.current?.emit('arena:use_powerup', {
      sessionId,
      studentId: u?._id || u?.id || 'demo_student',
      powerUpType: '50_50'
    });
  };

  const CARD_THEMES = [
    { bg: 'bg-rose-700 hover:bg-rose-600 border-rose-500 text-white', activeBg: 'ring-4 ring-rose-300 bg-rose-600 text-white', shape: '▲', label: 'A' },
    { bg: 'bg-blue-700 hover:bg-blue-600 border-blue-500 text-white', activeBg: 'ring-4 ring-blue-300 bg-blue-600 text-white', shape: '◆', label: 'B' },
    { bg: 'bg-amber-400 hover:bg-amber-300 border-amber-300 text-slate-950', activeBg: 'ring-4 ring-amber-200 bg-amber-300 text-slate-950', shape: '●', label: 'C' },
    { bg: 'bg-emerald-700 hover:bg-emerald-600 border-emerald-500 text-white', activeBg: 'ring-4 ring-emerald-300 bg-emerald-600 text-white', shape: '■', label: 'D' }
  ];

  return (
    <div className={`min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans transition-shadow ${isWrongFlash ? 'ring-2 ring-inset ring-rose-500/60' : ''}`}>
      {/* ── TOP HUD BAR ── */}
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur-md px-6 py-3 flex items-center justify-between sticky top-0 z-50 gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/student-portal')}
            aria-label="Quay lại cổng sinh viên"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="font-bold text-lg text-white flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-[var(--color-azure)]" /> Đấu trường trắc nghiệm
          </h1>
        </div>

        {/* Realtime Stats HUD */}
        <div className="flex items-center gap-4 flex-wrap">
          {/* Hearts remaining */}
          <div
            aria-label={`Còn ${hearts} trên ${maxHearts} tim`}
            className="flex items-center gap-1 bg-slate-800/80 px-3 py-1.5 rounded-full border border-slate-700"
          >
            {Array.from({ length: maxHearts }, (_, idx) => idx + 1).map(h => (
              <Heart
                key={h}
                className={`w-4 h-4 ${h <= hearts ? 'text-rose-500 fill-rose-500' : 'text-slate-600'}`}
              />
            ))}
          </div>

          {/* Streak Flame */}
          {streak >= 2 && (
            <div className="flex items-center gap-1 bg-rose-500/20 text-rose-300 px-3 py-1 rounded-full border border-rose-500/40 font-bold text-xs tabular-nums">
              <Flame className="w-4 h-4 fill-rose-500" /> {streak} Streak
            </div>
          )}

          {/* Current Rank */}
          <div className="flex items-center gap-1.5 bg-amber-500/15 border border-amber-500/30 text-amber-300 px-3 py-1 rounded-full text-xs font-bold tabular-nums">
            <Trophy className="w-3.5 h-3.5" /> Hạng #{rank}
          </div>

          {/* Score Counter */}
          <div className="font-mono tabular-nums font-black text-cyan-400 text-base">
            {score.toLocaleString()} <span className="text-xs text-slate-400">đ</span>
          </div>

          <button
            type="button"
            onClick={() => setSoundEnabled(!soundEnabled)}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
          >
            {soundEnabled ? <Volume2 className="w-4 h-4 text-cyan-400" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
          </button>
        </div>
      </header>

      {/* ── GAME CONTENT ── */}
      <main className="flex-1 p-4 md:p-8 flex flex-col justify-center max-w-4xl mx-auto w-full">
        {/* 0. PIN JOIN SCREEN WHEN /quiz-arena/play HAS NO :sessionId */}
        {!sessionId ? (
          <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 text-center py-12 px-6 flex flex-col items-center max-w-md mx-auto w-full shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-[var(--color-electric)]/15 border border-[var(--color-electric)]/40 flex items-center justify-center mb-5">
              <Zap className="w-8 h-8 text-[var(--color-azure)]" />
            </div>
            <h2 className="text-2xl font-black text-white mb-2">Tham Gia Đấu Trường Quiz</h2>
            <p className="text-slate-400 text-xs mb-6 leading-relaxed">
              Nhập mã PIN 6 chữ số hiển thị trên màn hình của Giảng viên để vào phòng đấu ngay lập tức.
            </p>
            <form onSubmit={handleJoinByPin} className="w-full space-y-4">
              {!user && (
                <input
                  type="text"
                  maxLength={60}
                  value={guestNameInput}
                  onChange={(e) => setGuestNameInput(e.target.value)}
                  placeholder="Tên hiển thị của bạn (VD: Nguyễn Văn A)"
                  aria-label="Tên hiển thị khách tham gia Quiz Arena"
                  className="w-full text-center text-sm font-semibold py-2.5 px-4 rounded-xl bg-slate-950 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                />
              )}
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Nhập mã PIN (VD: 482910)"
                aria-label="Mã PIN phòng đấu Quiz Arena"
                className="w-full text-center font-mono tracking-[0.35em] text-2xl font-black py-3.5 px-4 rounded-xl bg-slate-950 border border-slate-700 text-cyan-300 placeholder:text-slate-600 placeholder:tracking-normal placeholder:text-sm focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={joiningByPin || pinInput.length < 4}
                className="w-full py-3 rounded-xl eg-btn-gradient text-white font-black text-sm disabled:opacity-50 cursor-pointer"
              >
                {joiningByPin ? 'Đang tìm phòng đấu...' : 'Vào Phòng Đấu Ngay'}
              </button>
            </form>
          </div>
        ) : (
        <>
        {/* 1. LOBBY WAITING SCREEN */}
        {status === 'LOBBY' && (
          <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 text-center py-14 px-6 flex flex-col items-center">
            <div className="relative z-10 flex flex-col items-center">
              <div className="w-20 h-20 rounded-2xl bg-[var(--color-electric)]/15 border border-[var(--color-electric)]/40 flex items-center justify-center mb-6 shadow-xl shadow-[var(--accent-glow)]">
                <Trophy className="w-10 h-10 text-[var(--color-frosted-ice)]" />
              </div>
              <h2 className="text-3xl font-black text-white mb-3">Đã Vào Phòng Đấu!</h2>
              <p className="text-slate-300 text-sm max-w-sm mb-8">
                Chào bạn <strong className="text-white">{user?.fullName || 'Thí sinh'}</strong>! Hãy tập trung tinh thần, Giảng viên sẽ bấm bắt đầu trận đấu trong giây lát...
              </p>
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300 font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-400" /> Đang đồng bộ thời gian thực...
              </div>
            </div>
          </div>
        )}

        {/* 2. ACTIVE QUESTION SCREEN */}
        {status === 'QUESTION_ACTIVE' && (
          <div className="flex flex-col gap-6 flex-1 justify-center">
            {/* Top Question Info & Timer Bar */}
            <div className="flex items-center justify-between text-xs text-slate-400 font-bold uppercase tabular-nums">
              <span>CÂU HỎI {currentIdx + 1} / {totalQ}</span>
              <span className={`font-mono tabular-nums text-base font-black flex items-center gap-1 ${
                timeRemaining <= 5 ? 'text-rose-400' : 'text-cyan-400'
              }`}>
                <Clock className="w-4 h-4" /> {timeRemaining}s
              </span>
            </div>

            {/* Question Text */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 md:p-8 text-center shadow-xl">
              <h2 className="text-xl md:text-2xl font-bold text-white leading-relaxed">
                {currentQuestion?.content || 'Đang tải câu hỏi...'}
              </h2>
            </div>

            {/* Spectator Banner when knocked out */}
            {isKnockedOut && (
              <div
                role="status"
                className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs sm:text-sm font-bold text-center"
              >
                Bạn đã hết tim — Chế độ khán giả (chỉ theo dõi, không thể trả lời thêm)
              </div>
            )}

            {/* Power-up Button (only for active non-knocked-out multiple-choice questions) */}
            {!used5050 && !isKnockedOut && !isAnswered && currentQuestion?.type !== 'FILL_IN_BLANK' && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleUse5050}
                  className="px-4 py-1.5 rounded-full bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-300 text-xs font-bold transition flex items-center gap-1.5 shadow cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-indigo-400" /> Dùng Trợ Giúp [50:50]
                </button>
              </div>
            )}

            {/* Answer Area: FILL_IN_BLANK vs 4 Vibrant MCQ Cards */}
            {currentQuestion?.type === 'FILL_IN_BLANK' ? (
              <form
                onSubmit={handleSubmitFillAnswer}
                className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-xl"
              >
                {currentQuestion.blankTemplate && (
                  <p className="text-sm text-cyan-300 font-mono bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-2.5">
                    {currentQuestion.blankTemplate}
                  </p>
                )}
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    id="arena-fill-input"
                    type="text"
                    disabled={isAnswered || isKnockedOut}
                    value={fillAnswerInput}
                    onChange={(e) => setFillAnswerInput(e.target.value)}
                    placeholder={
                      (currentQuestion.blankCount || 1) > 1
                        ? `Nhập ${currentQuestion.blankCount} từ khóa cách nhau bởi dấu phẩy...`
                        : 'Nhập đáp án điền khuyết của bạn...'
                    }
                    aria-label="Nhập đáp án điền khuyết"
                    className="flex-1 px-4 py-3.5 rounded-xl bg-slate-950 border-2 border-slate-700 text-white text-base font-semibold placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={isAnswered || isKnockedOut || !fillAnswerInput.trim()}
                    className="px-6 py-3.5 rounded-xl eg-btn-gradient text-white font-black text-sm shadow-lg disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {isAnswered ? 'Đã gửi đáp án' : 'Gửi đáp án'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(currentQuestion?.options && currentQuestion.options.length > 0
                  ? currentQuestion.options
                  : ['A', 'B', 'C', 'D']).map((opt, idx) => {
                  const theme = CARD_THEMES[idx % CARD_THEMES.length];
                  const isSelected = selectedOption === idx;
                  const isEliminated = eliminatedOptions.includes(idx);

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={isAnswered || isEliminated || isKnockedOut}
                      onClick={() => handleSelectOption(idx)}
                      className={`p-6 rounded-2xl border-2 text-left font-bold text-lg md:text-xl transition-all transform active:scale-95 flex items-center gap-4 shadow-xl ${
                        isKnockedOut
                          ? 'opacity-40 cursor-not-allowed bg-slate-900 border-slate-800 text-slate-400'
                          : isEliminated
                          ? 'opacity-20 pointer-events-none bg-slate-900 border-slate-800 text-slate-500'
                          : isSelected
                          ? `${theme.activeBg} scale-[1.02] shadow-2xl cursor-pointer`
                          : `${theme.bg} cursor-pointer`
                      }`}
                    >
                      <span className="w-10 h-10 rounded-xl bg-black/20 flex items-center justify-center font-black text-xl shrink-0">
                        {theme.shape}
                      </span>
                      <span className="flex-1">{opt}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Answered State Notice */}
            {isAnswered && (
              <div className="text-center py-2 text-cyan-300 text-sm font-semibold">
                Đã ghi nhận câu trả lời! Đang chờ Giảng viên mở đáp án...
              </div>
            )}
          </div>
        )}

        {/* 3. REVEALED SCREEN (Feedback & Explanation) */}
        {status === 'QUESTION_REVEALED' && (
          <div className="flex flex-col items-center justify-center text-center py-6">
            {/* Feedback Icon & Message */}
            {answerFeedback?.isCorrect ? (
              <div className="flex flex-col items-center mb-6">
                <div className="w-20 h-20 rounded-full bg-emerald-500/20 text-emerald-400 border-2 border-emerald-400 flex items-center justify-center mb-3 shadow-lg transition-transform duration-300">
                  <CheckCircle2 className="w-12 h-12 stroke-[2.5]" />
                </div>
                <h2 className="text-3xl font-black text-emerald-400">CHÍNH XÁC!</h2>
                <span className="text-lg font-mono tabular-nums font-bold text-cyan-300 mt-1">
                  +{answerFeedback?.pointsEarned?.toLocaleString()} Điểm
                </span>
                {answerFeedback?.speedBonus > 0 && (
                  <span className="text-xs text-amber-300 inline-flex items-center gap-1 mt-1 tabular-nums">
                    <Zap className="w-3.5 h-3.5 inline" /> Thưởng tốc độ: +{answerFeedback.speedBonus} đ {answerFeedback.multiplier > 1 && `(Combo x${answerFeedback.multiplier})`}
                  </span>
                )}
              </div>
            ) : answerFeedback ? (
              <div className="flex flex-col items-center mb-6">
                <div className="w-20 h-20 rounded-full bg-rose-500/20 text-rose-400 border-2 border-rose-400 flex items-center justify-center mb-3 shadow-lg">
                  <XCircle className="w-12 h-12 stroke-[2.5]" />
                </div>
                <h2 className="text-3xl font-black text-rose-400">RẤT TIẾC! SAI RỒI</h2>
                <span className="text-xs text-slate-400 mt-1">Bị trừ 1 Trái tim và ngắt chuỗi Streak.</span>
              </div>
            ) : (
              <div className="flex flex-col items-center mb-6">
                <div className="w-20 h-20 rounded-full bg-amber-500/20 text-amber-400 border-2 border-amber-400 flex items-center justify-center mb-3 shadow-lg">
                  <Clock className="w-12 h-12 stroke-[2.2]" />
                </div>
                <h2 className="text-3xl font-black text-amber-400">HẾT GIỜ!</h2>
                <span className="text-xs text-slate-400 mt-1">Bạn chưa kịp chọn đáp án cho câu hỏi này.</span>
              </div>
            )}

            {/* Revealed Fill-in-Blank Correct Answers */}
            {currentQuestion?.type === 'FILL_IN_BLANK' && Array.isArray(currentQuestion.blankAnswers) && currentQuestion.blankAnswers.length > 0 && (
              <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl px-5 py-3 text-sm text-emerald-300 max-w-lg w-full mb-4">
                <span className="font-bold">Đáp án đúng: </span>
                <span className="font-mono font-black text-white">{currentQuestion.blankAnswers.join(' , ')}</span>
              </div>
            )}

            {/* Question Explanation */}
            {currentQuestion?.explanation && (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-left max-w-lg w-full mb-6 text-sm text-slate-300">
                <span className="font-bold text-amber-400 flex items-center gap-1 mb-1">
                  <Info className="w-3.5 h-3.5 inline mr-1" /> Giải thích chi tiết:
                </span>
                {currentQuestion.explanation}
              </div>
            )}

            <span className="text-xs text-slate-400">
              Chờ Giảng viên chuyển sang câu tiếp theo...
            </span>
          </div>
        )}

        {/* 4. FINISHED SCREEN */}
        {status === 'FINISHED' && (
          <div className="text-center py-8 flex flex-col items-center">
            <div className="w-20 h-20 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center mb-4">
              <Award className="w-10 h-10" />
            </div>
            <h2 className="text-3xl font-black text-white mb-2">Trận đấu đã kết thúc!</h2>
            <p className="text-slate-400 text-sm mb-6">Bạn đã hoàn thành phần thi hôm nay:</p>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-sm w-full mb-8 shadow-xl">
              <div className="text-xs text-slate-400 font-bold uppercase mb-1">Xếp hạng chung cuộc</div>
              <div className="text-4xl font-black text-amber-400 tabular-nums mb-4">Hạng #{rank}</div>
              <div className="text-xs text-slate-400 font-bold uppercase mb-1">Tổng điểm</div>
              <div className="text-2xl font-mono tabular-nums font-black text-cyan-300 mb-4">{score.toLocaleString()} đ</div>
              <div className="text-xs text-slate-400 tabular-nums">
                Chuỗi đúng dài nhất: <strong className="text-rose-400">{maxStreak} câu</strong>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate('/student-portal')}
              className="px-8 py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm transition cursor-pointer"
            >
              Về Cổng Sinh Viên
            </button>
          </div>
        )}
        </>
        )}
      </main>
    </div>
  );
}
