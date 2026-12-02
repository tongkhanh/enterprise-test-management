const assert = require('node:assert/strict');
const mongoose = require('mongoose');
require('dotenv').config({ quiet: true });
const { Project } = require('../models');
const { projectDocuments, classifyExisting, applyAssignments, types } = require('../services/functionalGroupingService');

const projectArg = process.argv.indexOf('--project');
const projectName = projectArg > 0 ? process.argv[projectArg + 1] : '';
const apply = process.argv.includes('--apply');
const counts = (rows, keyOf) => {
  const result = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    result.set(key, (result.get(key) || 0) + 1);
  }
  return Object.fromEntries(result);
};

async function run() {
  if (!projectName || projectName.startsWith('--')) throw new Error('Specify an exact project name with --project.');
  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DB_NAME || 'enterprise_test_mgmt',
    serverSelectionTimeoutMS: 8000, autoIndex: false, autoCreate: false,
  });
  const matches = await Project.find({ name: projectName }).select('name').lean();
  if (matches.length !== 1) throw new Error('Project name must match exactly one project.');
  const project = matches[0];
  const before = await projectDocuments(project._id);
  const proposed = classifyExisting(before).filter(({ record }) => !record.functionalGroup);
  const changes = proposed.filter(({ functionalGroup }) => functionalGroup);
  const result = {
    project: project.name,
    documents: counts(before, (row) => row.type),
    proposed: counts(changes, (row) => row.functionalGroup),
    unresolved: proposed.filter((row) => !row.functionalGroup).map(({ record }) => ({ type: record.type, title: record.title || record.name })),
  };
  if (apply) {
    result.applied = await applyAssignments(before, changes.map(({ record, ...groups }) => ({ ...groups, id: record._id, type: record.type })));
    const after = await projectDocuments(project._id);
    const history = (rows) => rows.map((row) => [String(row._id), row.status || row.approvalStatus, row.updatedAt?.getTime()]).sort();
    assert.deepEqual(history(before), history(after));
    result.verifiedGroups = counts(after, (row) => row.functionalGroup || 'Chưa phân nhóm');
    result.verifiedByType = Object.fromEntries(types.map((type) => [type, counts(after.filter((row) => row.type === type), (row) => row.functionalGroup || 'Chưa phân nhóm')]));
  }
  console.log(JSON.stringify(result, null, 2));
}
run().catch((error) => { console.error(error.name + ': ' + (error.code || error.message.split('\n')[0])); process.exitCode = 1; }).finally(() => mongoose.disconnect());
