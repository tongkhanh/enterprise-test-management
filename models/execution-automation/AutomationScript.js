const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  testCase: { type: mongoose.Schema.Types.ObjectId, ref: 'TestCase', required: true, index: true },
  sourceCaseUpdatedAt: { type: Date, default: null },
  generationEnvironment: { type: mongoose.Schema.Types.ObjectId, ref: 'TestEnvironment', default: null },
  runtimeUrl: { type: String, default: '' },
  generationNote: { type: String, default: '' },
  generationSuggestions: [String],
  preparation: {
    type: new mongoose.Schema({
      systemProfile: { type: mongoose.Schema.Types.ObjectId, ref: 'SystemProfile' },
      role: String,
      entryPath: String,
      dataset: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationDataset' },
      dataRow: { type: Number, default: 0 },
      fixture: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationFixture' },
      inputHash: String,
      inputMode: String,
      inputs: [mongoose.Schema.Types.Mixed],
      extraRoles: [String],
      setup: {
        type: new mongoose.Schema({ note: String, confirmed: Boolean, selector: String, expected: String }, { _id: false }),
        default: undefined,
      },
      blockedPreparation: String,
    }, { _id: false }),
    default: undefined,
  },
  engine: { type: String, enum: ['Playwright', 'Selenium', 'Cypress', 'WebdriverIO', 'RobotFramework'], required: true },
  language: { type: String, enum: ['TypeScript', 'JavaScript', 'Python', 'Robot'], required: true },
  filename: { type: String, required: true },
  code: { type: String, required: true, maxlength: 500000 },
  codeHash: { type: String, default: '', index: true },
  rootScript: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationScript', default: null, index: true },
  supersedes: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationScript', default: null },
  revision: { type: Number, min: 1, default: 1 },
  approvalRequest: require('../../services/approvalRequestService').approvalRequestFields,
  status: { type: String, enum: ['Generated', 'Validated', 'Approved', 'Rejected'], default: 'Generated' },
  validation: [{ level: { type: String, enum: ['warning', 'error'] }, message: String, stepNumber: Number, line: Number, column: Number, code: String }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  reviewNote: { type: String, default: '', maxlength: 2000 },
  archivedAt: { type: Date, default: null, index: true },
  archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true, optimisticConcurrency: true, collection: 'automation_scripts' });

schema.index({ testCase: 1, engine: 1, createdAt: -1 });
schema.index({ rootScript: 1, revision: -1 });
module.exports = mongoose.model('AutomationScript', schema);
