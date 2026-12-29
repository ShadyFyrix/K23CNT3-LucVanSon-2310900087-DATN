const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { validateStartupEnv } = require("./configs/envValidator");
validateStartupEnv();

const express = require("express");
const fs = require("fs");
const http = require("http");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const connectDB = require("./configs/db");
const { connectMySQL } = require("./configs/mysql");
const helmet = require("helmet");
const authMiddleware = require("./middlewares/authMiddleware");
const { requireAdmin, isStaffOrAdminUser } = require("./middlewares/examAuth.middleware");
const { inputSanitizeMiddleware } = require("./middlewares/inputSanitize.middleware");
const jwtConfig = require("./configs/jwt");
const User = require("./models/user.model");
const TokenBlacklist = require("./models/tokenBlacklist.model");

process.on('uncaughtException', (err) => {
  console.error('💥 UNCAUGHT EXCEPTION:', err);
  if (process.env.NODE_ENV === 'production') {
    setTimeout(() => process.exit(1), 500).unref();
  }
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('💥 UNHANDLED REJECTION:', reason);
});
process.on('SIGINT', () => {
  console.log('🛑 Received SIGINT');
  process.exit(0);
});
process.on('SIGTERM', () => {
  console.log('🛑 Received SIGTERM');
  process.exit(0);
});
process.on('exit', (code) => {
  console.log(`🛑 Process exiting with code: ${code}`);
});

// Khởi tạo thư mục uploads cho hệ thống ExamGuard AI (luôn đồng nhất đường dẫn gốc examguard-core)
const rawUploadDir = process.env.UPLOAD_DIR;
const uploadDirInit = rawUploadDir
  ? (path.isAbsolute(rawUploadDir) ? rawUploadDir : path.resolve(__dirname, '..', rawUploadDir))
  : path.join(__dirname, '..', 'uploads');
try {
  if (!fs.existsSync(uploadDirInit)) {
    fs.mkdirSync(uploadDirInit, { recursive: true });
    console.log(`🚀 Created uploads directory: ${uploadDirInit}`);
  }
} catch (e) {
  console.warn(`⚠️ Warning: Could not create upload directory ${uploadDirInit}:`, e.message);
}

const app = express();
const PORT = process.env.PORT || 3011;

// ==============================
// ✅ CORS CONFIG (DEV + PROD)
// ==============================
const envOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

const appDomain = (process.env.APP_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');

const allowedOrigins = [
  // ── Local dev ──
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:3012",
  "http://localhost:3011",
  "http://localhost:3111",
  "http://localhost:3112",
  "http://localhost:3100",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:3011",
  // ── Production Domains (Cloudflare / iNET) ──
  "https://shadyfyrix.id.vn",
  "https://examguard.shadyfyrix.id.vn",
  "https://examguard.edu.vn",
  "https://thi.examguard.edu.vn",
  "https://proctor.examguard.edu.vn",
  ...(appDomain && appDomain !== 'localhost' ? [`https://${appDomain}`, `http://${appDomain}`] : []),
  ...envOrigins,
];

function isOriginAllowed(origin) {
  if (!origin) return true;
  const cleanOrigin = String(origin).trim().replace(/\/$/, "");
  if (allowedOrigins.includes(cleanOrigin)) return true;

  try {
    const parsed = new URL(cleanOrigin);
    const host = parsed.hostname.toLowerCase();
    const isHttps = parsed.protocol === 'https:';
    const isLocalhost = host === 'localhost' || host === '127.0.0.1';

    if (isLocalhost && process.env.NODE_ENV !== 'production') {
      return true;
    }
    if (isHttps && (host === 'shadyfyrix.id.vn' || host.endsWith('.shadyfyrix.id.vn'))) {
      return true;
    }
    if (isHttps && (host === 'examguard.edu.vn' || host.endsWith('.examguard.edu.vn'))) {
      return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

const corsOptions = {
  origin: function (origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      console.error("CORS BLOCKED ORIGIN:", origin);
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'x-device-session-id',
    'x-internal-ai-key',
    'x-internal-timestamp',
    'x-internal-signature',
    'x-api-key',
    'x-integration-key',
    'x-integration-signature',
    'x-integration-timestamp',
    'x-client-system'
  ]
};

app.set('trust proxy', 1);

app.use(cors(corsOptions));

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],

        // Script: cho phép self + inline (Vite inject) + Cloudflare analytics
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",   // Vite SPA inline bootstrap script
          "https://static.cloudflareinsights.com",
          "https://cdnjs.cloudflare.com",
        ],

        // Style: cho phép inline (emotion/tailwind runtime)
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://fonts.googleapis.com",
        ],

        // Font
        fontSrc: [
          "'self'",
          "data:",
          "https://fonts.gstatic.com",
        ],

        // Ảnh: cho phép data URI + mọi https
        imgSrc: [
          "'self'",
          "data:",
          "blob:",
          "https:",
          "http:",
        ],

        // API calls: self + Nominatim (geocoding GPS) + Cloudflare + Google Maps
        connectSrc: [
          "'self'",
          "https://shadyfyrix.id.vn",
          "https://*.shadyfyrix.id.vn",
          "wss://shadyfyrix.id.vn",
          "wss://*.shadyfyrix.id.vn",
          "https://examguard.edu.vn",
          "https://*.examguard.edu.vn",
          "https://nominatim.openstreetmap.org",  // Reverse geocoding địa chỉ GPS
          "https://freeipapi.com",                 // IP geolocation fallback HTTPS
          "https://cloudflareinsights.com",
          "https://static.cloudflareinsights.com",
          "https://maps.googleapis.com",
          "wss://examguard.edu.vn",                // WebSocket nếu có
          "ws://localhost:3011",
          "ws://127.0.0.1:3011",
          "http://localhost:3011",
          "ws:",
          "wss:",
        ],

        // Frame (Google Maps embed nếu cần)
        frameSrc: [
          "'self'",
          "https://www.google.com",
        ],

        // Worker (Vite HMR & service worker)
        workerSrc: ["'self'", "blob:"],

        // Media (camera, microphone nếu cần)
        mediaSrc: ["'self'", "blob:"],

        // Upgrade insecure requests (production)
        ...(process.env.NODE_ENV === 'production'
          ? { upgradeInsecureRequests: [] }
          : {}),
      },
    },
  })
);


// ==============================
// Middleware
// ==============================
app.use(express.json({
  limit: '25mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString('utf8');
  }
}));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(cookieParser());
app.use("/api", inputSanitizeMiddleware);

const apiBaselineLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path.startsWith('/proctor/inspect-frame') || req.path.startsWith('/proctor/webhook'),
  message: { success: false, message: 'Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau.' },
});
app.use("/api", apiBaselineLimiter);

const { sanitizeErrorResponseMiddleware } = require("./middlewares/sanitizeErrorResponse.middleware");
app.use("/api", sanitizeErrorResponseMiddleware);

// ==============================
// DB
// ==============================
connectDB();
connectMySQL();

// ==============================
// Routes
// ==============================
const routes = require("./routes/index");
app.use("/api", routes);

// Test API
app.get("/api/hello", (req, res) => {
  res.json({ message: "API running 🚀" });
});

// MySQL Health & Status (Admin Only)
app.get("/api/mysql/status", authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { mysqlPool } = require("./configs/mysql");
    const [rows] = await mysqlPool.query("SELECT COUNT(*) AS total_students FROM sinh_vien");
    const [tables] = await mysqlPool.query("SHOW TABLES");
    res.json({
      success: true,
      tablesCount: tables.length,
      totalStudents: rows[0].total_students,
      message: "MySQL 8.0 is active and connected to ExamGuard Core"
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Không thể kết nối tới cơ sở dữ liệu MySQL." });
  }
});

// ==============================
// FRONTEND & STATIC (CHUNG PORT 3011)
// ==============================
const clientDist = path.join(__dirname, "..", "dist");
const uploadDir = uploadDirInit;

// Chặn truy cập công khai các thư mục nội bộ & xác thực tệp nhạy cảm trong /uploads
async function authenticateStaticUpload(req) {
  try {
    const authHeader = req.headers?.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const refreshCookie = req.cookies?.refreshToken || null;

    let decoded = null;
    if (bearer) {
      decoded = jwt.verify(bearer, jwtConfig.secret, { algorithms: ['HS256'] });
    } else if (refreshCookie) {
      decoded = jwt.verify(refreshCookie, jwtConfig.refreshSecret, { algorithms: ['HS256'] });
    }
    if (!decoded) return null;

    const uid = decoded.id || decoded.userId || decoded._id;
    if (!uid) return null;
    const user = await User.findById(uid).populate('role').populate('roles');
    if (!user || (user.status && user.status !== 'active')) return null;

    const iat = decoded.iat ? new Date(decoded.iat * 1000) : new Date(0);
    const bl = await TokenBlacklist.findOne({ userId: user._id, invalidatedBefore: { $gt: iat } }).lean();
    if (bl) return null;
    return user;
  } catch (_) {
    return null;
  }
}

app.use('/uploads', async (req, res, next) => {
  const relPath = decodeURIComponent(req.path || '').replace(/\\/g, '/');

  // Chặn tuyệt đối các thư mục cache/tạm nội bộ, tài nguyên câu hỏi & bài nộp thí sinh (chỉ tải qua API có xác thực)
  if (/^\/(rag-cache|student-imports|ai-quiz-tmp|student-submissions|question-attachments)(\/|$)/i.test(relPath)) {
    return res.status(403).json({ success: false, message: 'Truy cập tệp nội bộ bị từ chối.' });
  }

  // Bảo vệ ảnh bằng chứng vi phạm (chỉ Cán bộ / Giảng viên / Admin)
  if (/^\/violations(\/|$)/i.test(relPath)) {
    const user = await authenticateStaticUpload(req);
    if (!user) return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập để xem bằng chứng.' });
    if (!isStaffOrAdminUser(user)) {
      return res.status(403).json({ success: false, message: 'Chỉ cán bộ coi thi mới được xem ảnh vi phạm.' });
    }
  }

  // Bảo vệ tệp đề thi gốc (yêu cầu đã đăng nhập)
  if (/^\/exam-papers(\/|$)/i.test(relPath)) {
    const user = await authenticateStaticUpload(req);
    if (!user) return res.status(401).json({ success: false, message: 'Yêu cầu đăng nhập để truy cập tài liệu đề thi.' });
  }

  // Chặn thực thi SVG/HTML trực tiếp trên cùng origin
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (/\.svgz?$/i.test(relPath) || /\.html?$/i.test(relPath)) {
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Content-Disposition', 'attachment');
  }
  return next();
}, express.static(uploadDir));

// ==============================
// ERROR HANDLER
// ==============================
app.use((err, req, res, next) => {
  console.error("Error:", err.message);

  if (err.message === "Not allowed by CORS") {
    return res.status(403).json({ success: false, message: "Yêu cầu không được phép từ nguồn truy cập này." });
  }

  if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400 && "body" in err)) {
    return res.status(400).json({
      success: false,
      code: "INVALID_JSON",
      message: "Dữ liệu JSON gửi lên không đúng cú pháp."
    });
  }

  const status = err.status || err.statusCode;
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return res.status(status).json({
      success: false,
      code: err.code || "BAD_REQUEST",
      message: "Yêu cầu không hợp lệ."
    });
  }

  res.status(500).json({ success: false, message: "Thao tác chưa thể hoàn tất lúc này. Vui lòng thử lại sau giây lát." });
});

// ==============================
// START UNIFIED SERVER (PORT 3011)
// ==============================
const server = http.createServer(app);
const { initSocket } = require("./services/socket.service");
const io = initSocket(server, corsOptions);
app.set("io", io);

const serveClient = require('./serveClient');

async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production' && process.env.SERVE_STATIC !== 'true';

  if (isDev) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: { server } },
        appType: 'spa',
        root: path.join(__dirname, '..'),
      });
      app.use(vite.middlewares);
      console.log(`⚡ Vite Dev Middleware (HMR) đã được tích hợp thành công trên cùng port ${PORT}`);
    } catch (viteErr) {
      console.warn(`⚠️ Vite dev middleware error, fallback sang dist:`, viteErr.message);
      serveClient(app, clientDist);
    }
  } else {
    serveClient(app, clientDist);
  }

  server.listen(PORT, () => {
    console.log(`🚀 Hệ thống ExamGuard AI (Frontend + Backend) đang chạy tại: http://localhost:${PORT}`);
    try {
      const { startSessionScheduler } = require('./services/sessionScheduler.service');
      startSessionScheduler();
    } catch (schedErr) {
      console.warn('Không thể khởi động SessionScheduler:', schedErr.message);
    }
  });
}

startServer();