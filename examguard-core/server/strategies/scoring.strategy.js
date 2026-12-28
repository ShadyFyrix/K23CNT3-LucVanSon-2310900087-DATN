const codeRunnerService = require('../services/codeRunner.service');

/**
 * =========================================================================
 * SCORING STRATEGY PATTERN (Tuân thủ Open/Closed Principle - OCP & SRP)
 * Hỗ trợ đầy đủ cả 8 dạng câu hỏi: MULTIPLE_CHOICE, IMAGE_MCQ,
 * AUDIO_LISTENING, FILL_IN_BLANK, GEOMETRY_CANVAS, CODE_DEBUG,
 * CODING_PROBLEM và ESSAY.
 * =========================================================================
 */

class BaseScoringStrategy {
  evaluate(question, studentChoice) {
    throw new Error('Phương thức evaluate() phải được triển khai bởi lớp con.');
  }
}

/**
 * 1. Trắc nghiệm nhiều lựa chọn (MULTIPLE_CHOICE, IMAGE_MCQ, AUDIO_LISTENING)
 */
class MultipleChoiceScoringStrategy extends BaseScoringStrategy {
  evaluate(question, studentChoice) {
    const score = Number(question.score) || 1;

    if (question.correctAnswer === 'ALL_CORRECT') {
      return { isCorrect: true, scoreEarned: score, status: 'CORRECT' };
    }

    if (
      studentChoice === undefined ||
      studentChoice === null ||
      studentChoice === '' ||
      (Array.isArray(studentChoice) && studentChoice.length === 0)
    ) {
      return { isCorrect: false, scoreEarned: 0, status: 'SKIPPED' };
    }

    // Hợp nhất đáp án chuẩn từ correctAnswers (mảng) hoặc correctAnswer
    let officialList = [];
    if (Array.isArray(question.correctAnswers) && question.correctAnswers.length > 0) {
      officialList = question.correctAnswers.map(Number).filter((n) => !Number.isNaN(n));
    } else if (Array.isArray(question.correctAnswer)) {
      officialList = question.correctAnswer.map(Number).filter((n) => !Number.isNaN(n));
    } else if (question.correctAnswer !== undefined && question.correctAnswer !== null) {
      const n = Number(question.correctAnswer);
      if (!Number.isNaN(n)) officialList = [n];
    }

    const sortedOfficial = [...new Set(officialList)].sort((a, b) => a - b);
    let isCorrect = false;
    let scoreEarned = 0;

    const studentArr = Array.isArray(studentChoice)
      ? [...new Set(studentChoice.map(Number).filter((n) => !Number.isNaN(n)))].sort((a, b) => a - b)
      : [Number(studentChoice)].filter((n) => !Number.isNaN(n));

    if (studentArr.length === 0) {
      return { isCorrect: false, scoreEarned: 0, status: 'SKIPPED' };
    }

    if (question.selectionMode === 'ALTERNATIVE') {
      isCorrect = studentArr.every((s) => sortedOfficial.includes(s));
      scoreEarned = isCorrect ? score : 0;
    } else if (sortedOfficial.length > 1 || question.selectionMode === 'MULTIPLE') {
      const exactMatch =
        sortedOfficial.length > 0 &&
        JSON.stringify(sortedOfficial) === JSON.stringify(studentArr);
      if (exactMatch) {
        isCorrect = true;
        scoreEarned = score;
      } else if (question.scoringMode === 'PARTIAL_NEGATIVE' && sortedOfficial.length > 0) {
        // Chuẩn khảo thí đại học: điểm = max(0, số đúng đã chọn - số sai đã chọn) / tổng số đáp án đúng * điểm câu
        const rightChosen = studentArr.filter((s) => sortedOfficial.includes(s)).length;
        const wrongChosen = studentArr.filter((s) => !sortedOfficial.includes(s)).length;
        const netRight = Math.max(0, rightChosen - wrongChosen);
        scoreEarned = Math.round((netRight / sortedOfficial.length) * score * 100) / 100;
        isCorrect = false;
        return {
          isCorrect,
          scoreEarned,
          status: 'WRONG',
          feedback: `Chọn đúng ${rightChosen}/${sortedOfficial.length}, sai ${wrongChosen} (điểm từng phần trừ lùi: ${scoreEarned}/${score}).`
        };
      } else if (question.scoringMode === 'PARTIAL_CREDIT' && sortedOfficial.length > 0) {
        const hasWrong = studentArr.some((s) => !sortedOfficial.includes(s));
        if (!hasWrong) {
          const matched = studentArr.filter((s) => sortedOfficial.includes(s)).length;
          scoreEarned = Math.round((matched / sortedOfficial.length) * score * 100) / 100;
          isCorrect = false;
        }
      }
    } else {
      isCorrect = sortedOfficial.length > 0 && studentArr.length === 1 && studentArr[0] === sortedOfficial[0];
      scoreEarned = isCorrect ? score : 0;
    }

    return {
      isCorrect,
      scoreEarned,
      status: isCorrect ? 'CORRECT' : 'WRONG'
    };
  }
}

/**
 * 2. Điền vào chỗ trống (FILL_IN_BLANK)
 */
class FillInBlankScoringStrategy extends BaseScoringStrategy {
  evaluate(question, studentChoice) {
    const score = Number(question.score) || 1;
    const rawInputs = Array.isArray(studentChoice)
      ? studentChoice
      : studentChoice && Array.isArray(studentChoice.blanks)
      ? studentChoice.blanks
      : typeof studentChoice === 'string'
      ? [studentChoice]
      : [];

    const cleanedInputs = rawInputs.map((v) => String(v ?? '').trim());
    if (cleanedInputs.length === 0 || cleanedInputs.every((v) => v === '')) {
      return { isCorrect: false, scoreEarned: 0, status: 'SKIPPED' };
    }

    const template = String(question.blankTemplate || '');
    const placeholderMatches = template.match(/\[blank_\d+\]/gi) || [];
    const expectedList = Array.isArray(question.blankAnswers)
      ? question.blankAnswers.map((a) => String(a || '').trim()).filter(Boolean)
      : [];

    if (expectedList.length === 0) {
      return { isCorrect: null, scoreEarned: 0, status: 'PENDING' };
    }

    const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const blankCount = Math.max(1, placeholderMatches.length || (cleanedInputs.length > 1 ? expectedList.length : 1));

    let matchedCount = 0;
    if (blankCount === 1) {
      // 1 chỗ trống: toàn bộ mảng blankAnswers (hoặc phân tách bởi "|") đều là từ đồng nghĩa hợp lệ
      const acceptedSynonyms = expectedList
        .flatMap((item) => item.split('|'))
        .map(norm)
        .filter(Boolean);
      const ans = norm(cleanedInputs[0]);
      if (acceptedSynonyms.includes(ans)) {
        matchedCount = 1;
      }
    } else {
      for (let i = 0; i < blankCount; i++) {
        const slotSpec = expectedList[i] || '';
        const slotSynonyms = slotSpec.split('|').map(norm).filter(Boolean);
        const ans = norm(cleanedInputs[i] || '');
        if (ans && slotSynonyms.includes(ans)) {
          matchedCount++;
        }
      }
    }

    const isAllCorrect = matchedCount === blankCount;
    const scoreEarned = Math.round((matchedCount / blankCount) * score * 100) / 100;

    return {
      isCorrect: isAllCorrect,
      scoreEarned,
      status: isAllCorrect ? 'CORRECT' : 'WRONG',
      feedback: `Khớp ${matchedCount}/${blankCount} chỗ trống.`
    };
  }
}

/**
 * 3. Hình học 2D (GEOMETRY_CANVAS): Hỗ trợ cả trắc nghiệm A-F lẫn nhập đáp số
 */
class GeometryScoringStrategy extends BaseScoringStrategy {
  constructor() {
    super();
    this.mcqStrategy = new MultipleChoiceScoringStrategy();
  }

  evaluate(question, studentChoice) {
    const score = Number(question.score) || 1;
    const validOptions = (question.options || []).filter((o) => String(o || '').trim() !== '');

    if (
      validOptions.length >= 2 &&
      (typeof studentChoice === 'number' ||
        Array.isArray(studentChoice) ||
        /^\d+$/.test(String(studentChoice ?? '').trim()))
    ) {
      return this.mcqStrategy.evaluate(question, studentChoice);
    }

    const ansStr = String(typeof studentChoice === 'object' ? (studentChoice?.answer || studentChoice?.text || '') : (studentChoice ?? '')).trim();
    if (!ansStr) {
      return { isCorrect: false, scoreEarned: 0, status: 'SKIPPED' };
    }

    const expected = String(question.geometryData?.expectedAnswer || '').trim();
    if (!expected) {
      return { isCorrect: null, scoreEarned: 0, status: 'PENDING' };
    }

    const normAns = ansStr.toLowerCase().replace(/\s+/g, '');
    const normExp = expected.toLowerCase().replace(/\s+/g, '');
    let isCorrect = normAns === normExp;

    if (!isCorrect) {
      const numAns = parseFloat(ansStr.replace(',', '.').replace(/[^0-9.-]/g, ''));
      const numExp = parseFloat(expected.replace(',', '.').replace(/[^0-9.-]/g, ''));
      if (!Number.isNaN(numAns) && !Number.isNaN(numExp)) {
        isCorrect = Math.abs(numAns - numExp) <= 0.05;
      }
    }

    return {
      isCorrect,
      scoreEarned: isCorrect ? score : 0,
      status: isCorrect ? 'CORRECT' : 'WRONG'
    };
  }
}

/**
 * 4. Sửa lỗi mã nguồn (CODE_DEBUG): Hỗ trợ chọn A-F hoặc so khớp mã nguồn đã sửa
 */
class CodeDebugScoringStrategy extends BaseScoringStrategy {
  constructor() {
    super();
    this.mcqStrategy = new MultipleChoiceScoringStrategy();
  }

  evaluate(question, studentChoice) {
    const score = Number(question.score) || 1;
    const validOptions = (question.options || []).filter((o) => String(o || '').trim() !== '');

    if (
      validOptions.length >= 2 &&
      (typeof studentChoice === 'number' ||
        Array.isArray(studentChoice) ||
        /^\d+$/.test(String(studentChoice ?? '').trim()))
    ) {
      return this.mcqStrategy.evaluate(question, studentChoice);
    }

    const studentCode = String(typeof studentChoice === 'object' ? (studentChoice?.code || studentChoice?.text || '') : (studentChoice ?? '')).trim();
    if (!studentCode) {
      return { isCorrect: false, scoreEarned: 0, status: 'SKIPPED' };
    }

    const fixedCode = String(question.fixedCode || '').trim();
    if (!fixedCode) {
      return { isCorrect: null, scoreEarned: 0, status: 'PENDING' };
    }

    const normalizeCode = (c) =>
      c
        .replace(/\/\/.*$/gm, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .trim();

    const isCorrect = normalizeCode(studentCode) === normalizeCode(fixedCode);
    return {
      isCorrect,
      scoreEarned: isCorrect ? score : 0,
      status: isCorrect ? 'CORRECT' : 'WRONG'
    };
  }
}

/**
 * 5. Tự luận (ESSAY)
 */
class EssayScoringStrategy extends BaseScoringStrategy {
  evaluate(question, studentChoice) {
    const text = typeof studentChoice === 'string' ? studentChoice : (studentChoice?.text || '');
    const hasFile = Boolean(
      studentChoice?.fileUrl ||
      studentChoice?.fileVal ||
      studentChoice?.storageName ||
      studentChoice?.sha256
    );
    const hasAnswer = text.trim().length > 0 || hasFile;

    return {
      isCorrect: null,
      scoreEarned: 0,
      status: hasAnswer ? 'PENDING' : 'SKIPPED'
    };
  }
}

/**
 * 6. Lập trình (CODING_PROBLEM & Test Cases tự động)
 */
class CodingProblemScoringStrategy extends BaseScoringStrategy {
  evaluate(question, studentChoice) {
    const code = typeof studentChoice === 'string' ? studentChoice : (studentChoice?.code || '');
    const hasCode = code.trim().length > 0;

    return {
      isCorrect: null,
      scoreEarned: 0,
      status: hasCode ? 'PENDING' : 'SKIPPED'
    };
  }

  async evaluateAsync(question, studentChoice) {
    const score = Number(question.score) || 1;
    const code = typeof studentChoice === 'string' ? studentChoice : (studentChoice?.code || '');
    if (!code.trim()) {
      return { isCorrect: false, scoreEarned: 0, status: 'SKIPPED' };
    }

    const testCases = Array.isArray(question.testCases) ? question.testCases : [];
    if (testCases.length === 0) {
      return { isCorrect: null, scoreEarned: 0, status: 'PENDING', feedback: 'Không có bộ kiểm thử để chấm tự động.' };
    }

    const runResult = await codeRunnerService.runCodeTests({
      code,
      language: question.codeLanguage || (question.languages && question.languages[0]) || 'cpp',
      testCases
    });

    if (runResult.compilerUnavailable || runResult.totalCount === 0) {
      return {
        isCorrect: null,
        scoreEarned: 0,
        status: 'PENDING',
        feedback: runResult.message || 'Chờ giảng viên chấm rà soát mã nguồn.'
      };
    }

    const scoreEarned = Math.round((runResult.passedCount / runResult.totalCount) * score * 100) / 100;
    return {
      isCorrect: runResult.allPassed,
      scoreEarned,
      status: runResult.allPassed ? 'CORRECT' : 'WRONG',
      feedback: `Vượt qua ${runResult.passedCount}/${runResult.totalCount} bộ kiểm thử.`
    };
  }
}

const mcqInstance = new MultipleChoiceScoringStrategy();

class ScoringStrategyFactory {
  static strategies = {
    MULTIPLE_CHOICE: mcqInstance,
    IMAGE_MCQ: mcqInstance,
    AUDIO_LISTENING: mcqInstance,
    FILL_IN_BLANK: new FillInBlankScoringStrategy(),
    GEOMETRY_CANVAS: new GeometryScoringStrategy(),
    CODE_DEBUG: new CodeDebugScoringStrategy(),
    ESSAY: new EssayScoringStrategy(),
    CODING_PROBLEM: new CodingProblemScoringStrategy()
  };

  static registerStrategy(type, strategyInstance) {
    if (!(strategyInstance instanceof BaseScoringStrategy)) {
      throw new Error('Chiến lược chấm điểm phải kế thừa từ BaseScoringStrategy');
    }
    this.strategies[type] = strategyInstance;
  }

  static getStrategy(type) {
    return this.strategies[type] || this.strategies.MULTIPLE_CHOICE;
  }
}

module.exports = {
  BaseScoringStrategy,
  MultipleChoiceScoringStrategy,
  FillInBlankScoringStrategy,
  GeometryScoringStrategy,
  CodeDebugScoringStrategy,
  EssayScoringStrategy,
  CodingProblemScoringStrategy,
  ScoringStrategyFactory
};
