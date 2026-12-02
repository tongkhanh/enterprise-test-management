const mongoose = require('mongoose');
const { AppError } = require('../utils/http');

const suiteInputSchema = new mongoose.Schema({
  suite: { type: mongoose.Schema.Types.ObjectId, required: true },
  environment: { type: mongoose.Schema.Types.ObjectId, required: true },
  fields: { type: [mongoose.Schema.Types.Mixed], default: [] },
  caseFields: { type: Map, of: [mongoose.Schema.Types.Mixed], default: {} },
}, { timestamps: true, collection: 'automation_suite_inputs' });
suiteInputSchema.index({ suite: 1, environment: 1 }, { unique: true });
const SuiteInput = mongoose.model('AutomationSuiteInput', suiteInputSchema);

function normalizeInputs(fields = []) {
  if (!Array.isArray(fields) || fields.length > 100) throw new AppError('Tối đa 100 trường dữ liệu thực thi.', 422);
  const seen = new Set();
  return fields.map((field) => {
    const name = String(field?.name || '').trim();
    const state = field?.state || 'missing';
    if (!/^[A-Za-z][\w.-]{0,63}$/.test(name) || seen.has(name) || ['constructor', 'prototype'].includes(name)) {
      throw new AppError('Tên biến phải bắt đầu bằng chữ, dùng chữ không dấu, số, dấu chấm, gạch ngang hoặc gạch dưới và không trùng.', 422);
    }
    seen.add(name);
    if (state === 'value' && /(?:password|passwd|credential|secret|token|api[_.-]?key)/i.test(name)) {
      throw new AppError('Dùng secret của môi trường cho ' + name + '.', 422);
    }
    if (state === 'secret' && !/^[\w.-]{1,128}$/.test(field.value || '')) throw new AppError('Chọn secret cho ' + name + '.', 422);
    if (state === 'value' && (typeof field.value !== 'string' || !field.value.trim() || field.value.length > 2000)) {
      throw new AppError('Nhập giá trị cho ' + name + ' hoặc chọn Để trống khi chạy.', 422);
    }
    if (!['missing', 'skip', 'empty', 'secret', 'value'].includes(state)) throw new AppError('Trạng thái dữ liệu không hợp lệ.', 422);
    return { name, state, ...(['secret', 'value'].includes(state) ? { value: field.value } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function mergeInputs(shared, overrides) {
  return [...new Map([...normalizeInputs(shared), ...normalizeInputs(overrides)].map((field) => [field.name, field])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
}

function bindInputs(fields, secrets) {
  const result = Object.create(null);
  for (const { name, state, value } of fields || []) {
    if (state === 'value' || state === 'empty') result[name] = value ?? '';
    if (state === 'secret' && Object.hasOwn(secrets, 'secret:' + value)) result[name] = secrets['secret:' + value];
  }
  return result;
}

module.exports = { SuiteInput, normalizeInputs, mergeInputs, bindInputs };
