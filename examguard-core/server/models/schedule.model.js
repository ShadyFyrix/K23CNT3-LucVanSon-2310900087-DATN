const mongoose = require('mongoose');

const ScheduleSchema = new mongoose.Schema(
  {
    class: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Class',
      required: true,
      index: true,
    },
    sessionNumber: {
      type: Number,
      default: 1,
      min: 1,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    teacher: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Teacher',
    },
    startTime: {
      type: Date,
      required: true,
    },
    endTime: {
      type: Date,
      required: true,
    },
    room: {
      type: String,
      default: 'Phòng học',
      trim: true,
    },
    status: {
      type: String,
      enum: ['Scheduled', 'Completed', 'Cancelled'],
      default: 'Scheduled',
    },
  },
  { timestamps: true }
);

ScheduleSchema.index({ class: 1, sessionNumber: 1 });

module.exports = mongoose.model('Schedule', ScheduleSchema);
