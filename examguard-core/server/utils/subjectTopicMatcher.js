/**
 * =========================================================================
 * SUBJECT & TOPIC MATCHER (Kiểm duyệt độ khớp chủ đề đề thi với Học phần)
 * Đối chiếu siêu dữ liệu (Metadata) và mật độ từ khóa chuyên ngành của
 * bộ câu hỏi tải lên với học phần đang chọn để cảnh báo Lạc chủ đề / Sai môn.
 * =========================================================================
 */

function normalizeVi(str = '') {
  return String(str)
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SUBJECT_DOMAINS = [
  {
    id: 'programming_c_cpp',
    label: 'Lập trình C / C++ & Kỹ thuật lập trình',
    aliases: ['ky thuat lap trinh', 'lap trinh c', 'c/c++', 'nhap mon lap trinh', 'ktlt', 'int101', 'ngon ngu c'],
    keywords: [
      'con tro', 'pointer', 'malloc', 'calloc', 'realloc', 'sizeof', '#include', 'stdio.h', 'iostream',
      'printf', 'scanf', 'cin', 'cout', 'struct', 'typedef', 'ham de quy', 'vong lap', 'mang mot chieu',
      'xau ky tu', 'char*', 'int main', 'switch case', 'do while', 'truyen tham tri', 'truyen tham chieu'
    ]
  },
  {
    id: 'oop',
    label: 'Lập trình Hướng đối tượng (OOP)',
    aliases: ['huong doi tuong', 'oop', 'java', 'c#', 'lap trinh java'],
    keywords: [
      'ke thua', 'da hinh', 'dong goi', 'truu tuong', 'inheritance', 'polymorphism', 'encapsulation',
      'abstraction', 'constructor', 'destructor', 'override', 'overload', 'interface', 'abstract class',
      'lop cha', 'lop con', 'phuong thuc ao', 'virtual', 'extends', 'implements'
    ]
  },
  {
    id: 'dsa',
    label: 'Cấu trúc dữ liệu & Giải thuật',
    aliases: ['cau truc du lieu', 'giai thuat', 'ctdl', 'dsa', 'thuat toan'],
    keywords: [
      'quicksort', 'mergesort', 'heapsort', 'bubblesort', 'binary search', 'tim kiem nhi phan',
      'ngan xep', 'hang doi', 'stack', 'queue', 'linked list', 'danh sach lien ket', 'cay nhi phan',
      'binary tree', 'bst', 'do thi', 'bfs', 'dfs', 'dijkstra', 'do phuc tap', 'big-o', 'o(n log n)'
    ]
  },
  {
    id: 'ai_ml',
    label: 'Trí tuệ nhân tạo & Học máy (AI)',
    aliases: ['tri tue nhan tao', 'artificial intelligence', 'hoc may', 'machine learning', 'deep learning', 'ai'],
    keywords: [
      'tri tue nhan tao', 'hoc may', 'machine learning', 'deep learning', 'hoc sau', 'neural network',
      'mang no-ron', 'perceptron', 'backpropagation', 'gradient descent', 'overfitting', 'underfitting',
      'huan luyen', 'du lieu huan luyen', 'turing', 'alan turing', 'heuristic', 'minimax', 'alpha-beta',
      'xu ly ngon ngu tu nhien', 'nlp', 'thi giac may tinh', 'computer vision', 'reinforcement learning',
      'hoc tang cuong', 'supervised learning', 'hoc co giam sat', 'unsupervised', 'knn', 'svm', 'random forest',
      'chat gpt', 'llm', 'transformer', 'generative ai', 'singularity'
    ]
  },
  {
    id: 'database',
    label: 'Cơ sở dữ liệu & SQL',
    aliases: ['co so du lieu', 'csdl', 'sql', 'he quan tri', 'database', 'dbms'],
    keywords: [
      'select', 'insert into', 'update', 'delete from', 'primary key', 'foreign key', 'khoa chinh',
      'khoa ngoai', 'inner join', 'left join', 'group by', 'having', 'chuan hoa', '1nf', '2nf', '3nf',
      'bcnf', 'erd', 'thuc the lien ket', 'stored procedure', 'trigger', 'transaction', 'acid', 'sql'
    ]
  },
  {
    id: 'network_security',
    label: 'Mạng máy tính & An toàn thông tin',
    aliases: ['mang may tinh', 'an toan thong tin', 'bao mat', 'an ninh mang', 'security', 'network'],
    keywords: [
      'tcp/ip', 'udp', 'mo hinh osi', 'subnet', 'ip address', 'router', 'switch', 'firewall',
      'tuong lua', 'ma hoa', 'rsa', 'aes', 'sha', 'owasp', 'sql injection', 'xss', 'csrf',
      'dns', 'dhcp', 'http', 'https', 'ssl', 'tls', 'vpn', 'port 80', 'port 443'
    ]
  },
  {
    id: 'web_dev',
    label: 'Lập trình Web & Frontend/Backend',
    aliases: ['lap trinh web', 'phat trien web', 'web', 'javascript', 'react', 'node'],
    keywords: [
      'html', 'css', 'flexbox', 'grid layout', 'javascript', 'es6', 'dom', 'react', 'usestate',
      'useeffect', 'virtual dom', 'rest api', 'graphql', 'websocket', 'cookie', 'localstorage',
      'json', 'fetch', 'async/await', 'promise', 'cors'
    ]
  },
  {
    id: 'discrete_math',
    label: 'Toán rời rạc & Toán đại cương',
    aliases: ['toan roi rac', 'giai tich', 'dai so', 'xac suat thong ke', 'toan cao cap'],
    keywords: [
      'menh de', 'bang chan tri', 'tap hop', 'anh xa', 'do thi euler', 'hamilton', 'to hop',
      'chinh hop', 'hoan vi', 'xac suat', 'khai trien', 'ham bool', 'mach to hop', 'dao ham',
      'tich phan', 'ma tran', 'dinh thuc', 'logic vi tu'
    ]
  },
  {
    id: 'politics_philosophy',
    label: 'Triết học & Lý luận chính trị',
    aliases: ['triet hoc', 'mac - lenin', 'mac lenin', 'kinh te chinh tri', 'tu tuong ho chi minh', 'lich su dang', 'phap luat'],
    keywords: [
      'duy vat bien chung', 'duy vat lich su', 'chu nghia mac', 'lenin', 'gia tri thang du',
      'hinh thai kinh te', 'quan he san xuat', 'luc luong san xuat', 'giai cap', 'nha nuoc phap quyen',
      'dang cong san', 'cach mang thang tam', 'tu tuong ho chi minh', 'triet hoc', 'ton tai xa hoi',
      'y thuc xa hoi'
    ]
  },
  {
    id: 'english',
    label: 'Tiếng Anh & Ngoại ngữ',
    aliases: ['tieng anh', 'english', 'ngoai ngu', 'toeic', 'ielts'],
    keywords: [
      'choose the best answer', 'choose the word', 'underlined part', 'pronunciation', 'grammar',
      'vocabulary', 'reading comprehension', 'synonym', 'antonym', 'preposition', 'passive voice',
      'reported speech', 'conditional sentence', 'past simple', 'present perfect'
    ]
  },
  {
    id: 'economics',
    label: 'Kinh tế học & Quản trị / Kế toán',
    aliases: ['kinh te', 'ke toan', 'quan tri', 'tai chinh', 'marketing'],
    keywords: [
      'cung cau', 'lam phat', 'gdp', 'gnp', 'ngan hang trung uong', 'chinh sach tien te',
      'bang can doi ke toan', 'tai san ngan han', 'khau hao', 'no phai tra', 'doanh thu', 'chi phi bien'
    ]
  }
];

function detectDomainFromCourse(course) {
  if (!course) return null;
  const text = normalizeVi(`${course.courseCode || ''} ${course.name || ''} ${course.description || ''}`);
  let best = null;
  let bestScore = 0;

  for (const domain of SUBJECT_DOMAINS) {
    let score = 0;
    for (const alias of domain.aliases) {
      if (text.includes(alias)) score += 3;
    }
    for (const kw of domain.keywords) {
      if (text.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = domain;
    }
  }
  return bestScore > 0 ? best : null;
}

function analyzeSubjectTopicMatch({ parsed, selectedCourse, allCourses = [] }) {
  const emptyResult = {
    isMismatch: false,
    severity: 'NONE',
    detectedTopic: parsed?.metadata?.subject || null,
    selectedCourseName: selectedCourse?.name || null,
    suggestedCourse: null,
    confidence: 0,
    reason: ''
  };

  if (!parsed || !selectedCourse) return emptyResult;
  if (parsed.isScanOrImage && (!parsed.questions || parsed.questions.length === 0)) {
    return emptyResult;
  }

  const courseNorm = normalizeVi(`${selectedCourse.courseCode || ''} ${selectedCourse.name || ''}`);
  const selectedDomain = detectDomainFromCourse(selectedCourse);

  // 1. Kiểm tra tên môn học ghi trực tiếp trong header đề thi
  const metaSubjectRaw = parsed.metadata?.subject || '';
  const metaTitleRaw = parsed.metadata?.title || '';
  const metaSubjectNorm = normalizeVi(metaSubjectRaw);
  const metaTitleNorm = normalizeVi(metaTitleRaw);

  let metadataMismatch = false;
  let metaSuggestedCourse = null;

  if (metaSubjectNorm && metaSubjectNorm.length >= 3) {
    const courseWords = normalizeVi(selectedCourse.name)
      .split(' ')
      .filter((w) => w.length >= 2);
    const courseCodeNorm = normalizeVi(selectedCourse.courseCode || '');

    const matchesSelectedName =
      courseNorm.includes(metaSubjectNorm) ||
      metaSubjectNorm.includes(normalizeVi(selectedCourse.name)) ||
      (courseCodeNorm && metaSubjectNorm.includes(courseCodeNorm)) ||
      (courseWords.length >= 2 && courseWords.filter((w) => metaSubjectNorm.includes(w)).length >= Math.ceil(courseWords.length * 0.7));

    if (!matchesSelectedName) {
      metadataMismatch = true;
      metaSuggestedCourse =
        allCourses.find((c) => {
          const cn = normalizeVi(c.name);
          const cc = normalizeVi(c.courseCode || '');
          return cn.includes(metaSubjectNorm) || metaSubjectNorm.includes(cn) || (cc && metaSubjectNorm.includes(cc));
        }) || null;
    }
  }

  // 2. Phân tích mật độ từ khóa chuyên ngành từ nội dung câu hỏi + tiêu đề
  const sampleQuestions = (parsed.questions || [])
    .slice(0, 60)
    .map((q) => `${q.content || ''} ${(q.options || []).join(' ')}`)
    .join(' ');
  const fullNorm = normalizeVi(`${metaTitleRaw} ${metaSubjectRaw} ${sampleQuestions}`);

  const scores = [];
  for (const domain of SUBJECT_DOMAINS) {
    let score = 0;
    let uniqueMatches = 0;
    for (const alias of domain.aliases) {
      if (metaTitleNorm.includes(alias) || metaSubjectNorm.includes(alias)) {
        score += 5;
        uniqueMatches++;
      }
    }
    for (const kw of domain.keywords) {
      if (fullNorm.includes(kw)) {
        score += 2;
        uniqueMatches++;
      }
    }
    if (score > 0) {
      scores.push({ domain, score, uniqueMatches });
    }
  }
  scores.sort((a, b) => b.score - a.score);

  const top = scores[0] || null;
  const selectedScoreEntry = selectedDomain ? scores.find((s) => s.domain.id === selectedDomain.id) : null;
  const selectedDomainScore = selectedScoreEntry ? selectedScoreEntry.score : 0;

  let keywordMismatch = false;
  if (top && top.uniqueMatches >= 3 && top.score >= 6) {
    if (!selectedDomain) {
      // Học phần đang chọn không thuộc domain IT chuẩn (hoặc tên tùy biến): kiểm tra tên môn có trùng từ khóa domain không
      const hasSharedAlias = top.domain.aliases.some((a) => courseNorm.includes(a));
      if (!hasSharedAlias && top.score >= 8) {
        keywordMismatch = true;
      }
    } else if (top.domain.id !== selectedDomain.id) {
      const relatedProgGroup = new Set(['programming_c_cpp', 'oop', 'dsa']);
      const bothInProg = relatedProgGroup.has(top.domain.id) && relatedProgGroup.has(selectedDomain.id);
      const ratio = selectedDomainScore > 0 ? top.score / selectedDomainScore : top.score;
      if (bothInProg) {
        keywordMismatch = ratio >= 3.0 && selectedDomainScore <= 2;
      } else {
        keywordMismatch = ratio >= 1.8 || selectedDomainScore === 0;
      }
    }
  }

  if (!metadataMismatch && !keywordMismatch) {
    return {
      ...emptyResult,
      detectedTopic: metaSubjectRaw || top?.domain.label || null
    };
  }

  const detectedTopic = metaSubjectRaw || top?.domain?.label || 'Chủ đề khác';
  let suggestedCourse = metaSuggestedCourse;
  if (!suggestedCourse && top) {
    suggestedCourse =
      allCourses.find((c) => {
        if (String(c._id) === String(selectedCourse._id)) return false;
        const d = detectDomainFromCourse(c);
        return d && d.id === top.domain.id;
      }) || null;
  }

  const reason = metadataMismatch
    ? `Tệp đề thi ghi học phần "${metaSubjectRaw}", không khớp với học phần đang chọn "${selectedCourse.name}".`
    : `Nội dung các câu hỏi trong tệp mang đặc trưng chủ đề "${detectedTopic}" (${top?.uniqueMatches || 0} chỉ dấu chuyên ngành), có dấu hiệu lạc chủ đề so với học phần "${selectedCourse.name}".`;

  return {
    isMismatch: true,
    severity: 'WARNING',
    detectedTopic,
    selectedCourseName: selectedCourse.name,
    suggestedCourse: suggestedCourse
      ? {
          _id: suggestedCourse._id,
          name: suggestedCourse.name,
          courseCode: suggestedCourse.courseCode
        }
      : null,
    confidence: Math.min(99, Math.round(((top?.score || 8) / 20) * 100)),
    reason
  };
}

module.exports = {
  analyzeSubjectTopicMatch,
  normalizeVi
};
