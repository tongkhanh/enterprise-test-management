const test = require('node:test');
const assert = require('node:assert/strict');
const { ObjectId } = require('mongoose').Types;
const { classify, classifyExisting, normalizeGroup } = require('../../services/functionalGroupingService');
const { Requirement, UseCase, UserStory, TestCase } = require('../../models');

test('authentication is a business focus distinct from login used as a precondition', () => {
  assert.equal(classify({ title: 'Đăng nhập thành công với tài khoản hợp lệ' }).functionalGroup, 'Xác thực');
  assert.equal(classify({ title: 'User Logout Functionality' }).functionalGroup, 'Xác thực');
  assert.equal(classify({ title: 'Đặt món end-to-end', preconditions: 'Đã đăng nhập' }).functionalGroup, 'Đơn hàng & giao hàng');
  assert.equal(normalizeGroup(' Authentication '), 'Xác thực');
});

test('a new case inherits its primary source, retains related groups and accepts explicit selection', () => {
  const sources = [{ functionalGroup: 'Giỏ hàng & thanh toán' }, { functionalGroup: 'Xác thực' }, { functionalGroup: 'giỏ hàng & thanh toán' }];
  const inherited = classify({ title: 'Completes the flow' }, sources);
  assert.equal(inherited.functionalGroup, 'Giỏ hàng & thanh toán');
  assert.deepEqual(inherited.relatedFunctionalGroups, ['Xác thực']);
  assert.equal(classify({ functionalGroup: 'Đặt bàn' }, sources).functionalGroup, 'Đặt bàn');
});

test('legacy migration corrects broad groups from a strong title and preserves an explicit group', () => {
  const req = { _id: new ObjectId(), type: 'Requirement', title: 'Quản lý đơn hàng', status: 'Baselined' };
  const login = { _id: new ObjectId(), type: 'TestCase', title: 'User Login', status: 'Approved', primaryTestBasis: { basisType: 'Requirement', basisId: req._id } };
  const explicit = { _id: new ObjectId(), type: 'UseCase', name: 'Đổi mật khẩu', functionalGroup: 'Tự phục vụ' };
  const results = classifyExisting([req, login, explicit]);
  assert.deepEqual(results.map(({ functionalGroup }) => functionalGroup), ['Đơn hàng & giao hàng', 'Xác thực', 'Tự phục vụ']);
  assert.deepEqual(results[1].relatedFunctionalGroups, ['Đơn hàng & giao hàng']);
  assert.equal(login.status, 'Approved');
  assert(!Object.hasOwn(login, 'functionalGroup'));
});

test('all four artifact models classify rows on the existing bulk import path', async () => {
  for (const Model of [Requirement, UseCase, UserStory, TestCase]) {
    const rows = [{ title: 'Áp dụng voucher' }, { title: 'Đăng xuất' }];
    await new Promise((resolve, reject) => Model.hooks.execPre('insertMany', Model, [rows], (error) => error ? reject(error) : resolve()));
    assert.deepEqual(rows.map((row) => row.functionalGroup), ['Voucher & khuyến mãi', 'Xác thực'], Model.modelName);
    assert(Model.schema.path('functionalGroup'));
  }
});
