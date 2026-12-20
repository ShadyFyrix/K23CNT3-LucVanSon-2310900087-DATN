const mongoose = require('mongoose');

const ExamRoomSchema = new mongoose.Schema({
  code: { 
    type: String, 
    required: true, 
    unique: true, 
    uppercase: true, 
    trim: true // VD: 'P302', 'LAB01'
  },
  name: { 
    type: String, 
    required: true, 
    trim: true // VD: 'Phòng Lab Máy tính P302'
  },
  roomType: { 
    type: String, 
    enum: ['LAB_PC', 'BYOD_LAPTOP', 'ONLINE_QUIZ'], 
    default: 'ONLINE_QUIZ' 
  },
  rows: { 
    type: Number, 
    required: true, 
    default: 5 // Số dãy bàn
  },
  cols: { 
    type: Number, 
    required: true, 
    default: 8 // Số cột bàn
  },
  capacity: { 
    type: Number, 
    default: 40 // Tự tính = rows * cols
  },
  campus: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Campus'
  },
  layoutConfig: {
    aisles: { type: [Number], default: [4] }, // Chỉ số các cột có lối đi ngăn cách (VD: [4] -> lối đi giữa cột 4 và cột 5)
    entrancePosition: { type: String, enum: ['TOP_LEFT', 'TOP_RIGHT', 'BOTTOM_LEFT', 'BOTTOM_RIGHT'], default: 'TOP_LEFT' },
    exitDoorPosition: { type: String, enum: ['TOP_RIGHT', 'BOTTOM_RIGHT', 'NONE'], default: 'TOP_RIGHT' },
    podiumPosition: { type: String, enum: ['TOP_CENTER', 'TOP_LEFT', 'TOP_RIGHT'], default: 'TOP_CENTER' },
    disabledSeats: { type: [String], default: [] }, // Các ghế hỏng hoặc không dùng (VD: ['1-4'])
    customLabels: { type: mongoose.Schema.Types.Mixed, default: {} }, // Tên tùy biến từng bàn (VD: {'1-1': 'PC-01'})
    viewMode: { type: String, enum: ['MATRIX', 'OVERLAY', 'FREEFORM'], default: 'MATRIX' },
    fixtures: {
      entrance: { x: { type: Number, default: 12 }, y: { type: Number, default: 7 } },
      podium: { x: { type: Number, default: 50 }, y: { type: Number, default: 7 } },
      exitDoor: { x: { type: Number, default: 88 }, y: { type: Number, default: 7 } }
    }
  },
  roomPhoto: { 
    type: String, 
    default: '' // URL ảnh chụp phòng thi thực tế hoặc data base64
  },
  customSeats: [{
    id: { type: String },
    label: { type: String },
    row: { type: Number },
    col: { type: Number },
    status: { type: String, enum: ['ACTIVE', 'DISABLED'], default: 'ACTIVE' },
    x: { type: Number },
    y: { type: Number }
  }],
  allowedIpSubnet: { 
    type: String, 
    default: '' // VD: '192.168.30.0/24'
  },
  rtspCameraUrl: { 
    type: String, 
    default: '' // VD: 'rtsp://admin:pass@192.168.30.10:554/stream1'
  },
  cameras: [{
    cameraId: { type: String, required: true, trim: true },
    name: { type: String, default: 'Camera Phòng Thi' },
    position: {
      type: String,
      enum: ['FRONT_LEFT', 'FRONT_RIGHT', 'BACK_LEFT', 'BACK_RIGHT', 'CENTER_CEILING', 'KIOSK_DOOR'],
      default: 'CENTER_CEILING'
    },
    vendorPreset: { type: String, default: 'GENERIC_RTSP' },
    streamUrl: { type: String, default: '' },
    resolution: { type: String, default: '1280x720' },
    targetFps: { type: Number, default: 3 },
    isActive: { type: Boolean, default: true },
    seatRois: [{
      seatKey: { type: String }, // VD: '1-2'
      label: { type: String },
      points: { type: [[Number]], default: [] } // Toạ độ chuẩn hóa [0..1]
    }]
  }],
  polygonRoi: { 
    type: Array, 
    default: [] // Toạ độ polygon các bàn để CCTV AI nhận diện vị trí
  },
  isActive: { 
    type: Boolean, 
    default: true 
  }
}, { timestamps: true });

// Tự động tính capacity trước khi lưu
ExamRoomSchema.pre('save', function() {
  if (this.rows && this.cols) {
    this.capacity = this.rows * this.cols;
  }
});

module.exports = mongoose.model('ExamRoom', ExamRoomSchema);
