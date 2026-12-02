const { AppError } = require('../utils/http');
const { analyzeWebPage } = require('./webAnalyzerService');
const { loginConfiguration, sameOriginUrl } = require('./automationPreparationService');
const { runtimeData } = require('./automationResourcesService');

async function observePreparation(environment, resolved, commands) {
  if (!Array.isArray(commands) || commands.length > 50) throw new AppError('Mỗi kịch bản có tối đa 50 lệnh trình duyệt.', 422);
  const phases = [{ role: resolved.role, profile: resolved.loginProfile, commands: [] }];
  for (const [index, step] of commands.entries()) {
    if (step?.action === 'session') {
      if (!resolved.extraRoles.includes(step.value)) throw new AppError('Chưa cấu hình vai trò ở lệnh ' + (index + 1), 422);
      phases.push({ role: step.value, profile: resolved.roleProfiles.get(step.value), useLoginDestination: true, commands: [] });
    } else phases.at(-1).commands.push({ ...step, index });
  }
  const data = commands.some((step) => ['fill', 'select'].includes(step?.action) && step.inputState !== 'empty')
    ? await runtimeData({ environment: environment._id, inputMode: 'confirmed', inputs: resolved.inputs }) : {};
  const screens = [];
  for (const phase of phases) {
    const login = await loginConfiguration(environment._id, phase.profile);
    await analyzeWebPage({ targetUrl: resolved.entryPath, login, observe: {
      useLoginDestination: phase.useLoginDestination,
      run: async (page, structure) => {
        const capture = async (afterCommand) => {
          await page.waitForLoadState('networkidle', { timeout: 1000 }).catch(() => null);
          const current = await structure();
          const controls = [...current.inputs, ...current.buttons, ...current.links, ...(current.headings || [])]
            .map((item) => ({ selector: item.cssLocator?.value, label: item.label || item.text || item.type }))
            .filter((item) => item.selector).slice(0, 50);
          screens.push({ role: phase.role, path: new URL(page.url()).pathname, afterCommand, controls });
        };
        if (!phase.commands.length) await capture(null);
        for (const step of phase.commands) {
          try {
            const locator = step.selector ? page.locator(step.selector) : null;
            const path = () => sameOriginUrl(step.value, environment.targetUrl).href;
            const value = () => {
              if (step.action === 'fill' && step.inputState === 'empty') return '';
              if (!/^\$[\w:.-]+$/.test(step.value || '') || !Object.hasOwn(data, step.value.slice(1))) throw new Error();
              return String(data[step.value.slice(1)]);
            };
            switch (step.action) {
              case 'goto': await page.goto(path()); break;
              case 'click': await locator.click(); break;
              case 'fill': await locator.fill(value()); break;
              case 'select': await locator.selectOption(value()); break;
              case 'check': await locator.check(); break;
              case 'uncheck': await locator.uncheck(); break;
              case 'press': await locator.press(step.value); break;
              case 'assertVisible': await locator.waitFor({ state: 'visible' }); break;
              case 'assertUrl': await page.waitForURL(path()); break;
              case 'assertText': {
                const { expect } = require('@playwright/test');
                await expect(locator).toContainText(step.value);
                break;
              }
              case 'assertCount': {
                if (!/^\d+$/.test(step.value)) throw new Error();
                const { expect } = require('@playwright/test');
                await expect(locator).toHaveCount(Number(step.value));
                break;
              }
              default: throw new Error();
            }
          } catch {
            throw new AppError(`Không thực hiện được lệnh ${step.index + 1}. Kiểm tra thao tác, phần tử hoặc dữ liệu đã xác nhận.`, 422);
          }
          if (step === phase.commands.at(-1) || ['goto', 'click', 'press'].includes(step.action)) await capture(step.index + 1);
        }
      },
    } });
  }
  return { screens };
}

module.exports = { observePreparation };
