import React, { useMemo } from 'react';
import { Bookmark } from 'lucide-react';

interface QuestionItem {
  stt: number;
  _id: string;
  type: string;
  content: string;
  score: number;
}

interface NovageniusQuestionMatrixProps {
  questions: QuestionItem[];
  answers: Record<string, any>;
  flagged: Record<number, boolean>;
  currentIdx: number;
  onSelectQuestion: (index: number) => void;
  timeLeft?: number;
  totalDurationMinutes?: number;
  formatTime?: (seconds: number) => string;
}

function hasValidAnswer(val: any): boolean {
  if (val === undefined || val === null || val === '') return false;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    return Boolean(
      (typeof val.text === 'string' && val.text.trim().length > 0) ||
      val.fileUrl ||
      (typeof val.code === 'string' && val.code.trim().length > 0)
    );
  }
  return true;
}

export const NovageniusQuestionMatrix: React.FC<NovageniusQuestionMatrixProps> = ({
  questions,
  answers,
  flagged,
  currentIdx,
  onSelectQuestion,
}) => {
  const answeredCount = useMemo(() => {
    return questions.filter((q, idx) => {
      const val = answers[q._id] !== undefined ? answers[q._id] : answers[idx];
      return hasValidAnswer(val);
    }).length;
  }, [questions, answers]);

  const flaggedCount = useMemo(() => {
    return Object.values(flagged).filter(Boolean).length;
  }, [flagged]);

  const progressPercent = questions.length > 0
    ? Math.round((answeredCount / questions.length) * 100)
    : 0;

  const questionGroups = useMemo(() => {
    const chunkSize = 10;
    const parts: Array<{ title: string; subtitle: string; indices: number[] }> = [];
    const totalQuestions = questions.length;
    let partNum = 1;

    for (let i = 0; i < totalQuestions; i += chunkSize) {
      const end = Math.min(i + chunkSize, totalQuestions);
      const indices: number[] = [];
      for (let j = i; j < end; j++) {
        indices.push(j);
      }

      const partTitle = `Phần ${partNum}`;
      let partSubtitle = `Câu ${i + 1}–${end}`;
      if (partNum === 1) {
        partSubtitle = `Nhận biết (${i + 1}–${end})`;
      } else if (partNum === 2) {
        partSubtitle = `Vận dụng (${i + 1}–${end})`;
      } else {
        partSubtitle = `Nâng cao (${i + 1}–${end})`;
      }

      parts.push({
        title: partTitle,
        subtitle: partSubtitle,
        indices,
      });
      partNum++;
    }

    return parts;
  }, [questions]);

  return (
    <div className="rounded-lg border border-[var(--color-rule)] bg-[var(--color-paper)] p-3.5 space-y-3.5">
      {/* 1. PROGRESS SUMMARY */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[var(--color-ink-2)]">Tiến độ hoàn thành</span>
          <span className="font-mono tabular-nums font-bold text-[var(--color-ink)]">
            {answeredCount}/{questions.length}{' '}
            <span className="text-[var(--color-muted)] font-normal">({progressPercent}%)</span>
          </span>
        </div>

        <div className="h-1.5 w-full rounded-full overflow-hidden bg-[var(--color-paper-3)]">
          <div
            className="h-full rounded-full bg-[var(--color-accent)] transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* 2. COMPACT LEGEND */}
      <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)]">
        <div className="flex items-center space-x-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" />
          <span className="text-[var(--color-ink-2)] font-medium tabular-nums">Đã làm ({answeredCount})</span>
        </div>
        <div className="flex items-center space-x-1.5">
          <span className="w-2 h-2 rounded-full border border-[var(--color-rule-strong)]" />
          <span className="text-[var(--color-muted)] tabular-nums">Chưa ({questions.length - answeredCount})</span>
        </div>
        <div className="flex items-center space-x-1">
          <Bookmark className="w-3 h-3 text-amber-600 dark:text-amber-400 fill-amber-500" />
          <span className="text-amber-800 dark:text-amber-300 font-medium tabular-nums">Cờ ({flaggedCount})</span>
        </div>
      </div>

      {/* 3. QUESTION MATRIX GRID */}
      <div className="space-y-3.5 max-h-[calc(100vh-290px)] overflow-y-auto custom-scrollbar pr-0.5">
        {questionGroups.map((group, groupIdx) => (
          <div key={groupIdx} className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] pb-1 border-b border-[var(--color-rule)]">
              <span className="font-bold text-[var(--color-ink)]">{group.title}</span>
              <span className="text-[var(--color-muted)] font-mono tabular-nums">{group.subtitle}</span>
            </div>

            <div className="grid grid-cols-5 gap-1.5 pt-0.5">
              {group.indices.map(qIdx => {
                const q = questions[qIdx];
                const isCurrent = currentIdx === qIdx;
                const val = answers[q._id] !== undefined ? answers[q._id] : answers[qIdx];
                const isAnswered = hasValidAnswer(val);
                const isFlagged = Boolean(flagged[qIdx]);

                return (
                  <button
                    key={qIdx}
                    type="button"
                    onClick={() => onSelectQuestion(qIdx)}
                    aria-current={isCurrent ? 'step' : undefined}
                    aria-label={`Câu ${qIdx + 1}${isAnswered ? ', đã trả lời' : ', chưa trả lời'}${isFlagged ? ', đã gắn cờ xem lại' : ''}`}
                    className={`min-h-[36px] rounded-lg border text-xs font-mono tabular-nums font-semibold flex items-center justify-center relative transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-[var(--color-accent)] text-white border-[var(--color-accent)] font-bold'
                        : isAnswered
                        ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border-emerald-600/35 hover:border-emerald-600/60'
                        : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border-[var(--color-rule)] hover:border-[var(--color-rule-strong)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <span>{qIdx + 1}</span>

                    {isFlagged && (
                      <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-500" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
