const ts = require('typescript');
const inputMethods = new Set(['fill', 'type', 'insertText', 'pressSequentially', 'selectOption']);

// Codegen emits TypeScript. Replace recorded inputs at the literal boundary,
// then reject reflected input elsewhere before the draft leaves the container.
function sanitizeRecording(source, targetUrl) {
  if (!source || Buffer.byteLength(source) > 500000) throw new Error('Bản ghi trống hoặc quá lớn.');
  const file = ts.createSourceFile('recording.spec.ts', source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error('Không đọc được bản ghi Playwright.');
  const values = new Set();
  const replacements = new Map();
  const target = new URL(targetUrl);
  let navigations = 0;
  let actions = 0;
  let inputCount = 0;
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (inputMethods.has(method)) {
        const value = node.arguments[0];
        if (!value || !ts.isStringLiteralLike(value)) throw new Error('Bản ghi có kiểu nhập liệu chưa được hỗ trợ.');
        if (value.text) {
          values.add(value.text);
          replacements.set(value, JSON.stringify('$secret:CODEGEN_INPUT_' + ++inputCount));
        }
      }
      if (['click', 'dblclick', 'fill', 'type', 'pressSequentially', 'selectOption', 'check', 'uncheck', 'press'].includes(method)) actions += 1;
      if (method === 'goto') {
        const value = node.arguments[0];
        if (!value || !ts.isStringLiteralLike(value)) throw new Error('URL bản ghi không hợp lệ.');
        const url = new URL(value.text);
        if (url.origin !== target.origin || url.username || url.password) throw new Error('Bản ghi phải dùng cùng website.');
        const path = url.pathname;
        if (path.startsWith('//')) throw new Error('Đường dẫn bản ghi không hợp lệ.');
        const destination = navigations++ === 0 && path === target.pathname
          ? 'process.env.TARGET_URL || ' + JSON.stringify(target.origin + target.pathname)
          : 'new URL(' + JSON.stringify(path) + ', process.env.TARGET_URL || ' + JSON.stringify(target.origin) + ').toString()';
        replacements.set(value, destination);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (!navigations || !actions) throw new Error('Chưa ghi được thao tác. Hãy ghi lại kịch bản.');
  let code = source;
  const edits = [...replacements].sort(([left], [right]) => right.getStart(file) - left.getStart(file));
  for (const [node, replacement] of edits) {
    code = code.slice(0, node.getStart(file)) + replacement + code.slice(node.end);
  }
  const sanitized = ts.createSourceFile('recording.spec.ts', code, ts.ScriptTarget.Latest, true);
  function verify(node) {
    if (ts.isStringLiteralLike(node) && !/^\$secret:CODEGEN_INPUT_\d+$/.test(node.text)) {
      const literal = node.text;
      if ([...values].some(value => literal === value || (value.length >= 4 && (literal.includes(value) || literal.includes(encodeURIComponent(value)))))) {
        throw new Error('Dữ liệu nhập xuất hiện trong locator hoặc URL. Hãy ghi lại với dữ liệu mẫu.');
      }
    }
    ts.forEachChild(node, verify);
  }
  verify(sanitized);
  return code;
}

function coverageSource(code) {
  const file = ts.createSourceFile('review.spec.ts', String(code || ''), ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error('Sửa lỗi cú pháp trước khi rà soát.');
  const transform = ts.transform(file, [context => {
    const visit = node => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && inputMethods.has(node.expression.name.text)) {
        return context.factory.updateCallExpression(node, ts.visitNode(node.expression, visit), node.typeArguments, [context.factory.createStringLiteral('[giá trị nhập đã ẩn]')]);
      }
      return ts.visitEachChild(node, visit, context);
    };
    return root => ts.visitNode(root, visit);
  }]);
  try {
    return ts.createPrinter({ removeComments: true }).printFile(transform.transformed[0]).slice(0, 30000);
  } finally {
    transform.dispose();
  }
}

module.exports = { sanitizeRecording, coverageSource };
