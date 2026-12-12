const mongoose = require('mongoose');
const { Schema } = mongoose;

const schema = new Schema({
  project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  testPlan: { type: Schema.Types.ObjectId, ref: 'TestPlan', required: true },
  planName: { type: String, required: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  mode: { type: String, enum: ['single', 'roadmap'], required: true },
  generatedBy: { type: String, enum: ['AI', 'PriorityRules'], required: true },
  cycleCount: Number,
  assignedCount: Number,
  note: String,
  assumptions: [String],
  cycles: { type: [Schema.Types.Mixed], default: [] },
  unassigned: { type: [Schema.Types.Mixed], default: [] },
}, { timestamps: { createdAt: true, updatedAt: false } });

schema.index({ project: 1, _id: -1 });

module.exports = mongoose.model('CyclePlanningProposal', schema);
