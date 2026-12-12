const mongoose = require('mongoose');
const { Schema } = mongoose;

const useCaseSchema = new Schema({
  project: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  // Origin/execution context only. Use Cases are reusable Project test-basis
  // artifacts and are not owned by an environment/profile.
  systemProfile: { type: Schema.Types.ObjectId, ref: 'SystemProfile', default: null, index: true },
  importBatch: { type: Schema.Types.ObjectId, ref: 'DocumentImportBatch', default: null, index: true },
  requirements: [{ type: Schema.Types.ObjectId, ref: 'Requirement' }],
  userStories: [{ type: Schema.Types.ObjectId, ref: 'UserStory' }],
  code: { type: String, trim: true, maxlength: 80 }, name: { type: String, required: true, trim: true, maxlength: 300 },
  actor: { type: String, required: true, trim: true },
  secondaryActors: { type: [String], default: [] },
  scope: { type: String, default: '', maxlength: 500 }, level: { type: String, default: 'User-goal', maxlength: 100 },
  stakeholders: { type: [String], default: [] }, specialRequirements: { type: [String], default: [] },
  minimumGuarantees: { type: [String], default: [] },
  summary: { type: String, default: '', maxlength: 3000 },
  trigger: { type: String, default: '', maxlength: 1000 },
  preconditions: { type: [String], default: [] }, mainFlow: { type: [String], default: [] },
  alternateFlows: { type: [String], default: [] }, exceptionFlows: { type: [String], default: [] },
  postconditions: { type: [String], default: [] }, risk: { type: String, enum: ['Critical', 'High', 'Medium', 'Low'], default: 'Medium' },
  businessRules: { type: [String], default: [] }, assumptions: { type: [String], default: [] }, dependencies: { type: [String], default: [] },
  approvalRequest: require('../../services/approvalRequestService').approvalRequestFields,
  status: { type: String, enum: ['Draft', 'PendingApproval', 'Approved', 'Rejected', 'Retired'], default: 'Draft', index: true },
  reviewNote: { type: String, default: '' }, approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }, approvedAt: { type: Date, default: null },
  approvalException: {
    mode: { type: String, enum: ['Standard', 'OwnerFallback', 'SelfApproval'], default: 'Standard' },
    reason: { type: String, default: '' }, responsibility: { type: String, enum: ['Business', 'QA'], default: 'Business' }, recordedAt: { type: Date, default: null },
  },
  // Nguồn tạo giúp QA truy vết vì sao tài liệu xuất hiện và cần rà soát ở mức nào.
  reference: { type: String, trim: true, maxlength: 1000, default: "" },
  origin: { type: String, enum: ['Manual', 'AIProfile', 'ImportedDocument', 'AIDerivedAdopted'], default: null, index: true },
  originDetail: {
    fileName: { type: String, default: '' },
    extractionMethod: { type: String, default: '' },
  },
  evidence: { type: Schema.Types.Mixed, default: {} }, createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, collection: 'e2e_use_cases' });
useCaseSchema.index({ project: 1, status: 1 });
require('../../services/functionalGroupingService').functionalGrouping(useCaseSchema);

module.exports = mongoose.model('UseCase', useCaseSchema);
