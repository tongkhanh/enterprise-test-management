const ts = require('typescript');
const inputMethods = new Set(['fill', 'type', 'insertText', 'pressSequentially', 'selectOption']);

// Restrict recorded navigation to the selected environment.
function sanitizeRecording(source, targetUrl, { preview = false } = {}) {
  if (!source || Buffer.byteLength(source) > 500000) throw new Error('Bản ghi trống hoặc quá lớn.');
  const file = ts.createSourceFile('recording.spec.ts', source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error('Không đọc được bản ghi Playwright.');
  const replacements = new Map();
  const target = new URL(targetUrl);
  let navigations = 0;
  let actions = 0;
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (inputMethods.has(method)) {
        const value = node.arguments[0];
        if (!value || !ts.isStringLiteralLike(value)) throw new Error('Bản ghi có kiểu nhập liệu chưa được hỗ trợ.');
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
  if (!navigations || (!preview && !actions)) throw new Error('Chưa ghi được thao tác. Hãy ghi lại kịch bản.');
  let code = source;
  const edits = [...replacements].sort(([left], [right]) => right.getStart(file) - left.getStart(file));
  for (const [node, replacement] of edits) {
    code = code.slice(0, node.getStart(file)) + replacement + code.slice(node.end);
  }
  return code;
}

function playwrightTestBody(source) {
  const file = ts.createSourceFile('recording.spec.ts', source, ts.ScriptTarget.Latest, true);
  const tests = file.statements.filter(statement =>
    ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression) &&
    statement.expression.expression.getText(file) === 'test');
  const callback = tests[0]?.expression.arguments[1];
  if (file.parseDiagnostics.length || tests.length !== 1 || !callback || !ts.isArrowFunction(callback) || !ts.isBlock(callback.body)) {
    return null;
  }
  return { file, body: callback.body };
}

function recordingUrlExpectation(value, targetUrl) {
  const target = new URL(targetUrl);
  let expected;
  try {
    if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw new Error();
    expected = new URL(value.trim(), target);
    if (expected.origin !== target.origin || expected.username || expected.password || expected.pathname.startsWith('//')) throw new Error();
  } catch {
    throw new Error('Nhập URL mong đợi hoặc đường dẫn thuộc website đang ghi.');
  }
  return expected.pathname + expected.search + expected.hash;
}

function appendRecordingUrlAssertion(source, expectedPath, targetUrl) {
  const test = playwrightTestBody(source);
  if (!test) throw new Error('Không xác định được vị trí thêm kiểm tra URL trong bản ghi.');
  const end = test.body.end - 1;
  const assertion = `  await expect(page).toHaveURL(new URL(${JSON.stringify(expectedPath)}, process.env.TARGET_URL || ${JSON.stringify(new URL(targetUrl).origin)}).toString());\n`;
  return source.slice(0, end) + assertion + source.slice(end);
}

function seleniumRecordingSteps(source, targetUrl) {
  const test = playwrightTestBody(source);
  if (!test) throw new Error('Selenium cần bản ghi Playwright có một Test Case.');
  const { file, body } = test;
  const steps = [];
  const target = new URL(targetUrl);
  for (const [index, statement] of body.statements.entries()) {
    const unsupported = () => new Error(`Dòng ${file.getLineAndCharacterOfPosition(statement.getStart(file)).line + 1}: thao tác hoặc locator chưa hỗ trợ chuyển sang Selenium.`);
    const awaited = ts.isExpressionStatement(statement) && statement.expression;
    const call = awaited && ts.isAwaitExpression(awaited) && awaited.expression;
    if (!call || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) throw unsupported();
    const { expression, name } = call.expression;
    const method = name.text;
    if (method === 'goto' && expression.getText(file) === 'page') {
      const arg = call.arguments[0];
      // The recorder normalizes navigation to TARGET_URL or a same-origin path.
      if (index === 0 && arg?.getText(file) === 'process.env.TARGET_URL || ' + JSON.stringify(target.origin + target.pathname)) continue;
      const path = arg?.getText(file).match(/^new URL\(("(?:[^"\\]|\\.)*"), process\.env\.TARGET_URL \|\| ("(?:[^"\\]|\\.)*")\)\.toString\(\)$/u);
      if (!path || JSON.parse(path[2]) !== target.origin) throw unsupported();
      const destination = JSON.parse(path[1]);
      if (!destination.startsWith('/') || new URL(destination, target).origin !== target.origin) throw unsupported();
      steps.push({ automationAction: 'goto', value: destination });
      continue;
    }
    if (!['click', 'fill', 'check', 'uncheck'].includes(method) || !ts.isCallExpression(expression) ||
        !ts.isPropertyAccessExpression(expression.expression) || expression.expression.expression.getText(file) !== 'page') throw unsupported();
    const locator = expression.arguments[0];
    const value = call.arguments[0];
    if (!locator || !ts.isStringLiteralLike(locator) || expression.arguments.length !== 1 ||
        (method === 'fill' ? !value || !ts.isStringLiteralLike(value) || call.arguments.length !== 1 : call.arguments.length)) throw unsupported();
    const strategy = expression.expression.name.text;
    const css = strategy === 'locator' ? locator.text : strategy === 'getByTestId' ? `[data-testid=${JSON.stringify(locator.text)}]` : '';
    if (!css || />>|^(?:xpath|text|role|internal|id)=|:(?:has-text|text(?:-is|-matches)?|visible|nth-match)\b/u.test(css) ||
        /^\/\//u.test(css)) throw unsupported();
    steps.push({ automationAction: method, locator: { strategy: 'css', value: css }, value: value?.text });
  }
  if (!steps.some(step => step.automationAction !== 'goto')) throw new Error('Chưa ghi được thao tác Selenium.');
  return { targetUrl, testSteps: steps };
}

function unwrapExpression(node) {
  while (node && (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
  return node;
}

function methodCall(node, method) {
  const call = unwrapExpression(node);
  return call && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) &&
    call.expression.name.text === method ? call : null;
}

function seleniumField(node, file) {
  const lookup = methodCall(node, 'findElement');
  if (lookup?.expression.expression.getText(file) !== 'driver') return null;
  const css = methodCall(lookup.arguments[0], 'css');
  const selector = css?.arguments[0];
  return selector && ts.isStringLiteralLike(selector) ? selector.text : null;
}

function seleniumValueSelector(assertion, file) {
  const attribute = methodCall(assertion.arguments[0], 'getAttribute');
  const name = attribute?.arguments[0];
  return name && ts.isStringLiteralLike(name) && name.text === 'value'
    ? seleniumField(attribute.expression.expression, file) : null;
}

function coverageSource(code, engine = 'Playwright') {
  const file = ts.createSourceFile('review.spec.ts', String(code || ''), ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) throw new Error('Sửa lỗi cú pháp trước khi rà soát.');
  const maskedValues = new Map();
  const transform = ts.transform(file, [context => {
    function mask(value) {
      if (value && ts.isStringLiteralLike(value)) {
        if (!maskedValues.has(value.text)) maskedValues.set(value.text, maskedValues.size + 1);
        return context.factory.createStringLiteral(`[giá trị nhập đã ẩn #${maskedValues.get(value.text)}]`);
      }
      return context.factory.createStringLiteral('[giá trị nhập đã ẩn]');
    }
    const visit = node => {
      if (engine === 'Selenium' && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'value' &&
          node.initializer && ts.isStringLiteralLike(node.initializer) &&
          ts.isBlock(node.parent.parent.parent) && /\.sendKeys\(value\)/u.test(node.parent.parent.parent.getText(file))) {
        return context.factory.updateVariableDeclaration(node, node.name, node.exclamationToken, node.type, mask(node.initializer));
      }
      if (engine === 'Selenium' && methodCall(node, 'strictEqual') === node &&
          node.expression.expression.getText(file) === 'assert' && seleniumValueSelector(node, file)) {
        return context.factory.updateCallExpression(node, node.expression, node.typeArguments, [node.arguments[0], mask(node.arguments[1])]);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          (inputMethods.has(node.expression.name.text) || node.expression.name.text === 'toHaveValue' ||
            (engine === 'Selenium' && node.expression.name.text === 'sendKeys' && node.arguments[0]?.getText(file) !== 'value'))) {
        return context.factory.updateCallExpression(node, ts.visitNode(node.expression, visit), node.typeArguments, [mask(node.arguments[0])]);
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

function sameUrlExpression(left, right, file) {
  if (!left || !right) return false;
  if (ts.isStringLiteralLike(left) && ts.isStringLiteralLike(right)) return left.text === right.text;
  if (ts.isBinaryExpression(left) && ts.isBinaryExpression(right) &&
      left.operatorToken.kind === ts.SyntaxKind.BarBarToken && right.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
    return sameUrlExpression(left.left, right.left, file) && sameUrlExpression(left.right, right.right, file);
  }
  return left.getText(file) === right.getText(file);
}

function fieldKind(text) {
  if (/password|mật khẩu|•{3,}/iu.test(text)) return 'password';
  if (/e[- ]?mail|[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(text)) return 'email';
  if (/user[-_ ]?name|tên đăng nhập/iu.test(text)) return 'username';
}

function assertedUrl(node, file) {
  if (node && ts.isStringLiteralLike(node)) return node.text;
  const construction = methodCall(node, 'toString')?.expression.expression;
  if (!construction || !ts.isNewExpression(construction) || construction.expression.getText(file) !== 'URL') return;
  const path = construction.arguments?.[0];
  if (path && ts.isStringLiteralLike(path) && /^\/(?!\/)/u.test(path.text)) return path.text;
}

function matchesRecordedHome(navigation, asserted, file) {
  const constructor = methodCall(asserted, 'toString')?.expression.expression;
  if (!constructor || !ts.isNewExpression(constructor) || constructor.expression.getText(file) !== 'URL') return false;
  const [path, base] = constructor.arguments || [];
  if (!path || !ts.isStringLiteralLike(path) || !base || !ts.isBinaryExpression(base) || !ts.isBinaryExpression(navigation) ||
      base.operatorToken.kind !== ts.SyntaxKind.BarBarToken || navigation.operatorToken.kind !== ts.SyntaxKind.BarBarToken ||
      base.left.getText(file) !== 'process.env.TARGET_URL' || !sameUrlExpression(base.left, navigation.left, file) ||
      !ts.isStringLiteralLike(base.right) || !ts.isStringLiteralLike(navigation.right) ||
      !URL.canParse(base.right.text) || !URL.canParse(navigation.right.text)) return false;
  const entry = new URL(navigation.right.text);
  if (new URL(base.right.text).origin !== entry.origin || entry.search || entry.hash) return false;
  if (/\/index\.(?:php|html?)$/iu.test(entry.pathname)) return path.text === entry.pathname;
  return entry.pathname.endsWith('/') && path.text.startsWith(entry.pathname) &&
    /^(?:index\.(?:php|html?))?$/iu.test(path.text.slice(entry.pathname.length));
}

function seleniumCoverageEvidence(file) {
  const actions = [];
  const assertions = [];
  const lineOf = node => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  function visit(node) {
    if (ts.isBlock(node)) {
      const fills = new Map();
      let start;
      let loginClick;
      for (const statement of node.statements) {
        const line = lineOf(statement);
        if (ts.isBlock(statement) && /\binput\.sendKeys\(value\)/u.test(statement.getText(file))) {
          const bindings = statement.statements.filter(ts.isVariableStatement).flatMap(item => [...item.declarationList.declarations]);
          const selector = seleniumField(bindings.find(item => item.name.getText(file) === 'input')?.initializer, file);
          const value = bindings.find(item => item.name.getText(file) === 'value')?.initializer;
          if (selector) {
            fills.set(selector, { line, value });
            actions.push({ line, method: 'sendKeys' });
          }
        }
        if (!ts.isExpressionStatement(statement)) continue;
        const call = statement.expression;
        const navigation = methodCall(call, 'get');
        if (navigation?.expression.expression.getText(file) === 'driver') {
          start ||= { line, url: navigation.arguments[0] };
          actions.push({ line, method: 'get' });
        }
        const click = methodCall(call, 'click');
        if (click && /\blog[-_ ]?in\b/iu.test(seleniumField(click.expression.expression, file) || '')) {
          loginClick = line;
          actions.push({ line, method: 'click' });
        }
        const equality = methodCall(call, 'strictEqual');
        if (equality?.expression.expression.getText(file) !== 'assert') continue;
        const result = { line, matcher: 'assert.strictEqual' };
        const selector = seleniumValueSelector(equality, file);
        const fill = fills.get(selector);
        const expected = equality.arguments[1];
        if (fill?.value && expected && ts.isStringLiteralLike(expected) &&
            /^\[giá trị nhập đã ẩn #\d+\]$/u.test(expected.text) && sameUrlExpression(fill.value, expected, file)) {
          result.matchesFilledValueAtLine = fill.line;
          result.field = fieldKind(selector);
        }
        const currentUrl = methodCall(equality.arguments[0], 'getCurrentUrl');
        const url = expected && ts.isPropertyAccessExpression(expected) && expected.name.text === 'href' ? expected.expression : null;
        if (start && loginClick > start.line && currentUrl?.expression.expression.getText(file) === 'driver' &&
            url && ts.isNewExpression(url) && url.expression.getText(file) === 'URL' && url.arguments?.length === 1 &&
            sameUrlExpression(start.url, url.arguments[0], file)) {
          result.matchesStartingUrlAtLine = start.line;
          result.afterClickAtLine = loginClick;
        }
        assertions.push(result);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return { actions, assertions };
}

function coverageEvidence(source, engine = 'Playwright') {
  const file = ts.createSourceFile('review.spec.ts', source, ts.ScriptTarget.Latest, true);
  if (engine === 'Selenium') return seleniumCoverageEvidence(file);
  const actions = [];
  const assertions = [];
  const navigations = [];
  const clicks = [];
  const fills = [];
  const actionMethods = new Set(['goto', 'click', 'dblclick', 'hover', 'check', 'uncheck', 'press', 'tap', ...inputMethods]);
  const lineOf = node => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  function visit(node, scope) {
    if (ts.isFunctionLike(node)) scope = node;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { name, expression } = node.expression;
      const line = lineOf(node);
      if (actionMethods.has(name.text)) actions.push({ line, method: name.text });
      const awaited = ts.isAwaitExpression(node.parent) && ts.isExpressionStatement(node.parent.parent);
      const block = awaited ? node.parent.parent.parent : null;
      const value = node.arguments[0];
      if (block && name.text === 'fill') fills.push({ block, line, locator: expression.getText(file), value });
      if (name.text === 'click' && block && /\b(?:log[-_ ]?in|đăng nhập)\b/iu.test(expression.getText(file))) {
        clicks.push({ block, line });
      }
      if (name.text === 'goto' && ts.isIdentifier(expression)) {
        navigations.push({ line, page: expression.text, url: node.arguments[0], scope, block });
      }
      const negated = ts.isPropertyAccessExpression(expression) && expression.name.text === 'not';
      const expectation = negated ? expression.expression : expression;
      if (ts.isCallExpression(expectation) && ts.isIdentifier(expectation.expression) && expectation.expression.text === 'expect') {
        const assertion = { line, matcher: negated ? 'not.' + name.text : name.text };
        const page = expectation.arguments[0];
        if (!negated && block && name.text === 'toHaveValue' && page && value &&
            ts.isStringLiteralLike(value) && /^\[giá trị nhập đã ẩn #\d+\]$/u.test(value.text)) {
          const locator = page.getText(file);
          const fill = fills.findLast(item => item.block === block && item.locator === locator);
          if (fill?.value && ts.isStringLiteralLike(fill.value) && fill.value.text === value.text) {
            assertion.matchesFilledValueAtLine = fill.line;
            assertion.field = fieldKind(locator);
          }
        }
        if (!negated && name.text === 'toHaveURL' && page && ts.isIdentifier(page)) {
          const navigation = navigations.find(item => item.scope === scope && item.page === page.text);
          if (block && navigation?.block === block) {
            assertion.checkedUrl = assertedUrl(value, file);
          }
          if (navigation && sameUrlExpression(navigation.url, node.arguments[0], file)) {
            assertion.matchesStartingUrlAtLine = navigation.line;
          }
          if (assertion.checkedUrl || assertion.matchesStartingUrlAtLine) {
            const click = clicks.findLast(item => block && item.block === block && navigation.block === block && item.line > navigation.line);
            if (click) {
              assertion.afterClickAtLine = click.line;
              if (matchesRecordedHome(navigation.url, value, file)) assertion.checksHomeAfterLogin = true;
            }
          }
        }
        assertions.push(assertion);
      }
    }
    ts.forEachChild(node, child => visit(child, scope));
  }
  visit(file);
  return { actions, assertions };
}

function removeCoveredFindings(findings, steps, evidence) {
  const checksLoginUrl = evidence.assertions.some(assertion => assertion.matchesStartingUrlAtLine && assertion.afterClickAtLine);
  const checkedFields = new Set(evidence.assertions.map(assertion => assertion.field));
  const loginActions = new Set(steps
    .filter(step => /(?:bấm|nhấn|click|chọn)\s+(?:vào\s+)?(?:nút\s+)?(?:login\b|đăng nhập)/iu.test(step.action || ''))
    .map(step => step.stepNumber));
  const loginUrlOnly = /^(?:Thiếu|Chưa có|Không có)\s+(?:kiểm tra|xác nhận)(?:\s+rằng)?\s+(?:người dùng\s+)?(?:vẫn|còn)\s+ở\s+trang đăng nhập(?:\s+sau khi\s+(?:bấm|nhấn|click)\s+(?:nút\s+)?(?:Login|đăng nhập))?\.?$/iu;
  const fieldOnly = /^(?:Thiếu|Chưa(?: có)?|Không có)\s+(?:kiểm tra|xác nhận)(?:\s+rằng)?\s+(email|e-mail|tên đăng nhập|mật khẩu)\s+(?:đã\s+)?được (?:nhập|điền) vào (?:đúng )?(?:trường|ô)\s+(tương ứng|email|e-mail|tên đăng nhập|mật khẩu)\.?$/iu;
  const valueOnly = /^(email|e-mail|tên đăng nhập|mật khẩu)\s+(?:đã\s+)?được (?:nhập|điền) vào (?:đúng )?(?:trường|ô)\s+(tương ứng|email|e-mail|tên đăng nhập|mật khẩu)\.?$/iu;
  const urlOnlyMissing = /^(?:Thiếu|Chưa(?: có)?|Không có)\s+(?:kiểm tra|xác nhận|assertion kiểm tra)(?:\s+rằng)?\s+URL(?:\s+(?:hiện tại|sau khi đăng nhập))*\.?$/iu;
  const homeOnly = /^(?:người dùng (?:đã |được )?chuyển (?:hướng )?(?:đến|tới|sang)|URL (?:hiện tại )?phải là) trang chính(?: của người dùng)?\.?$/iu;
  const urlAssertions = evidence.assertions.filter(({ checkedUrl }) => checkedUrl);
  return findings.filter(item => {
    if (item.kind !== 'MissingAssertion') return true;
    if (checksLoginUrl && loginActions.has(item.stepNumber) && loginUrlOnly.test(item.detail)) return false;
    const step = steps.find(step => step.stepNumber === item.stepNumber);
    const action = (step?.action || '').trim();
    const expected = (step?.expectedResult || '').trim();
    const field = fieldKind(action);
    if (field && /^(?:nhập|điền)\b/iu.test(action) && checkedFields.has(field)) {
      const result = valueOnly.exec(expected) || (!expected && fieldOnly.exec(item.detail));
      if (result && fieldKind(result[1]) === field && (/^tương ứng$/iu.test(result[2]) || fieldKind(result[2]) === field)) return false;
    }
    const checksUrl = /^(?:kiểm tra|xác nhận|đối chiếu)\s+URL\b/iu.test(action);
    if ((checksUrl || loginActions.has(item.stepNumber)) && homeOnly.test(expected) &&
        urlAssertions.some(({ checksHomeAfterLogin }) => checksHomeAfterLogin)) return false;
    const checkedUrls = urlAssertions
      .filter(({ afterClickAtLine }) => afterClickAtLine || (!loginActions.has(item.stepNumber) && !/sau khi (?:bấm |nhấn )?(?:nút )?đăng nhập/iu.test(expected)))
      .map(({ checkedUrl }) => checkedUrl);
    if ((checksUrl || loginActions.has(item.stepNumber)) && checkedUrls.length) {
      const route = expected.match(/https?:\/\/[^\s"'<>]+|(?:^|[\s"'`])(\/(?!\/)[^\s"'`<>]+)/iu);
      const expectedUrl = (route?.[1] || route?.[0])?.replace(/[.,;)]+$/u, '');
      if (expectedUrl) {
        const urlMatches = checkedUrls.some(url => {
          if (url === expectedUrl) return true;
          if (!expectedUrl.startsWith('/') || !/^https?:\/\//iu.test(url) || !URL.canParse(url)) return false;
          const actual = new URL(url);
          return actual.pathname + actual.search + actual.hash === expectedUrl;
        });
        if (urlMatches && !/[;\n]|(?:^|\s)(?:và|hoặc|đồng thời|không|khác)(?:\s|$)/iu.test(expected) &&
            (checksUrl || /chuyển (?:hướng )?(?:đến|tới|sang)|URL/iu.test(expected))) return false;
      } else if (checksUrl && urlOnlyMissing.test(item.detail)) {
        return false;
      }
    }
    return true;
  });
}

module.exports = { sanitizeRecording, recordingUrlExpectation, appendRecordingUrlAssertion, seleniumRecordingSteps, coverageSource, coverageEvidence, removeCoveredFindings };
