const JSZip = require('jszip');
const { AppError } = require('../utils/http');
const { supportedEngines } = require('./automationRuntimeEngines');

const versions = {
  Playwright: { '@playwright/test': '1.62.1' },
  Selenium: { 'selenium-webdriver': '^4.51.0' },
  Cypress: { cypress: '13.15.0' },
};
const command = { Playwright: 'playwright test', Selenium: 'node run.cjs', Cypress: 'cypress run' };
const safeName = (value) => String(value).replace(/[^a-z0-9_-]+/ig, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'suite';
const tokenPattern = /"\$([\w:.-]+)"/g;

async function createProjectArchive({ suite, scripts }) {
  const engine = scripts[0]?.engine;
  if (!supportedEngines.includes(engine) || scripts.some((script) => script.engine !== engine)) throw new AppError('Chọn script của cùng một engine.', 422);
  const zip = new JSZip();
  const manifest = [];
  const defaults = {};
  const grouped = [];
  const groupedFile = 'tests/suite' + (engine === 'Playwright' ? '.spec.ts' : '.cy.js');
  const envNames = new Set(['TARGET_URL']);
  if (engine === 'Selenium') envNames.add('SELENIUM_REMOTE_URL');
  if (engine === 'Cypress') envNames.add('CYPRESS_TARGET_URL');
  for (const script of scripts) {
    const ref = String(script._id);
    const test = script.testCase;
    const filename = safeName(test.testCaseId || test._id) + '-' + ref + (engine === 'Playwright' ? '.spec.ts' : engine === 'Cypress' ? '.cy.js' : '.selenium.cjs');
    const inputNames = new Map((script.preparation?.inputs || []).map((field) => [field.name, field]));
    let usesInput = false;
    const source = script.code.replace(tokenPattern, (token, key) => {
      usesInput = true;
      const field = inputNames.get(key);
      if (field?.state === 'value' || field?.state === 'empty') {
        defaults[ref + ':' + key] = field.value ?? '';
        return 'readInput(' + JSON.stringify(ref + ':' + key) + ')';
      }
      const envName = key.startsWith('secret:') ? key.slice(7) : field?.state === 'secret' ? field.value : key;
      envNames.add((engine === 'Cypress' ? 'CYPRESS_' : '') + envName);
      return 'readInput(' + JSON.stringify(ref + ':' + key) + ', ' + JSON.stringify(envName) + ')';
    }).replace(/\bETMS_BROWSER_LOGIN(?:_\d+)?\b/g, (name) => {
      // The login marker also appears inside messages and comments. Renaming it is harmless there.
      const qualified = name + '_' + ref;
      envNames.add((engine === 'Cypress' ? 'CYPRESS_' : '') + qualified);
      return qualified;
    });
    const inputImport = !usesInput ? '' : engine === 'Playwright' ? "import { readInput } from '../runtime.cjs';\n" : "const { readInput } = require('../runtime.cjs');\n";
    const prefix = '// Test Case ' + safeName(test.testCaseId || test._id) + ' · revision ' + script.revision + '\n';
    let file = 'tests/' + filename;
    const clean = engine === 'Playwright' ? source.replace(/^import \{ test, expect \} from ['"]@playwright\/test['"];?\r?\n/m, '') : source;
    if (engine !== 'Selenium' && !/^\s*(?:import\s|export\s)/m.test(clean)) {
      const describe = engine === 'Playwright' ? 'test.describe' : 'describe';
      grouped.push(prefix + describe + '(' + JSON.stringify(String(test.testCaseId || test._id)) + ', () => {\n' + clean + '\n});\n');
      file = groupedFile;
    } else {
      zip.file(file, prefix + inputImport + source);
    }
    manifest.push({ testCase: String(test._id), testCaseId: test.testCaseId, title: test.title, revision: script.revision, script: ref, file, status: script.status, issues: (script.validation || []).map(({ code, message }) => ({ code, message })) });
  }
  if (grouped.length) {
    const header = engine === 'Playwright'
      ? "import { test, expect } from '@playwright/test';\nimport { readInput } from '../runtime.cjs';\n"
      : "const { readInput } = require('../runtime.cjs');\n";
    zip.file(groupedFile, header + grouped.join('\n'));
  }
  zip.file('manifest.json', JSON.stringify({ suite: String(suite._id), name: suite.name, engine, tests: manifest }, null, 2));
  zip.file('package.json', JSON.stringify({ name: safeName(suite.name).toLowerCase(), private: true, scripts: { test: command[engine] }, devDependencies: versions[engine] }, null, 2));
  zip.file('inputs.json', JSON.stringify(defaults, null, 2));
  zip.file('.env.example', [...envNames].sort().map((name) => name + '=').join('\n') + '\n');
  zip.file('runtime.cjs', "const inputs = require('./inputs.json');\nexports.readInput = (key, name) => {\n  const value = name ? (typeof Cypress === 'undefined' ? process.env[name] : Cypress.env(name)) : inputs[key];\n  if (value === undefined) throw new Error('Missing test input: ' + (name || key));\n  return String(value);\n};\n");
  if (engine === 'Playwright') zip.file('playwright.config.cjs', "module.exports = { testDir: './tests', use: { browserName: 'chromium' } };\n");
  if (engine === 'Cypress') zip.file('cypress.config.cjs', "module.exports = { e2e: { specPattern: 'tests/*.cy.js', supportFile: false } };\n");
  if (engine === 'Selenium') zip.file('run.cjs', "const { spawnSync } = require('node:child_process');\nconst manifest = require('./manifest.json');\nfor (const test of manifest.tests) {\n  const result = spawnSync(process.execPath, [test.file], { stdio: 'inherit' });\n  if (result.status !== 0) process.exitCode = 1;\n}\n");
  zip.file('README.md', '# ' + suite.name + '\n\nCài dependency bằng npm install, cấu hình biến theo .env.example trong môi trường của runner rồi chạy npm test. Với Playwright, cài trình duyệt bằng npx playwright install chromium. Với Selenium, cấu hình Selenium Grid.\n\nmanifest.json ánh xạ mã Test Case, revision, trạng thái và tệp. Revision nháp cần hoàn thiện trước khi chạy. Các biến ETMS_BROWSER_LOGIN chứa cấu hình hồ sơ đăng nhập dạng JSON gồm loginUrl, successUrl, usernameSelector, passwordSelector, submitSelector, successSelector, username và password. Cung cấp các biến đó qua kho bí mật của runner.\n');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { createProjectArchive };
