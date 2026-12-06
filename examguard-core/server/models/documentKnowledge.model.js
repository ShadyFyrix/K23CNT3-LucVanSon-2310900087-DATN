const mongoose = require('mongoose');

const KnowledgeChunkSchema = new mongoose.Schema(
  {
    chunkIndex: { type: Number, required: true },
    pageStart: { type: Number, default: 1 },
    pageEnd: { type: Number, default: 1 },
    topic: { type: String, default: '' },
    text: { type: String, required: true },
    embedding: { type: [Number], default: [] }
  },
  { _id: false }
);

const DocumentKnowledgeSchema = new mongoose.Schema(
  {
    fileHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    fileName: { type: String, required: true },
    fileSize: { type: Number, default: 0 },
    mimeType: { type: String, default: 'application/pdf' },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      default: null,
      index: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    totalPages: { type: Number, default: 1 },
    indexedPages: { type: [Number], default: [] },
    skippedPages: { type: [Number], default: [] },
    suggestedTitle: { type: String, default: '' },
    suggestedSubject: { type: String, default: '' },
    documentSummary: { type: String, default: '' },
    chunks: { type: [KnowledgeChunkSchema], default: [] },
    cachedParsedExam: { type: mongoose.Schema.Types.Mixed, default: null },
    tokenStats: {
      totalIndexInputTokens: { type: Number, default: 0 },
      totalIndexOutputTokens: { type: Number, default: 0 },
      ragHitsCount: { type: Number, default: 0 }
    }
  },
  { timestamps: true }
);

module.exports = mongoose.model('DocumentKnowledge', DocumentKnowledgeSchema);
